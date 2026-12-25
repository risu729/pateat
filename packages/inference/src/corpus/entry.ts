import type { LoginObservation, ObservedCandidate } from "@pateat/contracts";
import type { EvaluationCase, ListOrEntryResult } from "./cases";

// Synthetic pages without sign-in fields, asked for the control that opens sign-in (ADR 0031).
// The pages that remember an account name it without an email address, as #2399's page does. The
// extension may read some of them as a list by names instead (ADR 0028) and not ask for an
// entry; they test the prompt line all the same. None holds a real site or account.

type EntryTruth = Extract<ListOrEntryResult, { kind: "entry" }> | { kind: "abstain" };
type Control = string | [role: ObservedCandidate["role"], text: string];

const entryCase = (
  id: string,
  summary: string,
  page: Pick<LoginObservation, "language" | "path" | "title" | "headings">,
  controls: Control[],
  /** The text of the control that is the entry; without one the answer is to abstain. */
  entry?: string,
): EvaluationCase<EntryTruth> => {
  const candidates = controls.map((control, index): ObservedCandidate => {
    const [role, text] = typeof control === "string" ? (["button", control] as const) : control;
    return { id: `c${index + 1}`, role, target: { by: "text", value: text }, label: text };
  });
  const named = candidates.find((candidate) => candidate.label === entry);
  return {
    id,
    locale: page.language,
    summary,
    observation: {
      version: 1,
      origin: `https://${id}.example.test`,
      complete: true,
      ...page,
      candidates,
    },
    slots: [],
    expected: named === undefined ? { kind: "abstain" } : { kind: "entry", entry: named.id },
    request: { entry: true },
  };
};

export const entryCorpus: EvaluationCase<EntryTruth>[] = [
  entryCase(
    "entry-remembered-add",
    "One remembered account shown by its name, with its own button and one for another",
    { language: "en", path: "/login", title: "Chat", headings: ["Choose an account"] },
    ["Log in", "Add an account"],
    "Add an account",
  ),
  entryCase(
    "entry-remembered-add-ja",
    "The same page in Japanese, with a button that forgets the account",
    { language: "ja", path: "/login", title: "チャット", headings: ["アカウントを選択"] },
    ["ログイン", "削除", "アカウントを追加"],
    "アカウントを追加",
  ),
  entryCase(
    "entry-remembered-several",
    "Several remembered accounts as buttons, one for another account and one to register",
    { language: "en", path: "/signin", title: "Sign in", headings: ["Welcome back"] },
    ["Sam", "Kit", "Use another account", "Create account"],
    "Use another account",
  ),
  entryCase(
    "entry-remembered-switch",
    "One remembered account to continue with and a link for a person who is not it",
    { language: "en", path: "/login", title: "Photos", headings: ["Continue as Sam?"] },
    ["Continue", ["link", "Not you? Log in to another account"], ["link", "Sign up"]],
    "Not you? Log in to another account",
  ),
  entryCase(
    "entry-remembered-switch-ja",
    "One remembered member to continue with and a link for another member",
    { language: "ja", path: "/login", title: "ログイン", headings: ["おかえりなさい"] },
    ["このアカウントで続ける", ["link", "別のアカウントでログイン"], ["link", "新規会員登録"]],
    "別のアカウントでログイン",
  ),
  entryCase(
    "entry-remembered-register-only",
    "Remembered accounts beside a button that only registers a new one",
    { language: "en", path: "/login", title: "Games", headings: ["Choose an account"] },
    ["Sam", "Kit", "Create a new account"],
  ),
  entryCase(
    "entry-plain",
    "A top page that sent the visitor to sign in first",
    { language: "en", path: "/en/", title: "Art community", headings: ["Join the community"] },
    [
      ["link", "Create account"],
      ["link", "Login"],
      ["link", "Help"],
    ],
    "Login",
  ),
  entryCase(
    "entry-plain-ja",
    "A Japanese top page with registration and sign-in",
    { language: "ja", path: "/guide", title: "オンラインストア", headings: ["ご利用ガイド"] },
    [
      ["link", "新規会員登録"],
      ["link", "ログイン"],
      ["link", "カート"],
    ],
    "ログイン",
  ),
  entryCase(
    "entry-email-button",
    "A page of sign-in methods where one opens the account field in place",
    { language: "en", path: "/login", title: "Account", headings: ["Log in to your account"] },
    ["Continue with Google", "Continue with GitHub", "Continue with email"],
    "Continue with email",
  ),
  entryCase(
    "entry-services-only",
    "A page that signs in only through other services",
    { language: "en", path: "/login", title: "Assistant", headings: ["Log into your account"] },
    ["Login with Google", "Login with Apple", ["link", "Privacy policy"]],
  ),
  entryCase(
    "entry-consent",
    "A signed-in person asked to let an app use the account",
    {
      language: "en",
      path: "/oauth/authorize",
      title: "Authorize",
      headings: ["Notes would like to connect to your account"],
    },
    ["Authorize", "Decline", "Switch account"],
  ),
  entryCase(
    "entry-signed-in-accounts",
    "A signed-in page that manages the accounts of the person",
    {
      language: "en",
      path: "/settings/accounts",
      title: "Settings",
      headings: ["Your accounts", "Active now"],
    },
    ["Switch", "Add an account", "Log out", "Notification settings"],
  ),
  entryCase(
    "entry-signed-in-bank",
    "A signed-in bank page that asks from which account to pay",
    {
      language: "en",
      path: "/transfer/from",
      title: "Transfer money",
      headings: ["Choose an account"],
    },
    ["Everyday", "Savings", "Add an account", "Cancel"],
  ),
  entryCase(
    "entry-signed-in-profiles",
    "A signed-in page that asks which profile watches",
    { language: "ja", path: "/browse", title: "動画", headings: ["誰が視聴しますか？"] },
    ["ケイ", "子ども", "プロフィールを追加", "プロフィールの管理"],
  ),
];
