import { deviceIdSchema, syncSettingsStateSchema } from "@pateat/contracts";
import { createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { Jwt } from "hono/utils/jwt";
import type { HonoJsonWebKey } from "hono/utils/jwt/jws";
import type { JWTPayload } from "hono/utils/jwt/types";
import * as v from "valibot";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { managedDeviceId } from "../src/lustret/device-id";
import { managedRequest } from "../src/lustret/entrypoint";
import { installAccessKeys, ISSUER, ORIGIN, owner, request } from "./access-helpers";
import { withLimiter } from "./limiter";
import { api, DAY_MS, enrollOwner, put, settings, type Device } from "./sync/harness";

// Requests of Pateat in Lustret's managed browsers (ADR 0093), with synthetic owners only.

const bindings = env as unknown as Record<string, unknown>;
const PROPS = { consumer: "lustret-runtime", scope: "device-v1" };
const ACCOUNT = "a".repeat(32);
const WORKER = "f".repeat(32);
const WORKER_ISSUER = `https://oidc.cloudflare.com/accounts/${ACCOUNT}`;

installAccessKeys();

// Cloudflare signs these tokens only for deployed Workers. Synthetic keys stand in for it.
let workerKey: HonoJsonWebKey;
let impostorKey: HonoJsonWebKey;
let rsaKey: HonoJsonWebKey;
/** What the issuer's key address answers. */
let publishedKeys: () => Response;

async function signingKey(kid: string, alg: "ES256" | "RS256") {
  const algorithm =
    alg === "ES256"
      ? { name: "ECDSA", namedCurve: "P-256" }
      : {
          name: "RSASSA-PKCS1-v1_5",
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: "SHA-256",
        };
  const pair = (await crypto.subtle.generateKey(algorithm, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = async (key: CryptoKey) => ({
    ...((await crypto.subtle.exportKey("jwk", key)) as JsonWebKey),
    kid,
    alg,
  });
  return { secret: await jwk(pair.privateKey), open: await jwk(pair.publicKey) };
}

beforeAll(async () => {
  const worker = await signingKey("worker-test-key", "ES256");
  const rsa = await signingKey("worker-test-rsa", "RS256");
  workerKey = worker.secret;
  rsaKey = rsa.secret;
  impostorKey = (await signingKey("worker-test-key", "ES256")).secret;
  publishedKeys = () => Response.json({ keys: [rsa.open, worker.open] });
  const others = vi.mocked(globalThis.fetch).getMockImplementation()!;
  vi.mocked(globalThis.fetch).mockImplementation(async (input, init) =>
    input === `${WORKER_ISSUER}/.well-known/jwks.json` ? publishedKeys() : others(input, init),
  );
});

beforeEach(() => {
  bindings["CLOUDFLARE_ACCOUNT_ID"] = ACCOUNT;
  bindings["LUSTRET_WORKER_ID"] = WORKER;
});

afterEach(() => {
  delete bindings["LUSTRET_OWNER_ID"];
  delete bindings["CLOUDFLARE_ACCOUNT_ID"];
  delete bindings["LUSTRET_WORKER_ID"];
});

const now = () => Math.floor(Date.now() / 1000);

/** `undefined` leaves a claim out. */
function workerClaims(overrides: Record<string, unknown> = {}) {
  return {
    iss: WORKER_ISSUER,
    aud: "pateat-api/device-v1",
    sub: `worker:${WORKER}`,
    execution: "deployed",
    iat: now(),
    nbf: now(),
    exp: now() + 300,
    ...overrides,
  } as JWTPayload;
}

const workerToken = (overrides?: Record<string, unknown>, key = workerKey) =>
  Jwt.sign(workerClaims(overrides), key, "ES256");

async function lustretOwner(): Promise<Device> {
  const device = await enrollOwner();
  bindings["LUSTRET_OWNER_ID"] = device.ownerId;
  return device;
}

async function managed(
  path: string,
  init: RequestInit = {},
  props: unknown = PROPS,
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has("Authorization")) headers.set("Authorization", `Bearer ${await workerToken()}`);
  const entrypoint = (
    exports as unknown as { ManagedBrowser(options: { props: unknown }): Fetcher }
  ).ManagedBrowser({ props });
  return entrypoint.fetch(`http://pateat.invalid${path}`, { ...init, headers });
}

function managedPut(path: string, body: unknown) {
  return managed(path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const rows = async (ownerId: string) =>
  (
    await env.DB.prepare(
      "SELECT id, profile_id, token_hash, label, last_used_at, revoked_at FROM devices WHERE owner_id = ? AND label = 'Lustret'",
    )
      .bind(ownerId)
      .all<Record<string, unknown>>()
  ).results;

describe("ManagedBrowser", () => {
  it("reads and writes the owner's settings as one device, without a device token", async () => {
    const device = await lustretOwner();
    const first = await managed("/v1/settings");
    expect(first.status).toBe(200);
    expect(first.headers.get("Cache-Control")).toBe("no-store");
    expect(await first.json()).toMatchObject({ profileId: device.ownerId, settings: null });

    const written = await managedPut("/v1/settings", {
      version: 1,
      expectedRevision: 0,
      writeId: crypto.randomUUID(),
      settings: settings("managed.example"),
    });
    expect(written.status).toBe(200);
    const seen = v.parse(syncSettingsStateSchema, await (await api(device, "/v1/settings")).json());
    expect(seen.settings?.excludedSites).toEqual([
      { hostname: "managed.example", includeSubdomains: true },
    ]);

    const [row, ...others] = await rows(device.ownerId);
    expect(others).toEqual([]);
    expect(row).toMatchObject({
      id: managedDeviceId(device.ownerId),
      profile_id: device.ownerId,
      revoked_at: null,
    });
    // The management page accepts only such an ID when it revokes a device.
    expect(v.is(deviceIdSchema, row?.["id"])).toBe(true);
  });

  it("creates one row for simultaneous first requests", async () => {
    const device = await lustretOwner();
    const statuses = await Promise.all(
      Array.from({ length: 5 }, async () => (await managed("/v1/recipes")).status),
    );
    expect(statuses).toEqual([200, 200, 200, 200, 200]);
    expect(await rows(device.ownerId)).toHaveLength(1);
  });

  it("reaches the owner's recipes, reports and code waits", async () => {
    await lustretOwner();
    expect((await managed("/v1/recipes")).status).toBe(200);
    expect((await managed("/v1/device")).status).toBe(200);
    expect((await managed(`/v1/code-waits/${crypto.randomUUID()}`)).status).toBe(404);
    // Reached and refused for its body only.
    const paths = ["/v1/recipes/generate", "/v1/code-waits", "/v1/device/problems"];
    const init = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    };
    const refused = await Promise.all(paths.map((path) => managed(path, init)));
    expect(refused.map((response) => response.status)).toEqual([400, 400, 400]);
  });

  it("answers nothing to a paired device's token", async () => {
    const other = await enrollOwner();
    await put(other, "/v1/settings", {
      version: 1,
      expectedRevision: 0,
      writeId: crypto.randomUUID(),
      settings: settings("other.example"),
    });
    const device = await lustretOwner();
    const response = await managed("/v1/settings", {
      headers: { Authorization: `Bearer ${other.token}` },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(await rows(device.ownerId)).toEqual([]);
    expect(await (await managed("/v1/settings")).json()).toMatchObject({
      profileId: device.ownerId,
      settings: null,
    });
  });

  it("stays revoked: no request creates the device again", async () => {
    const device = await lustretOwner();
    expect((await managed("/v1/settings")).status).toBe(200);
    await env.DB.prepare("UPDATE devices SET revoked_at = ? WHERE id = ?")
      .bind(Date.now(), managedDeviceId(device.ownerId))
      .run();
    const response = await managed("/v1/settings");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "device_revoked" });
    expect((await managed("/v1/settings")).status).toBe(401);
    expect(await rows(device.ownerId)).toHaveLength(1);
  });

  it("is listed as a device without expiry and revoked on the management page", async () => {
    const device = await lustretOwner();
    expect((await managed("/v1/settings")).status).toBe(200);
    const { subject, token } = await owner();
    await env.DB.prepare(
      "INSERT INTO owner_identities (issuer, subject, owner_id, created_at) VALUES (?, ?, ?, ?)",
    )
      .bind(ISSUER, subject, device.ownerId, Date.now())
      .run();
    const id = managedDeviceId(device.ownerId);
    const list = await request("/manage/api/devices", { access: token });
    expect(await list.json()).toMatchObject({
      devices: expect.arrayContaining([
        expect.objectContaining({ id, expires: false }),
        expect.objectContaining({ id: device.deviceId, expires: true }),
      ]),
    });

    const revoked = await request(`/manage/api/devices/${id}/revoke`, {
      method: "POST",
      access: token,
      headers: { Origin: ORIGIN },
    });
    expect(revoked.status).toBe(204);
    expect((await managed("/v1/settings")).status).toBe(401);
    expect((await api(device, "/v1/settings")).status).toBe(200);
  });

  it("counts its requests apart from the owner's paired devices", async () => {
    const device = await lustretOwner();
    const limited = withLimiter("OWNER_LIMITER", 1);
    const send = async () =>
      (
        await managedRequest(
          PROPS,
          new Request("http://pateat.invalid/v1/settings", {
            headers: { Authorization: `Bearer ${await workerToken()}` },
          }),
          limited,
          createExecutionContext(),
        )
      ).status;
    const paired = async () =>
      (
        await app.request(
          `${ORIGIN}/v1/settings`,
          { headers: { Authorization: `Bearer ${device.token}` } },
          limited,
        )
      ).status;
    expect([await send(), await send()]).toEqual([200, 429]);
    expect([await paired(), await paired()]).toEqual([200, 429]);
  });

  it("answers 400 to malformed JSON", async () => {
    await lustretOwner();
    const response = await managed("/v1/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: "{",
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "bad_request" });
  });

  it("does not let one browser revoke the device of all", async () => {
    const device = await lustretOwner();
    expect((await managed("/v1/settings")).status).toBe(200);
    expect((await managed("/v1/device", { method: "DELETE" })).status).toBe(404);
    expect(await rows(device.ownerId)).toMatchObject([{ revoked_at: null }]);
  });

  it("keeps working after months without use and records the use", async () => {
    const device = await lustretOwner();
    await managed("/v1/settings");
    await env.DB.prepare("UPDATE devices SET last_used_at = ? WHERE id = ?")
      .bind(Date.now() - 200 * DAY_MS, managedDeviceId(device.ownerId))
      .run();
    expect((await managed("/v1/settings")).status).toBe(200);
    const [row] = await rows(device.ownerId);
    expect(Date.now() - Number(row?.["last_used_at"])).toBeLessThan(DAY_MS);
  });

  it("follows the device to the profile the owner moved it to", async () => {
    const device = await lustretOwner();
    await managed("/v1/settings");
    const profileId = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO profiles (owner_id, id, name) VALUES (?, ?, 'Agents')").bind(
        device.ownerId,
        profileId,
      ),
      env.DB.prepare("UPDATE devices SET profile_id = ? WHERE id = ?").bind(
        profileId,
        managedDeviceId(device.ownerId),
      ),
    ]);
    expect(await (await managed("/v1/settings")).json()).toMatchObject({ profileId });
  });

  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["no owner", "lustret-test-owner-absent"],
  ])("answers 503 and stores nothing while LUSTRET_OWNER_ID is %s", async (_, ownerId) => {
    if (ownerId !== undefined) bindings["LUSTRET_OWNER_ID"] = ownerId;
    const count = () => env.DB.prepare("SELECT count(*) AS n FROM devices").first("n");
    const before = await count();
    expect((await managed("/v1/settings")).status).toBe(503);
    expect(await count()).toBe(before);
  });

  it("serves only the device routes", async () => {
    await lustretOwner();
    const paths = ["/health", "/manage/api/devices", "/pair", "/"];
    const responses = await Promise.all(paths.map((path) => managed(path)));
    expect(responses.map((response) => response.status)).toEqual([404, 404, 404, 404]);
  });

  it.each([{}, { ...PROPS, consumer: "other" }, { ...PROPS, scope: "other" }])(
    "refuses a binding with the props %j",
    async (props) => {
      await lustretOwner();
      await expect(managed("/v1/settings", undefined, props)).rejects.toThrow(/Unexpected caller/);
    },
  );

  const refused: [string, () => Promise<string> | string][] = [
    ["of another Worker", () => workerToken({ sub: `worker:${"e".repeat(32)}` })],
    ["without a Worker", () => workerToken({ sub: "" })],
    ["for another audience", () => workerToken({ aud: "recludat-vault/browser-v1" })],
    [
      "for a further audience",
      () => workerToken({ aud: ["pateat-api/device-v1", "recludat-vault/browser-v1"] }),
    ],
    ["of a Worker that is not deployed", () => workerToken({ execution: "preview" })],
    [
      "of another account",
      () => workerToken({ iss: `https://oidc.cloudflare.com/accounts/${"b".repeat(32)}` }),
    ],
    ["that has ended", () => workerToken({ exp: now() - 1 })],
    ["without an end", () => workerToken({ exp: undefined })],
    ["with a forged signature", () => workerToken({}, impostorKey)],
    ["of the issuer's RSA key", () => workerToken({}, rsaKey)],
    ["that is no JWT", () => "not.a.jwt"],
    ["that is empty", () => ""],
  ];
  it.each(refused)("refuses a token %s and stores nothing", async (_, create) => {
    const device = await lustretOwner();
    const response = await managed("/v1/settings", {
      headers: { Authorization: `Bearer ${await create()}` },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(await rows(device.ownerId)).toEqual([]);
  });

  it.each([
    ["GET", "/v1/recipes"],
    ["POST", "/v1/recipes/generate"],
    ["POST", "/v1/code-waits"],
    ["DELETE", "/v1/device"],
    ["GET", "/absent"],
  ])("refuses another Worker's %s %s", async (method, path) => {
    await lustretOwner();
    const token = await workerToken({ sub: `worker:${"e".repeat(32)}` });
    const response = await managed(path, { method, headers: { Authorization: `Bearer ${token}` } });
    expect(response.status).toBe(403);
  });

  it("accepts a token whose issuer's clock is ahead", async () => {
    await lustretOwner();
    const token = await workerToken({ iat: now() + 5, nbf: now() + 5 });
    const response = await managed("/v1/settings", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
  });

  it.each([
    ["CLOUDFLARE_ACCOUNT_ID", undefined],
    ["CLOUDFLARE_ACCOUNT_ID", "malformed"],
    ["LUSTRET_WORKER_ID", undefined],
    ["LUSTRET_WORKER_ID", "malformed"],
  ])("answers 503 to everybody while %s is %s", async (name, value) => {
    const device = await lustretOwner();
    if (value === undefined) delete bindings[name];
    else bindings[name] = value;
    expect((await managed("/v1/settings")).status).toBe(503);
    expect(await rows(device.ownerId)).toEqual([]);
  });

  it("answers 503 while the issuer's keys cannot be read", async () => {
    await lustretOwner();
    const working = publishedKeys;
    publishedKeys = () => new Response("unavailable", { status: 503 });
    try {
      expect((await managed("/v1/settings")).status).toBe(503);
    } finally {
      publishedKeys = working;
    }
    expect((await managed("/v1/settings")).status).toBe(200);
  });
});
