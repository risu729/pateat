import type { CardFrame, LoginObservation, ObservedCandidate } from "@pateat/contracts";
import { describe, expect, it } from "vitest";
import { cardFormInstructions, createCardFormJudge } from "./card-form";
import { textModel, textResult } from "./testing/fake-models";

// ADR 0035 amendment of 2026-12-11: synthetic payment pages, judged for their card inputs
// and, on a top page, its frames' roles. No model is called.

const limits = { timeoutMs: 1_000, maxInputBytes: 32_768 };
const input = (
  id: string,
  role: ObservedCandidate["role"],
  extra: Partial<ObservedCandidate> = {},
): ObservedCandidate => ({ id, role, target: { by: "id", value: id }, group: "pay", ...extra });
const paymentPage: LoginObservation = {
  version: 1,
  origin: "https://shop.example.test",
  path: "/checkout",
  language: "en",
  title: "Checkout",
  headings: ["Payment"],
  complete: true,
  candidates: [
    input("c1", "text", { label: "Card number", maxLength: 4 }),
    input("c2", "text", { label: "Card number", maxLength: 4 }),
    input("c3", "text", { label: "Card number", maxLength: 4 }),
    input("c4", "text", { label: "Card number", maxLength: 4 }),
    input("c5", "text", { label: "Expiry", placeholder: "MM/YY", maxLength: 5 }),
    input("c6", "password", { label: "Security code" }),
    input("c7", "text", { label: "Name on card" }),
    input("c8", "select", { label: "Card type" }),
    input("c9", "select", { label: "Month" }),
    input("c10", "select", { label: "Year" }),
    input("c11", "email", { label: "Email", autocomplete: "email", group: "account" }),
    input("c12", "button", { label: "Pay", target: { by: "text", value: "Pay" } }),
    input("c13", "tel", { label: "Card number", maxLength: 19 }),
  ],
};
const frame: CardFrame = {
  id: "frame:1",
  origin: "https://js.payments.example",
  title: "Secure card payment input frame",
  box: { x: 40, y: 300, width: 400, height: 60 },
  headings: ["Payment"],
};
const frameTop: LoginObservation = {
  ...paymentPage,
  candidates: [paymentPage.candidates[10]!, paymentPage.candidates[11]!],
};
const answer = (result: unknown) => JSON.stringify({ result });
const cardForm = (details: unknown[], frames?: unknown[]) =>
  answer({ decision: "card-form", details, ...(frames ? { frames } : {}) });
const whole = [
  { candidate: "c13", field: "card-number" },
  { candidate: "c5", field: "card-expiry", format: "mm/yy" },
  { candidate: "c6", field: "card-code" },
];

function judge(text: string) {
  const model = textModel(async () => textResult(text));
  return { model, judge: createCardFormJudge({ model, limits, maxOutputTokens: 512 }) };
}
const top = (observation: LoginObservation = paymentPage, frames?: CardFrame[]) => ({
  document: "top",
  observation,
  ...(frames ? { frames } : {}),
});

describe("card judgement (ADR 0035 amendment of 2026-12-11)", () => {
  it("returns the card inputs the model names, after sending the page without values", async () => {
    const { model, judge: run } = judge(
      cardForm([
        ...whole,
        { candidate: "c7", field: "card-name" },
        { candidate: "c8", field: "card-brand" },
      ]),
    );
    expect(await run(top())).toMatchObject({
      status: "ok",
      calls: 1,
      value: {
        details: [
          { candidate: "c13", field: "card-number" },
          { candidate: "c5", field: "card-expiry", format: "mm/yy" },
          { candidate: "c6", field: "card-code" },
          { candidate: "c7", field: "card-name" },
          { candidate: "c8", field: "card-brand" },
        ],
      },
    });
    const call = model.doGenerateCalls[0]!;
    const system = call.prompt.filter((message) => message.role === "system");
    expect(system.map((message) => message.content)).toEqual([cardFormInstructions]);
    const user = call.prompt.find((message) => message.role === "user")!;
    const text = user.content.find((part) => part.type === "text");
    expect(JSON.parse(text?.type === "text" ? text.text : "")).toEqual({
      task: "judge-card-form",
      document: "top",
      observation: paymentPage,
    });
  });

  it("makes a split number and an expiry in two selects one value each", async () => {
    const { judge: run } = judge(
      cardForm([
        { candidate: "c1", field: "card-number", part: "1" },
        { candidate: "c2", field: "card-number", part: "2" },
        { candidate: "c3", field: "card-number", part: "3" },
        { candidate: "c4", field: "card-number", part: "4" },
        { candidate: "c9", field: "card-expiry", part: "month" },
        // A select's year is matched by its four digits whatever the model says.
        { candidate: "c10", field: "card-expiry", part: "year", format: "yy" },
      ]),
    );
    expect(await run(top())).toMatchObject({
      status: "ok",
      value: {
        details: [
          { candidate: "c1", field: "card-number", part: 1 },
          { candidate: "c2", field: "card-number", part: 2 },
          { candidate: "c3", field: "card-number", part: 3 },
          { candidate: "c4", field: "card-number", part: 4 },
          { candidate: "c9", field: "card-expiry", part: "month", format: "mm" },
          { candidate: "c10", field: "card-expiry", part: "year", format: "yyyy" },
        ],
      },
    });
  });

  it("names the frames of a top page whose card inputs are all in frames", async () => {
    const { model, judge: run } = judge(
      cardForm([], [{ frame: "frame:1", role: "payment-provider" }]),
    );
    expect(await run(top(frameTop, [frame]))).toMatchObject({
      status: "ok",
      value: { details: [], frames: [{ frame: "frame:1", role: "payment-provider" }] },
    });
    const user = model.doGenerateCalls[0]!.prompt.find((message) => message.role === "user")!;
    const text = user.content.find((part) => part.type === "text");
    expect(JSON.parse(text?.type === "text" ? text.text : "")).toMatchObject({ frames: [frame] });
  });

  it("abstains when the model does, or names nothing", async () => {
    expect(
      await judge(answer({ decision: "abstain", reason: "no-card-form" })).judge(top()),
    ).toMatchObject({ status: "abstained", reason: "no-card-form" });
    expect(await judge(cardForm([])).judge(top())).toMatchObject({
      status: "abstained",
      reason: "no-card-form",
    });
  });

  it.each([
    ["an unknown candidate", [{ candidate: "c99", field: "card-number" }], "unknown-candidate"],
    [
      "one input twice",
      [...whole, { candidate: "c7", field: "card-name" }, { candidate: "c7", field: "card-name" }],
      "duplicate-candidate",
    ],
    ["an email input", [{ candidate: "c11", field: "card-number" }], "not-input"],
    ["a brand in a text input", [...whole, { candidate: "c7", field: "card-brand" }], "not-input"],
    [
      "an expiry without a format",
      [whole[0], { candidate: "c5", field: "card-expiry" }, whole[2]],
      "format",
    ],
    [
      "a part of a detail never split",
      [...whole, { candidate: "c7", field: "card-name", part: "1" }],
      "part",
    ],
    [
      "a number named whole and split",
      [...whole, { candidate: "c2", field: "card-number", part: "1" }],
      "duplicate-field",
    ],
    [
      "a split number of one part",
      [{ candidate: "c1", field: "card-number", part: "1" }, whole[1], whole[2]],
      "parts",
    ],
  ])("refuses %s", async (_name, details, reason) => {
    expect(await judge(cardForm(details)).judge(top())).toMatchObject({
      status: "failed",
      error: "invalid-output",
      detail: reason,
    });
  });

  it("takes any card detail alone, as a payment service's frame holding only one", async () => {
    // Stripe Elements shows the number, expiry date and code each in its own frame.
    const alone = [[whole[0]], [whole[1]], [whole[2]], [whole[1], whole[2]]];
    const judged = await Promise.all(
      alone.map((details) =>
        judge(cardForm(details)).judge({ document: "frame", observation: paymentPage }),
      ),
    );
    expect(judged).toMatchObject(alone.map((details) => ({ status: "ok", value: { details } })));
    // A top page's own holder name, beside the frames that hold the rest.
    const { judge: run } = judge(
      cardForm(
        [{ candidate: "c7", field: "card-name" }],
        [{ frame: "frame:1", role: "payment-provider" }],
      ),
    );
    expect(await run(top(paymentPage, [frame]))).toMatchObject({
      status: "ok",
      value: {
        details: [{ candidate: "c7", field: "card-name" }],
        frames: [{ frame: "frame:1", role: "payment-provider" }],
      },
    });
  });

  it("judges a top page with frames and no inputs of its own", async () => {
    const bare = { ...paymentPage, candidates: [] };
    const { model, judge: run } = judge(
      cardForm([], [{ frame: "frame:1", role: "payment-provider" }]),
    );
    expect(await run(top(bare, [frame]))).toMatchObject({
      status: "ok",
      value: { details: [], frames: [{ frame: "frame:1", role: "payment-provider" }] },
    });
    // Without frames, a page with no inputs is no request; a frame's document always has some.
    expect(await run(top(bare))).toMatchObject({ status: "failed", error: "invalid-request" });
    expect(await run({ document: "frame", observation: bare })).toMatchObject({
      status: "failed",
      error: "invalid-request",
    });
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it("refuses inputs that are not one form", async () => {
    const page: LoginObservation = {
      ...paymentPage,
      candidates: paymentPage.candidates.map((candidate) =>
        candidate.id === "c6" ? { ...candidate, group: "other" } : candidate,
      ),
    };
    expect(await judge(cardForm(whole)).judge(top(page))).toMatchObject({
      status: "failed",
      detail: "several-forms",
    });
  });

  it("refuses frames the request does not hold, and frames named by a frame's document", async () => {
    const unknown = cardForm([], [{ frame: "frame:2", role: "same-site" }]);
    expect(await judge(unknown).judge(top(frameTop, [frame]))).toMatchObject({
      status: "failed",
      detail: "unknown-frame",
      output: { frames: [{ frame: "?", role: "same-site" }] },
      answer: { frames: [{ frame: "?", role: "same-site" }] },
    });
    const twice = cardForm(
      [],
      [
        { frame: "frame:1", role: "same-site" },
        { frame: "frame:1", role: "unrelated" },
      ],
    );
    expect(await judge(twice).judge(top(frameTop, [frame]))).toMatchObject({
      detail: "duplicate-frame",
    });
    const fromFrame = cardForm(whole, [{ frame: "frame:1", role: "same-site" }]);
    expect(
      await judge(fromFrame).judge({ document: "frame", observation: paymentPage }),
    ).toMatchObject({ status: "failed", detail: "unknown-frame" });
  });

  it("refuses a request whose texts show a number or whose frame document lists frames", async () => {
    const { model, judge: run } = judge(cardForm(whole));
    const numbered = { ...paymentPage, headings: ["Order 1234"] };
    expect(await run(top(numbered))).toMatchObject({ status: "failed", error: "invalid-request" });
    const titled = { ...frame, title: "Card ending 4242" };
    expect(await run(top(frameTop, [titled]))).toMatchObject({ error: "invalid-request" });
    expect(
      await run({ document: "frame", observation: paymentPage, frames: [frame] }),
    ).toMatchObject({ error: "invalid-request" });
    expect(await run(top({ ...paymentPage, complete: false }))).toMatchObject({
      error: "incomplete-observation",
    });
    expect(model.doGenerateCalls).toHaveLength(0);
  });
});
