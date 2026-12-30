import { namesSecretAnswer, QUESTION_MIN_LENGTH, questionText } from "@pateat/contracts";
import { idList } from "../observation/extract-labels";
import { renderedText } from "./text";
import { composedParent, queryAll, treeOf } from "./shadow";

// The secret question a page asks beside an answer input (ADR 0061), matched against the
// names of the login item's custom fields, which people name after their questions, and
// against the questions the owner confirmed for fields named otherwise. Page text never
// leaves the content script: the worker sends the names, the document answers which one
// its question is.

export { questionText };

/** The most text read around an input when looking for its question. */
const QUESTION_TEXT_LIMIT = 4000;
/** Separates the region's text blocks; never part of a page's text. */
const BLOCK = "\u0000";
/** The longest label before a question, as in 「秘密の質問：」 or "Security question:". */
const PREFIX_LIMIT = 40;

/**
 * What an answer is filled under: a field's `name`, which the region's text must contain,
 * a `question` the owner confirmed, which must be one whole question shown there, or
 * `whole`, a field's name that nobody confirmed (`wholeName`).
 */
export type AskedQuestion =
  | { readonly name: string }
  | { readonly question: string }
  | { readonly whole: string };

/**
 * The part of the page that asks for `input`: its nearest ancestor that holds no other
 * input Pateat could fill, stopping at its form, so a question beside another answer
 * input never counts for this one.
 */
function questionRegion(input: HTMLInputElement): Element {
  let region: Element = input;
  for (let parent = composedParent(input); parent; parent = composedParent(parent)) {
    const others = queryAll(parent, "input, textarea").some(
      (other) =>
        other !== input &&
        !(
          other instanceof HTMLInputElement &&
          ["hidden", "submit", "button", "image", "reset", "checkbox", "radio"].includes(other.type)
        ),
    );
    if (others) break;
    region = parent;
    if (parent instanceof HTMLFormElement) break;
  }
  return region;
}

/**
 * The rendered text of the part of the page that asks for `input` (`questionRegion`), at
 * most 4,000 characters, or undefined when it is not shown.
 */
export function regionText(input: HTMLInputElement): string | undefined {
  return renderedText(questionRegion(input), QUESTION_TEXT_LIMIT)?.slice(0, QUESTION_TEXT_LIMIT);
}

/**
 * The whole questions the region shows, in their compared form: each text block (a block
 * element's own run of text, as rendering lays it out), and the same block without a short
 * label before its first colon. A block that ends in a colon is a label, not a question,
 * and a part of a block is never one.
 */
function wholeQuestions(region: Element): Set<string> {
  const text = renderedText(region, QUESTION_TEXT_LIMIT, { separator: BLOCK }) ?? "";
  return new Set(blocksOf(text).flatMap(questionsIn));
}

/** The text blocks of a text read with `BLOCK` between them, without the empty ones. */
const blocksOf = (text: string): string[] =>
  text
    .split(BLOCK)
    .map((block) => block.normalize("NFKC").replaceAll(/\s+/gu, " ").trim())
    .filter((block) => /[\p{L}\p{N}]/u.test(block));

/** The text after a block's short label, as 「秘密の質問：」, or undefined without one. */
function labelled(block: string): string | undefined {
  const colon = block.indexOf(":");
  return colon > 0 && colon <= PREFIX_LIMIT && colon < block.length - 1
    ? block.slice(colon + 1)
    : undefined;
}

/** A block as a question, and the same without its short label; none for a label alone. */
function questionsIn(block: string): string[] {
  if (block.endsWith(":")) return [];
  const rest = labelled(block);
  return [questionText(block), ...(rest === undefined ? [] : [questionText(rest)])];
}

/** The label of an answer's input that names no question: "Your answer", 「回答」. */
const ANSWER =
  /^(?:(?:your|the) )?answer$|^ご?(?:登録の|質問の|質問への)?(?:お?答え?|こたえ|回答|解答)欄?$/iu;
/** A note on how to fill an input: in brackets, a mark, or a sentence that asks for it. */
const NOTE =
  /^※|^\(.*\)$|^(?:必須|任意|required|optional)$|(?:ください|下さい|ます|です|(?:入力|使用|利用)できません)[。.]?$|^(?:please|enter)\b/iu;
/** The brackets a page puts around a question, as 「母親の旧姓は？」, or a word in a note. */
const QUOTES = /[「」『』""]/gu;
/** A note that quotes the button to press, as 「次へ」を押してください. */
const PRESS = /[」』"]\s*(?:ボタン)?を?(?:押|クリック|タップ|選択)/u;
/** The words of a hint on the characters or the length to type, as 「全角20文字以内」. */
const HINT_NOUN =
  /全角|半角|文字種?|英数字?|英字|英文字?|数字|記号|ひらがな|平仮名|カタカナ|片仮名|カナ|かな|漢字|ローマ字|アルファベット|スペース|空白|ハイフン|桁|characters?|chars?|letters?|digits?|numbers|numerals?|(?:full|half)-?width|alphanumerics?|katakana|hiragana|kanji|symbols?|spaces?/giu;
/** What else such a hint holds: numbers, limits and the words between them. */
const HINT_REST =
  /\d+|以内|以下|以上|未満|まで|から|最大|最小|最低|程度|大|小|のみ|だけ|または|又は|もしくは|および|及び|混在|使用|利用|入力|記入|指定|区別|不可|可能?|なし|無し|あり|不要|せず|して|する|しない|できません|できます|字|で|の|は|を|と|か|も|が|に|\b(?:up|to|at|least|most|max(?:imum)?|min(?:imum)?|no|more|less|fewer|than|or|and|between|from|only|in|with|without|of|use|using|upper|lower|case|uppercase|lowercase|long|length|not|allowed|be|must|are|is)\b/giu;

/** Whether a block speaks only of the characters or the length to type. */
const typingHint = (block: string): boolean => {
  const rest = block.replace(HINT_NOUN, " ");
  return rest !== block && !/[\p{L}\p{N}]/u.test(rest.replace(HINT_REST, " "));
};

/** Whether a block between a question and its input says nothing of which question it is. */
function besideQuestion(block: string): boolean {
  if (labelled(block) !== undefined || block.includes("?")) return false;
  if (typingHint(block)) return true;
  // What a note quotes may be the question, as in 「母親の旧姓」を入力してください.
  const quoted = [...block.matchAll(/[「『"]([^「」『』""]*)[」』"]/gu)].map(([, text]) => text!);
  const asks = (text: string) =>
    /[\p{L}\p{N}]/u.test(text) &&
    !namesSecretAnswer(text) &&
    !ANSWER.test(text) &&
    !typingHint(text);
  if (quoted.some(asks) && !PRESS.test(block)) return false;
  if (NOTE.test(block)) return true;
  const text = questionText(block.replace(/(?:\s*(?:\([^()]*\)|\*|必須|required))+$/iu, ""));
  return namesSecretAnswer(text) || ANSWER.test(text);
}

/**
 * A question as a field is named after it, in its compared form: without a note in brackets
 * at its end, as 「（全角）」, without the brackets a page puts around it (`QUOTES`), and without
 * the Japanese ending 「は」, 「は何ですか」 or 「は何でしょうか」, which a name leaves out.
 */
const wholeName = (question: string) =>
  questionText(
    question
      .normalize("NFKC")
      .replace(/\([^()]*\)\s*$/u, "")
      .replace(QUOTES, ""),
  ).replace(/は(?:(?:何|なに|なん)?(?:ですか|でしょうか)?)?$/u, "");

/**
 * Words of Japanese secret questions that are written in kanji or in kana with the same reading
 * and meaning, each beside the spelling both are compared in: moppy asks for
 * 「初めて飼ったペットの名前」, and a field may be named 「はじめて飼ったペットの名前」 (ADR 0061
 * amendment of 2026-12-25). Only for whole names: a part of a text could then read as another,
 * as 「一番」 in 「二十一番」.
 */
const SPELLINGS: readonly [RegExp, string][] = [
  [/初めて|始めて/gu, "はじめて"],
  [/一番/gu, "いちばん"],
  [/子供|子ども/gu, "こども"],
];

/** A `wholeName` in the one spelling it is compared in. */
const spelled = (name: string): string =>
  SPELLINGS.reduce((folded, [written, kana]) => folded.replaceAll(written, kana), name);

/** What a question's text leaves out: links and buttons, as one that changes the question. */
const CONTROLS = "a, button, [role=button], [role=link]";

/**
 * The question of `input` as names (`wholeName`), one spelling each: what labels it, else the
 * block of the region that stands right before it or its placeholder, past an answer's own label
 * or a note (`besideQuestion`). Another block, as the page's heading above the question, is
 * none: a field of that name would go in as the answer (ADR 0061 amendment of 2026-12-30).
 */
function standingNames(input: HTMLInputElement, region: Element): Set<string> {
  const read = (element: Element) =>
    renderedText(element, QUESTION_TEXT_LIMIT, { separator: BLOCK, skip: CONTROLS, until: input });
  const questionOf = (text: string | null | undefined): string[] => {
    // A text cut short does not reach the input.
    if (!text || text.length > QUESTION_TEXT_LIMIT) return [];
    const block = blocksOf(text).findLast((entry) => !besideQuestion(entry));
    return block === undefined ? [] : [block];
  };
  const labels = [
    ...idList(input, "aria-labelledby").flatMap((id) => treeOf(input).getElementById(id) ?? []),
    ...(input.labels ?? []),
  ];
  const own = [...labels.map(read), input.getAttribute("aria-label")].flatMap(questionOf);
  const blocks = own.length ? own : [read(region), input.placeholder].flatMap(questionOf);
  return new Set(blocks.flatMap(questionsIn).map((question) => spelled(wholeName(question))));
}

/**
 * Which of `asked` is the question shown for `input`. A `name` counts when the rendered
 * text of the input's region contains it; a `question` only when it is one of the
 * region's whole questions, and a `whole` only when it is, as a name, the one that labels the
 * input or stands right before it (`standingNames`). Each needs at least 4 characters. The
 * longest one that counts wins; undefined when none does or two of that length do.
 */
export function askedQuestion(
  input: HTMLInputElement,
  asked: readonly AskedQuestion[],
): number | undefined {
  const region = questionRegion(input);
  const text = renderedText(region, QUESTION_TEXT_LIMIT);
  if (text === undefined) return undefined;
  const shown = questionText(text);
  let questions: Set<string> | undefined;
  let names: Set<string> | undefined;
  let best: number | undefined;
  let bestLength = -1;
  let tie = false;
  asked.forEach((entry, index) => {
    const wanted =
      "whole" in entry
        ? wholeName(entry.whole)
        : questionText("name" in entry ? entry.name : entry.question);
    if (wanted.length < QUESTION_MIN_LENGTH) return;
    if (
      "name" in entry
        ? !shown.includes(wanted)
        : "whole" in entry
          ? !(names ??= standingNames(input, region)).has(spelled(wanted))
          : !(questions ??= wholeQuestions(region)).has(wanted)
    )
      return;
    // Two fields named after one question in two spellings are a tie too.
    const { length } = "whole" in entry ? spelled(wanted) : wanted;
    if (length > bestLength) {
      best = index;
      bestLength = length;
      tie = false;
    } else if (length === bestLength) tie = true;
  });
  return tie ? undefined : best;
}
