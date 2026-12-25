import { describe, expect, it } from "vitest";
import { completionInstructions } from "./completion";
import { completionDirectInstructions, createDirectPageJudge } from "./completion-direct";
import { generationRequest, textModel, textResult } from "./testing/fake-models";

// A code page that opened directly, with no step of a sign-in before it (ADR 0049 amendment
// of 2026-12-25). A synthetic page; no model is called.
const page = {
  version: 1,
  origin: "https://shop.example.test",
  path: "/verify",
  title: "One-time password",
  headings: ["One-time password"],
  nearCode: ["We sent a one-time password to [email]."],
  language: "en",
  complete: true,
  candidates: [
    {
      id: "code",
      role: "text",
      target: { by: "id", value: "code" },
      label: "One-time password",
      autocomplete: "one-time-code",
      maxLength: 6,
    },
    { id: "send", role: "button", target: { by: "id", value: "send" }, label: "Send" },
    { id: "help", role: "link", target: { by: "id", value: "help" }, label: "Create an account" },
  ],
};
const request = { observation: page, loginPaths: ["/login"] };
const limits = { timeoutMs: 1_000, maxInputBytes: 32_768 };

function judging(result: unknown, maxInputBytes = limits.maxInputBytes) {
  const model = textModel(async () => textResult(JSON.stringify({ result })));
  const judge = createDirectPageJudge({
    model,
    limits: { ...limits, maxInputBytes },
    maxOutputTokens: 512,
  });
  return { model, judge };
}
const coded = (source: string, field = "code") => ({
  decision: "challenge",
  code: { field, submit: "send", source },
});

describe("the judge of a code page that opened directly", () => {
  it("is asked by instructions of its own, which claim no step before the page", async () => {
    const { model, judge } = judging({ decision: "unclear" });
    expect(await judge(request)).toMatchObject({
      status: "abstained",
      answer: { decision: "unclear" },
      calls: 1,
    });
    const [sent] = model.doGenerateCalls;
    expect(sent!.prompt[0]).toMatchObject({
      role: "system",
      content: completionDirectInstructions,
    });
    expect(generationRequest(sent!)).toMatchObject({
      task: "judge-direct-code-page",
      loginPaths: ["/login"],
      slots: [],
      observation: { path: "/verify" },
    });
    expect(completionDirectInstructions).not.toContain(completionInstructions);
    expect(completionDirectInstructions).not.toMatch(/just took a step|always fills code/u);
  });

  it.each([
    "signing up",
    "registering",
    "linking",
    "authorizing",
    "exporting",
    "booking",
    "payment",
    "transfer",
    "changing",
    "setting up, replacing or removing an authenticator",
  ])("is told to answer unclear for: %s", (purpose) => {
    const [, refused] = completionDirectInstructions.split("Answer unclear for every page");
    expect(refused).toContain(purpose);
  });

  it.each([
    ["email", { sentCode: { channel: "email" } }],
    ["sms", { sentCode: { channel: "sms" } }],
    ["authenticator-app", { totp: {} }],
  ])("names the handler of a code from %s alone", async (source, kept) => {
    const outcome = await judging(coded(source)).judge(request);
    const [kind, extra] = Object.entries(kept)[0]!;
    expect(outcome).toMatchObject({ status: "ok", answer: coded(source) });
    expect(outcome.status === "ok" && outcome.value).toEqual({
      decision: "challenge",
      [kind]: { field: page.candidates[0]!.target, target: page.candidates[1]!.target, ...extra },
    });
  });

  it("keeps no code of another source or element, and says why", async () => {
    expect(await judging(coded("other")).judge(request)).toMatchObject({
      value: { decision: "challenge", totpDropped: "source-other" },
    });
    expect(await judging(coded("email", "nothing")).judge(request)).toMatchObject({
      value: { decision: "challenge", sentCodeDropped: "unknown-field" },
      answer: { code: { field: "?" } },
    });
  });

  it.each([
    { decision: "signed-in", marker: "help" },
    { decision: "rejected" },
    { decision: "optional" },
    { decision: "challenge" },
    { decision: "challenge", passkeyButton: "send" },
    { ...coded("email"), passwordButton: "send" },
  ])("takes no other answer: %j", async (result) => {
    expect(await judging(result).judge(request)).toMatchObject({ status: "failed" });
  });

  it("asks nothing of a malformed, incomplete or too large request", async () => {
    const { model, judge } = judging({ decision: "unclear" });
    const invalid = { status: "failed", error: "invalid-request", calls: 0 };
    expect(await judge({ ...request, observation: {} })).toMatchObject(invalid);
    expect(await judge({ ...request, loginPaths: [] })).toMatchObject(invalid);
    expect(await judge({ ...request, slots: [{}] })).toMatchObject(invalid);
    expect(await judge({ ...request, observation: { ...page, complete: false } })).toMatchObject({
      error: "incomplete-observation",
      calls: 0,
    });
    expect(model.doGenerateCalls).toHaveLength(0);
    const small = judging({ decision: "unclear" }, 256);
    expect(await small.judge(request)).toMatchObject({ error: "input-too-large", calls: 0 });
  });
});
