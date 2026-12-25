import type { CardFormRequest } from "@pateat/contracts";
import { describe, expect, it, vi } from "vitest";
import { createCardFormService } from "./card-form";
import type { ServiceTransport } from "./transport";

// ADR 0035 amendment of 2026-12-11: the extension side of the card judgement, with a
// synthetic transport.

const connection = {
  origin: "https://pateat.example.com",
  credential: "synthetic-credential",
  deviceId: "synthetic-device",
  rejected: false,
};
const request: CardFormRequest = {
  version: 1,
  document: "top",
  observation: {
    version: 1,
    origin: "https://shop.example",
    path: "/checkout",
    language: "en",
    complete: true,
    candidates: [{ id: "c1", role: "button", target: { by: "text", value: "Pay" } }],
  },
  frames: [{ id: "frame:1", box: { x: 0, y: 0, width: 400, height: 60 } }],
};
const timing = { timing: { roundTripMs: 1 } };

function setup(
  answer: Awaited<ReturnType<ServiceTransport["judgeCardForm"]>>,
  paired: typeof connection | null = connection,
) {
  const judgeCardForm = vi.fn<ServiceTransport["judgeCardForm"]>(async () => answer);
  const cards = createCardFormService({
    service: { connection: async () => paired ?? undefined },
    transport: { judgeCardForm },
  });
  return { cards, judgeCardForm };
}

describe("the card judgement service (ADR 0035 amendment of 2026-12-11)", () => {
  it("hides long numbers in locators, and keeps inputs alike without them apart", async () => {
    const { cards, judgeCardForm } = setup({
      kind: "result",
      result: { version: 1, status: "abstained", reason: "no-card-form" },
      ...timing,
    });
    const inputs = [
      { by: "id" as const, value: "f-12345678-month" },
      { by: "id" as const, value: "f-87654321-month" },
      { by: "name" as const, value: "f-12345678-month" },
      { by: "id" as const, value: "code-123" },
    ];
    const numbered: CardFormRequest = {
      ...request,
      observation: {
        ...request.observation,
        candidates: inputs.map((target, at) => ({ id: `c${at + 1}`, role: "text", target })),
      },
    };
    await cards.judge(numbered);
    const sent = judgeCardForm.mock.calls[0]![2];
    expect(sent.observation.candidates.map(({ id, target }) => [id, target])).toEqual([
      ["c1", { by: "id", value: "f-[number]-month" }],
      ["c2", { by: "id", value: "f-[number]-month.2" }],
      ["c3", { by: "name", value: "f-[number]-month" }],
      ["c4", { by: "id", value: "code-123" }],
    ]);
    // The device keeps its own.
    expect(numbered.observation.candidates[0]!.target).toEqual(inputs[0]);
  });

  it("sends the document with the connection's credential and keeps its answer", async () => {
    const { cards, judgeCardForm } = setup({
      kind: "result",
      result: {
        version: 1,
        status: "judged",
        purpose: "payment",
        details: [],
        frames: [{ frame: "frame:1", role: "payment-provider" }],
      },
      ...timing,
    });
    expect(await cards.judge(request)).toEqual({
      outcome: "judged",
      purpose: "payment",
      details: [],
      frames: [{ frame: "frame:1", role: "payment-provider" }],
    });
    expect(judgeCardForm).toHaveBeenCalledWith(connection.origin, connection.credential, request);
  });

  it.each([
    ["an input the request does not hold", [{ candidate: "c9", field: "card-number" }], undefined],
    [
      "one input twice",
      [
        { candidate: "c1", field: "card-number" },
        { candidate: "c1", field: "card-code" },
      ],
      undefined,
    ],
    ["a frame the request does not hold", [], [{ frame: "frame:2", role: "payment-provider" }]],
    [
      "one frame twice",
      [],
      [
        { frame: "frame:1", role: "payment-provider" },
        { frame: "frame:1", role: "unclear" },
      ],
    ],
  ] as const)("keeps no judgement that names %s", async (_name, details, frames) => {
    const { cards } = setup({
      kind: "result",
      result: {
        version: 1,
        status: "judged",
        purpose: "payment",
        details: [...details],
        ...(frames ? { frames: [...frames] } : {}),
      },
      ...timing,
    });
    expect(await cards.judge(request)).toEqual({
      outcome: "failed",
      reason: "unexpected-response",
    });
  });

  it("keeps no frames a frame's document was answered with", async () => {
    const { frames: _frames, ...rest } = request;
    const inFrame: CardFormRequest = { ...rest, document: "frame" };
    const answer = (frames?: { frame: string; role: "payment-provider" }[]) =>
      setup({
        kind: "result",
        result: {
          version: 1,
          status: "judged",
          purpose: "payment",
          details: [{ candidate: "c1", field: "card-code" }],
          ...(frames ? { frames } : {}),
        },
        ...timing,
      }).cards.judge(inFrame);
    expect(await answer()).toEqual({
      outcome: "judged",
      purpose: "payment",
      details: [{ candidate: "c1", field: "card-code" }],
    });
    expect(await answer([{ frame: "frame:1", role: "payment-provider" }])).toEqual({
      outcome: "failed",
      reason: "unexpected-response",
    });
  });

  it("sends nothing without a connection, or with one the service rejected", async () => {
    for (const paired of [null, { ...connection, rejected: true }]) {
      const { cards, judgeCardForm } = setup({ kind: "rejected", ...timing }, paired);
      // oxlint-disable-next-line no-await-in-loop
      expect(await cards.judge(request)).toEqual({ outcome: "skipped", reason: "not-connected" });
      expect(judgeCardForm).not.toHaveBeenCalled();
    }
  });

  it.each([
    [
      { kind: "result", result: { version: 1, status: "abstained", reason: "no-card-form" } },
      { outcome: "abstained", reason: "no-card-form" },
    ],
    [
      { kind: "result", result: { version: 1, status: "unavailable", reason: "card-form-limit" } },
      { outcome: "unavailable", reason: "card-form-limit" },
    ],
    [
      { kind: "result", result: { version: 1, status: "failed", error: "invalid-output" } },
      { outcome: "failed", reason: "invalid-output" },
    ],
    [
      {
        kind: "result",
        result: {
          version: 1,
          status: "failed",
          error: "invalid-output",
          rejection: { check: "plan", reason: "parts" },
        },
      },
      { outcome: "failed", reason: "invalid-output", rejection: "parts" },
    ],
    [
      {
        kind: "result",
        result: {
          version: 1,
          status: "failed",
          error: "invalid-output",
          rejection: { check: "schema", issue: "max-length", path: "result.details" },
        },
      },
      { outcome: "failed", reason: "invalid-output", rejection: "schema:max-length" },
    ],
    [
      {
        kind: "result",
        result: {
          version: 1,
          status: "model-call",
          call: { index: 0, headers: {}, body: "{}" },
        },
      },
      { outcome: "failed", reason: "unexpected-response" },
    ],
    [{ kind: "rejected" }, { outcome: "failed", reason: "device-rejected" }],
    [
      { kind: "failed", error: "timeout" },
      { outcome: "failed", reason: "timeout" },
    ],
  ] as const)("reads %o as %o", async (answer, outcome) => {
    const { cards } = setup({ ...answer, ...timing } as Awaited<
      ReturnType<ServiceTransport["judgeCardForm"]>
    >);
    expect(await cards.judge(request)).toEqual(outcome);
  });
});
