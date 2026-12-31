import { birthDateSaying, otherPurpose, saysError } from "./birth-date-words";
import type { DateControl } from "./birth-date-fields";
import { elementProperty } from "./form-native";
import { headings } from "./form-words";
import { inChrome, isLogo, leading, siteNames } from "./money";
import { sameWords } from "./money-signs";
import { isElement, isHtmlElement, isText } from "./node-kind";
import {
  closestAcross,
  composedOrder,
  composedParent,
  containsAcross,
  queryAll,
  treeOf,
} from "./shadow";
import { visible } from "./targets";
import { collapseText, isButton, renderedText, shown } from "./text";

// The parts of a page that asks for the birth date, or for another value that confirms who the
// person is (`identity-page.ts`, ADR 0035 amendments of 2026-12-31): the
// content its inputs stand in, what stands beside it on every page of a site, the texts of the
// content, and the errors it shows.

/** How much of a page's content is read; a longer one is read as one that is in doubt. */
const readLimit = 20_000;

const asides = "aside, [role='complementary' i], dialog, [role$='dialog' i]";
const besides = `${asides}, nav, [role='navigation' i], [role='menu' i], [role='search' i], search`;
const lists = "ul, ol, menu, [role='list' i]";
/** Names a site gives to what it shows beside each page's content. */
export const besideNames =
  /\b(?:footer|nav|navbar|sidenav|sidebar|cookies?|newsletter|chat|chatbot|drawer)\b/iu;
const menuNames = /\b(?:side|sidenav|sidebar|nav|navbar|menu|drawer)\b/iu;
const namesOf = (element: Element) =>
  ["id", "class", "role", "aria-label"]
    .map((name) => Element.prototype.getAttribute.call(element, name) ?? "")
    .join(" ")
    .replaceAll(/([a-z])([A-Z])/gu, "$1 $2")
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ");

/** Whether a list is a menu: it holds two or more links that lead elsewhere, or is named so. */
const isMenu = (list: Element) => leading(list) >= 2 || menuNames.test(namesOf(list));

/** The content around a form's inputs, and what stands in it beside them on each page. */
export interface PageContent {
  root: Element;
  beside: ReadonlySet<Element>;
}

/**
 * The content that `input` stands in: the page's `<main>`, or without one the whole page but
 * its fixed layers, its footer, its cookie notice and the like. Undefined where the input
 * itself stands beside the content or in a dialog, whose page behind it is not the one that
 * asks.
 */
export function contentAround(
  input: HTMLElement,
  { names = besideNames }: { names?: RegExp } = {},
): PageContent | undefined {
  if (inChrome(input) || closestAcross(input, asides)) return undefined;
  const document = input.ownerDocument;
  const main = closestAcross(input, "main, [role='main' i]");
  const root = main ?? document.body;
  const around = (element: Element) => containsAcross(element, input);
  const beside = new Set(
    [
      ...queryAll(root, besides),
      ...queryAll(root, "header, footer, [role='banner' i], [role='contentinfo' i]").filter(
        inChrome,
      ),
      ...queryAll(root, lists).filter(isMenu),
    ].filter((element) => !around(element)),
  );
  if (!main)
    for (let at: Element | null = input; at && at !== root; at = composedParent(at)) {
      const parent = composedParent(at);
      for (const sibling of parent ? elementProperty(parent, "children") : []) {
        if (sibling === at || queryAll(sibling, "h1").length) continue;
        const { position } = document.defaultView!.getComputedStyle(sibling);
        if (["fixed", "sticky"].includes(position) || names.test(namesOf(sibling)))
          beside.add(sibling);
      }
    }
  return { root, beside };
}

/** Whether `element` stands in the content, and not in what is beside it. */
export function inContent({ root, beside }: PageContent, element: Element): boolean {
  if (!containsAcross(root, element)) return false;
  for (let at: Element | null = element; at && at !== root; at = composedParent(at))
    if (beside.has(at)) return false;
  return true;
}

const links = "a, [role='link' i]";
const buttons = "button, [role='button' i]";
/** Whether a link stands in a sentence, as in "please contact us to update it". */
function inSentence(control: Element): boolean {
  const view = elementProperty(control, "ownerDocument").defaultView!;
  const letters = (text: string | null) => /\p{L}/u.test(text ?? "");
  const beside = (step: "previousSibling" | "nextSibling") => {
    let at: Node = control;
    for (;;) {
      const next: Node | null = at[step];
      if (!next) {
        const parent: Element | null = composedParent(at);
        if (!parent || !view.getComputedStyle(parent).display.startsWith("inline")) return false;
        at = parent;
      } else if (isText(next)) {
        if (letters(next.data)) return true;
        at = next;
      } else if (isElement(next)) {
        const inline = view.getComputedStyle(next).display.startsWith("inline");
        return (
          inline &&
          !next.matches(`${links}, ${buttons}, input, select, br, label`) &&
          letters(next.textContent)
        );
      } else at = next;
    }
  };
  return beside("previousSibling") || beside("nextSibling");
}

/** What ends a sentence beside blocks: a field, and a text of its own beside it. */
const breaks = "input, select, textarea, label, legend, small, button";
const sentences = (text: string): string[] =>
  text
    .split(/\n|[。！？]|(?<=[.!?])(?<!\be\.?g\.|\bi\.?e\.|\bd\.o\.b\.)\s+/iu)
    .map((sentence) => sentence.trim())
    .filter((sentence) => /[\p{L}\p{N}]/u.test(sentence));

/**
 * The sentences that `part` of the content shows, up to `until`, or undefined when it holds
 * more than is read. A button or link that is no part of a sentence says nothing of it.
 */
export function sentencesOf(
  part: Element,
  { beside }: PageContent,
  { until, leave = [] }: { until?: Element; leave?: Iterable<Element> } = {},
): string[] | undefined {
  const alone = [
    ...queryAll(part, buttons),
    ...queryAll(part, links).filter((link) => !inSentence(link)),
  ];
  const text =
    renderedText(part, readLimit, {
      separator: "\n",
      breaks,
      leave: new Set([...beside, ...alone, ...leave]),
      ...(until ? { until } : {}),
    }) ?? "";
  return text.length > readLimit ? undefined : sentences(text);
}

/** The text of the content with its links and buttons, for the amounts it shows. */
export const wholeText = ({ root, beside }: PageContent): string =>
  renderedText(root, readLimit, { leave: beside }) ?? "";

const attribute = (element: Element, name: string) =>
  collapseText(Element.prototype.getAttribute.call(element, name) ?? "");
const pictures = "img, svg, [role='img' i]";
/** Whether a picture is shown: an SVG, which is no HTML, in an element that is. */
function pictureShown(picture: Element): boolean {
  if (isHtmlElement(picture)) return shown(picture);
  let around = composedParent(picture);
  while (around && !isHtmlElement(around)) around = composedParent(around);
  return Element.prototype.checkVisibility.call(picture) && around !== null && shown(around);
}
/** What a shown picture says: its name, and the text an SVG draws. */
const pictureNames = (picture: Element): string[] =>
  pictureShown(picture)
    ? [
        attribute(picture, "alt"),
        attribute(picture, "aria-label"),
        picture.localName === "svg" ? collapseText(picture.textContent ?? "") : "",
      ].filter(Boolean)
    : [];
/** The name given to an element for those who do not see it, by the texts it refers to or itself. */
const givenName = (element: Element): string =>
  collapseText(
    attribute(element, "aria-labelledby")
      .split(" ")
      .map((id) => (id && treeOf(element).getElementById(id)?.textContent) || "")
      .join(" "),
  ) || attribute(element, "aria-label");
const spokenName = (element: Element): string =>
  givenName(element) || queryAll(element, pictures).flatMap(pictureNames).join(" ");

/** The words a style draws before or after an element; a symbol of an icon font is none. */
function styled(element: Element): string[] {
  const view = elementProperty(element, "ownerDocument").defaultView!;
  return ["::before", "::after"].flatMap((side) => {
    const { content, display } = view.getComputedStyle(element, side);
    if (display === "none") return [];
    const text = [...content.replaceAll(/url\([^)]*\)/gu, " ").matchAll(/"((?:[^"\\]|\\.)*)"/gu)]
      .map(([, said]) => said)
      .join("");
    return /[\p{L}\p{N}]/u.test(text) ? [text] : [];
  });
}

/**
 * What the pictures in `part` of the content say, and with `drawn` also the text that styles
 * draw there.
 */
export function picturedIn(part: Element, content: PageContent, { drawn = false } = {}): string[] {
  const own = (element: Element) => inContent(content, element);
  return [
    ...queryAll(part, pictures).filter(own).flatMap(pictureNames),
    ...(drawn
      ? [part, ...queryAll(part, "*")].filter((element) => own(element) && shown(element))
      : []
    ).flatMap(styled),
  ];
}

const regions =
  "main, section, article, fieldset, [role='main' i], [role='region' i], [role='group' i], [role='form' i]";
/** The names given to the form and to the regions around `input`. */
export function regionNames(input: HTMLElement, form: Element | null): string[] {
  const names = form ? [givenName(form)] : [];
  for (let at = composedParent(input); at; at = composedParent(at))
    if (at !== form && Element.prototype.matches.call(at, regions)) names.push(givenName(at));
  return names.filter(Boolean);
}

/** A text of the content that stands alone, and how large and how bold it is at most. */
interface TextBlock {
  element: Element;
  text: string;
  size: number;
  weight: number;
}

/** The texts before `input` in `part` of the content, but those of `leave`, links and buttons. */
function textBlocks(
  part: Element,
  content: PageContent,
  input: DateControl,
  leave: readonly Element[],
): TextBlock[] {
  const view = input.ownerDocument.defaultView!;
  const found = new Map<Element, TextBlock>();
  for (const element of [part, ...queryAll<HTMLElement>(part, "*")]) {
    const around = containsAcross(element, input);
    if (!around && composedOrder(element, input) > 0) continue;
    // Of an element around the input, only what stands before it.
    const nodes = [...elementProperty(element, "childNodes")];
    const end = nodes.findIndex((node) => isElement(node) && containsAcross(node, input));
    const own = (end < 0 ? nodes : nodes.slice(0, end))
      .flatMap((node) => (isText(node) ? node.data : []))
      .join(" ");
    if (
      !/[\p{L}\p{N}]/u.test(own) ||
      !shown(element) ||
      !inContent(content, element) ||
      closestAcross(element, `${buttons}, select, option, script, style`) ||
      leave.some((left) => containsAcross(left, element))
    )
      continue;
    const link = closestAcross(element, links);
    if (link && !inSentence(link)) continue;
    // A part of a sentence, as a bold word, counts for all of it.
    let block: Element = element;
    for (;;) {
      const parent = composedParent(block);
      if (!parent || containsAcross(parent, input)) break;
      if (!view.getComputedStyle(block).display.startsWith("inline")) break;
      block = parent;
    }
    const { fontSize, fontWeight } = view.getComputedStyle(element);
    const before = found.get(block);
    found.set(block, {
      element: block,
      text: collapseText(around ? own : (renderedText(block, readLimit) ?? "")),
      size: Math.max(before?.size ?? 0, Number.parseFloat(fontSize)),
      weight: Math.max(before?.weight ?? 0, Number(fontWeight)),
    });
  }
  return [...found.values()].sort((one, other) => composedOrder(one.element, other.element));
}

/** How long a text directly before the form may be to count as its title. */
const titleLimit = 80;
/**
 * What stands in the content before `part`, the part that asks for the date, as a title does,
 * whatever element it is: a text larger or bolder than the one that asks, and a short one
 * directly before the part.
 */
export function titlesBefore(
  content: PageContent,
  part: Element,
  input: DateControl,
  leave: readonly Element[],
): string[] {
  const blocks = textBlocks(content.root, content, input, leave);
  const inside = blocks.filter(({ element }) => containsAcross(part, element));
  const before = blocks.filter((block) => !inside.includes(block));
  const asking = inside.filter(({ text }) =>
    sentences(text).some((sentence) => birthDateSaying(sentence) === "ask"),
  );
  // Without one that asks in one piece, each text before the part counts.
  const least = (of: "size" | "weight") =>
    asking.length ? Math.min(...asking.map((block) => block[of])) : 0;
  const [size, weight] = [least("size"), least("weight")];
  return before
    .filter(
      (block, at) =>
        !(block.size <= size && block.weight <= weight) ||
        (at === before.length - 1 && block.text.length <= titleLimit),
    )
    .flatMap(({ text }) => sentences(text));
}

/**
 * The headings of the content (`heads`), and those above `input` outside it, as in a header
 * (`others`), but a menu's or a dialog's. One that is only the site's own name is left out: a
 * link to the site's root, or the same words as such a link or the name in its metadata. A
 * heading that names another purpose is never taken for the site's name. One without a text, as
 * a picture, has its accessible name; one that has none either is an empty text, of no known kind.
 */
export function headingsOf(
  content: PageContent,
  input: HTMLElement,
): { heads: string[]; others: string[] } {
  const document = input.ownerDocument;
  const names = siteNames(document);
  const heads: string[] = [];
  const others: string[] = [];
  for (const heading of queryAll<HTMLElement>(document, headings)) {
    if (!visible(heading)) continue;
    const text = collapseText(renderedText(heading, readLimit) ?? "") || spokenName(heading);
    if (text && !otherPurpose(text) && (isLogo(heading) || names.has(sameWords(text)))) continue;
    if (inContent(content, heading)) heads.push(text);
    else if (
      composedOrder(heading, input) < 0 &&
      !closestAcross(heading, `${besides}, ${lists}, footer, [role='contentinfo' i]`)
    )
      others.push(text);
  }
  return { heads, others };
}

const errorNames = "[class*='error' i], [class*='invalid' i], [class*='danger' i], [id*='error' i]";
const errorPlaces = `${errorNames}, [class*='validation' i], [data-valmsg-for], [data-valmsg-summary]`;
/** Marks of a wrong value on an input or a box around it. */
const wrongMarks = ".has-error, .is-invalid, .input-validation-error, [aria-invalid='true' i]";
const alerts = "[role~='alert' i], [aria-live='assertive' i]";

/** Which sentences a page says to ask for its value, and which that one was wrong. */
export interface ErrorWords {
  asks: (text: string) => boolean;
  refuses: (text: string) => boolean;
}
const birthDateErrors: ErrorWords = {
  asks: (text) => birthDateSaying(text) !== undefined,
  refuses: saysError,
};

/** The elements that show an error beside the inputs, or a place for one that has a text. */
export function errorElements(
  content: PageContent,
  inputs: readonly DateControl[],
  { asks }: ErrorWords = birthDateErrors,
): Element[] {
  const named = inputs.flatMap((input) =>
    (input.getAttribute("aria-errormessage") ?? "")
      .split(/\s+/u)
      .flatMap((id) => (id ? (treeOf(input).getElementById(id) ?? []) : [])),
  );
  return [...queryAll(content.root, errorPlaces), ...named].filter(
    (element) =>
      inContent(content, element) &&
      queryAll(element, "input, select, textarea, button").length === 0 &&
      !isButton(element) &&
      sentences(renderedText(element, readLimit, { separator: "\n" }) ?? "").some(
        (text) => !asks(text),
      ),
  );
}

/**
 * Whether the page shows that a value was refused: an input or a box around it is marked as
 * wrong, an alert has a text, a place for an error beside the inputs has one, as the messages of
 * jQuery Validate do, or a sentence of the content says so. What the page asks for, repeated in
 * an alert, is no error, nor is its title, which some sites announce so.
 */
export function showsError(
  content: PageContent,
  inputs: readonly DateControl[],
  words: ErrorWords = birthDateErrors,
): boolean {
  const [first] = inputs;
  if (!first) return false;
  const document = first.ownerDocument;
  const said = sentencesOf(content.root, content);
  return (
    inputs.some(
      (input) => closestAcross(input, wrongMarks) !== null || input.validity.customError,
    ) ||
    errorElements(content, inputs, words).length > 0 ||
    queryAll<HTMLElement>(document, alerts).some((alert) => {
      const text = renderedText(alert, readLimit, { separator: "\n" }) ?? "";
      return (
        text.replaceAll(/\s+/gu, " ").trim() !== document.title.trim() &&
        sentences(text).some((sentence) => !words.asks(sentence))
      );
    }) ||
    said?.some(words.refuses) === true
  );
}
