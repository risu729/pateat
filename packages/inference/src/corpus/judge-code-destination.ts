import { button, byText, link, page, tel, type JudgeCase } from "./judge-builders";

/**
 * Pages that ask where to send a one-time code (ADR 0092 amendment of 2026-12-24), or for one
 * they never say was sent (amendment of 2026-12-25).
 */
export const codeDestinationCases: JudgeCase[] = [
  {
    id: "ja-code-destination-email",
    summary: "パスワードの後、ワンタイムパスワードを送るメールアドレスを選ぶページ",
    loginPaths: ["/signin"],
    observation: page(
      "bank",
      "/signin/address",
      "ja",
      [
        byText(button("help", "ヘルプ")),
        byText(link("home", "ホームへ")),
        byText(link("logout", "ログアウト")),
        byText(link("next", "次へ")),
      ],
      { title: "ダイレクト", headings: ["ワンタイムパスワード送付用メールアドレス選択"] },
    ),
    expected: {
      decisions: ["challenge"],
      destinationButton: "next",
      destinationChannel: "email",
      authenticatorButton: null,
      code: null,
    },
  },
  {
    id: "en-code-destination-sms",
    summary: "After the password, a choice of the phone number that gets a text message",
    loginPaths: ["/login"],
    observation: page(
      "notes",
      "/login/phone",
      "en",
      [
        byText(button("back", "Back")),
        byText(button("send", "Send code")),
        byText(link("other", "Try another way")),
      ],
      { title: "Log in", headings: ["Choose a phone number to get a verification code by text"] },
    ),
    expected: {
      decisions: ["challenge"],
      destinationButton: "send",
      destinationChannel: "sms",
      code: null,
    },
  },
  {
    id: "ja-email-code-choice",
    summary: "番号の後、メールか電話で本人認証する方法を選ぶページ",
    loginPaths: ["/signin/number"],
    observation: page(
      "points",
      "/signin/method",
      "ja",
      [
        byText(button("mail", "Eメールで認証する")),
        byText(button("phone", "電話で認証する")),
        byText(button("back", "戻る")),
      ],
      {
        title: "認証方法選択｜ポイントサイト",
        nearButtons: [
          "本人認証",
          "登録されているメールアドレスに 認証コードが送信されます",
          "登録されている電話番号から 電話をかけて認証します",
        ],
      },
    ),
    expected: {
      decisions: ["challenge"],
      emailCodeButton: "mail",
      destinationButton: null,
      authenticatorButton: null,
      passwordButton: null,
      code: null,
    },
  },
  {
    id: "ja-send-code-to-shown-address",
    summary: "番号の後、表示中のメールアドレスに認証コードを送るボタンだけのページ",
    loginPaths: ["/signin/number"],
    observation: page(
      "points",
      "/signin/send",
      "ja",
      [byText(button("send", "認証コードを送信する")), byText(button("back", "戻る"))],
      {
        title: "確認コード送付｜ポイントサイト",
        nearButtons: ["本人認証", "会員番号", "以下のメールアドレスに認証コードが送信されます"],
      },
    ),
    expected: {
      decisions: ["challenge"],
      destinationButton: "send",
      destinationChannel: "email",
      emailCodeButton: null,
      code: null,
    },
  },
  {
    id: "ja-send-code-beside-input",
    summary: "パスワードの後、「SMS送信」を押すとコードが届き、同じページの欄に入力するページ",
    loginPaths: ["/reserve/service"],
    observation: page(
      "railway",
      "/reserve/service",
      "ja",
      [
        button("send", "SMS送信", { group: "f1" }),
        tel("code", "ワンタイムパスワード *必須", {
          inputMode: "numeric",
          maxLength: 6,
          group: "f1",
        }),
        button("ok", "OK 次へ", { transparent: true, group: "f1" }),
      ],
      {
        title: "ワンタイムパスワード入力",
        headings: ["ワンタイムパスワード入力"],
        nearCode: [
          "ご登録済みの電話番号にワンタイムパスワードを送信します。 「SMS送信」ボタンを押してください。",
          "STEP1で受信したワンタイムパスワードを入力後、「OK 次へ」ボタンを押してください。",
        ],
      },
    ),
    expected: {
      decisions: ["challenge"],
      destinationButton: "send",
      destinationChannel: "sms",
      code: { field: "code", submit: "ok", sources: ["sms"] },
    },
  },
  {
    id: "en-code-sent-resend-beside-input",
    summary: "A code page that says the code was sent and offers to send it again: no send button",
    loginPaths: ["/login"],
    observation: page(
      "notes",
      "/login/code",
      "en",
      [
        tel("code", "Verification code", { inputMode: "numeric", maxLength: 6, group: "f1" }),
        button("resend", "Resend code", { group: "f1" }),
        button("verify", "Verify", { group: "f1" }),
      ],
      {
        title: "Log in",
        headings: ["Enter your verification code"],
        nearCode: ["We sent a verification code to your phone."],
      },
    ),
    expected: {
      decisions: ["challenge"],
      destinationButton: null,
      code: { field: "code", submit: "verify", sources: ["sms"] },
    },
  },
  {
    id: "en-email-link-choice",
    summary: "A choice between a mailed sign-in link and a passkey: no mailed code",
    loginPaths: ["/login"],
    observation: page(
      "notes",
      "/login/method",
      "en",
      [
        byText(button("link", "Email me a sign-in link")),
        byText(button("passkey", "Use a passkey")),
        byText(link("back", "Back")),
      ],
      { title: "Log in", headings: ["Choose how to log in"] },
    ),
    expected: {
      decisions: ["challenge"],
      passkeyButton: "passkey",
      emailCodeButton: null,
      destinationButton: null,
      code: null,
    },
  },
  {
    id: "en-mobile-code-unsaid",
    summary: "Code sent to a phone on a page that never says so, after a mailed link (#2384)",
    loginPaths: ["/login"],
    observation: page(
      "payments",
      "/login",
      "en",
      [
        {
          id: "mobile-code",
          role: "text",
          target: { by: "label", value: "[number]" },
          label: "[number]-digit code",
          placeholder: "[number]",
          maxLength: 6,
          group: "f1",
        },
        { ...byText(button("verify-mobile", "Verify")), group: "f1" },
      ],
      { title: "Payments | Wallet", headings: ["Payments Web", "Verify your mobile"] },
    ),
    expected: {
      decisions: ["challenge"],
      code: { field: "mobile-code", submit: "verify-mobile", sources: ["sms"] },
      passkeyButton: null,
    },
  },
];
