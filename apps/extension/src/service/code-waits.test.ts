import {
  createDefaultSettings,
  localSettingsSchema,
  type CodeSender,
  type CodeWaitCandidate,
  type CodeWaitPlainValue,
} from "@pateat/contracts";
import * as v from "valibot";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sealValue } from "../../../../services/api/src/code-waits/seal";
import type { SessionItem } from "../passkeys/sign-ins";
import {
  CODE_WAIT_CLOCK_SLACK_MS,
  CODE_WAIT_HOLD_TIMEOUT_MS,
  MAX_CODE_WAIT_FAILURES,
  chosenLinkDomains,
  createCodeWaits,
  learnedCodeWaitSenders,
  recipientFits,
  type CodeWaitHandle,
} from "./code-waits";

// Each service call's options, as `awaitCodeWait` passes them.
const callOptions = vi.hoisted(() => [] as unknown[]);
vi.mock("./service-call", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./service-call")>();
  return {
    createServiceCall: (options: Parameters<typeof actual.createServiceCall>[0]) => {
      const call = actual.createServiceCall(options);
      return (...args: Parameters<typeof call>) => {
        callOptions.push(args[3]);
        return call(...args);
      };
    },
  };
});

afterEach(() => {
  callOptions.length = 0;
  vi.restoreAllMocks();
});

// ADR 0092 delivery 3, against a fake service; no request leaves the test. Values are
// sealed by the service's own `sealValue`.

const ORIGIN = "https://pateat.example.com";
const CREDENTIAL = `pateat_device_${"C".repeat(43)}`;
const WAIT_ID = "00000000-0000-4000-8000-000000000001";
const EXPIRES = 1_800_000_000_000;
const connection = {
  origin: ORIGIN,
  deviceId: "synthetic-device",
  credential: CREDENTIAL,
  rejected: false,
};

/**
 * An answer to a request: `heldMs` moves the fake clock on as a held request would, and
 * `text` is a body that is not JSON.
 */
type Answer = { status: number; body?: unknown; heldMs?: number; text?: string } | Error;
type Request = { url: string; method: string; body: unknown; signal: AbortSignal | undefined };

/** A `waiting` answer the service held for its 25-second bound. */
const HELD_WAITING = { status: 200, body: { status: "waiting" }, heldMs: 25_000 } as const;
/** A `waiting` answer that came back at once, as from an overloaded object. */
const EARLY_WAITING = { status: 200, body: { status: "waiting" } } as const;

/** A fake `storage.session` value. */
function sessionStorage(): SessionItem & { value: unknown } {
  const item = {
    value: null as unknown,
    getValue: async () => item.value,
    setValue: async (value: unknown) => {
      item.value = value;
    },
  };
  return item;
}

/**
 * A fake service: each `answer` call queues the next answer to a request; `POST
 * /v1/code-waits` answers 201 with the wait unless one is queued. `hold` makes the next
 * `GET` answer only once `release` is called, as a held request does, and its promise
 * resolves when that request arrives.
 */
function setup(
  options: {
    start?: number;
    paired?: boolean;
    connection?: () => Promise<typeof connection | undefined>;
    storage?: ReturnType<typeof sessionStorage>;
    realPause?: boolean;
    onLine?: () => boolean;
  } = {},
) {
  const requests: Request[] = [];
  const answers: Answer[] = [];
  const clock = { now: options.start ?? EXPIRES - 60_000 };
  let publicKey: { kty: "EC"; crv: "P-256"; x: string; y: string } | undefined;
  let releaseHeld: ((answer: Answer) => void) | undefined;
  let heldArrived: (() => void) | undefined;
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    requests.push({ url, method: init?.method ?? "GET", body, signal: init?.signal ?? undefined });
    if (init?.method === "POST" && url.endsWith("/v1/code-waits")) {
      publicKey = (body as { publicKey: typeof publicKey }).publicKey;
      if (!answers.length) return json(201, { id: WAIT_ID, expires: EXPIRES }, url);
    }
    let answer: Answer;
    if (heldArrived) {
      const arrived = heldArrived;
      heldArrived = undefined;
      answer = await new Promise<Answer>((resolve, reject) => {
        releaseHeld = resolve;
        init?.signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
        arrived();
      });
    } else answer = answers.shift() ?? EARLY_WAITING;
    if (answer instanceof Error) throw answer;
    clock.now += answer.heldMs ?? 0;
    return answer.text === undefined
      ? json(answer.status, answer.body, url)
      : raw(answer.status, answer.text, url);
  });
  const pauses: number[] = [];
  const onlineWaits: number[] = [];
  let kept = 0;
  const keepAlive = <T>(work: Promise<T>) => {
    kept += 1;
    return work;
  };
  const storage = options.storage ?? sessionStorage();
  const waits = createCodeWaits({
    service: {
      connection:
        options.connection ?? (async () => (options.paired === false ? undefined : connection)),
    },
    storage,
    fetch,
    now: () => clock.now,
    keepAlive,
    ...(options.realPause
      ? {}
      : {
          pause: async (ms: number) => {
            pauses.push(ms);
          },
        }),
    network: {
      onLine: options.onLine ?? (() => true),
      online: async (_signal, ms) => {
        onlineWaits.push(ms);
      },
    },
  });
  return {
    waits,
    fetch,
    requests,
    pauses,
    onlineWaits,
    storage,
    clock,
    kept: () => kept,
    answer: (...next: Answer[]) => answers.push(...next),
    hold: () =>
      new Promise<void>((resolve) => {
        heldArrived = resolve;
      }),
    release: (answer: Answer) => releaseHeld?.(answer),
    seal: (value: CodeWaitPlainValue | CodeWaitCandidate) => sealValue(publicKey!, WAIT_ID, value),
    gets: () => requests.filter((request) => request.method === "GET"),
  };
}

function json(status: number, body: unknown, url: string) {
  return raw(status, body === undefined ? null : JSON.stringify(body), url, body !== undefined);
}

function raw(status: number, text: string | null, url: string, isJson = false) {
  const response = new Response(text, {
    status,
    headers: isJson ? { "Content-Type": "application/json" } : { "Content-Type": "text/html" },
  });
  Object.defineProperty(response, "url", { value: url });
  return response;
}

const wait = {
  origin: "https://login.luma.com",
  title: "Luma - Sign in",
  channel: "email",
} as const;

async function registered(
  fixture: ReturnType<typeof setup>,
  overrides: Partial<Parameters<typeof fixture.waits.registerCodeWait>[0]> = {},
): Promise<CodeWaitHandle> {
  const result = await fixture.waits.registerCodeWait({
    ...wait,
    kind: "code",
    codeLength: 6,
    ...overrides,
  });
  if (result.kind !== "registered") throw new Error(`not registered: ${JSON.stringify(result)}`);
  fixture.requests.length = 0;
  return result.handle;
}

describe("registerCodeWait", () => {
  it("sends only the site, title, channel, kind, code length and the wait's public key", async () => {
    const fixture = setup();
    const result = await fixture.waits.registerCodeWait({ ...wait, kind: "code", codeLength: 6 });
    expect(result).toEqual({
      kind: "registered",
      handle: { id: WAIT_ID, expires: EXPIRES, site: "luma.com", channel: "email", kind: "code" },
    });
    const [url, init] = fixture.fetch.mock.calls[0]!;
    expect(url).toBe(`${ORIGIN}/v1/code-waits`);
    expect(init).toMatchObject({
      method: "POST",
      headers: { Authorization: `Bearer ${CREDENTIAL}`, "Content-Type": "application/json" },
      credentials: "omit",
      redirect: "error",
    });
    const body = fixture.requests[0]!.body as Record<string, unknown>;
    expect(Object.keys(body).toSorted()).toEqual(
      ["channel", "codeLength", "kind", "publicKey", "site", "title"].toSorted(),
    );
    expect(body).toMatchObject({ site: "luma.com", title: "Luma - Sign in", codeLength: 6 });
    // Only the public half: no `d`, `ext` or `key_ops`.
    expect(Object.keys(body["publicKey"] as object).toSorted()).toEqual(["crv", "kty", "x", "y"]);
    // Only the wait's ID is recorded, never its key.
    expect(fixture.storage.value).toEqual([{ id: WAIT_ID }]);
  });

  it("makes a key whose private half cannot be exported", async () => {
    const generateKey = vi.spyOn(crypto.subtle, "generateKey");
    const fixture = setup();
    await registered(fixture);
    expect(generateKey).toHaveBeenCalledOnce();
    expect(generateKey.mock.calls[0]).toEqual([
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"],
    ]);
  });

  it("cuts a title without leaving half of a surrogate pair", async () => {
    const fixture = setup();
    await fixture.waits.registerCodeWait({
      ...wait,
      title: `${"T".repeat(299)}😀 and more`,
      kind: "link",
    });
    expect((fixture.requests[0]!.body as { title: string }).title).toBe("T".repeat(299));
  });

  it("keeps each name under a private suffix its own site and cuts a long title", async () => {
    const fixture = setup();
    await fixture.waits.registerCodeWait({
      origin: "https://foo.vercel.app",
      title: "T".repeat(400),
      channel: "any",
      kind: "link",
      codeLength: 6,
    });
    const body = fixture.requests[0]!.body as Record<string, unknown>;
    expect(body["site"]).toBe("foo.vercel.app");
    expect((body["title"] as string).length).toBe(300);
    // A link wait takes no code length.
    expect(body).not.toHaveProperty("codeLength");
  });

  it.each([3, 11, 6.5])("leaves out a code length of %s", async (codeLength) => {
    const fixture = setup();
    await fixture.waits.registerCodeWait({ ...wait, kind: "code", codeLength });
    expect(fixture.requests[0]!.body).not.toHaveProperty("codeLength");
  });

  it("sends the site's learned senders as the wait's senders (delivery 4)", async () => {
    const fixture = setup();
    const senders = { email: ["mail.luma.com"], sms: ["LUMA"] };
    await registered(fixture, { senders });
    const fixtureBody = fixture.fetch.mock.calls[0]![1]!.body as string;
    expect(JSON.parse(fixtureBody)).toMatchObject({ site: "luma.com", senders });
  });

  it("asks for no wait with senders the contract refuses", async () => {
    const fixture = setup();
    const senders = { email: ["Mail.Luma.com"], sms: [] };
    expect(await fixture.waits.registerCodeWait({ ...wait, kind: "code", senders })).toEqual({
      kind: "unavailable",
      reason: "bad-request",
    });
    expect(fixture.fetch).not.toHaveBeenCalled();
  });

  it.each(["https://192.0.2.1", "http://localhost:8080", "https://[::1]", "not a url"])(
    "asks for no wait on %s",
    async (origin) => {
      const fixture = setup();
      expect(await fixture.waits.registerCodeWait({ ...wait, origin, kind: "code" })).toEqual({
        kind: "unavailable",
        reason: "no-site",
      });
      expect(fixture.fetch).not.toHaveBeenCalled();
    },
  );

  it("reports a connection that cannot be read apart from none", async () => {
    const fixture = setup({
      connection: async () => {
        throw new Error("storage");
      },
    });
    expect(await fixture.waits.registerCodeWait({ ...wait, kind: "code" })).toEqual({
      kind: "failed",
      error: "connection-unreadable",
    });
    expect(fixture.fetch).not.toHaveBeenCalled();
  });

  it("asks for no wait without a paired service", async () => {
    const fixture = setup({ paired: false });
    expect(await fixture.waits.registerCodeWait({ ...wait, kind: "code" })).toEqual({
      kind: "unavailable",
      reason: "not-connected",
    });
    expect(fixture.fetch).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: 401, body: { error: "device_revoked" } }, { kind: "rejected" }],
    [
      { status: 429, body: { error: "code_wait_limit" } },
      { kind: "failed", error: "rate-limited" },
    ],
    [
      { status: 400, body: { error: "bad_request" } },
      { kind: "failed", error: "refused" },
    ],
    [
      { status: 201, body: { id: "x", expires: 1 } },
      { kind: "failed", error: "unexpected-response" },
    ],
    [new TypeError("offline"), { kind: "failed", error: "unreachable" }],
  ])("reads %j as %j", async (answer, expected) => {
    const fixture = setup();
    fixture.answer(answer);
    expect(await fixture.waits.registerCodeWait({ ...wait, kind: "code" })).toEqual(expected);
  });
});

describe("learnedCodeWaitSenders", () => {
  const learned = (
    site: string,
    channel: "email" | "sms",
    sender: string,
    minute: number,
  ): CodeSender =>
    ({
      site,
      channel,
      sender,
      learnedAt: new Date(Date.UTC(2026, 11, 11, 6, minute)).toISOString(),
    }) as CodeSender;

  it("picks the site's senders of each channel, newest learned first", () => {
    const list = [
      learned("luma.com", "email", "old.example", 1),
      learned("luma.com", "sms", "LUMA", 2),
      learned("other.example", "email", "other.example", 9),
      learned("luma.com", "email", "new.example", 5),
    ];
    expect(learnedCodeWaitSenders(list, "luma.com")).toEqual({
      email: ["new.example", "old.example"],
      sms: ["LUMA"],
    });
    expect(learnedCodeWaitSenders(undefined, "luma.com")).toEqual({ email: [], sms: [] });
  });

  it("sends the site's keywords of each channel apart from its senders, newest first", () => {
    const keyword = (site: string, channel: "email" | "sms", word: string, minute: number) =>
      ({
        site,
        channel,
        keyword: word,
        learnedAt: new Date(Date.UTC(2026, 11, 11, 6, minute)).toISOString(),
      }) as const;
    const list = [
      learned("luma.com", "sms", "LUMA", 1),
      keyword("luma.com", "sms", "Luma Old", 2),
      keyword("luma.com", "email", "Luma Mail", 3),
      keyword("other.example", "sms", "Other", 4),
      keyword("luma.com", "sms", "Luma New", 5),
    ];
    expect(learnedCodeWaitSenders(list, "luma.com")).toEqual({
      email: [],
      sms: ["LUMA"],
      keywords: { email: ["Luma Mail"], sms: ["Luma New", "Luma Old"] },
    });
    const many = Array.from({ length: 25 }, (_, minute) =>
      keyword("luma.com", "email", `Word${minute}`, minute),
    );
    const { keywords } = learnedCodeWaitSenders(many, "luma.com");
    expect(keywords?.email).toHaveLength(20);
    expect(keywords?.email[0]).toBe("Word24");
  });

  it("leaves out a synced keyword no longer learned, which the list still holds", () => {
    const list = [
      { site: "luma.com", channel: "sms", keyword: "Your", learnedAt: "2026-12-11T06:00:00.000Z" },
      {
        site: "luma.com",
        channel: "sms",
        keyword: "lumapay",
        learnedAt: "2026-12-11T06:01:00.000Z",
      },
      { site: "luma.com", channel: "sms", keyword: "Luma", learnedAt: "2026-12-11T06:02:00.000Z" },
    ] as const;
    // A stop-listed or lower-case word still parses: the list is read by shape alone.
    expect(v.is(localSettingsSchema, { ...createDefaultSettings(), codeSenders: list })).toBe(true);
    expect(learnedCodeWaitSenders(list, "luma.com")).toEqual({
      email: [],
      sms: [],
      keywords: { email: [], sms: ["Luma"] },
    });
    expect(learnedCodeWaitSenders(list.slice(0, 2), "luma.com")).toEqual({ email: [], sms: [] });
  });

  it("sends at most 20 of each channel, the newest", () => {
    const list = Array.from({ length: 25 }, (_, minute) =>
      learned("luma.com", "sms", `S${minute}`, minute),
    );
    const { sms } = learnedCodeWaitSenders(list, "luma.com");
    expect(sms).toHaveLength(20);
    expect(sms[0]).toBe("S24");
    expect(sms).not.toContain("S4");
  });
});

describe("awaitCodeWait", () => {
  it("asks again at once after waiting, and opens the code the service sealed", async () => {
    const fixture = setup();
    const handle = await registered(fixture);
    const value = {
      kind: "code",
      value: "123456",
      recipient: "person@example.com",
      sender: "no-reply@luma.com",
      channel: "email",
      via: "site",
    } as const;
    fixture.answer(
      { status: 200, body: { status: "waiting" } },
      { status: 200, body: { status: "waiting" } },
      { status: 200, body: { status: "ready", value: await fixture.seal(value) } },
    );
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual(value);
    const gets = fixture.gets();
    expect(gets.map((request) => request.url)).toEqual(
      Array.from({ length: 3 }, () => `${ORIGIN}/v1/code-waits/${WAIT_ID}`),
    );
    expect(fixture.pauses).toEqual([]);
    expect(fixture.kept()).toBe(1);
    expect(fixture.fetch.mock.calls.at(-1)![1]).toMatchObject({
      method: "GET",
      headers: { Authorization: `Bearer ${CREDENTIAL}` },
    });
    // Each held request is bounded below Chrome's 30 seconds.
    expect(callOptions.at(-1)).toMatchObject({ timeout: CODE_WAIT_HOLD_TIMEOUT_MS });
  });

  it("finds the key of a handle copied through a message", async () => {
    const fixture = setup();
    const handle = structuredClone(await registered(fixture));
    const value = {
      kind: "code",
      value: "123456",
      recipient: null,
      sender: null,
      channel: "email",
      via: "site",
    } as const;
    fixture.answer({ status: 200, body: { status: "ready", value: await fixture.seal(value) } });
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual(value);
  });

  it("reports lost for a wait whose key this worker does not hold", async () => {
    const storage = sessionStorage();
    const handle = await registered(setup({ storage }));
    // The worker stopped and started again: a new instance, the same session storage.
    const fixture = setup({ storage });
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({
      status: "failed",
      error: "lost",
    });
    expect(fixture.gets()).toHaveLength(0);
  });

  it.each([
    ["a link for a code wait", { kind: "link", url: "https://luma.com/x" }, "email"],
    ["an SMS for an email wait", { kind: "code", value: "123456" }, "sms"],
  ] as const)("reports %s as unreadable", async (_, part, channel) => {
    const fixture = setup();
    const handle = await registered(fixture);
    const sealed = await fixture.seal({
      ...part,
      recipient: null,
      sender: null,
      channel,
      via: "site",
    });
    fixture.answer({ status: 200, body: { status: "ready", value: sealed } });
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({
      status: "failed",
      error: "unreadable",
    });
  });

  it("takes a value of either channel for a wait on any", async () => {
    const fixture = setup();
    const result = await fixture.waits.registerCodeWait({ ...wait, channel: "any", kind: "code" });
    if (result.kind !== "registered") throw new Error("not registered");
    const value = {
      kind: "code",
      value: "1234",
      recipient: null,
      sender: null,
      via: "learned",
    } as const;
    fixture.answer({
      status: 200,
      body: { status: "ready", value: await fixture.seal({ ...value, channel: "sms" }) },
    });
    expect(await fixture.waits.awaitCodeWait(result.handle)).toEqual({ ...value, channel: "sms" });
  });

  it("opens a sign-in link", async () => {
    const fixture = setup();
    const handle = await registered(fixture, { kind: "link", channel: "sms" });
    const value = {
      kind: "link",
      url: "https://luma.com/auth/verify?token=synthetic",
      recipient: null,
      sender: null,
      channel: "sms",
      via: "site",
    } as const;
    fixture.answer({ status: 200, body: { status: "ready", value: await fixture.seal(value) } });
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual(value);
  });

  it("reports a value sealed to another wait as unreadable", async () => {
    const fixture = setup();
    const handle = await registered(fixture);
    const other = setup();
    await registered(other);
    const sealed = await other.seal({
      kind: "code",
      value: "1",
      recipient: null,
      sender: null,
      channel: "email",
      via: "site",
    });
    fixture.answer({ status: 200, body: { status: "ready", value: sealed } });
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({
      status: "failed",
      error: "unreadable",
    });
  });

  it.each(["ambiguous", "spoiled", "expired"] as const)("ends on %s", async (status) => {
    const fixture = setup();
    const handle = await registered(fixture);
    fixture.answer({ status: 200, body: { status } });
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({ status });
    expect(fixture.gets()).toHaveLength(1);
  });

  it("ends as gone on a 404 and asks nothing more for the handle", async () => {
    const fixture = setup();
    const handle = await registered(fixture);
    fixture.answer({ status: 404, body: { error: "not_found" } });
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({ status: "gone" });
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({
      status: "failed",
      error: "lost",
    });
    expect(fixture.gets()).toHaveLength(1);
    expect(fixture.storage.value).toBeNull();
  });

  it.each([
    [{ status: 401, body: { error: "device_expired" } }, "rejected"],
    [{ status: 401, body: { error: "something_new" } }, "unexpected-response"],
    [{ status: 429 }, "rate-limited"],
    [{ status: 200, body: { status: "done" } }, "unexpected-response"],
  ])("gives up on %j", async (answer, error) => {
    const fixture = setup();
    const handle = await registered(fixture);
    fixture.answer(answer);
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({ status: "failed", error });
  });

  it("stops past the service's expiry and the clock slack without asking", async () => {
    const fixture = setup({ start: EXPIRES + CODE_WAIT_CLOCK_SLACK_MS });
    const handle = await registered(fixture);
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({ status: "expired" });
    expect(fixture.gets()).toHaveLength(0);
  });

  it("aborts the held request and asks nothing more", async () => {
    const fixture = setup();
    const handle = await registered(fixture);
    const controller = new AbortController();
    const arrived = fixture.hold();
    const result = fixture.waits.awaitCodeWait(handle, { signal: controller.signal });
    await arrived;
    const held = fixture.gets()[0]!;
    controller.abort();
    expect(await result).toEqual({ status: "stopped" });
    expect(held.signal?.aborted).toBe(true);
    expect(fixture.gets()).toHaveLength(1);
  });

  it("asks nothing with a signal already aborted", async () => {
    const fixture = setup();
    const handle = await registered(fixture);
    const result = await fixture.waits.awaitCodeWait(handle, { signal: AbortSignal.abort() });
    expect(result).toEqual({ status: "stopped" });
    expect(fixture.gets()).toHaveLength(0);
  });

  it("bounds each held request below Chrome's 30 seconds", () => {
    expect(CODE_WAIT_HOLD_TIMEOUT_MS).toBeGreaterThan(25_000);
    expect(CODE_WAIT_HOLD_TIMEOUT_MS).toBeLessThan(30_000);
  });

  it("ends a real pause between retries on abort", async () => {
    const fixture = setup({ realPause: true });
    const handle = await registered(fixture);
    const controller = new AbortController();
    // The first retry goes at once; the second waits 500 ms, during which the signal aborts.
    let pausing: (() => void) | undefined;
    const paused = new Promise<void>((resolve) => {
      pausing = resolve;
    });
    const setTimer = globalThis.setTimeout;
    const timers = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      ...args: Parameters<typeof setTimeout>
    ) => {
      if (args[1] === 500) pausing?.();
      return setTimer(...args);
    }) as typeof setTimeout);
    const cleared = vi.spyOn(globalThis, "clearTimeout");
    fixture.answer(new TypeError("offline"), new TypeError("offline"));
    const result = fixture.waits.awaitCodeWait(handle, { signal: controller.signal });
    await paused;
    const pauseTimer = timers.mock.results.find((_, index) => timers.mock.calls[index]![1] === 500);
    controller.abort();
    expect(await result).toEqual({ status: "stopped" });
    expect(fixture.gets()).toHaveLength(2);
    expect(cleared).toHaveBeenCalledWith(pauseTimer!.value);
  });

  it("retries a failure at once, then after short pauses, and goes on after a held answer", async () => {
    const fixture = setup();
    const handle = await registered(fixture);
    fixture.answer(
      new TypeError("offline"),
      { status: 503, body: { error: "unavailable" } },
      HELD_WAITING,
      new TypeError("offline"),
      { status: 200, body: { status: "spoiled" } },
    );
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({ status: "spoiled" });
    expect(fixture.gets()).toHaveLength(5);
    // The count starts again after the held waiting answer.
    expect(fixture.pauses).toEqual([0, 500, 0]);
  });

  it("keeps counting failures across waiting answers that came back at once", async () => {
    const fixture = setup();
    const handle = await registered(fixture);
    fixture.answer(
      ...Array.from({ length: MAX_CODE_WAIT_FAILURES }, () => [
        { status: 503 },
        EARLY_WAITING,
      ]).flat(),
    );
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({
      status: "failed",
      error: "unexpected-response",
    });
    expect(fixture.gets()).toHaveLength(2 * MAX_CODE_WAIT_FAILURES - 1);
    expect(fixture.pauses).toEqual([0, 500, 1_000, 2_000]);
  });

  it("ends a run of waiting answers that came back at once at the wait's budget", async () => {
    const fixture = setup();
    const handle = await registered(fixture);
    // Every unqueued answer is an early `waiting`. The wait was registered with two minutes
    // left before its expiry and the clock slack: five 25-second holds.
    const result = await fixture.waits.awaitCodeWait(handle);
    expect(result).toEqual({ status: "failed", error: "too-many-requests" });
    expect(fixture.gets()).toHaveLength(2 * 5 + MAX_CODE_WAIT_FAILURES);
    // The budget is the wait's, not each call's.
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual(result);
    expect(fixture.gets()).toHaveLength(2 * 5 + MAX_CODE_WAIT_FAILURES);
  });

  it("retries a 200 whose body is not JSON as a failure", async () => {
    const fixture = setup();
    const handle = await registered(fixture);
    fixture.answer(
      ...Array.from({ length: MAX_CODE_WAIT_FAILURES }, () => ({ status: 200, text: "<html>" })),
    );
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({
      status: "failed",
      error: "unexpected-response",
    });
    expect(fixture.gets()).toHaveLength(MAX_CODE_WAIT_FAILURES);
  });

  it("waits for the network while offline without spending attempts", async () => {
    // The fake `online` resolves at once; the network is back after two such waits.
    const fixture: ReturnType<typeof setup> = setup({
      onLine: () => fixture.onlineWaits.length >= 2,
    });
    const handle = await registered(fixture);
    fixture.answer({ status: 200, body: { status: "expired" } });
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({ status: "expired" });
    expect(fixture.gets()).toHaveLength(1);
    expect(fixture.pauses).toEqual([]);
    // Bounded by the wait's expiry and the clock slack.
    expect(fixture.onlineWaits).toEqual([
      60_000 + CODE_WAIT_CLOCK_SLACK_MS,
      60_000 + CODE_WAIT_CLOCK_SLACK_MS,
    ]);
  });

  it("gives up after the bounded number of failures in a row", async () => {
    const fixture = setup();
    const handle = await registered(fixture);
    fixture.answer(
      ...Array.from({ length: MAX_CODE_WAIT_FAILURES - 1 }, () => new TypeError("offline")),
      { status: 502 },
    );
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({
      status: "failed",
      error: "unexpected-response",
    });
    expect(fixture.gets()).toHaveLength(MAX_CODE_WAIT_FAILURES);
    expect(fixture.pauses).toHaveLength(MAX_CODE_WAIT_FAILURES - 1);
  });
});

describe("ackCodeWait and removeCodeWait", () => {
  it.each([
    ["ackCodeWait", "POST", `/v1/code-waits/${WAIT_ID}/ack`],
    ["removeCodeWait", "DELETE", `/v1/code-waits/${WAIT_ID}`],
  ] as const)("%s sends %s once and forgets the wait's key", async (name, method, path) => {
    const fixture = setup();
    const handle = await registered(fixture);
    fixture.answer(method === "DELETE" ? { status: 200, body: { given: false } } : { status: 204 });
    await fixture.waits[name](handle);
    expect(fixture.requests).toMatchObject([{ method, url: `${ORIGIN}${path}` }]);
    expect(fixture.fetch.mock.calls.at(-1)![1]!.headers).toEqual({
      Authorization: `Bearer ${CREDENTIAL}`,
    });
    expect(fixture.storage.value).toBeNull();
    // The key is gone: the wait can no longer be held, and ending it again removes it.
    expect(await fixture.waits.awaitCodeWait(handle)).toEqual({
      status: "failed",
      error: "lost",
    });
    fixture.answer({ status: 404 }, { status: 404 });
    await fixture.waits.ackCodeWait(handle);
    await fixture.waits.removeCodeWait(handle);
    expect(fixture.requests.slice(1)).toMatchObject([
      { method: "DELETE", url: `${ORIGIN}/v1/code-waits/${WAIT_ID}` },
      { method: "DELETE", url: `${ORIGIN}/v1/code-waits/${WAIT_ID}` },
    ]);
  });

  it("removes rather than acknowledges a wait this worker holds no key for", async () => {
    const storage = sessionStorage();
    const handle = await registered(setup({ storage }));
    const fixture = setup({ storage });
    fixture.answer({ status: 204 });
    await fixture.waits.ackCodeWait(handle);
    expect(fixture.requests).toMatchObject([
      { method: "DELETE", url: `${ORIGIN}/v1/code-waits/${WAIT_ID}` },
    ]);
    expect(storage.value).toBeNull();
  });

  it.each([
    [new TypeError("offline"), [{ id: WAIT_ID }]],
    [{ status: 404, body: { error: "not_found" } }, null],
    [{ status: 500 }, [{ id: WAIT_ID }]],
  ])("never throws on %j and keeps the record only when unanswered", async (answer, kept) => {
    const fixture = setup();
    const handle = await registered(fixture);
    const again = await registered(fixture);
    fixture.answer(answer, answer);
    await expect(fixture.waits.ackCodeWait(handle)).resolves.toBeUndefined();
    await expect(fixture.waits.removeCodeWait(again)).resolves.toBe(false);
    expect(fixture.requests).toHaveLength(2);
    expect(fixture.storage.value).toEqual(kept);
  });

  it.each([
    [{ status: 200, body: { given: true } }, true],
    [{ status: 200, body: { given: false } }, false],
    [{ status: 200, body: { given: "yes" } }, false],
    [{ status: 204 }, false],
  ])(
    "removeCodeWait says whether the service had given the wait a value: %j",
    async (answer, given) => {
      const fixture = setup();
      const handle = await registered(fixture);
      fixture.answer(answer);
      expect(await fixture.waits.removeCodeWait(handle)).toBe(given);
      expect(fixture.storage.value).toBeNull();
    },
  );
});

describe("removeLeftoverCodeWaits", () => {
  it("removes the waits a stopped worker left and keeps this worker's own", async () => {
    const storage = sessionStorage();
    const stopped = setup({ storage });
    await registered(stopped);
    const fixture = setup({ storage });
    const own = "00000000-0000-4000-8000-000000000002";
    fixture.answer({ status: 201, body: { id: own, expires: EXPIRES } });
    await registered(fixture);
    expect(storage.value).toEqual([{ id: WAIT_ID }, { id: own }]);
    fixture.answer({ status: 204 });
    await fixture.waits.removeLeftoverCodeWaits();
    expect(fixture.requests).toMatchObject([
      { method: "DELETE", url: `${ORIGIN}/v1/code-waits/${WAIT_ID}` },
    ]);
    expect(storage.value).toEqual([{ id: own }]);
  });

  it("asks nothing without leftovers and keeps one the service did not answer for", async () => {
    const storage = sessionStorage();
    const connections = vi.fn(async () => connection);
    const fixture = setup({ storage, connection: connections });
    await fixture.waits.removeLeftoverCodeWaits();
    expect(connections).not.toHaveBeenCalled();
    storage.value = [{ id: WAIT_ID }];
    fixture.answer(new TypeError("offline"));
    await fixture.waits.removeLeftoverCodeWaits();
    expect(fixture.requests).toHaveLength(1);
    expect(storage.value).toEqual([{ id: WAIT_ID }]);
  });

  it("forgets leftovers when no service is paired any more", async () => {
    const storage = sessionStorage();
    storage.value = [{ id: WAIT_ID }];
    const fixture = setup({ storage, paired: false });
    await fixture.waits.removeLeftoverCodeWaits();
    expect(fixture.fetch).not.toHaveBeenCalled();
    expect(storage.value).toBeNull();
  });
});

describe("recipientFits", () => {
  it.each([
    ["person@example.com", "person@example.com", "fits"],
    [" Person@Example.com ", "person@example.COM", "fits"],
    ["other@example.com", "person@example.com", "differs"],
    // A `To` header with a display name; one of several addresses is not compared.
    ["Person Name <Person@example.com>", "person@example.com", "fits"],
    ['"Name, Person" <person@example.com>', "person@example.com", "fits"],
    ["<person@example.com>", "person@example.com", "fits"],
    ["Person <other@example.com>", "person@example.com", "differs"],
    ["other@example.com, Person <person@example.com>", "person@example.com", "unknown"],
    ["person@example.com, other@example.com", "person@example.com", "unknown"],
    // A username that is not an email address, such as a handle or a number.
    ["person@example.com", "person", "unknown"],
    ["person@example.com", "+819012345678", "unknown"],
    // A recipient that is not an email address, such as an SMS's number.
    ["+819012345678", "+819012345678", "unknown"],
    ["+81 90-1234-5678", "person@example.com", "unknown"],
    [null, "person@example.com", "unknown"],
    ["", "", "unknown"],
    ["  ", " ", "unknown"],
  ] as const)("%j against %j: %s", (recipient, username, fits) => {
    expect(recipientFits(recipient, username)).toBe(fits);
  });
});

// A link to the site from mail of another domain (ADR 0092 amendment of 2026-12-24).
describe("a wait's candidate", () => {
  const candidate: CodeWaitCandidate = {
    kind: "candidate",
    url: "https://luma.com/magic-link#synthetic-token",
    recipient: "person@example.com",
    domain: "mail.sender.example",
  };
  const waiting = (seq: number, value: unknown) =>
    ({ status: 200, body: { status: "waiting", candidate: { seq, value } } }) as const;

  it("is told as it changes, while the wait goes on for its own link", async () => {
    const fixture = setup();
    const handle = await registered(fixture, { kind: "link" });
    const own = {
      kind: "link",
      url: "https://luma.com/own",
      recipient: null,
      sender: "luma.com",
      channel: "email",
      via: "site",
    } as const;
    fixture.answer(waiting(1, await fixture.seal(candidate)), HELD_WAITING, waiting(2, null), {
      status: 200,
      body: { status: "ready", value: await fixture.seal(own) },
    });
    const seen: (CodeWaitCandidate | undefined)[] = [];
    const result = await fixture.waits.awaitCodeWait(handle, {
      onCandidate: (value) => seen.push(value && { ...value }),
    });
    expect(seen).toEqual([candidate, undefined]);
    expect(result).toEqual(own);
    // Each request says which change it saw last, so the service holds it for the next.
    expect(fixture.gets().map((request) => new URL(request.url).search)).toEqual([
      "",
      "?seen=1",
      "?seen=1",
      "?seen=2",
    ]);
  });

  it("leaves requests for the wait's whole time however often the service may change it", async () => {
    const fixture = setup({ start: EXPIRES - 600_000 });
    const handle = await registered(fixture, { kind: "link" });
    // `MAX_CANDIDATE_CHANGES` of the service, one withdrawal past it and the last one, each
    // answered at once, then holds of 25 seconds until the wait's expiry.
    const value = await fixture.seal(candidate);
    const changes = Array.from({ length: 12 }, (_, index) => waiting(index + 1, value));
    const holds = Array.from({ length: 24 }, () => HELD_WAITING);
    fixture.answer(...changes, ...holds, { status: 200, body: { status: "expired" } });
    const onCandidate = vi.fn();
    const result = await fixture.waits.awaitCodeWait(handle, { onCandidate });
    expect(result).toEqual({ status: "expired" });
    expect(onCandidate).toHaveBeenCalledTimes(12);
    expect(fixture.gets()).toHaveLength(37);
  });

  it("is never read as the wait's link, nor a link as a candidate", async () => {
    const fixture = setup();
    const handle = await registered(fixture, { kind: "link" });
    const link = {
      kind: "link",
      url: "https://luma.com/own",
      recipient: null,
      sender: "luma.com",
      channel: "email",
      via: "site",
    } as const;
    fixture.answer(waiting(1, await fixture.seal(link)), {
      status: 200,
      body: { status: "ready", value: await fixture.seal(candidate) },
    });
    const onCandidate = vi.fn();
    expect(await fixture.waits.awaitCodeWait(handle, { onCandidate })).toEqual({
      status: "failed",
      error: "unreadable",
    });
    expect(onCandidate.mock.calls).toEqual([[undefined]]);
  });

  it("names the site's newest always-open domains alone", () => {
    const entry = (site: string, domain: string, minute: number) => ({
      site,
      domain,
      addedAt: new Date(Date.UTC(2026, 11, 24, 6, minute)).toISOString(),
    });
    const many = Array.from({ length: 25 }, (_, index) =>
      entry("luma.com", `s${index}.example`, index),
    );
    const domains = chosenLinkDomains(
      [entry("other.example", "x.example", 59), ...many],
      "luma.com",
    );
    expect(domains).toHaveLength(20);
    expect(domains[0]).toBe("s24.example");
    expect(domains).not.toContain("x.example");
    expect(chosenLinkDomains(undefined, "luma.com")).toEqual([]);
  });
});
