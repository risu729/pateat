import { describe, expect, it } from "vitest";
import { asksForCode, codeHeading, mayHoldCode, observationAsksForCode } from "./code-step";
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
