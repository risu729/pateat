import * as v from "valibot";
import { deviceModelCallSchema, deviceModelSchema } from "./device-model";
import {
  generationFailureSchema,
  generationOutputRejectionSchema,
  generationUnavailableReasonSchema,
} from "./generation";
import { detailPartsFit, MAX_DETAIL_PARTS } from "./login/details";
import { loginOriginSchema } from "./login/targets";
import {
  observedTextSchema,
  pageObservationSchema,
  type LoginObservation,
  type ObservedCandidate,
} from "./observation";
import {
  cardExpiryFormatSchema,
  detailFormatFits,
  detailPartFormatFits,
  detailPartFormatSchema,
  type DetailFormat,
  type DetailPartFormat,
  type LoginDetail,
} from "./settings";
import { registrableSite } from "./site";

// The card judgement of a payment page (ADR 0035 amendment of 2026-12-11): which inputs of
// one document take a card's details, and, for the tab's top document, what each frame
// it shows is. Nothing of the vault is sent, and no recipe is written.

/**
 * The details a payment form's inputs take: a card's number, expiry, code, name and brand;
 * and on a card verification form alone, the last four digits of the bank account the card
 * is paid from (`account-last-4`, {@link accountDigitsAsked}).
 * Its own list: sign-in recipes, the judge and detail links take the sign-in details only
 * (`signInDetailSchema`), never a card's holder name or brand, or an account's digits.
 */
export const cardDetailSchema = v.picklist([
  "card-number",
  "card-expiry",
  "card-code",
  "card-name",
  "card-brand",
  "account-last-4",
] as const satisfies readonly LoginDetail[]);
export type CardDetail = v.InferOutput<typeof cardDetailSchema>;

/** The half of the holder's name an input takes when a form splits it over two inputs. */
export const cardNamePartSchema = v.picklist(["family", "given"]);
export type CardNamePart = v.InferOutput<typeof cardNamePartSchema>;
/**
 * The script a form asks for the holder's name in (ADR 0035 amendment of 2026-12-27):
 * katakana in full or half width, hiragana or kanji. An input without one gets the name as
 * the card item holds it.
 */
export const cardNameFormatSchema = v.picklist(["kana", "half-kana", "hiragana", "kanji"]);
export type CardNameFormat = v.InferOutput<typeof cardNameFormatSchema>;
/** How an input takes its card detail: an expiry date's format or its part's, or a name's. */
export const cardInputFormatSchema = v.picklist([
  ...cardExpiryFormatSchema.options,
  ...detailPartFormatSchema.options,
  ...cardNameFormatSchema.options,
]);
/** The part of a split value an input takes: a date's, a name's, or a digit group from 1. */
export const cardInputPartSchema = v.union([
  v.picklist(["month", "year", ...cardNamePartSchema.options]),
  v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_DETAIL_PARTS)),
]);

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

/**
 * Whether a frame of the top page of `pageOrigin` may have `role` (ADR 0035 amendment of
 * 2026-12-11): a frame whose origin the browser gave is `same-site` only when that origin's
 * registrable domain (public and private suffixes, as `registrableSite` reads them) is the
 * page's, or that origin is the page's own, as on an IP address or a host with no
 * registrable domain. A frame of another site is a payment service's, unrelated or
 * unclear; one without an origin, as `about:blank`, may have any role.
 */
export function cardFrameRoleFits(
  pageOrigin: string,
  frame: Pick<CardFrame, "origin">,
  role: CardFrameRole,
): boolean {
  if (frame.origin === undefined || role !== "same-site") return true;
  if (frame.origin === pageOrigin) return true;
  const site = registrableSite(pageOrigin);
  return site !== undefined && registrableSite(frame.origin) === site;
}

/**
 * The most frames one page's description holds: the top page's frame elements and those
 * the documents of frames of its site describe, together.
 */
export const MAX_CARD_FRAMES = 16;
/** A frame element's ID in the description, local to it, as `frame:2`. */
export const cardFrameIdSchema = v.pipe(v.string(), v.regex(/^frame:[0-9]{1,4}$/u));
const pixels = (bound: number) =>
  v.pipe(v.number(), v.integer(), v.minValue(-bound), v.maxValue(bound));
const size = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100_000));
const texts = (max: number) =>
  v.pipe(v.array(observedTextSchema), v.minLength(1), v.maxLength(max));

/**
 * One frame element of the page, as only the page around it shows it (ADR 0035 amendments
 * of 2026-12-11, "judge from the top page only", and of 2026-12-18): the frame's current
 * origin, which the worker reads from the browser and no page can change (absent when it
 * is no HTTP(S) origin, as for `about:blank`), the element's `title`, `id` and `name`,
 * its box in CSS pixels of the top page, and the headings and short texts around it. For
 * an element inside another listed frame, `parent` names that frame: its element,
 * headings and texts are read from that frame's document, the top page's or another of
 * the page's site, and its box is offset by that frame's. Never the frame's own text.
 */
export const cardFrameSchema = v.strictObject({
  id: cardFrameIdSchema,
  parent: v.optional(cardFrameIdSchema),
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
/**
 * The locators that name an element by the page's text: a button's text, a field's visible
 * name, a control's accessible name or a button's text within the sign-in form, which may
 * show a price or the card's last digits as a label does ("Pay ¥3,000", "Card ending
 * 4242").
 */
const textLocators: ReadonlySet<string> = new Set([
  "text",
  "label",
  "accessible-name",
  "password-form-text",
]);
/** The page text a candidate's locator holds, if it names the element by text. */
const locatorText = ({ target }: ObservedCandidate) =>
  textLocators.has(target.by) ? target.value : undefined;
/**
 * Every text a card judgement's description holds: the page's and its candidates' texts,
 * a text locator's value included, and the frame elements'.
 */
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
      locatorText(candidate),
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
 * every number hidden, a text locator's value included. Its inputs carry none of a login
 * page's own descriptions: no split identifier (ADR 0089), chosen characters (ADR 0091),
 * software keypad (ADR 0067) or click layer (ADR 0090). A top document's description also
 * lists its frame elements (`frames`), and then may have no inputs of its own, as a page
 * whose card inputs are all in frames; a frame's never lists frames and always has inputs.
 * With `deviceModel` the device makes the model calls with its own key (ADR 0040).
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
    ({ frames = [] }) =>
      frames.every(
        (frame, at) =>
          frame.parent === undefined ||
          frames.slice(0, at).some((outer) => outer.id === frame.parent),
      ),
    "A frame's parent is a frame listed before it",
  ),
  v.check(
    ({ observation }) =>
      observation.candidates.every(
        (candidate) =>
          candidate.split === undefined &&
          candidate.characters === undefined &&
          candidate.keypad === undefined &&
          candidate.overlaid === undefined &&
          candidate.digits === undefined,
      ),
    "A payment page's inputs carry no login page's split, chosen characters, keypad or click layer",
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

/** An attribute value with each run of four or more digits hidden, as a page's text is. */
export const maskedAttribute = (value: string): string =>
  value.replaceAll(/[0-9]{4,}/gu, "[number]");

/**
 * The request as it leaves the device (ADR 0035 amendment of 2026-12-25): a long number in
 * an input's `id` or `name`, which may be an account's, is hidden as one in the page's text
 * is. The answer names inputs by their IDs in the description, so the device keeps the
 * locators it fills by. Two inputs alike once hidden are told apart by their place,
 * within the 120 characters a locator may have.
 */
export function maskedCardFormRequest(request: CardFormRequest): CardFormRequest {
  const seen = new Set<string>();
  const candidates = request.observation.candidates.map((candidate) => {
    const { target } = candidate;
    if (target.by !== "id" && target.by !== "name") return candidate;
    const masked = maskedAttribute(target.value);
    let value = masked;
    for (let at = 2; seen.has(`${target.by} ${value}`); at++)
      value = `${masked.slice(0, 110)}.${at}`;
    seen.add(`${target.by} ${value}`);
    return value === target.value
      ? candidate
      : ({ ...candidate, target: { ...target, value } } as typeof candidate);
  });
  return { ...request, observation: { ...request.observation, candidates } };
}

/**
 * One input the judgement names (the judge's `details` shape): the candidate, the card
 * detail it takes, a card expiry date's `format`, and for a value split over several
 * inputs the `part` this one takes: a card number's digit group from 1, with no format, or
 * an expiry date's `month` (`mm`, `m`) or `year` (`yy`, `yyyy`), or the holder name's
 * `family` or `given` half. A whole expiry date's format is `mmyy`, `mm/yy`, `mmyyyy` or
 * `mm/yyyy`, a holder name's the script it is asked for in ({@link cardNameFormatSchema}). A year in a select
 * keeps the format the model named, `yyyy` when it named none, though the device matches
 * the select's options by the year's four digits or two whatever it says (ADR 0061).
 */
export const cardFormDetailSchema = v.pipe(
  v.strictObject({
    candidate: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
    field: cardDetailSchema,
    format: v.optional(cardInputFormatSchema),
    part: v.optional(cardInputPartSchema),
  }),
  v.check(
    ({ field, format, part }) =>
      field === "card-name"
        ? (part === undefined || v.is(cardNamePartSchema, part)) &&
          (format === undefined || v.is(cardNameFormatSchema, format))
        : part === undefined
          ? detailFormatFits(field, format as DetailFormat | undefined)
          : typeof part === "number"
            ? field === "card-number" && format === undefined
            : field === "card-expiry" &&
              part !== "family" &&
              part !== "given" &&
              detailPartFormatFits(field, part, format as DetailPartFormat | undefined),
    "Only a card's expiry date and holder name have a format, each its own, and only a number, expiry date or name has parts",
  ),
);
export type CardFormDetail = v.InferOutput<typeof cardFormDetailSchema>;

/**
 * What a card form asks for the card for (ADR 0035 amendment of 2026-12-25): `verification`
 * when a card's issuer or an account the person signed in to asks for it to check who they
 * are, `payment` when the card is charged or saved to be charged, `unclear` when the
 * document does not tell. Only `verification` ever lets a card be filled without a press.
 */
export const cardPurposeSchema = v.picklist(["verification", "payment", "unclear"]);
export type CardPurpose = v.InferOutput<typeof cardPurposeSchema>;

/**
 * Whether a document may ask for the paying bank account's last four digits (ADR 0035
 * amendment of 2026-12-25): only one judged a check of the card (`verification`) that names
 * the card's expiry date or security code beside them, and no other card detail. A payment
 * form never does, and the digits are never asked for alone.
 */
export const accountDigitsAsked = (
  purpose: CardPurpose,
  details: readonly { field: CardDetail }[],
): boolean => {
  const others = details.filter(({ field }) => field !== "account-last-4");
  return (
    purpose === "verification" &&
    others.length > 0 &&
    others.every(({ field }) => field === "card-expiry" || field === "card-code")
  );
};

/** Why the model named no card inputs. */
export const cardFormAbstentionSchema = v.picklist([
  "no-card-form",
  "ambiguous",
  "insufficient-evidence",
  "unsafe-instructions",
]);

/**
 * The answer to a card judgement: the document's card inputs, what it asks for the card
 * for (`purpose`), and for a top document each frame's role, which the device keeps (nothing is stored on the service); an abstention, a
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
        purpose: cardPurposeSchema,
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
      v.check(
        ({ purpose, details }) =>
          !details.some(({ field }) => field === "account-last-4") ||
          accountDigitsAsked(purpose, details),
        "A bank account's digits are asked for only beside a checked card's expiry date or code",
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
 * Whether a judged answer fits the request it answers, as the device checks it before
 * keeping it (ADR 0035 amendment of 2026-12-11): each input one of the request's candidates,
 * once, and frames only for a top document, each one of the request's, once, and named
 * `same-site` only when it is of the page's site ({@link cardFrameRoleFits}). The service
 * checks the same, and more, before it answers (`validateCardForm`).
 */
export function cardFormResultFits(
  request: Pick<CardFormRequest, "document" | "observation" | "frames">,
  result: Pick<Extract<CardFormResult, { status: "judged" }>, "details" | "frames">,
): boolean {
  const candidates = result.details.map((detail) => detail.candidate);
  const frames = (result.frames ?? []).map((frame) => frame.frame);
  return (
    new Set(candidates).size === candidates.length &&
    candidates.every((id) => request.observation.candidates.some((entry) => entry.id === id)) &&
    (result.frames === undefined || request.document === "top") &&
    new Set(frames).size === frames.length &&
    (result.frames ?? []).every((named) => {
      const frame = (request.frames ?? []).find((entry) => entry.id === named.frame);
      return (
        frame !== undefined && cardFrameRoleFits(request.observation.origin, frame, named.role)
      );
    })
  );
}

/**
 * Whether a frame's origin, as the browser gave it, is the page's own or of the page's
 * site: the same registrable domain on the page's scheme or on `https:`, so an `https:`
 * frame on an `http:` page of the same site is the page's own, but an `http:` frame on an
 * `https:` page, which anyone on the network can change, never is.
 */
export function cardFrameOfPageSite(pageOrigin: string, origin: string | undefined): boolean {
  if (origin === undefined) return false;
  if (origin === pageOrigin) return true;
  const scheme = URL.parse(origin)?.protocol;
  if (scheme !== URL.parse(pageOrigin)?.protocol && scheme !== "https:") return false;
  const site = registrableSite(pageOrigin);
  return site !== undefined && registrableSite(origin) === site;
}

/**
 * The role each frame of a payment page is filled by (ADR 0035 amendment of 2026-12-11: "a
 * nested frame is judged by its outermost frame of another site"), from the frames the
 * device bound with their origins as the browser gave them and the nearest listed frame
 * around each (`parent`), the page's origin and the top page's judged roles. Walking from
 * the top down a frame's chain, a frame whose origin is the page's or of the page's site
 * (`registrableSite`) is `same-site` whatever the judgement said; the first one that is
 * not, the outermost frame of another site, decides for itself and every frame inside it:
 * its judged `payment-provider` role, or none of the fillable ones. So a payment service's
 * frame inside an advertisement's frame takes the advertisement's role, and a payment
 * service's frame inside a frame of the page's own site takes the role the top page's
 * judgement gave it. A frame of the page's registrable domain on `http:` on an `https:`
 * page is of another site; an `https:` one on an `http:` page is of the page's site. An outermost frame of another site
 * without an origin, as a sandboxed one or one whose origin is no HTTP(S) origin
 * (`loginOriginSchema`), gives itself and every frame inside it none, whatever the
 * judgement said: nothing tells what it is, so it is never filled (the agent's choice).
 * A frame whose chain names a frame not listed, or loops, gets none. Read each role with
 * `cardFrameFillable`.
 */
export function cardFrameFillRoles(
  pageOrigin: string,
  frames: readonly { id: string; origin?: string | undefined; parent?: string | undefined }[],
  judged: readonly { frame: string; role: CardFrameRole }[] = [],
): Map<string, CardFrameRole | undefined> {
  const byId = new Map(frames.map((frame) => [frame.id, frame]));
  const roles = new Map<string, CardFrameRole | undefined>();
  for (const frame of frames) {
    // The chain from this frame up to the top page, outermost last.
    const chain: (typeof frames)[number][] = [];
    let complete = true;
    for (let at: (typeof frames)[number] | undefined = frame; at;) {
      if (chain.includes(at)) {
        complete = false;
        break;
      }
      chain.push(at);
      if (at.parent === undefined) break;
      at = byId.get(at.parent);
      if (!at) complete = false;
    }
    if (!complete) {
      roles.set(frame.id, undefined);
      continue;
    }
    const outermost = [...chain]
      .reverse()
      .find((at) => !cardFrameOfPageSite(pageOrigin, at.origin));
    if (!outermost) {
      roles.set(frame.id, "same-site");
      continue;
    }
    if (outermost.origin === undefined || !v.is(loginOriginSchema, outermost.origin)) {
      roles.set(frame.id, undefined);
      continue;
    }
    const role = judged.find((entry) => entry.frame === outermost.id)?.role;
    roles.set(frame.id, role === "same-site" ? undefined : role);
  }
  return roles;
}

/**
 * One document of a payment page as the device has judged it: the top document, or a
 * frame's own with the role the top page's judgement gave the frame, as
 * {@link cardFrameFillRoles} reads it (for a nested frame, its outermost frame of another
 * site's; `same-site` for a frame of the page's site; none when the judgement named none),
 * and the card details its own judgement named, with a split value's part and format.
 */
export type JudgedCardDocument = {
  details: readonly Pick<CardFormDetail, "field" | "part" | "format">[];
} & ({ document: "top" } | { document: "frame"; role: CardFrameRole | undefined });

/**
 * Whether a payment page's judged documents make one card form (ADR 0035 amendment of
 * 2026-12-11): across the top document and the frames whose role may be filled
 * ({@link cardFrameFillable}), a card number with an expiry date or security code, and no
 * detail named in more than one of them, which would be two forms, except a split
 * expiry date whose parts the documents share out: a payment service may put the month
 * and the year each in a frame of its own (the agent's choice). Such a detail is named
 * only as parts in every document, no part twice, and counts once its parts together
 * make the date ({@link detailPartsFit}); a month alone names no expiry date. A card
 * number's digit groups are cut by their own document's inputs, so they are never shared
 * out: a document's judgement names all of them or none (`validateCardForm`). Frames that
 * may not be filled count for nothing, so a card completed only by an `unclear` or
 * `unrelated` frame is not complete.
 */
export function cardFormComplete(documents: readonly JudgedCardDocument[]): boolean {
  const named = new Map<CardDetail, JudgedCardDocument["details"][number][][]>();
  for (const judged of documents) {
    if (judged.document === "frame" && !cardFrameFillable(judged.role)) continue;
    for (const [field, entries] of Map.groupBy(judged.details, (detail) => detail.field))
      named.set(field, [...(named.get(field) ?? []), entries]);
  }
  const present = new Set<CardDetail>();
  for (const [field, namings] of named) {
    const parts = namings.flat();
    if (namings.length === 1 && parts.every((entry) => entry.part === undefined)) {
      present.add(field);
      continue;
    }
    if (namings.length > 1) {
      const names = parts.map((entry) => entry.part);
      if (names.some((part) => typeof part !== "string") || new Set(names).size !== names.length)
        return false;
    }
    // One document's digit groups make a number, as its judgement was checked.
    if (parts.every((entry) => typeof entry.part === "number")) present.add(field);
    else if (
      detailPartsFit(
        field,
        parts.map((entry) => ({
          part: entry.part as "month" | "year",
          format: entry.format as DetailPartFormat | undefined,
        })),
      )
    )
      present.add(field);
  }
  return present.has("card-number") && (present.has("card-expiry") || present.has("card-code"));
}

/**
 * Whether a page's judged documents show a card verification form (ADR 0035 amendment of
 * 2026-12-25): a form that asks for the expiry date and the security code of a card the
 * site already knows, as a card issuer's page after its login does. The top document alone
 * names inputs, and they are exactly one whole expiry date, in one input or as its month
 * and year ({@link detailPartsFit}), and one security code: a page that asks for the code
 * alone, as a shop's last step for a saved card does, is none, and neither is one that
 * asks for the card's number, name or brand. It may also ask once for the last four digits
 * of the bank account the card is paid from (`account-last-4`). A frame the judgement called the payment
 * service or could not place, or one that names a card input of its own, makes it none.
 * That the inputs are in one form of the document was checked with the judgement.
 */
export function cardVerificationForm(documents: readonly JudgedCardDocument[]): boolean {
  const tops = documents.filter((judged) => judged.document === "top");
  if (tops.length !== 1) return false;
  for (const judged of documents)
    if (
      judged.document === "frame" &&
      (judged.role === "payment-provider" || judged.role === "unclear" || judged.details.length > 0)
    )
      return false;
  const { details } = tops[0]!;
  const expiry = details.filter((detail) => detail.field === "card-expiry");
  const code = details.filter((detail) => detail.field === "card-code");
  const account = details.filter((detail) => detail.field === "account-last-4");
  if (code.length !== 1 || code[0]!.part !== undefined || account.length > 1) return false;
  if (expiry.length + code.length + account.length !== details.length) return false;
  if (expiry.length === 1) return expiry[0]!.part === undefined;
  return (
    new Set(expiry.map((entry) => entry.part)).size === expiry.length &&
    detailPartsFit(
      "card-expiry",
      expiry.map((entry) => ({
        part: entry.part as "month" | "year",
        format: entry.format as DetailPartFormat | undefined,
      })),
    )
  );
}
