import {
  deviceClefCallBody,
  deviceModelCallBody,
  deviceModelRequestHash,
  type DeviceModelResponse,
  type LoginObservation,
  type LogoutGenerationResult,
  type ObservedCandidate,
  type RecipeCompletionResult,
  type RecipeGenerationResult,
  type SemanticSlot,
} from "@pateat/contracts";
import { JUDGEMENTS_PER_RECIPE_DAY } from "@pateat/generation";
import { env, exports } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeviceToken, hashDeviceToken } from "../src/auth";
import { saveWifCredential } from "../src/claude/credentials";
import { CLAUDE_CALL_LIMITS } from "../src/claude/calls";
import { saveModelConfig } from "../src/claude/models";
import { countedJudgements, spendAfterCheck, spendJudgements } from "./judgement-count";

// A paired device that makes the model calls with its own key (ADR 0040). Synthetic owners,
// devices and pages only; any request to Anthropic fails the test, since the service must
// never make a device's calls itself.

const ORIGIN = "https://shop.example.test";

const slots: SemanticSlot[] = [
  { id: "email", kind: "identifier", description: "account email address" },
  { id: "password", kind: "secret", description: "account password" },
];
const element = (id: string, role: ObservedCandidate["role"], label: string) => ({
  id,
  role,
  target: { by: "id" as const, value: id },
  label,
});
const loginPage: LoginObservation = {
  version: 1,
  origin: ORIGIN,
  path: "/login",
  language: "en",
  complete: true,
  candidates: [
    element("email", "email", "Email"),
    element("password", "password", "Password"),
    element("sign-in", "button", "Sign in"),
  ],
};
const plan = JSON.stringify({
  result: {
    decision: "plan",
    pageKind: "sign-in",
    irreversible: "no",
    fields: [
      { slot: "email", candidate: "email" },
      { slot: "password", candidate: "password" },
    ],
    action: { candidate: "sign-in", purpose: "submit" },
  },
});

let outbound = 0;
beforeAll(() => {
  const originalFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (new Request(input, init).url.startsWith("https://api.anthropic.com/")) {
      outbound += 1;
      throw new Error("The service sent a device's model call itself");
    }
    return originalFetch(input, init);
  });
});
afterAll(() => {
  vi.restoreAllMocks();
});
beforeEach(() => {
  outbound = 0;
});

type Device = { ownerId: string; token: string };

async function owner({ claude = false } = {}): Promise<Device> {
  const ownerId = `owner-${crypto.randomUUID()}`;
  const token = createDeviceToken();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO owners (id, created_at) VALUES (?, ?)").bind(ownerId, Date.now()),
    env.DB.prepare("INSERT INTO profiles (owner_id, id, name) VALUES (?, ?, 'Default')").bind(
      ownerId,
      ownerId,
    ),
    env.DB.prepare(
      "INSERT INTO devices (id, owner_id, profile_id, token_hash, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(
      `device-${crypto.randomUUID()}`,
      ownerId,
      ownerId,
      await hashDeviceToken(token),
      Date.now(),
      Date.now(),
    ),
  ]);
  if (claude)
    await saveWifCredential(env.DB, ownerId, {
      federationRuleId: "fdrl_01SyntheticRule",
      organizationId: "00000000-0000-4000-8000-000000000000",
      serviceAccountId: "svac_01SyntheticAccount",
      workspaceId: "wrkspc_01SyntheticWorkspace",
    });
  return { ownerId, token };
}

async function generate(device: Device, responses: DeviceModelResponse[], clef = false) {
  const response = await exports.default.fetch("https://pateat.invalid/v1/recipes/generate", {
    method: "POST",
    headers: { Authorization: `Bearer ${device.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      version: 1,
      observation: loginPage,
      slots,
      signedIn: false,
      deviceModel: { responses, ...(clef ? { clef: true } : {}) },
    }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as RecipeGenerationResult;
}

/** An account switch's signed-in page (ADR 0063), sent with the device's responses so far. */
async function logout(device: Device, responses: DeviceModelResponse[]) {
  const response = await exports.default.fetch("https://pateat.invalid/v1/recipes/logout", {
    method: "POST",
    headers: { Authorization: `Bearer ${device.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      version: 1,
      observation: {
        version: 1,
        origin: ORIGIN,
        path: "/home",
        language: "en",
        complete: true,
        candidates: [
          { id: "c1", role: "link", target: { by: "text", value: "Orders" } },
          { id: "c2", role: "button", target: { by: "text", value: "Sign out" } },
        ],
      } satisfies LoginObservation,
      deviceModel: { responses },
    }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as LogoutGenerationResult;
}

/** The model call a `model-call` answer names, which the test then answers. */
function modelCall(
  answer: RecipeGenerationResult | LogoutGenerationResult | RecipeCompletionResult,
) {
  if (answer.status !== "model-call")
    throw new Error(`Expected a model call, got ${answer.status}`);
  // Every call the routes hand over is one a device sends with its key.
  expect(deviceModelCallBody(answer.call)).toBe(answer.call.body);
  return answer.call;
}

/** Anthropic's answer to `body`: the text, or a refusal. */
async function answered(
  body: string,
  reply: { text: string } | { refusal: string },
): Promise<DeviceModelResponse> {
  const { model } = JSON.parse(body) as { model: string };
  return {
    kind: "response",
    request: await deviceModelRequestHash(body),
    status: 200,
    body: JSON.stringify({
      id: "msg_synthetic",
      type: "message",
      role: "assistant",
      model,
      ...("refusal" in reply
        ? {
            content: [],
            stop_reason: "refusal",
            stop_details: { type: "refusal", category: reply.refusal, explanation: "synthetic" },
          }
        : { content: [{ type: "text", text: reply.text }], stop_reason: "end_turn" }),
      stop_sequence: null,
      usage: { input_tokens: 3_000, output_tokens: 900 },
    }),
  };
}

type Row = Partial<Record<"source" | "model_id" | "outcome", unknown>> & Record<string, unknown>;
const rows = (sql: string, ...values: unknown[]) =>
  env.DB.prepare(sql)
    .bind(...values)
    .all<Row>()
    .then((result) => result.results);
const logOf = (ownerId: string) =>
  rows(
    "SELECT source, model_id, outcome, input_tokens, output_tokens, cost_micro_usd, token_ms, model_ms FROM inference_log WHERE owner_id = ? ORDER BY created_at",
    ownerId,
  );

describe("model calls a paired device makes with its own key (ADR 0040)", () => {
  it("hands the call to the device, then writes the recipe from its response", async () => {
    // No credential on the service: the device's key is all the route needs.
    const device = await owner();
    const call = modelCall(await generate(device, []));
    expect(call.index).toBe(0);
    const sent = JSON.parse(call.body) as { model: string };
    expect(sent.model).toBe("claude-opus-5-5");
    // Only the provider's own headers; no key of the service's is ever handed over.
    expect(Object.keys(call.headers).toSorted()).toEqual(
      expect.arrayContaining(["anthropic-version", "content-type"]),
    );
    expect(call.body).not.toContain("device");
    // Nothing is reserved, charged or logged until the device answers.
    expect(await logOf(device.ownerId)).toEqual([]);
    expect(
      await rows("SELECT * FROM generation_attempts WHERE owner_id = ?", device.ownerId),
    ).toEqual([]);

    const answer = await generate(device, [await answered(call.body, { text: plan })]);
    expect(answer.status).toBe("recipe");
    if (answer.status !== "recipe") return;
    expect(answer.change.recipeId).toMatch(/^gen-/u);
    expect(answer.customSlots).toBeUndefined();

    expect(await logOf(device.ownerId)).toEqual([
      {
        source: "device",
        model_id: "claude-opus-5-5",
        outcome: "ok",
        input_tokens: 3_000,
        output_tokens: 900,
        cost_micro_usd: expect.any(Number),
        token_ms: null,
        model_ms: null,
      },
    ]);
    // The spend stops count the owner's credential only.
    expect(await rows("SELECT * FROM inference_spend WHERE owner_id = ?", device.ownerId)).toEqual(
      [],
    );
    expect(
      await rows("SELECT * FROM generation_attempts WHERE owner_id = ?", device.ownerId),
    ).toHaveLength(1);
    expect(outbound).toBe(0);
  });

  it("hands an account switch's logout call to the device, then stores its click", async () => {
    const device = await owner();
    const call = modelCall(await logout(device, []));
    expect(call.index).toBe(0);
    expect(await logOf(device.ownerId)).toEqual([]);
    const reply = JSON.stringify({
      result: { decision: "logout", control: "c2", purpose: "logout" },
    });
    const answer = await logout(device, [await answered(call.body, { text: reply })]);
    expect(answer.status).toBe("recipe");
    if (answer.status !== "recipe") return;
    expect(answer.change.recipe.logout.targets).toEqual([
      expect.objectContaining({ path: "/home", target: { by: "text", value: "Sign out" } }),
    ]);
    expect((await logOf(device.ownerId)).map((row) => [row.source, row.outcome])).toEqual([
      ["device", "ok"],
    ]);
    expect(await rows("SELECT * FROM inference_spend WHERE owner_id = ?", device.ownerId)).toEqual(
      [],
    );
    expect(outbound).toBe(0);
  });

  it("asks the next model choice after a refusal, as with the owner's credential", async () => {
    const device = await owner();
    const first = modelCall(await generate(device, []));
    const refused = await answered(first.body, { refusal: "cyber" });
    const second = modelCall(await generate(device, [refused]));
    expect(second.index).toBe(1);
    expect((JSON.parse(second.body) as { model: string }).model).toBe("claude-sonnet-5-5");
    const answer = await generate(device, [refused, await answered(second.body, { text: plan })]);
    expect(answer.status).toBe("recipe");
    expect((await logOf(device.ownerId)).map((row) => [row.model_id, row.outcome])).toEqual([
      ["claude-opus-5-5", "refused"],
      ["claude-sonnet-5-5", "ok"],
    ]);
  });

  it("hands over a fast mode call, then the standard one after it is rate limited", async () => {
    const device = await owner();
    const choice = (model: string, speed: "standard" | "fast") => ({
      provider: "anthropic" as const,
      model,
      effort: "low" as const,
      speed,
    });
    await saveModelConfig(env.DB, device.ownerId, {
      generate: [choice("claude-opus-5-5", "fast"), choice("claude-sonnet-5-5", "standard")],
      judge: [choice("claude-opus-5-5", "standard")],
    });
    const fast = modelCall(await generate(device, []));
    expect(JSON.parse(fast.body)).toMatchObject({ model: "claude-opus-5-5", speed: "fast" });
    expect(fast.headers["anthropic-beta"]).toContain("fast-mode");
    const limited: DeviceModelResponse = {
      kind: "response",
      request: await deviceModelRequestHash(fast.body),
      status: 429,
      body: JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "slow" } }),
    };
    const standard = modelCall(await generate(device, [limited]));
    expect(standard.index).toBe(1);
    expect(JSON.parse(standard.body)).toMatchObject({ model: "claude-opus-5-5" });
    expect(JSON.parse(standard.body)).not.toHaveProperty("speed", "fast");
    const answer = await generate(device, [limited, await answered(standard.body, { text: plan })]);
    expect(answer.status).toBe("recipe");
    expect((await logOf(device.ownerId)).map((row) => [row.source, row.outcome])).toEqual([
      ["device", "rate-limited"],
      ["device", "ok"],
    ]);
  });

  it("asks for the call again when the device answered another request body", async () => {
    const device = await owner();
    const call = modelCall(await generate(device, []));
    const stale = await answered(`${call.body} `, { text: plan });
    const again = modelCall(await generate(device, [stale]));
    expect(again).toEqual(call);
    expect(await logOf(device.ownerId)).toEqual([]);
  });

  it("has the device make a call its time limit ended once more, then logs both", async () => {
    const device = await owner();
    const call = modelCall(await generate(device, []));
    const timeout = {
      kind: "timeout" as const,
      request: await deviceModelRequestHash(call.body),
    };
    const again = modelCall(await generate(device, [timeout]));
    expect(again).toMatchObject({ index: 1, body: call.body });
    expect(await logOf(device.ownerId)).toEqual([]);
    expect(await generate(device, [timeout, timeout])).toEqual({
      version: 1,
      status: "failed",
      error: "timeout",
    });
    expect((await logOf(device.ownerId)).map((row) => [row.source, row.outcome])).toEqual([
      ["device", "timeout"],
      ["device", "timeout"],
    ]);
  });

  it("is not stopped by the owner's spend stop, which counts the service's calls", async () => {
    const device = await owner({ claude: true });
    const today = new Date().toISOString().slice(0, 10);
    await env.DB.prepare(
      "INSERT INTO inference_spend (owner_id, period, calls, cost_micro_usd) VALUES (?, ?, 1, ?)",
    )
      .bind(device.ownerId, today, CLAUDE_CALL_LIMITS.dailyMicroUsd)
      .run();
    expect((await generate(device, [])).status).toBe("model-call");
    expect(outbound).toBe(0);
  });

  it("refuses more responses than a request makes calls", async () => {
    const device = await owner();
    const call = modelCall(await generate(device, []));
    const response = await answered(call.body, { text: plan });
    const sent = await exports.default.fetch("https://pateat.invalid/v1/recipes/generate", {
      method: "POST",
      headers: { Authorization: `Bearer ${device.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        version: 1,
        observation: loginPage,
        slots,
        signedIn: false,
        deviceModel: { responses: Array.from({ length: 9 }, () => response) },
      }),
    });
    expect(sent.status).toBe(400);
  });
});

/** Clef's answers for `loginPage` by Clef-safe question ID; unlisted choices answer none. */
const truth: Record<string, string> = {
  "el.email": "s:email",
  "el.password": "s:password",
  "slot.email": "c:email",
  "slot.password": "c:password",
  action: "c:sign-in",
};
/** Workers AI's answer to the Clef call `body`, with `confidence` on each right choice. */
async function clefAnswered(body: string, confidence: number): Promise<DeviceModelResponse> {
  const { questions } = JSON.parse(body) as {
    questions: Record<string, { criteria?: Record<string, unknown> }>;
  };
  const answers: Record<string, unknown> = {};
  for (const [id, question] of Object.entries(questions)) {
    if (question.criteria === undefined) {
      answers[id] = { type: "noul", noul: id === "signin" ? 0.95 : 0.05 };
      continue;
    }
    const options = Object.keys(question.criteria);
    const choice = truth[id] ?? "none";
    const rest = Math.round(((1 - confidence) / (options.length - 1)) * 10_000) / 10_000;
    answers[id] = {
      type: "choice",
      choice,
      probabilities: Object.fromEntries(
        options.map((option) => [option, option === choice ? confidence : rest]),
      ),
    };
  }
  return {
    kind: "response",
    request: await deviceModelRequestHash(body),
    status: 200,
    body: JSON.stringify({
      success: true,
      result: { model: "clef", answers, usage: { input_tokens: 1_000, output_tokens: 0 } },
    }),
  };
}

/** A Clef call the routes hand over, which the device sends with its Cloudflare token. */
function clefCall(answer: RecipeGenerationResult) {
  if (answer.status !== "model-call")
    throw new Error(`Expected a model call, got ${answer.status}`);
  expect(answer.call.provider).toBe("cloudflare");
  expect(deviceClefCallBody(answer.call)).toBe(answer.call.body);
  expect(deviceModelCallBody(answer.call)).toBeUndefined();
  return answer.call;
}

describe("Clef calls a paired device makes with its Cloudflare token (ADR 0083)", () => {
  it("hands Clef's two calls to the device and stores Clef's answer without Claude", async () => {
    const device = await owner();
    const first = clefCall(await generate(device, [], true));
    expect(first.index).toBe(0);
    const responses = [await clefAnswered(first.body, 0.9)];
    const second = clefCall(await generate(device, responses, true));
    expect(second.index).toBe(1);
    expect(second.body).not.toBe(first.body);
    // Nothing is reserved or logged until the device has made every call.
    expect(await logOf(device.ownerId)).toEqual([]);
    responses.push(await clefAnswered(second.body, 0.9));
    expect((await generate(device, responses, true)).status).toBe("recipe");
    expect(await logOf(device.ownerId)).toEqual([
      {
        source: "device",
        model_id: "clef",
        outcome: "ok",
        input_tokens: 2_000,
        output_tokens: 0,
        cost_micro_usd: 480,
        token_ms: 0,
        model_ms: null,
      },
    ]);
    // The device's token pays; the spend stops count the owner's own calls.
    expect(await rows("SELECT * FROM inference_spend WHERE owner_id = ?", device.ownerId)).toEqual(
      [],
    );
    expect(
      await rows("SELECT * FROM generation_attempts WHERE owner_id = ?", device.ownerId),
    ).toHaveLength(1);
    expect(outbound).toBe(0);
  });

  it("hands Claude's call over after Clef's when Clef abstains, and logs each once", async () => {
    const device = await owner();
    const responses: DeviceModelResponse[] = [];
    for (const index of [0, 1]) {
      // oxlint-disable-next-line no-await-in-loop -- each call follows the answer before
      const call = clefCall(await generate(device, responses, true));
      expect(call.index).toBe(index);
      // oxlint-disable-next-line no-await-in-loop
      responses.push(await clefAnswered(call.body, 0.6));
    }
    const claude = modelCall(await generate(device, responses, true));
    expect(claude.index).toBe(2);
    expect(claude.provider).toBeUndefined();
    responses.push(await answered(claude.body, { text: plan }));
    expect((await generate(device, responses, true)).status).toBe("recipe");
    const logged = await logOf(device.ownerId);
    expect(logged.map((row) => [row.source, row.model_id, row.outcome])).toEqual([
      ["device", "clef", "abstained"],
      ["device", "claude-opus-5-5", "ok"],
    ]);
    expect(
      await rows("SELECT * FROM generation_attempts WHERE owner_id = ?", device.ownerId),
    ).toHaveLength(1);
    expect(outbound).toBe(0);
  });

  it("hands Claude's call first to a device without a Cloudflare token", async () => {
    const device = await owner();
    const call = modelCall(await generate(device, []));
    expect(call.index).toBe(0);
    expect(call.provider).toBeUndefined();
  });
});

describe("the recipe's judge requests of a day, made with the device's key (ADR 0027)", () => {
  const LIMIT = JUDGEMENTS_PER_RECIPE_DAY;
  const limited = { version: 1, status: "unavailable", reason: "judgement-limit" };
  const verdict = (decision: string) => ({ text: JSON.stringify({ result: { decision } }) });
  const homePage: LoginObservation = {
    ...loginPage,
    path: "/home",
    candidates: [element("later", "button", "Remind me later")],
  };
  /** A device with a recipe its key made, and one request to judge a page of its login. */
  async function judged() {
    const device = await owner();
    const call = modelCall(await generate(device, []));
    const answer = await generate(device, [await answered(call.body, { text: plan })]);
    if (answer.status !== "recipe" || !("layouts" in answer.change.recipe))
      throw new Error("Expected a login recipe");
    const { recipeId, recipe } = answer.change;
    const branch = recipe.layouts![0]!.key;
    const judge = async (responses: DeviceModelResponse[], extra: Record<string, unknown> = {}) => {
      const response = await exports.default.fetch(
        `https://pateat.invalid/v1/recipes/${recipeId}/completion`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${device.token}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            version: 1,
            slots: [],
            revision: 1,
            route: "password",
            branch,
            observation: homePage,
            deviceModel: { responses },
            ...extra,
          }),
        },
      );
      expect(response.status).toBe(200);
      return (await response.json()) as RecipeCompletionResult;
    };
    return {
      device,
      recipeId,
      judge,
      spend: (count: number) => spendJudgements(device.ownerId, recipeId, count),
      counted: () => countedJudgements(device.ownerId, recipeId),
    };
  }

  it.each([
    ["a page", {}],
    ["a page judged afresh", { rejudge: true }],
  ])(
    "counts %s once, before its first call, and answers its later passes though the day filled",
    async (_label, extra) => {
      const { judge, spend, counted } = await judged();
      const first = modelCall(await judge([], extra));
      expect(first.index).toBe(0);
      expect(await counted()).toBe(1);
      // Other requests of the recipe take the rest of the day meanwhile.
      await spend(LIMIT - 1);
      const refused = await answered(first.body, { refusal: "cyber" });
      const second = modelCall(await judge([refused], extra));
      expect(second.index).toBe(1);
      const responses = [refused, await answered(second.body, verdict("optional"))];
      expect(await judge(responses, extra)).toEqual({ version: 1, status: "optional" });
      // The same responses sent again, as after a lost answer, cost and count nothing more.
      expect(await judge(responses, extra)).toEqual({ version: 1, status: "optional" });
      expect(await counted()).toBe(LIMIT);
      expect(await judge([], extra)).toEqual(limited);
      expect(await counted()).toBe(LIMIT);
      expect(outbound).toBe(0);
    },
  );

  it("hands out no call once the day is full, and one of the day's last to requests at once", async () => {
    const { device, judge, spend, counted } = await judged();
    await spend(LIMIT - 1);
    const answers = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        judge([], { observation: { ...homePage, path: `/home-${index}` } }),
      ),
    );
    expect(answers.filter(({ status }) => status === "model-call")).toHaveLength(1);
    expect(answers.filter(({ status }) => status !== "model-call")).toEqual([
      limited,
      limited,
      limited,
    ]);
    expect(await judge([])).toEqual(limited);
    expect(await counted()).toBe(LIMIT);
    // No page is held by a request whose call the device did not make.
    expect(await rows("SELECT * FROM page_judgements WHERE owner_id = ?", device.ownerId)).toEqual(
      [],
    );
  });

  it("counts nothing for a page answered from its kept row", async () => {
    const { judge, counted } = await judged();
    const call = modelCall(await judge([]));
    const responses = [await answered(call.body, verdict("rejected"))];
    expect(await judge(responses)).toEqual({ version: 1, status: "rejected" });
    const kept = { version: 1, status: "unavailable", reason: "judged-rejected" };
    expect(await judge([])).toEqual(kept);
    expect(await judge(responses)).toEqual(kept);
    expect(await counted()).toBe(1);
  });

  it("answers a page to judge afresh from its kept row when the day fills after the gate", async () => {
    const { device, recipeId, judge, counted } = await judged();
    const call = modelCall(await judge([]));
    const responses = [await answered(call.body, verdict("challenge"))];
    expect(await judge(responses)).toEqual({ version: 1, status: "challenge" });
    // The first check decides that the page is judged afresh, the second is the gate's.
    const spy = spendAfterCheck(device.ownerId, recipeId, 2);
    try {
      expect(await judge([], { rejudge: true })).toEqual({
        version: 1,
        status: "unavailable",
        reason: "judged-challenge",
      });
    } finally {
      spy.mockRestore();
    }
    expect(await counted()).toBe(LIMIT);
  });

  it("counts nothing for a page too large to hand out", async () => {
    const { judge, counted } = await judged();
    const wide = "\u3042".repeat(120);
    const observation: LoginObservation = {
      ...homePage,
      candidates: Array.from({ length: 48 }, (_, index) => ({
        id: `${"b".repeat(60)}${String(index).padStart(4, "0")}`,
        role: "button" as const,
        target: { by: "text" as const, value: `${"\u3044".repeat(116)}${index}` },
        label: wide,
        placeholder: wide,
        group: "g".repeat(64),
      })),
      title: wide,
      headings: Array.from({ length: 8 }, () => wide),
    };
    expect(await judge([], { observation })).toEqual({
      version: 1,
      status: "failed",
      error: "input-too-large",
    });
    expect(await counted()).toBe(0);
  });
});
