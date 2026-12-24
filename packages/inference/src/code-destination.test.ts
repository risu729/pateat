import type { LoginObservation, LoginStep, ObservedCandidate } from "@pateat/contracts";
import { describe, expect, it } from "vitest";
import { addHandler, appendPageSteps } from "./assemble";
import { createCompletionJudge } from "./completion";
import { textModel, textResult } from "./testing/fake-models";

// The page that asks where to send a one-time code, and the code page after it, as
// ゆうちょダイレクト's are described (ADR 0092 amendment of 2026-12-24, issue #2256).
// Synthetic origin; no address or number is described.
const origin = "https://bank.example";
const text = (value: string) => ({ by: "text", value }) as const;
const control = (
  id: string,
  role: "button" | "link",
  label: string,
  more: Partial<ObservedCandidate> = {},
): ObservedCandidate => ({ id, role, target: text(label), label, ...more });
const page = (change: Partial<LoginObservation> = {}): LoginObservation => ({
  version: 1,
  origin,
  path: "/direct/U102.do",
  language: "ja",
  title: "ダイレクト",
  headings: ["ワンタイムパスワード送付用メールアドレス選択"],
  complete: true,
  candidates: [
    control("c1", "button", "ヘルプ"),
    control("c4", "link", "ログアウト"),
    control("c5", "link", "次へ"),
  ],
  ...change,
});
const judge = (observation: LoginObservation, result: Record<string, unknown>) =>
  createCompletionJudge({
    model: textModel(async () => textResult(JSON.stringify({ result }))),
    limits: { timeoutMs: 1_000, maxInputBytes: 16_384 },
    maxOutputTokens: 512,
  })({ observation, loginPaths: ["/direct/U101.do"] });
const named = (button = "c5", channel = "email") => ({
  decision: "challenge",
  codeDestination: { button, channel },
});

describe("a page that asks where to send a one-time code", () => {
  it("names the link that goes on and the channel", async () => {
    expect(await judge(page(), named())).toMatchObject({
      status: "ok",
      value: { decision: "challenge", codeDestination: { target: text("次へ"), channel: "email" } },
      answer: { decision: "challenge", codeDestination: { button: "c5", channel: "email" } },
    });
  });

  it.each<[string, LoginObservation, string]>([
    ["another button", page(), "c4"],
    ["an element that is not there", page(), "c9"],
    ["a page that changes the address", page({ headings: ["送付先メールアドレスの変更"] }), "c5"],
    ["a payment", page({ title: "お支払いの確認" }), "c5"],
    [
      "a page with a field",
      page({
        candidates: [
          control("c5", "link", "次へ"),
          { id: "c6", role: "text", target: { by: "id", value: "mail" }, label: "メール" },
        ],
      }),
      "c5",
    ],
    [
      "a click layer",
      page({
        candidates: [
          control("c5", "button", "次へ", { target: { by: "id", value: "go" }, overlaid: true }),
        ],
      }),
      "c5",
    ],
  ])("adds nothing for %s", async (_, observation, button) => {
    expect(await judge(observation, named(button))).toEqual(
      expect.objectContaining({ status: "ok", value: { decision: "challenge" } }),
    );
  });

  it("keeps the emailed code of the page after it, whose button is another 次へ", async () => {
    const codePage = page({
      path: "/direct/U202.do",
      headings: ["ワンタイムパスワードの入力", "端末情報の登録"],
      candidates: [
        {
          id: "c5",
          role: "text",
          target: { by: "id", value: "form01" },
          label: "ワンタイムパスワード",
          maxLength: 6,
          group: "f1",
        },
        control("c10", "button", "戻る", { group: "f1" }),
        control("c11", "button", "次へ", { group: "f1" }),
      ],
    });
    expect(
      await judge(codePage, {
        decision: "challenge",
        code: { field: "c5", submit: "c11", source: "email" },
      }),
    ).toMatchObject({
      status: "ok",
      value: {
        decision: "challenge",
        sentCode: { field: { by: "id", value: "form01" }, target: text("次へ"), channel: "email" },
      },
    });
  });
});

describe("the code-destination handler of a judged page", () => {
  const id = (value: string) => ({ by: "id", value }) as const;
  const steps: LoginStep[] = [
    {
      kind: "fill",
      path: "/direct/U101.do",
      effect: "prepare",
      fields: [{ slot: "pw", target: id("pw") }],
    },
    { kind: "click", path: "/direct/U101.do", target: text("ログイン"), purpose: "submit" },
  ];
  const built = appendPageSteps(undefined, { pageKind: "sign-in", id: "gen-1", origin, steps });
  if (!built.ok) throw new Error(built.reason);
  const { recipe } = built;
  const handler = { kind: "code-destination", target: text("次へ"), channel: "email" } as const;

  it("is added for a link that goes on, once per path", () => {
    const added = addHandler(recipe, page(), handler);
    if (!added.ok) throw new Error(added.reason);
    expect(added.recipe.handlers).toEqual([{ ...handler, path: "/direct/U102.do" }]);
    expect(addHandler(added.recipe, page(), handler)).toEqual({ ok: false, reason: "duplicate" });
  });

  it("is refused where the page or its button does something else", () => {
    expect(addHandler(recipe, page({ headings: ["お知らせ"] }), handler)).toEqual({
      ok: false,
      reason: "not-code-destination",
    });
    expect(addHandler(recipe, page(), { ...handler, target: text("ログアウト") })).toEqual({
      ok: false,
      reason: "not-code-destination",
    });
    expect(addHandler(recipe, page(), { ...handler, target: text("送信") })).toEqual({
      ok: false,
      reason: "not-on-page",
    });
    // No other handler's button may be a link.
    expect(
      addHandler(recipe, page(), { kind: "authenticator", target: text("ログアウト") }),
    ).toEqual({ ok: false, reason: "not-on-page" });
  });
});
