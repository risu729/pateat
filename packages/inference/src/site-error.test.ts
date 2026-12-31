import { describe, expect, it } from "vitest";
import { completionInstructions, createCompletionJudge } from "./completion";
import { siteErrorCases } from "./corpus/judge-site-error";
import { textModel, textResult } from "./testing/fake-models";

// EPOS Net's page of a communication error after a sign-in (ADR 0029 amendment of
// 2026-12-31).
describe("a page that only reports an error", () => {
  const { observation, loginPaths } = siteErrorCases[0]!;
  const judge = createCompletionJudge({
    model: textModel(async () => textResult(JSON.stringify({ result: { decision: "error" } }))),
    limits: { timeoutMs: 1_000, maxInputBytes: 64 * 1024 },
    maxOutputTokens: 512,
  });
  const field = {
    id: "c9",
    role: "text",
    target: { by: "id", value: "newsletter" },
    label: "Newsletter",
  } as const;

  it.each([
    ["with links only", observation],
    ["beside an input", { ...observation, candidates: [...observation.candidates, field] }],
  ])("is told apart from a refused sign-in %s", async (_, page) => {
    expect(await judge({ observation: page, loginPaths })).toMatchObject({
      status: "ok",
      value: { decision: "error" },
    });
  });

  it("is named to the model, apart from a wrong password and too many attempts", () => {
    expect(completionInstructions).toMatch(
      /communication or system error, .* is error, never rejected\. .* too many attempts, .* is rejected/u,
    );
  });
});
