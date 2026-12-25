import { byText, link, page, text, type JudgeCase } from "./judge-builders";

/** Pages that take a code with letters in one box per character (ADR 0027 amendment of 2026-12-25). */
export const letterCodeCases: JudgeCase[] = [
  {
    id: "en-letter-boxes-email-code",
    summary: "Boxes for a code with letters, which nothing names, beside the site search",
    loginPaths: ["/login"],
    observation: page(
      "app",
      "/login",
      "en",
      [
        text("term", undefined, { autocomplete: "off", group: "f1" }),
        text("code", undefined, {
          target: { by: "code-boxes", value: "5" },
          maxLength: 1,
          digits: 5,
          group: "f2",
        }),
        byText(link("help", "Help, I no longer have access to the email address")),
      ],
      {
        title: "Sign In",
        nearCode: [
          "You have an email authenticator protecting this account.",
          "Enter the code from your email address at: example.test",
        ],
      },
    ),
    expected: {
      decisions: ["challenge"],
      code: { field: "code", sources: ["email"] },
    },
  },
];
