import * as v from "valibot";

// What the popup and the worker say to each other about a code sent to the person (ADR
// 0092, "What the person sees"): the code a tab's login waits for, the popup's stop of
// it, and a notice that a code came and was not typed. None of them ever holds the code,
// its sender or its recipient.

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

/**
 * The code or link the tab's login waits for: its channel, what it brings, and when the
 * service ends the wait, in epoch milliseconds by the service's clock.
 */
export const codeWaitShownSchema = v.strictObject({
  channel: codeWaitChannelSchema,
  kind: v.optional(codeWaitShownKindSchema),
  expires: v.pipe(v.number(), v.integer(), v.minValue(0)),
});
export type CodeWaitShown = v.InferOutput<typeof codeWaitShownSchema>;

/**
 * Why a code the service gave a login's wait was not typed: it went to another address
 * than the item's username (`recipient-differs`), a remote vault did not give that username
 * to compare (`recipient-unread`), it could not be opened or was no code of
 * the wait's channel (`unreadable`), a second source came for the wait (`spoiled`) or a source
 * matched two waits (`ambiguous`), the person typed into the code's inputs (`typed`), the
 * page no longer said a code was sent (`not-sent`) or changed before the code could be
 * typed (`unwatched`), the code held a letter and the page's code input takes digits only
 * (`letters`), the page a login started at came to show an amount, another field or words
 * of something other than a sign-in (`page`, ADR 0049), the person stopped the wait in the popup (`stopped`), the login's tab was
 * closed before reading it (`closed`), the login had left the code's page to the person
 * and watched it (`left`, ADR 0092 amendment of 2026-12-18), or the login ended otherwise
 * before reading it, as
 * one whose result was not known with its tab still open (`ended`, ADR 0092 amendment of
 * 2026-12-18).
 */
export const CODE_NOTICE_REASONS = [
  "recipient-differs",
  "recipient-unread",
  "unreadable",
  "spoiled",
  "ambiguous",
  "typed",
  "not-sent",
  "unwatched",
  "letters",
  "page",
  "stopped",
  "closed",
  "left",
  "ended",
] as const;
export const codeNoticeReasonSchema = v.picklist(CODE_NOTICE_REASONS);
export type CodeNoticeReason = v.InferOutput<typeof codeNoticeReasonSchema>;

/**
 * A code that came for the site and was not typed, or a sign-in link that was not opened
 * (`kind` `link`, ADR 0092, delivery 8), shown once in the popup.
 */
export const codeNoticeSchema = v.strictObject({
  channel: codeWaitChannelSchema,
  kind: v.optional(v.literal("link")),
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
