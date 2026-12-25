import {
  deviceModelRequestHash,
  type CardFormResult,
  type CardFrame,
  type DeviceModelResponse,
  type LoginObservation,
  type ObservedCandidate,
} from "@pateat/contracts";
import { CARD_FORM_JUDGEMENTS_PER_DAY, type UnsentRequest } from "@pateat/generation";
import { cardFormInstructions, cardFormPromptVersion } from "@pateat/inference";
import { env, exports } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeviceToken, hashDeviceToken } from "../src/auth";
import { saveWifCredential } from "../src/claude/credentials";

// ADR 0035 amendment of 2026-12-11: a payment page's card judgement. Synthetic owners,
// devices and pages only; Anthropic's endpoints are answered locally.

const TOKEN_URL = "https://api.anthropic.com/v1/oauth/token";
const MESSAGES_URL = "https://api.anthropic.com/v1/messages";
const ORIGIN = "https://shop.example.test";

/** A queued reply that refuses, so the request asks the role's next model. */
const REFUSAL = { refusal: "cyber" } as const;
let replies: (string | typeof REFUSAL)[] = [];
let sent: { body: unknown }[] = [];
const originalFetch = globalThis.fetch;

beforeAll(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const outbound = new Request(input, init);
    if (outbound.url === TOKEN_URL)
      return Response.json({
        access_token: "synthetic-access-token",
        token_type: "Bearer",
        expires_in: 600,
      });
    if (outbound.url === MESSAGES_URL) {
      sent.push({ body: await outbound.json() });
      const reply = replies.shift();
      if (reply === undefined) throw new Error("No synthetic reply queued");
      return Response.json(
        typeof reply === "string"
          ? message(reply)
          : {
              ...message(""),
              content: [],
              stop_reason: "refusal",
              stop_details: { type: "refusal", category: reply.refusal, explanation: "synthetic" },
            },
      );
    }
    return originalFetch(input, init);
  });
});
afterAll(() => {
  vi.restoreAllMocks();
});
beforeEach(() => {
  replies = [];
  sent = [];
});

const message = (text: string) => ({
  id: "msg_synthetic",
  type: "message",
  role: "assistant",
  model: "claude-opus-5-5",
  content: [{ type: "text", text }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 3_000, output_tokens: 200 },
});

type Device = { ownerId: string; token: string };
async function owner({ claude = true } = {}): Promise<Device> {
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
const post = (device: Device, body: unknown, method = "POST") =>
  exports.default.fetch("https://pateat.invalid/v1/card-forms", {
    method,
    headers: { Authorization: `Bearer ${device.token}`, "Content-Type": "application/json" },
    ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
  });
async function judge(device: Device, body: Record<string, unknown>) {
  const response = await post(device, { version: 1, ...body });
  expect(response.status).toBe(200);
  return (await response.json()) as CardFormResult;
}
const rows = (sql: string, ...values: unknown[]) =>
  env.DB.prepare(sql)
    .bind(...values)
    .all<Record<string, unknown>>()
    .then((result) => result.results);
const utcDay = (at: number) => at - (at % 86_400_000);
/** `count` card judgement requests of the owner's, the first at `at`, each a moment before. */
const counted = (ownerId: string, count: number, at: number) =>
  Array.from({ length: count }, (_entry, index) =>
    env.DB.prepare(
      "INSERT INTO card_form_judgements (id, owner_id, judged_at) VALUES (?, ?, ?)",
    ).bind(crypto.randomUUID(), ownerId, at - index),
  );
/** The owner's counted card judgement requests: of today, and kept at all. */
async function countOf(ownerId: string) {
  const since = utcDay(Date.now());
  const [today] = await rows(
    "SELECT COUNT(*) AS n FROM card_form_judgements WHERE owner_id = ? AND judged_at >= ?",
    ownerId,
    since,
  );
  const [all] = await rows(
    "SELECT COUNT(*) AS n FROM card_form_judgements WHERE owner_id = ?",
    ownerId,
  );
  return { today: today!["n"], all: all!["n"] };
}
const logOf = (ownerId: string) =>
  rows(
    "SELECT role, source, model_id, prompt_version, outcome, recipe_id, branch, layout, base_revision, recipe_page, result FROM inference_log WHERE owner_id = ? ORDER BY created_at",
    ownerId,
  );

const input = (
  id: string,
  role: ObservedCandidate["role"],
  label: string,
  extra: Partial<ObservedCandidate> = {},
): ObservedCandidate => ({
  id,
  role,
  target: { by: "id", value: id },
  label,
  group: "pay",
  ...extra,
});
const page: LoginObservation = {
  version: 1,
  origin: ORIGIN,
  path: "/checkout",
  language: "en",
  title: "Checkout",
  complete: true,
  candidates: [
    input("c1", "tel", "Card number", { maxLength: 19 }),
    input("c2", "text", "Expiry", { maxLength: 5 }),
    input("c3", "password", "Security code"),
    input("c4", "button", "Pay", { target: { by: "text", value: "Pay" } }),
  ],
};
const frame: CardFrame = {
  id: "frame:1",
  origin: "https://js.payments.example",
  title: "Secure card payment input frame",
  box: { x: 40, y: 300, width: 400, height: 60 },
};
const judged = JSON.stringify({
  result: {
    decision: "card-form",
    purpose: "payment",
    details: [
      { candidate: "c1", field: "card-number" },
      { candidate: "c2", field: "card-expiry", format: "mm/yy" },
      { candidate: "c3", field: "card-code" },
    ],
    frames: [{ frame: "frame:1", role: "payment-provider" }],
  },
});

describe("card judgement of a payment page (ADR 0035 amendment of 2026-12-11)", () => {
  it("answers the card inputs and frames, and logs the call for no recipe", async () => {
    const device = await owner();
    replies.push(judged);
    expect(await judge(device, { document: "top", observation: page, frames: [frame] })).toEqual({
      version: 1,
      status: "judged",
      purpose: "payment",
      details: [
        { candidate: "c1", field: "card-number" },
        { candidate: "c2", field: "card-expiry", format: "mm/yy" },
        { candidate: "c3", field: "card-code" },
      ],
      frames: [{ frame: "frame:1", role: "payment-provider" }],
    });
    // The card instructions alone go out, with the page and its frames.
    const body = sent[0]!.body as { system: { text: string }[]; messages: unknown[] };
    expect(body.system.map((part) => part.text)).toEqual([cardFormInstructions]);
    expect(JSON.stringify(body.messages)).toContain('\\"task\\":\\"judge-card-form\\"');
    expect(JSON.stringify(body.messages)).toContain("js.payments.example");
    const [row] = await logOf(device.ownerId);
    expect(row).toMatchObject({
      role: "card-form",
      source: "service",
      model_id: "claude-opus-5-5",
      prompt_version: await cardFormPromptVersion(),
      outcome: "ok",
      recipe_id: null,
      branch: null,
      layout: null,
      base_revision: null,
      recipe_page: null,
    });
    const [request] = await rows(
      "SELECT request FROM inference_log WHERE owner_id = ?",
      device.ownerId,
    );
    expect(JSON.parse(request!["request"] as string)).toEqual({
      instructions: cardFormInstructions,
      document: "top",
      observation: page,
      frames: [frame],
    });
  });

  it("answers an abstention, and a refused answer with the check that refused it", async () => {
    const device = await owner();
    replies.push(JSON.stringify({ result: { decision: "abstain", reason: "no-card-form" } }));
    expect(await judge(device, { document: "frame", observation: page })).toEqual({
      version: 1,
      status: "abstained",
      reason: "no-card-form",
    });
    replies.push(
      JSON.stringify({
        result: {
          decision: "card-form",
          purpose: "verification",
          details: [{ candidate: "c1", field: "card-brand" }],
        },
      }),
    );
    expect(await judge(device, { document: "frame", observation: page })).toEqual({
      version: 1,
      status: "failed",
      error: "invalid-output",
      rejection: { check: "plan", reason: "not-input" },
    });
    expect((await logOf(device.ownerId)).map((row) => row["outcome"])).toEqual([
      "abstained",
      "invalid-output",
    ]);
  });

  it("leaves out an input for a bank account's digits that cannot take them, and logs why", async () => {
    const device = await owner();
    const details = [
      { candidate: "c2", field: "card-expiry", format: "mm/yy" },
      { candidate: "c3", field: "card-code" },
    ];
    // The input takes 19 characters, so it may ask for a whole number.
    const digits = { candidate: "c1", field: "account-last-4" };
    const result = {
      decision: "card-form",
      purpose: "verification",
      details: [...details, digits],
    };
    replies.push(JSON.stringify({ result }));
    expect(await judge(device, { document: "top", observation: page })).toEqual({
      version: 1,
      status: "judged",
      purpose: "verification",
      details,
    });
    const [row] = await logOf(device.ownerId);
    expect(row).toMatchObject({ outcome: "ok" });
    expect(JSON.parse(row!["result"] as string)).toEqual({
      purpose: "verification",
      details,
      accountDropped: "not-input",
    });
  });

  it("answers a frame's single card input, and a top page whose card inputs are all in frames", async () => {
    const device = await owner();
    // A payment service's frame that holds only the number, as Stripe Elements shows it.
    replies.push(
      JSON.stringify({
        result: {
          decision: "card-form",
          purpose: "verification",
          details: [{ candidate: "c1", field: "card-number" }],
        },
      }),
    );
    expect(await judge(device, { document: "frame", observation: page })).toEqual({
      version: 1,
      status: "judged",
      purpose: "verification",
      details: [{ candidate: "c1", field: "card-number" }],
    });
    const bare = { ...page, candidates: [] };
    replies.push(
      JSON.stringify({
        result: {
          decision: "card-form",
          purpose: "payment",
          details: [],
          frames: [{ frame: "frame:1", role: "payment-provider" }],
        },
      }),
    );
    expect(await judge(device, { document: "top", observation: bare, frames: [frame] })).toEqual({
      version: 1,
      status: "judged",
      purpose: "payment",
      details: [],
      frames: [{ frame: "frame:1", role: "payment-provider" }],
    });
    // With neither inputs nor frames there is nothing to judge.
    expect((await post(device, { version: 1, document: "top", observation: bare })).status).toBe(
      400,
    );
    expect(sent).toHaveLength(2);
  });

  it("counts each request once in its UTC day, and stops at the owner's daily count", async () => {
    // 30 seconds past a UTC midnight, so yesterday's requests are a minute old.
    const now = Date.UTC(2026, 11, 11, 0, 0, 30);
    const today = Date.UTC(2026, 11, 11);
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const device = await owner();
      const other = await owner();
      await env.DB.batch([
        // Yesterday's requests, and the other owner's of today, count for nothing.
        ...counted(device.ownerId, CARD_FORM_JUDGEMENTS_PER_DAY, today - 60_000),
        ...counted(other.ownerId, CARD_FORM_JUDGEMENTS_PER_DAY, now),
        // Nor do request log rows, sent or not: the count is of requests. A quarter are
        // unsent, below the day's cap of such rows.
        ...Array.from({ length: CARD_FORM_JUDGEMENTS_PER_DAY }, (_entry, index) =>
          env.DB.prepare(
            "INSERT INTO inference_log (id, owner_id, role, provider, model_id, origin, path, request, outcome, cost_micro_usd, created_at) VALUES (?, ?, 'card-form', ?, ?, ?, '/checkout', '{}', ?, 0, ?)",
          ).bind(
            `card-${device.ownerId}-${index}`,
            device.ownerId,
            index % 4 ? "anthropic" : null,
            index % 4 ? "claude-opus-5-5" : null,
            ORIGIN,
            index % 4 ? "ok" : "busy",
            now - 1 - index,
          ),
        ),
        // One request short of the day's count.
        ...counted(device.ownerId, CARD_FORM_JUDGEMENTS_PER_DAY - 1, now),
      ]);
      const request = { document: "frame", observation: page };
      // A request answered without a call is not counted.
      expect(
        await judge(device, { ...request, observation: { ...page, complete: false } }),
      ).toMatchObject({ status: "failed", error: "incomplete-observation" });
      // The day's last request: its first model refuses and the next answers, two calls
      // and two request log rows, one request counted.
      replies.push(REFUSAL, judged.replace(/,"frames":\[[^\]]*\]/u, ""));
      expect(await judge(device, request)).toMatchObject({ status: "judged" });
      expect(sent).toHaveLength(2);
      const called = await rows(
        "SELECT outcome FROM inference_log WHERE owner_id = ? AND created_at = ? AND model_id IS NOT NULL",
        device.ownerId,
        now,
      );
      expect(called.map((row) => row["outcome"]).toSorted()).toEqual(["ok", "refused"]);
      // Yesterday's went with it.
      expect(await countOf(device.ownerId)).toEqual({
        today: CARD_FORM_JUDGEMENTS_PER_DAY,
        all: CARD_FORM_JUDGEMENTS_PER_DAY,
      });

      expect(await judge(device, request)).toEqual({
        version: 1,
        status: "unavailable",
        reason: "card-form-limit",
      });
      // The same page refused again adds no row (ADR 0012), nor a count.
      await judge(device, request);
      expect(sent).toHaveLength(2);
      expect(
        await rows(
          "SELECT outcome, model_id, recipe_id FROM inference_log WHERE owner_id = ? AND model_id IS NULL AND created_at = ?",
          device.ownerId,
          now,
        ),
      ).toEqual([
        { outcome: "incomplete-observation", model_id: null, recipe_id: null },
        { outcome: "card-form-limit", model_id: null, recipe_id: null },
      ]);
      expect((await countOf(device.ownerId)).today).toBe(CARD_FORM_JUDGEMENTS_PER_DAY);
      // The other owner's day is full too, the first owner's requests counting nothing there.
      expect(await judge(other, request)).toMatchObject({ reason: "card-form-limit" });
    } finally {
      clock.mockRestore();
    }
  });

  it("never refuses for the count a request whose calls a device's own key made", async () => {
    const device = await owner({ claude: false });
    await env.DB.batch(counted(device.ownerId, CARD_FORM_JUDGEMENTS_PER_DAY - 1, Date.now()));
    const request = { document: "frame", observation: page };
    const first = await judge(device, { ...request, deviceModel: { responses: [] } });
    if (first.status !== "model-call") throw new Error(first.status);
    // Another request takes the day's last while the device calls the model.
    await env.DB.batch(counted(device.ownerId, 1, Date.now()));
    const response: DeviceModelResponse = {
      kind: "response",
      request: await deviceModelRequestHash(first.call.body),
      status: 200,
      body: JSON.stringify(message(judged.replace(/,"frames":\[[^\]]*\]/u, ""))),
    };
    expect(
      await judge(device, { ...request, deviceModel: { responses: [response] } }),
    ).toMatchObject({ status: "judged" });
    expect((await countOf(device.ownerId)).today).toBe(CARD_FORM_JUDGEMENTS_PER_DAY + 1);
    // A new request of the device is refused before any call.
    expect(await judge(device, { ...request, deviceModel: { responses: [] } })).toEqual({
      version: 1,
      status: "unavailable",
      reason: "card-form-limit",
    });
  });

  it("hands a paired device's own key the call, and logs it as the device's", async () => {
    const device = await owner({ claude: false });
    const first = await judge(device, {
      document: "frame",
      observation: page,
      deviceModel: { responses: [] },
    });
    if (first.status !== "model-call") throw new Error(first.status);
    expect(sent).toEqual([]);
    const response: DeviceModelResponse = {
      kind: "response",
      request: await deviceModelRequestHash(first.call.body),
      status: 200,
      body: JSON.stringify(message(judged.replace(/,"frames":\[[^\]]*\]/u, ""))),
    };
    expect(
      await judge(device, {
        document: "frame",
        observation: page,
        deviceModel: { responses: [response] },
      }),
    ).toMatchObject({ status: "judged", details: [{ candidate: "c1" }, {}, {}] });
    expect(await logOf(device.ownerId)).toEqual([
      expect.objectContaining({ role: "card-form", source: "device", outcome: "ok" }),
    ]);
  });

  it("names a recipe for every role's call but the card judgement's", () => {
    const logged = (call: UnsentRequest) => call.recipe?.recipeId ?? null;
    const body = {
      promptVersion: "v",
      origin: ORIGIN,
      path: "/checkout",
      request: { instructions: "", observation: page },
    };
    const recipe = { recipeId: "gen-synthetic", branch: "", baseRevision: 0 };
    expect(logged({ ...body, role: "card-form" })).toBeNull();
    expect(logged({ ...body, role: "judge", recipe })).toBe("gen-synthetic");
    // @ts-expect-error A generation or sign-in judge call always names its recipe.
    expect(logged({ ...body, role: "generate" })).toBeNull();
    // @ts-expect-error A card judgement is for no recipe.
    expect(logged({ ...body, role: "card-form", recipe })).toBe("gen-synthetic");
  });

  it("refuses a description that shows a number, lists frames for a frame, or is no POST", async () => {
    const device = await owner();
    const numbered = { ...page, title: "Order 1234" };
    expect(
      (await post(device, { version: 1, document: "top", observation: numbered })).status,
    ).toBe(400);
    expect(
      (await post(device, { version: 1, document: "frame", observation: page, frames: [frame] }))
        .status,
    ).toBe(400);
    expect((await post(device, undefined, "GET")).status).toBe(405);
    expect(sent).toEqual([]);
    expect(await logOf(device.ownerId)).toEqual([]);
  });
});
