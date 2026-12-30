import * as v from "valibot";
import { moneySignsSchema } from "../page/money-signs";

/** Window message channel between the MAIN-world wrapper and the isolated relay. */
export const PAGE_CHANNEL = "pateat.passkey.v1";
/**
 * MAIN-world backstop: the wrapper delegates once the relay has been silent this long. The relay
 * repeats its acknowledgement every `RELAY_HEARTBEAT_MS` while the background still works, so a
 * chooser window can keep the request open without the page learning that one is shown.
 */
export const PAGE_TIMEOUT_MS = 15_000;
/** How often the relay repeats its acknowledgement while a request is pending. */
export const RELAY_HEARTBEAT_MS = 5_000;
/** Without an acknowledgement from the isolated relay, the wrapper delegates after this. */
export const RELAY_ACK_TIMEOUT_MS = 1_000;
/** Background budget for credential lookup and signing before delegating to the browser. */
export const RUNTIME_TIMEOUT_MS = 10_000;
/** Longest a chooser window keeps a request open (ADR 0021). */
export const CHOOSER_MAX_WAIT_MS = 120_000;
/** The chooser opens only with at least this much of its wait left. */
export const CHOOSER_MIN_REMAINING_MS = 5_000;
/** A caller's shorter `timeout` is raised to this, as Chrome raises it for its own UI. */
export const CHOOSER_MIN_WAIT_MS = 10_000;
/**
 * The wrapper's absolute limit, past the longest chooser wait plus a signing budget, even while
 * the relay answers. A `conditional` request has none: it waits for a login of the page
 * while the relay answers (ADR 0034).
 */
export const PAGE_MAX_WAIT_MS = CHOOSER_MAX_WAIT_MS + PAGE_TIMEOUT_MS;
/**
 * The wrapper's absolute limit for a `create` request, which the background only checks
 * within its lookup budget and never shows a window for.
 */
export const PAGE_CREATE_MAX_WAIT_MS = PAGE_TIMEOUT_MS;
/**
 * Upper bound on a serialized snapshot. A maximal valid snapshot with registered transport
 * names is about 110,000 characters; a larger one is handed on.
 */
export const MAX_REQUEST_CHARACTERS = 131_072;
/** Upper bound on a request's path; a longer one is not relayed. */
export const MAX_PATH_CHARACTERS = 2_048;
/** Upper bound on the address a page shows (an email address is at most 320). */
export const MAX_ACCOUNT_CHARACTERS = 320;

const operationId = v.pipe(v.string(), v.uuid());
const base64Url = (maximum: number) =>
  v.pipe(v.string(), v.maxLength(maximum), v.regex(/^[A-Za-z0-9_-]*$/u));

export const assertionSchema = v.strictObject({
  credentialId: base64Url(1400),
  clientDataJSON: base64Url(8192),
  authenticatorData: base64Url(64),
  signature: base64Url(128),
  userHandle: v.nullable(base64Url(96)),
});

export const pageRequestSchema = v.variant("type", [
  v.strictObject({
    channel: v.literal(PAGE_CHANNEL),
    type: v.literal("get"),
    id: operationId,
    request: v.unknown(),
    /** The page's path as a conditional request was made; the relay checks its size. */
    path: v.optional(v.unknown()),
  }),
  /** A `create` request whose `excludeCredentials` the background checks (ADR 0007). */
  v.strictObject({
    channel: v.literal(PAGE_CHANNEL),
    type: v.literal("create"),
    id: operationId,
    request: v.unknown(),
  }),
  v.strictObject({ channel: v.literal(PAGE_CHANNEL), type: v.literal("cancel"), id: operationId }),
  /**
   * The page asked for a passkey with a request the wrapper leaves to the browser unread, so
   * a login never takes the page for one that asked for none (ADR 0034 amendment of
   * 2026-12-25). It names nothing and gets no answer.
   */
  v.strictObject({ channel: v.literal(PAGE_CHANNEL), type: v.literal("asked") }),
]);

export const runtimeResultSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("assertion"), assertion: assertionSchema }),
  v.strictObject({ kind: v.literal("delegate"), reason: v.pipe(v.string(), v.maxLength(64)) }),
  v.strictObject({ kind: v.literal("cancelled") }),
  /**
   * The chooser window's wait ran out; the request fails as the browser's prompt would. The
   * page sees the same NotAllowedError as for a dismissed or timed-out browser prompt, but its
   * timing, at the site's `timeout` capped at 2 minutes, hints that Pateat's window was shown
   * (ADR 0021; the owner chose this over handing the request to the browser).
   */
  v.strictObject({ kind: v.literal("not-allowed") }),
  /**
   * A `conditional` request Pateat neither answers nor hands on: a Pateat login of the
   * page signed in, so the page keeps waiting, as a conditional request may (ADR 0034).
   */
  v.strictObject({ kind: v.literal("withheld") }),
]);
export type RuntimeResult = v.InferOutput<typeof runtimeResultSchema>;

/**
 * The outcome the relay posts to the page. Every page listener can read it, so it never says why
 * Pateat delegated: a reason such as `no-credential` or `ambiguous-credential` would tell the site
 * whether a vault is connected and how many of its passkeys that vault holds.
 */
export const pageResultSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("assertion"), assertion: assertionSchema }),
  v.strictObject({ kind: v.literal("delegate") }),
  v.strictObject({ kind: v.literal("cancelled") }),
  v.strictObject({ kind: v.literal("not-allowed") }),
  v.strictObject({ kind: v.literal("withheld") }),
  /**
   * A `create` request Pateat refuses: a `conditional` one that lists a passkey of the vault
   * right after a Pateat sign-in in the tab. The page sees Chrome's NotAllowedError (ADR 0007).
   */
  v.strictObject({ kind: v.literal("decline") }),
]);
export type PageResult = v.InferOutput<typeof pageResultSchema>;

/** Relay replies the MAIN-world wrapper accepts: an acknowledgement, then one result. */
export const pageReplySchema = v.variant("type", [
  v.strictObject({ channel: v.literal(PAGE_CHANNEL), type: v.literal("ack"), id: operationId }),
  v.strictObject({
    channel: v.literal(PAGE_CHANNEL),
    type: v.literal("result"),
    id: operationId,
    result: pageResultSchema,
  }),
]);

export const runtimeMessageSchema = v.variant("type", [
  v.strictObject({
    version: v.literal(1),
    type: v.literal("passkey.get"),
    operationId,
    request: v.unknown(),
    userActivation: v.boolean(),
    /** The document was visible and focused, so a chooser window may open for it. */
    focused: v.boolean(),
    /**
     * The page's path as a conditional request was made, which stands in for its autofill
     * field; the login runtime checks it is a path (ADR 0034 amendment of 2026-11-17).
     */
    path: v.optional(v.pipe(v.string(), v.maxLength(MAX_PATH_CHARACTERS))),
    /**
     * What the isolated world read of the top page as a request outside conditional
     * mediation came: its path, and what it says of money (`moneySigns`). They help decide
     * whether a passkey asked again after the login is answered, or one asked while the login
     * still answers, on a page after a press (ADR 0035 amendment of 2026-12-30).
     */
    page: v.optional(
      v.strictObject({
        path: v.pipe(v.string(), v.maxLength(MAX_PATH_CHARACTERS)),
        signs: moneySignsSchema,
      }),
    ),
    /**
     * The one unmasked email address the top page's form and headings showed as the
     * person clicked, the document's first one found, sent again with its later clicks;
     * compared with the matching items' usernames in the background only (ADR 0028
     * amendment of 2026-11-17).
     */
    account: v.optional(v.pipe(v.string(), v.minLength(3), v.maxLength(MAX_ACCOUNT_CHARACTERS))),
  }),
  v.strictObject({ version: v.literal(1), type: v.literal("passkey.cancel"), operationId }),
  /** The page asked for a passkey, and the request goes to the browser unread (`asked`). */
  v.strictObject({ version: v.literal(1), type: v.literal("passkey.asked") }),
]);

/** A bridged `navigator.credentials.create` request, which the background only checks. */
export const createMessageSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("passkey.create"),
  operationId,
  request: v.unknown(),
});

/** The background's answer to a `create` request: refuse it, or hand it on with why. */
export const createResultSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("decline") }),
  v.strictObject({ kind: v.literal("delegate"), reason: v.pipe(v.string(), v.maxLength(64)) }),
]);
export type CreateResult = v.InferOutput<typeof createResultSchema>;
