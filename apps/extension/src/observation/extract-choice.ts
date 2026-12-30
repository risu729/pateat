import { namesNewAccount } from "@pateat/contracts";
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

/** What a person who has an account answers. An answer that says none of these is unknown. */
const existingWording =
  /会員|ログイン|サインイン|登録(?:が|は|を)?お?済|アカウント|お持ち|\b(?:members?|existing|returning|registered|accounts?|log ?in|sign ?in)\b/iu;
/** What says that the person has none, or stays without: 「非会員」, 「登録済みでない方」. */
const withoutWording =
  /[非未初新]|はじめて|ない|なし|ません|まだ|せず|たず|以外|なりたい|ゲスト|\b(?:not?|non|never|without|guest|first|new|become|need|request)\b|n['\u2019]t\b/iu;
/** 「会員登録がお済みの方」 speaks of registering, though it has been done. */
const registered = /(?:会員)?ご?登録(?:が|は|を)?お?済み?/gu;

/** Whether an answer is that of a person without an account, who makes one or stays a guest. */
const hasNone = (said: string) =>
  withoutWording.test(said) || namesNewAccount(said.replaceAll(registered, " "));
/** Whether an answer is that of a person who signs in to an account they have. */
const signsIn = (said: string) => existingWording.test(said) && !hasNone(said);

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
 * The controls of `form` that a choice the page has already made leaves nothing to do with
 * (ADR 0016 amendment of 2026-12-30): the radio buttons of each group whose chosen answer
 * is that of a person who signs in while every other is that of one without an account, as
 * Yodobashi's 会員 beside 新規会員登録, and every control in the part of the page of such
 * another answer (`partOf`). Empty for a group with none chosen or with any other answer, as
 * one that says which identifier the field takes, and when what is left out holds a
 * password field, every field or every button, or a field goes with another answer without
 * such a part (`choosingRadio`): its buttons stay controls the sign-in may need.
 */
export function settledChoice(
  found: readonly Found[],
  form: HTMLFormElement | null,
): ReadonlySet<Element> {
  const entries = found.filter((entry) => entry.form === form);
  const elements: readonly Element[] = entries.map(elementOf);
  const fields = elements.filter((element) => element.matches(typedFields));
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
      !rest.every((one) => hasNone(answerText(one)))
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
      everyOne(fields) ||
      everyOne(buttons) ||
      others.some((field) => field instanceof HTMLInputElement && field.type === "password") ||
      fields.some(goesWithOther)
    )
      continue;
    for (const element of [...group, ...others]) settled.add(element);
  }
  return settled;
}
