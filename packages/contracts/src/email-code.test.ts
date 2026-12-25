import { describe, expect, it } from "vitest";
import { codeDestinationRefusal, emailCodeRefusal, namesEmailCode, sendsCode } from "./email-code";
import { ownCodeDestinationRefusal } from "./own-code-page";
import { destinationsIn, saysWhereCodeGoes } from "./send-question";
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
    "メールで受け取る",
    "Send email code",
    "Use email code",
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
    "メールアドレス確認",
    "メールアドレス認証する",
    "メール確認",
    "Email me my password",
    "Send me my password by email",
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
    "a***@example.com に認証コードを送信します",
    "[email] に認証コードをお送りします",
    "We'll send a verification code to your email. It lasts 10 minutes.",
    "We'll send a verification code to a***@example.com.",
    "We will send a verification code to ***-***-1234.",
    "A verification code will be sent to your phone number ending in 12",
  ])("goes with %j", (text) => expect(saysWhereCodeGoes(text)).toBe(true));
  it.each([
    "認証コードが送信されます",
    "認証コードをメールアドレスに送信しました",
    "認証コードのメールが届かない場合は再送信してください",
    "メールアドレスの変更には認証コードを送信します",
    "以下のメールアドレスにお知らせが送信されます",
    "We sent a verification code to your email",
    "We have just sent a verification code to your email",
    "Verification code sent to your email address",
    "メールアドレスに認証コードを送りました",
    "メールアドレスに認証コードを送信しています",
    "You will receive a phone call with your verification code",
    "ご登録の電話番号に自動音声で認証コードを通知します",
    "登録するメールアドレスに認証コードを送信します",
    "To add this phone number we will send a verification code to it",
    "If you want, we can send a verification code to your phone",
  ])("does not go with %j", (text) => expect(saysWhereCodeGoes(text)).toBe(false));
});

describe("the addresses and numbers a page shows", () => {
  it.each<[string, number]>([
    ["V会員番号 0000000000000000 p*****1@example.com", 1],
    ["a***@example.com a***@example.comに認証コードを送信します", 1],
    ["We'll send it to a***@example.com. a***@example.com", 1],
    ["a***@example.com\nb***@example.com", 2],
    ["***-***-1234\n***-***-5678", 2],
    ["090-1234-5678\na***@example.com", 2],
    ["ending in 12\nending in 34", 2],
    ["認証コードは10分間有効です", 0],
    ["09012345678\n08012345678", 2],
    ["(555) 123-4567\n555-123-4568", 2],
    ["090-####-1234\n090(1234)5678", 2],
    ["t○○○@example.com\n下4桁 1234", 2],
    ["a***@example.comb***@example.com", 2],
    ["***34\n***56", 2],
    ["•• 34\n•• 56", 2],
    ["*1234\n**5678", 2],
    ["090-1234-5678 080-1234-5678", 2],
    ["***-***-1234 ***-***-5678", 2],
    ["+81 90 1234 5678 +81 80 1234 5678", 2],
    ["555.123.4567\n090−1234−5678", 2],
    ["末尾1234\nends with 34", 2],
    ["4111 1111 1111 1111", 0],
    ["************3456\n0120-123-456\na***@example.com", 1],
  ])("in %j are %i", (text, count) => expect(destinationsIn(text).size).toBe(count));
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
    ["two-step verification to set up", { headings: ["2段階認証の設定"] }],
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
    ["an address to register", { headings: ["メールアドレスの登録"] }],
    ["two-step verification to set up", { nearButtons: ["2段階認証の設定", ...send.nearButtons!] }],
    ["a number to add", { title: "Add a phone number" }],
    ["an account to delete", { title: "Delete your account" }],
    [
      "a code already sent",
      {
        nearButtons: [
          "認証コードを送信しました。",
          "以下のメールアドレスに認証コードが送信されます",
        ],
      },
    ],
  ])("sends none with %s", (_, change) => {
    const page = { ...send, ...change };
    expect(codeDestinationRefusal(page, at(page))).toBe(true);
  });

  const said = "以下のメールアドレスに認証コードが送信されます";
  // Each as the title, a heading and a short line beside 「本人認証」.
  it.each([
    "会員情報の登録",
    "ご登録手続き",
    "ユーザー登録",
    "お客様情報の登録",
    "初回登録",
    "口座開設",
    "メールアドレスのご登録",
    "ブラウザの登録",
    "パスワードをお忘れの方",
    "パスワードのリセット",
    "チャージ",
    "ポイント交換",
    "Create your account",
    "Create account",
    "Registration",
    "Activate your account",
    "Password recovery",
    "Recover your account",
    "Account recovery",
    "Resetting your password",
    "Send money",
    "Refund",
    "New phone number",
    "Edit phone number",
    "ご入会",
    "パスワードが分からない方",
    "Unlock your account",
    "Can't sign in",
  ])("presses nothing on a page for %j", (text) => {
    for (const change of [
      { title: `${text}｜ポイントサイト` },
      { headings: [text] },
      { nearButtons: ["本人認証", text, said] },
    ]) {
      const sends = { ...send, ...change };
      expect(codeDestinationRefusal(sends, at(sends))).toBe(true);
      const offers = { ...method, ...change };
      expect(emailCodeRefusal(offers, at(offers))).toBe(true);
    }
  });

  it.each([
    ["以下の電話番号に認証コードを送信します。", "自動音声でコードをお知らせします。"],
    ["ご登録の電話番号に電話で認証コードをお送りします"],
    ["We will send a verification code by phone to ***-***-1234."],
    ["We'll send a verification code to your phone.", "You will receive an automated call."],
    ["お電話いたします。", said],
    ["Your phone will ring.", said],
    ["認証コードは送信済みです。", said],
    ["コードをお届けしました。", said],
    ["Your code is on its way.", said],
    ["ご登録のため、メールアドレスに認証コードを送信します"],
  ])("has no code sent where the page says %j", (...near) => {
    const page = { ...send, nearButtons: ["本人認証", ...near] };
    expect(codeDestinationRefusal(page, at(page))).toBe(true);
  });

  it("asks for no second code by email", () => {
    const near = ["本人認証", "認証コードをSMSに送信しました。", "別の方法をお選びください。"];
    const page = { ...method, nearButtons: near };
    expect(emailCodeRefusal(page, at(page))).toBe(true);
  });

  it.each<[string, Partial<LoginObservation>, boolean]>([
    ["how long a code lasts", { nearButtons: ["認証コードの有効期限は10分です", said] }, false],
    [
      "a heading of known words",
      { headings: ["Verify your identity"], nearButtons: [said] },
      false,
    ],
    ["a name of the site alone", { title: "ポイントサイト", nearButtons: [said] }, true],
    ["a heading of other words", { headings: ["ポイントサイト"] }, true],
  ])("reads a page with %s", (_, change, refused) => {
    const page = { ...send, ...change };
    expect(codeDestinationRefusal(page, at(page))).toBe(refused);
  });
});

// A page that takes the code itself and sends it only once its own button is pressed (ADR 0092
// amendment of 2026-12-25), as SmartEX's is described after the password.
describe("a page whose own button sends the code its input takes", () => {
  const own = (change: Partial<LoginObservation> = {}): LoginObservation => ({
    ...send,
    title: "ワンタイムパスワード入力",
    headings: ["ワンタイムパスワード入力", "STEP1 SMS送信", "STEP2 ワンタイムパスワード入力"],
    nearButtons: undefined,
    nearCode: ["STEP1で受信したワンタイムパスワードを入力後、「OK 次へ」ボタンを押してください。"],
    candidates: [
      button("c1", "SMS送信"),
      { ...field, id: "c2", label: "ワンタイムパスワード *必須" },
      button("c3", "OK 次へ", { transparent: true }),
    ],
    ...change,
  });
  const refused = (page: LoginObservation, id = "c1") => {
    const at = (wanted: string) => page.candidates.find((candidate) => candidate.id === wanted)!;
    return ownCodeDestinationRefusal(page, at(id), at("c2"));
  };
  const beside = (...more: LoginObservation["candidates"]) => ({
    candidates: [...own().candidates, ...more],
  });

  it("is one the login presses, by that button alone", () => {
    expect(refused(own())).toBe(false);
    expect(refused(own(), "c3")).toBe(true);
    // No page without an input is one, and this one is not one of those.
    expect(codeDestinationRefusal(own(), own().candidates[0]!)).toBe(true);
  });
  it("is one beside controls that say nothing of a code, and a link that only helps", () => {
    const link = { role: "link" as const };
    const more = [
      button("c4", "ログイン画面に戻る", link),
      button("c5", "コードが届かない場合はこちら", link),
    ];
    expect(refused(own(beside(...more)))).toBe(false);
    expect(refused(own(beside({ ...more[1]!, role: "button" })))).toBe(true);
  });
  it("is one in English too", () => {
    const words = {
      title: "Log in",
      headings: ["Enter your one-time password"],
      nearCode: ["We will send a one-time password to your phone. Press Send SMS."],
    };
    const [, input] = own().candidates;
    const candidates = [
      button("c1", "Send SMS"),
      { ...input!, label: "One-time password" },
      button("c3", "Verify"),
    ];
    expect(refused(own({ ...words, candidates }))).toBe(false);
  });
  it.each<[string, Partial<LoginObservation>]>([
    ["says a code was sent", { nearCode: ["ワンタイムパスワードを送信しました。"] }],
    ["offers to send it again", beside(button("c4", "再送信"))],
    ["sends one another way too", beside(button("c4", "メール送信"))],
    ["sends a new one", beside(button("c4", "新しいコードを送信"))],
    ["sends one more", beside(button("c4", "もう一回送信"))],
    ["sends one to another number", beside(button("c4", "別の番号に送信"))],
    ["changes the number", beside(button("c4", "電話番号を変更する", { role: "link" }))],
    ["changes the number in English", beside(button("c4", "Use a different phone number"))],
    ["has another field", beside({ ...field, id: "c4", label: "電話番号" })],
    ["asks to agree", beside({ ...field, id: "c4", role: "checkbox", label: "規約に同意する" })],
    ["asks where the code goes", { headings: ["ワンタイムパスワード送付先の選択"] }],
    ["confirms a payment", { title: "お支払いの確認" }],
    ["edits the profile", { nearCode: ["お客様情報の編集には、認証コードの入力が必要です。"] }],
    ["changes a number", { headings: ["電話番号の変更"] }],
    ["tells the code in a call", { nearCode: ["自動音声でワンタイムパスワードをお伝えします"] }],
  ])("is none that %s", (_, change) => expect(refused(own(change))).toBe(true));
});
