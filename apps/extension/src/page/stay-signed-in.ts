import {
  asksOnlyToStaySignedIn,
  namesStayingSignedIn,
  onlyCloses,
  onlyHelps,
  onlySignsIn,
} from "@pateat/contracts";
import { ownLabel } from "../observation/extract-labels";
import { showsAnyAmount } from "./amount";
import { control, takesClick } from "./code-destination";
import { flatContains, queryAll, shadowRootOf, textWalker, treeOf } from "./shadow";
import { visible } from "./targets";
import { controlText, openModals, renderedText } from "./text";

// The dialog a site opens over its code page before it signs in, to ask whether to stay signed
// in (ADR 0092 amendment of 2026-12-25). Nothing of its text leaves this file.

/** What the page showed before a code's button was pressed, which its dialog is told from. */
export interface BeforePress {
  readonly modals: ReadonlySet<Element>;
  /** The text of the pressed button. */
  readonly text: string | undefined;
}

const folded = (text: string) => text.normalize("NFKC").replaceAll(/\s+/gu, " ").trim();
const buttonLabel = (element: HTMLElement) => folded(controlText(element) ?? "") || undefined;

export const beforePress = (document: Document, button: HTMLElement): BeforePress => ({
  modals: new Set(openModals(document)),
  text: buttonLabel(button),
});

/** How much of the dialog's text is read; a longer one is left to the person. */
const questionLimit = 2000;

/** A field, or what a script draws as one. */
const fieldSelector =
  "input:not([type='hidden' i], [type='button' i], [type='submit' i]), select, textarea, [contenteditable]:not([contenteditable='false' i]), [aria-checked], [aria-selected], [aria-pressed], [role='checkbox' i], [role='switch' i], [role='radio' i], [role='textbox' i], [role='combobox' i], [role='listbox' i], [role='slider' i], [role='spinbutton' i]";
/** What may say or ask something that is not read here, or is not drawn yet. */
const unreadSelector =
  "iframe, frame, object, embed, canvas, video, audio, math, progress, meter, area, img:not([alt='']), svg text, svg foreignObject, svg image, [aria-busy='true' i], [role='progressbar' i], :not(:defined)";
/** A drawing that stands for words: one without a name is taken as decoration. */
const drawingSelector =
  "svg title, svg[aria-label], svg[aria-labelledby], [role='img' i]:not([aria-hidden='true' i])";
/** Text shown to the eye alone, and a script's own control that says nothing of itself. */
const hiddenSelector = "[aria-hidden='true' i], [inert]";
const stopSelector =
  "[tabindex]:not([tabindex^='-'], a, button, input, [role='button' i], [role='dialog' i], dialog)";

/** What stands for words that are not read: no known sentence or name. */
const unreadText = "?unread";
/** The text of each element that an attribute of `element` names by its ID. */
const referred = (element: Element, attribute: string) =>
  (element.getAttribute(attribute) ?? "").split(/\s+/u).flatMap((id) => {
    const named = id ? treeOf(element).getElementById(id) : null;
    return named ? [folded(named.textContent ?? "") || unreadText] : [];
  });
/** Every text a control goes by, each on its own: shown, read out or drawn. */
function namesOf(one: HTMLElement): string[] {
  const parts = [one, ...one.querySelectorAll("*")];
  // What a part draws into a shadow tree of its own, or takes from outside its own, is not read
  // here.
  if (parts.some((part) => shadowRootOf(part) || part.matches("slot"))) return [unreadText];
  const shown = textWalker(one, (text) => !text.parentElement?.closest("svg"));
  let text = "";
  for (let node = shown.nextNode(); node; node = shown.nextNode()) text += node.nodeValue;
  return [
    text,
    controlText(one) ?? "",
    ...parts.flatMap((part) =>
      ["aria-label", "title", "aria-description"].map((name) => part.getAttribute(name) ?? ""),
    ),
    ...parts.filter((part) => part.matches("svg title")).map((part) => part.textContent ?? ""),
    ...parts.flatMap((part) => referred(part, "aria-labelledby")),
    ...(one instanceof HTMLInputElement ? [one.value, one.alt] : []),
  ]
    .map(folded)
    .filter((name) => name !== "");
}
const goesBy = (one: HTMLElement, test: (text: string) => boolean) => {
  const names = namesOf(one);
  return names.length > 0 && names.every(test);
};

/**
 * The button that signs in without staying signed in, in the one modal dialog that the press of
 * a code's button opened: the only one there that says what the pressed button said. The dialog
 * asks only whether to stay signed in (`asksOnlyToStaySignedIn`), by one checkbox that is not
 * ticked, which stays so. It holds no other field, nothing that is not read here and no amount;
 * its other buttons only close it, and its links only help. Words a style sheet draws, and
 * those of a drawing without a name, are not seen. Undefined for any other dialog, which is the person's to answer.
 */
export function staySignedInAnswer(
  document: Document,
  pressed: HTMLElement,
  before: BeforePress,
): HTMLElement | undefined {
  const [modal, other] = openModals(document).filter((element) => !before.modals.has(element));
  // A form's own inputs may stand for its members, so a dialog that is one is not read.
  if (
    !modal ||
    modal instanceof HTMLFormElement ||
    other ||
    before.text === undefined ||
    flatContains(modal, pressed)
  )
    return undefined;
  // 「はい」, "OK" or "Confirm" would agree to the question, so to staying signed in.
  if (!onlySignsIn(before.text)) return undefined;
  const inside = (selector: string) =>
    queryAll(document, selector).filter((element) => flatContains(modal, element));
  const [choice, ...fields] = inside(fieldSelector);
  if (
    fields.length > 0 ||
    !(choice instanceof HTMLInputElement) ||
    choice.type !== "checkbox" ||
    choice.checked ||
    choice.matches(":disabled, :required, [aria-required='true' i]") ||
    !(visible(choice) || [...(choice.labels ?? [])].some((label) => visible(label))) ||
    !namesStayingSignedIn(ownLabel(choice)) ||
    ![...(choice.labels ?? [])].every(
      (label) => !visible(label) || namesStayingSignedIn(label.textContent ?? ""),
    ) ||
    choice.indeterminate
  )
    return undefined;
  // Each control with all its names; what else the dialog shows is read below.
  const controls = inside("a, button, input, [role='button' i], [role='link' i], [onclick]").filter(
    (element): element is HTMLElement =>
      element !== choice &&
      element instanceof HTMLElement &&
      (visible(element) || control(element)),
  );
  const [answer, again] = controls.filter((element) => buttonLabel(element) === before.text);
  if (
    !answer ||
    again ||
    !takesClick(answer) ||
    !controls.every((element) =>
      goesBy(
        element,
        element === answer
          ? (text) => text === before.text
          : element.matches("a[href]")
            ? (text) => onlyHelps(text) || onlyCloses(text)
            : onlyCloses,
      ),
    )
  )
    return undefined;
  const beside = (selector: string) =>
    inside(selector).filter((element) => !controls.some((one) => flatContains(one, element)));
  const seen = (element: Element) => !(element instanceof HTMLElement) || visible(element);
  if (
    inside(unreadSelector).some(seen) ||
    beside(drawingSelector).some(seen) ||
    beside(stopSelector).some(seen) ||
    beside(hiddenSelector).some(
      (element) => seen(element) && (element.textContent ?? "").trim() !== "",
    ) ||
    showsAnyAmount(modal)
  )
    return undefined;
  const text = renderedText(modal, questionLimit, { leave: new Set(controls), separator: "\n" });
  if (text === undefined || text.length > questionLimit) return undefined;
  const named = [modal, choice, ...controls].flatMap((element) => [
    ...(element === modal || element === choice
      ? [
          ...["aria-label", "title", "aria-description"].map(
            (name) => element.getAttribute(name) ?? "",
          ),
          ...referred(element, "aria-labelledby"),
        ]
      : []),
    ...referred(element, "aria-describedby"),
  ]);
  return asksOnlyToStaySignedIn([text, ...named].join("\n")) ? answer : undefined;
}
