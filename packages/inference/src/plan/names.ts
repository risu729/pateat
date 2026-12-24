import {
  customSlotIdSchema,
  fillRoles,
  recipeSlotIdSchema,
  reservedSlotIds,
  type LoginObservation,
  type ObservedCandidate,
  type SavedLoginBinding,
  type SemanticSlot,
} from "@pateat/contracts";
import * as v from "valibot";
import type { PagePlan } from "./types";

/** The longest recipe slot ID (`recipeSlotIdSchema`). */
const MAX_SLOT_NAME = 60;
/** The marks the extractor leaves in observed text in place of what it redacted. */
const redactedText = /\[(?:number|email|masked|account)\]/u;
/**
 * NFKC without invisible characters (`Default_Ignorable_Code_Point`, such as variation
 * selectors and the Hangul filler), with whitespace collapsed to single spaces and trimmed.
 */
const tidy = (text: string) =>
  text
    .normalize("NFKC")
    .replaceAll(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replaceAll(/\s+/gu, " ")
    .trim();
/** `text` cut to at most `length` UTF-16 units, never inside a character, then trimmed. */
function cut(text: string, length: number): string {
  let kept = "";
  for (const character of text) {
    if (kept.length + character.length > length) break;
    kept += character;
  }
  return kept.trimEnd();
}
/**
 * A field's label without a trailing copy of its placeholder or description, as a
 * `<label>` that also holds the hint `半角数字3桁` gives `店番 半角数字3桁`. A copy that
 * continues a Latin word or number, as `word` in `Keyword`, stays.
 */
function ownLabel(label: string, hints: readonly (string | undefined)[]): string {
  let own = label;
  for (const hint of hints) {
    if (!hint || own.length <= hint.length || !own.endsWith(hint)) continue;
    const rest = own.slice(0, -hint.length);
    if (/[A-Za-z0-9]$/u.test(rest) && /^[A-Za-z0-9]/u.test(hint)) continue;
    own = rest.trimEnd();
  }
  return own;
}
/**
 * The page's own name for a field, for its custom-field slot (ADR 0027): the first of its
 * label, placeholder, description and `id`, `name` or test ID locator value that gives a
 * name. Each is taken in NFKC without invisible characters and with whitespace collapsed
 * (`tidy`), the label without a trailing copy of the placeholder or description
 * (`ownLabel`), and cut to 60 characters. Text that redaction marked or that holds a
 * number anywhere, even past the cut, gives none, as a label locator's (ADR 0037), so a
 * value the page shows back never becomes a slot ID.
 */
function fieldText(candidate: ObservedCandidate): string | undefined {
  const placeholder = candidate.placeholder && tidy(candidate.placeholder);
  const description = candidate.description && tidy(candidate.description);
  const { by, value } = candidate.target;
  // An attribute a component reuses inside every host (ADR 0070), such as `input`, names
  // no field; its host's would, but a slot is named by the field's own text first.
  const within = "within" in candidate.target && candidate.target.within;
  const sources = [
    candidate.label && ownLabel(tidy(candidate.label), [placeholder, description]),
    placeholder,
    description,
    (by === "id" ||
      by === "name" ||
      by === "test-id" ||
      by === "data-test" ||
      by === "password-form-name") &&
    !within
      ? tidy(value)
      : undefined,
  ];
  for (const source of sources) {
    // Checked whole, so a mark or number past the cut still skips the text.
    if (!source || redactedText.test(source) || /\p{Number}/u.test(source)) continue;
    const text = cut(source, MAX_SLOT_NAME);
    if (v.is(recipeSlotIdSchema, text)) return text;
  }
  return undefined;
}
const fold = (name: string) => name.toLowerCase();

/**
 * The slot name each custom-field request slot carries from the owner's saved bindings of
 * the recipe being generated (ADR 0027, amended 2026-10-19): the `slot` of the binding
 * entries whose field is the slot's custom field, by the same name and, for a duplicate
 * name, the same position and count. A field the bindings give different names, as two
 * accounts may, carries none, and built-in fields (`username`, `password`, `totp`) are
 * never matched. Only slot names and field references are read; a name is checked where
 * it is used ({@link customSlotNames}).
 */
export function carriedSlotNames(
  slots: readonly Pick<SemanticSlot, "id" | "fieldName" | "fieldPosition">[],
  bindings: readonly Pick<SavedLoginBinding, "slots">[],
): Map<string, string> {
  const carried = new Map<string, string>();
  for (const { id, fieldName, fieldPosition } of slots) {
    if (fieldName === undefined) continue;
    const names = new Set(
      bindings.flatMap((binding) =>
        binding.slots.flatMap(({ slot, field }) =>
          typeof field === "object" &&
          field.custom === fieldName &&
          field.position === fieldPosition?.position &&
          field.count === fieldPosition?.count
            ? [slot]
            : [],
        ),
      ),
    );
    const [name, ...others] = names;
    if (name !== undefined && others.length === 0) carried.set(id, name);
  }
  return carried;
}

/**
 * The recipe slot ID of each custom-field slot (one with a `fieldName`) the sets fill,
 * from the page's own text for its element (ADR 0027): `fieldText`, or else `field N` on
 * an English page and `欄 N` on another, N counting the page's fill fields without a name
 * from the top. A slot that fills different elements in different sets is named from its
 * element in the first set that fills it. Without case, a name never equals a built-in
 * slot or a requested slot ID, nor another of the names, which are given in page order:
 * a later one takes a number after a space (`店番 2`). The model's answer never names a
 * slot, so neither the owner's field names nor the model's words become slot IDs, and,
 * without `carried`, an unchanged page always gives the same names. Fields of unknown
 * candidates are left out.
 *
 * `carried` holds the names the owner's saved bindings give request slots
 * ({@link carriedSlotNames}, ADR 0027 amended 2026-10-19). Each one that is a custom-field
 * slot ID and, without case, equals no built-in slot or requested slot ID is reserved
 * before any page text, whether or not this page fills its slot, so a page name equal to
 * one is numbered apart and a later page can still carry it. A filled slot keeps its
 * carried name unless another filled slot carries the same name, when both are named
 * from the page.
 */
export function customSlotNames(
  observation: Pick<LoginObservation, "language" | "candidates">,
  slots: readonly Pick<SemanticSlot, "id" | "fieldName">[],
  sets: readonly Pick<PagePlan, "fields">[],
  carried: ReadonlyMap<string, string> = new Map(),
): Map<string, string> {
  const custom = new Set(slots.flatMap((slot) => (slot.fieldName === undefined ? [] : [slot.id])));
  const at = new Map(observation.candidates.map((candidate, index) => [candidate.id, index]));
  const elements = new Map<string, number>();
  for (const field of sets.flatMap((set) => set.fields)) {
    const index = at.get(field.candidate);
    if (custom.has(field.slot) && index !== undefined && !elements.has(field.slot))
      elements.set(field.slot, index);
  }
  const unnamed = observation.candidates.filter(
    (candidate) =>
      (fillRoles as readonly string[]).includes(candidate.role) &&
      fieldText(candidate) === undefined,
  );
  const fallback = observation.language === "en" ? "field" : "欄";
  const taken = new Set([...reservedSlotIds, ...slots.map((slot) => slot.id)].map(fold));
  const names = new Map<string, string>();
  // Every request slot's valid carried name, filled here or not, by its folded form.
  const claims = new Map<string, string[]>();
  for (const slot of custom) {
    const name = carried.get(slot);
    if (name === undefined || !v.is(customSlotIdSchema, name) || taken.has(fold(name))) continue;
    claims.set(fold(name), [...(claims.get(fold(name)) ?? []), slot]);
  }
  for (const [name, claimants] of claims) {
    taken.add(name);
    const filled = claimants.filter((slot) => elements.has(slot));
    if (filled.length === 1) names.set(filled[0]!, carried.get(filled[0]!)!);
  }
  for (const [slot, index] of [...elements].sort((left, right) => left[1] - right[1])) {
    if (names.has(slot)) continue;
    const candidate = observation.candidates[index]!;
    const base = fieldText(candidate) ?? `${fallback} ${unnamed.indexOf(candidate) + 1}`;
    let name = base;
    for (let count = 2; taken.has(fold(name)); count += 1)
      name = `${cut(base, MAX_SLOT_NAME - ` ${count}`.length)} ${count}`;
    taken.add(fold(name));
    names.set(slot, name);
  }
  return names;
}
