import { trustDeclined } from "@pateat/contracts";
import { radioGroupName } from "../observation/extract-card";
import { controls } from "../observation/extract-controls";
import { groupLabel, ownLabel } from "../observation/extract-labels";
import { rawLimit, uncutText } from "../observation/extract-text";
import { elementProperty, nodeProperty } from "./form-native";
import { closestAcross, composedParent, containsAcross, formOf, queryAll, treeOf } from "./shadow";
import { visible } from "./targets";
import { renderedText } from "./text";

/** A radio button that shows, or one drawn by its label. */
const offered = (radio: HTMLInputElement) =>
  visible(radio) || [...(radio.labels ?? [])].some((label) => visible(label));

// Any element beside the choice may be a form, whose controls hide its own members.
const holdsControl = (node: Node) =>
  node instanceof Element &&
  (Element.prototype.matches.call(node, controls) || queryAll(node, controls).length > 0);
/** An element's shown text, each block of it a line of its own. */
const textOf = (element: Element) => renderedText(element, rawLimit, { separator: "\n" }) ?? "";
const nodeText = (node: Node) =>
  node instanceof Text
    ? node.data.replaceAll(/\s+/gu, " ")
    : node instanceof Element
      ? textOf(node)
      : "";
/** The text beside `node` in one direction, up to the next element with a control. */
function textBeside(node: Node, direction: "previousSibling" | "nextSibling"): string {
  const parts: string[] = [];
  for (
    let at = nodeProperty(node, direction);
    at && !holdsControl(at);
    at = nodeProperty(at, direction)
  )
    parts.push(nodeText(at));
  return (direction === "nextSibling" ? parts : parts.toReversed()).join("");
}
/** The text of the elements that `element`'s `aria-labelledby` names. */
const labelledBy = (element: Element) =>
  (Element.prototype.getAttribute.call(element, "aria-labelledby") ?? "")
    .split(/\s+/u)
    .flatMap((id) => {
      const labelling = id && treeOf(element).querySelector(`#${CSS.escape(id)}`);
      return labelling ? [textOf(labelling)] : [];
    })
    .join("\n");

/** What an option of a choice reads as: what labels it, or else the text right after it. */
export function optionText(radio: HTMLInputElement): string {
  if (radio.hasAttribute("aria-labelledby") || radio.hasAttribute("aria-label"))
    return ownLabel(radio);
  const labels = [...(radio.labels ?? [])];
  return labels.length > 0
    ? labels.map((label) => textOf(label)).join("\n")
    : textBeside(radio, "nextSibling");
}

/**
 * What heads the choice `radios` on the page of the code's `input`: what the page states the
 * group is for (a radio group container's `aria-labelledby`, or `radioGroupName`), or else the
 * header of the table cell or definition around it, the text before its first button inside
 * what holds both, or the text that labels the group by layout (`groupLabel`). A container of
 * the code's input too heads more than the choice.
 */
function heading(radios: readonly HTMLInputElement[], input: HTMLInputElement): string {
  const first = radios[0]!;
  let common: Element | null = composedParent(first);
  while (common && !radios.every((radio) => containsAcross(common!, radio)))
    common = composedParent(common);
  if (!common) return "";
  const apart = (selector: string) => {
    const container = closestAcross(common, selector);
    return container && !containsAcross(container, input) ? container : undefined;
  };
  const group = apart("[role~='radiogroup' i]");
  const cell = apart("td, dd");
  const before = cell && elementProperty(cell, "previousElementSibling");
  const header =
    before &&
    elementProperty(before, "localName") ===
      (elementProperty(cell, "localName") === "td" ? "th" : "dt")
      ? before
      : undefined;
  let branch: Element = first;
  for (let up = composedParent(branch); up && up !== common; up = composedParent(up)) branch = up;
  return (
    [
      group && labelledBy(group),
      radioGroupName(radios, input),
      header && textOf(header),
      textBeside(branch, "previousSibling"),
      groupLabel(radios),
    ].find((text) => uncutText(text) !== undefined) ?? ""
  );
}

/**
 * Answers, in the form of a one-time code's `input`, the choice whether the site should know
 * this browser again with the option that declines (`trustDeclined`, owner, 2026-12-25), as
 * クロネコメンバーズ keeps its button disabled until one is chosen (ADR 0092 amendment of 2026-12-25).
 * Only a choice of two shown, enabled radio buttons of which none is chosen yet: one the
 * person or the page chose stays. Buttons without a `name` are a choice when the form has only
 * those two. A click, so that the page's own handlers run. Whether it chose.
 */
export function declineTrust(input: HTMLInputElement): boolean {
  const form = formOf(input);
  const buttons = queryAll<HTMLInputElement>(input.ownerDocument, "input[type='radio' i]").filter(
    (radio) => formOf(radio) === form,
  );
  let chose = false;
  for (const [name, radios] of Map.groupBy(buttons, (radio) => radio.name)) {
    const [first, second] = radios;
    if (
      !first ||
      !second ||
      radios.length !== 2 ||
      (name === "" && buttons.length !== 2) ||
      radios.some(
        (radio) =>
          radio.checked || radio.matches(":disabled, [aria-disabled='true' i]") || !offered(radio),
      )
    )
      continue;
    const declined = trustDeclined(heading(radios, input), [optionText(first), optionText(second)]);
    if (declined === undefined) continue;
    radios[declined]!.click();
    chose = true;
  }
  return chose;
}
