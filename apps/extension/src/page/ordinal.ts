import { CHARACTER_POSITION_MAX } from "@pateat/contracts";

/**
 * The position a page names next to one input of a secret's chosen characters (ADR 0091),
 * read from one piece of its text: the whole piece must be the ordinal phrase, so a label
 * such as `1st line of address` or `3 characters` names none. The forms read, ignoring
 * case and width (NFKC), with surrounding spaces and punctuation such as `:` or brackets
 * left out:
 *
 * - English: `1st` to `20th` (with the right suffix), `first` to `twentieth`, either
 *   followed by `character` or `letter`, and `character 3` or `letter 3`. `the` may come
 *   first.
 * - Japanese: `3文字目` and `3桁目`.
 *
 * `digit 1` and `1st digit` are not read: code inputs are labelled so (ADR 0027).
 */
export function ordinalPosition(text: string): number | undefined {
  const plain = text
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll(/\s+/gu, " ")
    .replace(/^[\s:.()[\]*#-]+|[\s:.()[\]*#-]+$/gu, "");
  const numbered =
    /^(?:the )?(\d{1,2})(st|nd|rd|th)(?: (?:character|letter))?$/u.exec(plain) ??
    /^(?:the )?(\d{1,2})( ?(?:文字目|桁目))$/u.exec(plain);
  if (numbered) {
    const number = Number(numbered[1]);
    const suffix = numbered[2]!.trim();
    if (numbered[1]!.startsWith("0")) return undefined;
    if (/^[a-z]+$/u.test(suffix) && suffix !== ordinalSuffix(number)) return undefined;
    return inRange(number);
  }
  const named = /^(?:character|letter) (\d{1,2})$/u.exec(plain);
  if (named && !named[1]!.startsWith("0")) return inRange(Number(named[1]));
  const word = /^(?:the )?([a-z]+)(?: (?:character|letter))?$/u.exec(plain);
  const at = word ? ordinalWords.indexOf(word[1]!) : -1;
  return at < 0 ? undefined : at + 1;
}

/**
 * Whether `text` mentions a position anywhere, so a page's description never carries a
 * position that changes on every visit (ADR 0091): an ordinal (`the 2nd and 5th
 * characters`, `the eighth character`), a numbered character, letter or digit, also in
 * the plural and as a list (`character 3`, `Character #3`, `Characters 2, 5 and 8`,
 * `letters 3 and 7`, `digits 1-4`), or `3文字目` and `3桁目`. A number before the word, as
 * in `8 characters long`, a 0 after it, as in `digits 0-9`, and a number past the
 * position cap, as in `remaining characters 140`, name no position.
 */
export function mentionsPosition(text: string): boolean {
  const plain = text.normalize("NFKC").toLowerCase();
  return (
    /\b\d{1,2}(?:st|nd|rd|th)\b/u.test(plain) ||
    /\b(?:character|letter|digit)s? ?(?:#|no\.|number)? ?(?:[1-9]|1\d|20)(?!\d)/u.test(plain) ||
    /\d ?(?:文字目|桁目)/u.test(plain) ||
    new RegExp(`\\b(?:${ordinalWords.join("|")}) (?:character|letter|digit)`, "u").test(plain)
  );
}

const ordinalWords = [
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
  "eleventh",
  "twelfth",
  "thirteenth",
  "fourteenth",
  "fifteenth",
  "sixteenth",
  "seventeenth",
  "eighteenth",
  "nineteenth",
  "twentieth",
];

/** The English suffix of `number` as an ordinal: `st`, `nd`, `rd` or `th`. */
function ordinalSuffix(number: number): string {
  if (number % 100 >= 11 && number % 100 <= 13) return "th";
  return ["th", "st", "nd", "rd"][number % 10] ?? "th";
}

const inRange = (number: number) =>
  number >= 1 && number <= CHARACTER_POSITION_MAX ? number : undefined;
