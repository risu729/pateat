// The countries a page names beside a phone number's input (ADR 0061 amendment of
// 2026-12-30), by the browser's own names for them in English, in Japanese and in the page's
// language. The number's country decides how it is typed, so another country's name matters as
// much as its calling code.

import { collapseText, widthFolded } from "./text";

/** Codes the browser names that are no country: groups, test locales and "unknown". */
const NO_COUNTRY = new Set(["EU", "EZ", "QO", "UN", "XA", "XB", "ZZ"]);
/** Everyday names the browser does not give. */
const ALSO: readonly [string, string][] = [
  ["USA", "US"],
  ["America", "US"],
  ["米国", "US"],
  ["日本国", "JP"],
];
const LETTERS = Array.from({ length: 26 }, (_, at) => String.fromCodePoint(65 + at));

type Names = {
  /** Every name, folded, to its country's ISO 3166-1 code. */
  whole: ReadonlyMap<string, string>;
  /** The names in Latin letters as words of a text; one of up to three letters in capitals. */
  words: RegExp;
  short: RegExp;
};

const folded = (text: string) => collapseText(widthFolded(text));
const known = new Map<string, Names>();

function namesFor(language: string): Names {
  const cached = known.get(language);
  if (cached) return cached;
  const whole = new Map<string, string>();
  for (const locale of new Set(["en", "ja", language]))
    for (const style of ["long", "short"] as const) {
      let names: Intl.DisplayNames;
      try {
        names = new Intl.DisplayNames([locale], { type: "region", style, fallback: "none" });
      } catch {
        // The page's `lang` is no language.
        continue;
      }
      for (const first of LETTERS)
        for (const second of LETTERS) {
          const code = first + second;
          const name = NO_COUNTRY.has(code) ? undefined : names.of(code);
          // The browser names `UK` as it does `GB`; the first code of a name is kept.
          if (name && !whole.has(folded(name).toLowerCase()))
            whole.set(folded(name).toLowerCase(), code);
        }
    }
  for (const [name, code] of ALSO) whole.set(name.toLowerCase(), code);
  const latin = [...whole.keys()].filter((name) =>
    /^\p{sc=Latin}[\p{sc=Latin}\P{L}]*$/u.test(name),
  );
  const pattern = (names: string[]) =>
    names
      // The longest first, as "Guinea-Bissau" before "Guinea".
      .sort((left, right) => right.length - left.length)
      .map((name) => RegExp.escape(name))
      .join("|");
  const around = (names: string) => `(?<![\\p{L}\\p{N}])(?:${names})(?![\\p{L}\\p{N}])`;
  const names: Names = {
    whole,
    words: new RegExp(around(pattern(latin.filter((name) => name.length > 3))), "giu"),
    short: new RegExp(
      around(pattern(latin.filter((name) => name.length <= 3).map((name) => name.toUpperCase()))),
      "gu",
    ),
  };
  known.set(language, names);
  return names;
}

const languageOf = (document: Document) => document.documentElement.lang.trim() || "en";

/** The country `text` as a whole is the name of, as its ISO 3166-1 code. */
export const countryNamed = (text: string, document: Document): string | undefined =>
  namesFor(languageOf(document)).whole.get(folded(text).toLowerCase());

/** The countries whose flags are in `text`, as emoji. */
const flagsIn = (text: string): string[] =>
  [...text.matchAll(/[\u{1F1E6}-\u{1F1FF}]{2}/gu)].map(([flag]) =>
    [...flag].map((letter) => String.fromCodePoint(letter.codePointAt(0)! - 0x1f1a5)).join(""),
  );

/**
 * The countries `text` names anywhere in it, by a name or a flag: a Latin name as whole words,
 * a Japanese one as a whole run of katakana or of kanji, so 「日本語」 is no country.
 */
export function countriesIn(text: string, document: Document): string[] {
  const { whole, words, short } = namesFor(languageOf(document));
  const plain = folded(text);
  const named = [
    plain,
    ...(plain.match(words) ?? []),
    ...(plain.match(short) ?? []),
    ...(plain.match(/[\p{sc=Katakana}ー・]+|\p{sc=Han}+/gu) ?? []),
  ].flatMap((name) => whole.get(name.toLowerCase()) ?? []);
  return [...new Set([...named, ...flagsIn(plain)])];
}
