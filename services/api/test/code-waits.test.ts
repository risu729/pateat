import type { CodeWaitStatus } from "@pateat/contracts";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import {
  linkHostFits,
  mailStep,
  matchOffer,
  needsModelCheck,
  textNamesSite,
  type MatchedWait,
} from "../src/code-waits/match";
import type { CodeOffer } from "../src/code-waits/offer";
import { openValue, sealValue } from "../src/code-waits/seal";
import { codeWaitsOf } from "../src/routes/code-waits";
import { addDevice, api, enrollOwner, type Device } from "./sync/harness";

// Synthetic owners, devices, mail and SMS only: no fumi, no real site or account.

async function waitKey() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const publicKey = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  return { privateKey: pair.privateKey, publicKey };
}

type WaitInput = {
  site?: string;
  channel?: "email" | "sms" | "any";
  kind?: "code" | "link" | "any";
  codeLength?: number;
  sentWithinMs?: number;
  senders?: { email: string[]; sms: string[] };
};

async function register(device: Device, input: WaitInput = {}) {
  const key = await waitKey();
  const response = await api(device, "/v1/code-waits", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      site: input.site ?? "luma.com",
      title: "Luma - Sign in",
      channel: input.channel ?? "any",
      kind: input.kind ?? "code",
      ...(input.codeLength === undefined ? {} : { codeLength: input.codeLength }),
      ...(input.sentWithinMs === undefined ? {} : { sentWithinMs: input.sentWithinMs }),
      ...(input.senders === undefined ? {} : { senders: input.senders }),
      publicKey: key.publicKey,
    }),
  });
  expect(response.status).toBe(201);
  const { id, expires } = await response.json<{ id: string; expires: number }>();
  return { id, expires, privateKey: key.privateKey };
}

const soon = () => new Date(Date.now() + 1000).toISOString();

function mail(overrides: Partial<CodeOffer> = {}): CodeOffer {
  return {
    operationId: crypto.randomUUID(),
    requestSha256: "a".repeat(64),
    channel: "mail",
    receivedAt: soon(),
    recipient: "person@example.com",
    sender: "no-reply@luma.com",
    authenticatedDomain: "luma.com",
    codes: [{ value: "123456", display: "123456" }],
    links: [],
    ...overrides,
  };
}

function sms(text: string, overrides: Partial<CodeOffer> = {}): CodeOffer {
  return mail({
    channel: "sms",
    recipient: "+810000000000",
    sender: "Luma",
    authenticatedDomain: null,
    text,
    ...overrides,
  });
}

const offer = (device: Device, source: CodeOffer) =>
  codeWaitsOf(exports.CodeWaits, device.ownerId).offer(source);

/** A wait's learned senders: mail domains and SMS senders. */
const learned = (domains: string[] = [], phones: string[] = []) => ({
  email: domains,
  sms: phones,
});

/** Resolves once `count` GETs are held on the wait: the signal to offer or remove after. */
const held = (device: Device, id: string, count = 1) =>
  codeWaitsOf(exports.CodeWaits, device.ownerId).whenHeld(id, count);

/** The wait's state now: the DO answers at once when it has one, else after a 0 ms bound. */
const peek = (device: Device, id: string) =>
  codeWaitsOf(exports.CodeWaits, device.ownerId).hold(device.deviceId, id, 0);

async function readyCode(device: Device, wait: { id: string; privateKey: CryptoKey }) {
  const status = await peek(device, wait.id);
  if (status?.status !== "ready") return status?.status;
  return openValue(wait.privateKey, wait.id, status.value);
}

describe("code waits", () => {
  it("registers a wait, holds its GET and answers once a code arrives", async () => {
    const device = await enrollOwner();
    const wait = await register(device, { channel: "email", codeLength: 6 });
    expect(wait.expires).toBeGreaterThan(Date.now() + 9 * 60 * 1000);
    let settled = false;
    const first = api(device, `/v1/code-waits/${wait.id}`).then((response) => {
      settled = true;
      return response;
    });
    const other = api(device, `/v1/code-waits/${wait.id}`);
    await held(device, wait.id, 2);
    expect(settled).toBe(false);
    expect(await offer(device, mail())).toBe("handled");
    const statuses = await Promise.all(
      [first, other].map(async (response) => {
        const answer = await response;
        expect(answer.status).toBe(200);
        return answer.json<CodeWaitStatus>();
      }),
    );
    const values = await Promise.all(
      statuses.map((status) => {
        if (status.status !== "ready") throw new Error(status.status);
        // The source's recipient, sender and channel travel only inside the sealed value.
        expect(Object.keys(status).toSorted()).toEqual(["status", "value"]);
        return openValue(wait.privateKey, wait.id, status.value);
      }),
    );
    const value = {
      kind: "code",
      value: "123456",
      recipient: "person@example.com",
      sender: "no-reply@luma.com",
      channel: "email",
      // Mail of the site's own domain: step 1, which teaches no sender.
      via: "site",
    };
    expect(values).toEqual([value, value]);
  });

  it("answers waiting when the bound passes without a code", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    const started = Date.now();
    const status = await codeWaitsOf(exports.CodeWaits, device.ownerId).hold(
      device.deviceId,
      wait.id,
      50,
    );
    expect(status).toEqual({ status: "waiting" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
  });

  it("removes a wait on ack and on DELETE, and hides it from another device", async () => {
    const device = await enrollOwner();
    const second = await addDevice(device.ownerId);
    const stranger = await enrollOwner();
    const first = await register(device);
    const other = await register(device);
    const path = `/v1/code-waits/${first.id}`;
    const refused = await Promise.all(
      [second, stranger].flatMap((someone) => [
        api(someone, path),
        api(someone, `${path}/ack`, { method: "POST" }),
        api(someone, path, { method: "DELETE" }),
      ]),
    );
    expect(refused.map((response) => response.status)).toEqual([404, 404, 404, 404, 404, 404]);
    const ack = await api(device, `/v1/code-waits/${first.id}/ack`, { method: "POST" });
    expect(ack.status).toBe(204);
    expect((await api(device, `/v1/code-waits/${first.id}`)).status).toBe(404);
    const removed = await api(device, `/v1/code-waits/${other.id}`, { method: "DELETE" });
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ given: false });
    expect((await api(device, `/v1/code-waits/${other.id}`)).status).toBe(404);
    expect((await api(device, "/v1/code-waits/not-a-wait")).status).toBe(404);
    expect((await api(device, `/v1/code-waits/${other.id}`, { method: "DELETE" })).status).toBe(
      404,
    );
  });

  it("answers on DELETE whether the wait held a code it was given", async () => {
    const device = await enrollOwner();
    const given = await register(device, { channel: "email" });
    expect(await offer(device, mail())).toBe("handled");
    expect(await peek(device, given.id)).toMatchObject({ status: "ready" });
    const removed = await api(device, `/v1/code-waits/${given.id}`, { method: "DELETE" });
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ given: true });
    // A wait two sources made ambiguous holds none.
    const first = await register(device, { channel: "email" });
    const second = await register(device, { channel: "email" });
    expect(await offer(device, mail())).toBe("not_applicable");
    const answers = await Promise.all(
      [first, second].map(async (wait) =>
        (await api(device, `/v1/code-waits/${wait.id}`, { method: "DELETE" })).json(),
      ),
    );
    expect(answers).toEqual([{ given: false }, { given: false }]);
  });

  it("wakes a held GET when its wait is removed", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    const holding = api(device, `/v1/code-waits/${wait.id}`);
    await held(device, wait.id);
    await api(device, `/v1/code-waits/${wait.id}`, { method: "DELETE" });
    expect((await holding).status).toBe(404);
  });

  describe("when the object's call is cut short", () => {
    afterEach(() => vi.restoreAllMocks());

    const holdThrowing = (error: Error) => {
      const stub = {
        hold: async () => {
          throw error;
        },
      };
      const namespace = { idFromName: (name: string) => name, get: () => stub };
      const ctx = {
        waitUntil: () => {},
        passThroughOnException: () => {},
        props: {},
        exports: { CodeWaits: namespace },
      };
      return ctx as unknown as ExecutionContext;
    };
    const hold = (device: Device, failing: ExecutionContext) =>
      app.request(
        `https://pateat.invalid/v1/code-waits/${crypto.randomUUID()}`,
        { headers: { Authorization: `Bearer ${device.token}` } },
        env,
        failing,
      );

    it.each(["retryable", "overloaded"])(
      "answers waiting for a %s error without logging",
      async (flag) => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const device = await enrollOwner();
        const error = Object.assign(new Error("synthetic restart"), { [flag]: true });
        const response = await hold(device, holdThrowing(error));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ status: "waiting" });
        expect(logged).not.toHaveBeenCalled();
      },
    );

    it("answers 500 for any other error", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const device = await enrollOwner();
      const response = await hold(device, holdThrowing(new Error("synthetic failure")));
      expect(response.status).toBe(500);
      expect(logged).toHaveBeenCalledOnce();
    });
  });

  it.each([
    ["an uppercase site", { site: "Luma.com" }],
    ["a subdomain", { site: "app.luma.com" }],
    ["a public suffix", { site: "vercel.app" }],
    ["an IP address", { site: "192.0.2.1" }],
    ["localhost", { site: "localhost" }],
    ["a long title", { title: "x".repeat(301) }],
    ["a short code", { codeLength: 3 }],
    ["a code length on a link wait", { kind: "link", codeLength: 6 }],
    ["an unknown channel", { channel: "push" }],
    ["a private key", { privateKey: true }],
    ["a point off the curve", { offCurve: true }],
  ])("refuses %s", async (_, change) => {
    const device = await enrollOwner();
    const key = await waitKey();
    const { privateKey, offCurve, ...rest } = change as Record<string, unknown>;
    const publicKey = privateKey
      ? await crypto.subtle.exportKey("jwk", key.privateKey)
      : offCurve
        ? { ...key.publicKey, y: key.publicKey.x }
        : key.publicKey;
    const response = await api(device, "/v1/code-waits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        site: "luma.com",
        title: "Luma - Sign in",
        channel: "any",
        kind: "code",
        publicKey,
        ...rest,
      }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "bad_request" });
  });

  it("accepts a site under a private suffix", async () => {
    const device = await enrollOwner();
    await register(device, { site: "foo.vercel.app" });
  });

  it("refuses more than 8 live waits for an owner", async () => {
    const device = await enrollOwner();
    await Promise.all(Array.from({ length: 8 }, () => register(device)));
    const key = await waitKey();
    const response = await api(device, "/v1/code-waits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        site: "luma.com",
        title: "",
        channel: "any",
        kind: "code",
        publicKey: key.publicKey,
      }),
    });
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: "code_wait_limit" });
  });
});

describe("matching mail", () => {
  it("matches a subdomain that passed DMARC for the site", async () => {
    const device = await enrollOwner();
    const wait = await register(device, { channel: "email" });
    expect(await offer(device, mail({ authenticatedDomain: "mail.luma.com" }))).toBe("handled");
    expect(await readyCode(device, wait)).toMatchObject({ kind: "code", value: "123456" });
  });

  it("matches mail from a sender learned for the site, and only for that wait", async () => {
    const device = await enrollOwner();
    const other = await register(device, { site: "claude.ai" });
    const source = mail({ authenticatedDomain: "anthropic.com" });
    // Without a learned sender, mail of another domain is not matched: the model check
    // that would judge it is not built yet.
    expect(await offer(device, source)).toBe("not_applicable");
    expect(await peek(device, other.id)).toEqual({ status: "waiting" });
    const wait = await register(device, {
      site: "claude.ai",
      senders: learned(["anthropic.com"]),
    });
    expect(await offer(device, { ...source, operationId: "again" })).toBe("handled");
    expect(await readyCode(device, wait)).toMatchObject({
      kind: "code",
      value: "123456",
      via: "learned",
    });
    expect(await peek(device, other.id)).toEqual({ status: "waiting" });
  });

  it("compares a learned sender exactly, ignoring case, and refuses IP addresses", async () => {
    const wait = (email: string[]) => ({ site: "luma.com", senders: learned(email) });
    expect(mailStep("luma.com", wait([]))).toBe("site");
    expect(mailStep("mail.luma.com", wait([]))).toBe("site");
    expect(mailStep("mail.example.com", wait(["mail.example.com"]))).toBe("learned");
    expect(mailStep("Mail.Example.com.", wait(["mail.example.com"]))).toBe("learned");
    expect(mailStep("mail.example.com", wait(["example.com"]))).toBeUndefined();
    expect(mailStep("example.com", wait(["mail.example.com"]))).toBeUndefined();
    expect(mailStep("other.example.com", wait(["mail.example.com"]))).toBeUndefined();
    for (const ip of ["192.0.2.1", "0xc0.0.2.1", "[2001:db8::1]"]) {
      expect(mailStep(ip, wait([ip]))).toBeUndefined();
      expect(mailStep("luma.com", { site: ip, senders: learned() })).toBeUndefined();
    }
    const device = await enrollOwner();
    await register(device, { channel: "email", senders: learned(["example.com"]) });
    const source = mail({ authenticatedDomain: "mail.example.com" });
    expect(await offer(device, source)).toBe("not_applicable");
  });

  it.each([
    ["an uppercase mail sender", { email: ["Example.com"], sms: [] }],
    ["a mail sender with a trailing dot", { email: ["example.com."], sms: [] }],
    ["an IP address as a mail sender", { email: ["192.0.2.1"], sms: [] }],
    ["a public suffix as a mail sender", { email: ["co.jp"], sms: [] }],
    ["an address as a mail sender", { email: ["no-reply@example.com"], sms: [] }],
    ["21 mail senders", { email: Array.from({ length: 21 }, (_, i) => `s${i}.example`), sms: [] }],
    ["an untrimmed SMS sender", { email: [], sms: [" SMBC"] }],
    ["an empty SMS sender", { email: [], sms: [""] }],
    ["an SMS sender of 33 characters", { email: [], sms: ["x".repeat(33)] }],
    ["an SMS sender with a line break", { email: [], sms: ["SM\nBC"] }],
    ["21 SMS senders", { email: [], sms: Array.from({ length: 21 }, (_, i) => `S${i}`) }],
    ["senders without the SMS list", { email: [] }],
    ["senders with another field", { email: [], sms: [], push: [] }],
  ])("refuses a wait with %s", async (_, senders) => {
    const device = await enrollOwner();
    const key = await waitKey();
    const response = await api(device, "/v1/code-waits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        site: "luma.com",
        title: "Luma - Sign in",
        channel: "any",
        kind: "code",
        publicKey: key.publicKey,
        senders,
      }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "bad_request" });
  });

  it("accepts 20 senders of each channel", async () => {
    const device = await enrollOwner();
    await register(device, {
      senders: learned(
        Array.from({ length: 20 }, (_, i) => `s${i}.example`),
        Array.from({ length: 20 }, (_, i) => `+8100000000${String(i).padStart(2, "0")}`),
      ),
    });
  });

  it.each([
    ["a receive time that is no ISO timestamp", { receivedAt: "yesterday" }],
    ["a code with a separator", { codes: [{ value: "ABC-D1E", display: "ABC-D1E" }] }],
    ["a code of other letters", { codes: [{ value: "12345é", display: "12345é" }] }],
    ["a code too long", { codes: [{ value: "ABCDE123456", display: "ABCDE123456" }] }],
    ["a code without a display", { codes: [{ value: "123456", display: "" }] }],
    ["a code too short", { codes: [{ value: "123", display: "123" }] }],
    [
      "too many codes",
      { codes: Array.from({ length: 21 }, () => ({ value: "123456", display: "123456" })) },
    ],
    [
      "a link too long",
      { links: [{ url: `https://luma.com/${"x".repeat(2048)}`, host: "luma.com" }] },
    ],
    ["a request hash that is no SHA-256", { requestSha256: "a".repeat(63) }],
    ["an empty operation ID", { operationId: "" }],
    ["a recipient too long", { recipient: `${"x".repeat(4096)}@example.com` }],
  ])("matches nothing for an offer with %s, and stores no result", async (_, change) => {
    const device = await enrollOwner();
    const wait = await register(device);
    const source = mail(change);
    expect(await offer(device, source)).toBe("not_applicable");
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    const waits = codeWaitsOf(exports.CodeWaits, device.ownerId);
    expect(await waits.receipt(source.operationId, source.requestSha256)).toBe("not_found");
  });

  it.each([
    ["mail that passed nothing", { authenticatedDomain: null }],
    ["another site's mail", { authenticatedDomain: "notluma.com" }],
    ["mail without a receive time", { receivedAt: null }],
    ["mail received before the wait", { receivedAt: new Date(Date.now() - 60_000).toISOString() }],
    [
      "mail received after the wait",
      { receivedAt: new Date(Date.now() + 3_600_000).toISOString() },
    ],
    ["mail with no code", { codes: [] }],
    [
      "mail with two codes",
      {
        codes: [
          { value: "123456", display: "123456" },
          { value: "654321", display: "654321" },
        ],
      },
    ],
  ])("refuses %s", async (_, change) => {
    const device = await enrollOwner();
    const wait = await register(device);
    expect(await offer(device, mail(change))).toBe("not_applicable");
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
  });

  it("refuses mail for an SMS wait and a code of another length", async () => {
    const device = await enrollOwner();
    await register(device, { channel: "sms" });
    await register(device, { site: "example.org", codeLength: 8 });
    expect(await offer(device, mail())).toBe("not_applicable");
    expect(await offer(device, mail({ authenticatedDomain: "example.org" }))).toBe(
      "not_applicable",
    );
  });

  it("counts the same code twice as one", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    const codes = [
      { value: "123456", display: "123456" },
      { value: "123456", display: "123456" },
    ];
    expect(await offer(device, mail({ codes }))).toBe("handled");
    expect(await readyCode(device, wait)).toMatchObject({ kind: "code", value: "123456" });
  });

  it("takes the one code of the wait's length", async () => {
    const device = await enrollOwner();
    const wait = await register(device, { codeLength: 6 });
    const codes = [
      { value: "2026", display: "2026" },
      { value: "445566", display: "445566" },
    ];
    expect(await offer(device, mail({ codes }))).toBe("handled");
    expect(await readyCode(device, wait)).toMatchObject({ kind: "code", value: "445566" });
  });
});

// ADR 0092 amendment of 2026-12-25, a code sent before its wait. A receive time is the test's
// own, so each case is as far from its bound as the test may take.
describe("a code received before its wait and offered after", () => {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const sentWithinMs = 20_000;

  it("goes to a wait whose page was requested before the code came", async () => {
    const device = await enrollOwner();
    const wait = await register(device, { sentWithinMs });
    expect(await offer(device, mail({ receivedAt: ago(5000) }))).toBe("handled");
    expect(await readyCode(device, wait)).toMatchObject({ value: "123456" });
  });

  it("goes to none that names no such page", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    expect(await offer(device, mail({ receivedAt: ago(5000) }))).toBe("not_applicable");
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
  });

  it("goes to none whose page was requested after it", async () => {
    const device = await enrollOwner();
    const wait = await register(device, { sentWithinMs });
    expect(await offer(device, mail({ receivedAt: ago(40_000) }))).toBe("not_applicable");
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
  });

  it("is still the person's when it was offered before the wait stood", async () => {
    const device = await enrollOwner();
    const early = mail({ receivedAt: ago(5000) });
    expect(await offer(device, early)).toBe("not_applicable");
    const wait = await register(device, { sentWithinMs });
    // fumi's repeat of the same offer gets the first answer.
    expect(await offer(device, early)).toBe("not_applicable");
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
  });

  it("spoils the wait beside the code that comes after it", async () => {
    const device = await enrollOwner();
    const wait = await register(device, { sentWithinMs });
    expect(await offer(device, mail({ receivedAt: ago(5000) }))).toBe("handled");
    expect(await offer(device, mail({ codes: [{ value: "999999", display: "999999" }] }))).toBe(
      "handled",
    );
    expect(await peek(device, wait.id)).toEqual({ status: "spoiled" });
  });

  it("goes to neither of two waits it fits", async () => {
    const device = await enrollOwner();
    const [first, second] = [
      await register(device, { sentWithinMs }),
      await register(device, { sentWithinMs }),
    ];
    expect(await offer(device, mail({ receivedAt: ago(5000) }))).toBe("not_applicable");
    expect(await peek(device, first.id)).toEqual({ status: "ambiguous" });
    expect(await peek(device, second.id)).toEqual({ status: "ambiguous" });
  });

  it("moves no wait's end", async () => {
    const device = await enrollOwner();
    const before = Date.now();
    const wait = await register(device, { sentWithinMs });
    expect(wait.expires).toBeGreaterThanOrEqual(before + 10 * 60_000);
  });

  it("is refused above 30 seconds", async () => {
    const device = await enrollOwner();
    const { publicKey } = await waitKey();
    const response = await api(device, "/v1/code-waits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        site: "luma.com",
        title: "",
        channel: "any",
        kind: "code",
        sentWithinMs: 30_001,
        publicKey,
      }),
    });
    expect(response.status).toBe(400);
  });
});

describe("matching SMS", () => {
  it.each([
    ["a WebOTP line", "Your Luma code is 123456\n\n@luma.com #123456"],
    ["a URL", "Use 123456 to sign in. https://app.luma.com/help"],
    ["a domain in the text", "123456 is your code for Luma.com."],
  ])("matches %s naming the site", async (_, text) => {
    const device = await enrollOwner();
    const wait = await register(device, { channel: "sms" });
    expect(await offer(device, sms(text))).toBe("handled");
    expect(await readyCode(device, wait)).toMatchObject({
      kind: "code",
      value: "123456",
      recipient: "+810000000000",
      sender: "Luma",
      channel: "sms",
      via: "site",
    });
  });

  it.each([
    ["a lookalike domain", "123456 is your code. notluma.com"],
    ["the site inside a longer host", "123456 is your code. https://luma.com.example.net/x"],
    ["a WebOTP line of another site", "123456\n\n@example.com #123456"],
    [
      "a WebOTP line of another site beside the site",
      "123456 for luma.com\n\n@example.com #123456",
    ],
    ["the site after an underscore", "123456 is your code. evil_luma.com"],
    ["only words", "123456 is your Luma code"],
  ])("refuses %s", async (_, text) => {
    const device = await enrollOwner();
    await register(device, { channel: "sms" });
    expect(await offer(device, sms(text))).toBe("not_applicable");
  });

  it("matches a sender learned for the site, trimmed and ignoring case", async () => {
    const device = await enrollOwner();
    const source = sms("123456 is your code", { sender: " luma " });
    const other = await register(device, { channel: "sms" });
    // Text that names no site from a sender not learned goes to the model, not built yet.
    expect(await offer(device, source)).toBe("not_applicable");
    const wait = await register(device, { channel: "sms", senders: learned([], ["LUMA"]) });
    expect(await offer(device, { ...source, operationId: "again" })).toBe("handled");
    expect(await readyCode(device, wait)).toMatchObject({ kind: "code", value: "123456" });
    expect(await peek(device, other.id)).toEqual({ status: "waiting" });
  });

  it("refuses an SMS from a learned sender for a mail wait or a link wait", async () => {
    const device = await enrollOwner();
    const senders = learned([], ["Luma"]);
    await register(device, { channel: "email", senders });
    await register(device, { site: "example.org", kind: "link", senders: learned([], ["Shop"]) });
    expect(await offer(device, sms("123456 is your code"))).toBe("not_applicable");
    const link = "https://example.org/verify?t=1";
    expect(
      await offer(
        device,
        sms(`Sign in: ${link}`, {
          sender: "Shop",
          codes: [],
          links: [{ url: link, host: "example.org" }],
        }),
      ),
    ).toBe("not_applicable");
  });

  it("reads whole host names only", () => {
    expect(textNamesSite("@luma.com #1234", "luma.com")).toBe(true);
    expect(textNamesSite("mail me at help@luma.com.", "luma.com")).toBe(true);
    expect(textNamesSite("xluma.com", "luma.com")).toBe(false);
    expect(textNamesSite("luma.com-x.net", "luma.com")).toBe(false);
    expect(textNamesSite("luma.co", "luma.com")).toBe(false);
    expect(textNamesSite("evil_luma.com", "luma.com")).toBe(false);
    expect(textNamesSite("luma.com_x", "luma.com")).toBe(false);
  });

  it("lets a WebOTP line name the site alone", () => {
    expect(textNamesSite("Code 1234\n@app.luma.com #1234", "luma.com")).toBe(true);
    expect(textNamesSite("Code 1234\n@luma.com #1234 @embed.example.net", "luma.com")).toBe(true);
    expect(textNamesSite("luma.com 1234\n@example.com #1234", "luma.com")).toBe(false);
    expect(textNamesSite("@luma.com #1234\n@example.com #1234", "luma.com")).toBe(false);
    // An address mid-line is no WebOTP line.
    expect(textNamesSite("Ask help@example.com about luma.com", "luma.com")).toBe(true);
  });
});

describe("matching links", () => {
  const link = (url: string) => ({ url, host: URL.parse(url)?.hostname ?? "" });

  it("gives a link wait the one https link of the site", async () => {
    const device = await enrollOwner();
    const wait = await register(device, { kind: "link" });
    const links = [
      link("https://luma.com/auth/verify?token=synthetic"),
      link("https://help.example.net/"),
    ];
    expect(await offer(device, mail({ codes: [], links }))).toBe("handled");
    expect(await readyCode(device, wait)).toMatchObject({
      kind: "link",
      url: "https://luma.com/auth/verify?token=synthetic",
    });
  });

  it("counts one link written two ways as one, and gives its normalized URL", async () => {
    const device = await enrollOwner();
    const wait = await register(device, { kind: "link" });
    const links = [link("https://LUMA.com:443/verify?t=1"), link("https://luma.com/verify?t=1")];
    expect(await offer(device, mail({ codes: [], links }))).toBe("handled");
    expect(await readyCode(device, wait)).toMatchObject({
      kind: "link",
      url: "https://luma.com/verify?t=1",
    });
  });

  it("gives a learned mail sender's links, and only from its mail or the site's", async () => {
    const device = await enrollOwner();
    const senders = learned(["anthropic.com"]);
    const wait = await register(device, { site: "claude.ai", kind: "link", senders });
    const links = [link("https://anthropic.com/magic?token=synthetic")];
    // A learned sender gives links of its domain, but only in mail that passed the site's
    // or a learned sender's check.
    expect(
      await offer(device, mail({ authenticatedDomain: "other.example", codes: [], links })),
    ).toBe("not_applicable");
    expect(
      await offer(device, mail({ authenticatedDomain: "anthropic.com", codes: [], links })),
    ).toBe("handled");
    expect(await readyCode(device, wait)).toMatchObject({
      kind: "link",
      url: "https://anthropic.com/magic?token=synthetic",
    });
  });

  it("gives no link of a domain that is neither the site nor learned", async () => {
    const device = await enrollOwner();
    await register(device, { site: "claude.ai", kind: "link" });
    const links = [link("https://anthropic.com/magic?token=synthetic")];
    for (const authenticatedDomain of ["anthropic.com", "claude.ai"])
      // oxlint-disable-next-line no-await-in-loop -- each offer is checked on its own
      expect(await offer(device, mail({ authenticatedDomain, codes: [], links }))).toBe(
        "not_applicable",
      );
    const wait = { site: "claude.ai", senders: learned(["anthropic.com"]) };
    expect(linkHostFits("www.anthropic.com", wait)).toBe(true);
    expect(linkHostFits("claude.ai", wait)).toBe(true);
    // A learned sender that is not a registrable domain itself gives no link host.
    const sub = { site: "claude.ai", senders: learned(["mail.anthropic.com"]) };
    expect(linkHostFits("mail.anthropic.com", sub)).toBe(false);
    expect(linkHostFits("www.anthropic.com", sub)).toBe(false);
    expect(linkHostFits("anthropic.com.example", wait)).toBe(false);
    expect(linkHostFits("192.0.2.1", { ...wait, senders: learned(["192.0.2.1"]) })).toBe(false);
  });

  it.each([
    ["another site's link", ["https://notluma.com/verify"]],
    ["an http link", ["http://luma.com/verify"]],
    ["two links of the site", ["https://luma.com/a", "https://app.luma.com/b"]],
    ["a link with user info", ["https://user:secret@luma.com/verify"]],
    ["a link to an IP address", ["https://192.0.2.1/verify"]],
  ])("refuses %s", async (_, urls) => {
    const device = await enrollOwner();
    await register(device, { kind: "link" });
    expect(await offer(device, mail({ codes: [], links: urls.map(link) }))).toBe("not_applicable");
  });
});

describe("matching a code or a link (ADR 0092, delivery 8)", () => {
  const link = (url: string) => ({ url, host: URL.parse(url)?.hostname ?? "" });
  const verify = link("https://luma.com/auth/verify?token=synthetic");
  const wait: MatchedWait = {
    site: "luma.com",
    channel: "any",
    kind: "any",
    codeLength: null,
    since: 0,
    expires: Number.MAX_SAFE_INTEGER,
    senders: learned(),
  };

  it("gives an any wait the site's mail's code and link together", async () => {
    const device = await enrollOwner();
    const registered = await register(device, { kind: "any" });
    expect(await offer(device, mail({ links: [verify] }))).toBe("handled");
    expect(await readyCode(device, registered)).toMatchObject({
      kind: "any",
      value: "123456",
      url: "https://luma.com/auth/verify?token=synthetic",
      channel: "email",
      via: "site",
    });
  });

  it("gives the link alone, or the code alone, when the source holds one", () => {
    expect(matchOffer(wait, mail({ codes: [], links: [verify] }))).toEqual({
      kind: "any",
      value: null,
      url: "https://luma.com/auth/verify?token=synthetic",
      via: "site",
    });
    expect(matchOffer(wait, mail())).toEqual({
      kind: "any",
      value: "123456",
      url: null,
      via: "site",
    });
    expect(matchOffer(wait, mail({ codes: [], links: [] }))).toBeUndefined();
  });

  it("takes only a code from an SMS, and no link through the model check", () => {
    const text = "Your Luma code is 123456 https://luma.com/auth/verify?token=synthetic";
    expect(matchOffer(wait, sms(text, { links: [verify] }))).toEqual({
      kind: "any",
      value: "123456",
      url: null,
      via: "site",
    });
    const unknown = mail({ authenticatedDomain: "mailer.example", links: [verify] });
    expect(needsModelCheck(wait, unknown)).toBe(true);
    expect(matchOffer(wait, unknown, true)).toEqual({
      kind: "any",
      value: "123456",
      url: null,
      via: "model",
    });
    // A link alone from such mail never reaches the model.
    const linkOnly = mail({ authenticatedDomain: "mailer.example", codes: [], links: [verify] });
    expect(needsModelCheck(wait, linkOnly)).toBe(false);
    expect(matchOffer(wait, linkOnly, true)).toBeUndefined();
  });
});

describe("ambiguity, spoiling and receipts", () => {
  it("makes every matching wait ambiguous and answers their GETs at once", async () => {
    const device = await enrollOwner();
    const first = await register(device);
    const second = await register(device);
    const holding = api(device, `/v1/code-waits/${first.id}`);
    await held(device, first.id);
    expect(await offer(device, mail())).toBe("not_applicable");
    expect(await (await holding).json()).toEqual({ status: "ambiguous" });
    expect(await peek(device, second.id)).toEqual({ status: "ambiguous" });
    // A later source for them stays the person's too.
    expect(await offer(device, mail())).toBe("not_applicable");
  });

  it("spoils a wait that receives a second source", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    expect(await offer(device, mail())).toBe("handled");
    expect(await offer(device, mail({ codes: [{ value: "999999", display: "999999" }] }))).toBe(
      "handled",
    );
    expect(await peek(device, wait.id)).toEqual({ status: "spoiled" });
    // A further source for it is the person's, as for an ambiguous wait.
    expect(await offer(device, mail())).toBe("not_applicable");
    expect(await peek(device, wait.id)).toEqual({ status: "spoiled" });
  });

  it("gives one of two concurrent offers and spoils the wait with the other", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    const stub = codeWaitsOf(exports.CodeWaits, device.ownerId);
    const results = await Promise.all([
      stub.offer(mail()),
      stub.offer(mail({ codes: [{ value: "999999", display: "999999" }] })),
    ]);
    expect(results).toEqual(["handled", "handled"]);
    expect(await peek(device, wait.id)).toEqual({ status: "spoiled" });
  });

  it("spoils a held wait whose value cannot be sealed, without resetting the object", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    const stub = codeWaitsOf(exports.CodeWaits, device.ownerId);
    await runInDurableObject(stub, (_, state) => {
      state.storage.sql.exec("UPDATE waits SET public_key = '{}' WHERE id = ?", wait.id);
    });
    // Calls on one stub are delivered in order: the hold is listening before the offer.
    const holding = stub.hold(device.deviceId, wait.id);
    const source = mail();
    expect(await stub.offer(source)).toBe("not_applicable");
    // A reset object would have failed the held call.
    expect(await holding).toEqual({ status: "spoiled" });
    expect(await stub.receipt(source.operationId, source.requestSha256)).toBe("not_applicable");
  });

  it("answers a repeated offer with its stored result", async () => {
    const device = await enrollOwner();
    const waits = codeWaitsOf(exports.CodeWaits, device.ownerId);
    const source = mail();
    expect(await waits.receipt(source.operationId, source.requestSha256)).toBe("not_found");
    expect(await offer(device, source)).toBe("not_applicable");
    const wait = await register(device);
    // The same operation again is not matched against the wait that exists now.
    expect(await offer(device, source)).toBe("not_applicable");
    expect(await waits.receipt(source.operationId, source.requestSha256)).toBe("not_applicable");
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    const next = mail();
    expect(await offer(device, next)).toBe("handled");
    expect(await offer(device, next)).toBe("handled");
    expect(await peek(device, wait.id)).toMatchObject({ status: "ready" });
  });

  it("rejects a known operation with another request hash", async () => {
    const device = await enrollOwner();
    const waits = codeWaitsOf(exports.CodeWaits, device.ownerId);
    const source = mail();
    expect(await offer(device, source)).toBe("not_applicable");
    const wait = await register(device);
    const changed = { ...source, requestSha256: "b".repeat(64), receivedAt: soon() };
    expect(await offer(device, changed)).toBe("rejected");
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    expect(await waits.receipt(source.operationId, changed.requestSha256)).toBe("not_found");
    expect(await waits.receipt(source.operationId, source.requestSha256)).toBe("not_applicable");
  });
});

describe("storage and expiry", () => {
  it("stores only the encrypted value", async () => {
    const device = await enrollOwner();
    await register(device, { kind: "link" });
    await register(device, { site: "example.org" });
    const url = "https://luma.com/auth/verify?token=synthetic-secret";
    await offer(device, mail({ codes: [], links: [{ url, host: "luma.com" }] }));
    await offer(
      device,
      mail({ authenticatedDomain: "example.org", codes: [{ value: "731942", display: "731942" }] }),
    );
    const stored = await runInDurableObject(
      codeWaitsOf(exports.CodeWaits, device.ownerId),
      (_, state) => [
        ...state.storage.sql.exec("SELECT * FROM waits").toArray(),
        ...state.storage.sql.exec("SELECT * FROM receipts").toArray(),
      ],
    );
    const dump = JSON.stringify(stored);
    expect(dump).toContain("ciphertext");
    for (const clear of ["synthetic-secret", "731942", "person@example.com", "no-reply@luma.com"])
      expect(dump).not.toContain(clear);
  });

  it("answers expired after the wait's end and deletes it later", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    await offer(device, mail());
    const stub = codeWaitsOf(exports.CodeWaits, device.ownerId);
    const shift = (by: number) =>
      runInDurableObject(stub, (_, state) => {
        state.storage.sql.exec("UPDATE waits SET since = since - ?1, expires = expires - ?1", by);
        state.storage.sql.exec("UPDATE receipts SET created_at = created_at - ?", by);
      });
    await shift(11 * 60 * 1000);
    expect(await (await api(device, `/v1/code-waits/${wait.id}`)).json()).toEqual({
      status: "expired",
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const value = await runInDurableObject(
      stub,
      (_, state) => state.storage.sql.exec("SELECT value FROM waits").toArray()[0],
    );
    expect(value).toEqual({ value: null });
    await shift(8 * 24 * 60 * 60 * 1000);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect((await api(device, `/v1/code-waits/${wait.id}`)).status).toBe(404);
    const left = await runInDurableObject(stub, (_, state) =>
      state.storage.sql.exec("SELECT count(*) AS n FROM receipts").one(),
    );
    expect(left).toEqual({ n: 0 });
  });

  it("sets its alarm to the expiry, then to the hour the expired wait is kept", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    const stub = codeWaitsOf(exports.CodeWaits, device.ownerId);
    const alarm = () => runInDurableObject(stub, (_, state) => state.storage.getAlarm());
    expect(await alarm()).toBe(wait.expires);
    const shifted = 11 * 60 * 1000;
    await runInDurableObject(stub, (_, state) => {
      state.storage.sql.exec(
        "UPDATE waits SET since = since - ?1, expires = expires - ?1",
        shifted,
      );
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await alarm()).toBe(wait.expires - shifted + 60 * 60 * 1000);
  });

  it("round-trips a sealed value and refuses another wait's key", async () => {
    const key = await waitKey();
    const jwk = key.publicKey as { kty: "EC"; crv: "P-256"; x: string; y: string };
    const plain = {
      kind: "code",
      value: "123456",
      recipient: "person@example.com",
      sender: null,
      channel: "email",
      via: "site",
    } as const;
    const sealed = await sealValue(jwk, "wait-1", plain);
    expect(await openValue(key.privateKey, "wait-1", sealed)).toEqual(plain);
    await expect(openValue(key.privateKey, "wait-2", sealed)).rejects.toThrow();
    const other = await waitKey();
    await expect(openValue(other.privateKey, "wait-1", sealed)).rejects.toThrow();
  });
});
