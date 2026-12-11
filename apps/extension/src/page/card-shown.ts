import { closestAcross, composedParent } from "./shadow";

// Whether a payment form's input shows to the person, as the popup's card fill reads it
// before it puts a card's detail in (ADR 0035 amendment of 2026-12-11): stricter than the
// executor's own checks, since a card number must never go into an input the person
// cannot see. A frame's own showing in the tab's page is read apart (`frame-shown.ts`).

/** The fewest CSS pixels each way a card input's visible box has. */
export const MIN_CARD_INPUT_PX = 8;

type Box = { left: number; top: number; right: number; bottom: number };

/**
 * Whether a computed `filter` makes what it draws invisible: an `opacity()` of 0, which
 * `checkVisibility`'s `opacityProperty` does not read.
 */
function filterHides(filter: string): boolean {
  for (const [, argument = ""] of filter.matchAll(/opacity\(([^)]*)\)/gu)) {
    const text = argument.trim();
    if (!text) continue;
    const amount = Number.parseFloat(text);
    if (Number.isFinite(amount) && amount <= 0) return true;
  }
  return false;
}

/** The `overflow` values whose box the person can scroll. */
const scrolls = new Set(["auto", "scroll"]);

/**
 * The part of `element`'s box that the overflow clips of the elements around it, across
 * shadow trees, leave visible: each ancestor whose `overflow` or `clip-path` is not the
 * initial one, or that has a `clip`, cuts it to its own box. With `scrollable`, an
 * ancestor the person can scroll along an axis (`overflow` `auto` or `scroll`) does not
 * cut it along that axis, as scrolling it brings the element into view. `undefined` when
 * a `filter` of the element or of one around it draws it at opacity 0.
 */
function clippedBox(element: Element, scrollable: boolean): Box | undefined {
  const rect = element.getBoundingClientRect();
  const box: Box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  const view = element.ownerDocument.defaultView;
  if (!view) return box;
  if (filterHides(view.getComputedStyle(element).filter)) return undefined;
  for (let at = composedParent(element); at; at = composedParent(at)) {
    const style = view.getComputedStyle(at);
    if (filterHides(style.filter)) return undefined;
    const cuts =
      (style.clipPath !== "" && style.clipPath !== "none") ||
      (style.clip !== "" && style.clip !== "auto");
    if (!cuts && style.overflowX === "visible" && style.overflowY === "visible") continue;
    const around = at.getBoundingClientRect();
    if (cuts || !scrollable || !scrolls.has(style.overflowX)) {
      box.left = Math.max(box.left, around.left);
      box.right = Math.min(box.right, around.right);
    }
    if (cuts || !scrollable || !scrolls.has(style.overflowY)) {
      box.top = Math.max(box.top, around.top);
      box.bottom = Math.min(box.bottom, around.bottom);
    }
  }
  return box;
}

/**
 * Whether a click at `element`'s centre (`x`, `y`, in its document's viewport) lands on
 * it, or on one of its labels or what such a label holds, in the tree that holds it.
 */
function uncovered(element: Element, x: number, y: number): boolean {
  const root = element.getRootNode() as Document | ShadowRoot;
  const hit = root.elementFromPoint(x, y);
  if (!hit) return false;
  if (hit === element || element.contains(hit)) return true;
  const labels = "labels" in element ? [...((element as HTMLInputElement).labels ?? [])] : [];
  return labels.some((label) => label === hit || label.contains(hit));
}

/**
 * The box `element` shows in wherever it lies against the viewport: connected, rendered,
 * not `inert`, at an opacity above 0 together with every element around it (its
 * `opacity` and an `opacity()` filter), and at least {@link MIN_CARD_INPUT_PX} each way
 * once the elements around it clip it (`scrollable`: as {@link clippedBox} reads it).
 * `undefined` when it does not.
 */
function renderedBox(element: Element, scrollable: boolean): Box | undefined {
  const view = element.ownerDocument.defaultView;
  if (!view || !element.isConnected || closestAcross(element, "[inert]")) return undefined;
  if (
    !Element.prototype.checkVisibility.call(element, {
      opacityProperty: true,
      visibilityProperty: true,
      contentVisibilityAuto: true,
    })
  )
    return undefined;
  const box = clippedBox(element, scrollable);
  if (!box || box.right - box.left < MIN_CARD_INPUT_PX || box.bottom - box.top < MIN_CARD_INPUT_PX)
    return undefined;
  return box;
}

/**
 * Whether `element` is rendered to show once scrolled into view, wherever it lies against
 * the viewport and the boxes around it the person can scroll ({@link renderedBox}): read
 * before it is scrolled to, and again for an input already seen in view while another one
 * is filled.
 */
export function cardControlRendered(element: Element): boolean {
  return renderedBox(element, true) !== undefined;
}

/**
 * Whether `element` shows to the person now: rendered ({@link renderedBox}), the centre
 * of its clipped box inside its document's viewport, at least {@link MIN_CARD_INPUT_PX}
 * of that box each way inside the viewport, and not covered at that centre by another
 * element ({@link uncovered}). With `whole`, as for an input of a frame, its whole box
 * also lies inside the viewport.
 */
export function cardControlShown(element: Element, { whole = false } = {}): boolean {
  const view = element.ownerDocument.defaultView;
  const box = renderedBox(element, false);
  if (!view || !box) return false;
  const width = view.innerWidth;
  const height = view.innerHeight;
  const x = (box.left + box.right) / 2;
  const y = (box.top + box.bottom) / 2;
  if (x < 0 || y < 0 || x >= width || y >= height) return false;
  if (
    Math.min(box.right, width) - Math.max(box.left, 0) < MIN_CARD_INPUT_PX ||
    Math.min(box.bottom, height) - Math.max(box.top, 0) < MIN_CARD_INPUT_PX
  )
    return false;
  if (whole) {
    const rect = element.getBoundingClientRect();
    if (rect.left < 0 || rect.top < 0 || rect.right > width || rect.bottom > height) return false;
  }
  return uncovered(element, x, y);
}

/**
 * Whether a radio button of a card brand's group is rendered: itself, or, as a styled
 * group hides its native buttons, one of its labels ({@link cardControlRendered}).
 */
export function cardChoiceRendered(radio: HTMLInputElement): boolean {
  return cardControlRendered(radio) || [...(radio.labels ?? [])].some(cardControlRendered);
}

/**
 * Brings `element` into its document's view when part of its box is outside it, at once
 * and not smoothly, so the person sees the input filled and the cover check can read it.
 */
function scrollIntoViewIfOut(element: Element): void {
  const view = element.ownerDocument.defaultView;
  if (!view) return;
  const rect = element.getBoundingClientRect();
  if (
    rect.left >= 0 &&
    rect.top >= 0 &&
    rect.right <= view.innerWidth &&
    rect.bottom <= view.innerHeight
  )
    return;
  element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
}

/**
 * Brings `element` into view ({@link scrollIntoViewIfOut}), then reads whether it shows
 * ({@link cardControlShown}).
 */
export function showCardControl(element: Element, options: { whole?: boolean } = {}): boolean {
  if (!cardControlRendered(element)) return false;
  scrollIntoViewIfOut(element);
  return cardControlShown(element, options);
}

/**
 * Brings a card brand's radio button into view and reads whether it shows: the button
 * itself, or else each of its labels in turn ({@link showCardControl}).
 */
export function showCardChoice(radio: HTMLInputElement, options: { whole?: boolean } = {}) {
  return [radio, ...(radio.labels ?? [])].some((element) => showCardControl(element, options));
}
