import { idList } from "../observation/extract-labels";
import {
  collapseText,
  dialogOf,
  enqueueFlat,
  fadingIn,
  isButton,
  isScriptButton,
  pointer,
} from "./text";
import { closestAcross, composedParent, containsAcross, treeOf } from "./shadow";
import { drawn, headings } from "./form-words";
import { elementProperty } from "./form-native";
import { isElement, isHtmlElement, isText } from "./node-kind";

// What a page says around a form, for the page whose only field is a password input marked
// `new-password` (ADR 0018 amendment of 2026-12-25). It reads more than a description does:
// text hidden from assistive technology, the names of images and the accessible names of the
// elements around the form, as each may be the one place that says "Create your account".

/** What scopes a `header` or `footer` to a part of the page, so it is not the site's own. */
const parts =
  "article, aside, main, nav, section, dialog, form, [role='main' i], [role='article' i], " +
  "[role='region' i], [role='complementary' i], [role='form' i], [role='dialog' i], " +
  "[role='alertdialog' i]";
const navigation = "nav, [role='navigation' i]";
const ends = "header, footer, [role='banner' i], [role='contentinfo' i]";

/** The page's main part, the one element besides a dialog whose outside is the site's. */
export const mainPart = "main, [role='main' i]";

/** Whether an element other than the page itself, its `<html>` or `<body>`, holds both. */
function shareContainer(element: Element, field: Element): boolean {
  let around = composedParent(element);
  while (around && !containsAcross(around, field)) around = composedParent(around);
  return around !== null && !isHtmlElement(around, "body") && !isHtmlElement(around, "html");
}

/**
 * Whether `element` is in the site's own header, navigation or footer. One of a dialog, a form
 * or another part of the page is not, as an article's `<header>`, nor is one that holds `field`.
 * For a field in neither a main part nor a dialog, nor is a header or footer that something
 * smaller than the page holds with it, as that of a card around the form.
 */
export function inSiteChrome(element: Element, field: Element): boolean {
  const nav = closestAcross(element, navigation);
  if (nav && !containsAcross(nav, field)) return true;
  const bounded = dialogOf(field) !== undefined || closestAcross(field, mainPart) !== null;
  for (let at = closestAcross(element, ends); at;) {
    const above = composedParent(at);
    if (
      !containsAcross(at, field) &&
      !(above && closestAcross(above, parts)) &&
      (bounded || !shareContainer(at, field))
    )
      return true;
    at = above && closestAcross(above, ends);
  }
  return false;
}

/** Elements that are read as a control, never as the page's text. */
const fields =
  "input, select, textarea, [contenteditable]:not([contenteditable='false' i]), " +
  "[role~='textbox' i], [role~='searchbox' i], [role~='combobox' i], [role~='listbox' i]";
const link = "a[href], [role~='link' i]";
const dialogs = "dialog, [role~='dialog' i], [role~='alertdialog' i]";
const tab = "[role~='tab' i]";
const chosenTab = "[role~='tab' i][aria-selected='true' i]";
/**
 * The end of a sentence that speaks to somebody else and leaves the rest to the link after it,
 * as "New to Example?" and 「はじめての方は」 before "Create an account".
 */
const toOthers = /[^.!?。！？\n]*(?:[?？]|(?:方|お客様|お客さま)(?:は|へ|も)?)[\s、,:：]*$/u;
/** The most text read; a page with more says too much to be read. */
const areaLimit = 20_000;
/** How much is read after the form ended. */
const afterLimit = 300;

/** What a page's area says around a form ({@link areaText}). */
export interface AreaText {
  /** Its text, block by block, and after it the names that say something else. */
  readonly lines: string[];
  /** The headings among them that stand before the form's button, their names apart. */
  readonly headings: string[];
}

/** The names of an element: what its ARIA attributes, its title, an image's `alt` say. */
function namesOf(element: Element): string[] {
  const attribute = (name: string) => Element.prototype.getAttribute.call(element, name) ?? "";
  const labels = idList(element, "aria-labelledby").map(
    (id) => treeOf(element).getElementById(id)?.textContent ?? "",
  );
  const own =
    elementProperty(element, "localName") === "svg"
      ? [...element.querySelectorAll(":scope > title")].map((title) => title.textContent)
      : isHtmlElement(element, "img")
        ? [attribute("alt")]
        : [];
  return [...labels, attribute("aria-label"), ...own, attribute("title")].filter(
    (text) => text.trim() !== "",
  );
}

/**
 * What `root`, the area around a form, shows from its start to the end of the form and shortly
 * after it, up to the next heading: every text and name, but those of the site's header,
 * navigation and footer, of another dialog, of fields, buttons and links, a text that only
 * clicking makes a link and a tab not chosen among them, and of the nodes in `leave`. A link
 * inside a heading is the heading's text. A name that repeats the element's text is read once.
 * `undefined` when there is more than can be read.
 */
export function areaText(
  root: Element,
  { input, button, form }: { input: Element; button: Element; form: Element | null },
  leave: ReadonlySet<Node>,
): AreaText | undefined {
  const view = elementProperty(root, "ownerDocument").defaultView!;
  let text = "";
  const over: string[] = [];
  /** The names that differ from their element's text, apart from it so they cut no sentence. */
  const spoken: string[] = [];
  /** Where the text of the element being read starts, or before, once text was taken back. */
  let start = 0;
  const open = new Set([button, ...(form ? [form] : [])]);
  /** Where the text after the form starts, once it ended. */
  let after: number | undefined;
  let pressed = false;
  const ended = () => after !== undefined && text.length - after > afterLimit;
  const holds = (element: Element) =>
    containsAcross(element, input) || containsAcross(element, button);
  const visit = (node: Node, heading: boolean, visible: boolean): "stop" | undefined => {
    if (text.length > areaLimit || ended()) return "stop";
    if (leave.has(node)) return undefined;
    if (isText(node)) {
      if (visible) text += node.data.replaceAll(/\s+/gu, " ");
      return undefined;
    }
    if (!isElement(node) || !drawn(node)) return undefined;
    const matches = (selector: string) => Element.prototype.matches.call(node, selector);
    const style = view.getComputedStyle(node);
    if (Number(style.opacity) === 0 && !fadingIn(node) && !holds(node)) return undefined;
    if (!holds(node) && !matches(chosenTab)) {
      const pressable = isButton(node) || isScriptButton(node);
      if (pressable || (!heading && matches(link))) {
        const at = Math.max(0, text.length - afterLimit);
        const lead = text.slice(at).search(toOthers);
        if (lead !== -1) text = text.slice(0, at + lead);
        start = Math.min(start, text.length);
        return undefined;
      }
      if (matches(`${fields}, ${tab}, ${dialogs}`)) return undefined;
      if (matches(`${navigation}, ${ends}`) && inSiteChrome(node, input)) return undefined;
      // A text that only clicking makes a link, as an item of a site's menu.
      if (
        !heading &&
        !matches(`label, ${headings}`) &&
        !(form && containsAcross(form, node)) &&
        pointer(node)
      )
        return undefined;
    }
    const starts = matches(headings);
    if (starts && after !== undefined) return "stop";
    const block =
      elementProperty(node, "localName") === "br" || !style.display.startsWith("inline");
    if (block) text += "\n";
    const names = node === input || node === button ? [] : namesOf(node);
    if (isHtmlElement(node, "img")) text += names.map((name) => ` ${name} `).join("");
    const outer = start;
    start = text.length;
    let stopped: "stop" | undefined;
    if (node !== input && node !== button) {
      const children: (ChildNode | undefined)[] = [];
      enqueueFlat(node, children);
      for (const child of children.toReversed()) {
        stopped = visit(child!, heading || starts, style.visibility === "visible");
        if (stopped) break;
      }
    }
    if (starts || names.length) {
      const own = collapseText(text.slice(start));
      const others = isHtmlElement(node, "img")
        ? []
        : names.map(collapseText).filter((name) => name !== own);
      if (starts && !pressed) over.push(own, ...others);
      spoken.push(...others);
    }
    start = Math.min(outer, start);
    if (block) text += "\n";
    if (node === button) pressed = true;
    if (open.delete(node) && open.size === 0) after = text.length;
    return stopped;
  };
  visit(root, false, true);
  if (spoken.reduce((length, name) => length + name.length, text.length) > areaLimit)
    return undefined;
  return {
    lines: [...text.split("\n").map(collapseText), ...spoken].filter(Boolean),
    headings: over.filter(Boolean),
  };
}
