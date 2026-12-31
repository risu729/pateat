import { fromBase64Url } from "@risu729/recludat-provider/webauthn";
import {
  CODE_SENT_GRACE_MS,
  MAX_CODE_WAIT_SENDERS,
  MAX_CODE_WAIT_TITLE,
  parseInstant,
  codeKeywordAllowed,
  codeWaitCandidateSchema,
  codeWaitCodeLengthSchema,
  codeWaitCreatedSchema,
  codeWaitKindSchema,
  codeWaitPlainValueSchema,
  codeWaitRemovedSchema,
  codeWaitRequestSchema,
  codeWaitSiteSchema,
  codeWaitStatusSchema,
  isCodeKeyword,
  type CodeWaitCandidate,
  type CodeWaitPlainValue,
  type CodeWaitRequest,
  type CodeWaitSenders,
  type LearnedCodeEntry,
  type LinkSender,
  type SealedCodeWaitValue,
} from "@pateat/contracts";
import { registrableSite } from "@pateat/contracts/site";
import * as v from "valibot";
import type { SessionItem } from "../passkeys/sign-ins";
import type { ServiceConnection } from "./runtime";
import { createServiceCall } from "./service-call";
import type { TransportFailure } from "./transport";

// The extension's side of a wait for a code or sign-in link sent to the person (ADR 0092,
// deliveries 3 and 4). A wait sends only the page's site and title, the site's learned
// senders from the synced settings and a public key made for it; the service gives back
// the code or link sealed to that key, with the address it was sent to, and this device
// compares that address with the item's username. Nothing here logs: the `sent-code`
// handler that uses it logs statuses and times only.

/**
 * This browser session's live waits, never their keys, so a worker that starts again removes
 * the waits a stopped worker left on the service (`removeLeftoverCodeWaits`), and with each
 * its site, channel and kind, so the person is told of a code that such a wait was given.
 */
export const CODE_WAITS_KEY = "session:pateat.code-waits.v1";
/** Recorded waits kept at most, oldest dropped first; the service holds eight per owner. */
const MAX_RECORDED_WAITS = 16;
const recordedSchema = v.pipe(
  v.array(
    v.strictObject({
      id: v.pipe(v.string(), v.uuid()),
      site: codeWaitSiteSchema,
      channel: v.picklist(["email", "sms", "any"]),
      kind: codeWaitKindSchema,
      /** Its value was handed to its login or page here, which may have typed it since. */
      read: v.optional(v.literal(true)),
    }),
  ),
  v.maxLength(MAX_RECORDED_WAITS),
);
type Recorded = v.InferOutput<typeof recordedSchema>[number];

const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;
/** Must equal the service's `INFO` in `services/api/src/code-waits/seal.ts`. */
const INFO = new TextEncoder().encode("pateat code-wait v1");

/**
 * The bound of one held `GET`: the service answers within 25 seconds, and Chrome stops a
 * worker whose `fetch()` has no response after 30.
 */
export const CODE_WAIT_HOLD_TIMEOUT_MS = 28_000;
/** The service's bound on one held `GET`: `CODE_WAIT_HOLD_MS` in its `code-waits/object.ts`. */
const SERVICE_HOLD_MS = 25_000;
/**
 * A `waiting` answer that came back sooner than this was not held: the runtime cut the
 * hold short, as when the service's object is overloaded. It does not show the service
 * is well, so it does not start the count of failures again.
 */
const EARLY_WAITING_MS = SERVICE_HOLD_MS / 2;
/** Failed requests in a row after which a wait gives up. */
export const MAX_CODE_WAIT_FAILURES = 5;
/**
 * How long past the service's `expires` this device still asks, for a clock that runs
 * ahead of the service's: the service answers `expired` itself at its own expiry.
 */
export const CODE_WAIT_CLOCK_SLACK_MS = 60_000;
/**
 * The pause before each retry after the first, which is immediate. Nothing signals that
 * the network or the service is back, so without it the bounded attempts would all be
 * spent within milliseconds of a brief drop, such as a network change. It is a bound on
 * how fast attempts are spent, not a wait for the page or the code: the abort signal
 * ends it at once, and every answer the service gives is acted on immediately.
 */
const RETRY_PAUSE_MS = [0, 500, 1_000, 2_000];

/**
 * The `GET`s one wait may send in all: two for each 25-second hold its time allows, from
 * registration to its expiry and the clock slack, and the failures. Early `waiting`
 * answers, alone or between failures, would otherwise be asked again without pause until
 * the expiry; past the budget the wait ends `too-many-requests`.
 */
const requestBudget = (lifetimeMs: number) =>
  2 * Math.ceil(Math.max(0, lifetimeMs) / SERVICE_HOLD_MS) + MAX_CODE_WAIT_FAILURES;

export type CodeWaitKind = CodeWaitRequest["kind"];
export type CodeWaitChannel = CodeWaitRequest["channel"];

/** A registered wait. The key that opens its value is kept beside it, in memory only. */
export type CodeWaitHandle = {
  readonly id: string;
  /** The service's time, in milliseconds since the epoch, when the wait ends. */
  readonly expires: number;
  readonly site: string;
  readonly channel: CodeWaitChannel;
  readonly kind: CodeWaitKind;
};

/** A wait that a stopped worker left, as far as its record tells. */
export type LeftoverCodeWait = Pick<CodeWaitHandle, "site" | "channel" | "kind">;

export type CodeWaitRegistration =
  | { kind: "registered"; handle: CodeWaitHandle }
  /**
   * No wait was asked for: no paired service, a page without a registrable domain (an IP
   * address, `localhost` or a bare public suffix), or a request the contract refuses.
   */
  | { kind: "unavailable"; reason: "not-connected" | "no-site" | "bad-request" }
  /** The service no longer accepts this device's credential. */
  | { kind: "rejected" }
  /**
   * `rate-limited` also covers the owner's limit of live waits. `connection-unreadable`:
   * the saved service connection could not be read, unlike `not-connected`, where there
   * is none.
   */
  | { kind: "failed"; error: TransportFailure | "refused" | "connection-unreadable" };

/** What the wait brought: a code or link with its source, or why there is none. */
export type CodeWaitResult =
  | CodeWaitPlainValue
  /**
   * `ambiguous`: two logins waited for the same source. `spoiled`: a second source came
   * for a wait that held one. `expired`: the wait's time ran out. `gone`: the service
   * holds no such wait, as after `ackCodeWait` or `removeCodeWait`. `stopped`: the signal
   * aborted.
   */
  | { status: "ambiguous" | "spoiled" | "expired" | "gone" | "stopped" }
  /**
   * `unreadable`: a value the wait's key does not open, that is not a code or link, or
   * whose kind, or channel for a wait not on `any`, is not the wait's. `lost`: this worker
   * holds no key for the wait, because the worker stopped and started again since it
   * registered the wait (the key lived only in its memory), or because the wait already
   * ended here (acknowledged, removed or `gone`); the caller removes it.
   * `too-many-requests`: the wait spent its budget of requests (`requestBudget`).
   */
  | {
      status: "failed";
      error: TransportFailure | "rejected" | "unreadable" | "lost" | "too-many-requests";
    };

type Secret = {
  connection: ServiceConnection;
  privateKey: CryptoKey;
  kind: CodeWaitKind;
  channel: CodeWaitChannel;
  /** The `GET`s the wait may still send. */
  requests: number;
  /** The number of the last candidate change the service gave (`CodeWaitCandidateSeen`). */
  seen: number;
};

/**
 * Told of the wait's candidate as it changes (ADR 0092 amendment of 2026-12-24): a link to the
 * site from mail of another domain, for the person to say whether it is opened, or undefined
 * once the service withdrew it or it could not be read. The wait goes on either way.
 */
export type CodeWaitCandidateSeen = (candidate: CodeWaitCandidate | undefined) => void;

/** Whether the network is up, and a wait for it to come back. */
type Network = {
  onLine(): boolean;
  /** Resolves on the `online` event, the signal's abort or after `ms`, the bound. */
  online(signal: AbortSignal | undefined, ms: number): Promise<void>;
};

/** Each 401 code that means the service no longer accepts this credential. */
const REJECTED_CODES = new Set(["unauthorized", "device_revoked", "device_expired"]);
const errorSchema = v.object({ error: v.string() });
const rejected = (response: { status: number; body: unknown }) => {
  const parsed = v.safeParse(errorSchema, response.body);
  return response.status === 401 && parsed.success && REJECTED_CODES.has(parsed.output.error);
};

/** A pause that the signal, or `event` on the worker's global scope, ends early. */
function pause(ms: number, signal: AbortSignal | undefined, event?: "online"): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      if (event) globalThis.removeEventListener(event, done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
    if (event) globalThis.addEventListener(event, done, { once: true });
  });
}

const browserNetwork: Network = {
  onLine: () => globalThis.navigator?.onLine !== false,
  online: (signal, ms) => pause(ms, signal, "online"),
};

/** A title cut to the contract's length, without half of a surrogate pair at its end. */
function cutTitle(title: string): string {
  const cut = title.slice(0, MAX_CODE_WAIT_TITLE);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd8_00 && last <= 0xdb_ff ? cut.slice(0, -1) : cut;
}

/**
 * The recorded waits in `storage.session`; changes run one at a time, and a storage
 * failure only loses the record, as the service forgets every wait at its expiry anyway.
 */
function recordedWaits(storage: SessionItem) {
  let queue: Promise<unknown> = Promise.resolve();
  const read = async (): Promise<Recorded[]> => {
    const parsed = v.safeParse(recordedSchema, await storage.getValue());
    return parsed.success ? parsed.output : [];
  };
  const update = (change: (waits: Recorded[]) => Recorded[]) => {
    const write = async () => {
      const waits = change(await read()).slice(-MAX_RECORDED_WAITS);
      await storage.setValue(waits.length ? waits : null);
    };
    queue = queue.then(write).catch(() => undefined);
    return queue;
  };
  return {
    list: () => {
      const next = queue.then(read).catch(() => [] as Recorded[]);
      queue = next;
      return next;
    },
    add: ({ id, site, channel, kind }: CodeWaitHandle) =>
      update((waits) => [...waits.filter((other) => other.id !== id), { id, site, channel, kind }]),
    remove: (gone: readonly string[]) =>
      update((waits) => waits.filter(({ id }) => !gone.includes(id))),
    /** Keeps the record of a wait whose value is handed over, for its removal alone. */
    read: (id: string) =>
      update((waits) => waits.map((wait) => (wait.id === id ? { ...wait, read: true } : wait))),
  };
}

/**
 * The senders and keywords learned for `site` in the owner's synced `codeSenders` (ADR
 * 0092, Learned senders and keywords), as a wait sends them: each channel's newest learned
 * first, at most `MAX_CODE_WAIT_SENDERS` senders and as many keywords each. A stored keyword
 * the rule of what is learned no longer takes (`codeKeywordAllowed`), as one a later stop
 * list names, is left out rather than refused, and stays in the list.
 */
export function learnedCodeWaitSenders(
  codeSenders: readonly LearnedCodeEntry[] | undefined,
  site: string,
): CodeWaitSenders {
  const newestFirst = (codeSenders ?? [])
    .filter((entry) => entry.site === site)
    .toSorted((left, right) => {
      const [a, b] = [parseInstant(left.learnedAt) ?? -1n, parseInstant(right.learnedAt) ?? -1n];
      return a === b ? 0 : a > b ? -1 : 1;
    });
  const of = (channel: "email" | "sms", keywords: boolean) =>
    newestFirst
      .filter(
        (entry) =>
          entry.channel === channel &&
          isCodeKeyword(entry) === keywords &&
          (!isCodeKeyword(entry) || codeKeywordAllowed(entry.keyword)),
      )
      .map((entry) => (isCodeKeyword(entry) ? entry.keyword : entry.sender))
      .slice(0, MAX_CODE_WAIT_SENDERS);
  const keywords = { email: of("email", true), sms: of("sms", true) };
  return {
    email: of("email", false),
    sms: of("sms", false),
    ...(keywords.email.length || keywords.sms.length ? { keywords } : {}),
  };
}

/**
 * The mail domains whose links the person chose to always open for `site` (`linkSenders`, ADR
 * 0092 amendment of 2026-12-24), as a wait sends them: the newest choices, at most
 * `MAX_CODE_WAIT_SENDERS`. One left out is asked about again.
 */
export function chosenLinkDomains(
  linkSenders: readonly LinkSender[] | undefined,
  site: string,
): string[] {
  const added = (entry: LinkSender) => parseInstant(entry.addedAt) ?? -1n;
  return (linkSenders ?? [])
    .filter((entry) => entry.site === site)
    .toSorted((left, right) => {
      const [a, b] = [added(left), added(right)];
      return a === b ? 0 : a > b ? -1 : 1;
    })
    .map((entry) => entry.domain)
    .slice(0, MAX_CODE_WAIT_SENDERS);
}

/** An email address as `recipientFits` compares it: one `@` with something on each side. */
const ADDRESS = /^[^\s@]+@[^\s@]+$/u;
/** A `To` header of one address after a display name, which holds no `@`. */
const NAMED_ADDRESS = /^[^@<>]*<(?<address>[^\s@<>]+@[^\s@<>]+)>$/u;

/**
 * Opens a value sealed by the service's `sealValue`: ECDH of the wait's private key with
 * the ephemeral `epk`, HKDF-SHA-256 (salt: the wait ID, info: `pateat code-wait v1`) to an
 * AES-256-GCM key. Undefined when it does not open or is not of `schema`.
 */
async function openSealed<Schema extends v.GenericSchema>(
  schema: Schema,
  privateKey: CryptoKey,
  waitId: string,
  sealed: SealedCodeWaitValue,
): Promise<v.InferOutput<Schema> | undefined> {
  const iv = fromBase64Url(sealed.iv);
  const ciphertext = fromBase64Url(sealed.ciphertext);
  if (!iv || !ciphertext) return undefined;
  try {
    const { kty, crv, x, y } = sealed.epk;
    const ephemeral = await crypto.subtle.importKey("jwk", { kty, crv, x, y }, ECDH, false, []);
    const shared = await crypto.subtle.deriveBits(
      { name: "ECDH", public: ephemeral },
      privateKey,
      256,
    );
    const material = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode(waitId), info: INFO },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as Uint8Array<ArrayBuffer> },
      key,
      ciphertext as Uint8Array<ArrayBuffer>,
    );
    const parsed = v.safeParse(
      schema,
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain)),
    );
    return parsed.success ? parsed.output : undefined;
  } catch {
    return undefined;
  }
}

/** Opens a wait's code or link (`openSealed`), never a candidate. */
export const openCodeWaitValue = (
  privateKey: CryptoKey,
  waitId: string,
  sealed: SealedCodeWaitValue,
): Promise<CodeWaitPlainValue | undefined> =>
  openSealed(codeWaitPlainValueSchema, privateKey, waitId, sealed);

/**
 * Whether the address a code was sent to is the item's username, compared after trimming
 * and ignoring case, without a display name before it. `fits`: the same address. `differs`: two different email addresses;
 * the `sent-code` handler then types nothing. `unknown`: they cannot be compared, because
 * the source has no recipient, the recipient is not an email address (such as an SMS's
 * number) or the username is not one (such as a handle or a phone number); the caller
 * decides for it.
 */
export function recipientFits(
  recipient: string | null | undefined,
  username: string,
): "fits" | "differs" | "unknown" {
  const header = recipient?.trim().toLowerCase() ?? "";
  const sent = NAMED_ADDRESS.exec(header)?.groups?.["address"] ?? header;
  const name = username.trim().toLowerCase();
  if (!ADDRESS.test(sent) || !ADDRESS.test(name)) return "unknown";
  return sent === name ? "fits" : "differs";
}

/**
 * Registers, holds, acknowledges and removes waits on the paired service. Each wait has
 * its own P-256 ECDH key, made here and never stored: the private key cannot be exported
 * and lives only in this worker's memory, so a wait whose worker stopped cannot be opened
 * (`lost`). Only each live wait's ID is recorded in `storage.session`, for
 * `removeLeftoverCodeWaits` at the next worker start.
 */
export function createCodeWaits(options: {
  service: { connection(): Promise<ServiceConnection | undefined> };
  /** The live waits' IDs (`CODE_WAITS_KEY`). */
  storage: SessionItem;
  fetch?: typeof fetch;
  now?: () => number;
  /** Keeps the worker up until the work settles, as for a model call. */
  keepAlive?: <T>(work: Promise<T>) => Promise<T>;
  /** Replaces the pause between retries, for tests. */
  pause?: (ms: number, signal: AbortSignal | undefined) => Promise<void>;
  /** Replaces `navigator.onLine` and the `online` event, for tests. */
  network?: Network;
}) {
  const call = createServiceCall({
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  const now = options.now ?? Date.now;
  const pauseFor = options.pause ?? pause;
  const keepAlive = options.keepAlive ?? (<T>(work: Promise<T>) => work);
  const network = options.network ?? browserNetwork;
  // By ID, so a handle that was copied, as through a message, still finds its key.
  const secrets = new Map<string, Secret>();
  const recorded = recordedWaits(options.storage);
  const authorization = (connection: ServiceConnection) => ({
    Authorization: `Bearer ${connection.credential}`,
  });
  const path = (id: string) => `/v1/code-waits/${encodeURIComponent(id)}`;
  /** The connection to end a wait with; none when there is no usable one. */
  const usable = async (connection?: ServiceConnection) => {
    const current = connection ?? (await options.service.connection().catch(() => undefined));
    return current && !current.rejected ? current : undefined;
  };
  /**
   * Sends `DELETE` or `ack`: `answered` when the service answered, so the record can go, and
   * `given` when its `DELETE` said the wait held a code or link it had given it.
   */
  const send = async (connection: ServiceConnection, id: string, ack: boolean) => {
    const response = await call(connection.origin, ack ? `${path(id)}/ack` : path(id), {
      method: ack ? "POST" : "DELETE",
      headers: authorization(connection),
    }).catch(() => undefined);
    const answered = response !== undefined && !("failed" in response) && response.status < 500;
    const removed =
      !ack && answered && response.status === 200
        ? v.safeParse(codeWaitRemovedSchema, response.body)
        : undefined;
    return { answered, given: removed?.success === true && removed.output.given };
  };

  async function registerCodeWait(wait: {
    /** The login page's origin. */
    origin: string;
    title: string;
    channel: CodeWaitChannel;
    kind: CodeWaitKind;
    /** The code input's length; one outside the contract's range is left out. */
    codeLength?: number;
    /** The names of the page's choices, of a `choice` wait alone. */
    choices?: string[];
    /**
     * When the page that says its code was sent was requested, by this device's clock: a code
     * that came since then is taken too, within `CODE_SENT_GRACE_MS`.
     */
    sentSince?: number;
    /**
     * The site's learned senders, from `learnedCodeWaitSenders`; without them only the
     * site's own mail and SMS that name it match.
     */
    senders?: CodeWaitSenders;
  }): Promise<CodeWaitRegistration> {
    const site = registrableSite(wait.origin);
    // The contract's check refuses an IP address, `localhost` and a bare suffix.
    if (!site || !v.is(codeWaitSiteSchema, site)) return { kind: "unavailable", reason: "no-site" };
    let connection: ServiceConnection | undefined;
    try {
      connection = await options.service.connection();
    } catch {
      return { kind: "failed", error: "connection-unreadable" };
    }
    if (!connection || connection.rejected) return { kind: "unavailable", reason: "not-connected" };
    const keys = (await crypto.subtle.generateKey(ECDH, false, ["deriveBits"])) as CryptoKeyPair;
    const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", keys.publicKey);
    const codeLength =
      wait.kind === "code" && v.is(codeWaitCodeLengthSchema, wait.codeLength)
        ? wait.codeLength
        : undefined;
    const sentWithinMs =
      wait.sentSince === undefined
        ? 0
        : Math.min(Math.floor(now() - wait.sentSince), CODE_SENT_GRACE_MS);
    const request = v.safeParse(codeWaitRequestSchema, {
      site,
      title: cutTitle(wait.title),
      channel: wait.channel,
      kind: wait.kind,
      ...(codeLength === undefined ? {} : { codeLength }),
      ...(wait.choices ? { choices: wait.choices } : {}),
      ...(sentWithinMs > 0 ? { sentWithinMs } : {}),
      publicKey: { kty, crv, x, y },
      ...(wait.senders ? { senders: wait.senders } : {}),
    });
    if (!request.success) return { kind: "unavailable", reason: "bad-request" };
    const response = await call(connection.origin, "/v1/code-waits", {
      method: "POST",
      headers: { ...authorization(connection), "Content-Type": "application/json" },
      body: JSON.stringify(request.output),
    });
    if ("failed" in response) return { kind: "failed", error: response.failed };
    if (response.status === 201) {
      const created = v.safeParse(codeWaitCreatedSchema, response.body);
      if (!created.success) return { kind: "failed", error: "unexpected-response" };
      const handle: CodeWaitHandle = {
        id: created.output.id,
        expires: created.output.expires,
        site,
        channel: request.output.channel,
        kind: request.output.kind,
      };
      secrets.set(handle.id, {
        connection,
        privateKey: keys.privateKey,
        kind: handle.kind,
        channel: handle.channel,
        requests: requestBudget(handle.expires + CODE_WAIT_CLOCK_SLACK_MS - now()),
        seen: 0,
      });
      await recorded.add(handle);
      return { kind: "registered", handle };
    }
    if (rejected(response)) return { kind: "rejected" };
    if (response.status === 429) return { kind: "failed", error: "rate-limited" };
    if (response.status === 400) return { kind: "failed", error: "refused" };
    return { kind: "failed", error: "unexpected-response" };
  }

  /**
   * Holds the wait's `GET` until it reports something. `waiting`, the service's answer at
   * its 25-second bound, is asked again at once: the held request is the signal, and each
   * request only stays under Chrome's 30 seconds. A network failure or a 5xx is retried up
   * to `MAX_CODE_WAIT_FAILURES` in a row; only a `waiting` the service held for at least
   * `EARLY_WAITING_MS` starts that count again. While `navigator.onLine` is false no
   * request is sent: the wait waits for the `online` event, bounded by the signal and the
   * expiry, and spends no attempt. A `waiting` answer that brings the wait's candidate, or
   * its withdrawal, is told to `onCandidate`, and the wait is held again. The wait sends at
   * most `requestBudget` requests in all.
   * The wait is left on the service: the caller acknowledges or removes it, as it does
   * after `lost`.
   */
  function awaitCodeWait(
    handle: CodeWaitHandle,
    { signal, onCandidate }: { signal?: AbortSignal; onCandidate?: CodeWaitCandidateSeen } = {},
  ): Promise<CodeWaitResult> {
    const secret = secrets.get(handle.id);
    if (!secret) return Promise.resolve({ status: "failed", error: "lost" });
    const { connection, privateKey } = secret;
    const hold = async (): Promise<CodeWaitResult> => {
      let failures = 0;
      for (;;) {
        if (signal?.aborted) return { status: "stopped" };
        const left = handle.expires + CODE_WAIT_CLOCK_SLACK_MS - now();
        if (left <= 0) return { status: "expired" };
        if (!network.onLine()) {
          // oxlint-disable-next-line no-await-in-loop -- the loop checks again once online
          await network.online(signal, left);
          continue;
        }
        if (secret.requests <= 0) return { status: "failed", error: "too-many-requests" };
        secret.requests -= 1;
        const sentAt = now();
        // oxlint-disable-next-line no-await-in-loop -- one held request at a time
        const response = await call(
          connection.origin,
          secret.seen ? `${path(handle.id)}?seen=${secret.seen}` : path(handle.id),
          { method: "GET", headers: authorization(connection) },
          { timeout: CODE_WAIT_HOLD_TIMEOUT_MS, ...(signal ? { signal } : {}) },
        );
        if (signal?.aborted) return { status: "stopped" };
        if ("failed" in response || response.status >= 500) {
          failures += 1;
          if (failures >= MAX_CODE_WAIT_FAILURES)
            return {
              status: "failed",
              error: "failed" in response ? response.failed : "unexpected-response",
            };
          // oxlint-disable-next-line no-await-in-loop -- see RETRY_PAUSE_MS
          await pauseFor(RETRY_PAUSE_MS[failures - 1] ?? 0, signal);
          continue;
        }
        if (response.status === 404) {
          secrets.delete(handle.id);
          // oxlint-disable-next-line no-await-in-loop -- the loop ends here
          await recorded.remove([handle.id]);
          return { status: "gone" };
        }
        if (rejected(response)) return { status: "failed", error: "rejected" };
        if (response.status === 429) return { status: "failed", error: "rate-limited" };
        const answer = v.safeParse(codeWaitStatusSchema, response.body);
        if (response.status !== 200 || !answer.success)
          return { status: "failed", error: "unexpected-response" };
        const status = answer.output;
        if (status.status === "waiting") {
          if (now() - sentAt >= EARLY_WAITING_MS) failures = 0;
          const { candidate } = status;
          if (candidate && candidate.seq > secret.seen) {
            secret.seen = candidate.seq;
            const opened =
              candidate.value &&
              // oxlint-disable-next-line no-await-in-loop -- one change of the wait at a time
              (await openSealed(codeWaitCandidateSchema, privateKey, handle.id, candidate.value));
            if (signal?.aborted) return { status: "stopped" };
            onCandidate?.(opened ?? undefined);
          }
          continue;
        }
        if (status.status !== "ready") return { status: status.status };
        // oxlint-disable-next-line no-await-in-loop -- the loop ends here
        const value = await openCodeWaitValue(privateKey, handle.id, status.value);
        const fits =
          value?.kind === secret.kind &&
          (secret.channel === "any" || value.channel === secret.channel);
        if (!fits) return { status: "failed", error: "unreadable" };
        // oxlint-disable-next-line no-await-in-loop -- the loop ends here
        await recorded.read(handle.id);
        return value;
      }
    };
    return keepAlive(hold());
  }

  /**
   * Ends the wait on the service and forgets its key first, so nothing it brings later can
   * be opened; never throws. Without the key, as after a worker restart, no value of the
   * wait was opened here, so it is removed (`DELETE`) rather than acknowledged. Best
   * effort: the service forgets the wait at its expiry anyway. Its record stays only while
   * the service could not be reached, for `removeLeftoverCodeWaits`. True when the service
   * said, removing it, that the wait held a code or link it had given it, which nothing
   * here read.
   */
  async function end(handle: CodeWaitHandle, ack: boolean): Promise<boolean> {
    const secret = secrets.get(handle.id);
    secrets.delete(handle.id);
    const connection = await usable(secret?.connection);
    const { answered, given } = connection
      ? await send(connection, handle.id, ack && !!secret)
      : { answered: true, given: false };
    if (answered) await recorded.remove([handle.id]);
    return given;
  }

  /**
   * Removes the waits recorded in `storage.session` whose keys this worker does not hold:
   * those a stopped worker left, which nothing can open any more. Called when the worker
   * starts; never throws. A record goes once the service answered, or when there is no
   * usable connection to send with (none paired, rejected or unreadable). Gives those that
   * the service had given a code or link nothing here read, which the person is then told of
   * as `removeCodeWait`'s caller does, since fumi does not notify them of it. One that was
   * read is never told of: whether the stopped worker typed it is not known.
   */
  async function removeLeftoverCodeWaits(): Promise<LeftoverCodeWait[]> {
    const leftover = (await recorded.list()).filter(({ id }) => !secrets.has(id));
    if (!leftover.length) return [];
    const connection = await usable();
    const answers = await Promise.all(
      leftover.map(async ({ id }) =>
        connection ? send(connection, id, false) : { answered: true, given: false },
      ),
    );
    await recorded.remove(
      leftover.filter((_, index) => answers[index]!.answered).map(({ id }) => id),
    );
    return leftover
      .filter(({ read }, index) => answers[index]!.given && !read)
      .map(({ site, channel, kind }) => ({ site, channel, kind }));
  }

  return {
    registerCodeWait,
    awaitCodeWait,
    /** Tells the service the value arrived, so it forgets it with the wait. */
    ackCodeWait: async (handle: CodeWaitHandle): Promise<void> => {
      await end(handle, true);
    },
    /**
     * Removes the wait when its login ends without using a value, or after `lost`: true
     * when the service had given it a code or link, as one that came while the held
     * request was stopped, which the person is then told of (ADR 0092).
     */
    removeCodeWait: (handle: CodeWaitHandle) => end(handle, false),
    removeLeftoverCodeWaits,
  };
}

export type CodeWaits = ReturnType<typeof createCodeWaits>;
