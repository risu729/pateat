// What stands around a form that a page puts beside it, not inside, as the calling code of its
// phone number (ADR 0061 amendment of 2026-12-30), and the texts and fields of a part of the
// page in the order they are read.

import { nodeProperty } from "./form-native";
import { isElement, isText } from "./node-kind";
import { composedParent, queryAll } from "./shadow";
import { collapseText, enqueueFlat, renderedText, shown } from "./text";

/** How many boxes around a form are read. */
const BOXES = 3;
/** The most text that something beside a form in the page's own box may hold. */
const SIGN_LIMIT = 40;
/** Parts of a page that are about the whole site. */
const SITE = "nav, footer, [role=navigation], [role=contentinfo]";
const FIELDS = "input, select, textarea, button";

/** The nodes beside a form, in the page's order, each a whole one that does not hold the form. */
export type BesideForm = {
  before: Node[];
  after: Node[];
  /** Those in the nearest box that shows anything but the form. */
  close: ReadonlySet<Node>;
};

/** `matches` read through the prototype, as a form's named controls may hide it. */
const matches = (element: Element, selector: string): boolean =>
  Element.prototype.matches.call(element, selector);

/** Whether `node` shows a text, a picture or a field. */
const tells = (node: Node): boolean =>
  isText(node)
    ? collapseText(node.data) !== ""
    : isElement(node) &&
      shown(node) &&
      (collapseText(renderedText(node, SIGN_LIMIT) ?? "") !== "" ||
        [node, ...queryAll(node, "*")].some((entry) =>
          matches(entry, `${FIELDS}, img, [aria-label]`),
        ));

const holdsForm = (node: Node) =>
  isElement(node) &&
  [node, ...queryAll(node, "form")].some((entry) => matches(entry, "form") && shown(entry));

/**
 * What the page puts beside `form`: all that the up to three boxes around it hold, but for the
 * site's navigation and footer, up to one that holds another form. The page's own box
 * (`<body>`) holds everything, so there only what stands right before and right after counts,
 * and only one with little text.
 */
export function besideForm(form: Element): BesideForm {
  let before: Node[] = [];
  let after: Node[] = [];
  let close: Node[] = [];
  let child = form;
  for (let level = 0; level < BOXES; level++) {
    const box = composedParent(child);
    const parent = nodeProperty(child, "parentNode");
    if (!box || !parent || matches(box, "html")) break;
    const nodes = [...nodeProperty(parent, "childNodes")];
    const at = nodes.indexOf(child);
    let ahead = nodes.slice(0, at).filter(tells);
    let behind = nodes.slice(at + 1).filter(tells);
    const page = matches(box, "body");
    if (page) {
      const small = (node: Node) =>
        !holdsForm(node) &&
        (isText(node) ? node.data : (renderedText(node as Element, SIGN_LIMIT) ?? "")).trim()
          .length <= SIGN_LIMIT;
      ahead = ahead.slice(-1).filter(small);
      behind = behind.slice(0, 1).filter(small);
    } else if ([...ahead, ...behind].some(holdsForm)) break;
    const site = (node: Node) => isElement(node) && matches(node, SITE);
    ahead = ahead.filter((node) => !site(node));
    behind = behind.filter((node) => !site(node));
    if (!close.length) close = [...ahead, ...behind];
    before = [...ahead, ...before];
    after = [...after, ...behind];
    if (page) break;
    child = box;
  }
  return { before, after, close: new Set(close) };
}

/** The shown texts and the fields under `roots`, in the order they render, a field as a whole. */
export function flow(roots: readonly Node[]): (Text | Element)[] {
  const found: (Text | Element)[] = [];
  const pending: (Node | undefined)[] = [...roots].toReversed();
  while (pending.length) {
    const node = pending.pop();
    if (isText(node)) {
      if (collapseText(node.data)) found.push(node);
    } else if (isElement(node)) {
      if (matches(node, FIELDS)) found.push(node);
      else if (shown(node)) enqueueFlat(node, pending as (ChildNode | undefined)[]);
    }
  }
  return found;
}
