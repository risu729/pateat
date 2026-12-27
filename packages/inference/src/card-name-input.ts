import type { CardNameFormat, CardNamePart, ObservedCandidate } from "@pateat/contracts";

// Which half of a card holder's name an input takes, and in which script it wants it, read
// from the input's own words (ADR 0035 amendment of 2026-12-27, the holder's name in kana).
// The model names the inputs only as `card-name`; the name itself never leaves the device.

type NameInput = Pick<
  ObservedCandidate,
  "label" | "placeholder" | "description" | "autocomplete" | "target"
>;

/** Words that hold 名 and yet name no given name: 氏名, 姓名, 名義, 名前, 名字. */
const wholeNames = /氏名|姓名|名義人?|名前|名字|名称|会員名|カード名/gu;
const familyWords =
  /姓|苗字|名字|(?<![\p{Script=Katakana}ー])セイ(?![\p{Script=Katakana}ー])|(?<!\p{Script=Hiragana})せい(?!\p{Script=Hiragana})|(?:family|last|sur)[\s_-]?name|(?<![a-z])sei(?![a-z])/iu;
const givenWords =
  /名|(?<![\p{Script=Katakana}ー])メイ(?![\p{Script=Katakana}ー])|(?<!\p{Script=Hiragana})めい(?!\p{Script=Hiragana})|(?:first|given|fore)[\s_-]?name|(?<![a-z])mei(?![a-z])/iu;

/** The half of the name a text names, none when it names both or neither. */
function partIn(text: string | undefined): CardNamePart | undefined {
  if (text === undefined) return undefined;
  const family = familyWords.test(text.replaceAll("姓名", ""));
  const given = givenWords.test(text.replaceAll(wholeNames, ""));
  return family === given ? undefined : family ? "family" : "given";
}

/** The id, name or test ID the page gave the input, which no person reads. */
const attributeOf = ({ target }: NameInput) =>
  target.by === "id" || target.by === "name" || target.by === "test-id" ? target.value : undefined;

/**
 * Which half of a holder's name `input` takes when a form splits the name over two inputs:
 * what its `autocomplete` says, else its label, its placeholder, its `id` or `name`, or its
 * description, the first of them that names one half and not the other.
 */
export function cardNamePart(input: NameInput): CardNamePart | undefined {
  if (input.autocomplete === "cc-family-name") return "family";
  if (input.autocomplete === "cc-given-name") return "given";
  return (
    partIn(input.label) ??
    partIn(input.placeholder) ??
    partIn(attributeOf(input)) ??
    partIn(input.description)
  );
}

const latinWords = /ローマ字|英字|英数|アルファベット|alphabet|roma(?:n|ji)|latin/iu;
const halfKanaWords = /半角\s*(?:カ|ｶ|フリ|ﾌﾘ)|[\uFF66-\uFF9D]/u;
const kanaWords = /カナ(?!ダ)|カタカナ|フリガナ|ヨミガナ|kana|furigana/iu;
const hiraganaWords = /ふりがな|ひらがな|よみがな|hiragana/iu;
const only = (script: string) => new RegExp(`^[${script}ー・\\s]+$`, "u");
const katakanaOnly = only("\\p{Script=Katakana}");
const hiraganaOnly = only("\\p{Script=Hiragana}");

/**
 * The script `input` wants the holder's name in, when its words say so: none says it is
 * typed as the card item holds it. A word for a script decides first (`カナ`, `ローマ字`), then
 * the placeholder's example, as `セイ` or JAL's `例：OOZORA` beside the label セイ, then a label
 * of kana alone and the `id` or `name`. `split`: the input takes half of the name, so an
 * example in kanji, as `山田`, is one of a name and not the words カードの名義.
 */
export function cardNameFormat(input: NameInput, split: boolean): CardNameFormat | undefined {
  const words = [input.label, input.placeholder, input.description].join("\n");
  if (latinWords.test(words)) return undefined;
  if (halfKanaWords.test(words)) return "half-kana";
  if (kanaWords.test(words)) return "kana";
  if (hiraganaWords.test(words)) return "hiragana";
  if (words.includes("漢字")) return "kanji";
  const example = (input.placeholder ?? "")
    .replace(/^\s*(?:例|ex\.?|e\.g\.?)\s*[:：）)]?\s*/iu, "")
    .trim();
  if (/\p{Script=Latin}/u.test(example)) return undefined;
  for (const text of [example, input.label?.trim() ?? ""]) {
    if (katakanaOnly.test(text)) return "kana";
    if (hiraganaOnly.test(text)) return "hiragana";
  }
  if (/furigana|kana/iu.test(attributeOf(input) ?? "")) return "kana";
  return split && /\p{Script=Han}/u.test(example.replaceAll(/[姓名]|苗字|名字|必須/gu, ""))
    ? "kanji"
    : undefined;
}
