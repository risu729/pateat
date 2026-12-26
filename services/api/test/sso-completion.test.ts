import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import {
  deviceModelRequestHash,
  type SsoCompletionRequest,
  type SsoRecipeDocument,
} from "@pateat/contracts";
import {
  ATTEMPT_WINDOW_MS,
  judgeCompletion,
  JUDGEMENTS_PER_RECIPE_DAY,
  generatedRecipeId,
  type GenerationBackend,
  type GenerationCall,
  type GenerationCallResult,
} from "@pateat/generation";
import { textModel, textResult } from "../../../packages/inference/src/testing/fake-models";
import { d1Backend } from "../src/recipes/backend";
import { createDeviceToken, hashDeviceToken } from "../src/auth";
import { countedJudgements, spendJudgements } from "./judgement-count";

const origin = "https://rp.example.test";
const modelBody = JSON.stringify({
  model: "claude-opus-5-5",
  messages: [{ role: "user", content: "Synthetic RP return" }],
});
async function setup() {
  const ownerId = crypto.randomUUID();
  const deviceId = "device-" + crypto.randomUUID();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO owners (id, created_at) VALUES (?, ?)").bind(ownerId, now),
    env.DB.prepare("INSERT INTO profiles (owner_id, id, name) VALUES (?, ?, 'Default')").bind(
      ownerId,
      ownerId,
    ),
    env.DB.prepare(
      "INSERT INTO devices (id, owner_id, profile_id, token_hash, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(deviceId, ownerId, ownerId, await hashDeviceToken(createDeviceToken()), now, now),
  ]);
  const backend = d1Backend(env, { ownerId, deviceId, profileId: ownerId }, { startedAt: now });
  const recipeId = await generatedRecipeId(origin, "/signin");
  const recipe: SsoRecipeDocument = {
    version: 1,
    id: recipeId,
    revision: 1,
    origin,
    sso: {
      path: "/signin",
      layouts: [
        {
          key: "1000",
          createdAt: 1000,
          entries: [{ label: "Synthetic provider", target: { by: "id", value: "provider" } }],
        },
      ],
    },
  };
  expect(
    await backend.writeRecipe(
      recipeId,
      { version: 1, state: "active", expectedRevision: 0, recipe },
      { sources: { origin: "device" } },
    ),
  ).toMatchObject({ ok: true });
  const request: SsoCompletionRequest = {
    version: 1,
    kind: "sso-completion",
    revision: 1,
    layout: "1000",
    observation: {
      version: 1,
      origin,
      path: "/home",
      language: "en",
      complete: true,
      candidates: [
        { id: "logout", role: "button", target: { by: "id", value: "logout" }, label: "Sign out" },
      ],
    },
  };
  let modelCalls = 0;
  /** What the model answers; a test may change it. */
  const reply: { result: unknown } = { result: { decision: "signed-in", marker: "logout" } };
  const model = textModel(async () => {
    modelCalls++;
    return textResult(JSON.stringify(reply));
  });
  const call: GenerationBackend["call"] = async <T>(
    input: GenerationCall<T>,
  ): Promise<GenerationCallResult<T>> => {
    const blocked = await input.gate?.(Date.now());
    if (blocked) return { status: "unavailable", reason: blocked };
    if (input.device && input.device.responses.length === 0) {
      const uncounted = await input.beforeDeviceCall?.(Date.now());
      if (uncounted) return { status: "unavailable", reason: uncounted };
      return {
        status: "device-call",
        call: {
          index: 0,
          headers: { "content-type": "application/json" },
          body: modelBody,
        },
      };
    }
    const refused = await input.beforeSend?.(Date.now());
    if (refused) return { status: "unavailable", reason: refused };
    return {
      status: "called",
      outcome: await input.invoke(model as unknown as Parameters<typeof input.invoke>[0]),
      served: { provider: "anthropic", model: "claude-opus-5-5", effort: "low", speed: "standard" },
      timings: { preModelMs: 0, tokenMs: 0, modelMs: 0 },
    };
  };
  const generationBackend = { ...backend, call };
  const judgements = async () =>
    (
      await env.DB.prepare("SELECT verdict FROM page_judgements WHERE owner_id = ?")
        .bind(ownerId)
        .all<{ verdict: string | null }>()
    ).results.map((row) => row.verdict);
  return {
    ownerId,
    recipeId,
    request,
    backend,
    generationBackend,
    judgements,
    reply,
    counted: () => countedJudgements(ownerId, recipeId),
    spend: (count: number, at?: number) => spendJudgements(ownerId, recipeId, count, at),
    calls: () => modelCalls,
  };
}
describe("dedicated SSO completion uses real local D1 persistence", () => {
  it("judges a return page whose request failed again ten minutes later", async () => {
    // ADR 0029 amendment of 2026-12-25 (#2292).
    const h = await setup();
    const answer = h.reply.result;
    h.reply.result = { decision: "no such decision" };
    const judge = () => judgeCompletion(h.generationBackend, h.recipeId, h.request);
    expect(await judge()).toMatchObject({ status: "failed" });
    expect(await h.judgements()).toEqual([null]);
    h.reply.result = answer;
    const calls = h.calls();
    const unanswered = { status: "unavailable", reason: "judgement-unanswered" };
    expect(await judge()).toMatchObject(unanswered);
    const age = (ms: number) =>
      env.DB.prepare("UPDATE page_judgements SET judged_at = judged_at - ? WHERE owner_id = ?")
        .bind(ms, h.ownerId)
        .run();
    await age(ATTEMPT_WINDOW_MS / 2);
    expect(await judge()).toMatchObject(unanswered);
    expect(h.calls()).toBe(calls);
    await age(ATTEMPT_WINDOW_MS / 2 + 1);
    expect(await judge()).toMatchObject({ status: "signed-in" });
    expect(h.calls()).toBe(calls + 1);
    expect(await h.judgements()).toEqual(["signed-in"]);
  });

  it("stores the learned per-layout marker and its provider-tagged judged provenance", async () => {
    const h = await setup();
    expect(await judgeCompletion(h.generationBackend, h.recipeId, h.request)).toMatchObject({
      status: "signed-in",
      change: { revision: 2, state: "active" },
    });
    const head = await h.backend.readHead(h.recipeId);
    expect(head).toMatchObject({
      state: "active",
      recipe: { sso: { layouts: [{ completion: [{ target: { by: "id", value: "logout" } }] }] } },
    });
    const units = await env.DB.prepare(
      "SELECT unit, origin, provider FROM recipe_unit_sources WHERE owner_id = ? AND recipe_id = ?",
    )
      .bind(h.ownerId, h.recipeId)
      .all();
    expect(units.results).toContainEqual(
      expect.objectContaining({ unit: "sso-marker:0", origin: "judged", provider: "anthropic" }),
    );
    // The page's one judgement of the day, kept with its verdict.
    expect(await h.judgements()).toEqual(["signed-in"]);
    expect(await h.counted()).toBe(1);
    expect(h.calls()).toBe(1);
  });
  it("relays the call to the device and judges the page once, without replay", async () => {
    const h = await setup();
    const first = await judgeCompletion(h.generationBackend, h.recipeId, {
      ...h.request,
      deviceModel: { responses: [] },
    });
    expect(first).toMatchObject({ status: "model-call", call: { index: 0, body: modelBody } });
    // The device has not called the model yet: nothing is judged. The request is counted
    // before the device makes its call, and its later pass is answered though the day is
    // full by then (ADR 0027 amendment of 2026-12-24).
    expect(await h.judgements()).toEqual([]);
    expect(await h.counted()).toBe(1);
    await h.spend(JUDGEMENTS_PER_RECIPE_DAY - 1);
    expect(h.calls()).toBe(0);
    const complete: SsoCompletionRequest = {
      ...h.request,
      deviceModel: {
        responses: [
          {
            kind: "response",
            request: await deviceModelRequestHash(modelBody),
            status: 200,
            body: "Synthetic provider response",
          },
        ],
      },
    };
    expect(await judgeCompletion(h.generationBackend, h.recipeId, complete)).toMatchObject({
      status: "signed-in",
      change: { revision: 2 },
    });
    expect(await h.judgements()).toEqual(["signed-in"]);
    expect(h.calls()).toBe(1);
    // The same request again names the revision the marker replaced: no second judgement.
    expect(await judgeCompletion(h.generationBackend, h.recipeId, complete)).toMatchObject({
      status: "unavailable",
      reason: "recipe-conflict",
    });
    expect(await h.judgements()).toEqual(["signed-in"]);
    expect(h.calls()).toBe(1);
    expect(await h.counted()).toBe(JUDGEMENTS_PER_RECIPE_DAY);
  });
  it("hands the device no call once the recipe's judgements of the day are spent", async () => {
    const h = await setup();
    await h.spend(JUDGEMENTS_PER_RECIPE_DAY);
    // Through the service's own calls: it never asks a model for a device's request.
    for (const backend of [h.backend, h.generationBackend])
      expect(
        // oxlint-disable-next-line no-await-in-loop -- One request after another.
        await judgeCompletion(backend, h.recipeId, {
          ...h.request,
          deviceModel: { responses: [] },
        }),
      ).toMatchObject({ status: "unavailable", reason: "judgement-limit" });
    expect(await h.counted()).toBe(JUDGEMENTS_PER_RECIPE_DAY);
    expect(await h.judgements()).toEqual([]);
  });
  it("counts each return page and an `unclear` one judged again, up to the day's limit", async () => {
    const h = await setup();
    h.reply.result = { decision: "unclear" };
    const judge = (observation: Partial<SsoCompletionRequest["observation"]> = {}) =>
      judgeCompletion(h.generationBackend, h.recipeId, {
        ...h.request,
        observation: { ...h.request.observation, ...observation },
      });
    const other = {
      candidates: [
        ...h.request.observation.candidates,
        {
          id: "project",
          role: "link" as const,
          target: { by: "text" as const, value: "Project" },
          label: "Project",
        },
      ],
    };
    /** Leaves the kept row as one judged on the UTC day before, as only then it is retaken. */
    const yesterday = () =>
      env.DB.prepare(
        "UPDATE page_judgements SET judged_at = judged_at - 86400000 WHERE owner_id = ?",
      )
        .bind(h.ownerId)
        .run();
    expect(await judge()).toMatchObject({ status: "unclear" });
    await yesterday();
    expect(await judge(other)).toMatchObject({ status: "unclear" });
    expect(h.calls()).toBe(2);
    expect(await h.counted()).toBe(2);
    await h.spend(JUDGEMENTS_PER_RECIPE_DAY - 3);
    expect(await judge({ path: "/orders" })).toMatchObject({ status: "unclear" });
    expect(await h.counted()).toBe(JUDGEMENTS_PER_RECIPE_DAY);
    // Full: neither another page nor the retaken one is sent, and the row keeps its verdict.
    await yesterday();
    for (const observation of [{ path: "/help" }, {}])
      // oxlint-disable-next-line no-await-in-loop -- One request after another.
      expect(await judge(observation)).toMatchObject({
        status: "unavailable",
        reason: "judgement-limit",
      });
    // The kept answer of the same page needs no judgement of the day.
    expect(await judge(other)).toMatchObject({ status: "unavailable", reason: "already-judged" });
    expect(h.calls()).toBe(3);
    expect(await h.counted()).toBe(JUDGEMENTS_PER_RECIPE_DAY);
    expect(await h.judgements()).toEqual(["unclear", "unclear"]);
    // The next day's count starts anew.
    await env.DB.prepare(
      "UPDATE judgement_requests SET judged_at = judged_at - 86400000 WHERE owner_id = ?",
    )
      .bind(h.ownerId)
      .run();
    expect(await judge()).toMatchObject({ status: "unclear" });
    expect(await h.counted()).toBe(1);
  });
  it("lets one of the returns past the gate together take the day's last judgement", async () => {
    const h = await setup();
    h.reply.result = { decision: "unclear" };
    await h.spend(JUDGEMENTS_PER_RECIPE_DAY - 1);
    // Every request passes its gate before any goes on.
    const requests = 4;
    let arrived = 0;
    let allGated!: () => void;
    const gated = new Promise<void>((resolve) => {
      allGated = resolve;
    });
    const backend: GenerationBackend = {
      ...h.generationBackend,
      call: (call) =>
        h.generationBackend.call({
          ...call,
          gate: async (now) => {
            const blocked = await call.gate?.(now);
            if (++arrived === requests) allGated();
            await gated;
            return blocked;
          },
        }),
    };
    const answers = await Promise.all(
      Array.from({ length: requests }, (_, index) =>
        judgeCompletion(backend, h.recipeId, {
          ...h.request,
          observation: { ...h.request.observation, path: `/home-${index}` },
        }),
      ),
    );
    expect(answers.filter((answer) => answer?.status === "unclear")).toHaveLength(1);
    expect(
      answers.filter(
        (answer) => answer?.status === "unavailable" && answer.reason === "judgement-limit",
      ),
    ).toHaveLength(requests - 1);
    expect(h.calls()).toBe(1);
    expect(await h.counted()).toBe(JUDGEMENTS_PER_RECIPE_DAY);
    // A return refused at its count takes no page's row.
    expect(await h.judgements()).toEqual(["unclear"]);
  });
});
