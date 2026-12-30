import { env, exports } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from "vitest";
import { saveWifCredential } from "../src/claude/credentials";
import { openValue } from "../src/code-waits/seal";
import { codeWaitsOf } from "../src/routes/code-waits";
import { api, enrollOwner, type Device } from "./sync/harness";
import { ACCOUNT, installWorkerKeys, signWorkerToken } from "./worker-tokens";

// fumi's owner offers to `FumiOffer` (ADR 0092 delivery 5) for the tests, built as fumi's
// protocol describes them: synthetic mail and SMS of example domains and 0000 numbers only.
// The Workers AI binding, Anthropic's token endpoint and the Messages API are answered
// locally (`useFakeModels`), and no request leaves the test.

const TOKEN_URL = "https://api.anthropic.com/v1/oauth/token";
const MESSAGES_URL = "https://api.anthropic.com/v1/messages";
export const hex = (character: string) => character.repeat(64);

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
export async function sha256(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(digest).toHex();
}

export type Input = {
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

type RequestExtra = { receivedAt?: string | null; expiresAt?: number; operationId?: string };

/** A fumi owner request to a plugin, with its hash and an attempt that expires in five seconds. */
export async function ownerRequest<T extends object>(
  pluginId: string,
  input: T,
  extra: RequestExtra = {},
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
    pluginId,
    manifestVersion: "1",
    manifestSha256: hex("d"),
    input,
  };
  return {
    ...hashed,
    requestSha256: await sha256(JSON.stringify(canonical(hashed))),
    attempt: { generation: 1, expiresAt: extra.expiresAt ?? Date.now() + 5000 },
  };
}

/** `ownerRequest` to `FumiOffer`'s plugin, by default mail with a sign-in code. */
export const request = (input: Partial<Input> = {}, extra: RequestExtra = {}) =>
  ownerRequest<Input>(
    "pateat",
    {
      channel: "mail",
      from: "Luma <no-reply@luma.com>",
      to: "person@example.com",
      subject: "Your Luma sign-in code",
      text: "Your sign-in code is 482913.",
      authenticatedDomain: "luma.com",
      signIn: { codes: [{ value: "482913", display: "482913" }], links: [] },
      ...input,
    },
    extra,
  );

export const sms = (text: string, input: Partial<Input> = {}) =>
  request({
    channel: "sms",
    from: "+810000000000",
    to: "+810000000001",
    subject: "",
    text,
    authenticatedDomain: null,
    ...input,
  });

export type Body = Awaited<ReturnType<typeof request>>;

/** `changed` with its `requestSha256` made again over its own body, as fumi would. */
export async function rehash(changed: Record<string, unknown>) {
  const { requestSha256: _hash, attempt, ...hashed } = changed;
  return { ...hashed, attempt, requestSha256: await sha256(JSON.stringify(canonical(hashed))) };
}

const FUMI = "d".repeat(32);

/** The claims of the token that fumi's Worker sends, for `signWorkerToken`. */
export const fumiClaims = { aud: "pateat-api/fumi-offer-v1", sub: `worker:${FUMI}` };

type OwnerEntrypoint = Record<
  "offer" | "receipt",
  (body: unknown, token?: string) => Promise<unknown>
> & { manifest(): Promise<{ json: string; sha256: string }> };

/** `FumiOffer` and `FumiLoginNotice` as any caller of their bindings sees them. */
export const { FumiOffer, FumiLoginNotice } = exports as unknown as Record<
  "FumiOffer" | "FumiLoginNotice",
  OwnerEntrypoint
>;

export const offer = async (body: unknown) =>
  FumiOffer.offer(body, await signWorkerToken(fumiClaims));
export const receipt = async (body: unknown) =>
  FumiOffer.receipt(body, await signWorkerToken(fumiClaims));
/** fumi's status request for an offer. */
export const statusOf = (body: { operationId: string; requestSha256: string }) => ({
  schemaVersion: 1,
  operationId: body.operationId,
  requestSha256: body.requestSha256,
});
export const result = (body: { operationId: string; requestSha256: string }, value: string) => ({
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

export type WaitInput = {
  site?: string;
  title?: string;
  channel?: "email" | "sms" | "any";
  kind?: "code" | "link" | "any";
  codeLength?: number;
  senders?: unknown;
};
export async function register(device: Device, input: WaitInput = {}) {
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

export const peek = (device: Device, id: string) =>
  codeWaitsOf(exports.CodeWaits, device.ownerId).hold(device.deviceId, id, 0);
export async function opened(device: Device, wait: { id: string; privateKey: CryptoKey }) {
  const status = await peek(device, wait.id);
  if (status?.status !== "ready") return status?.status;
  return openValue(wait.privateKey, wait.id, status.value);
}

// The models, answered locally.
type Run = { model: string; input: { state: unknown; questions: Record<string, unknown> } };
/** The fake models' answers, set again before each test, and what they were asked. */
export const fakes = {
  runs: [] as Run[],
  /** Clef's yes probability, or what its binding does instead. */
  clef: 0.95 as number | "fail" | ((input: Run["input"]) => Promise<unknown>),
  /** Claude's answer, or what gives it for a request's body. */
  claude: "yes" as string | ((body: string) => string),
  /** The keywords Claude names the site by with its answer, if any. */
  claudeKeywords: undefined as string[] | undefined,
  /** What Claude's answer waits for, if anything. */
  claudeHeld: undefined as Promise<void> | undefined,
  messages: [] as string[],
};
const ai = {
  run: async (model: string, input: unknown) => {
    fakes.runs.push({ model, input: input as Run["input"] });
    const { clef } = fakes;
    if (typeof clef === "function") return clef(input as Run["input"]);
    if (clef === "fail") throw new Error("synthetic Workers AI failure");
    return {
      model: "clef",
      answers: { source: { type: "noul", noul: clef } },
      usage: { input_tokens: 400, output_tokens: 0 },
    };
  },
};

export const bindings = env as unknown as {
  AI?: unknown;
  CLOUDFLARE_ACCOUNT_ID?: string;
  FUMI_OWNER_ID?: string;
  FUMI_WORKER_ID?: string;
};

/**
 * Answers the models and the keys of Cloudflare's tokens locally for the calling test
 * file's tests (`fakes`), and lets fumi's Worker through. Returns the issuer of the keys.
 */
export function useFakeModels() {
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
        fakes.messages.push(body);
        await fakes.claudeHeld;
        return Response.json({
          id: "msg_synthetic",
          type: "message",
          role: "assistant",
          model: (JSON.parse(body) as { model: string }).model,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                answer: typeof fakes.claude === "function" ? fakes.claude(body) : fakes.claude,
                ...(fakes.claudeKeywords ? { keywords: fakes.claudeKeywords } : {}),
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
  const issuer = installWorkerKeys();
  afterAll(() => {
    vi.restoreAllMocks();
  });

  const absentOwner = bindings.FUMI_OWNER_ID ?? "";
  beforeEach(() => {
    Object.assign(fakes, {
      runs: [],
      messages: [],
      clef: 0.95,
      claude: "yes",
      claudeKeywords: undefined,
      claudeHeld: undefined,
    });
    bindings.AI = ai;
    bindings.CLOUDFLARE_ACCOUNT_ID = ACCOUNT;
    bindings.FUMI_WORKER_ID = FUMI;
  });
  afterEach(() => {
    delete bindings.AI;
    delete bindings.CLOUDFLARE_ACCOUNT_ID;
    delete bindings.FUMI_WORKER_ID;
    bindings.FUMI_OWNER_ID = absentOwner;
  });
  return issuer;
}

/** An owner who set up Claude, whose waits fumi's offers go to. */
export async function fumiOwner() {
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

export const logRows = (ownerId: string) =>
  env.DB.prepare(
    `SELECT role, provider, prompt_version, origin, request, result, answer, outcome
      FROM inference_log WHERE owner_id = ? ORDER BY created_at, provider DESC`,
  )
    .bind(ownerId)
    .all<Record<string, unknown>>()
    .then(({ results }) => results);

/** The request log rows of one provider's calls. */
export const rowsOf = async (ownerId: string, provider: "cloudflare" | "anthropic") =>
  (await logRows(ownerId)).filter((row) => row["provider"] === provider);
