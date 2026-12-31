import { closestAcross, composedParent, containsAcross, queryAll, treeOf } from "../page/shadow";
import { renderedText, shown } from "../page/text";
import { rawLimit, uncutText, visibleText } from "./extract-text";
import { controls, fields, typedFields } from "./extract-controls";

const labelDepth = 3;

export const idList = (element: Element, attribute: string) =>
  element.getAttribute(attribute)?.split(/\s+/u).filter(Boolean) ?? [];

/**
 * Visible text of the elements `ids` name. With `skip`, the text of an element matching
 * it, or of one inside such an element, is left out; with `keys`, the keys of a page's
 * software keyboards (ADR 0067), so is their text, as the key labels and their order.
 */
function referencedText(
  element: Element,
  ids: readonly string[],
  skip?: string,
  keys?: ReadonlySet<Element>,
): string | undefined {
  const parts = ids.flatMap((id) => {
    const referenced = treeOf(element).getElementById(id);
    if (!referenced || (skip && closestAcross(referenced, skip))) return [];
    const text = uncutText(renderedText(referenced, rawLimit, { skip, leave: keys }));
    return text ? [text] : [];
  });
  return uncutText(parts.join(" "));
}

/** Regions that announce changes, such as a failed sign-in's message. */
export const liveRegions = [
  ...["alert", "status", "log", "marquee", "timer"].map((role) => `[role~='${role}' i]`),
  "[aria-live]:not([aria-live='off'])",
].join(", ");

/**
 * The IDs of the elements a control names whose text may echo the value the user typed, as an
 * error message does: those of its `aria-errormessage`, and with `aria-invalid="true"` those
 * of its description too.
 */
export const echoIds = (control: Element) => [
  ...idList(control, "aria-errormessage"),
  ...(control.getAttribute("aria-invalid")?.trim().toLowerCase() === "true"
    ? idList(control, "aria-describedby")
    : []),
];

/**
 * A field's `aria-describedby` text, such as a hint that it takes three digits. Error
 * messages can echo the value the user typed, so an element that may hold one
 * ({@link echoIds}) or a live region, around the description or inside it, never counts.
 * Text that repeats the label is left out.
 */
export function fieldDescription(
  input: HTMLInputElement,
  label: string | undefined,
  keys?: ReadonlySet<Element>,
) {
  const errors = new Set(echoIds(input));
  const text = referencedText(
    input,
    idList(input, "aria-describedby").filter((id) => !errors.has(id)),
    liveRegions,
    keys,
  );
  return text === label ? undefined : text;
}

/**
 * True for an element that belongs to another control: a control or its `<label for>`. A
 * label whose `for` names nothing on the page belongs to none, as Beem's
 * `<label for="mobile-verify">6-digit code</label>` before an input without an `id`.
 */
function otherControl(node: Element, element: Element): boolean {
  const labelsOther = (label: Element) =>
    label instanceof HTMLLabelElement &&
    label.htmlFor !== "" &&
    label.control !== element &&
    // One whose `for` names an element that takes no label, as a widget's or a hidden input's,
    // is still that element's.
    (label.control !== null || treeOf(label).getElementById(label.htmlFor) !== null);
  return (
    Element.prototype.matches.call(node, controls) ||
    labelsOther(node) ||
    queryAll(node, controls).length > 0 ||
    queryAll(node, "label[for]").some(labelsOther)
  );
}

/**
 * Text of a nearby element that labels a field by layout, as table and form rows do:
 * the nearest preceding sibling with rendered text, at most three levels up, never
 * across another control's area, a software keyboard's keys (`keys`, ADR 0067) or out of
 * the field's form.
 */
function adjacentText(
  element: Element,
  keys?: ReadonlySet<Element>,
  group?: ReadonlySet<Element>,
): string | undefined {
  // Around a group of inputs (`groupLabel`), any field of another kind stops the search but
  // a checkbox or radio button, such as one that saves the number, does not.
  const others = (node: Element) =>
    group
      ? queryAll(node, fields).some(
          (field) =>
            !group.has(field) &&
            !(field instanceof HTMLInputElement && ["checkbox", "radio"].includes(field.type)),
        )
      : queryAll(node, fields).length > 1;
  let node: Element | null = element;
  for (let depth = 0; node && depth <= labelDepth; depth += 1) {
    if ((depth > 0 || group) && others(node)) return undefined;
    if (node instanceof HTMLFormElement || node === node.ownerDocument.body) return undefined;
    for (let sibling = node.previousElementSibling; sibling;) {
      const before: Element = sibling;
      if (
        otherControl(before, element) ||
        (keys?.size && [...keys].some((key) => before.contains(key) || key.contains(before)))
      )
        return undefined;
      const text = visibleText(sibling);
      if (text) return text;
      sibling = sibling.previousElementSibling;
    }
    node = composedParent(node);
  }
  return undefined;
}

/**
 * The text of the header that heads a field's table cell or definition, as
 * `<tr><th>セキュリティコード</th><td>…<input>…</td></tr>` does (EPOS Net, 2026-12-11), for
 * a field nothing else labels: the `<th>` right before the field's innermost `<td>`, or
 * the `<dt>` right before its innermost `<dd>`, however deep inside the cell the field
 * sits and whatever keypad or note sits beside it. None when a `<form>` sits between the
 * field and the cell, as a whole form laid out in one cell does; when the field sits in
 * a header cell or `<dt>` itself; when the cell holds another shown, enabled field to
 * type in or select, whose name the header may be instead (a radio button or a button,
 * such as a software keyboard's key, does not count, nor does a checkbox, except beside
 * another checkbox); when another element sits between the header and the cell; or when
 * the header holds another control or another field's `<label for>`. The keys of a
 * page's software keyboards (`keys`, ADR 0067) give no text. A header over several rows
 * (`rowspan`), a column's header and the `headers` and `scope` attributes are not read.
 */
function cellHeaderText(input: Element, keys?: ReadonlySet<Element>): string | undefined {
  let cell: Element | null = composedParent(input);
  while (cell && cell.localName !== "td" && cell.localName !== "dd") {
    if (
      cell instanceof HTMLFormElement ||
      cell.localName === "th" ||
      cell.localName === "dt" ||
      cell === cell.ownerDocument.body
    )
      return undefined;
    cell = composedParent(cell);
  }
  if (!cell) return undefined;
  const header = cell.previousElementSibling;
  if (header?.localName !== (cell.localName === "td" ? "th" : "dt")) return undefined;
  // A checkbox beside another checkbox, as one of several choices under one header, is
  // not what the header names either.
  const checkbox = input instanceof HTMLInputElement && input.type === "checkbox";
  const kinds = checkbox
    ? `${typedFields}, select, input[type='checkbox' i]`
    : `${typedFields}, select`;
  const others = queryAll<HTMLElement>(cell, kinds).some(
    (field) =>
      field !== input &&
      !containsAcross(field, input) &&
      shown(field) &&
      !field.matches(":disabled, [aria-disabled='true' i]"),
  );
  if (others || otherControl(header, input)) return undefined;
  return uncutText(renderedText(header, rawLimit, { leave: keys }));
}

/**
 * The text the page itself ties to an input: its `aria-labelledby`, `aria-label` or `label`
 * elements, never a text that only stands near it, as {@link fieldLabel} also reads.
 */
export function ownLabel(input: HTMLInputElement | HTMLSelectElement): string {
  return (
    referencedText(input, idList(input, "aria-labelledby")) ??
    uncutText(input.getAttribute("aria-label")) ??
    [...(input.labels ?? [])].map((label) => renderedText(label, rawLimit) ?? "").join(" ")
  );
}

/**
 * A field's label: its `aria-labelledby` text, `aria-label`, `<label>` text, the nearby
 * text that labels it by layout, its `title`, or else the header of its table cell or
 * definition ({@link cellHeaderText}), in that order. The keys of a page's
 * software keyboards (`keys`, ADR 0067), with their labels and order, are never part of
 * it; the rest of a label around them is.
 */
export function fieldLabel(
  input: HTMLInputElement | HTMLSelectElement,
  keys?: ReadonlySet<Element>,
): string | undefined {
  const labels = [...(input.labels ?? [])].flatMap((label) => {
    const text = uncutText(renderedText(label, rawLimit, { leave: keys }));
    return text ? [text] : [];
  });
  return (
    referencedText(input, idList(input, "aria-labelledby"), undefined, keys) ??
    uncutText(input.getAttribute("aria-label")) ??
    uncutText(labels.join(" ")) ??
    adjacentText(input, keys) ??
    uncutText(input.title) ??
    cellHeaderText(input, keys)
  );
}

/**
 * Every text that may label an input: those {@link fieldLabel} chooses the first of. One that
 * a page puts beside another may say what the other does not, as a row's header 「会員番号」
 * beside an own label 「半角」.
 */
export const labelTexts = (input: HTMLInputElement): string[] =>
  [ownLabel(input), adjacentText(input), input.title, cellHeaderText(input)].flatMap((text) =>
    text ? [text] : [],
  );

/**
 * The label of an identifier split over several inputs (ADR 0089): the text that labels
 * the inputs' nearest common ancestor by layout, by the rule `fieldLabel` reads a field's
 * nearby text with, as `以下の欄に、お客さま番号を入力してください。` above a row of three
 * boxes. A checkbox beside the group does not stop it. A secret's chosen characters (ADR
 * 0091) are labelled so too, as "Please enter the indicated characters from your Log on
 * Password" above Santander's three inputs.
 */
export function groupLabel(
  inputs: readonly (HTMLInputElement | HTMLSelectElement)[],
): string | undefined {
  let ancestor: Element | null = inputs[0] ?? null;
  while (ancestor && !inputs.every((input) => containsAcross(ancestor!, input)))
    ancestor = composedParent(ancestor);
  return ancestor ? adjacentText(ancestor, undefined, new Set(inputs)) : undefined;
}

export function actionLabel(element: HTMLElement): string | undefined {
  const images = queryAll(element, "img[alt]").flatMap((image) =>
    shown(image) ? [image.getAttribute("alt")] : [],
  );
  return (
    referencedText(element, idList(element, "aria-labelledby")) ??
    uncutText(element.getAttribute("aria-label")) ??
    (element instanceof HTMLInputElement
      ? uncutText(element.type === "image" ? element.alt : element.value)
      : visibleText(element)) ??
    uncutText(images.join(" ")) ??
    uncutText(element.title)
  );
}
