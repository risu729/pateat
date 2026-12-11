import {
  deviceModelRequestHash,
  type CardFormResult,
  type CardFrame,
  type DeviceModelResponse,
  type LoginObservation,
  type ObservedCandidate,
} from "@pateat/contracts";
import { CARD_FORM_JUDGEMENTS_PER_DAY } from "@pateat/generation";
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

let replies: string[] = [];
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
      return Response.json(message(reply));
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
        result: { decision: "card-form", details: [{ candidate: "c1", field: "card-brand" }] },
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

  it("answers a frame's single card input, and a top page whose card inputs are all in frames", async () => {
    const device = await owner();
    // A payment service's frame that holds only the number, as Stripe Elements shows it.
    replies.push(
      JSON.stringify({
        result: { decision: "card-form", details: [{ candidate: "c1", field: "card-number" }] },
      }),
    );
    expect(await judge(device, { document: "frame", observation: page })).toEqual({
      version: 1,
      status: "judged",
      details: [{ candidate: "c1", field: "card-number" }],
    });
    const bare = { ...page, candidates: [] };
    replies.push(
      JSON.stringify({
        result: {
          decision: "card-form",
          details: [],
          frames: [{ frame: "frame:1", role: "payment-provider" }],
        },
      }),
    );
    expect(await judge(device, { document: "top", observation: bare, frames: [frame] })).toEqual({
      version: 1,
      status: "judged",
      details: [],
      frames: [{ frame: "frame:1", role: "payment-provider" }],
    });
    // With neither inputs nor frames there is nothing to judge.
    expect((await post(device, { version: 1, document: "top", observation: bare })).status).toBe(
      400,
    );
    expect(sent).toHaveLength(2);
  });

  it("stops at the owner's daily count of card judgements, counted from the log", async () => {
    const device = await owner();
    const now = Date.now();
    await env.DB.batch(
      Array.from({ length: CARD_FORM_JUDGEMENTS_PER_DAY }, (_entry, index) =>
        env.DB.prepare(
          "INSERT INTO inference_log (id, owner_id, role, provider, model_id, origin, path, request, outcome, cost_micro_usd, created_at) VALUES (?, ?, 'card-form', 'anthropic', 'claude-opus-5-5', ?, '/checkout', '{}', 'ok', 0, ?)",
        ).bind(`card-${device.ownerId}-${index}`, device.ownerId, ORIGIN, now - index),
      ),
    );
    const request = { document: "frame", observation: page };
    expect(await judge(device, request)).toEqual({
      version: 1,
      status: "unavailable",
      reason: "card-form-limit",
    });
    // The same page refused again adds no row (ADR 0012).
    await judge(device, request);
    expect(sent).toEqual([]);
    const unsent = await rows(
      "SELECT outcome, model_id, recipe_id FROM inference_log WHERE owner_id = ? AND model_id IS NULL",
      device.ownerId,
    );
    expect(unsent).toEqual([{ outcome: "card-form-limit", model_id: null, recipe_id: null }]);
    // Rows of other roles and requests answered without a call do not count.
    const other = await owner();
    await env.DB.prepare(
      "INSERT INTO inference_log (id, owner_id, role, provider, model_id, origin, path, request, outcome, cost_micro_usd, created_at) VALUES (?, ?, 'judge', 'anthropic', 'claude-opus-5-5', ?, '/checkout', '{}', 'ok', 0, ?)",
    )
      .bind(`judge-${other.ownerId}`, other.ownerId, ORIGIN, now)
      .run();
    replies.push(judged);
    expect(
      await judge(other, { document: "top", observation: page, frames: [frame] }),
    ).toMatchObject({ status: "judged" });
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
