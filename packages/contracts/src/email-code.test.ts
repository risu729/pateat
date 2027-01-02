import { describe, expect, it } from "vitest";
import {
  codeDestinationRefusal,
  emailCodeRefusal,
  goesOnToDestination,
  namesAnotherWay,
  namesEmailCode,
  namesMailWay,
  registersDevice,
  sendsCode,
} from "./email-code";
import { ownCodeDestinationRefusal } from "./own-code-page";
import {
  addressesSentTo,
  destinationOffered,
  destinationsIn,
  foldMasks,
  saysWhereCodeGoes,
  sendsCodeTo,
} from "./send-question";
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
  it.each(["Verify by email p***@example.com", "メールで認証する（p***@example.com）"])(
    "is %j, which also shows the address",
    (text) => {
      expect(namesMailWay(text)).toBe(true);
      expect(namesEmailCode(text)).toBe(false);
    },
  );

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
    "アプリのダウンロード",
    "アプリで開く",
    "Download our app",
    "Open in the app",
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

describe("a button that says where it sends the code (#2708)", () => {
  it.each([
    ["Email code to p***@example.com", "email"],
    ["Email code to [email]", "email"],
    ["Email a one-time code to taro@example.com", "email"],
    ["Email me a security code at p***@example.com", "email"],
    ["Send a verification code to p***@example.com", "email"],
    ["Send code to [masked]", "email"],
    ["Send one-time password to p***@example.com", "email"],
    ["p***@example.comに認証コードを送信", "email"],
    ["p***@example.com 宛にコードを送信する", "email"],
    ["ワンタイムパスワードを p***@example.com に送る", "email"],
    ["Text code to +XX XXXXXXX34", "sms"],
    ["Text a code to [number]", "sms"],
    ["Send code to •••-•••-1234", "sms"],
  ])("%j sends it by %s", (text, by) => {
    expect(sendsCodeTo(text)).toBe(by);
    expect(namesMailWay(text)).toBe(by === "email");
  });
  it.each([
    "Email code",
    "Send code",
    "Email code to",
    "Email code to my friend",
    "Email password to p***@example.com",
    "Send my password to p***@example.com",
    "Email link to p***@example.com",
    "Email invoice to p***@example.com",
    "Email code to p***@example.com and q***@example.com",
    "Email code to p***@example.com or text 090-1234-5678",
    "Email code to 090-1234-5678",
    "Text code to p***@example.com",
    "Call +XX XXXXXXX34 with a code",
    "Resend code to p***@example.com",
    "Don't send code to p***@example.com",
    "Change p***@example.com",
    "Send a promo code to p***@example.com",
    "Send a QR code to p***@example.com",
    "Send 500 to p***@example.com",
    "p***@example.comを変更する",
    "p***@example.comに認証コードを再送信",
    "p***@example.comにパスワードを送信",
  ])("%j does not", (text) => expect(sendsCodeTo(text)).toBeUndefined());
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

describe("the address a page shows as where a code goes (ADR 0092 amendment of 2026-12-30)", () => {
  const shown = "q*****2@example.com";
  it.each([
    shown,
    `メール\n${shown}`,
    `ご登録のメールアドレスは\n${shown}`,
    `${shown} に認証コードを送信します。届かない場合はお問い合わせください。`,
    `以下のメールアドレスに認証コードを送信します\n${shown}`,
    `no-reply@site.example からのメールを受信できるよう設定してください。\n${shown}`,
    `We'll send a verification code to ${shown}.`,
  ])("is read from %j", (text) => expect(addressesSentTo(text)).toEqual([shown]));
  it.each([
    "no-reply@site.example からのメールを受信できるよう設定してください。",
    "メールアドレスに認証コードを送信します。no-reply@site.example から届きます。",
    "お問い合わせ: support@site.example",
    "ログイン中: someone@example.com",
    "Contact support@site.example if no code arrives.",
    "We'll send a verification code to your email. It comes from no-reply@site.example.",
  ])("is none in %j", (text) => expect(addressesSentTo(text)).toEqual([]));
  it.each([
    ["taro.yamada@exa...", "taro.yamada@exa***"],
    ["taro.yamada@exa…", "taro.yamada@exa***"],
    ["t____a@example.com", "t****a@example.com"],
    ["ta-----da@example.com", "ta*****da@example.com"],
    ["t・・・a@example.com", "t***a@example.com"],
    ["t■■a@example.com", "t**a@example.com"],
    ["tーーa@example.com", "t**a@example.com"],
    ["・taro_1-b@example.com", "taro_1-b@example.com"],
    ["o'brien@example.com", "o*brien@example.com"],
  ])("reads %j as %j", (text, read) => {
    expect(addressesSentTo(text)).toEqual([read]);
    expect([...destinationsIn(foldMasks(text))]).toEqual([read]);
  });
  it("reads two addresses beside a dot as two", () =>
    expect([...destinationsIn(foldMasks("a@example.com・b@example.com"))]).toEqual([
      "a@example.com",
      "b@example.com",
    ]));
});

describe("an option of where a code goes (ADR 0092 amendment of 2026-12-30)", () => {
  it.each<[string, "email" | "phone", number]>([
    ["a***@example.com", "email", 1],
    ["Eメール：ab***@example.com", "email", 1],
    ["携帯メールアドレス a***@example.com", "email", 1],
    ["登録済みのメールアドレス", "email", 0],
    ["電子メールで受け取る", "email", 0],
    ["E-mail", "email", 0],
    ["Mobile email a***@example.com", "email", 1],
    ["a***@example.com b***@example.com", "email", 2],
    ["SMS：090****1234", "phone", 1],
    ["携帯電話番号 ***-****-1234（SMS）", "phone", 1],
    ["090-1234-****", "phone", 1],
    ["音声通話(ご自宅の電話) 03-****-1234", "phone", 1],
    ["ショートメール", "phone", 0],
    ["Text message to •••-•••-1234", "phone", 1],
    ["Call me at (***) ***-1234", "phone", 1],
    ["電話で認証する", "phone", 0],
    ["電話をかけて認証する", "phone", 0],
    ["Verify by phone", "phone", 0],
    ["Verify it's you with a text message", "phone", 0],
  ])("%j is %s, with %i shown", (text, kind, shown) => {
    expect(destinationOffered(text)?.kind).toBe(kind);
    expect(destinationOffered(text)?.shown).toHaveLength(shown);
  });
  it.each([
    "",
    "はい",
    "メールとSMS",
    "a***@example.com / 090-****-1234",
    "認証アプリ",
    "Authenticator app",
    "この端末を登録する",
    "メールアドレス登録",
    "メールアドレスを変更する",
    "別のメールアドレス",
    "Use another email",
  ])("%j is none", (text) => expect(destinationOffered(text)).toBeUndefined());
});

describe("a link that is one more way to confirm a sign-in", () => {
  it.each([
    "認証アプリを使う",
    "パスキーで認証する",
    "アプリで認証する",
    "スマホアプリを使って認証",
    "アプリを使う",
    "プッシュ通知で認証する",
    "Use an app",
    "Use the mobile app",
    "Verify with your app",
    "Send a push notification",
    "その他の方法",
    "別の認証方法を選ぶ",
    "電話で認証する",
    "メールで認証する",
    "Use a passkey",
    "Try another way",
    "More options",
  ])("is %j", (text) => expect(namesAnotherWay(text)).toBe(true));
  it.each([
    "よくあるご質問",
    "メールが届かない場合",
    "別の方法を選ぶ画面に戻る",
    "Help",
    "Terms",
    "",
  ])("is not %j", (text) => expect(namesAnotherWay(text)).toBe(false));
});

describe("a button that issues a code (ADR 0092 amendment of 2026-12-30)", () => {
  const headings = ["ワンタイムパスワード送付先の選択"];
  const goes = (text: string, more: object = {}) =>
    goesOnToDestination(text, () => ({ headings, near: [], ...more }));
  it.each([
    "発行する",
    "発行",
    "Issue",
    "ワンタイムパスワードを発行する",
    "認証コード発行",
    "Issue a one-time password",
    "次へ",
  ])("goes on with %j", (text) => expect(goes(text)).toBe(true));
  it.each(["カードを発行する", "領収書発行", "再発行する", "発行をやめる", "Issue card", "戻る"])(
    "does not go on with %j",
    (text) => expect(goes(text)).toBe(false),
  );
  it.each<[string, object]>([
    [
      "the button",
      { near: ["送付先を選択し、「発行する」ボタンを押してください。", "カード発行会社"] },
    ],
    ["the code", { title: "ワンタイムパスワードの発行" }],
    ["the code over a line break", { near: ["ワンタイムパスワードを", "発行します。"] }],
    ["the code again", { near: ["届かない場合は、再発行してください"] }],
    ["the code again by its button", { near: ["「再発行」ボタンを押してください。"] }],
    ["the code in English", { near: ["A one-time password is issued to the address below."] }],
  ])("goes on with 「発行する」 where the page speaks of issuing %s", (_, more) =>
    expect(goes("発行する", more)).toBe(true),
  );
  it.each<[string, object]>([
    ["a card", { headings: [...headings, "カードの発行"] }],
    [
      "a card with the code's words",
      { near: ["ワンタイムパスワードの確認後にカードを発行します"] },
    ],
    ["a certificate", { title: "証明書発行" }],
    ["a card again", { near: ["カードを再発行します。"] }],
    ["a fee", { near: ["再発行手数料がかかります。"] }],
    ["a receipt", { near: ["領収書を発行します。"] }],
    ["a receipt over a line break", { near: ["領収書を", "発行します。"] }],
    ["a password", { near: ["新しいパスワードを発行します"] }],
    ["something unsaid", { near: ["発行手数料がかかります"] }],
    [
      "a number, after a sentence about the code",
      {
        near: ["ワンタイムパスワードの送付先を選択してください。新しい会員番号を発行します。"],
      },
    ],
    [
      "an insurance card, below a line about the code",
      { near: ["ワンタイムパスワードの送付先", "保険証を発行します"] },
    ],
    [
      "an insurance card in a sentence that names the code",
      { near: ["ワンタイムパスワードの", "送付先に保険証を発行します"] },
    ],
    ["a certificate in English", { near: ["The certificate will be issued to this address"] }],
  ])("does not where it speaks of issuing %s", (_, more) => {
    expect(goes("発行する", more)).toBe(false);
    // A button that names the code itself says enough.
    expect(goes("ワンタイムパスワードを発行する", more)).toBe(true);
  });
  it.each([
    ["ワンタイムパスワードを発行し、この端末を登録します。"],
    ["ワンタイムパスワードを発行し、この端末を", "登録します。"],
    ["次へ進むと、このブラウザを信頼できる端末として登録します。"],
    ["ワンタイムパスワードを発行すると、この端末が登録されます。"],
    ["この端末を「信頼済み」として登録します。"],
    ["この端末（ブラウザ）を登録します。"],
    ["この端末を信頼できる端末に追加します。"],
    ["この端末では次回から認証を省略します。"],
    ["この端末を登録する場合は、発行するボタンを押してください。"],
    ["この端末を登録しない場合は、キャンセルを押してください。"],
    ["この端末の登録が必要です。", "「発行する」を押すと登録されます。"],
    ["この端末を登録した上で、ワンタイムパスワードを発行します。"],
    ["ワンタイムパスワードを発行すると、この端末は登録済みになります。"],
    ["この端末は登録されていません。「発行する」を押すと登録されます。"],
    ["この端末は登録されていませんが、発行後に登録が完了します。"],
    ["端末が登録されていない場合は、この端末を登録します。"],
    ["この端末は未登録のため、発行時に登録します。"],
    ["この端末を登録しませんか。"],
    ["We will send a code and remember this device."],
    ["This device will be remembered."],
    ["We'll remember you on this device."],
    ["We'll mark this device as trusted."],
    ["If this device is not registered, press Issue."],
    ["You haven't registered this device. Issue will register it."],
    ["You can't go on without registering this device."],
    ["Don't forget to register this device."],
  ])("reads that the press may register the device in %j", (...near) => {
    const texts = { headings, near };
    expect(registersDevice(texts)).toBe(true);
    for (const label of ["発行する", "ワンタイムパスワードを発行する"])
      expect(goes(label, texts)).toBe(false);
  });
  it.each([
    ["この端末の登録がないため、ワンタイムパスワードを送信します。"],
    ["この端末は登録されていません。"],
    ["端末の登録が確認できないため、認証コードを送信します。"],
    ["この端末は登録されていません。", "ご登録のメールアドレスに送信します。"],
    ["この端末を登録しません。"],
    ["端末を登録する必要はありません。"],
    ["未登録の端末です。"],
    ["この端末では追加認証が必要です。"],
    ["ご登録済みのメールアドレスに送信し、この端末で入力します。"],
    ["会員登録時のメールアドレスにワンタイムパスワードを送信します"],
    ["届かない場合は、再発行してください"],
    ["We don't recognize this device."],
    ["We don't recognize this device. We'll send a code."],
    ["This device will not be remembered."],
    ["Your browser has not been registered yet."],
    ["We'll send a code to your registered phone number."],
  ])("reads nothing of the press in %j", (...near) =>
    expect(registersDevice({ headings, near })).toBe(false),
  );
  it("does not on a page too long to read", () =>
    expect(goesOnToDestination("発行する", () => undefined)).toBe(false));

  const page: LoginObservation = {
    ...send,
    title: "ワンタイムパスワード認証",
    headings,
    nearButtons: ["Eメールアドレス [email]", "携帯電話番号 [number]"],
    candidates: [button("c1", "発行する"), button("c2", "戻る")],
  };
  const refused = (change: Partial<LoginObservation> = {}) =>
    codeDestinationRefusal({ ...page, ...change }, page.candidates[0]!);
  it("is learned from a described page that asks where the code goes, and no other", () => {
    expect(refused()).toBe(false);
    expect(refused({ headings: ["カードの発行"] })).toBe(true);
    expect(refused({ headings: ["証明書の送付先の選択"] })).toBe(true);
    expect(refused({ headings: [...headings, "領収書の発行"] })).toBe(true);
    expect(refused({ headings: ["ワンタイムパスワード送付先の変更"] })).toBe(true);
    expect(refused({ title: "お支払いの確認" })).toBe(true);
    const registers = "ワンタイムパスワードを発行し、この端末を登録します。";
    expect(refused({ nearButtons: [registers] })).toBe(true);
    // Its text says that a code is sent, but the button does not say that it sends one.
    expect(refused({ headings: [], nearButtons: send.nearButtons! })).toBe(true);
  });
});

describe("a described page", () => {
  const at = (page: LoginObservation, id = "c1") =>
    page.candidates.find((candidate) => candidate.id === id)!;
  // The extension alone knows whether anything is chosen between, so it reads such words.
  it.each(["We don't recognize this device.", "This device will be remembered."])(
    "is learned as before beside %j",
    (note) => {
      const beside = ({ nearButtons = [], ...page }: LoginObservation) => ({
        ...page,
        nearButtons: [...nearButtons, note],
      });
      expect(emailCodeRefusal(beside(method), at(method))).toBe(false);
      expect(codeDestinationRefusal(beside(send), at(send))).toBe(false);
    },
  );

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
  // Built like the page of Microsoft Entra that chooses how to verify (#2708).
  const picker: LoginObservation = {
    ...send,
    path: "/[id]/login",
    language: "en",
    title: "Verify your identity",
    nearButtons: [],
    candidates: [
      button("c1", "Email code to [email]", { target: { by: "test-id", value: "Email" } }),
      button("c2", "Cancel"),
      button("c3", "Click here for troubleshooting information"),
    ],
  };
  it("sends a code by a button that alone says where it goes", () => {
    expect(codeDestinationRefusal(picker, at(picker))).toBe(false);
    expect(codeDestinationRefusal(picker, at(picker, "c2"))).toBe(true);
    expect(codeDestinationRefusal(picker, at(picker, "c3"))).toBe(true);
  });
  it.each<[string, Partial<LoginObservation>]>([
    ["a title that names nothing", { title: "Welcome" }],
    ["a payment", { title: "Confirm your payment" }],
    ["an address to change", { headings: ["Change your email"] }],
    ["a password's reset", { headings: ["Reset your password"] }],
    ["a code already sent", { nearButtons: ["We have just sent a code to your email."] }],
    ["a call", { nearButtons: ["We will call you with the code."] }],
    ["an input", { candidates: [...picker.candidates, field] }],
  ])("sends none by such a button with %s", (_, change) => {
    const page = { ...picker, ...change };
    expect(codeDestinationRefusal(page, at(page))).toBe(true);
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
