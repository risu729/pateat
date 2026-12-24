import { describe, expect, it } from "vitest";
import { codeSourceKeywords, createCodeSourceDecider, createCodeSourceJudge } from "./code-source";
import { decisionModel, textModel, textResult } from "./testing/fake-models";

// ADR 0092, Matching, step 4: a synthetic masked SMS asked about a synthetic site.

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
    [0.7, { status: "ok", value: { answer: "yes", keywords: [] } }],
    // Never `no`: Claude answers instead (ADR 0092, amendment of 2026-12-24).
    [0.05, { status: "abstained", reason: "low-confidence" }],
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
  const mail = {
    channel: "email" as const,
    sender: "smbc.co.jp",
    subject: "【三井住友銀行】Luma: your sign-in code",
    text: "Your sign-in code is [code]. Visit [link]. Code 2468 ref. Example Bank",
  };
  const sms = {
    channel: "sms" as const,
    sender: "SMBC",
    text: "\n【三井住友銀行】楽天からのお知らせ Luma [code]\nExample Bank: do not share it.",
  };

  it("keeps words found whole in a mail's sender or subject, ignoring letter case", () => {
    expect(codeSourceKeywords(["SMBC", "三井住友銀行", "Luma"], mail)).toEqual([
      "SMBC",
      "三井住友銀行",
      "Luma",
    ]);
    expect(codeSourceKeywords(["smbc.co.jp"], mail)).toEqual(["smbc.co.jp"]);
  });

  it("keeps at most three words of an SMS's sender or first line, none of a mail's text", () => {
    expect(codeSourceKeywords(["SMBC", "三井住友銀行", "Luma", "楽天"], sms)).toEqual([
      "SMBC",
      "三井住友銀行",
      "Luma",
    ]);
    expect(codeSourceKeywords(["楽天"], sms)).toEqual(["楽天"]);
    expect(codeSourceKeywords(["Example Bank"], sms)).toEqual([]);
    expect(codeSourceKeywords(["Example Bank"], mail)).toEqual([]);
  });

  it("normalizes a keyword with NFKC and keeps one per word ignoring letter case", () => {
    expect(codeSourceKeywords(["ＬＵＭＡ", "Luma", " Luma "], mail)).toEqual(["LUMA"]);
  });

  it("refuses a word not in the input, or only part of a word", () => {
    expect(codeSourceKeywords(["Mizuho", "SMB", "uma", "住友", "三井"], mail)).toEqual([]);
  });

  it("refuses masks, numbers, generic and lower-case words and words too short or too long", () => {
    const subject = `${mail.subject} Lu ${"X".repeat(41)} 銀 luma Your Do not share OTP`;
    expect(
      codeSourceKeywords(
        [
          "[code]",
          "[link]",
          "your sign-in code",
          "2468",
          "code",
          "luma",
          "Your",
          "Do not share",
          "OTP",
          "Lu",
          "銀",
          "X".repeat(41),
        ],
        { ...mail, subject },
      ),
    ).toEqual([]);
  });
});
