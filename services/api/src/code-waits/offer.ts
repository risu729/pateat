import * as v from "valibot";

// What fumi offers `CodeWaits` (ADR 0092), as `FumiOffer` maps fumi's owner offer onto it
// (`../fumi/request.ts`): only codes of 4 to 10 letters and digits, without the separators
// a text writes in them, and at most the bounded number of codes and links. `offer()`
// checks it with these schemas, and a source that fails them matches nothing. The learned
// senders and keywords the match reads come with each wait, not with the offer.

/**
 * A code as typed: 4 to 10 ASCII letters and digits, the lengths fumi's extractor gives
 * (`482913`, `236213` of `L-236213`, `VXN4Y67L`, `ABCD1E` of `ABC-D1E`).
 */
export const CODE_VALUE = /^[A-Za-z0-9]{4,10}$/u;

/** Codes and links one source may carry. */
export const MAX_OFFER_CODES = 20;
export const MAX_OFFER_LINKS = 50;
/** Characters of a text the match reads: fumi grants at most 16 KiB of it. */
export const MAX_OFFER_TEXT = 16_384;
/** Characters of a header field fumi offers: its routing bound of 4,096 bytes. */
export const MAX_OFFER_FIELD = 4096;

const hostSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(253));
/** An address, header or phone number as fumi reports it. */
const partySchema = v.nullable(v.pipe(v.string(), v.maxLength(MAX_OFFER_FIELD)));

const linkUrlSchema = v.pipe(
  v.string(),
  v.maxLength(2048),
  v.check((url) => URL.parse(url)?.protocol === "https:"),
);

/** A mail or SMS with the codes and links fumi extracted from it. */
export const codeOfferSchema = v.strictObject({
  operationId: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
  requestSha256: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/u)),
  channel: v.picklist(["mail", "sms"]),
  /** fumi's receive time as an ISO 8601 timestamp; a source without one matches nothing. */
  receivedAt: v.nullable(v.pipe(v.string(), v.maxLength(40), v.isoTimestamp())),
  /** The mail's `To` header, or the owner's line number for an SMS. */
  recipient: partySchema,
  /**
   * The mail's authenticated domain, which a learned email sender is, or the sender the
   * phone reported for an SMS, which is not authenticated.
   */
  sender: partySchema,
  /**
   * Mail only: the From domain that Cloudflare's Authentication-Results authenticate, as
   * fumi reads them (fumi ADR 0014, amended 2026-12-12, and fumi's docs/dkim.md): DMARC
   * passed, or the domain publishes no DMARC record and a DKIM signature of it or a
   * parent passed; null otherwise, and always for an SMS.
   */
  authenticatedDomain: v.nullable(hostSchema),
  /** Mail only: the subject, which only the model check reads, masked. */
  subject: v.optional(v.pipe(v.string(), v.maxLength(MAX_OFFER_FIELD))),
  /** The text, read for the site's domain and by the model check, masked; never kept. */
  text: v.optional(v.pipe(v.string(), v.maxLength(MAX_OFFER_TEXT))),
  /**
   * fumi's extracted codes: `value` is what is typed, letters and digits only (owner,
   * 2026-12-11 10:50 UTC: codes with letters are typed too), `display` how the text wrote
   * it.
   */
  codes: v.pipe(
    v.array(
      v.strictObject({
        value: v.pipe(v.string(), v.regex(CODE_VALUE)),
        display: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
      }),
    ),
    v.maxLength(MAX_OFFER_CODES),
  ),
  links: v.pipe(
    v.array(v.strictObject({ url: linkUrlSchema, host: hostSchema })),
    v.maxLength(MAX_OFFER_LINKS),
  ),
});

export type CodeOffer = v.InferOutput<typeof codeOfferSchema>;

/** The offer results `CodeWaits` keeps for seven days and answers again. */
export type StoredOfferResult = "handled" | "not_applicable";

/**
 * fumi's owner offer results that `CodeWaits` answers: a stored one, `rejected` for a
 * known operation offered again with another request hash, and `retryable_error` only for
 * an attempt fumi had already given up on (`attempt.expiresAt` passed) before the claim,
 * which leaves no effect and no receipt, so fumi may offer the same body again.
 */
export type CodeOfferResult = StoredOfferResult | "rejected" | "retryable_error";

/**
 * A wait the model check is asked about for one source, by its page's site and title.
 * `learnKeywords` when the wait's site has no learned keyword on the source's channel, so
 * the check asks Claude beside Clef for the words that name it (ADR 0092, Learned senders
 * and keywords).
 */
export type ModelQuestion = { waitId: string; site: string; title: string; learnKeywords: boolean };
