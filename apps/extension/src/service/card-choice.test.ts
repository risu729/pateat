import type { CardChoiceRequest } from "@pateat/contracts";
import { CARD_FORM_JUDGEMENTS_PER_DAY } from "@pateat/generation";
import { describe, expect, it, vi } from "vitest";
import { createCardChoiceService } from "./card-choice";
import {
  createDeviceGeneration,
  createDeviceGenerationBackend,
  DEVICE_GENERATION_ORIGIN,
} from "./device-generation";
import { createDeviceModel } from "./device-model";
import { createDeviceRecipes } from "./device-recipes";
import type { ServiceTransport } from "./transport";

// ADR 0035, second card amendment of 2026-12-25: the extension side of the card choice,
// with synthetic names, a synthetic transport and a synthetic Anthropic.

const connection = {
  origin: "https://pateat.example.com",
  credential: "synthetic-credential",
  deviceId: "synthetic-device",
  rejected: false,
};
const request: CardChoiceRequest = {
  version: 1,
  origin: "https://card.example.test",
  login: "Synthetic login",
  cards: [
    { id: "c1", name: "Synthetic one" },
    { id: "c2", name: "Synthetic two" },
  ],
};
const timing = { timing: { roundTripMs: 1 } };
type Answer = Awaited<ReturnType<ServiceTransport["judgeCardChoice"]>>;

function setup(answer: Answer, connect: () => Promise<typeof connection | undefined>) {
  const judgeCardChoice = vi.fn<ServiceTransport["judgeCardChoice"]>(async () => answer);
  const cards = createCardChoiceService({
    service: { connection: connect },
    transport: { judgeCardChoice },
  });
  return { cards, judgeCardChoice };
}

describe("the card choice service", () => {
  it("sends the names with the connection's credential and takes a card it sent", async () => {
    const chosen = (card: string) =>
      setup(
        { kind: "result", result: { version: 1, status: "chosen", card }, ...timing },
        async () => connection,
      );
    const { cards, judgeCardChoice } = chosen("c2");
    expect(await cards.choose(request)).toEqual({ outcome: "chosen", card: "c2" });
    expect(judgeCardChoice).toHaveBeenCalledWith(connection.origin, connection.credential, request);
    expect(await chosen("c3").cards.choose(request)).toEqual({
      outcome: "failed",
      reason: "unexpected-response",
    });
  });

  it.each([
    ["no connection", async () => undefined],
    ["one the service rejected", async () => ({ ...connection, rejected: true })],
    ["one that cannot be read", () => Promise.reject(new Error("synthetic"))],
  ])("sends nothing with %s", async (_name, connect) => {
    const { cards, judgeCardChoice } = setup({ kind: "rejected", ...timing }, connect);
    expect(await cards.choose(request)).toEqual({ outcome: "skipped", reason: "not-connected" });
    expect(judgeCardChoice).not.toHaveBeenCalled();
  });

  it.each([
    [
      { kind: "result", result: { version: 1, status: "abstained", reason: "no-match" } },
      { outcome: "abstained", reason: "no-match" },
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
        result: { version: 1, status: "model-call", call: { index: 0, headers: {}, body: "{}" } },
      },
      { outcome: "failed", reason: "unexpected-response" },
    ],
    [{ kind: "rejected" }, { outcome: "failed", reason: "device-rejected" }],
    [
      { kind: "failed", error: "timeout" },
      { outcome: "failed", reason: "timeout" },
    ],
  ] as const)("reads %o as %o", async (answer, outcome) => {
    const { cards } = setup({ ...answer, ...timing } as Answer, async () => connection);
    expect(await cards.choose(request)).toEqual(outcome);
  });
});

describe("a card choice with this device's own key (ADR 0040)", () => {
  function device(answers: string[], cardForms: { at: number }[] = []) {
    const sent: unknown[] = [];
    const store = (initial?: unknown) => {
      let value = initial;
      return {
        read: async () => structuredClone(value),
        write: async (next: unknown) => void (value = structuredClone(next)),
        clear: async () => void (value = undefined),
      };
    };
    const model = createDeviceModel({
      limits: async () => ({ dailyUsd: 5, monthlyUsd: 100 }),
      storage: { ...store(), read: async () => ({ version: 1, apiKey: "sk-ant-synthetic-abcd" }) },
      clef: { read: async () => undefined },
      spend: store(),
      fetch: async (_input, init) => {
        sent.push(JSON.parse(init!.body as string));
        return Response.json({
          id: "msg_synthetic",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          content: [{ type: "text", text: answers.shift() }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 900, output_tokens: 40 },
        });
      },
    });
    const backend = createDeviceGenerationBackend({
      recipes: createDeviceRecipes({ storage: store(), transport: { writeRecipe: vi.fn() } }),
      storage: store({
        version: 1,
        attempts: [],
        repairs: [],
        judgements: [],
        layoutUses: [],
        judgementRequests: [],
        cardForms,
      }),
      key: model.direct,
      bindings: async () => [],
      paired: async () => false,
    });
    const { judgeCardChoice } = createDeviceGeneration(backend);
    return {
      sent,
      backend,
      choose: (body: CardChoiceRequest) => judgeCardChoice(DEVICE_GENERATION_ORIGIN, "", body),
    };
  }

  it("asks with it, and counts the question with the card judgements kept here", async () => {
    const answer = JSON.stringify({ result: { decision: "choose", card: "c1" } });
    const { choose, sent, backend } = device([answer]);
    expect(await choose(request)).toMatchObject({
      kind: "result",
      result: { status: "chosen", card: "c1" },
    });
    expect(await backend.cardFormsSince(0)).toBe(1);
    // A request the route refuses never reaches the model.
    expect(await choose({ ...request, login: "Card 4111" })).toMatchObject({
      kind: "failed",
      error: "unexpected-response",
    });
    expect(sent).toHaveLength(1);
  });

  it("stops at the day's count they share", async () => {
    const now = Date.now();
    const { choose, sent } = device(
      [],
      Array.from({ length: CARD_FORM_JUDGEMENTS_PER_DAY }, () => ({ at: now })),
    );
    expect(await choose(request)).toMatchObject({
      result: { status: "unavailable", reason: "card-form-limit" },
    });
    expect(sent).toEqual([]);
  });
});
