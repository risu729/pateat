import * as v from "valibot";

// What fumi offers `CodeWaits` (ADR 0092). Delivery 4 maps fumi's offer request onto
// this shape, keeping only https links and at most the bounded number of codes and
// links; until then tests build it directly. `offer()` checks it with these schemas, and
// a source that fails them matches nothing.

/** Codes and links one source may carry. */
export const MAX_OFFER_CODES = 20;
export const MAX_OFFER_LINKS = 50;
/** Characters of an SMS text the match reads. */
export const MAX_OFFER_TEXT = 10_000;

const hostSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(253));
/** An address or phone number as fumi reports it. */
const partySchema = v.nullable(v.pipe(v.string(), v.maxLength(320)));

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
  recipient: partySchema,
  /** The sender the mail or the phone reported; for SMS, not authenticated. */
  sender: partySchema,
  /** Mail only: the domain that passed DMARC; null when none did. */
  authenticatedDomain: v.nullable(hostSchema),
  /** SMS only: the message's text, read for the site's domain and never kept. */
  text: v.optional(v.pipe(v.string(), v.maxLength(MAX_OFFER_TEXT))),
  codes: v.pipe(
    v.array(
      v.pipe(
        v.strictObject({
          value: v.pipe(v.string(), v.regex(/^\d{4,10}$/u)),
          length: v.pipe(v.number(), v.integer(), v.minValue(4), v.maxValue(10)),
        }),
        v.check((code) => code.value.length === code.length),
      ),
    ),
    v.maxLength(MAX_OFFER_CODES),
  ),
  links: v.pipe(
    v.array(v.strictObject({ url: linkUrlSchema, host: hostSchema })),
    v.maxLength(MAX_OFFER_LINKS),
  ),
});

export type CodeOffer = v.InferOutput<typeof codeOfferSchema>;

const listSchema = v.pipe(v.array(v.pipe(v.string(), v.maxLength(253))), v.maxLength(50));

/** The owner's synced settings the match reads, keyed by a wait's `site`. */
export const codeOfferOptionsSchema = v.strictObject({
  /**
   * Further mail domains that send for a site, such as `anthropic.com` for `claude.ai`,
   * each compared exactly with the registrable domain of the domain that passed DMARC.
   */
  senderDomains: v.record(hostSchema, listSchema),
  /** SMS senders recorded for a site after a login with their code completed. */
  smsSenders: v.record(hostSchema, listSchema),
});

export type CodeOfferOptions = v.InferOutput<typeof codeOfferOptionsSchema>;

/** fumi's owner offer results; `retryable_error` is never answered. */
export type CodeOfferResult = "handled" | "not_applicable";
