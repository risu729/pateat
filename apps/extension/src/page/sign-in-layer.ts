import { flatContains, flatParent, formOf, queryAll, shadowRootOf } from "./shadow";
import { openModals, shown } from "./text";

/** How far, in CSS pixels, a layer's edge may stop short of the viewport's, for rounding. */
const edge = 1;

/** The viewport of `document`, without its scroll bars. */
function viewportOf(document: Document): { width: number; height: number } {
  const { clientWidth, clientHeight } = document.documentElement;
  const view = document.defaultView;
  // In quirks mode the root element's height is the page's, not the viewport's.
  return {
    width: Math.min(clientWidth, view?.innerWidth ?? 0),
    height: Math.min(clientHeight, view?.innerHeight ?? 0),
  };
}

/** The innermost element a click at a point of the viewport lands on, shadow trees included. */
function hitAt(document: Document, x: number, y: number): Element | null {
  let hit = document.elementFromPoint(x, y);
  while (hit) {
    const inner: Element | null = shadowRootOf(hit)?.elementFromPoint(x, y) ?? null;
    if (!inner || inner === hit || !flatContains(hit, inner)) return hit;
    hit = inner;
  }
  return hit;
}

/**
 * Whether `element` is a fixed layer drawn over the whole viewport: its box reaches every
 * edge, and what a click at the viewport's centre lands on is inside it.
 */
function coversViewport(element: Element): boolean {
  const document = element.ownerDocument;
  if (document.defaultView?.getComputedStyle(element).position !== "fixed") return false;
  const { width, height } = viewportOf(document);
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
  const hit = hitAt(document, width / 2, height / 2);
  return hit !== null && flatContains(element, hit);
}

/**
 * The fixed layers over the whole viewport of a page with no open modal dialog, each the
 * innermost one around a shown password input outside every form.
 */
function signInLayers(document: Document): HTMLElement[] {
  const layers = new Set<HTMLElement>();
  for (const input of queryAll<HTMLInputElement>(document, "input")) {
    if (input.type !== "password" || formOf(input) !== null || !shown(input)) continue;
    let around: Element | null = input;
    while (around && !coversViewport(around)) around = flatParent(around);
    if (around instanceof HTMLElement && around !== document.body) layers.add(around);
  }
  return [...layers];
}

/**
 * The dialogs a sign-in may sit in, before the page behind them: the open modal dialogs
 * ({@link openModals}), or without one, each fixed layer over the whole viewport that is the
 * innermost one around a shown password input outside every form, which a page may draw
 * without a role or `aria-modal` (KrisFlyer's "Log in" on its home page, inside the site's
 * header beside the "LOG IN" button that opens it, 2026-12-27; ADR 0072 amendment of
 * 2026-12-27). Unlike a modal, a layer says nothing of what lies outside it: see
 * {@link pressableOver}.
 */
export function signInDialogs(document: Document): HTMLElement[] {
  const open = openModals(document);
  return open.length ? open : signInLayers(document);
}

/**
 * Whether a person can press `element` though it lies outside a layer over the page, as a
 * footer an app draws beside its full-screen part: a click at the element's centre lands on
 * it. Only for a layer, as an open modal dialog blocks the rest of the page wherever it lies.
 */
export function pressableOver(element: Element): boolean {
  const document = element.ownerDocument;
  const box = element.getBoundingClientRect();
  const hit = hitAt(document, box.x + box.width / 2, box.y + box.height / 2);
  return hit !== null && flatContains(element, hit);
}

/**
 * Whether a click at the centre of `input` lands on something else, as a layer over the page
 * or another panel drawn over its form, or the page does not scroll as far to the right as it
 * lies, or an element around it cuts it off, as a panel slid out of its box. One outside the
 * viewport that scrolling shows and its own label lay nothing over it.
 */
export function overlaid(input: HTMLElement): boolean {
  const document = input.ownerDocument;
  const { labels } = input as { labels?: NodeListOf<HTMLLabelElement> | null };
  const box = input.getBoundingClientRect();
  const x = box.x + box.width / 2;
  const { width } = viewportOf(document);
  const right = x + (document.defaultView?.scrollX ?? 0);
  if (right > Math.max(width, document.documentElement.scrollWidth)) return true;
  const hit = hitAt(document, x, box.y + box.height / 2);
  return (
    hit !== null &&
    !flatContains(input, hit) &&
    ![...(labels ?? [])].some((label) => flatContains(label, hit))
  );
}

/**
 * Whether what a click at the centre of `element` lands on lies in a panel drawn over it: an
 * element around the click's target that does not hold `element` and that `panel` accepts, as
 * the layer Lenovo ID lays over its password form to ask for a code (#2334). One whose centre
 * lies outside the viewport is not read as covered, as no click there says what is drawn.
 */
export function coveredByPanel(element: Element, panel: (around: Element) => boolean): boolean {
  const box = element.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return false;
  let around = hitAt(element.ownerDocument, box.x + box.width / 2, box.y + box.height / 2);
  if (around && flatContains(element, around)) return false;
  for (; around && !flatContains(around, element); around = flatParent(around))
    if (panel(around)) return true;
  return false;
}
