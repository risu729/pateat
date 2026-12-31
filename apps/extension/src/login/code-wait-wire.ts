import * as v from "valibot";

// What the popup and the worker say to each other about a code sent to the person (ADR
// 0092, "What the person sees"): the code a tab's login waits for, the popup's stop of
// it, and a notice that a code came and was not typed. None of them ever holds the code,
// a link or a recipient. Only a sign-in link from another domain, which the person is asked
// about, names its sender: the mail's authenticated domain (amendment of 2026-12-24).

const tabId = v.pipe(v.number(), v.integer(), v.minValue(0));

/** The channel a wait asks for, as the service names it. */
export const codeWaitChannelSchema = v.picklist(["email", "sms", "any"]);
export type CodeWaitChannel = v.InferOutput<typeof codeWaitChannelSchema>;

/**
 * What a wait brings besides a code (ADR 0092, delivery 8): a sign-in link sent by email
 * (`link`), or a code or link before the `sent` route's next page is known (`any`).
 * Absent for a code.
 */
export const codeWaitShownKindSchema = v.picklist(["link", "any"]);
export type CodeWaitShownKind = v.InferOutput<typeof codeWaitShownKindSchema>;

const domain = v.pipe(v.string(), v.minLength(1), v.maxLength(253));
const offerId = v.pipe(v.string(), v.uuid());
/**
 * A sign-in link that came for the wait in mail of another domain, which opens only when
 * the person says so (ADR 0092 amendment of 2026-12-24): the offer's ID, made anew for each
 * link offered, the link's host, the site the login signs in to, and the mail's whole
 * authenticated domain, never its From name.
 */
export const linkOfferSchema = v.strictObject({
  id: offerId,
  host: domain,
  site: domain,
  sender: domain,
});
export type LinkOfferShown = v.InferOutput<typeof linkOfferSchema>;

/**
 * The code of a page after the login that may move money (ADR 0035 amendment of 2026-12-25):
 * Pateat types it only once the person presses **Fill the code**, which names the page's
 * document and path by this ID, made anew for each. `arrived` once the code came.
 */
export const codeFillSchema = v.strictObject({
  id: offerId,
  arrived: v.optional(v.literal(true)),
});
export type CodeFillShown = v.InferOutput<typeof codeFillSchema>;

/**
 * The code or link the tab's login waits for: its channel, what it brings, when the service
 * ends the wait, in epoch milliseconds by the service's clock, and a link or a
 * code's fill the person is asked about meanwhile.
 */
export const codeWaitShownSchema = v.strictObject({
  channel: codeWaitChannelSchema,
  kind: v.optional(codeWaitShownKindSchema),
  expires: v.pipe(v.number(), v.integer(), v.minValue(0)),
  offer: v.optional(linkOfferSchema),
  fill: v.optional(codeFillSchema),
});
export type CodeWaitShown = v.InferOutput<typeof codeWaitShownSchema>;

/**
 * Why a code the service gave a login's wait was not typed: it went to another address
 * than the item's username (`recipient-differs`), a remote vault did not give that username
 * to compare (`recipient-unread`), a link that opens without asking was not known to be
 * sent to that username (`recipient-unknown`) or its sender was taken off that list
 * meanwhile (`sender-removed`, ADR 0092 amendment of 2026-12-24), it could not be opened
 * or was no code of the wait's channel (`unreadable`), a second source came for the wait (`spoiled`) or a source
 * matched two waits (`ambiguous`), the person typed into the code's inputs (`typed`), the
 * page no longer said a code was sent (`not-sent`) or changed before the code could be
 * typed (`unwatched`), the code held a letter and the page's code input takes digits only
 * (`letters`), the page a login started at came to show an amount, another field or words
 * of something other than a sign-in (`page`, ADR 0049), the page may move money and the
 * person did not press **Fill the code** (`not-filled`, ADR 0035 amendment of 2026-12-25),
 * the person stopped the wait in the popup (`stopped`), the login's tab was
 * closed before reading it (`closed`), the login had left the code's page to the person
 * and watched it (`left`, ADR 0092 amendment of 2026-12-18), or the login ended otherwise
 * before reading it, as
 * one whose result was not known with its tab still open (`ended`, ADR 0092 amendment of
 * 2026-12-18).
 */
export const CODE_NOTICE_REASONS = [
  "recipient-differs",
  "recipient-unread",
  "recipient-unknown",
  "sender-removed",
  "unreadable",
  "spoiled",
  "ambiguous",
  "typed",
  "not-sent",
  "unwatched",
  "letters",
  "page",
  "not-filled",
  "stopped",
  "closed",
  "left",
  "ended",
] as const;
export const codeNoticeReasonSchema = v.picklist(CODE_NOTICE_REASONS);
export type CodeNoticeReason = v.InferOutput<typeof codeNoticeReasonSchema>;

export const codeNoticeKindSchema = v.optional(v.picklist(["link", "choice"]));
/**
 * A code that came for the site and was not typed, or a sign-in link that was not opened
 * (`kind` `link`, ADR 0092, delivery 8), or mail whose words name a page's pictures or
 * checkboxes that were not chosen (`choice`, amendment of 2026-12-31), shown once in the popup.
 */
export const codeNoticeSchema = v.strictObject({
  channel: codeWaitChannelSchema,
  kind: codeNoticeKindSchema,
  reason: codeNoticeReasonSchema,
});
export type CodeNotice = v.InferOutput<typeof codeNoticeSchema>;

/**
 * The popup stops the code the tab's login waits for: the wait is removed on the service,
 * and the login ends `challenge`, leaving the code's page to the person.
 */
export const codeWaitStopRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.code-wait.stop"),
  tabId,
});
export const codeWaitStopResponseSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true) }),
  v.strictObject({ ok: v.literal(false), reason: v.literal("no-wait") }),
]);
export type CodeWaitStopResponse = v.InferOutput<typeof codeWaitStopResponseSchema>;

/**
 * The person presses **Fill the code** for a page that may move money (ADR 0035 amendment of
 * 2026-12-25): the code that came is typed, or one that comes to the same document and path.
 */
export const codeFillRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.code-wait.fill"),
  tabId,
  id: offerId,
});
export type CodeFillRequest = v.InferOutput<typeof codeFillRequestSchema>;
/**
 * `filled` when the code is in, `waits` when it did not come yet, or nothing was typed: the
 * page the press named is gone or changed.
 */
export const codeFillResponseSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true), state: v.picklist(["filled", "waits"]) }),
  v.strictObject({ ok: v.literal(false), reason: v.literal("no-code") }),
]);
export type CodeFillResponse = v.InferOutput<typeof codeFillResponseSchema>;

/**
 * The person presses **Open** or **Always open from this sender** (`always`) on a sign-in link
 * from another domain (ADR 0092 amendment of 2026-12-24). It names the offer the popup
 * showed by its ID (`offer`), so a press never opens a link that replaced the one read, also
 * when that link came from the same sender or leads to the same host; and the site and sender
 * read, which `always` saves.
 */
export const linkOfferOpenRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.link-offer.open"),
  tabId,
  offer: offerId,
  site: domain,
  sender: domain,
  always: v.boolean(),
});
export type LinkOfferOpenRequest = v.InferOutput<typeof linkOfferOpenRequestSchema>;
/**
 * The link opened in the login's tab, with whether an `always` press saved the sender
 * (`saved`), or nothing was opened as the offer is gone.
 */
export const linkOfferOpenResponseSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true), saved: v.optional(v.boolean()) }),
  v.strictObject({ ok: v.literal(false), reason: v.literal("no-offer") }),
]);
export type LinkOfferOpenResponse = v.InferOutput<typeof linkOfferOpenResponseSchema>;
