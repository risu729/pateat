import { describe, expect, it } from "vitest";
import {
  agreesToSend,
  asksForCode,
  asksForCodeDestination,
  codeHeading,
  codeWasSent,
  declinesToSend,
  goesOnToCode,
  mayHoldCode,
  namesCodeInput,
  observationAsksForCode,
  asksForCodeLabel,
  sendsCodeLabel,
} from "./code-step";
import { codeDestinationRefusal } from "./email-code";
import type { LoginRecipe } from "./login/route-schema";
import type { LoginObservation } from "./observation";

describe("an input that names a one-time code as what it takes (ADR 0029 amendment of 2026-12-25)", () => {
  it.each([
    ["認証コード"],
    ["", "認証コード"],
    ["確認コード 必須", "6桁の数字"],
    ["ワンタイムパスワード"],
    ["Enter your verification code"],
    ["One-time password"],
    ["One-time PIN"],
    ["One-time verification password"],
    ["ワンタイムパスコード"],
    ["OTP"],
  ])("takes %j %j", (...texts) => {
    expect(namesCodeInput(texts.filter((text) => text !== undefined))).toBe(true);
  });

  it.each([
    ["メールアドレス"],
    ["認証コードを受け取るメールアドレス"],
    ["パスワードまたはワンタイムパスワード"],
    ["Email", "We'll send a verification code"],
    ["Email", "Verification code"],
    ["Login", "Code client"],
    ["Login code"],
    ["お客さま認証番号"],
    ["お客様番号", "認証番号"],
    ["契約者番号または認証コード"],
    ["暗証番号またはワンタイムパスワード"],
    ["Member number or verification code"],
    ["PIN or one-time code"],
    ["Password or one-time code"],
    ["User ID or OTP"],
    ["Security code"],
    ["お客様コード"],
    ["お客様認証コード"],
    ["お客さま確認コード"],
    ["契約者確認コード"],
    ["企業認証コード"],
    ["Customer authentication code"],
    ["UserID or OTP"],
    ["Login", "Verification code"],
    ["Passcode or one-time code"],
    ["パスコードまたは認証コード"],
    ["ログイン名または確認コード"],
    ["Telephone / OTP"],
  ])("does not take %j %j", (...texts) => {
    expect(namesCodeInput(texts.filter((text) => text !== undefined))).toBe(false);
  });
});

describe("a heading that asks for a one-time code (ADR 0029 amendment of 2026-12-24)", () => {
  it.each([
    "ワンタイムパスワード送付用メールアドレス選択",
    "確認コードの送信先を選択してください",
    "認証コードの受取方法をお選びください",
    "Choose how to get your verification code",
    "Where should we send your one-time code?",
    "Select where to receive the OTP",
    "How would you like to receive your verification code?",
  ])("asks where to send the code in %s", (text) => {
    expect(codeHeading(text)).toBe("destination");
  });

  it.each([
    "ワンタイムパスワードの入力",
    "ﾜﾝﾀｲﾑﾊﾟｽﾜｰﾄﾞの入力",
    "ワンタイム・パスワードを入力",
    "確認 コードを入力",
    "メールに届いた認証コードを入力",
    "OTP入力",
    "Enter your verification code",
    "Enter the one-time passcode we sent",
    "Enter OTP",
    "Enter your one-time security code",
    "Enter your verification code to help us protect your account",
  ])("asks to enter the code in %s", (text) => {
    expect(codeHeading(text)).toBe("enter");
  });

  it.each([
    // Names the code only, or another task with it.
    "ワンタイムパスワード",
    "ワンタイムパスワードの送付先メールアドレス変更",
    "ワンタイムパスワードの設定",
    "ワンタイムパスワード（トークン）のお申し込み",
    "ワンタイムパスワードの入力について",
    "ワンタイムパスワードの入力方法",
    "ワンタイムパスワードとは？",
    "Verification codes",
    "Change where to get your verification code",
    "Set up how you receive verification codes",
    "How to get your verification code",
    "How we deliver verification codes",
    "Get one-time passwords in the app: how it works",
    // No one-time code: a card's, an order's, or none.
    "セキュリティコードを入力",
    "Enter your security code",
    "Enter your confirmation code",
    "Enter your promo code",
    "お届け先を選択",
    "端末情報の登録",
    "ログアウト",
    "",
  ])("asks nothing in %s", (text) => {
    expect(codeHeading(text)).toBeUndefined();
  });
});

describe("a page that asks for a one-time code", () => {
  it("needs an input for a code it asks to enter, not for where to send it", () => {
    expect(asksForCode(["ワンタイムパスワードの入力"], () => false)).toBe(false);
    expect(asksForCode(["ワンタイムパスワードの入力"], () => true)).toBe(true);
    expect(asksForCode(["ワンタイムパスワード送付用メールアドレス選択"], () => false)).toBe(true);
    expect(asksForCode(["マイページ"], () => true)).toBe(false);
  });

  const page: LoginObservation = {
    version: 1,
    origin: "https://bank.example",
    path: "/risk",
    language: "ja",
    complete: true,
    title: "Example Bank | リスクベース認証",
    candidates: [
      { id: "c1", role: "link", target: { by: "text", value: "ログアウト" }, label: "ログアウト" },
    ],
  };
  it("takes any input a code may go in, and no other", () => {
    for (const input of [
      { role: "text" },
      { role: "text", maxLength: 1 },
      { role: "text", maxLength: 6, autocomplete: "off" },
      { role: "password", maxLength: 6 },
      { role: "tel", maxLength: 6, autocomplete: "one-time-code" },
      { role: "number" },
    ] as const)
      expect(mayHoldCode(input)).toBe(true);
    for (const input of [
      { role: "email" },
      { role: "button" },
      { role: "text", maxLength: 3 },
      { role: "text", maxLength: 50 },
      { role: "text", autocomplete: "username" },
      { role: "password", autocomplete: "current-password" },
    ] as const)
      expect(mayHoldCode(input)).toBe(false);
  });
  it("reads a described page's headings and code input, never its title", () => {
    expect(observationAsksForCode(page)).toBe(false);
    expect(
      observationAsksForCode({
        ...page,
        headings: ["ワンタイムパスワード送付用メールアドレス選択"],
      }),
    ).toBe(true);
    const entry = { ...page, headings: ["ワンタイムパスワードの入力", "端末情報の登録"] };
    expect(observationAsksForCode(entry)).toBe(false);
    // A text input of 6 characters, which only the judge may name a code field.
    expect(
      observationAsksForCode({
        ...entry,
        candidates: [
          ...page.candidates,
          {
            id: "c2",
            role: "text",
            target: { by: "id", value: "form01" },
            label: "ワンタイム 必須 パスワード",
            maxLength: 6,
          },
        ],
      }),
    ).toBe(true);
    expect(observationAsksForCode({ ...page, title: "確認コードの送信先を選択" })).toBe(false);
  });
});

describe("a page that asks where to send a sign-in's code (ADR 0092 amendment of 2026-12-24)", () => {
  const heading = "ワンタイムパスワード送付用メールアドレス選択";
  it("asks by a heading, with no heading or title of a payment or change", () => {
    expect(asksForCodeDestination([heading], "ゆうちょダイレクト")).toBe(true);
    expect(asksForCodeDestination(["Choose where to get your verification code"])).toBe(true);
    expect(asksForCodeDestination(["ワンタイムパスワードの入力"])).toBe(false);
    expect(asksForCodeDestination([heading, "振込先の確認"])).toBe(false);
    expect(asksForCodeDestination([heading], "Confirm your payment")).toBe(false);
  });

  it.each([
    "次へ",
    "次へ進む",
    "次へ ＞",
    "送信する",
    "認証コードを送信",
    "コードを送信",
    "ワンタイムパスワードを送付",
    "Next",
    "Send code",
    "Send one-time password",
  ])("goes on with %s", (text) => expect(goesOnToCode(text)).toBe(true));
  it.each(["戻る", "ログアウト", "アドレスを登録", "次回から表示しない", "Try another way", ""])(
    "does not go on with %j",
    (text) => expect(goesOnToCode(text)).toBe(false),
  );
  it("tells the answers of a question apart", () => {
    for (const text of ["はい", "OK", "Yes", "送信する"]) expect(agreesToSend(text)).toBe(true);
    for (const text of ["いいえ", "キャンセル", "No", "Cancel"]) {
      expect(declinesToSend(text)).toBe(true);
      expect(agreesToSend(text)).toBe(false);
    }
  });

  const next = {
    id: "c5",
    role: "link" as const,
    target: { by: "text" as const, value: "次へ" },
    label: "次へ",
  };
  it("refuses a page with a field or another heading, and a button that does not only go on", () => {
    const page = { candidates: [next], headings: [heading] };
    expect(codeDestinationRefusal(page, next)).toBe(false);
    expect(codeDestinationRefusal(page, { ...next, role: "button" })).toBe(false);
    expect(codeDestinationRefusal({ ...page, headings: ["端末情報の登録"] }, next)).toBe(true);
    const named = { ...next, target: { by: "id" as const, value: "next" } };
    expect(codeDestinationRefusal(page, named)).toBe(false);
    expect(codeDestinationRefusal(page, { ...named, label: "アドレスを変更" })).toBe(true);
    const { label: _label, ...unnamed } = named;
    expect(codeDestinationRefusal(page, unnamed)).toBe(true);
    expect(codeDestinationRefusal(page, { ...next, role: "checkbox" })).toBe(true);
    const field = { id: "c6", role: "tel" as const, target: { by: "id" as const, value: "tel" } };
    expect(codeDestinationRefusal({ ...page, candidates: [next, field] }, next)).toBe(true);
  });

  it("takes a code as sent by its page's words, or after the recipe chose where it goes", () => {
    const base = { handlers: [] } as unknown as LoginRecipe;
    const chosen = {
      handlers: [{ kind: "code-destination", path: "/a", target: next.target, channel: "email" }],
    } as unknown as LoginRecipe;
    expect(codeWasSent(base, "sent")).toBe(true);
    expect(codeWasSent(base, "")).toBe(false);
    expect(codeWasSent(chosen, "")).toBe(true);
    expect(codeWasSent(chosen, undefined)).toBe(true);
    expect(codeWasSent(chosen, "authenticator")).toBe(false);
  });
});

describe("a control whose text names a code and sending it (ADR 0035 amendment of 2026-12-25)", () => {
  it.each([
    "認証コードを送信する",
    "認証コードを再送信",
    "コードを送信",
    "コードを再送する",
    "SMSで認証コードを受け取る",
    "ワンタイムパスワードをメールで送信",
    "確認コードを送付",
    "Send code",
    "Resend code",
    "Send the code again",
    "Send verification code",
    "Send me a one-time password",
    "Get verification code by email",
  ])("sends one in %j", (text) => expect(sendsCodeLabel(text)).toBe(true));

  it.each([
    "次へ",
    "送信",
    "Continue",
    "確認し手続きへ進む",
    "認証コードの送付先変更",
    "ワンタイムパスワードの送付先を設定",
    "認証コードを入力して送信",
    "認証コードを受け取れない方はこちら",
    "Didn't receive the verification code?",
    "How to get your verification code",
    "Send message",
    "Send",
    "QRコードを送信",
    "Send gift code",
    "Verification code",
  ])("sends none in %j", (text) => expect(sendsCodeLabel(text)).toBe(false));

  it.each([
    ["認証コードを再送する", true],
    ["コードを再送信", true],
    ["もう一度認証コードを送信する", true],
    ["新しい認証コードを送信する", true],
    ["SMSで認証コードを受け取る", true],
    ["Resend code", true],
    ["Send a new verification code", true],
    ["Get verification code by email", true],
    // It may send the code that was typed in.
    ["認証コードを送信する", false],
    ["Send verification code", false],
    ["Send again", false],
    ["Verify", false],
  ])("asks the site for one in %j: %s", (text, asks) => expect(asksForCodeLabel(text)).toBe(asks));
});
