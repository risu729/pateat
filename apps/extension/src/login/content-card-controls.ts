import type { LoginMarkerTarget } from "@pateat/contracts";
import { brandOption, brandRadio } from "../page/card-brand";
import {
  cardChoiceRendered,
  cardControlHidden,
  cardControlRendered,
  cardControlShown,
  insideFrameArea,
  showCardChoice,
  showCardControl,
} from "../page/card-shown";
import { inputValueMismatch } from "../page/fill-checks";
import { frameAreaOf, showTogether } from "../page/frame-covered";
import type { FrameShown } from "../page/frame-shown";
import { optionFor } from "../page/select-option";
import { formOf } from "../page/shadow";
import { choosable, writable } from "../page/target-state";
import { autocompleteTokens, findTargets } from "../page/targets";
import type { CardDocumentCheck, CardFillInput, CardFillValue } from "./card-fill-wire";
import { acceptsSecret } from "./inputs";

/** The `autocomplete` tokens of sign-in and code inputs, which no card detail goes into. */
const signInTokens = ["username", "email", "current-password", "new-password", "one-time-code"];

/** One located input: an input, a select, or a card brand's radio buttons. */
export type Located =
  | { kind: "input"; element: HTMLInputElement }
  | { kind: "select"; element: HTMLSelectElement }
  | { kind: "radios"; element: HTMLInputElement; radios: HTMLInputElement[] };

/**
 * The radio buttons of the document's own tree named `name`, read through the prototype;
 * with `form`, only those of that form, or with `null` those of none, as a radio group
 * is one form's.
 */
function radiosNamed(
  document: Document,
  name: string,
  form: HTMLFormElement | null | undefined,
): HTMLInputElement[] {
  return [...Document.prototype.getElementsByName.call(document, name)].filter(
    (element): element is HTMLInputElement =>
      element instanceof HTMLInputElement &&
      element.type === "radio" &&
      (form === undefined || formOf(element) === form),
  );
}

/**
 * The element an input of the command names: the one element its locator finds, or for a
 * card brand located by `name`, the radio buttons of that name, of `form` when it is
 * given, when they are two or more.
 */
export function locate(
  document: Document,
  input: CardFillInput,
  form?: HTMLFormElement | null,
): Located | undefined {
  if (input.field === "card-brand" && input.target.by === "name") {
    const radios = radiosNamed(document, input.target.value, form);
    if (radios.length >= 2) return { kind: "radios", element: radios[0]!, radios };
  }
  const found = findTargets(document, input.target as LoginMarkerTarget);
  const [element] = found;
  if (found.length !== 1) return undefined;
  if (element instanceof HTMLInputElement) return { kind: "input", element };
  if (element instanceof HTMLSelectElement) return { kind: "select", element };
  return undefined;
}

/**
 * Whether a located element is one the input's card detail goes into: a card number or
 * its digit group, a security code and a whole expiry date by their fill rules
 * (`acceptsSecret`), an expiry date's part also in a single-choice select, a holder name
 * in a text input, a bank account's last four digits in an input of four characters or
 * without a limit, and a brand in a single-choice select or a radio group with an enabled
 * button; never an input marked as a sign-in or code field.
 */
export function fits(input: CardFillInput, located: Located): boolean {
  if (located.kind === "radios")
    return input.field === "card-brand" && located.radios.some((radio) => !radio.disabled);
  const { element } = located;
  if (autocompleteTokens(element).some((token) => signInTokens.includes(token))) return false;
  if (located.kind === "select")
    return (
      choosable(element) &&
      (input.field === "card-brand" ||
        (input.field === "card-expiry" && typeof input.part === "string"))
    );
  if (!writable(element)) return false;
  switch (input.field) {
    case "card-number":
      return acceptsSecret(element, "card-number");
    case "card-code":
      return acceptsSecret(element, "card-code");
    case "card-expiry":
      return acceptsSecret(element, typeof input.part === "string" ? "date-part" : "detail");
    case "card-name":
      return element.type === "text";
    case "account-last-4":
      // A longer input may take the whole number.
      return acceptsSecret(element, "detail") && (element.maxLength < 0 || element.maxLength === 4);
    default:
      return false;
  }
}

/**
 * Whether a located element still holds nothing the person or the page put in: an empty
 * input, or a select at the choice it started with. What an automatic fill needs (ADR 0035
 * amendment of 2026-12-25).
 */
export function untouched(located: Located): boolean {
  if (located.kind === "input") return located.element.value === "";
  if (located.kind === "radios") return located.radios.every((radio) => !radio.checked);
  const { options, selectedIndex } = located.element;
  // A select starts with the last option marked `selected`, else with its first enabled one.
  const marked = [...options].findLastIndex((option) => option.defaultSelected);
  const initial = marked >= 0 ? marked : [...options].findIndex((option) => !option.disabled);
  return selectedIndex === initial || selectedIndex === -1;
}

/**
 * Whether a located element is rendered to show (`cardControlRendered`), wherever it lies
 * against the viewport: a radio group by any of its buttons, as the one chosen is read
 * once known.
 */
export const rendered = (located: Located) =>
  located.kind === "radios"
    ? located.radios.some((radio) => cardChoiceRendered(radio))
    : cardControlRendered(located.element);

/**
 * Brings a located element into view and reads whether it shows (`showCardControl`): a
 * radio group by `radio`, the button to choose, or before it is known by any of its
 * buttons. `whole`: its whole box lies in the viewport, as a frame's input's must.
 */
export const showLocated = (located: Located, whole: boolean, radio?: HTMLInputElement) =>
  located.kind === "radios"
    ? radio
      ? showCardChoice(radio, { whole })
      : located.radios.some((entry) => showCardChoice(entry, { whole }))
    : showCardControl(located.element, { whole });

/**
 * The elements a located element shows by in a frame's viewport (`cardControlShown`): an
 * input itself, or a radio group's button `radio`, or before it is known each of its
 * buttons, by itself or one of its labels, as `showCardChoice` reads it.
 */
export function shownBy(located: Located, radio?: HTMLInputElement): Element[] {
  const elements: Element[] =
    located.kind === "radios"
      ? (radio ? [radio] : located.radios).flatMap((entry) => [entry, ...(entry.labels ?? [])])
      : [located.element];
  return elements.filter((element) => cardControlShown(element, { whole: true }));
}

/**
 * Why a located element does not show now, read once its check failed: for a radio group,
 * the first reason other than `not-rendered` of the elements it shows by, as a styled
 * group's native buttons are not drawn; `not-shown` when one shows by the time it is read.
 */
export function hiddenBy(
  located: Located,
  whole: boolean,
  radio?: HTMLInputElement,
): CardDocumentCheck {
  const elements: Element[] =
    located.kind === "radios"
      ? (radio ? [radio] : located.radios).flatMap((entry) => [entry, ...(entry.labels ?? [])])
      : [located.element];
  const reasons = elements.map((element) => cardControlHidden(element, { whole }));
  if (reasons.includes(undefined)) return "not-shown";
  return reasons.find((reason) => reason !== "not-rendered") ?? "not-rendered";
}

/**
 * Whether a located element of a frame shows whole in the tab's view, uncovered by the
 * page around the frame, as `frame` last read it (`insideFrameArea`), by one of the
 * elements it shows by ({@link shownBy}). Each such element passed `cardControlShown`
 * first, which finds what the frame draws over it, of `pointer-events: none` too, so the
 * root element's reading, which `insideFrameArea` takes for an element whose own reading
 * counts such a cover, never stands in for a covered one. With `area`, only its part in
 * view is read: the documents around the frame read what covers it.
 */
export const inFrameArea = (
  frame: FrameShown,
  located: Located,
  radio: HTMLInputElement | undefined,
  area: boolean,
) =>
  shownBy(located, radio).some((element) =>
    insideFrameArea(element.getBoundingClientRect(), frame.reading(element), frame.reading(), {
      area,
    }),
  );

/**
 * Where a frame's located elements lie in its viewport, for the documents around it to
 * read what covers them (`frameAreaOf`; ADR 0035 amendment of 2026-12-19), once they are
 * brought into the tab's view together as far as they fit (`showTogether`): each input
 * and select, and a radio group's rendered buttons and labels (`cardControlRendered`; all
 * when none is), once `filled` only the one chosen. `undefined` for too many to send.
 */
export function areaOf(view: Window, controls: readonly Located[], filled: boolean) {
  const elements = controls.flatMap((control): Element[] => {
    if (control.kind !== "radios") return [control.element];
    const chosen = control.radios.filter((radio) => radio.checked);
    const all = (filled && chosen.length ? chosen : control.radios).flatMap((radio) => [
      radio,
      ...(radio.labels ?? []),
    ]);
    const drawn = all.filter((element) => cardControlRendered(element));
    return drawn.length ? drawn : all;
  });
  showTogether(elements);
  return frameAreaOf(view, elements);
}

/** Whether `value` fits its located element before anything is filled. */
export function valueFits(located: Located, value: CardFillValue): boolean {
  if (value.kind === "brand")
    return located.kind === "radios"
      ? brandRadio(located.radios, value.brand) !== undefined
      : located.kind === "select" && brandOption(located.element, value.brand) !== undefined;
  if (located.kind === "radios") return false;
  if (located.kind === "select") return optionFor(located.element, value) !== undefined;
  return (
    inputValueMismatch(located.element, value.value) === undefined &&
    (value.group === undefined || located.element.maxLength === value.group)
  );
}
