// The selects of a page that list countries for a phone number, by their calling codes, names
// or ISO codes (ADR 0061 amendment of 2026-12-30).

import { fieldLabel } from "../observation/extract-labels";
import { countriesIn, countryCoded, countryNamed } from "./country-names";
import { collapseText, widthFolded } from "./text";

/** A country's calling code in a text, with an area it names after it, as `+1 242`. */
export const CODE = /\+\s?(\d{1,4}(?:[\s-]\d{3,4}(?!\d))?)(?![\d-])/gu;
/** A code said in words, as 「国番号: 81」. */
const CODE_WORDS = /(?:国番号|国コード|country code)\s*[:(]?\s*(\d{1,4})(?!\d)/giu;
/** What names a field for a calling code. */
export const CODE_FIELD = /(?:country|calling|dial(?:l?ing)?)[\s_-]?code|国番号|国コード/iu;
const WITHOUT = /(?:国番号|国コード)[はを]?(?:なし|無し|不要|除)|without/iu;
/** A country that is not Japan and whose calling code the page does not say. */
export const UNKNOWN = "unknown";
/** The longest text right before a field that is its label. */
const LABEL_LIMIT = 20;

/**
 * The digits of the calling codes in use, with the four-digit ones under `+1`. A list of any
 * other small numbers, as the amounts 1 to 9 or two kinds of phone, holds one that is none.
 */
const CALLING =
  /^(?:1(?:[2-9]\d\d)?|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|(?:2[1-69]|3[578]|42|5[09]|6[7-9]|8[0578]|9[679])\d)$/u;
/** One number in a text, as a code without its `+`: `81`, `0081`, `1-242`, `JP 81`, `1 (US)`. */
const BARE = /^(?!-)(\D*?)(?:00)?([1-9]\d{0,3}|1[\s-]\d{3})(\D*)$/u;
/** What a list of numbers that are no codes is labelled with. */
const AMOUNT = /数量|個数|人数|枚数|回数|年齢|quantity|\bqty\b|amount|\bage\b/iu;
/** What an option says that stands for each country the list does not name. */
const OTHER = /^\P{L}*(?:その他|そのほか|\p{L}{0,4}以外|(?:others?|outside)(?!\p{L}))/iu;
const JAPAN_VALUE = /^(?:jp|jpn)$/iu;

export const folded = (text: string | null | undefined) => collapseText(widthFolded(text ?? ""));

/** The calling codes `text` names, as digits. */
export const codesIn = (text: string): string[] => [
  ...new Set(
    [...text.matchAll(CODE), ...text.matchAll(CODE_WORDS)].map((match) =>
      match[1]!.replace(/\D/gu, ""),
    ),
  ),
];

/** The one calling code `text` names. */
function codeIn(text: string): string | undefined {
  const codes = codesIn(text);
  return codes.length === 1 ? codes[0] : undefined;
}

/** Whether `text` ends in the `+` of the code that stands after it. */
export const endsInPlus = (text: string) => /(?<![A-Za-z\d])\+$/u.test(text);
/** Whether a label asks for a calling code, not for a number without one. */
export const labelsCode = (label: string) => CODE_FIELD.test(label) && !WITHOUT.test(label);
/** Whether `before`, the text right before a field, says that it holds a calling code. */
export const codeBefore = (before: string) =>
  endsInPlus(before) || (before.length <= LABEL_LIMIT && labelsCode(before));

/** `text` without its digits and marks: the letters and flags beside a number. */
const lettersOf = (text: string) => text.replace(/[^\p{L}\p{RI}]+/gu, " ").trim();

type Bare = { code: string; country: boolean };
/** The calling code `text` is without its `+`, alone or beside a country it may be of. */
function bareCode(text: string, document: Document): Bare | undefined {
  const [, before = "", digits, after = ""] = BARE.exec(text) ?? [];
  const code = digits?.replace(/\D/gu, "");
  if (code === undefined || !CALLING.test(code)) return undefined;
  const beside = lettersOf(`${before} ${after}`);
  if (beside === "") return { code, country: false };
  const country = countryCoded(beside) ?? countriesIn(beside, document)[0];
  // Another number beside Japan is something else of it, as the prefecture `JP-27`.
  return country && (country === "JP") === (code === "81") ? { code, country: true } : undefined;
}

/** The country whose ISO code `text` is, alone or beside a calling code, as `US` or `US 1`. */
const isoIn = (text: string, document: Document): string | undefined =>
  countryCoded(text) ??
  (bareCode(text, document)?.country ? countryCoded(lettersOf(text)) : undefined);

type Read = {
  option: HTMLOptionElement;
  /** A code with its `+`, and one without it in the text and in the value. */
  signed: string | undefined;
  text: Bare | undefined;
  value: Bare | undefined;
  /** The country by its name or flag, and by its ISO code, which only a whole list of them is. */
  named: string | undefined;
  coded: string | undefined;
  /** Whether its text is a line between options, and whether it is one for any other country. */
  line: boolean;
  other: boolean;
};

function read(option: HTMLOptionElement): Read {
  const document = option.ownerDocument;
  const text = folded(option.text);
  const value = folded(option.value);
  const signed = codeIn(text) ?? codeIn(value);
  const named = JAPAN_VALUE.test(value)
    ? "JP"
    : (countryNamed(text, document) ?? countriesIn(text, document)[0]);
  // A short word says what it is itself, as "Mr" with the value `mr`.
  const coded =
    isoIn(text, document) ??
    (/^\p{sc=Latin}{1,4}\.?$/u.test(text) ? undefined : isoIn(value.toUpperCase(), document));
  const unsaid = [signed, named, coded].every((entry) => entry === undefined);
  // "Other than Japan" names the one country it is not.
  const outside = signed === undefined && /^\P{L}*(?:other than|outside)(?!\p{L})/iu.test(text);
  return {
    option,
    signed,
    text: bareCode(text, document),
    // A value beside another number, as `1` of 「1日」, is no code.
    value: /\d/u.test(text) ? undefined : bareCode(value, document),
    named: outside ? undefined : named,
    coded: outside ? undefined : coded,
    // A picture, as a flag without a country's letters, may still be a country's, and so may an
    // option with no text whose value is a code. A row of 「ー」, a letter by itself, is a line.
    line:
      unsaid &&
      (text !== "" || bareCode(value, document) === undefined) &&
      /^[^\p{L}\p{N}\p{RI}\p{ExtPict}]*$/u.test(text.replace(/ー+/gu, "")),
    other: outside || (unsaid && OTHER.test(text)),
  };
}

/** Whether bare numbers are calling codes with nothing else to say so, as `1`, `44` and `81`. */
const surelyCodes = (codes: readonly string[]) =>
  codes.length > 1 &&
  (codes.includes("81") ||
    (codes.includes("1") && codes.some((code) => code.length > 1 && !code.endsWith("0"))));

/** A select that lists countries, and what its options stand for. */
export type CountryList = {
  /** Whether it says calling codes, so that it belongs to a phone number. */
  codes: boolean;
  /** The calling code of an option, as far as the list says it or it is Japan's. */
  codeOf: (option: HTMLOptionElement) => string | undefined;
  /** What an option says when it is shown: nothing for one like 「選択してください」. */
  says: (option: HTMLOptionElement) => string[];
};

/**
 * `select` as a list of countries: by calling codes or names that most options say, or by codes
 * without a `+` or ISO codes in the texts or values, where every option is one, or most are in a
 * list that is labelled as a country code's. `before` is the text right before it. `unread` for
 * one labelled so that says none of them, undefined for any other list. A line between options and
 * a single option for any other country do not count.
 */
export function countryList(
  select: HTMLSelectElement,
  before = "",
): CountryList | "unread" | undefined {
  const label = folded(fieldLabel(select));
  const labelled =
    codeBefore(before) || labelsCode(label) || CODE_FIELD.test(`${select.name} ${select.id}`);
  const all = [...select.options].map(read);
  const says = ({ signed, text, value, named, coded }: Read) =>
    [signed, text, value, named, coded].some((entry) => entry !== undefined);
  // The first option may ask to choose one, with no value of its own.
  const blank = (entry: Read) => {
    if (entry.line || entry.other) return entry.line;
    const { value, text } = entry.option;
    const first = entry === all[0] && (/^(?:0+|-\d*|none)$/iu.test(value) || value === text);
    return !says(entry) && (value === "" || (first && !/\d/u.test(text)));
  };
  const filled = all.filter((entry) => entry.option.value !== "" && !blank(entry));
  const others = filled.filter((entry) => entry.other);
  const entries = others.length === 1 ? filled.filter((entry) => !entry.other) : filled;
  const count = (test: (entry: Read) => unknown) =>
    entries.filter((entry) => test(entry) !== undefined).length;
  const most = (test: (entry: Read) => unknown) =>
    count(test) > 0 && count(test) * 2 >= entries.length;
  const whole = (test: (entry: Read) => unknown) =>
    labelled ? most(test) : entries.length > 0 && count(test) === entries.length;
  const sure = (bare: (entry: Read) => Bare | undefined) =>
    labelled ||
    entries.every((entry) => bare(entry)?.country) ||
    (!AMOUNT.test(`${label} ${before}`) &&
      surelyCodes(entries.flatMap((entry) => bare(entry)?.code ?? [])));
  const country = ({ named, coded }: Read) => named ?? coded;
  // A value that counts the countries, as 1, 2 and 3, gives Japan another number than its code.
  const valued = ({ named, coded, value }: Read) =>
    ({ JP: "81", US: "1" })[(named ?? coded) as string] ?? value?.code;
  const list = (codeOf: ((entry: Read) => string | undefined) | undefined): CountryList => {
    const known = new Map(all.map((entry) => [entry.option, entry]));
    const code = (option: HTMLOptionElement) => {
      const entry = known.get(option);
      // The number that such an option may have as its value is no country's code.
      if (!entry || entry.other) return undefined;
      return codeOf?.(entry) ?? (country(entry) === "JP" ? "81" : undefined);
    };
    return {
      codes: codeOf !== undefined,
      codeOf: code,
      says: (option) => {
        const entry = known.get(option);
        return !entry || blank(entry) ? [] : [code(option) ?? UNKNOWN];
      },
    };
  };
  if (most((entry) => entry.signed)) return list((entry) => entry.signed);
  const inText = (entry: Read) => entry.signed ?? entry.text?.code;
  if (whole(inText) && sure((entry) => entry.text)) return list(inText);
  if (most((entry) => entry.named) || whole(country)) {
    const checked = entries.filter((entry) => ["JP", "US"].includes(country(entry) ?? ""));
    const values =
      checked.length > 0 &&
      entries.every((entry) => entry.value && entry.value.code === valued(entry));
    return list(values ? (entry) => entry.value?.code : undefined);
  }
  if (whole((entry) => entry.value) && sure((entry) => entry.value))
    return list((entry) => entry.value?.code);
  return labelled ? "unread" : undefined;
}
