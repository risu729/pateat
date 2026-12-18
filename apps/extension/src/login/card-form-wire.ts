import { cardFrameSchema, MAX_CARD_FRAMES, pageObservationSchema } from "@pateat/contracts";
import * as v from "valibot";

// The messages that describe one document of a payment page for the card judgement (ADR
// 0035 amendment of 2026-12-11). Only value-free descriptions cross them; the frames'
// nonces only tell the worker which frame each frame element of the top page shows.

/** A one-time value the top page's content script posts to one of its frames. */
export const cardFrameNonceSchema = v.pipe(v.string(), v.uuid());

/**
 * The worker's request to one document, addressed by its `documentId`: describe yourself
 * for the card judgement. The top document always describes its frame elements too; a
 * frame's document does only when `frames` asks it, up to that many (ADR 0035 amendment of
 * 2026-12-18): the worker asks only the document of a frame of the page's site, which the
 * frame itself cannot tell.
 */
export const cardDescribeSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.describe"),
  frames: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_CARD_FRAMES))),
});
export type CardDescribe = v.InferOutput<typeof cardDescribeSchema>;

const { origin: _origin, ...shownFrameEntries } = cardFrameSchema.entries;

/**
 * A frame element as the document that holds it shows it (`describeCardFrames`), without
 * an origin, which only the browser gives, and with the nonce that document posted to the
 * frame and, for an element inside a frame of that document's origin, that frame's ID
 * (`parent`).
 */
export const shownCardFrameSchema = v.strictObject({
  ...shownFrameEntries,
  nonce: cardFrameNonceSchema,
});

/** Whether each frame's `parent` names a frame listed before it, so the chain ends at the top. */
const parentsBefore = <Frame extends { id: string; parent?: string | undefined }>(
  frames: Frame[],
) =>
  frames.every(
    (frame, at) =>
      frame.parent === undefined || frames.slice(0, at).some((outer) => outer.id === frame.parent),
  );

/**
 * A document's answer to `card.describe`: whether it is the tab's top document or a
 * frame's, its description (`extractCardObservation`) and, for the top document or a frame
 * asked for them, its frame elements; or why it has none (`ObservationRefusal`, or
 * `nothing` for a document with neither inputs nor frame elements to describe).
 */
export const cardDescribedSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    document: v.picklist(["top", "frame"]),
    observation: pageObservationSchema,
    frames: v.optional(
      v.pipe(
        v.array(shownCardFrameSchema),
        v.minLength(1),
        v.maxLength(MAX_CARD_FRAMES),
        v.check(parentsBefore, "A frame's parent is a frame listed before it"),
      ),
    ),
  }),
  v.strictObject({
    ok: v.literal(false),
    reason: v.picklist(["unsupported-page", "no-candidates", "no-locator", "nothing"]),
  }),
]);
export type CardDescribed = v.InferOutput<typeof cardDescribedSchema>;

/**
 * What a frame's content script tells the worker on the `card` channel when the tab's top
 * page or the frame's parent posts it a nonce: with the message's `origin`, the origin of
 * the document that posted it as the browser gives it to the frame, which the worker
 * matches with the document that posted that nonce (ADR 0035 amendment of 2026-12-18). The
 * worker reads the frame's ID, document and origin from the browser's sender, which no page
 * can change.
 */
export const cardFrameReportSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.frame"),
  nonce: cardFrameNonceSchema,
  origin: v.pipe(v.string(), v.maxLength(2048)),
});

/** The window message a describing document's content script posts to each frame it describes. */
export const cardFrameMessageSchema = v.strictObject({
  pateat: v.literal("card-frame"),
  nonce: cardFrameNonceSchema,
});

/**
 * What a document's content script tells the worker on the `card` channel when it first
 * shows a card hint (`showsCardHint`), when a hinted input or, in a tab's top document
 * the worker has asked about or a frame's document it asked to describe its frame elements,
 * a shown frame element appears that it did not show before,
 * and when the worker asks the top document (`card.ask`, then `asked`). `hint` says
 * whether the document shows a hint now. The worker reads the document, frame and origin
 * from the browser's sender; no value or page text crosses it.
 */
export const cardPageSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.page"),
  hint: v.boolean(),
  asked: v.optional(v.literal(true)),
});
export type CardPage = v.InferOutput<typeof cardPageSchema>;

/**
 * The worker's request to a tab's top document (frame 0): report yourself with
 * `card.page`, whose sender names the document; from then on report new frame elements
 * too.
 */
export const cardAskSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.ask"),
});
export type CardAsk = v.InferOutput<typeof cardAskSchema>;

const tabIdSchema = v.pipe(v.number(), v.integer(), v.minValue(0));

/**
 * The popup's request when it opens on a tab (trigger B of the ADR 0035 amendment of
 * 2026-12-11): judge the tab's page if it shows inputs and is not judged yet, and answer
 * the tab's card state once the worker's calls for it ended. Closing the popup loses
 * nothing: the worker keeps the result.
 */
export const cardEnsureSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.ensure"),
  tabId: tabIdSchema,
});

/** The popup's read of a tab's card state as it is now, without judging anything. */
export const cardStateRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.state"),
  tabId: tabIdSchema,
});
