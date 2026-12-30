import { namesSignInOnly } from "@pateat/contracts";
import { choosingRadio } from "../page/choice-radio";
import { closestAcross, composedParent, containsAcross, formOf, queryAll } from "../page/shadow";
import { renderedText } from "../page/text";
import { optionText } from "../page/trust-choice";
import { controls, typedFields } from "./extract-controls";
import { rawLimit } from "./extract-text";
import type { Found } from "./extract-types";

const elementOf = (entry: Found) =>
  entry.kind === "candidate" ? entry.draft.element : entry.element;
const isRadio = (element: Element): element is HTMLInputElement =>
  element instanceof HTMLInputElement && element.type === "radio";

/** What says that the person has no account, makes or wants one, or stays without. */
const denied =
  /[非未初新無]|はじめて|ない|なし|まだ|せず|たず|以外|ゲスト|なりたい|になる|になって|登録|作成|入会|希望|招待|今すぐ|メルマガ/u;
/** Whom an answer speaks of, and what leads there, at its end. */
const who = "(?:の?(?:方|かた|人|お客様|お客さま|場合))?(?:は|こちら|はこちら)?";
/** 「(site) 会員」, 「会員登録がお済みの方」, 「アカウントをお持ちの方」, 「ログインする」. */
const existingJa = new RegExp(
  `^(.{0,30}?)(?:会員|(?:会員)?ご?登録(?:が|は|を)?お?済み?|(?:会員(?:ID|番号)?|アカウント|ID)[をが]?お持ち|(?:ログイン|サインイン)(?:する)?)${who}$`,
  "u",
);
const existingEn =
  /^(?:(?:(?:i am|i'm|i have|already) )?(?:already )?(?:an? )?(?:(?:existing|returning|registered|current) )?(?:member|customer|user|account)s?(?: (?:log ?in|sign ?in))?|(?:log|sign) ?in|i already have an account)$/u;
/**
 * 「新規会員登録」, 「初めての方」, 「非会員」, 「ゲスト購入」, 「会員登録する」,
 * 「会員登録がお済みでない方」, 「アカウントをお持ちでない方」. Not 「会員番号をお持ちでない方」,
 * who may sign in by another identifier.
 */
const noneJa = [
  new RegExp(
    `^(?:新規(?:の?(?:会員|ユーザー|アカウント))?(?:ご?(?:登録|入会)|作成)?(?:する)?|(?:初めて|はじめて|初回)(?:ご?(?:利用|購入|注文|登録)(?:する|される|になる)?)?|非会員|未会員|未登録|(?:非会員|ゲスト)(?:で|として)?(?:ご?(?:購入|注文|利用)(?:する|される)?)?)${who}$`,
    "u",
  ),
  new RegExp(
    `^(?:まだ)?(?:会員(?:では?ない|以外)|(?:(?:会員)?ご?登録|アカウント)[がをは]?(?:お済みで(?:は)?ない|お持ちで(?:は)?ない|(?:持って|されて|して)?いない|ない))${who}$`,
    "u",
  ),
  new RegExp(
    `^(?:無料)?(?:(?:会員|ユーザー|アカウント)登録|アカウントを?作成|会員にな(?:る|りたい))(?:を?(?:する|ご?希望))?${who}$`,
    "u",
  ),
];
const noneEn =
  /^(?:(?:(?:i am|i'm) )?(?:an? )?(?:new|first[ -]time)(?: (?:here|customer|member|user|visitor|shopper|account|registration)s?)?|(?:(?:continue|check ?out|shop|order|buy) )?(?:as )?(?:a )?guest(?: checkout)?|(?:create|open) (?:an?|my|a new|new)?(?: ?account)|register|sign up|i (?:don't|do not) have an account(?: yet)?|(?:(?:i am|i'm) )?not (?:yet )?(?:registered|(?:an? )?(?:member|customer|user))(?: yet)?|non-?members?)$/u;

/** One answer in the form the wordings are written in: punctuation and extra spaces go. */
function plain(said: string): string {
  const text = said
    .normalize("NFKC")
    .replaceAll("\u2019", "'")
    .replaceAll(/[\s・,.、。!?:()[\]「」【】*]+/gu, " ")
    .trim();
  // Japanese has no spaces between words, so one there is layout.
  return /[\u3040-\u30ff\u4e00-\u9fff]/u.test(text) ? text.replaceAll(" ", "") : text.toLowerCase();
}
/**
 * Whether an answer is that of a person without an account, who makes one or stays a guest.
 * The whole answer must be a wording known for that: one that only denies something, as
 * 「保持しない」 or "Non-business account", says nothing of an account.
 */
function hasNone(said: string): boolean {
  const text = plain(said);
  return noneEn.test(text) || noneJa.some((wording) => wording.test(text));
}
/** Whether an answer is, as a whole, that of a person who signs in to an account they have. */
function signsIn(said: string): boolean {
  const text = plain(said);
  const named = existingJa.exec(text);
  return named ? !denied.test(named[1]!) : existingEn.test(text);
}

/**
 * What the answer `radio` reads as: its own label or the text right after it
 * (`optionText`), or where a table's cell holds the button alone, the next cell's text.
 * Empty when neither says anything.
 */
function answerText(radio: HTMLInputElement): string {
  const own = optionText(radio).trim();
  const cell = closestAcross(radio, "td, th");
  if (own !== "" || !cell || (radio.labels?.length ?? 0) > 0) return own;
  const next = cell.nextElementSibling;
  if (
    queryAll(cell, `${controls}, img`).length > 1 ||
    (renderedText(cell, rawLimit) ?? "").trim() !== "" ||
    !next ||
    queryAll(next, controls).length > 0
  )
    return "";
  return (renderedText(next, rawLimit) ?? "").trim();
}

/** The radio buttons of `radio`'s group, by the browser's own grouping, in document order. */
function groupOf(radio: HTMLInputElement): HTMLInputElement[] {
  const form = formOf(radio);
  const root = radio.getRootNode();
  return queryAll<HTMLInputElement>(radio.ownerDocument, "input[type='radio' i]").filter(
    (other) => other.name === radio.name && formOf(other) === form && other.getRootNode() === root,
  );
}

/** The part of the page that is one answer's: the largest around it with no other answer. */
function partOf(radio: HTMLInputElement, group: readonly HTMLInputElement[]): Element {
  let part: Element = radio;
  for (
    let around = composedParent(radio);
    around &&
    around !== radio.ownerDocument.body &&
    !around.matches("form") &&
    !group.some((other) => other !== radio && containsAcross(around!, other));
    around = composedParent(around)
  )
    part = around;
  return part;
}

/**
 * Whether the text right before the group's first button is an answer itself. The answers
 * then stand before their buttons, and each button would read as the next one's. A label
 * says whose it is, wherever it stands.
 */
function answersBefore(group: readonly HTMLInputElement[]): boolean {
  const first = group[0]!;
  if ((first.labels?.length ?? 0) > 0) return false;
  let common = composedParent(first);
  while (common && !group.every((one) => containsAcross(common!, one)))
    common = composedParent(common);
  if (!common) return false;
  const texts = first.ownerDocument.createTreeWalker(common, NodeFilter.SHOW_TEXT);
  let before = "";
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    if (!(node.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
    before = node.textContent?.trim() || before;
  }
  return hasNone(before) || signsIn(before);
}

/** Whether a button reads as the one that signs in. */
const signInButton = (element: Element) =>
  namesSignInOnly(
    element instanceof HTMLInputElement ? element.value : (renderedText(element, rawLimit) ?? ""),
  );

/**
 * The controls of `form` that a choice the page has already made leaves nothing to do with
 * (ADR 0016 amendment of 2026-12-30): the radio buttons of each group whose chosen answer
 * is that of a person who signs in while every other is that of one without an account, as
 * Yodobashi's 会員 beside 新規会員登録, and every control in the part of the page of such
 * another answer (`partOf`). Empty for a group with none chosen or with any other answer, as
 * one that says which identifier the field takes, and when what is left out holds a
 * password field, every other field, every button or one that signs in, or a field goes with
 * another answer without such a part (`choosingRadio`): its buttons stay controls the
 * sign-in may need.
 */
export function settledChoice(
  found: readonly Found[],
  form: HTMLFormElement | null,
): ReadonlySet<Element> {
  const entries = found.filter((entry) => entry.form === form);
  const elements: readonly Element[] = entries.map(elementOf);
  const fields = elements.filter((element) => element.matches(typedFields));
  const isPassword = (field: Element) =>
    field instanceof HTMLInputElement && field.type === "password";
  const buttons: readonly Element[] = entries.flatMap((entry) =>
    entry.kind === "candidate" && entry.draft.role === "button" ? [entry.draft.element] : [],
  );
  const settled = new Set<Element>();
  const seen = new Set<Element>();
  for (const radio of elements.filter(isRadio)) {
    if (seen.has(radio) || !radio.name) continue;
    const group = groupOf(radio);
    for (const one of group) seen.add(one);
    const chosen = group.find((one) => one.checked);
    const rest = group.filter((one) => one !== chosen);
    if (
      !chosen ||
      rest.length === 0 ||
      !signsIn(answerText(chosen)) ||
      !rest.every((one) => hasNone(answerText(one))) ||
      answersBefore(group)
    )
      continue;
    const parts = rest.map((one) => partOf(one, group));
    const others = elements.filter((element) =>
      parts.some((part) => containsAcross(part, element)),
    );
    const everyOne = (of: readonly Element[]) =>
      of.length > 0 && of.every((element) => others.includes(element));
    const goesWithOther = (field: Element) => {
      if (others.includes(field) || !(field instanceof HTMLInputElement)) return false;
      const answer = choosingRadio(field);
      return answer !== undefined && answer !== chosen && group.includes(answer);
    };
    if (
      everyOne(fields.filter((field) => !isPassword(field))) ||
      everyOne(buttons) ||
      others.some((element) => isPassword(element)) ||
      buttons.some((button) => others.includes(button) && signInButton(button)) ||
      fields.some(goesWithOther)
    )
      continue;
    for (const element of [...group, ...others]) settled.add(element);
  }
  return settled;
}
