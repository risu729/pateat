import { QUESTION_MIN_LENGTH, questionText } from "@pateat/contracts";
import { renderedText } from "./text";
import { composedParent, queryAll } from "./shadow";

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
  const questions = new Set<string>();
  for (const block of text.split(BLOCK)) {
    const shown = block.normalize("NFKC").replaceAll(/\s+/gu, " ").trim();
    if (!shown || shown.endsWith(":")) continue;
    questions.add(questionText(shown));
    const colon = shown.indexOf(":");
    if (colon > 0 && colon <= PREFIX_LIMIT) questions.add(questionText(shown.slice(colon + 1)));
  }
  return questions;
}

/**
 * A question as a field is named after it, in its compared form: without a note in brackets
 * at its end, as 「（全角）」, and without the Japanese ending 「は」, 「は何ですか」 or
 * 「は何でしょうか」, which a name leaves out.
 */
const wholeName = (question: string) =>
  questionText(question.normalize("NFKC").replace(/\([^()]*\)\s*$/u, "")).replace(
    /は(?:(?:何|なに|なん)?(?:ですか|でしょうか)?)?$/u,
    "",
  );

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

/**
 * The region's whole questions as names (`wholeName`), one spelling each, without its links'
 * and buttons' texts.
 */
function wholeNames(region: Element): Set<string> {
  const names = new Set(
    [...wholeQuestions(region)].map((question) => spelled(wholeName(question))),
  );
  for (const control of queryAll(region, "a, button, [role=button], [role=link]"))
    names.delete(spelled(wholeName(control.textContent ?? "")));
  return names;
}

/**
 * Which of `asked` is the question shown for `input`. A `name` counts when the rendered
 * text of the input's region contains it; a `question` only when it is one of the
 * region's whole questions, and a `whole` only when it is one of them as a name
 * (`wholeName`). Each needs at least 4 characters. The longest one that
 * counts wins; undefined when none does or two of that length do.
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
          ? !(names ??= wholeNames(region)).has(spelled(wanted))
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
