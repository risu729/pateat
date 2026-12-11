import { describe, expect, it } from "vitest";
import { createCodeSourceDecider, createCodeSourceJudge } from "./code-source";
import { decisionModel, textModel, textResult } from "./testing/fake-models";

// ADR 0092, Matching, step 3: a synthetic masked SMS asked about a synthetic site.

const limits = { timeoutMs: 1_000, maxInputBytes: 16_384 };
const request = {
  site: "bank.example",
  title: "Example Bank - Sign in",
  channel: "sms" as const,
  sender: "EXBANK",
  text: "Example Bank: your one-time password is [code]. Do not share it.",
};

function clef(probability: number) {
  return decisionModel(async () => ({
    answers: { source: { type: "boolean", probability } },
    usage: { inputTokens: 300, outputTokens: 0 },
    warnings: [],
  }));
}

describe("code source check", () => {
  it.each([
    [0.95, { status: "ok", value: "yes" }],
    [0.05, { status: "ok", value: "no" }],
    [0.5, { status: "abstained", reason: "low-confidence" }],
  ])("reads Clef's yes probability %s", async (probability, expected) => {
    const model = clef(probability);
    const outcome = await createCodeSourceDecider({ model, limits, minProbability: 0.7 })(request);
    expect(outcome).toMatchObject({ ...expected, calls: 1, answer: { probability } });
    expect(model.calls[0]?.state).toEqual([{ type: "json", value: { ...request } }]);
  });

  it("sends Claude the masked input and returns its answer", async () => {
    let prompt = "";
    const model = textModel(async (options) => {
      prompt = JSON.stringify(options.prompt);
      return textResult(JSON.stringify({ answer: "unclear" }));
    });
    const outcome = await createCodeSourceJudge({ model, limits, maxOutputTokens: 64 })(request);
    expect(outcome).toMatchObject({
      status: "ok",
      value: "unclear",
      answer: { answer: "unclear" },
    });
    expect(prompt).toContain("EXBANK");
    expect(prompt).toContain("[code]");
  });

  it("sends nothing once the caller's budget is spent", async () => {
    const model = clef(0.95);
    const outcome = await createCodeSourceDecider({ model, limits, minProbability: 0.7 })({
      ...request,
      abortSignal: AbortSignal.abort(),
    });
    expect(outcome).toMatchObject({ status: "failed", error: "cancelled", calls: 0 });
    expect(model.calls).toEqual([]);
  });
});
