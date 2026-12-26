import * as v from "valibot";
import { deviceModelCallSchema, deviceModelSchema } from "./device-model";
import {
  generationFailureSchema,
  generationOutputRejectionSchema,
  generationUnavailableReasonSchema,
} from "./generation";
import { loginOriginSchema } from "./login/targets";

// The choice of a card for a card verification form by the names of the vault's items (ADR
// 0035, second card amendment of 2026-12-25): asked only when the names decide nothing on
// the device. The one request that carries item names (owner, 2026-12-25 17:46 UTC); it
// holds nothing of the page but its origin, and no number, brand or last digit of a card.

/** The most cards one request names; a vault account with more is not asked about. */
export const MAX_CARD_CHOICES = 100;
/** The longest item name a request holds, in characters. */
export const MAX_CARD_CHOICE_NAME = 128;

const digitRun = /\p{Nd}{4,}/u;
/** What an email address holds before its `@`, one character of it. */
const localPart = /[\w.%+-]/u;

/**
 * A word that holds an `@` with its email address as `[email]`: what is surely the address
 * alone, so Japanese text right beside it stays, else the whole word. In linear time, for
 * any name.
 */
function maskedAddress(word: string): string {
  const [before, after, ...more] = word.split("@");
  if (before === undefined || after === undefined) return word;
  let start = before.length;
  while (start > 0 && localPart.test(before[start - 1]!)) start -= 1;
  const domain = /^[\w-]+(?:\.[\w-]+)+/u.exec(after)?.[0];
  return start === before.length || domain === undefined || more.length
    ? "[email]"
    : `${before.slice(0, start)}[email]${after.slice(domain.length)}`;
}

/**
 * An item's name as it may leave the device: in NFKC on one line, each run of four or more
 * digits as `[number]`, each email address as `[email]`, and cut to
 * {@link MAX_CARD_CHOICE_NAME} characters. Empty when nothing is left of it.
 */
export function maskedItemName(name: string): string {
  const masked = name
    .normalize("NFKC")
    .replaceAll(/[\p{C}\s]+/gu, " ")
    .split(" ")
    .map(maskedAddress)
    .join(" ")
    .replaceAll(new RegExp(digitRun, "gu"), "[number]")
    .trim();
  return [...masked].slice(0, MAX_CARD_CHOICE_NAME).join("").trim();
}

const itemNameSchema = v.pipe(
  v.string(),
  v.minLength(1),
  // Characters outside the basic plane take two units.
  v.maxLength(2 * MAX_CARD_CHOICE_NAME),
  v.check((name) => !digitRun.test(name), "An item name shows a number of four or more digits"),
  v.check((name) => !name.includes("@"), "An item name shows an email address"),
);

/** A card's ID in one request, as `c1`; it says nothing of the vault item. */
export const cardChoiceIdSchema = v.pipe(v.string(), v.regex(/^c[1-9][0-9]{0,2}$/u));

/**
 * `POST /v1/card-choices`: which of `cards` a card verification form of `origin` asks for,
 * for the login item named `login`. Every name is hidden as {@link maskedItemName} does.
 */
export const cardChoiceRequestSchema = v.strictObject({
  version: v.literal(1),
  origin: v.pipe(loginOriginSchema, v.startsWith("https://")),
  login: itemNameSchema,
  cards: v.pipe(
    v.array(v.strictObject({ id: cardChoiceIdSchema, name: itemNameSchema })),
    v.minLength(1),
    v.maxLength(MAX_CARD_CHOICES),
    v.check(
      (cards) => new Set(cards.map((card) => card.id)).size === cards.length,
      "A card is named once",
    ),
  ),
  /** The device makes the model calls with its own key (ADR 0040). */
  deviceModel: v.optional(deviceModelSchema),
});
export type CardChoiceRequest = v.InferOutput<typeof cardChoiceRequestSchema>;

/**
 * Why the model chose no card: two fit equally, none clearly is of the page's issuer, or a
 * name tries to instruct it.
 */
export const cardChoiceAbstentionSchema = v.picklist([
  "ambiguous",
  "no-match",
  "unsafe-instructions",
]);
export type CardChoiceAbstention = v.InferOutput<typeof cardChoiceAbstentionSchema>;

/** The answer: one card's ID, an abstention, a failure, or why the model was not called. */
export const cardChoiceResultSchema = v.variant("status", [
  v.strictObject({
    version: v.literal(1),
    status: v.literal("chosen"),
    card: cardChoiceIdSchema,
  }),
  v.strictObject({
    version: v.literal(1),
    status: v.literal("abstained"),
    reason: cardChoiceAbstentionSchema,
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
]);
export type CardChoiceResult = v.InferOutput<typeof cardChoiceResultSchema>;
