import * as v from "valibot";

/**
 * Chosen characters of a secret (ADR 0091): a page that asks for a few characters of a
 * password or another secret, each in its own one-character input or select, at positions
 * the page names next to each one and changes on every visit, as Santander International's
 * "1st", "2nd" and "8th" characters of the Log on Password. A recipe's fill field names the
 * first input and how many there are; the extension reads the positions on the page at fill
 * time, and the background answers with only the characters at those positions. This is
 * apart from a code split one digit per input (ADR 0027) and from an identifier split over
 * several inputs (ADR 0089), which both take a whole value.
 */
export const CHARACTER_MEMBERS = { min: 2, max: 4 } as const;

/** A recipe fill field's `characters`: how many inputs the page asks the characters in. */
export const charactersCountSchema = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(CHARACTER_MEMBERS.min),
  v.maxValue(CHARACTER_MEMBERS.max),
);

/** A position as the page names it, from 1 (`1st`, `first`, `character 1`, `1文字目`). */
export const CHARACTER_POSITION_MAX = 20;

/** The positions the extension read on the page, one per input, in page order. */
export const characterPositionsSchema = v.pipe(
  v.array(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(CHARACTER_POSITION_MAX))),
  v.minLength(CHARACTER_MEMBERS.min),
  v.maxLength(CHARACTER_MEMBERS.max),
);

/**
 * The characters of `value` at `positions` (ADR 0091), on the trusted side only, or
 * undefined when a bound does not hold: 2 to 4 positions, distinct and increasing, fewer
 * than the value's characters (code points), none past its last, and each character one
 * UTF-16 unit, as an input of `maxlength` 1 takes it. So a page that asks for every
 * character of a value, or for one it does not have, gets none of them.
 */
export function chosenCharacters(
  value: string,
  positions: readonly number[],
): string[] | undefined {
  if (!v.is(characterPositionsSchema, positions)) return undefined;
  if (positions.some((position, at) => at > 0 && position <= positions[at - 1]!)) return undefined;
  const characters = [...value];
  if (positions.length >= characters.length) return undefined;
  const chosen = positions.map((position) => characters[position - 1]);
  return chosen.every((character) => character !== undefined && character.length === 1)
    ? (chosen as string[])
    : undefined;
}

/**
 * Why a secret's value cannot give `count` chosen characters whatever positions the page
 * names (ADR 0091), as the local value check names it (ADR 0010): `missing-value`, or
 * `too-short` when the value has `count` characters or fewer; undefined otherwise. The
 * positions themselves are only known on the page at fill time.
 */
export function charactersMismatch(
  value: string | undefined,
  count: number,
): "missing-value" | "too-short" | undefined {
  if (value === undefined || value.length === 0) return "missing-value";
  return [...value].length > count ? undefined : "too-short";
}
