import { env, exports } from "cloudflare:workers";
import { codeSourceDecisionPromptVersion, codeSourcePromptVersion } from "@pateat/inference";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { saveWifCredential } from "../src/claude/credentials";
import { maskSource } from "../src/code-waits/mask";
import { openValue } from "../src/code-waits/seal";
import { fumiReceipt, takeFumiOffer } from "../src/fumi/entrypoint";
import { fumiManifest } from "../src/fumi/manifest";
import { codeWaitsOf } from "../src/routes/code-waits";
import { api, enrollOwner, type Device } from "./sync/harness";

// fumi's owner offers to `FumiOffer` (ADR 0092 delivery 5), built here as fumi's protocol
// describes them: synthetic mail and SMS of example domains and 0000 numbers only. The
// Workers AI binding, Anthropic's token endpoint and the Messages API are answered
// locally, and no request leaves the test.

const TOKEN_URL = "https://api.anthropic.com/v1/oauth/token";
const MESSAGES_URL = "https://api.anthropic.com/v1/messages";
const hex = (character: string) => character.repeat(64);

/** fumi's canonical JSON, written here apart from the service's to check it. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)]),
    );
  return value;
}
async function sha256(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(digest).toHex();
}

type Input = {
  channel: "mail" | "sms";
  from: string;
  to: string;
  subject: string;
  text: string;
  authenticatedDomain: string | null;
  signIn: {
    codes: { value: string; display: string }[];
    links: { url: string; host: string }[];
  };
};

/** A fumi owner request with its hash and an attempt that expires in five seconds. */
async function request(
  input: Partial<Input> = {},
  extra: { receivedAt?: string | null; expiresAt?: number; operationId?: string } = {},
) {
  const hashed = {
    schemaVersion: 1,
    kind: "owner",
    operationId: extra.operationId ?? (await sha256(crypto.randomUUID())),
    source: {
      eventId: await sha256(crypto.randomUUID()),
      rawSha256: hex("c"),
      receivedAt:
        extra.receivedAt === undefined
          ? new Date(Date.now() + 1000).toISOString()
          : extra.receivedAt,
    },
    pluginId: "pateat",
    manifestVersion: "1",
    manifestSha256: hex("d"),
    input: {
      channel: "mail",
      from: "Luma <no-reply@luma.com>",
      to: "person@example.com",
      subject: "Your Luma sign-in code",
      text: "Your sign-in code is 482913.",
      authenticatedDomain: "luma.com",
      signIn: { codes: [{ value: "482913", display: "482913" }], links: [] },
      ...input,
    },
  };
  return {
    ...hashed,
    requestSha256: await sha256(JSON.stringify(canonical(hashed))),
    attempt: { generation: 1, expiresAt: extra.expiresAt ?? Date.now() + 5000 },
  };
}

const sms = (text: string, input: Partial<Input> = {}) =>
  request({
    channel: "sms",
    from: "+810000000000",
    to: "+810000000001",
    subject: "",
    text,
    authenticatedDomain: null,
    ...input,
  });

type Body = Awaited<ReturnType<typeof request>>;

/** `changed` with its `requestSha256` made again over its own body, as fumi would. */
async function rehash(changed: Record<string, unknown>) {
  const { requestSha256: _hash, attempt, ...hashed } = changed;
  return { ...hashed, attempt, requestSha256: await sha256(JSON.stringify(canonical(hashed))) };
}

const offer = (body: unknown) =>
  (exports as unknown as { FumiOffer: { offer(body: unknown): Promise<unknown> } }).FumiOffer.offer(
    body,
  );
const receipt = (body: unknown) =>
  (
    exports as unknown as { FumiOffer: { receipt(body: unknown): Promise<unknown> } }
  ).FumiOffer.receipt(body);
/** fumi's status request for an offer. */
const statusOf = (body: { operationId: string; requestSha256: string }) => ({
  schemaVersion: 1,
  operationId: body.operationId,
  requestSha256: body.requestSha256,
});
const result = (body: { operationId: string; requestSha256: string }, value: string) => ({
  schemaVersion: 1,
  operationId: body.operationId,
  requestSha256: body.requestSha256,
  result: value,
});

async function waitKey() {
  return (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
}

type WaitInput = {
  site?: string;
  title?: string;
  channel?: "email" | "sms" | "any";
  kind?: "code" | "link";
  codeLength?: number;
  senders?: unknown;
};
async function register(device: Device, input: WaitInput = {}) {
  const key = await waitKey();
  const response = await api(device, "/v1/code-waits", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      site: input.site ?? "luma.com",
      title: input.title ?? "Luma - Sign in",
      channel: input.channel ?? "any",
      kind: input.kind ?? "code",
      ...(input.codeLength === undefined ? {} : { codeLength: input.codeLength }),
      ...(input.senders === undefined ? {} : { senders: input.senders }),
      publicKey: await crypto.subtle.exportKey("jwk", key.publicKey),
    }),
  });
  expect(response.status).toBe(201);
  const { id } = await response.json<{ id: string }>();
  return { id, privateKey: key.privateKey };
}

const peek = (device: Device, id: string) =>
  codeWaitsOf(exports.CodeWaits, device.ownerId).hold(device.deviceId, id, 0);
async function opened(device: Device, wait: { id: string; privateKey: CryptoKey }) {
  const status = await peek(device, wait.id);
  if (status?.status !== "ready") return status?.status;
  return openValue(wait.privateKey, wait.id, status.value);
}

// The models, answered locally.
type Run = { model: string; input: { state: unknown; questions: Record<string, unknown> } };
let runs: Run[] = [];
/** Clef's yes probability, or what its binding does instead. */
let clef: number | "fail" | (() => Promise<unknown>) = 0.95;
let claude = "yes";
/** The keywords Claude names the site by with its answer, if any. */
let claudeKeywords: string[] | undefined;
let messages: string[] = [];
const ai = {
  run: async (model: string, input: unknown) => {
    runs.push({ model, input: input as Run["input"] });
    if (typeof clef === "function") return clef();
    if (clef === "fail") throw new Error("synthetic Workers AI failure");
    return {
      model: "clef",
      answers: { source: { type: "noul", noul: clef } },
      usage: { input_tokens: 400, output_tokens: 0 },
    };
  },
};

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
      const body = await outbound.text();
      messages.push(body);
      return Response.json({
        id: "msg_synthetic",
        type: "message",
        role: "assistant",
        model: (JSON.parse(body) as { model: string }).model,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              answer: claude,
              ...(claudeKeywords ? { keywords: claudeKeywords } : {}),
            }),
          },
        ],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 500, output_tokens: 10 },
      });
    }
    return originalFetch(input, init);
  });
});
afterAll(() => {
  vi.restoreAllMocks();
});

const bindings = env as unknown as { AI?: unknown; FUMI_OWNER_ID?: string };
const absentOwner = bindings.FUMI_OWNER_ID ?? "";
beforeEach(() => {
  runs = [];
  messages = [];
  clef = 0.95;
  claude = "yes";
  claudeKeywords = undefined;
  bindings.AI = ai;
});
afterEach(() => {
  delete bindings.AI;
  bindings.FUMI_OWNER_ID = absentOwner;
});

/** An owner who set up Claude, whose waits fumi's offers go to. */
async function fumiOwner() {
  const device = await enrollOwner();
  await saveWifCredential(env.DB, device.ownerId, {
    federationRuleId: "fdrl_01SyntheticRule",
    organizationId: "00000000-0000-4000-8000-000000000000",
    serviceAccountId: "svac_01SyntheticAccount",
    workspaceId: "wrkspc_01SyntheticWorkspace",
  });
  bindings.FUMI_OWNER_ID = device.ownerId;
  return device;
}

const logRows = (ownerId: string) =>
  env.DB.prepare(
    `SELECT role, provider, prompt_version, origin, request, result, answer, outcome
      FROM inference_log WHERE owner_id = ? ORDER BY created_at, provider DESC`,
  )
    .bind(ownerId)
    .all<Record<string, unknown>>()
    .then(({ results }) => results);

describe("FumiOffer: fumi's requests", () => {
  it("gives fumi's mail to the wait, with its To header and domain", async () => {
    const device = await fumiOwner();
    const wait = await register(device, { codeLength: 6 });
    const body = await request({
      signIn: { codes: [{ value: "482913", display: "482 913" }], links: [] },
    });
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toEqual({
      kind: "code",
      value: "482913",
      recipient: "person@example.com",
      sender: "luma.com",
      channel: "email",
      via: "site",
    });
    expect(runs).toEqual([]);
    expect(await receipt(statusOf(body))).toMatchObject({ result: "handled" });
  });

  it("gives fumi's SMS to the wait, with its line and the phone's sender", async () => {
    const device = await fumiOwner();
    const wait = await register(device);
    const body = await sms("Your code is 482913.\n\n@luma.com #482913");
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toEqual({
      kind: "code",
      value: "482913",
      recipient: "+810000000001",
      sender: "+810000000000",
      channel: "sms",
      via: "site",
    });
  });

  it("gives a link wait the sign-in link of the site's mail", async () => {
    const device = await fumiOwner();
    const wait = await register(device, { kind: "link" });
    const url = "https://luma.com/magic/abcdefghijklmnop1234";
    const body = await request({
      signIn: { codes: [], links: [{ url, host: "luma.com" }] },
    });
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({ kind: "link", url });
  });

  // Owner, 2026-12-11 10:50 UTC: codes with letters are typed too.
  it.each([
    ["VXN4Y67L", "VXN4Y67L"],
    ["ABC-D1E", "ABCD1E"],
  ])("gives the code %s of letters and digits, typed as %s", async (written, typed) => {
    const device = await fumiOwner();
    const wait = await register(device, { codeLength: typed.length });
    const body = await request({
      signIn: { codes: [{ value: written, display: written }], links: [] },
    });
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({ kind: "code", value: typed, via: "site" });
  });

  it.each(["ABCDE123456", "AB1", "12345é"])(
    "drops %s, a code that is not 4 to 10 letters and digits",
    async (value) => {
      const device = await fumiOwner();
      const wait = await register(device);
      const body = await request({ signIn: { codes: [{ value, display: value }], links: [] } });
      expect(await offer(body)).toEqual(result(body, "not_applicable"));
      expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    },
  );

  it("rejects a request whose body does not hash to its requestSha256", async () => {
    const device = await fumiOwner();
    const wait = await register(device);
    const body = await request();
    const changed = { ...body, input: { ...body.input, text: "Your sign-in code is 999999." } };
    expect(await offer(changed)).toEqual(result(body, "rejected"));
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_found" });
  });

  it.each<[string, (body: Body) => Record<string, unknown>]>([
    [
      "an input field fumi did not grant",
      (body) => ({ ...body, input: { ...body.input, hasAttachments: false } }),
    ],
    ["no text", (body) => ({ ...body, input: { ...body.input, text: undefined } })],
    ["a notification request", (body) => ({ ...body, kind: "notification" })],
    ["another plugin", (body) => ({ ...body, pluginId: "kogane" })],
    ["an operation ID that is no SHA-256", (body) => ({ ...body, operationId: "op-1" })],
    ["no attempt", (body) => ({ ...body, attempt: undefined })],
    [
      "a link that is not https",
      (body) => ({
        ...body,
        input: {
          ...body.input,
          signIn: {
            codes: [],
            links: [{ url: "http://luma.com/magic/abcdefghijklmnop12", host: "luma.com" }],
          },
        },
      }),
    ],
  ])("rejects a request with %s", async (_, change) => {
    await fumiOwner();
    const body = await request();
    const changed = change(body);
    // The hash covers the change, so only the shape refuses it.
    expect(await offer(await rehash(changed))).toMatchObject({ result: "rejected" });
  });

  type Change = (input: Record<string, unknown>) => void;
  const withoutSignIn = (key: string) => (input: Record<string, unknown>) =>
    delete (input["signIn"] as Record<string, unknown>)[key];
  it.each<[string, "mail" | "sms", Change, WaitInput, string]>([
    [
      "an SMS without authenticatedDomain",
      "sms",
      (input) => delete input["authenticatedDomain"],
      {},
      "handled",
    ],
    [
      "mail without authenticatedDomain, as mail that passed no check",
      "mail",
      (input) => delete input["authenticatedDomain"],
      {},
      "not_applicable",
    ],
    ["signIn without links", "mail", withoutSignIn("links"), {}, "handled"],
    [
      "signIn without codes, for a link wait",
      "mail",
      withoutSignIn("codes"),
      { kind: "link" },
      "handled",
    ],
    [
      "an empty signIn",
      "mail",
      (input) => {
        input["signIn"] = {};
      },
      {},
      "not_applicable",
    ],
  ])("takes %s", async (_, channel, change, waitInput, expected) => {
    const device = await fumiOwner();
    await register(device, waitInput);
    const url = "https://luma.com/magic/abcdefghijklmnop1234";
    const body =
      channel === "sms"
        ? await sms("Your code is 482913.\n\n@luma.com #482913")
        : await request({
            signIn: {
              codes: [{ value: "482913", display: "482913" }],
              links: [{ url, host: "luma.com" }],
            },
          });
    const changed = structuredClone(body) as unknown as { input: Record<string, unknown> };
    change(changed.input);
    expect(await offer(await rehash(changed))).toMatchObject({ result: expected });
    expect(runs).toEqual([]);
  });

  it("rejects a null signIn list and a missing subject", async () => {
    await fumiOwner();
    const body = await request();
    const nullLinks = structuredClone(body) as unknown as { input: Record<string, unknown> };
    nullLinks.input["signIn"] = { codes: body.input.signIn.codes, links: null };
    expect(await offer(await rehash(nullLinks))).toMatchObject({ result: "rejected" });
    const noSubject = structuredClone(body) as unknown as { input: Record<string, unknown> };
    delete noSubject.input["subject"];
    expect(await offer(await rehash(noSubject))).toMatchObject({ result: "rejected" });
  });

  it.each([
    ["unset", ""],
    ["naming no owner", "fumi-test-owner-absent"],
  ])("answers not_applicable and keeps nothing while FUMI_OWNER_ID is %s", async (_, ownerId) => {
    const device = await enrollOwner();
    const wait = await register(device);
    bindings.FUMI_OWNER_ID = ownerId;
    const body = await request();
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_found" });
    bindings.FUMI_OWNER_ID = device.ownerId;
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_found" });
  });

  it("answers receipts and repeated offers from the object's store", async () => {
    const device = await fumiOwner();
    await register(device);
    const body = await request();
    const status = statusOf(body);
    expect(await receipt(status)).toEqual(result(body, "not_found"));
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await receipt(status)).toEqual(result(body, "handled"));
    expect(await receipt({ ...status, requestSha256: hex("e") })).toMatchObject({
      result: "not_found",
    });
    expect(await receipt({ ...status, extra: true })).toMatchObject({ result: "rejected" });
    // The same operation with another body is refused, as fumi's protocol asks.
    const other = await request(
      { text: "Your sign-in code is 111111." },
      { operationId: body.operationId },
    );
    expect(await offer(other)).toEqual(result(other, "rejected"));
  });

  it("leaves no effect for an attempt fumi already gave up on", async () => {
    const device = await fumiOwner();
    const wait = await register(device);
    const body = await request({}, { expiresAt: Date.now() - 1 });
    expect(await offer(body)).toEqual(result(body, "retryable_error"));
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_found" });
  });

  it("publishes the manifest fumi pins", async () => {
    const publication = await (
      exports as unknown as { FumiOffer: { manifest(): Promise<{ json: string; sha256: string }> } }
    ).FumiOffer.manifest();
    expect(JSON.parse(publication.json)).toEqual(fumiManifest);
    expect(publication.sha256).toBe(await sha256(publication.json));
    expect(new TextEncoder().encode(publication.json).byteLength).toBeLessThanOrEqual(8 * 1024);
    expect(fumiManifest.inputFields).toEqual(["channel"]);
    expect(fumiManifest.offerInputFields.toSorted()).toEqual([
      "authenticatedDomain",
      "channel",
      "from",
      "signIn",
      "subject",
      "text",
      "to",
    ]);
  });
});

describe("FumiOffer: the model check", () => {
  /** A Claude wait and mail from anthropic.com, a domain that is not the site's. */
  const anthropicMail = (code = "482913") =>
    request({
      from: "Anthropic <no-reply@anthropic.com>",
      subject: `Your Claude sign-in code is ${code}`,
      text: `Enter this code to sign in to Claude: ${code}\nhttps://claude.ai/magic/abcdefghijklmnop1234`,
      authenticatedDomain: "anthropic.com",
      signIn: { codes: [{ value: code, display: code }], links: [] },
    });
  const claudeWait = (device: Device, input: WaitInput = {}) =>
    register(device, { site: "claude.ai", title: "Claude", ...input });

  it("matches mail of another domain on Clef's yes, and logs only the answer", async () => {
    const device = await fumiOwner();
    const wait = await claudeWait(device);
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "handled"));
    // Through the model: the extension learns the sender once the login completes. Clef
    // names no keywords.
    const value = await opened(device, wait);
    expect(value).toMatchObject({ value: "482913", sender: "anthropic.com", via: "model" });
    expect(value).not.toHaveProperty("keywords");
    expect(runs).toHaveLength(1);
    expect(messages).toEqual([]);
    const [row] = await logRows(device.ownerId);
    expect(row).toMatchObject({
      role: "judge",
      provider: "cloudflare",
      prompt_version: await codeSourceDecisionPromptVersion(),
      origin: "https://claude.ai",
      outcome: "ok",
      result: JSON.stringify({ answer: "yes" }),
      answer: JSON.stringify({ probability: 0.95 }),
    });
    const logged = JSON.parse(String(row!["request"])) as { observation: unknown };
    expect(logged.observation).toEqual({
      check: "code-source",
      site: "claude.ai",
      title: "Claude",
      channel: "email",
    });
    for (const secret of ["482913", "anthropic.com", "magic", "sign in to Claude"])
      expect(JSON.stringify(row)).not.toContain(secret);
  });

  it.each([
    ["Clef's no", 0.05, "yes", 0],
    ["Claude's no after Clef abstains", 0.5, "no", 1],
    ["Claude's unclear after Clef abstains", 0.5, "unclear", 1],
  ] as const)("does not match on %s", async (_, probability, answer, claudeCalls) => {
    const device = await fumiOwner();
    const wait = await claudeWait(device);
    clef = probability;
    claude = answer;
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    expect(messages).toHaveLength(claudeCalls);
  });

  it("asks Claude when Clef abstains or fails, and matches on its yes", async () => {
    const device = await fumiOwner();
    const wait = await claudeWait(device);
    clef = "fail";
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({ value: "482913" });
    expect(messages).toHaveLength(1);
    const rows = await logRows(device.ownerId);
    // Clef's failed call is logged and charged, as for every role.
    expect(rows.map((row) => [row["provider"], row["prompt_version"], row["outcome"]])).toEqual([
      ["cloudflare", await codeSourceDecisionPromptVersion(), "provider-error"],
      ["anthropic", await codeSourcePromptVersion(), "ok"],
    ]);
    expect(rows[1]).toMatchObject({ result: JSON.stringify({ answer: "yes" }) });
  });

  it("seals the words Claude named the site by with a code of letters, and logs their count", async () => {
    const device = await fumiOwner();
    const wait = await register(device, { site: "smbc.co.jp", title: "SMBC Direct" });
    clef = 0.5;
    claudeKeywords = ["三井住友銀行", "SMBC", "ワンタイムパスワード", "[code]", "Mizuho"];
    const body = await sms("【三井住友銀行】SMBCダイレクトのワンタイムパスワード：VXN4-Y67L", {
      signIn: { codes: [{ value: "VXN4Y67L", display: "VXN4-Y67L" }], links: [] },
    });
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({
      value: "VXN4Y67L",
      via: "model",
      keywords: ["三井住友銀行", "SMBC"],
    });
    expect(messages).toHaveLength(1);
    expect(messages[0]).not.toContain("VXN4");
    const rows = await logRows(device.ownerId);
    expect(rows[1]).toMatchObject({ result: JSON.stringify({ answer: "yes", keywords: 2 }) });
    expect(JSON.stringify(rows)).not.toContain("三井住友銀行");
  });

  it("matches a later SMS by a learned keyword without asking a model", async () => {
    const device = await fumiOwner();
    const wait = await register(device, {
      site: "smbc.co.jp",
      title: "SMBC Direct",
      senders: { email: [], sms: [], keywords: { email: [], sms: ["三井住友銀行"] } },
    });
    const body = await sms("【三井住友銀行】ワンタイムパスワード：482913", {
      from: "+810000000009",
    });
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({ value: "482913", via: "learned" });
    expect(runs).toEqual([]);
    expect(messages).toEqual([]);
  });

  it("matches an SMS that names the site only in words on the model's yes", async () => {
    const device = await fumiOwner();
    const wait = await register(device, { site: "smbc.co.jp", title: "SMBC Direct" });
    const body = await sms("SMBCダイレクトのワンタイムパスワードは482913です。", { from: "SMBC" });
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({
      value: "482913",
      sender: "SMBC",
      via: "model",
    });
    expect(runs).toHaveLength(1);
    expect(JSON.stringify(runs[0]!.input.state)).toContain("SMBC");
  });

  it("does not match when the check runs past its budget", async () => {
    const device = await fumiOwner();
    const wait = await claudeWait(device);
    const budget = new AbortController();
    const { promise: late, resolve } = Promise.withResolvers<unknown>();
    // Clef is asked, then the budget ends before it answers.
    clef = () => {
      budget.abort();
      return late;
    };
    const kept: Promise<unknown>[] = [];
    const ctx = { exports, waitUntil: (promise: Promise<unknown>) => void kept.push(promise) };
    const body = await anthropicMail();
    const clock = { now: () => Date.now(), deadline: () => budget.signal };
    expect(await takeFumiOffer(env, ctx, body, clock)).toEqual(result(body, "not_applicable"));
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    expect(await fumiReceipt(env, ctx, statusOf(body))).toMatchObject({
      result: "not_applicable",
    });
    // The late answer is still charged and logged, but gives nothing.
    resolve({
      model: "clef",
      answers: { source: { type: "noul", noul: 0.95 } },
      usage: { input_tokens: 400, output_tokens: 0 },
    });
    await Promise.all(kept);
    expect(messages).toEqual([]);
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
  });

  describe("the budget within fumi's attempt", () => {
    /** A clock `left` ms before the attempt expires, which records each budget it gives. */
    function clockBefore(expiresAt: number, left: number) {
      const budgets: number[] = [];
      return {
        budgets,
        now: () => expiresAt - left,
        deadline: (ms: number) => {
          budgets.push(ms);
          return new AbortController().signal;
        },
      };
    }
    const ctx = { exports, waitUntil: () => {} };

    it.each([
      ["3,500 ms while the attempt has time", 60_000, 3_500],
      ["what is left of the attempt less the claim's reserve", 1_400, 1_000],
    ])("gives the model %s", async (_, left, budget) => {
      const device = await fumiOwner();
      const wait = await claudeWait(device);
      const body = await anthropicMail();
      const clock = clockBefore(body.attempt.expiresAt, left);
      expect(await takeFumiOffer(env, ctx, body, clock)).toEqual(result(body, "handled"));
      expect(clock.budgets).toEqual([budget]);
      expect(runs).toHaveLength(1);
      expect(await opened(device, wait)).toMatchObject({ value: "482913" });
    });

    it.each([
      ["only the claim's reserve is left", 400],
      ["less than the claim's reserve is left", 300],
    ])("asks no model when %s", async (_, left) => {
      const device = await fumiOwner();
      const wait = await claudeWait(device);
      const body = await anthropicMail();
      const clock = clockBefore(body.attempt.expiresAt, left);
      expect(await takeFumiOffer(env, ctx, body, clock)).toEqual(result(body, "not_applicable"));
      expect(clock.budgets).toEqual([]);
      expect(runs).toEqual([]);
      expect(messages).toEqual([]);
      expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    });

    it("asks no model and answers retryable_error once the attempt has expired", async () => {
      const device = await fumiOwner();
      const wait = await claudeWait(device);
      const mail = await anthropicMail();
      const body = await request(mail.input as Partial<Input>, { expiresAt: Date.now() - 1 });
      const clock = clockBefore(body.attempt.expiresAt, 0);
      expect(await takeFumiOffer(env, ctx, body, clock)).toEqual(result(body, "retryable_error"));
      expect(clock.budgets).toEqual([]);
      expect(runs).toEqual([]);
      expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    });
  });

  it.each([
    ["split by a space", "482 913"],
    ["split by an ideographic space", "482\u3000913"],
    ["split by a no-break space", "482\u00a0913"],
    ["split by a spaced hyphen", "482 - 913"],
    ["written digit by digit", "4 8 2 9 1 3"],
    ["split by an en dash", "482\u2013913"],
    ["split by a full-width hyphen", "482\uff0d913"],
    ["split by a dot", "482.913"],
    ["split by a middle dot", "482\u30fb913"],
    ["in full-width digits", "\uff14\uff18\uff12\uff19\uff11\uff13"],
    [
      "in full-width digits split by an ideographic space",
      "\uff14\uff18\uff12\u3000\uff19\uff11\uff13",
    ],
  ])("never lets a code %s reach a model", async (_, written) => {
    const device = await fumiOwner();
    await claudeWait(device);
    clef = 0.5;
    const body = await request({
      from: "Anthropic <no-reply@anthropic.com>",
      subject: `Your Claude code: ${written}`,
      text: `Enter this code to sign in to Claude:\n${written}\n`,
      authenticatedDomain: "anthropic.com",
      signIn: { codes: [{ value: "482913", display: "482913" }], links: [] },
    });
    expect(await offer(body)).toMatchObject({ result: "handled" });
    expect(runs).toHaveLength(1);
    expect(messages).toHaveLength(1);
    for (const sent of [JSON.stringify(runs[0]!.input), messages[0]!]) {
      expect(sent).toContain("[code]");
      expect(sent).not.toContain(written);
      expect(sent).not.toContain(written.normalize("NFKC"));
      expect(sent).not.toMatch(/4\D{0,6}8\D{0,6}2\D{0,6}9\D{0,6}1\D{0,6}3/u);
    }
  });

  it("never lets a code or a URL reach a model", async () => {
    const device = await fumiOwner();
    await register(device, { site: "example.org", title: "Example - Sign in" });
    clef = 0.5;
    const body = await request({
      from: "Example <no-reply@mail.example.net>",
      subject: "Code 482-913 for Example",
      text: [
        "Your code: 482 913 (or 482913).",
        "Open https://mail.example.net/signin/abcdefghijklmnop1234?code=482913 or",
        "www.example.net/verify/482913 to continue.",
      ].join("\n"),
      authenticatedDomain: "mail.example.net",
      signIn: {
        codes: [{ value: "482913", display: "482-913" }],
        links: [
          {
            url: "https://mail.example.net/signin/abcdefghijklmnop1234?code=482913",
            host: "mail.example.net",
          },
        ],
      },
    });
    expect(await offer(body)).toMatchObject({ result: "handled" });
    expect(runs).toHaveLength(1);
    expect(messages).toHaveLength(1);
    for (const sent of [JSON.stringify(runs[0]!.input), messages[0]!]) {
      expect(sent).toContain("[code]");
      expect(sent).toContain("[link]");
      for (const secret of ["482", "913", "https://", "www.", "abcdefghijklmnop"])
        expect(sent).not.toContain(secret);
    }
  });

  it.each([
    ["no wait", async () => {}, anthropicMail],
    [
      "a wait for another code length",
      (device: Device) => claudeWait(device, { codeLength: 8 }),
      anthropicMail,
    ],
    ["a link wait", (device: Device) => claudeWait(device, { kind: "link" }), anthropicMail],
    ["an SMS wait", (device: Device) => claudeWait(device, { channel: "sms" }), anthropicMail],
    [
      "mail that passed no check",
      (device: Device) => claudeWait(device),
      () => request({ authenticatedDomain: null, text: "Claude code 482913" }),
    ],
    [
      "an SMS whose WebOTP line names another host",
      (device: Device) => claudeWait(device),
      () => sms("Claude code 482913\n\n@other.example #482913"),
    ],
    [
      "an SMS for a mail wait",
      (device: Device) => claudeWait(device, { channel: "email" }),
      () => sms("Your Claude code is 482913"),
    ],
    [
      "a source received before the wait",
      (device: Device) => claudeWait(device),
      async () => {
        const body = await anthropicMail();
        return request(body.input as Partial<Input>, {
          receivedAt: new Date(Date.now() - 60_000).toISOString(),
        });
      },
    ],
  ])("asks no model for %s", async (_, prepare, source) => {
    const device = await fumiOwner();
    await prepare(device);
    const body = await source();
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(runs).toEqual([]);
    expect(messages).toEqual([]);
    expect(await logRows(device.ownerId)).toEqual([]);
  });

  it("asks no model for mail of the site's own domain beside a wait of another site", async () => {
    const device = await fumiOwner();
    await claudeWait(device, { codeLength: 8 });
    const luma = await register(device);
    const body = await request();
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, luma)).toMatchObject({ value: "482913" });
    expect(runs).toEqual([]);
  });

  it("makes two waits the model said yes for ambiguous", async () => {
    const device = await fumiOwner();
    const first = await claudeWait(device);
    const second = await register(device, { site: "claude.com", title: "Claude" });
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(runs).toHaveLength(2);
    expect(await peek(device, first.id)).toEqual({ status: "ambiguous" });
    expect(await peek(device, second.id)).toEqual({ status: "ambiguous" });
  });

  it("asks about a second wait beside a mechanical match, and its yes makes both ambiguous", async () => {
    const device = await fumiOwner();
    const luma = await register(device);
    const other = await claudeWait(device);
    const body = await request({ text: "Your Claude and Luma code is 482913." });
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(runs).toHaveLength(1);
    expect(await peek(device, luma.id)).toEqual({ status: "ambiguous" });
    expect(await peek(device, other.id)).toEqual({ status: "ambiguous" });
  });

  it("gives the code to the one wait of two that the model said yes for", async () => {
    const device = await fumiOwner();
    const claudeAi = await claudeWait(device);
    const other = await register(device, { site: "example.org", title: "Example" });
    let asked = 0;
    clef = async () => ({
      model: "clef",
      // The first question is for the first wait registered.
      answers: { source: { type: "noul", noul: asked++ === 0 ? 0.95 : 0.05 } },
      usage: { input_tokens: 400, output_tokens: 0 },
    });
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "handled"));
    const states = [await peek(device, claudeAi.id), await peek(device, other.id)].map(
      (status) => status?.status,
    );
    expect(states.toSorted()).toEqual(["ready", "waiting"]);
  });

  it("does not match while the owner has not set up Claude", async () => {
    const device = await enrollOwner();
    bindings.FUMI_OWNER_ID = device.ownerId;
    const wait = await claudeWait(device);
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(runs).toEqual([]);
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
  });
});

describe("masking a source", () => {
  it("masks fumi's code as written and typed, its digits however split, and every URL", () => {
    const masked = maskSource(
      "Code L-236213, or 236 213, or 2-3-6-2-1-3; see https://example.com/a?c=236213 and www.example.com/b. Order 4410.",
      {
        codes: [{ value: "236213", display: "L-236213" }],
        links: [{ url: "https://example.com/a?c=236213" }],
      },
    );
    expect(masked).toBe("Code [code], or [code], or [code]; see [link] and [link] Order 4410.");
  });

  const none = { codes: [], links: [] };
  it.each([
    ["a host with a path", "Open example.com/magic/abcdefghijklmnop1234 now.", "Open [link] now."],
    ["a host with a query", "Go to sub.example.co.jp?t=abc123 now.", "Go to [link] now."],
    ["a host with a port", "Go to example.com:8443/x now.", "Go to [link] now."],
    [
      "parentheses inside a URL",
      "See https://example.com/wiki/A_(b)/c?d=(e) now.",
      "See [link] now.",
    ],
    ["a URL in parentheses", "(see https://example.com/a)", "(see [link])"],
  ])("masks %s as a link", (_, text, expected) => {
    expect(maskSource(text, none)).toBe(expected);
  });

  it("leaves bare host names and addresses, which the model needs", () => {
    const text = "Mail from no-reply@mail.example.com about example.com.";
    expect(maskSource(text, none)).toBe(text);
  });

  it("masks fumi's link however the text escapes or percent-codes it", () => {
    const url = "https://example.com/a?b=1&c=%E3%81%82";
    const links = [{ url }];
    for (const written of [
      url,
      "https://example.com/a?b=1&amp;c=%E3%81%82",
      "https://example.com/a?b=1&c=あ",
      "https://example.com/a?b=1&amp;c=あ",
    ])
      expect(maskSource(`[${written}]`, { codes: [], links })).toBe("[[link]]");
  });

  it("masks a letter code ignoring case, however split", () => {
    const codes = [{ value: "VXN4Y67L", display: "VXN4-Y67L" }];
    expect(
      maskSource("Code VXN4-Y67L, vxn4y67l, VXN4 Y67L or ＶＸＮ４Ｙ６７Ｌ.", { codes, links: [] }),
    ).toBe("Code [code], [code], [code] or [code].");
  });

  it("masks a code of letter groups however written", () => {
    const codes = [{ value: "ABC-D1E", display: "ABC-D1E" }];
    expect(maskSource("Code ABC-D1E, abcd1e or ABC D1E.", { codes, links: [] })).toBe(
      "Code [code], [code] or [code].",
    );
  });

  it("masks a code in full-width digits, and in a sender", () => {
    const codes = [{ value: "482913", display: "482913" }];
    expect(maskSource("４８２　９１３", { codes, links: [] })).toBe("[code]");
    expect(maskSource("SMS 482913", { codes, links: [] })).toBe("SMS [code]");
  });
});
