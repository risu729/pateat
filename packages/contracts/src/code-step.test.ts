import { describe, expect, it } from "vitest";
import {
  agreesToSend,
  asksForCode,
  asksForCodeDestination,
  asksToSendCode,
  codeDestinationRefusal,
  codeHeading,
  codeWasSent,
  declinesToSend,
  goesOnToCode,
  mayHoldCode,
  observationAsksForCode,
} from "./code-step";
import type { LoginRecipe } from "./login/route-schema";
import type { LoginObservation } from "./observation";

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

  it.each([
    "以下のメールアドレスにワンタイムパスワードをお送りします。よろしいですか？ a@example.com はい いいえ",
    "ワンタイムパスワードを送信しますか?",
    "ご登録のメールアドレスに確認コードを送信します。\nよろしいでしょうか？",
    "メールが届かない場合は設定をご確認ください。ワンタイムパスワードをお送りします。よろしいですか？",
    "We'll send a verification code to p***@transfer.example. Is that OK? Yes No",
  ])("asks whether to send the code in %s", (text) => expect(asksToSendCode(text)).toBe(true));
  it.each([
    "ワンタイムパスワードを送信しました。",
    "ワンタイムパスワードを送信できませんでした。再度送信しますか？",
    "ワンタイムパスワードの送付先を変更します。よろしいですか？",
    "振込を実行します。ワンタイムパスワードを送信しますか？",
    "メールマガジンをお送りします。よろしいですか？",
    "ログアウトします。よろしいですか？",
    "We couldn't send your verification code. Send it again?",
    "We couldn't send your verification code. Send the verification code again?",
    "ワンタイムパスワードは送信されませんでした。もう一度送信しますか？",
    "ワンタイムパスワードの送信を中止します。よろしいですか？",
    "ワンタイムパスワードを送信しました。ログアウトしますか？",
    "ワンタイムパスワードを送信し、メールアドレスを削除します。よろしいですか？",
    "ワンタイムパスワードを送信し、端末を登録します。よろしいですか？",
    "taro@example.jpへの振込手続きです。 ワンタイムパスワードをお送りします。よろしいですか？",
    "ワンタイムパスワードをお送りします。規約に同意しますか？",
    "",
  ])("does not ask it in %j", (text) => expect(asksToSendCode(text)).toBe(false));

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
