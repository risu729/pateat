import { cardHintInput } from "../observation/card-words";
import { inContent, type PageContent } from "./birth-date-parts";
import { findKeypad, keyLabel } from "./keypad";
import { presenceMiss } from "./presence";
import { closestAcross, composedParent, containsAcross, formOf, queryAll } from "./shadow";
import { codeMarked } from "./target-state";
import { visible } from "./targets";
import { buttonText, controlName, isButton, isScriptButton, scriptControls } from "./text";

// What a form of a page that only confirms who the person is asks for, and the one button that
// sends it (ADR 0035 amendments of 2026-12-31). Which words such a button may have is the
// caller's.

/** A field, also a checkbox drawn by its label alone, or an element that acts as one. */
const fieldKinds =
  "input, select, textarea, [contenteditable]:not([contenteditable='false' i]), [role='textbox' i], [role='combobox' i], [role='listbox' i], [role='checkbox' i], [role='radio' i], [role='switch' i], [role='spinbutton' i]";
const notFields = ["hidden", "submit", "button", "image", "reset"];
export const isValueControl = (element: Element): element is HTMLInputElement | HTMLSelectElement =>
  element instanceof HTMLInputElement || element instanceof HTMLSelectElement;

/** Every field the page shows, whatever form it is in. */
export function shownFields(document: Document): HTMLElement[] {
  return queryAll<HTMLElement>(document, fieldKinds).filter((element) => {
    if (!(element instanceof HTMLElement)) return false;
    if (element instanceof HTMLInputElement) {
      if (notFields.includes(element.type)) return false;
      if ([...(element.labels ?? [])].some(visible) && ["checkbox", "radio"].includes(element.type))
        return true;
    }
    return visible(element);
  });
}

/** The form a field or a button belongs to. */
export const ownerOf = (element: HTMLElement): Element | null =>
  isValueControl(element) || element instanceof HTMLTextAreaElement || isButton(element)
    ? formOf(element)
    : closestAcross(element, "form");

/**
 * Whether the page, whose fields are `asked`, asks for anything beside `own` that is a secret, or
 * that may go with them.
 */
export const asksBeside = (
  asked: readonly HTMLElement[],
  own: readonly HTMLElement[],
  content: PageContent,
): boolean =>
  asked.some((field) => {
    if (own.includes(field)) return false;
    if (field instanceof HTMLInputElement && (field.type === "password" || codeMarked(field)))
      return true;
    if (isValueControl(field) && cardHintInput(field)) return true;
    // Another form is sent alone; a field outside every form may go with them.
    return ownerOf(field) === null && inContent(content, field);
  });

const submits = (element: HTMLElement): boolean =>
  (element instanceof HTMLButtonElement && element.type === "submit") ||
  (element instanceof HTMLInputElement && ["submit", "image"].includes(element.type));
/** All that a button is called: its text, its accessible name and its tooltip. */
export const labelsOf = (button: HTMLElement): string[] =>
  [
    buttonText(button),
    controlName(button),
    button.getAttribute("aria-label"),
    button.getAttribute("title"),
  ].flatMap((name) => name?.trim() || []);

/** The part of the page that holds the fields and a button: their form, or around them. */
function partAround(
  form: HTMLFormElement | null,
  fields: readonly HTMLElement[],
  buttons: readonly HTMLElement[],
): Element | undefined {
  if (form) return form;
  const [first] = fields;
  for (let part = first ? composedParent(first) : null; part; part = composedParent(part)) {
    const around = part;
    if (
      fields.every((field) => containsAcross(around, field)) &&
      buttons.some((button) => containsAcross(around, button))
    )
      return around;
  }
  return undefined;
}

/**
 * Every button the page shows, whatever it is for, but those that only empty a form. With `says`
 * only those whose raw text or name matches it, which is read before anything of the layout.
 */
export const shownButtons = (document: Document, says?: RegExp): HTMLElement[] =>
  queryAll<HTMLElement>(document, `button, input, a, ${scriptControls}`).filter(
    (element) =>
      (!says ||
        [
          element.textContent,
          ...["value", "alt", "aria-label", "title"].map((name) => element.getAttribute(name)),
          // Its name stands elsewhere on the page.
          ...(element.hasAttribute("aria-labelledby") ? [controlName(element)] : []),
        ].some((text) => says.test(text ?? ""))) &&
      (isButton(element) ? element.type !== "reset" : isScriptButton(element)) &&
      visible(element),
  );

/** The one button that sends a form, and the part of the page that holds both. */
export interface OneButton {
  button: HTMLElement;
  part: Element;
}

/** What a button's text may say: that it only leaves, only sends, or is for another task. */
export interface ButtonWords {
  leaves: (text: string) => boolean;
  sends: (text: string) => boolean;
  other: (text: string) => boolean;
  /** The page may draw the keys of a software keyboard for the field, which are none of these. */
  keypad?: boolean;
}

/** What a software keyboard has beside its keys, to take a character back or show other keys. */
const keypadControls =
  /^(?:クリア|(?:全て?|すべて)?(?:消去|削除)|(?:1|一)文字(?:消去|削除)|消す|戻る|閉じる|(?:英字?)?[大小]文字|英字|数字|記号|clear|c|ac|delete|del|backspace|bs|back|close|shift|abc|123|[←⌫×✕])$/iu;
/** The controls of the software keyboard that the page draws for `field`. */
function keypadOf(document: Document, field: HTMLElement): (control: HTMLElement) => boolean {
  const box = findKeypad(document, field);
  return (control) =>
    box?.contains(control) === true &&
    (keyLabel(control) !== undefined ||
      labelsOf(control).every((text) => keypadControls.test(text.normalize("NFKC").trim())));
}

/**
 * The one button that sends `fields`, all of whose names only say so (`sends`): the form's only
 * submit button, or, where no native one submits it, its only button, but for those that only
 * leave the page. No other button of the content may be for another task (`other`).
 */
export function oneButton(
  document: Document,
  content: PageContent,
  form: HTMLFormElement | null,
  fields: readonly HTMLElement[],
  { leaves, sends, other, keypad }: ButtonWords,
): OneButton | undefined {
  const [first] = fields;
  const isKey = keypad && first ? keypadOf(document, first) : () => false;
  const shown = shownButtons(document);
  const part = partAround(form, fields, shown);
  if (!part) return undefined;
  const forward = shown.filter((entry) => {
    if (isKey(entry)) return false;
    const names = labelsOf(entry);
    return !names.length || !names.every(leaves);
  });
  const own = forward.filter((button) =>
    form ? ownerOf(button) === form : ownerOf(button) === null && containsAcross(part, button),
  );
  const native = form ? own.filter(submits) : [];
  const [button, ...more] = native.length ? native : own;
  if (
    !button ||
    more.length ||
    presenceMiss(button) !== undefined ||
    !labelsOf(button).length ||
    !labelsOf(button).every(sends) ||
    forward.some((entry) => inContent(content, entry) && labelsOf(entry).some(other))
  )
    return undefined;
  return { button, part };
}
