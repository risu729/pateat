import { onlySends } from "./birth-date-words";
import { headings } from "./form-words";
import type { PressKind } from "./identity-signs";
import { leadsToEnding, namesEnding } from "./identity-words";
import { inChrome, titleParts } from "./money";
import { closestAcross, queryAll } from "./shadow";
import { isButton, isScriptButton, collapseText, renderedText, shown } from "./text";

// What the person, or their agent, pressed on a page, for how the next page was reached (ADR
// 0035 amendment of 2026-12-31, `login/page-reach.ts`). Only the kind leaves this file.

const linkTextLimit = 200;
/** Whether a link's text says only that the person goes on, by a word more than a button's. */
const onlyGoesOn = (text: string) =>
  onlySends(text) ||
  /^(?:.{0,12}(?:は)?こちら(?:から)?|(?:お?手続き?|ページ)(?:へ|に)?(?:進む|すすむ)?|はい|同意(?:する|して(?:次へ|進む))?|yes|start|(?:click\s+)?here|get started|go on)$/iu.test(
    text.normalize("NFKC").trim(),
  );

/** All that a link is called; one that nothing names says nothing of where it leads. */
function linkTexts(link: Element): string[] {
  const texts = [
    renderedText(link, linkTextLimit) ?? "",
    link.getAttribute("aria-label") ?? "",
    link.getAttribute("title") ?? "",
    ...queryAll(link, "img[alt]").map((image) => image.getAttribute("alt") ?? ""),
  ];
  return texts.map(collapseText).filter(Boolean);
}

/** Whether the page itself, by its title or main heading, is one of an end, a payment or an order. */
const pageEnds = (document: Document) =>
  [
    titleParts(document.title)[0] ?? "",
    ...queryAll<HTMLElement>(document, headings)
      .filter((heading) => heading.matches("h1, [aria-level='1']") && shown(heading))
      .map((heading) => renderedText(heading, linkTextLimit) ?? ""),
  ].some(namesEnding);

/** Whether a link sends something, as those of Ruby on Rails do by an attribute. */
const sendsBy = (link: Element) =>
  ["data-method", "data-turbo-method"].some((name) => {
    const method = link.getAttribute(name)?.trim();
    return method !== undefined && method !== "" && !/^get$/iu.test(method);
  });

/** What following `link` does to this tab, or undefined when it leaves the tab as it is. */
function linkKind(link: HTMLAnchorElement | HTMLAreaElement): PressKind | undefined {
  const document = link.ownerDocument;
  if (sendsBy(link)) return "button";
  if (link.hasAttribute("download") || !/^https?:$/u.test(link.protocol)) return undefined;
  const target = link.target || document.querySelector<HTMLBaseElement>("base[target]")?.target;
  if (target && !/^_(?:self|top|parent)$/iu.test(target)) return undefined;
  const here = document.location.href.split("#")[0];
  if (link.href.split("#")[0] === here) return "other";
  const texts = linkTexts(link);
  if (texts.some(namesEnding) || leadsToEnding(new URL(link.href))) return "ending";
  if (texts.length && texts.every(onlyGoesOn)) return "onward";
  // An unnamed link, as a picture without a text, may lead to anything.
  if (!texts.length) return "other";
  return !inChrome(link) && pageEnds(document) ? "ending" : "link";
}

const fields = "input, select, textarea, option, label";
/** What acts when it is pressed, beside native buttons and {@link isScriptButton}. */
const acting =
  "summary, a, [onclick], [role='link' i], [role='menuitem' i], [role='tab' i], [role='option' i]";

/**
 * What a trusted click pressed, or undefined when it does nothing to this tab, as a link opened
 * in another one. A control of the site's header, navigation or footer is no content button,
 * whatever it is, though it may lead somewhere.
 */
export function pressKind(event: MouseEvent): PressKind | undefined {
  for (const node of event.composedPath()) {
    if (!(node instanceof Element)) continue;
    if ((node instanceof HTMLAnchorElement || node instanceof HTMLAreaElement) && node.href) {
      if (/^javascript:$/u.test(node.protocol)) return inChrome(node) ? "other" : "button";
      return event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
        ? undefined
        : linkKind(node);
    }
    if (isButton(node) || isScriptButton(node) || node.matches(acting))
      return inChrome(node) ? "other" : "button";
    if (node.matches(fields)) return "other";
  }
  const [target] = event.composedPath();
  const points =
    target instanceof Element && target.ownerDocument.defaultView
      ? /pointer/u.test(target.ownerDocument.defaultView.getComputedStyle(target).cursor)
      : false;
  return points && !closestAcross(target as Element, "header, footer, nav") ? "button" : "other";
}
