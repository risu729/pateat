import type { CardNameFormat, CardNamePart } from "@pateat/contracts";
import { commonFamilyName, kanaOf } from "./card-holder-kana";

// The holder's name of a card as a payment form's input asks for it (ADR 0035 amendment of
// 2026-12-27): one half of it, in Latin letters as the card has it or in kana. Made in the
// service worker like every other card value, and sent to no service.

type Halves = Record<CardNamePart, string> & { japanese: boolean };

const japaneseText = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const titles = new Set(["MR", "MRS", "MS", "MISS", "MX", "DR"]);

/**
 * The family and given name in a card item's holder name, or undefined when it is one word.
 * A name with a comma or slash has its family name before it, and one in Japanese starts
 * with it. In Latin letters a card has the given name first (`TARO YAMADA`), unless only the
 * first word is a common Japanese family name (`YAMADA TARO`).
 */
export function holderNameHalves(stored: string): Halves | undefined {
  const text = stored.normalize("NFKC").trim();
  const japanese = japaneseText.test(text);
  const [before, after, ...more] = text.split(/[,/]/u).map((part) => part.trim());
  if (after !== undefined)
    return before && after && !more.length ? { family: before, given: after, japanese } : undefined;
  const words = text.split(/[\s・]+/u).filter(Boolean);
  if (words.length > 2 && titles.has(words[0]!.replace(/\.$/u, "").toUpperCase())) words.shift();
  if (words.length < 2) return undefined;
  const first = words[0]!;
  const last = words.at(-1)!;
  return japanese || (commonFamilyName(first) && !commonFamilyName(last))
    ? { family: first, given: words.slice(1).join(" "), japanese }
    : { family: last, given: words.slice(0, -1).join(" "), japanese };
}

/** One half of the name in katakana, or undefined when it is in kanji or not Japanese. */
function katakana(half: string, part: CardNamePart, japanese: boolean): string | undefined {
  if (japanese)
    return /^[\p{Script=Hiragana}\p{Script=Katakana}ー\s]+$/u.test(half)
      ? half.replaceAll(/[ぁ-ゖ]/gu, (kana) => String.fromCodePoint(kana.codePointAt(0)! + 0x60))
      : undefined;
  const words = half.split(/\s+/u).map((word) => kanaOf(word, part));
  return words.includes(undefined) ? undefined : words.join("");
}

/** Each full-width kana's half-width form; a voiced one's mark follows it (ガ is ｶﾞ). */
const halfWidth = new Map(
  Array.from({ length: 0xff9f - 0xff66 + 1 }, (_, at) => {
    const half = String.fromCodePoint(0xff66 + at);
    return [half.normalize("NFKC"), half];
  }),
);
const toHalfWidth = (kana: string) =>
  [...kana.normalize("NFD")].map((char) => halfWidth.get(char) ?? char).join("");

/**
 * What an input that asks for the holder's name gets, made from the card item's holder name
 * `stored`: the whole name or its `part`, as the item holds it, or in the script `format`
 * names. Kana come from a name in kana or in Latin letters, both halves or neither; a name
 * in kanji gives none, and only a name in kanji fills an input that asks for kanji.
 * Undefined, so the input is left to the person, when the name cannot be written so or
 * split.
 */
export function holderNameValue(
  stored: string,
  { part, format }: { part?: CardNamePart | undefined; format?: CardNameFormat | undefined },
): string | undefined {
  const whole = stored.trim();
  if (part === undefined && format === undefined) return whole || undefined;
  if (format === "kanji" && !/\p{Script=Han}/u.test(whole)) return undefined;
  if (part === undefined && format === "kanji") return whole;
  const halves = holderNameHalves(stored);
  if (!halves) return undefined;
  if (format === undefined || format === "kanji") return halves[part!];
  const family = katakana(halves.family, "family", halves.japanese);
  const given = katakana(halves.given, "given", halves.japanese);
  if (family === undefined || given === undefined) return undefined;
  const kana = part === undefined ? `${family}\u3000${given}` : { family, given }[part];
  if (format === "half-kana") return toHalfWidth(kana.replace("\u3000", " "));
  return format === "hiragana"
    ? kana.replaceAll(/[ァ-ヶ]/gu, (char) => String.fromCodePoint(char.codePointAt(0)! - 0x60))
    : kana;
}
