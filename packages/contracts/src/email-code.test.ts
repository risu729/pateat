import { describe, expect, it } from "vitest";
import {
  codeDestinationRefusal,
  emailCodeRefusal,
  namesEmailCode,
  saysWhereCodeGoes,
  sendsCode,
} from "./email-code";
import type { LoginObservation, ObservedCandidate } from "./observation";

// A choice of how to confirm a sign-in, and a page with one button that sends the code, as V
// Point's are described (ADR 0092 amendment of 2026-12-25). Synthetic origin.
const button = (id: string, label: string, more: Partial<ObservedCandidate> = {}) =>
  ({ id, role: "button", target: { by: "text", value: label }, label, ...more }) as const;
const method: LoginObservation = {
  version: 1,
  origin: "https://points.example",
  path: "/login/method",
  language: "ja",
  title: "認証方法選択｜ポイントサイト",
  nearButtons: [
    "本人認証",
    "登録されているメールアドレスに 認証コードが送信されます",
    "登録されている電話番号から 電話をかけて認証します",
  ],
  complete: true,
  candidates: [
    button("c1", "Eメールで認証する"),
    button("c2", "電話で認証する"),
    button("c3", "戻る"),
  ],
};
const send: LoginObservation = {
  ...method,
  path: "/login/send",
  title: "確認コード送付｜ポイントサイト",
  nearButtons: ["本人認証", "会員番号", "以下のメールアドレスに認証コードが送信されます"],
  candidates: [button("c1", "認証コードを送信する"), button("c2", "戻る")],
};
const field: ObservedCandidate = {
  id: "c9",
  role: "text",
  target: { by: "id", value: "memo" },
  label: "メモ",
};

describe("a button that takes a mailed code", () => {
  it.each([
    "Eメールで認証する",
    "Ｅメールで認証する",
    "メールで認証",
    "メール認証",
    "メールアドレスで本人確認する",
    "メールで認証コードを受け取る",
    "認証コードをメールで送信",
    "Verify by email",
    "Verify it's you with your email",
    "Use email verification",
    "Email me a code",
    "Email verification code",
    "Send code to my email",
    "Get a one-time code by e-mail",
  ])("is %j", (text) => expect(namesEmailCode(text)).toBe(true));

  it.each([
    "電話で認証する",
    "SMSで認証する",
    "戻る",
    "次へ",
    "メールアドレスを確認する",
    "メールアドレスを変更する",
    "メールアドレスを登録する",
    "メールが届かない場合",
    "メールまたは電話で認証する",
    "メールでログイン",
    "メール",
    "Email",
    "Continue with email",
    "Email me a link",
    "Confirm your email",
    "Verify by email or phone",
    "Verify another way",
    "Change email",
  ])("is not %j", (text) => expect(namesEmailCode(text)).toBe(false));
});

describe("a button that sends a code", () => {
  it.each(["認証コードを送信する", "コードを送信", "Send code", "Get a code"])("is %j", (text) =>
    expect(sendsCode(text)).toBe(true),
  );
  it.each(["次へ", "送信", "メール送信", "Send", "Continue", "認証コードを再送する", "戻る"])(
    "is not %j",
    (text) => expect(sendsCode(text)).toBe(false),
  );
  it.each([
    "以下のメールアドレスに認証コードが送信されます",
    "登録されている電話番号に確認コードを送信します。",
    "We'll send a verification code to your email. It lasts 10 minutes.",
  ])("goes with %j", (text) => expect(saysWhereCodeGoes(text)).toBe(true));
  it.each([
    "認証コードが送信されます",
    "認証コードをメールアドレスに送信しました",
    "認証コードのメールが届かない場合は再送信してください",
    "メールアドレスの変更には認証コードを送信します",
    "以下のメールアドレスにお知らせが送信されます",
    "We sent a verification code to your email",
    "If you want, we can send a verification code to your phone",
  ])("does not go with %j", (text) => expect(saysWhereCodeGoes(text)).toBe(false));
});

describe("a described page", () => {
  const at = (page: LoginObservation, id = "c1") =>
    page.candidates.find((candidate) => candidate.id === id)!;

  it("offers a mailed code by its one button", () => {
    expect(emailCodeRefusal(method, at(method))).toBe(false);
    expect(emailCodeRefusal(method, at(method, "c2"))).toBe(true);
  });
  it.each<[string, Partial<LoginObservation>]>([
    [
      "a second button for the mail",
      { candidates: [...method.candidates, button("c4", "メール認証")] },
    ],
    ["an input", { candidates: [...method.candidates, field] }],
    ["no word of a code", { nearButtons: ["本人認証"] }],
    ["a payment", { title: "お支払いの確認" }],
    ["a password's reset", { headings: ["パスワードの再設定"] }],
    ["a click layer", { candidates: [button("c1", "メールで認証", { overlaid: true })] }],
  ])("offers none with %s", (_, change) => {
    const page = { ...method, ...change };
    expect(emailCodeRefusal(page, at(page))).toBe(true);
  });

  it("sends a code by its one button without a heading that asks where", () => {
    expect(codeDestinationRefusal(send, at(send))).toBe(false);
    expect(codeDestinationRefusal(send, at(send, "c2"))).toBe(true);
    // The choice of a way sends nothing by itself.
    expect(codeDestinationRefusal(method, at(method))).toBe(true);
  });
  it.each<[string, Partial<LoginObservation>]>([
    ["a button that only goes on", { candidates: [button("c1", "次へ")] }],
    ["no text that says where the code goes", { nearButtons: ["本人認証", "会員番号"] }],
    ["an input", { candidates: [...send.candidates, field] }],
    ["an order", { title: "ご注文の確認" }],
    ["a registration", { headings: ["新規会員登録"] }],
  ])("sends none with %s", (_, change) => {
    const page = { ...send, ...change };
    expect(codeDestinationRefusal(page, at(page))).toBe(true);
  });
});
