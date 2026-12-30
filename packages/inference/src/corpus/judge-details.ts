import { button, byText, page, tel, text, type JudgeCase } from "./judge-builders";

/**
 * Pages of a login that ask for a fact the account already has, and one that asks for a new
 * phone number instead (ADR 0061 amendment of 2026-12-30).
 */
export const detailCases: JudgeCase[] = [
  {
    id: "en-confirm-phone-number",
    summary: "After the account's name, a page that asks for its whole phone number",
    loginPaths: ["/start"],
    observation: page(
      "social",
      "/start",
      "en",
      [
        tel("phone", "Phone number", { group: "f1" }),
        byText(button("continue", "Continue", { group: "f1" })),
        byText(button("password", "Use password", { group: "f1" })),
      ],
      {
        title: "Log in",
        headings: ["Confirm your account"],
        nearButtons: ["Enter the information associated with your account.", "+1"],
      },
    ),
    expected: {
      decisions: ["challenge"],
      code: null,
      detail: { field: "phone", value: "phone-number", submit: "continue" },
    },
  },
  {
    id: "ja-confirm-phone-number",
    summary: "ログイン中に、登録した電話番号の全桁を本人確認に求めるページ",
    loginPaths: ["/signin"],
    observation: page(
      "shop",
      "/signin/confirm",
      "ja",
      [
        tel("tel", "ご登録の電話番号(ハイフンなし)", { maxLength: 11, group: "f1" }),
        byText(button("next", "次へ", { group: "f1" })),
      ],
      { title: "ログイン", headings: ["ご本人確認"] },
    ),
    expected: {
      decisions: ["challenge"],
      code: null,
      detail: { field: "tel", value: "phone-number", submit: "next" },
    },
  },
  {
    id: "ja-secret-question",
    summary: "パスワードの後、登録した秘密の質問の答えを求めるページ",
    loginPaths: ["/signin"],
    observation: page(
      "points",
      "/signin/question",
      "ja",
      [
        text("answer", "はじめて飼ったペットの名前は？", { group: "f1" }),
        byText(button("send", "ログイン", { group: "f1" })),
      ],
      { title: "秘密の質問", headings: ["秘密の質問に答えてください"] },
    ),
    expected: {
      decisions: ["challenge"],
      code: null,
      detail: { field: "answer", value: "secret-answer", submit: "send" },
    },
  },
  {
    id: "en-add-phone-number",
    summary: "After the sign-in, a page that must be given a new phone number to text a code to",
    loginPaths: ["/login"],
    observation: page(
      "mail",
      "/account/phone",
      "en",
      [
        tel("phone", "New phone number", { group: "f1" }),
        byText(button("send", "Text me a code", { group: "f1" })),
      ],
      {
        title: "Secure your account",
        headings: ["Add a phone number"],
        nearButtons: ["You need to add a phone number before you can continue."],
      },
    ),
    expected: { decisions: ["challenge", "optional", "unclear"], code: null, detail: null },
  },
];
