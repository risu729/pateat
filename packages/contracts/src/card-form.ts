import * as v from "valibot";
import { deviceModelCallSchema, deviceModelSchema } from "./device-model";
import {
  generationFailureSchema,
  generationOutputRejectionSchema,
  generationUnavailableReasonSchema,
} from "./generation";
import { MAX_DETAIL_PARTS } from "./login/details";
import { loginOriginSchema } from "./login/targets";
import { observedTextSchema, pageObservationSchema, type LoginObservation } from "./observation";
import { cardExpiryFormatSchema, detailPartFormatSchema, type LoginDetail } from "./settings";

// The card judgement of a payment page (ADR 0035 amendment of 2026-12-11): which inputs of
// one document take a card's details, and, for the tab's top document, what each frame
// it shows is. Nothing of the vault is sent, and no recipe is written.

/** The details a payment form's inputs take: a card's number, expiry, code, name and brand. */
export const cardDetailSchema = v.picklist([
  "card-number",
  "card-expiry",
  "card-code",
  "card-name",
  "card-brand",
] as const satisfies readonly LoginDetail[]);
export type CardDetail = v.InferOutput<typeof cardDetailSchema>;

/**
 * What a frame of the top page is (ADR 0035 amendment of 2026-12-11): of the page's own
 * site, the page's payment service, something unrelated (an advertisement, an embedded
 * article or chat), or unclear. Only `same-site` and `payment-provider` frames are filled.
 */
export const cardFrameRoleSchema = v.picklist([
  "same-site",
  "payment-provider",
  "unrelated",
  "unclear",
]);
export type CardFrameRole = v.InferOutput<typeof cardFrameRoleSchema>;

/** Whether a frame of this role is filled: one of the page's own site or its payment service. */
export const cardFrameFillable = (role: CardFrameRole | undefined): boolean =>
  role === "same-site" || role === "payment-provider";

/** The most frames one top page's description holds. */
export const MAX_CARD_FRAMES = 16;
/** A frame element's ID in the description, local to it, as `frame:2`. */
export const cardFrameIdSchema = v.pipe(v.string(), v.regex(/^frame:[0-9]{1,4}$/u));
const pixels = (bound: number) =>
  v.pipe(v.number(), v.integer(), v.minValue(-bound), v.maxValue(bound));
const size = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100_000));
const texts = (max: number) =>
  v.pipe(v.array(observedTextSchema), v.minLength(1), v.maxLength(max));

/**
 * One frame element of the top page, as only the top page shows it (ADR 0035 amendment of
 * 2026-12-11, 「トップ側だけで判定」): the frame's current origin, which the worker reads
 * from the browser and no page can change (absent when it is no HTTP(S) origin, as for
 * `about:blank`), the element's `title`, `id` and `name`, its box in CSS pixels of the
 * top page, and the headings and short texts around it. Never the frame's own text.
 */
export const cardFrameSchema = v.strictObject({
  id: cardFrameIdSchema,
  origin: v.optional(loginOriginSchema),
  title: v.optional(observedTextSchema),
  elementId: v.optional(observedTextSchema),
  name: v.optional(observedTextSchema),
  box: v.strictObject({
    x: pixels(100_000),
    y: pixels(100_000),
    width: size,
    height: size,
  }),
  headings: v.optional(texts(3)),
  nearText: v.optional(texts(3)),
});
export type CardFrame = v.InferOutput<typeof cardFrameSchema>;

/**
 * Whether a text shows any number, which a payment page's description never does: every
 * number of it is replaced by `[number]`, as on a signed-in page (`withoutNumbers`), since
 * such a page shows prices, order numbers and the person's own details.
 */
const showsNumber = (text: string | undefined) => text !== undefined && /\p{Number}/u.test(text);
/** Every text a card judgement's description holds. */
export function cardFormTexts(
  observation: Pick<LoginObservation, "title" | "headings" | "candidates">,
  frames: readonly CardFrame[] = [],
): (string | undefined)[] {
  return [
    observation.title,
    ...(observation.headings ?? []),
    ...observation.candidates.flatMap((candidate) => [
      candidate.label,
      candidate.placeholder,
      candidate.description,
    ]),
    ...frames.flatMap((frame) => [
      frame.title,
      frame.elementId,
      frame.name,
      ...(frame.headings ?? []),
      ...(frame.nearText ?? []),
    ]),
  ];
}

/**
 * `POST /v1/card-forms` (ADR 0035 amendment of 2026-12-11): one document of a payment page,
 * the tab's top document (`top`) or one frame's own (`frame`, as ADR 0086 describes a
 * frame's page), described as a login page is, with its title, headings and inputs only,
 * every number hidden. A top document's description also lists its frame elements
 * (`frames`), and then may have no inputs of its own, as a page whose card inputs are all
 * in frames; a frame's never lists frames and always has inputs. With `deviceModel` the
 * device makes the model calls with its own key (ADR 0040).
 */
export const cardFormRequestSchema = v.pipe(
  v.strictObject({
    version: v.literal(1),
    document: v.picklist(["top", "frame"]),
    observation: pageObservationSchema,
    frames: v.optional(
      v.pipe(v.array(cardFrameSchema), v.minLength(1), v.maxLength(MAX_CARD_FRAMES)),
    ),
    deviceModel: v.optional(deviceModelSchema),
  }),
  v.check(
    (request) => request.frames === undefined || request.document === "top",
    "Only a top document lists frames",
  ),
  v.check(
    (request) => request.observation.candidates.length > 0 || request.frames !== undefined,
    "A payment page's description needs inputs or frames",
  ),
  v.check(
    (request) =>
      new Set((request.frames ?? []).map((frame) => frame.id)).size ===
      (request.frames ?? []).length,
    "Duplicate frame IDs",
  ),
  v.check(
    ({ observation }) =>
      observation.headerText === undefined &&
      observation.nearCode === undefined &&
      observation.nearButtons === undefined &&
      observation.accounts === undefined &&
      observation.accountEntries === undefined,
    "A payment page carries its title, headings and inputs only",
  ),
  v.check(
    (request) => !cardFormTexts(request.observation, request.frames).some(showsNumber),
    "A payment page's texts show no number",
  ),
);
export type CardFormRequest = v.InferOutput<typeof cardFormRequestSchema>;

/**
 * One input the judgement names (the judge's `details` shape): the candidate, the card
 * detail it takes, a card expiry date's `format`, and for a value split over several
 * inputs the `part` this one takes: a card number's digit group from 1, or an expiry
 * date's `month` or `year`, each with its own format.
 */
export const cardFormDetailSchema = v.strictObject({
  candidate: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
  field: cardDetailSchema,
  format: v.optional(
    v.picklist([...cardExpiryFormatSchema.options, ...detailPartFormatSchema.options]),
  ),
  part: v.optional(
    v.union([
      v.picklist(["month", "year"]),
      v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_DETAIL_PARTS)),
    ]),
  ),
});
export type CardFormDetail = v.InferOutput<typeof cardFormDetailSchema>;

/** Why the model named no card inputs. */
export const cardFormAbstentionSchema = v.picklist([
  "no-card-form",
  "ambiguous",
  "insufficient-evidence",
  "unsafe-instructions",
]);

/**
 * The answer to a card judgement: the document's card inputs, and for a top document each
 * frame's role, which the device keeps (nothing is stored on the service); an abstention, a
 * failure, or why the model was not called. A top document whose card inputs are all in
 * frames has no details of its own. One document's details need not make a card: a payment
 * service may put the number, expiry and code each in its own frame, so whether a page's
 * card inputs are complete is judged on the device over its documents
 * ({@link cardFormComplete}).
 */
export const cardFormResultSchema = v.pipe(
  v.variant("status", [
    v.pipe(
      v.strictObject({
        version: v.literal(1),
        status: v.literal("judged"),
        details: v.pipe(v.array(cardFormDetailSchema), v.maxLength(12)),
        frames: v.optional(
          v.pipe(
            v.array(v.strictObject({ frame: cardFrameIdSchema, role: cardFrameRoleSchema })),
            v.minLength(1),
            v.maxLength(MAX_CARD_FRAMES),
          ),
        ),
      }),
      v.check(
        (result) => result.details.length > 0 || result.frames !== undefined,
        "A judgement names inputs or frames",
      ),
    ),
    v.strictObject({
      version: v.literal(1),
      status: v.literal("abstained"),
      reason: cardFormAbstentionSchema,
    }),
    v.strictObject({
      version: v.literal(1),
      status: v.literal("failed"),
      error: generationFailureSchema,
      rejection: v.optional(generationOutputRejectionSchema),
    }),
    v.strictObject({
      version: v.literal(1),
      status: v.literal("unavailable"),
      reason: generationUnavailableReasonSchema,
    }),
    /** Only for a request with `deviceModel`: the model call the device makes next. */
    deviceModelCallSchema,
  ]),
  v.check(
    (result) =>
      result.status !== "failed" ||
      result.rejection === undefined ||
      result.error === "invalid-output",
    "Only invalid output has a rejection",
  ),
);
export type CardFormResult = v.InferOutput<typeof cardFormResultSchema>;
export type CardFormAbstention = v.InferOutput<typeof cardFormAbstentionSchema>;

/**
 * One document of a payment page as the device has judged it: the top document, or a
 * frame's own with the role the top page's judgement gave the frame (for a nested frame,
 * its outermost frame of another site's; none when the top page's judgement named none),
 * and the card details its own judgement named.
 */
export type JudgedCardDocument = {
  details: readonly Pick<CardFormDetail, "field">[];
} & ({ document: "top" } | { document: "frame"; role: CardFrameRole | undefined });

/**
 * Whether a payment page's judged documents make one card form (ADR 0035 amendment of
 * 2026-12-11): across the top document and the frames whose role may be filled
 * ({@link cardFrameFillable}), a card number with an expiry date or security code, and no
 * detail named in more than one of them, which would be two forms. A split value's parts
 * are always in one document, as each document's judgement is checked on its own. Frames
 * that may not be filled count for nothing, so a card completed only by an `unclear` or
 * `unrelated` frame is not complete.
 */
export function cardFormComplete(documents: readonly JudgedCardDocument[]): boolean {
  const named = new Map<CardDetail, number>();
  for (const judged of documents) {
    if (judged.document === "frame" && !cardFrameFillable(judged.role)) continue;
    for (const field of new Set(judged.details.map((detail) => detail.field)))
      named.set(field, (named.get(field) ?? 0) + 1);
  }
  if ([...named.values()].some((count) => count > 1)) return false;
  return named.has("card-number") && (named.has("card-expiry") || named.has("card-code"));
}
