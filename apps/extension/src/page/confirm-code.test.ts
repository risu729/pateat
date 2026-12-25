import { afterEach, describe, expect, it } from "vitest";
import { codeApprovesOther, codeMovesMoney } from "./code-source";
import { confirmCodeField, pressSendsCode } from "./confirm-code";

// Runs in Chromium (vitest browser mode) so layout and computed styles decide what shows.
afterEach(() => {
  document.title = "";
  document.body.innerHTML = "";
});

const code = `<input id="code" autocomplete="one-time-code" inputmode="numeric">`;
const said = "<p>認証コードをメールで送信しました。</p>";
const page = (inner: string, { heading = "本人確認", button = "認証する" } = {}) => {
  document.body.innerHTML = `<main><h1>${heading}</h1><form>${inner}<button>${button}</button></form></main>`;
  return confirmCodeField(document);
};

describe("the code field of a page after the login", () => {
  it("is the page's one empty code input, with whether the page says it was sent", () => {
    expect(page(`${said}${code}`)).toMatchObject({ sent: true, money: false });
    expect(page(code)).toMatchObject({ sent: false, money: false });
    expect(page(`${said}${code}`)).not.toHaveProperty("length");
  });

  it("is a split code by its first input and length", () => {
    const digits = Array.from(
      { length: 6 },
      (_, index) =>
        `<input id="d${index}" maxlength="1" aria-label="認証コード ${index + 1}" inputmode="numeric">`,
    ).join("");
    const field = page(`${said}${digits}`);
    expect(field).toMatchObject({ length: 6, sent: true });
    expect(field?.input.id).toBe("d0");
  });

  it.each([
    ["two code inputs", `${said}${code}<input id="b" autocomplete="one-time-code">`],
    ["a filled one", `${said}<input autocomplete="one-time-code" value="4">`],
    ["a hidden one", `${said}<input autocomplete="one-time-code" style="display:none">`],
    ["a security code's length", `${said}<input autocomplete="one-time-code" maxlength="3">`],
    ["an authenticator app's", `<p>認証アプリに表示されたコードを入力してください。</p>${code}`],
    ["no code at all", `<label>メモ <input id="memo"></label>`],
  ])("is none for %s", (_, inner) => {
    expect(page(inner)).toBeUndefined();
  });

  it("is a number input its label names a code, never one for an amount of things", () => {
    const quantity = `<label>数量 <input id="quantity" type="number"></label>`;
    expect(page(`${said}${quantity}`)).toBeUndefined();
    expect(
      page(`${said}<label>認証コード <input id="code" type="number"></label>${quantity}`)?.input.id,
    ).toBe("code");
  });

  const expiry = `<label>有効期限 <select id="month"><option value="">月</option><option>01</option></select>
    <select id="year"><option value="">年</option><option>30</option></select></label>`;
  it.each([
    [
      "marked by its token",
      `<label>カード確認コード <input autocomplete="cc-csc" inputmode="numeric" maxlength="4"></label>`,
    ],
    [
      "named beside the expiry date",
      `<label>Card expiry <input id="exp" value="01/30"></label>
        <label>Card verification code <input type="tel" maxlength="4"></label>`,
    ],
    [
      "named beside its expiry selects",
      `<p>カードの確認コードです。</p>${expiry.replace('id="month"', 'id="month" autocomplete="cc-exp-month"')}
        <label>セキュリティコード <input type="tel" maxlength="4"></label>`,
    ],
  ])("is none for a card's security code %s", (_, inner) => {
    expect(page(inner)).toBeUndefined();
    // The mailed code's field beside it is the one.
    expect(page(`${inner}${said}${code}`)?.input.id).toBe("code");
  });

  it("is a mailed code's field that a site names a security code", () => {
    expect(
      page(`${said}<label>セキュリティコード <input id="code" type="tel" maxlength="6"></label>`),
    ).toMatchObject({ sent: true });
  });

  it.each([
    ["a transfer in the heading", { heading: "振込内容の確認" }, ""],
    ["an order in the button", { button: "注文を確定する" }, ""],
    ["a withdrawal in the text", {}, "<p>出金手続きのため、コードを入力してください。</p>"],
    ["a sale", { heading: "Confirm your sale" }, ""],
    ["an amount alone", {}, "<p>合計 12,345円</p>"],
  ])("may move money by %s", (_, words, text) => {
    expect(page(`${text}${said}${code}`, words)).toMatchObject({ money: true });
  });

  it.each([
    ["an address change", { heading: "住所の変更", button: "変更する" }],
    ["a device's registration", { heading: "デバイス認証", button: "登録する" }],
    ["a deletion", { heading: "Delete your saved device", button: "Delete" }],
  ])("may not by %s", (_, words) => {
    expect(page(`${said}${code}`, words)).toMatchObject({ money: false });
    expect(codeMovesMoney(document.querySelector<HTMLElement>("input")!)).toBe(false);
  });
});

describe("the words of a page that may move money", () => {
  const heading = (text: string) => {
    page(`${said}${code}`, { heading: text });
    const field = document.querySelector<HTMLElement>("input")!;
    return { money: codeMovesMoney(field), other: codeApprovesOther(field) };
  };

  // A login that starts at a code page refuses these too (ADR 0049).
  it.each([
    "資金振替",
    "口座振替のお申込み",
    "振り替えの確認",
    "即時入金",
    "投資信託の買付",
    "買い付けの確認",
    "払込の確認",
    "払い込みの確認",
    "払い戻しの受付",
    "払戻の受付",
    "Wire money to Taro",
    "Send your funds",
  ])("are any page's: %s", (text) => {
    expect(heading(text)).toEqual({ money: true, other: true });
  });

  // The sign-in page of a shop, a broker or a charity says these of the site.
  it.each([
    "積立の設定",
    "つみたて投資枠",
    "外貨両替",
    "振替予約の確認",
    "寄付の確認",
    "寄附の確認",
    "株式の売買",
    "Buy now",
    "Confirm your trade",
    "Confirm your deposit",
    "Donate to the fund",
    "Exchange USD for EUR",
    "Exchange your points for shares",
    "Currency exchange",
  ])("are only a page's after the login: %s", (text) => {
    expect(heading(text)).toEqual({ money: true, other: false });
  });

  it.each([
    "住所の変更",
    "お届け先住所の変更",
    "ご登録口座の確認",
    "口座情報の照会",
    "振替休日のお知らせ",
    "振替レッスンの受付",
    "振り替え授業のご案内",
    "振り替え休日",
    "振替受講",
    "ログイン",
    "二段階認証でログイン",
    "Change your address",
    "Account details",
    "Sign in to Example Exchange",
    "Exchange Online",
    "Two-step verification",
  ])("are not in: %s", (text) => {
    expect(heading(text).money).toBe(false);
  });
});

describe("a press that sends a code", () => {
  const press = (html: string) => {
    document.body.innerHTML = html;
    return pressSendsCode(document.body.firstElementChild as HTMLElement);
  };
  it("is one whose own text or name says so", () => {
    expect(press("<button>認証コードを送信する</button>")).toBe(true);
    expect(press("<button>Resend code</button>")).toBe(true);
    expect(press(`<input type="submit" value="SMSで認証コードを受け取る">`)).toBe(true);
  });
  it.each(["次へ", "送付先変更", "Send message", "確認し手続きへ進む", "ログイン"])(
    "is not %s",
    (text) => {
      expect(press(`<button>${text}</button>`)).toBe(false);
    },
  );
});
