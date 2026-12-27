import { composedParent, flatContains, formOf, queryAll } from "./shadow";
import { openModals, shown } from "./text";

/** How far, in CSS pixels, a layer's edge may stop short of the viewport's, for rounding. */
const edge = 1;

/**
 * Whether `element` is a fixed layer drawn over the whole viewport: its box reaches every
 * edge, and what a click at the viewport's centre lands on is inside it.
 */
function coversViewport(element: Element): boolean {
  const document = element.ownerDocument;
  const view = document.defaultView;
  if (!view || view.getComputedStyle(element).position !== "fixed") return false;
  const { clientWidth, clientHeight } = document.documentElement;
  const width = Math.min(clientWidth, view.innerWidth);
  // In quirks mode the root element's height is the page's, not the viewport's.
  const height = Math.min(clientHeight, view.innerHeight);
  const box = element.getBoundingClientRect();
  if (
    width <= 0 ||
    height <= 0 ||
    box.left > edge ||
    box.top > edge ||
    box.right < width - edge ||
    box.bottom < height - edge
  )
    return false;
  const hit = document.elementFromPoint(width / 2, height / 2);
  return hit !== null && flatContains(element, hit);
}

/**
 * The dialogs a sign-in may sit in, before the page behind them: the open modal dialogs
 * ({@link openModals}), and each fixed layer over the whole viewport that is the innermost
 * one around a shown password input outside every form and every open modal, which a page
 * may draw without a role or `aria-modal` (KrisFlyer's "Log in" on its home page, inside
 * the site's header beside the "LOG IN" button that opens it, 2026-12-27; ADR 0072
 * amendment of 2026-12-27). A person cannot press what lies behind such a layer. A layer
 * that holds the whole page, as an app's root does, changes nothing in it.
 */
export function signInDialogs(document: Document): HTMLElement[] {
  const open = openModals(document);
  const layers = new Set<HTMLElement>();
  for (const input of queryAll<HTMLInputElement>(document, "input")) {
    if (
      input.type !== "password" ||
      formOf(input) !== null ||
      !shown(input) ||
      open.some((modal) => flatContains(modal, input))
    )
      continue;
    let around: Element | null = input;
    while (around && !(around instanceof HTMLElement && coversViewport(around)))
      around = composedParent(around);
    if (around instanceof HTMLElement && around.localName !== "body") layers.add(around);
  }
  return [...open, ...layers];
}
