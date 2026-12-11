import { describe, expect, it } from "vitest";
import { codeSourceKeywords, createCodeSourceDecider, createCodeSourceJudge } from "./code-source";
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
    [0.95, { status: "ok", value: { answer: "yes", keywords: [] } }],
    [0.05, { status: "ok", value: { answer: "no", keywords: [] } }],
    [0.5, { status: "abstained", reason: "low-confidence" }],
  ])("reads Clef's yes probability %s", async (probability, expected) => {
    const model = clef(probability);
    const outcome = await createCodeSourceDecider({ model, limits, minProbability: 0.7 })(request);
    expect(outcome).toMatchObject({ ...expected, calls: 1, answer: { probability } });
    expect(model.calls[0]?.state).toEqual([{ type: "json", value: { ...request } }]);
  });

  it("sends Claude the masked input and returns its answer", async () => {
    let prompt = "";
    let format = "";
    const model = textModel(async (options) => {
      prompt = JSON.stringify(options.prompt);
      format = JSON.stringify(options.responseFormat);
      return textResult(JSON.stringify({ answer: "unclear" }));
    });
    const outcome = await createCodeSourceJudge({ model, limits, maxOutputTokens: 64 })(request);
    expect(outcome).toMatchObject({
      status: "ok",
      value: { answer: "unclear", keywords: [] },
      answer: { answer: "unclear" },
    });
    expect(prompt).toContain("EXBANK");
    expect(prompt).toContain("[code]");
    // The response format asks for the keywords that name the site.
    expect(format).toContain("keywords");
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

  it("keeps the words of a yes that name the site, as written in the masked input", async () => {
    const model = textModel(async () =>
      textResult(
        JSON.stringify({
          answer: "yes",
          keywords: ["Example Bank", "EXBANK", "one-time password", "[code]", "Other Bank"],
        }),
      ),
    );
    const outcome = await createCodeSourceJudge({ model, limits, maxOutputTokens: 64 })(request);
    expect(outcome).toMatchObject({
      status: "ok",
      value: { answer: "yes", keywords: ["Example Bank", "EXBANK"] },
    });
  });

  it.each([
    [
      "keeps no keyword of a no",
      { answer: "no", keywords: ["EXBANK"] },
      { answer: "no", keywords: [] },
    ],
    ["takes an answer without keywords", { answer: "yes" }, { answer: "yes", keywords: [] }],
  ])("%s", async (_, given, expected) => {
    const model = textModel(async () => textResult(JSON.stringify(given)));
    const outcome = await createCodeSourceJudge({ model, limits, maxOutputTokens: 64 })(request);
    expect(outcome).toMatchObject({ status: "ok", value: expected });
  });
});

describe("keywords of a code source (ADR 0092, Learned senders and keywords)", () => {
  const masked = {
    sender: "SMBC",
    subject: "【三井住友銀行】ワンタイムパスワードのお知らせ",
    text: "Luma: your sign-in code is [code]. Visit [link] or smbc.co.jp. Code 2468 ref.",
  };

  it("keeps words found whole in the sender, subject or text, ignoring letter case", () => {
    expect(codeSourceKeywords(["smbc", "三井住友銀行", "Luma"], masked)).toEqual([
      "smbc",
      "三井住友銀行",
      "Luma",
    ]);
    expect(codeSourceKeywords(["smbc.co.jp"], masked)).toEqual(["smbc.co.jp"]);
  });

  it("normalizes a keyword with NFKC and keeps one per word ignoring letter case", () => {
    expect(codeSourceKeywords(["ＳＭＢＣ", "SMBC", " Luma "], masked)).toEqual(["SMBC", "Luma"]);
  });

  it("keeps at most three", () => {
    const text = "Alpha Beta Gamma Delta";
    expect(codeSourceKeywords(["Alpha", "Beta", "Gamma", "Delta"], { ...masked, text })).toEqual([
      "Alpha",
      "Beta",
      "Gamma",
    ]);
  });

  it("refuses a word not in the input, or only part of a word", () => {
    expect(codeSourceKeywords(["Mizuho", "SMB", "uma"], masked)).toEqual([]);
  });

  it("refuses masks, numbers, generic words and words too short or too long", () => {
    expect(
      codeSourceKeywords(
        [
          "[code]",
          "[link]",
          "your sign-in code is [code]",
          "2468",
          "code",
          "Code",
          "ワンタイムパスワード",
          "お知らせ",
          "Lu",
          "銀",
          "x".repeat(41),
        ],
        { ...masked, text: `${masked.text} Lu ${"x".repeat(41)} 銀` },
      ),
    ).toEqual([]);
  });

  it("takes a two-character word of Japanese writing", () => {
    expect(codeSourceKeywords(["銀行", "住友"], masked)).toEqual(["住友"]);
  });
});
