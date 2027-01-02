import * as v from "valibot";
import {
  CODE_VALUE,
  MAX_OFFER_CODES,
  MAX_OFFER_FIELD,
  MAX_OFFER_LINKS,
  MAX_OFFER_TEXT,
  type CodeOffer,
} from "../code-waits/offer";
import { FUMI_PLUGIN_ID } from "./manifest";

// fumi's owner offer protocol (`fumi-offer-v1`, fumi's docs/routing-dispatch.md and
// src/plugin-offer.ts at 810c11a), as Pateat's `FumiOffer` takes it (ADR 0092 delivery 5),
// and the same protocol without `requestSha256`, `manifestSha256`, `attempt` and the token
// (risu729/fumi#814; ADR 0092, amendment of 2027-01-02). Each of those is optional on its
// own, since an offer fumi stored before its deploy is sent again unchanged after it.
// fumi sends an owner request with exactly the fields its protocol lists, and an `input`
// with exactly the manifest's `offerInputFields` (fumi's ADR 0015: the manifest is the only
// grant); no extra field is ever expected, so every object is strict and a
// request without one of the fields Pateat requests is refused as malformed. Only where
// fumi's ADR 0014 does not say a field is always sent is its absence taken: a missing
// `authenticatedDomain` is `null`, as fumi gives for mail whose From domain Cloudflare did
// not authenticate, and missing `signIn.codes` or `signIn.links` are empty.

const hex64 = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/u));
const field = v.pipe(v.string(), v.maxLength(MAX_OFFER_FIELD));

/** fumi's `signIn` field (fumi ADR 0014): the extracted code and the sign-in links. */
const signInSchema = v.strictObject({
  codes: v.optional(
    v.pipe(
      v.array(
        v.strictObject({
          value: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
          display: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
        }),
      ),
      v.maxLength(MAX_OFFER_CODES),
    ),
    () => [],
  ),
  links: v.optional(
    v.pipe(
      v.array(
        v.strictObject({
          url: v.pipe(v.string(), v.maxLength(2048)),
          host: v.pipe(v.string(), v.minLength(1), v.maxLength(253)),
        }),
      ),
      v.maxLength(MAX_OFFER_LINKS),
    ),
    () => [],
  ),
});

/** The input fields that more than one of Pateat's owners takes. */
export const mailFields = {
  subject: field,
  text: v.pipe(v.string(), v.maxLength(MAX_OFFER_TEXT)),
  authenticatedDomain: v.nullish(v.pipe(v.string(), v.minLength(1), v.maxLength(253)), null),
};

/**
 * fumi's owner request to the plugin `pluginId`: the fields its digest covers, with the
 * `input` its manifest requests, then, from a fumi of before risu729/fumi#814, the digest
 * and the attempt. `manifestVersion` only informs: no offer is refused for it.
 */
export const ownerRequestSchema = <
  const PluginId extends string,
  Input extends v.GenericSchema<unknown>,
>(
  pluginId: PluginId,
  input: Input,
) =>
  v.strictObject({
    schemaVersion: v.literal(1),
    kind: v.literal("owner"),
    operationId: hex64,
    source: v.strictObject({
      eventId: hex64,
      rawSha256: hex64,
      receivedAt: v.nullable(v.pipe(v.string(), v.maxLength(40), v.isoTimestamp())),
    }),
    pluginId: v.literal(pluginId),
    manifestVersion: v.string(),
    manifestSha256: v.optional(hex64),
    input,
    requestSha256: v.optional(hex64),
    attempt: v.optional(
      v.strictObject({
        generation: v.pipe(v.number(), v.integer(), v.minValue(0)),
        /** When fumi stops waiting for this attempt, in milliseconds since the epoch. */
        expiresAt: v.pipe(v.number(), v.integer(), v.minValue(0)),
      }),
    ),
  });

/** `FumiOffer.offer()`'s argument. */
export const fumiOfferRequestSchema = ownerRequestSchema(
  FUMI_PLUGIN_ID,
  v.strictObject({
    ...mailFields,
    channel: v.picklist(["mail", "sms"]),
    from: field,
    to: field,
    signIn: signInSchema,
  }),
);
export type FumiOfferRequest = v.InferOutput<typeof fumiOfferRequestSchema>;

/** `FumiOffer.receipt()`'s argument. */
export const fumiReceiptRequestSchema = v.strictObject({
  schemaVersion: v.literal(1),
  operationId: hex64,
  requestSha256: v.optional(hex64),
});

/** fumi's offer results, of which a receipt names one. */
export type FumiOfferResult =
  | "handled"
  | "not_applicable"
  | "retryable_error"
  | "rejected"
  | "uncertain"
  | "not_found";

/**
 * What `offer()` and `receipt()` answer. `requestSha256` echoes the request's, which a fumi
 * of before risu729/fumi#814 needs in its strict receipt shape; a later fumi ignores it.
 */
export type FumiReceipt = {
  schemaVersion: 1;
  operationId: string;
  requestSha256?: string;
  result: FumiOfferResult;
};

/**
 * fumi's canonical protocol JSON (`canonicalOfferJson` in fumi's src/plugin-offer.ts):
 * object keys sorted by UTF-16 code unit, arrays kept in order, at most 32 entries and
 * 16 levels, and no number but 1. Throws for anything else, as fumi's does.
 */
export function canonicalOfferJson(value: unknown): string {
  function canonical(input: unknown, depth: number): unknown {
    if (depth > 16) throw new Error("Invalid protocol value");
    if (input === null || typeof input === "string" || typeof input === "boolean" || input === 1)
      return input;
    if (Array.isArray(input) && input.length <= 32)
      return input.map((item) => canonical(item, depth + 1));
    if (input && typeof input === "object") {
      const entries = Object.entries(input).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      if (entries.length > 32) throw new Error("Invalid protocol value");
      return Object.fromEntries(entries.map(([key, item]) => [key, canonical(item, depth + 1)]));
    }
    throw new Error("Invalid protocol value");
  }
  return JSON.stringify(canonical(value, 0));
}

/**
 * The request's digest: the lower-case SHA-256 of the canonical JSON of the request as fumi
 * sent it, without `requestSha256` and `attempt`, as fumi's `requestSha256` was made, so an
 * offer stored under fumi's hash before risu729/fumi#814 keeps its key. `request` is the
 * argument before parsing, so a field the schema fills in when absent is not hashed. The
 * receipt store keys on the operation and this digest, and compares a repeated operation's
 * body by it. `undefined` when the request cannot be made canonical, or does not hash to the
 * `requestSha256` it carries: such a body is refused rather than stored.
 */
export async function requestDigest(request: object): Promise<string | undefined> {
  const {
    requestSha256: given,
    attempt: _attempt,
    ...hashed
  } = request as { requestSha256?: unknown; attempt?: unknown };
  let json: string;
  try {
    json = canonicalOfferJson(hashed);
  } catch {
    return undefined;
  }
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  const digest = new Uint8Array(bytes).toHex();
  return given === undefined || given === digest ? digest : undefined;
}

/**
 * A code as it is typed: fumi's `value` without the spaces and hyphens its extractor keeps
 * in a code of letters (`ABC-D1E` types `ABCD1E`, as a split input or a `maxlength` of the
 * code's characters takes it).
 */
const typedCode = (value: string) => value.replaceAll(/[\s-]/gu, "");

/**
 * fumi's request as `CodeWaits` matches it: codes of 4 to 10 letters and digits, typed
 * without separators (a wait's `codeLength` counts their characters, ADR 0092; owner,
 * 2026-12-11 10:50 UTC), the mail's `To` header or the SMS's line as the recipient, and as
 * the sender the mail's authenticated domain, which is what a learned email sender is, or
 * the sender the phone reported for an SMS. An SMS has no subject.
 */
export function codeOfferOf(request: FumiOfferRequest, digest: string): CodeOffer {
  const { input } = request;
  const mail = input.channel === "mail";
  return {
    operationId: request.operationId,
    requestSha256: digest,
    channel: input.channel,
    receivedAt: request.source.receivedAt,
    recipient: input.to === "" ? null : input.to,
    sender: mail ? input.authenticatedDomain : input.from === "" ? null : input.from,
    authenticatedDomain: mail ? input.authenticatedDomain : null,
    ...(mail ? { subject: input.subject } : {}),
    text: input.text,
    codes: input.signIn.codes
      .map((code) => ({ value: typedCode(code.value), display: code.display }))
      .filter((code) => CODE_VALUE.test(code.value)),
    links: input.signIn.links,
  };
}
