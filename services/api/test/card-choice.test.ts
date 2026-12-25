import {
  deviceModelRequestHash,
  type CardChoiceResult,
  type DeviceModelResponse,
} from "@pateat/contracts";
import { CARD_FORM_JUDGEMENTS_PER_DAY } from "@pateat/generation";
import { cardChoiceInstructions, cardChoicePromptVersion } from "@pateat/inference";
import { env, exports } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeviceToken, hashDeviceToken } from "../src/auth";
import { saveWifCredential } from "../src/claude/credentials";

// ADR 0035, second card amendment of 2026-12-25: a card chosen by its item's name.
// Synthetic owners, devices and names only; Anthropic's endpoints are answered locally.

const TOKEN_URL = "https://api.anthropic.com/v1/oauth/token";
const MESSAGES_URL = "https://api.anthropic.com/v1/messages";
const ORIGIN = "https://card.example.test";
let replies: string[] = [];
let sent: { system: { text: string }[]; messages: unknown[] }[] = [];
const originalFetch = globalThis.fetch;

const message = (text: string) => ({
  id: "msg_synthetic",
  type: "message",
  role: "assistant",
  model: "claude-opus-5-5",
  content: [{ type: "text", text }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 900, output_tokens: 40 },
});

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
      sent.push(await outbound.json());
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

type Device = { ownerId: string; token: string };
async function owner({ claude = true } = {}): Promise<Device> {
  const ownerId = `owner-${crypto.randomUUID()}`;
  const token = createDeviceToken();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO owners (id, created_at) VALUES (?, ?)").bind(ownerId, now),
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
      now,
      now,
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
const request = {
  version: 1,
  origin: ORIGIN,
  login: "Example Bank WEB",
  cards: [
    { id: "c1", name: "Example Gold" },
    { id: "c2", name: "Other Visa [number]" },
  ],
};
const post = (device: Device, body: unknown, method = "POST") =>
  exports.default.fetch("https://pateat.invalid/v1/card-choices", {
    method,
    headers: { Authorization: `Bearer ${device.token}`, "Content-Type": "application/json" },
    ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
  });
async function choose(device: Device, overrides: Record<string, unknown> = {}) {
  const response = await post(device, { ...request, ...overrides });
  expect(response.status).toBe(200);
  return (await response.json()) as CardChoiceResult;
}
const rows = (sql: string, ...values: unknown[]) =>
  env.DB.prepare(sql)
    .bind(...values)
    .all<Record<string, unknown>>()
    .then((result) => result.results);
const logOf = (ownerId: string) =>
  rows(
    "SELECT role, source, prompt_version, origin, path, outcome, recipe_id, request, result FROM inference_log WHERE owner_id = ? ORDER BY created_at",
    ownerId,
  );
const answer = (result: unknown) => JSON.stringify({ result });
const chosen = answer({ decision: "choose", card: "c1" });
/** `count` card judgement requests of the owner's, counted now. */
const counted = (ownerId: string, count: number) =>
  env.DB.batch(
    Array.from({ length: count }, () =>
      env.DB.prepare(
        "INSERT INTO card_form_judgements (id, owner_id, judged_at) VALUES (?, ?, ?)",
      ).bind(crypto.randomUUID(), ownerId, Date.now()),
    ),
  );
const countOf = async (ownerId: string) =>
  (await rows("SELECT COUNT(*) AS n FROM card_form_judgements WHERE owner_id = ?", ownerId))[0]![
    "n"
  ];

describe("card choice (ADR 0035, second card amendment of 2026-12-25)", () => {
  it("answers the card's ID, and logs the host and the names it sent", async () => {
    const device = await owner();
    replies.push(chosen);
    expect(await choose(device)).toEqual({ version: 1, status: "chosen", card: "c1" });
    expect(sent[0]!.system.map((part) => part.text)).toEqual([cardChoiceInstructions]);
    expect(JSON.stringify(sent[0]!.messages)).toContain('\\"task\\":\\"choose-card\\"');
    const [row, ...others] = await logOf(device.ownerId);
    expect(others).toEqual([]);
    expect(row).toMatchObject({
      role: "card-choice",
      source: "service",
      prompt_version: await cardChoicePromptVersion(),
      origin: ORIGIN,
      path: "/",
      outcome: "ok",
      recipe_id: null,
    });
    expect(JSON.parse(row!["request"] as string)).toEqual({
      instructions: cardChoiceInstructions,
      observation: {
        host: "card.example.test",
        login: request.login,
        cards: request.cards,
      },
    });
    // It is one of the owner's card judgements of the day.
    expect(await countOf(device.ownerId)).toBe(1);
  });

  it.each(["ambiguous", "no-match", "unsafe-instructions"])(
    "answers the abstention %s",
    async (reason) => {
      const device = await owner();
      replies.push(answer({ decision: "abstain", reason }));
      expect(await choose(device)).toEqual({ version: 1, status: "abstained", reason });
      expect(await logOf(device.ownerId)).toMatchObject([{ outcome: "abstained" }]);
    },
  );

  it("refuses a card the request did not name", async () => {
    const device = await owner();
    replies.push(answer({ decision: "choose", card: "c9" }));
    expect(await choose(device)).toEqual({
      version: 1,
      status: "failed",
      error: "invalid-output",
      rejection: { check: "plan", reason: "unknown-card" },
    });
  });

  it("stops at the day's count of card judgements, which both share", async () => {
    const device = await owner();
    await counted(device.ownerId, CARD_FORM_JUDGEMENTS_PER_DAY);
    expect(await choose(device)).toEqual({
      version: 1,
      status: "unavailable",
      reason: "card-form-limit",
    });
    expect(sent).toEqual([]);
    expect(await logOf(device.ownerId)).toMatchObject([
      { role: "card-choice", outcome: "card-form-limit" },
    ]);
  });

  it("asks about the most cards with the longest names", async () => {
    const device = await owner();
    replies.push(chosen);
    const cards = Array.from({ length: 100 }, (_card, at) => ({
      id: `c${at + 1}`,
      name: "\u{1F4B3}".repeat(128),
    }));
    expect(await choose(device, { cards })).toMatchObject({ status: "chosen" });
    expect(await logOf(device.ownerId)).toHaveLength(1);
  });

  it("hands a paired device's own key the call, and logs it as the device's", async () => {
    const device = await owner({ claude: false });
    const first = await choose(device, { deviceModel: { responses: [] } });
    if (first.status !== "model-call") throw new Error(first.status);
    expect(sent).toEqual([]);
    const response: DeviceModelResponse = {
      kind: "response",
      request: await deviceModelRequestHash(first.call.body),
      status: 200,
      body: JSON.stringify(message(chosen)),
    };
    expect(await choose(device, { deviceModel: { responses: [response] } })).toEqual({
      version: 1,
      status: "chosen",
      card: "c1",
    });
    expect(await logOf(device.ownerId)).toMatchObject([
      { role: "card-choice", source: "device", outcome: "ok" },
    ]);
  });

  it("refuses a name that shows a number, anything of the page, or no POST", async () => {
    const device = await owner();
    for (const body of [
      { ...request, login: "Bank 1234" },
      { ...request, title: "Check your card" },
      { ...request, cards: [{ id: "c1", name: "me@example.test" }] },
    ])
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      expect((await post(device, body)).status).toBe(400);
    expect((await post(device, undefined, "GET")).status).toBe(405);
    expect((await post({ ...device, token: "none" }, request)).status).toBe(401);
    expect(sent).toEqual([]);
    expect(await logOf(device.ownerId)).toEqual([]);
  });
});
