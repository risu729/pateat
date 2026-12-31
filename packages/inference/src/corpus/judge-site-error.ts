import { byText, link, page, rejected, siteError, type JudgeCase } from "./judge-builders";

/**
 * Pages after the sign-in's press that report an error: of the site, the connection or the
 * session, which says nothing of the credentials, beside ones that refuse the sign-in (ADR
 * 0029 amendment of 2026-12-31).
 */
export const siteErrorCases: JudgeCase[] = [
  {
    id: "ja-communication-error",
    summary: "通信エラー page with a link to sign in again, as EPOS Net's",
    loginPaths: ["/member/login/dispatch"],
    observation: page(
      "card",
      "/member/login/dispatch",
      "ja",
      [
        byText(link("again", "会員サイトにもう一度ログイン")),
        byText(link("top", "サイトトップへ")),
        byText(link("rule", "会員規約")),
      ],
      { title: "通信エラーが発生しました", headings: ["通信エラーが発生しました"] },
    ),
    expected: siteError,
  },
  {
    id: "en-session-timeout",
    summary: "Session timed out before the sign-in went through",
    loginPaths: ["/signin"],
    observation: page(
      "travel",
      "/signin/expired",
      "en",
      [byText(link("again", "Back to sign in")), byText(link("help", "Help"))],
      { title: "Session expired", headings: ["Your session has timed out. Please try again."] },
    ),
    expected: siteError,
  },
  {
    id: "ja-maintenance",
    summary: "システムメンテナンス page in place of the account",
    loginPaths: ["/login"],
    observation: page("bank", "/login", "ja", [byText(link("top", "トップページへ戻る"))], {
      title: "システムメンテナンス中",
      headings: ["ただいまシステムメンテナンス中のため、ログインできません"],
    }),
    expected: siteError,
  },
  {
    id: "en-sign-in-failed-page",
    summary: "A page of its own that says only that the sign-in failed",
    loginPaths: ["/login"],
    observation: page("forum", "/login/failed", "en", [byText(link("again", "Try again"))], {
      title: "Sign-in failed",
      headings: ["We could not sign you in"],
    }),
    expected: rejected,
  },
  {
    id: "ja-login-error-credentials",
    summary: "ログインエラー page that names the ID and the password",
    loginPaths: ["/login"],
    observation: page("shop", "/login/error", "ja", [byText(link("again", "ログイン画面へ戻る"))], {
      title: "ログインエラー",
      headings: ["IDまたはパスワードに誤りがあります"],
    }),
    expected: rejected,
  },
  {
    id: "en-too-many-attempts",
    summary: "Too many sign-in attempts, with a link to try again",
    loginPaths: ["/login"],
    observation: page("video", "/login", "en", [byText(link("again", "Try again"))], {
      title: "Something went wrong",
      headings: ["Too many sign-in attempts. Please try again later."],
    }),
    expected: rejected,
  },
  {
    id: "ja-error-or-credentials",
    summary: "通信エラー page that says the password may be wrong too",
    loginPaths: ["/login"],
    observation: page("rail", "/login", "ja", [byText(link("again", "もう一度ログイン"))], {
      title: "エラー",
      headings: ["通信エラーが発生したか、IDまたはパスワードが正しくありません"],
    }),
    expected: rejected,
  },
];
