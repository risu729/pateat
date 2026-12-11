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
  it("sends the document with the connection's credential and keeps its answer", async () => {
    const { cards, judgeCardForm } = setup({
      kind: "result",
      result: {
        version: 1,
        status: "judged",
        details: [],
        frames: [{ frame: "frame:1", role: "payment-provider" }],
      },
      ...timing,
    });
    expect(await cards.judge(request)).toEqual({
      outcome: "judged",
      details: [],
      frames: [{ frame: "frame:1", role: "payment-provider" }],
    });
    expect(judgeCardForm).toHaveBeenCalledWith(connection.origin, connection.credential, request);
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
