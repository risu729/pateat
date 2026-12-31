import { afterEach, describe, expect, it } from "vitest";
import { codeApprovesOther, codeMovesMoney } from "./code-source";
import { confirmCodeField, pressSendsCode, showsCodeField, showsTypedCode } from "./confirm-code";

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

  // SBI Securities' page has this input beside this sentence (2026-12-25).
  const mailed = `<p>ご登録いただいているEメールアドレス宛に認証コードを記載したメールをお送りいたしました。
    入力欄に認証コードをご入力のうえ、「閲覧」ボタンを押下してください。</p>`;
  const plain = `<input type="text" name="authCode">`;
  const mail = `<input type="text" name="mailCode">`;
  const row = (header: string, input: string) =>
    `<table><tr><th>${header}</th><td>${input}</td></tr></table>`;
  it("is SBI Securities' input as its page has it, outside any form", () => {
    document.title = "口座管理｜SBI証券";
    document.body.innerHTML = `<header><form><input type="text" id="brand-search-text" name="i_stock_sec" placeholder="銘柄・銘柄コード"><input type="submit" value="株価検索"></form>
      <form><input type="text" id="site-search" placeholder="キーワード"></form></header><div id="main">
      <h1>内部者（インサイダー）登録のお手続きのお願い</h1>${mailed}
      <table><tr><td>認証コード ：</td><td class="mbody"><input type="text" id="authCode" name="authCode" maxlength="6"></td></tr></table>
      <input type="button" name="authcodebtn" value="閲覧" disabled><input type="button" value="戻る"></div>`;
    const found = confirmCodeField(document);
    expect(found?.input.id).toBe("authCode");
    expect({ sent: found?.sent, money: found?.money }).toEqual({ sent: true, money: false });
  });

  it.each([
    ["its name alone", plain],
    ["its name, though a label asks for digits", `<label>半角数字 ${plain}</label>`],
    ["its name, though its label says how it came", `<label>Eメールの認証コード ${plain}</label>`],
    ["its ID alone", `<input type="text" id="verification_code" maxlength="8">`],
    ["its row's header", row("認証コード", `<input type="text" name="field1">`)],
    ["its row's header and its name", row("認証コード", plain)],
    ["its name, with room for more", `<input type="text" name="authCode" maxlength="20">`],
    ["its label, with room for more", `<label>認証コード <input maxlength="12"></label>`],
    [
      "its name, with room for more numbers",
      `<input type="tel" inputmode="numeric" name="authCode" maxlength="12">`,
    ],
    ["its name, with room for four", `<input type="text" name="authCode" maxlength="4">`],
    [
      "its definition's term",
      `<dl><dt>認証コード</dt><dd><input type="text" name="field1"></dd></dl>`,
    ],
  ])("is an input the page names a code's by %s", (_, inner) => {
    const field = page(`${mailed}${inner}`, { heading: "お客さま情報", button: "閲覧" });
    expect(field).toMatchObject({ sent: true, money: false });
    expect(field?.input).toBe(document.querySelector("input"));
    expect(showsCodeField(document)).toBe(true);
    expect(showsTypedCode(document)).toBe(false);
    field!.input.value = "482913";
    expect(confirmCodeField(document)).toBeUndefined();
    expect(showsCodeField(document)).toBe(true);
    expect(showsTypedCode(document)).toBe(true);
  });

  it.each([
    ["an input nothing names", `${mailed}<input type="text" name="field1">`],
    ["one its label names something else", `${mailed}<label>会員番号 ${plain}</label>`],
    ["one its row's header names something else", `${mailed}${row("会員番号", plain)}`],
    ["one of a postal code", `${mailed}${row("郵便番号", mail)}`],
    ["one of a ZIP code", `${mailed}<label>ZIP code ${mail}</label>`],
    ["one that only its name says takes a mail's code", `${mailed}${mail}`],
    ["one of a coupon", `${mailed}<label>クーポンコード ${plain}</label>`],
    ["one of an invitation", `${mailed}<label>招待コード ${plain}</label>`],
    [
      "one of a booking",
      `${mailed}<label>Booking reference <input type="text" name="confirmationCode"></label>`,
    ],
    [
      "one whose hint names something else",
      `${mailed}<input type="text" name="authCode" placeholder="会員番号">`,
    ],
    [
      "one whose header names something else than its label",
      `${mailed}${row("会員番号", `<label>半角 ${plain}</label>`)}`,
    ],
    [
      "a short number whose header names something else",
      `${mailed}${row("郵便番号", `<input type="tel" maxlength="7" name="field1">`)}`,
    ],
    ...["画像認証", "合言葉", "乱数表", "マイナンバー", "フリガナ", "金額", "数量"].flatMap(
      (text) => [
        [`one its label calls ${text}`, `${mailed}<label>${text} ${plain}</label>`],
        [
          `a short number its row's header calls ${text}`,
          `${mailed}${row(text, `<input type="tel" name="authCode" maxlength="6">`)}`,
        ],
      ],
    ),
    ["one its label names something unknown", `${mailed}<label>企業コード ${plain}</label>`],
    ["one too short for a code", `${mailed}<input type="text" name="authCode" maxlength="3">`],
    ["one that takes the code's address", `${mailed}<input type="text" name="authCodeMail">`],
    ["one marked as another value's", `${mailed}<input name="authCode" autocomplete="email">`],
    ["a password's", `${mailed}<input type="password" name="authCode">`],
    ["one on a page that names no code", `<p>コードを入力してください。</p>${plain}`],
    ["one for an app's code", `<p>認証アプリに表示されたコードを入力してください。</p>${plain}`],
  ])("is not %s", (_, inner) => {
    expect(page(inner)).toBeUndefined();
  });

  const verify = `<input name="verifyCode" maxlength="6">`;
  const picture = "<p>画像に表示されている認証コードを入力してください。</p>";
  it.each([
    ["the page's words", `${picture}<div><img alt=""><span>*</span></div><div>${verify}</div>`],
    [
      "the page's words in English",
      `<p>Enter the verification code shown in the image.</p><div>${verify}</div>`,
    ],
    ["the page's words, for a number", `${picture}<div><input type="tel" maxlength="6"></div>`],
    [
      "the page's words, beside a label",
      `${picture}<hr><div><label>認証コード ${verify}</label></div>`,
    ],
    [
      "the page's words, broken over lines",
      `<p>画像に表示されている認証コードを<br>入力してください。</p><div>${verify}</div>`,
    ],
    [
      "the page's heading",
      `<h2>画像認証</h2><p>認証コードを入力してください。</p><div>${verify}</div>`,
    ],
    ["its own label, on a page that sent one", `${said}<label>画像の認証コード ${verify}</label>`],
    [
      "the text beside it, on a page that sent one",
      `${said}<table><tr><td>画像に表示されている認証コード</td><td>${verify}</td></tr></table>`,
    ],
    [
      "its description, on a page that sent one",
      `${said}<div><input name="verifyCode" maxlength="6" aria-describedby="d"></div><p id="d">Characters shown in the picture</p>`,
    ],
    ["its name, on a page that sent one", `${said}<input name="captchaVerifyCode">`],
  ])("is none for a picture's characters by %s", (_, inner) => {
    expect(page(inner)).toBeUndefined();
    expect(showsCodeField(document)).toBe(false);
    // The mailed code's field beside it is the one.
    expect(page(`${inner}${said}${code}`)?.input.id).toBe("code");
  });

  it("is a sent code's field on a page that also speaks of a picture", () => {
    expect(page(`<p>画像認証が完了しました。</p>${mailed}<div>${plain}</div>`)?.input.name).toBe(
      "authCode",
    );
    expect(page(`${picture}${code}`)?.input.id).toBe("code");
  });

  it.each([
    "<footer>画像・文字等の無断転載を禁じます</footer>",
    "<footer>All text and images © Example</footer>",
    "<p>登録番号 第123号</p><p>画像はイメージです。</p>",
  ])("is a labelled one on a page that says %s", (note) => {
    const asked = "<p>メールに記載の認証コードを入力してください。</p>";
    expect(page(`${asked}<label>認証コード ${verify}</label>${note}`)?.input.name).toBe(
      "verifyCode",
    );
  });

  it.each([
    "Access code",
    "2FA code",
    "Phone code",
    "ログインコード",
    "確認用コード",
    "電話認証番号",
    "携帯認証コード",
    "トークン",
    "G-",
  ])("is a numeric one named a code's that its label calls %s", (label) => {
    const otp = `<label>${label} <input name="otp" inputmode="numeric" maxlength="6"></label>`;
    expect(page(`<p>Enter the verification code we emailed you.</p>${otp}`)?.input.name).toBe(
      "otp",
    );
  });

  it.each(["quantity", "stockCode"])("is not shown by an unrelated number named %s", (name) => {
    const other = `<input type="tel" name="${name}" maxlength="5">`;
    expect(page(other, { heading: "カート", button: "次へ" })).toBeUndefined();
    expect(showsCodeField(document)).toBe(false);
  });

  it("is a short number beside a code's words, though its name says a phone's", () => {
    expect(page(`${mailed}<input type="tel" name="phoneCode" maxlength="6">`)?.input.name).toBe(
      "phoneCode",
    );
  });

  const stock = `<input type="tel" maxlength="4" name="stockCode">`;
  const short = `<input type="tel" maxlength="4" name="q">`;
  it.each([
    ["in a search of its own", `<form>${stock}</form>`, ""],
    ["whose name says something else, in no form", stock, ""],
    ["that nothing names, in another form", `<form>${short}</form>`, ""],
    [
      "whose label names something else, in the same form",
      "",
      `<label>銘柄コード <input type="tel" maxlength="4" name="q"></label>`,
    ],
  ])("is the named input beside a short number %s", (_, before, beside) => {
    page(`${mailed}${plain}${beside}`);
    document.body.insertAdjacentHTML("afterbegin", before);
    expect(confirmCodeField(document)?.input.name).toBe("authCode");
    // So with one the page marks as a code's.
    page(`${mailed}${code}${beside}`);
    document.body.insertAdjacentHTML("afterbegin", before);
    expect(confirmCodeField(document)?.input.id).toBe("code");
  });

  it.each([
    ["in the same form", "", short],
    ["in a form that says a code was sent", `<form>${said}${short}</form>`, ""],
    ["named a code's in another form", `<form>${plain}</form>`, ""],
  ])("is nothing beside another that may be the code's, %s", (_, before, beside) => {
    page(`${mailed}${plain}${beside}`);
    document.body.insertAdjacentHTML("afterbegin", before);
    expect(confirmCodeField(document)).toBeUndefined();
    expect(showsCodeField(document)).toBe(true);
  });

  it("is the marked input where another is only named", () => {
    expect(page(`${mailed}${code}`)?.input.id).toBe("code");
    document.querySelector("form")!.insertAdjacentHTML("afterend", `<form>${plain}</form>`);
    expect(confirmCodeField(document)?.input.id).toBe("code");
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
    "Select the pictures in any order",
    "The order does not matter",
    "The order doesn\u{2019}t matter",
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
