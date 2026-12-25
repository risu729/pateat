import {
  type CompletionRequest,
  deviceModelRequestHash,
  type LoginObservation,
  type StoredLoginRecipe,
} from "@pateat/contracts";
import { ATTEMPT_WINDOW_MS, JUDGEMENTS_PER_RECIPE_DAY } from "@pateat/generation";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import {
  createDeviceGeneration,
  createDeviceGenerationBackend,
  DEVICE_GENERATION_ORIGIN,
} from "./device-generation";
import { createDeviceRecipes } from "./device-recipes";

// The recipe's judge requests of a UTC day on a device without a pairing (ADR 0027
// amendment of 2026-12-24, #1460). Synthetic pages, key and answers; nothing leaves the test.

const LIMIT = JUDGEMENTS_PER_RECIPE_DAY;
const DAY_MS = 24 * 60 * 60 * 1000;
const MIDNIGHT = Date.UTC(2026, 11, 24);
const day = { since: MIDNIGHT, limit: LIMIT };
const origin = "https://shop.example.test";
const candidate = (id: string, role: "button" | "text", label: string) => ({
  id,
  role,
  target: { by: "id" as const, value: id },
  label,
});
const page = (candidates: LoginObservation["candidates"], path = "/home"): LoginObservation => ({
  version: 1,
  origin,
  path,
  language: "en",
  complete: true,
  candidates,
});
const homePage = page([candidate("later", "button", "Remind me later")]);
const recipe: StoredLoginRecipe = {
  version: 1,
  id: "gen_synthetic",
  revision: 1,
  origin,
  layouts: [
    {
      key: "1000",
      createdAt: 1000,
      pageKind: "sign-in",
      slots: ["password"],
      steps: [
        {
          kind: "fill",
          effect: "prepare",
          path: "/login",
          fields: [{ slot: "password", target: { by: "id", value: "password" } }],
        },
        {
          kind: "click",
          path: "/login",
          target: { by: "id", value: "sign-in" },
          purpose: "submit",
        },
      ],
      maxSubmissions: 1,
    },
  ],
};

/** What the model answers: a decision, or `refusal`, which asks the next model. */
type Reply = "optional" | "challenge" | "unclear" | "rejected" | "refusal";

/** A device with `recipe`; `start` begins a new backend over what the last one stored. */
async function setup() {
  const kept: { recipes?: unknown; record?: unknown } = {};
  const storage = (key: keyof typeof kept) => ({
    read: async () => structuredClone(kept[key]),
    write: async (value: unknown) => {
      kept[key] = structuredClone(value);
    },
    clear: async () => {
      delete kept[key];
    },
  });
  const recipes = createDeviceRecipes({
    storage: storage("recipes"),
    transport: { writeRecipe: vi.fn() },
  });
  await recipes.write(recipe.id, { version: 1, state: "active", expectedRevision: 0, recipe });
  const replies: Reply[] = [];
  const send = vi.fn(async (_apiKey: string, _call: unknown, body: string) => {
    const reply = replies.shift();
    if (reply === undefined) throw new Error("No synthetic reply queued");
    const { model } = JSON.parse(body) as { model: string };
    return {
      cost: 0,
      response: {
        kind: "response" as const,
        request: await deviceModelRequestHash(body),
        status: 200,
        body: JSON.stringify({
          id: "msg_synthetic",
          type: "message",
          role: "assistant",
          model,
          ...(reply === "refusal"
            ? {
                content: [],
                stop_reason: "refusal",
                stop_details: { type: "refusal", category: "cyber", explanation: "synthetic" },
              }
            : {
                content: [{ type: "text", text: JSON.stringify({ result: { decision: reply } }) }],
                stop_reason: "end_turn",
              }),
          stop_sequence: null,
          usage: { input_tokens: 1_000, output_tokens: 100 },
        }),
      },
    };
  });
  const start = () => {
    const backend = createDeviceGenerationBackend({
      recipes,
      storage: storage("record"),
      key: {
        setting: async () => ({ version: 1, apiKey: "sk-ant-synthetic" }),
        clefSetting: async () => undefined,
        stopped: async () => undefined,
        charge: async () => {},
        send,
        sendClef: vi.fn(),
      },
      bindings: async () => [],
      paired: async () => false,
    });
    const generation = createDeviceGeneration(backend);
    const judge = async (reply: Reply | Reply[], extra: Partial<CompletionRequest> = {}) => {
      replies.splice(0, Infinity, ...[reply].flat());
      const answer = await generation.judgeCompletion(DEVICE_GENERATION_ORIGIN, "", recipe.id, {
        version: 1,
        slots: [],
        revision: 1,
        route: "password",
        branch: "1000",
        observation: homePage,
        ...extra,
      } as CompletionRequest);
      if (answer.kind !== "result") throw new Error(answer.kind);
      return answer.result;
    };
    return { backend, judge };
  };
  return { start, send };
}

describe("a device's judge requests of a UTC day", () => {
  let clock: MockInstance<typeof Date.now>;
  beforeEach(() => {
    clock = vi.spyOn(Date, "now").mockReturnValue(MIDNIGHT + DAY_MS / 2);
  });
  afterEach(() => {
    clock.mockRestore();
  });

  it("judges a page whose request failed again ten minutes later", async () => {
    // ADR 0029 amendment of 2026-12-25 (#2292).
    const { start, send } = await setup();
    const device = start();
    // No reply is queued, so the model call fails.
    expect(await device.judge([])).not.toMatchObject({ status: "challenge" });
    const sent = send.mock.calls.length;
    const unanswered = { version: 1, status: "unavailable", reason: "judgement-unanswered" };
    expect(await device.judge("challenge")).toEqual(unanswered);
    clock.mockReturnValue(MIDNIGHT + DAY_MS / 2 + ATTEMPT_WINDOW_MS);
    expect(await device.judge("challenge")).toEqual(unanswered);
    expect(send).toHaveBeenCalledTimes(sent);
    clock.mockReturnValue(MIDNIGHT + DAY_MS / 2 + ATTEMPT_WINDOW_MS + 1);
    expect(await device.judge("challenge")).toEqual({ version: 1, status: "challenge" });
    expect(send).toHaveBeenCalledTimes(sent + 1);
  });

  it.each<{ label: string; reply: Reply; request: (index: number) => Partial<CompletionRequest> }>([
    { label: "judged `optional` each time", reply: "optional", request: () => ({}) },
    {
      label: "judged `challenge` with other inputs each time",
      reply: "challenge",
      request: (index) => ({
        observation: page([candidate(`answer-${index}`, "text", "Answer")]),
      }),
    },
    { label: "judged afresh", reply: "unclear", request: () => ({ rejudge: true }) },
  ])(
    "sends a page $label up to the day's limit, also over a restart",
    async ({ reply, request }) => {
      const { start, send } = await setup();
      let device = start();
      // The day's first requests, so that only its last ones go through the model.
      const left = 4;
      for (let index = left; index < LIMIT; index++)
        // oxlint-disable-next-line no-await-in-loop -- One count after another.
        expect(await device.backend.reserveJudgement(recipe.id, Date.now(), day)).toBe(true);
      const answers: unknown[] = [];
      for (let index = 0; index <= left; index++) {
        // The worker stops and starts again halfway, and once the day is full.
        if (index === left / 2 || index === left) device = start();
        // oxlint-disable-next-line no-await-in-loop -- One request after another.
        answers.push(await device.judge(reply, request(index)));
      }
      const judged = { version: 1, status: reply };
      expect(answers).toEqual([
        ...Array.from({ length: left }, () => judged),
        { version: 1, status: "unavailable", reason: "judgement-limit" },
      ]);
      expect(send).toHaveBeenCalledTimes(left);
      expect(await device.backend.judgementsSince(recipe.id, MIDNIGHT)).toBe(LIMIT);
      // The next UTC day judges it again, and forgets the counts of the last one.
      clock.mockReturnValue(MIDNIGHT + DAY_MS);
      expect(await device.judge(reply, request(left + 1))).toEqual(judged);
      expect(await device.backend.judgementsSince(recipe.id, MIDNIGHT)).toBe(1);
    },
  );

  it("counts a request once whatever its model calls, and none for a kept answer", async () => {
    const { start, send } = await setup();
    const { backend, judge } = start();
    expect(await judge(["refusal", "rejected"])).toMatchObject({ status: "rejected" });
    expect(send).toHaveBeenCalledTimes(2);
    expect(await backend.judgementsSince(recipe.id, MIDNIGHT)).toBe(1);
    const kept = { status: "unavailable", reason: "judged-rejected" };
    expect(await judge([])).toMatchObject(kept);
    expect(await backend.judgementsSince(recipe.id, MIDNIGHT)).toBe(1);
    // It still answers once the day is full.
    for (let index = 1; index < LIMIT; index++)
      // oxlint-disable-next-line no-await-in-loop -- One count after another.
      expect(await backend.reserveJudgement(recipe.id, Date.now(), day)).toBe(true);
    expect(await judge([])).toMatchObject(kept);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("judges a code page again once its boxes are described, whatever it kept", async () => {
    // Steam's page before and after ADR 0027's amendment of 2026-12-25: only the site search
    // was described, then the first box of its code too.
    const { start, send } = await setup();
    const { judge } = start();
    const search = candidate("search", "text", "Search");
    const before = { observation: page([search], "/login/") };
    expect(await judge("unclear", before)).toMatchObject({ status: "unclear" });
    await judge([], before);
    expect(send).toHaveBeenCalledTimes(1);
    const box = {
      id: "code",
      role: "text" as const,
      target: { by: "code-boxes" as const, value: "5" as const },
      maxLength: 1,
      digits: 5,
    };
    const after = { observation: page([search, box], "/login/") };
    expect(await judge("challenge", after)).toMatchObject({ status: "challenge" });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("counts concurrent requests exactly up to the limit, for each recipe apart", async () => {
    const { backend } = (await setup()).start();
    const reserve = (recipeId: string, count: number) =>
      Array.from({ length: count }, () => backend.reserveJudgement(recipeId, Date.now(), day));
    const [mine, other] = await Promise.all([
      Promise.all(reserve(recipe.id, LIMIT + 5)),
      Promise.all(reserve("gen_other", 3)),
    ]);
    expect(mine.filter(Boolean)).toHaveLength(LIMIT);
    expect(other).toEqual([true, true, true]);
    expect(await backend.judgementsSince(recipe.id, MIDNIGHT)).toBe(LIMIT);
    expect(await backend.judgementsSince("gen_other", MIDNIGHT)).toBe(3);
  });

  it("counts from the UTC midnight, dropping the counts before it", async () => {
    const { backend } = (await setup()).start();
    const yesterday = { since: MIDNIGHT - DAY_MS, limit: 1 };
    expect(await backend.reserveJudgement(recipe.id, MIDNIGHT - 1, yesterday)).toBe(true);
    expect(await backend.reserveJudgement(recipe.id, MIDNIGHT - 1, yesterday)).toBe(false);
    expect(await backend.reserveJudgement("gen_other", MIDNIGHT - 1, yesterday)).toBe(true);
    const today = { since: MIDNIGHT, limit: 1 };
    expect(await backend.reserveJudgement(recipe.id, MIDNIGHT, today)).toBe(true);
    expect(await backend.reserveJudgement(recipe.id, MIDNIGHT, today)).toBe(false);
    expect(await backend.judgementsSince(recipe.id, 0)).toBe(1);
    expect(await backend.judgementsSince("gen_other", 0)).toBe(0);
  });
});
