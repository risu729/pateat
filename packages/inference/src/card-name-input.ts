import type { CardNameFormat, CardNamePart, ObservedCandidate } from "@pateat/contracts";

// Which half of a card holder's name an input takes, and in which script it wants it, read
// from the input's own words (ADR 0035 amendment of 2026-12-27, the holder's name in kana).
// The model names the inputs only as `card-name`; the name itself never leaves the device.

type NameInput = Pick<
  ObservedCandidate,
  "label" | "placeholder" | "description" | "autocomplete" | "target"
>;

/** セイ or メイ as a word of its own, not a part of another one. */
const kanaHalf = /(?<![\p{Script=Katakana}ー])(?:セイ|メイ)(?![\p{Script=Katakana}ー])/u;
const hiraganaHalf = /(?<!\p{Script=Hiragana})(?:せい|めい)(?!\p{Script=Hiragana})/u;
/** Words that hold 名 and yet name no given name: 氏名, 姓名, 名義, 名前, 名字. */
const wholeNames = /氏名|姓名|名義人?名?|所有者名|(?:会員|カード)名(?!義)|名前|名字|名称/gu;
const familyWords =
  /姓|苗字|名字|(?<![\p{Script=Katakana}ー])セイ(?![\p{Script=Katakana}ー])|(?<!\p{Script=Hiragana})せい(?!\p{Script=Hiragana})|(?:family|last|sur)[\s_-]?name|(?<![a-z])sei(?![a-z])/iu;
const givenWords =
  /名|(?<![\p{Script=Katakana}ー])メイ(?![\p{Script=Katakana}ー])|(?<!\p{Script=Hiragana})めい(?!\p{Script=Hiragana})|(?:first|given|fore)[\s_-]?name|(?<![a-z])mei(?![a-z])/iu;

/** The half of the name a text names, none when it names both or neither. */
function partIn(text: string | undefined): CardNamePart | undefined {
  if (text === undefined) return undefined;
  const plain = text.normalize("NFKC");
  const family = familyWords.test(plain.replaceAll("姓名", ""));
  const given = givenWords.test(plain.replaceAll(wholeNames, ""));
  return family === given ? undefined : family ? "family" : "given";
}

/** The words of the id, name or test ID the page gave the input (`cardNameSei`). */
const attributeOf = ({ target }: NameInput) =>
  target.by === "id" || target.by === "name" || target.by === "test-id"
    ? target.value.replaceAll(/(?<=[a-z])(?=[A-Z])/gu, " ")
    : undefined;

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

/** A text that says what an input does not take, as 漢字は使えません, tells no script. */
const refuses = /不可|(?:使え|使用でき|利用でき|入力でき|でき)ません|しないで|\bnot\b|cannot/iu;
const latinWords = /ローマ字|英字|英数|アルファベット|alphabet|roma(?:n|ji)|latin/iu;
const halfKanaWords = /半角\s*(?:カ|ｶ|フリ|ﾌﾘ)|[\uFF66-\uFF9D]/u;
const kanaWords = /カナ(?!ダ)|カタカナ|フリガナ|ヨミガナ|kana|furigana/iu;
const hiraganaWords = /ふりがな|ひらがな|よみがな|hiragana/iu;

/** What a text's own word for a script says: `latin` for Latin letters, none for no word. */
function scriptIn(text: string | undefined): CardNameFormat | "latin" | undefined {
  if (text === undefined || refuses.test(text)) return undefined;
  if (latinWords.test(text)) return "latin";
  if (halfKanaWords.test(text)) return "half-kana";
  if (kanaWords.test(text)) return "kana";
  if (hiraganaWords.test(text)) return "hiragana";
  return text.includes("漢字") ? "kanji" : undefined;
}

/** Words of a name input's own label in kana, which are no example of a name. */
const labelWords = /カード|ネーム|ホルダ|なまえ|めいぎ|メイギ/u;
const only = (script: string) => new RegExp(`^[${script}ー・\\s]+$`, "u");
const katakanaOnly = only("\\p{Script=Katakana}");
const hiraganaOnly = only("\\p{Script=Hiragana}");
const hanOnly = only("\\p{Script=Han}");
/** Words in kanji that say what to type and are no example of a name. */
const instructions = /氏名|姓名|名義人?|名前|名字|苗字|[姓名]|必須|任意|入力|半角|全角/gu;

/**
 * The script `input` wants the holder's name in, when its words say so: none says it is
 * typed as the card item holds it. A word for a script in the label or placeholder, else in
 * the description, decides first (`カナ`, `ローマ字`), then the placeholder's example, as `セイ`
 * or JAL's `例：OOZORA` beside the label セイ. `split`: the input takes half of the name, so
 * セイ or メイ in its label then asks for kana, and an example in kanji, as `山田`, for kanji.
 * The `id` or `name` decides last.
 */
export function cardNameFormat(input: NameInput, split: boolean): CardNameFormat | undefined {
  const { label = "", placeholder = "", description } = input;
  const named = scriptIn(`${label}\n${placeholder}`) ?? scriptIn(description);
  if (named !== undefined) return named === "latin" ? undefined : named;
  // One run of spaces at most, so a long one costs no more than its length.
  const example = placeholder
    .trim()
    .replace(/^[（(]?(?:例|ex\.?|e\.g\.?)\s*[:：）)]?/iu, "")
    .trim();
  if (/\p{Script=Latin}/u.test(example)) return undefined;
  if (!labelWords.test(example)) {
    if (katakanaOnly.test(example)) return "kana";
    if (hiraganaOnly.test(example)) return "hiragana";
  }
  if (split) {
    if (hanOnly.test(example.replaceAll(instructions, "").trim())) return "kanji";
    if (kanaHalf.test(`${label}\n${example}`)) return "kana";
    if (hiraganaHalf.test(`${label}\n${example}`)) return "hiragana";
  }
  return /furigana|kana/iu.test(attributeOf(input) ?? "") ? "kana" : undefined;
}
