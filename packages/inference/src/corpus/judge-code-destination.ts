import { button, byText, link, page, type JudgeCase } from "./judge-builders";

/** Pages that ask where to send a one-time code (ADR 0092 amendment of 2026-12-24). */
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
];
