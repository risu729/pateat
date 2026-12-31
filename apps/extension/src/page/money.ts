import { pageAmount, showsAnyAmount } from "./amount";
import { namesMoneyMove } from "./code-source";
import { mergeSigns, noMoneySigns, sameWords, wordDigest, type MoneySigns } from "./money-signs";
import { closestAcross, composedParent, queryAll, readingPage } from "./shadow";
import {
  buttonText,
  collapseText,
  isButton,
  isRoleButton,
  isScriptButton,
  isScriptLink,
  readBehindModal,
  renderedText,
  scriptControls,
  shown,
} from "./text";

/** How much of a heading is read; a longer one names no single thing. */
const headingLimit = 300;
/** How much of a group of links is read for a text beside them. */
const groupLimit = 4000;

const parts = "article, aside, dialog, main, section, [role='main' i], [role$='dialog' i]";
/**
 * Whether an element stands in what a site shows on every page: its navigation, its header or
 * its footer. The `<header>` and `<footer>` of a part of the page, as of `<main>` or a dialog,
 * are that part's own.
 */
export function inChrome(element: Element): boolean {
  if (
    closestAcross(
      element,
      "nav, [role='navigation' i], [role='banner' i], [role='contentinfo' i]",
    ) !== null
  )
    return true;
  for (let bar = closestAcross(element, "header, footer"); bar;) {
    if (closestAcross(bar, parts) === null) return true;
    const parent = composedParent(bar);
    bar = parent && closestAcross(parent, "header, footer");
  }
  return false;
}

const hrefOf = (link: Element) => link.getAttribute("href")?.trim() ?? "";
/** Whether a link leads to the root of a site, as a logo does. */
function toRoot(link: Element): boolean {
  const href = hrefOf(link);
  if (!href || href.startsWith("#")) return false;
  const url = URL.parse(href, link.ownerDocument.baseURI);
  return url !== null && /^https?:$/u.test(url.protocol) && url.pathname === "/" && !url.hash;
}

/** Whether a heading is only a link to the site's root, inside or around it. */
export function isLogo(heading: Element): boolean {
  const around = closestAcross(heading, "a[href]");
  if (around) return toRoot(around);
  const links = queryAll(heading, "a[href]").filter(toRoot);
  return (
    links.length > 0 &&
    !collapseText(renderedText(heading, headingLimit, { leave: new Set(links) }) ?? "")
  );
}

/** Whether a link leads somewhere, unlike a script's or one that stays on the page. */
const leads = (link: Element) =>
  !isScriptButton(link) && hrefOf(link) !== "" && !hrefOf(link).startsWith("#");
/** How many links of `area` lead somewhere. */
export const leading = (area: Element) => queryAll(area, "a[href]").filter(leads).length;

/**
 * Whether a script link only opens a part of a menu: it stands among two or more links that
 * lead somewhere, in a list without an amount or in a group that holds nothing but links. One
 * alone, as 「注文する」 under an order, is a button.
 */
function opensMenu(link: Element): boolean {
  if (!isScriptLink(link)) return false;
  const list = closestAcross(link, "ul, ol, menu, dl, [role='list' i], [role='menu' i]");
  if (list && leading(list) >= 2) return !showsAnyAmount(list);
  let group = composedParent(link);
  while (group && leading(group) < 2) group = composedParent(group);
  return (
    group !== null &&
    !/[\p{L}\p{N}]/u.test(renderedText(group, groupLimit, { skip: "a" }) ?? "") &&
    !queryAll(group, "button, input, select, textarea").some((control) => shown(control))
  );
}

/** The names a site gives itself on the page: in its metadata, and on the links to its root. */
export function siteNames(document: Document): Set<string> {
  const metadata = queryAll(
    document,
    "meta[property='og:site_name' i], meta[name='application-name' i]",
  ).map((meta) => meta.getAttribute("content") ?? "");
  const logos = queryAll(document, "a[href]")
    .filter(toRoot)
    .flatMap((link) => [
      renderedText(link, headingLimit) ?? "",
      ...queryAll(link, "img[alt]").map((image) => image.getAttribute("alt")!),
    ]);
  return new Set([...metadata, ...logos].map((name) => sameWords(collapseText(name))));
}

/** A title's parts, as in 「振込 | 〇〇銀行」; most name the site or a part of it. */
export const titleParts = (title: string): string[] =>
  title.normalize("NFKC").split(/[|:;>»›–—―【】]|\s-|-\s/u);

const editable =
  "[contenteditable]:not([contenteditable='false' i]), [role='textbox' i], [role='spinbutton' i]";
/**
 * Whether the page has something to send or press: a form, or a shown field, button
 * (`isRoleButton` included) or frame, whose content is not read. A script's link does not
 * count, as a home page has such ones too, nor what stands in the page's chrome.
 */
const hasControls = (document: Document): boolean =>
  queryAll(document, `form, button, input, select, textarea, iframe, ${editable}`).some(
    (element) => (element.localName === "form" || shown(element)) && !inChrome(element),
  ) ||
  queryAll(document, scriptControls).some(
    (element) => isRoleButton(element) && shown(element) && !inChrome(element),
  );

/**
 * What the page says of money (ADR 0035 amendment of 2026-12-30), read also behind an open
 * dialog, as a dialog may ask over the form it is for: whether it shows an amount or asks for
 * one (`pageAmount`), and which parts of its title and which shown headings and buttons name a
 * transfer, a payment, an order, a withdrawal, a sale or the like (`namesMoneyMove`), as
 * digests. What a site shows on every page is left out: links, the header, the footer and the
 * navigation (`inChrome`), a logo (`isLogo`), what opens a menu (`opensMenu`) and the site's
 * own name (`siteNames`). The headings of a page with nothing to send or press and no amount
 * stand apart (`offers`). No text or amount leaves the function.
 */
export const moneySigns = (document: Document): MoneySigns =>
  readingPage(() =>
    readBehindModal(document, () => {
      const headings = queryAll(document, "h1, h2, h3, h4, h5, h6, legend, [role~='heading' i]")
        .map((heading) => [heading, renderedText(heading, headingLimit) ?? ""] as const)
        .filter(
          ([heading, text]) => namesMoneyMove(text) && !inChrome(heading) && !isLogo(heading),
        );
      const buttons = queryAll(document, "button, input, [role='button' i], a")
        .filter((button) => isButton(button) || isScriptButton(button))
        .map((button) => [button, buttonText(button) ?? ""] as const)
        .filter(
          ([button, text]) => namesMoneyMove(text) && !inChrome(button) && !opensMenu(button),
        );
      const titles = titleParts(document.title).filter(namesMoneyMove);
      const named = headings.map(([, text]) => text);
      const pressed = buttons.map(([, text]) => text);
      const amount = pageAmount(document);
      const site =
        titles.length + named.length + pressed.length > 0 ? siteNames(document) : new Set<string>();
      const digests = (texts: readonly string[]) =>
        texts.filter((text) => !site.has(sameWords(text))).map(wordDigest);
      // Merged with nothing, so that each digest stands once, their number is bounded, and the
      // headings count as `words` beside an amount or a control.
      return mergeSigns(noMoneySigns, {
        amount,
        titles: digests(titles),
        words: digests(pressed),
        offers: digests(named),
        controls: hasControls(document),
      });
    }),
  );
