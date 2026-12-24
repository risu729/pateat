import { recipeSlotIdSchema } from "../settings";
import { identifier, observedText, unique, textLength } from "./candidate";
import { showsCodeField } from "./code-fields";
import type { LoginObservation } from "./page";
import * as v from "valibot";

/** Character classes of a value shape, in their canonical order. */
export const valueCharacterClasses = [
  "ascii-digit",
  "ascii-letter",
  "ascii-symbol",
  "fullwidth",
  "space",
  "other",
] as const;

/**
 * Coarse shape of a visible identifier value (ADR 0010): its UTF-16 length, the
 * character classes it contains in canonical order, and whether it is email-shaped.
 * It never carries characters or their positions.
 */
export const valueShapeSchema = v.strictObject({
  length: textLength,
  classes: v.pipe(
    v.array(v.picklist(valueCharacterClasses)),
    v.minLength(1),
    v.check(
      (classes) =>
        classes.every(
          (entry, index) =>
            index === 0 ||
            valueCharacterClasses.indexOf(entry) >
              valueCharacterClasses.indexOf(classes[index - 1]!),
        ),
      "Use unique classes in canonical order",
    ),
  ),
  email: v.boolean(),
});

const fieldCount = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1000));

/**
 * A semantic slot the caller wants mapped. Values and account bindings are never part of
 * the model's input; the service matches a slot to the owner's saved bindings only to
 * keep their slot names (ADR 0027). `fieldName` is the user's name for an allowed vault
 * field, with `fieldPosition` among the item's custom fields of that name when several
 * share it (ADR 0013, ADR 0027). `hidden` is a Bitwarden Hidden custom field, filled
 * under the Hidden rule of ADR 0013. `valueShape` is allowed only on identifier slots
 * backed by a visible value (ADR 0010), so never on secret, hidden or one-time-code slots.
 */
export const semanticSlotSchema = v.pipe(
  v.strictObject({
    id: identifier,
    kind: v.picklist(["identifier", "secret", "hidden", "one-time-code"]),
    description: observedText,
    fieldName: v.optional(observedText),
    fieldPosition: v.optional(
      v.strictObject({ position: fieldCount, count: v.pipe(fieldCount, v.minValue(2)) }),
    ),
    valueShape: v.optional(valueShapeSchema),
  }),
  v.check(
    (slot) => slot.valueShape === undefined || slot.kind === "identifier",
    "Only identifier slots may carry a value shape",
  ),
  v.check(
    (slot) =>
      slot.fieldPosition === undefined ||
      (slot.fieldName !== undefined && slot.fieldPosition.position <= slot.fieldPosition.count),
    "A field position needs a field name and must be within its count",
  ),
);

export const semanticSlotsSchema = v.pipe(
  v.array(semanticSlotSchema),
  v.minLength(1),
  v.maxLength(20),
  v.check((slots) => unique(slots.map((slot) => slot.id)), "Duplicate slots"),
  v.check(
    (slots) =>
      unique(
        slots.flatMap(({ fieldName, fieldPosition }) =>
          fieldName === undefined
            ? []
            : [JSON.stringify([fieldName, fieldPosition?.position, fieldPosition?.count])],
        ),
      ),
    "Duplicate vault fields",
  ),
);

/** Slot IDs a custom-field slot may not take, in any case: the built-in slots keep theirs. */
export const reservedSlotIds = ["username", "password", "totp"] as const;

/**
 * The recipe slot ID of a custom-field slot (ADR 0027): any recipe slot ID other than a
 * built-in slot's, compared without case.
 */
export const customSlotIdSchema = v.pipe(
  recipeSlotIdSchema,
  v.check(
    (value) => !(reservedSlotIds as readonly string[]).includes(value.toLowerCase()),
    "Use a slot ID other than a built-in slot",
  ),
);

export type SemanticSlot = v.InferOutput<typeof semanticSlotSchema>;

export type ValueShape = v.InferOutput<typeof valueShapeSchema>;

/**
 * Slot meanings the extension sends for generation, one per built-in vault login field.
 * The real-page corpus sends the same ones, so its benchmark matches production.
 */
export const builtInLoginSlots = {
  username: {
    id: "username",
    kind: "identifier",
    description: "account username, email address or login ID",
  },
  password: { id: "password", kind: "secret", description: "account password" },
  totp: { id: "totp", kind: "one-time-code", description: "one-time authentication code" },
} as const satisfies Record<string, SemanticSlot>;

/**
 * Descriptions of custom-field slots by kind (ADR 0027). The field name carries the
 * meaning, so the description only says where the value comes from. The real-page corpus
 * sends the same ones.
 */
export const customFieldSlotDescriptions = {
  identifier: "value of the user's vault field named in fieldName",
  secret: "secret value of the user's vault field named in fieldName",
  hidden: "concealed value of the user's vault field named in fieldName, such as a PIN",
  "one-time-code": "one-time code from the user's vault field named in fieldName",
} as const satisfies Record<SemanticSlot["kind"], string>;

/**
 * The slots offered for a page: one-time-code slots only when the page shows a code field,
 * so the slots never tell the model whether an account has TOTP (ADR 0027).
 */
export function slotsForPage(
  observation: Pick<LoginObservation, "candidates">,
  slots: readonly SemanticSlot[],
): SemanticSlot[] {
  const code = showsCodeField(observation);
  return slots.filter((slot) => code || slot.kind !== "one-time-code");
}
