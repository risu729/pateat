import {
  closestAcross,
  composedParent,
  containsAcross,
  queryAll,
  readingPage,
} from "../page/shadow";
import { renderedText } from "../page/text";
import { fields } from "./extract-controls";
import { fieldDescription, labelTexts, liveRegions, ownLabel } from "./extract-labels";
import { uncutText, visibleText } from "./extract-text";

// The text that belongs to one input itself (ADR 0035 amendment of 2026-12-25): what names
// the bank whose account number's last digits a card verification form asks for.

/** Headings, which say what a page or a part of it is, never what one input is. */
const headings = "h1, h2, h3, h4, h5, h6, [role~='heading' i]";
/** What a button says is its action, never what an input is. */
const buttons = "button, [role~='button' i]";
/** How many elements up a row without a table or list is looked for, as a label by layout is. */
const rowDepth = 3;
/** How much of a row is read; a longer one is no input's own text. */
const rowLimit = 1000;

/** The input types that are buttons, which take no value of the person's. */
const buttonTypes = new Set(["button", "submit", "reset", "image"]);
/** An element of the page's own that takes a value as a form field does. */
const editable = [
  "[contenteditable]:not([contenteditable='false' i])",
  ...["textbox", "searchbox", "combobox", "listbox", "spinbutton"].map(
    (role) => `[role~='${role}' i]`,
  ),
].join(", ");
/** Whether `elements` hold one field together, hidden ones included; buttons are none. */
const holdOne = (...elements: Element[]) =>
  elements
    .flatMap((element) => queryAll<HTMLInputElement>(element, `${fields}, ${editable}`))
    .filter((field) => field.localName !== "input" || !buttonTypes.has(field.type)).length === 1;

/** One row around an input: what is read of it. */
type Row = {
  /** Its elements, whose texts are the row's. */
  parts: Element[];
  /** Those of its elements that head it: cells before the input's, or a definition's terms. */
  heads: Element[];
  /** Entries of the table or list inside it that stand beside the input's own. */
  leave: ReadonlySet<Element>;
};

/** The elements beside `element` before it and after it, the nearest first. */
function beside(element: Element): [Element[], Element[]] {
  const before: Element[] = [];
  const after: Element[] = [];
  for (let at = element.previousElementSibling; at; at = at.previousElementSibling) before.push(at);
  for (let at = element.nextElementSibling; at; at = at.nextElementSibling) after.push(at);
  return [before, after];
}
/** The first elements of `elements` with the name `name`. */
function run(elements: readonly Element[], name: string): Element[] {
  const end = elements.findIndex((element) => element.localName !== name);
  return elements.slice(0, end < 0 ? undefined : end);
}

/** The terms before the definition `dd`, and all definitions they have, `dd` among them. */
function definition(dd: Element): Element[] {
  const [before, after] = beside(dd);
  const earlier = run(before, "dd");
  const terms = run(before.slice(earlier.length), "dt");
  return [...terms.toReversed(), ...earlier.toReversed(), dd, ...run(after, "dd")];
}

/**
 * The entry `element` (a table row, a list item or a definition) as a row of the input, or
 * nothing when it holds another field.
 */
function entryRow(element: Element, input: Element, leave: ReadonlySet<Element>): Row | undefined {
  const parts = element.localName === "dd" ? definition(element) : [element];
  if (!holdOne(...parts)) return undefined;
  const cells =
    element.localName === "tr"
      ? [...element.children]
      : parts.filter((part) => part.localName === "dt");
  const own = cells.findIndex((cell) => containsAcross(cell, input));
  return { parts, heads: own < 0 ? cells : cells.slice(0, own), leave };
}

/** The entries beside `row` that say something else: other list items, definitions and rows of cells. */
function besides(entry: Element, { parts }: Row): Element[] {
  if (entry.localName !== "tr")
    return beside(entry)
      .flat()
      .filter((element) => !parts.includes(element));
  // A row of one cell under or over it is a note on the input's own.
  return queryAll(closestAcross(entry, "table") ?? entry, "tr").filter(
    (other) =>
      !containsAcross(other, entry) && !containsAcross(entry, other) && other.children.length > 1,
  );
}

/**
 * The input's own rows, the innermost first: its table row, its list item, or its `<dd>`
 * with its `<dt>` and their other `<dd>`s, when that holds no other field, hidden ones
 * included; then, as long as that holds, the row, item or definition around the table or
 * list it is in, without the other entries there. Without such a row, the largest element at
 * most {@link rowDepth} up that holds no other field and is no form, or, further up, the one
 * that holds the input's `<label>` too.
 */
function ownRows(input: HTMLInputElement): Row[] {
  const rows: Row[] = [];
  let leave: ReadonlySet<Element> = new Set();
  let entry = closestAcross(input, "tr, dd, li, form");
  while (entry && entry.localName !== "form") {
    const row = entryRow(entry, input, leave);
    if (!row) break;
    rows.push(row);
    leave = new Set([...leave, ...besides(entry, row)]);
    entry = closestAcross(composedParent(entry)!, "tr, dd, li, form");
  }
  if (rows.length) return rows;
  const labels = [...(input.labels ?? [])];
  const labelled = (element: Element) => labels.some((label) => containsAcross(element, label));
  let block: Element | undefined;
  let node = composedParent(input);
  for (let depth = 0; node; depth += 1) {
    if (node.localName === "form" || node.localName === "body" || !holdOne(node)) break;
    if (depth < rowDepth) block = node;
    else if (!labels.length || labelled(block!)) break;
    else if (labelled(node)) {
      block = node;
      break;
    }
    node = composedParent(node);
  }
  return block ? [{ parts: [block], heads: [], leave: new Set() }] : [];
}

/** What {@link ownInputTexts} reads: every text of the input, and those that label it. */
export type OwnInputTexts = { labels: string[]; texts: string[] };

/**
 * The texts that belong to `input` itself, each on its own: the label, `title` and
 * description the page ties to it, and the shown text of its own row, the largest of
 * {@link ownRows} whose parts each have at most {@link rowLimit} characters; never the page's
 * title, a heading, a button, an announcement, a value, another input's row or a text that
 * only stands near it. Long numbers and addresses are hidden as in every description. A label
 * that holds a heading's text is left out. `labels` are the texts that may label the input
 * (`labelTexts`) and what heads its rows, which may only refuse it.
 */
export function ownInputTexts(input: HTMLInputElement): OwnInputTexts {
  return readingPage(() => {
    const label = uncutText(ownLabel(input));
    const titles = queryAll(input.ownerDocument, headings).flatMap(
      (heading) => visibleText(heading) ?? [],
    );
    const read = (element: Element, leave?: ReadonlySet<Element>) =>
      renderedText(element, rowLimit, {
        skip: `${headings}, ${liveRegions}, ${buttons}`,
        leave,
      }) ?? "";
    const rows = ownRows(input);
    const row = rows
      .map(({ parts, leave }) => parts.map((part) => read(part, leave)))
      .findLast((parts) => parts.every((part) => part.length <= rowLimit));
    const texts = [
      label !== undefined && titles.some((title) => label.includes(title)) ? undefined : label,
      uncutText(input.title),
      fieldDescription(input, label),
      ...(row ?? []).map((text) => uncutText(text)),
    ];
    const labels = [
      ...labelTexts(input),
      ...rows.flatMap(({ heads }) => heads.map((head) => uncutText(read(head)))),
    ];
    const known = (all: readonly (string | undefined)[]) => [
      ...new Set(all.flatMap((text) => text || [])),
    ];
    return { labels: known(labels), texts: known(texts) };
  });
}
