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
 * The code the tab's login waits for: its channel and when the service ends the wait, in
 * epoch milliseconds by the service's clock.
 */
export const codeWaitShownSchema = v.strictObject({
  channel: codeWaitChannelSchema,
  expires: v.pipe(v.number(), v.integer(), v.minValue(0)),
});
export type CodeWaitShown = v.InferOutput<typeof codeWaitShownSchema>;

/**
 * Why a code the service gave a login's wait was not typed: it went to another address
 * than the item's username (`recipient-differs`), it could not be opened or was no code of
 * the wait's channel (`unreadable`), a second source came for the wait (`spoiled`) or a source
 * matched two waits (`ambiguous`), the person typed into the code's inputs (`typed`), the
 * page no longer said a code was sent (`not-sent`) or changed before the code could be
 * typed (`unwatched`), the person stopped the wait in the popup (`stopped`), or the login
 * ended before reading it, as when its tab closed (`ended`).
 */
export const CODE_NOTICE_REASONS = [
  "recipient-differs",
  "unreadable",
  "spoiled",
  "ambiguous",
  "typed",
  "not-sent",
  "unwatched",
  "stopped",
  "ended",
] as const;
export const codeNoticeReasonSchema = v.picklist(CODE_NOTICE_REASONS);
export type CodeNoticeReason = v.InferOutput<typeof codeNoticeReasonSchema>;

/** A code that came for the site and was not typed, shown once in the popup. */
export const codeNoticeSchema = v.strictObject({
  channel: codeWaitChannelSchema,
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
