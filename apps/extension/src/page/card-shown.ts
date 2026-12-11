import { closestAcross, composedParent } from "./shadow";

// Whether a payment form's input shows to the person, as the popup's card fill reads it
// before it puts a card's detail in (ADR 0035 amendment of 2026-12-11): stricter than the
// executor's own checks, since a card number must never go into an input the person
// cannot see. A frame's own showing in the tab's page is read apart (`frame-shown.ts`).

/** The fewest CSS pixels each way a card input's visible box has. */
export const MIN_CARD_INPUT_PX = 8;

type Box = { left: number; top: number; right: number; bottom: number };

/**
 * The part of `element`'s box that the overflow clips of the elements around it, across
 * shadow trees, leave visible: each ancestor whose `overflow` or `clip-path` is not the
 * initial one, or that has a `clip`, cuts it to its own box.
 */
function clippedBox(element: Element): Box {
  const rect = element.getBoundingClientRect();
  const box: Box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  const view = element.ownerDocument.defaultView;
  if (!view) return box;
  for (let at = composedParent(element); at; at = composedParent(at)) {
    const style = view.getComputedStyle(at);
    const clips =
      style.overflowX !== "visible" ||
      style.overflowY !== "visible" ||
      (style.clipPath !== "" && style.clipPath !== "none") ||
      (style.clip !== "" && style.clip !== "auto");
    if (!clips) continue;
    const around = at.getBoundingClientRect();
    box.left = Math.max(box.left, around.left);
    box.top = Math.max(box.top, around.top);
    box.right = Math.min(box.right, around.right);
    box.bottom = Math.min(box.bottom, around.bottom);
  }
  return box;
}

/**
 * Whether a click at `element`'s centre lands on it, or on one of its labels or what such
 * a label holds, in the tree that holds it, when that centre is in its document's
 * viewport. A centre outside the viewport cannot be tested and counts as landing on it;
 * the caller scrolls the first input into view first.
 */
function uncovered(element: Element, box: Box): boolean {
  const view = element.ownerDocument.defaultView;
  if (!view) return false;
  const x = (box.left + box.right) / 2;
  const y = (box.top + box.bottom) / 2;
  if (x < 0 || y < 0 || x >= view.innerWidth || y >= view.innerHeight) return true;
  const root = element.getRootNode() as Document | ShadowRoot;
  const hit = root.elementFromPoint(x, y);
  if (!hit) return false;
  if (hit === element || element.contains(hit)) return true;
  const labels = "labels" in element ? [...((element as HTMLInputElement).labels ?? [])] : [];
  return labels.some((label) => label === hit || label.contains(hit));
}

/**
 * Whether `element` shows to the person: connected, rendered, not `inert`, at an opacity
 * above 0 together with every element around it, at least {@link MIN_CARD_INPUT_PX} each
 * way once the elements around it clip it, not before the page's start, and not covered at
 * its centre by another element ({@link uncovered}).
 */
export function cardControlShown(element: Element): boolean {
  const view = element.ownerDocument.defaultView;
  if (!view || !element.isConnected || closestAcross(element, "[inert]")) return false;
  if (
    !Element.prototype.checkVisibility.call(element, {
      opacityProperty: true,
      visibilityProperty: true,
      contentVisibilityAuto: true,
    })
  )
    return false;
  const box = clippedBox(element);
  if (
    box.right - box.left < MIN_CARD_INPUT_PX ||
    box.bottom - box.top < MIN_CARD_INPUT_PX ||
    box.right + view.scrollX <= 0 ||
    box.bottom + view.scrollY <= 0
  )
    return false;
  return uncovered(element, box);
}

/**
 * Whether a radio button of a card brand's group shows: itself, or, as a styled group
 * hides its native buttons, one of its labels ({@link cardControlShown}).
 */
export function cardChoiceShown(radio: HTMLInputElement): boolean {
  return cardControlShown(radio) || [...(radio.labels ?? [])].some(cardControlShown);
}

/**
 * Brings `element` into its document's view when its centre is outside it, at once and
 * not smoothly, so the person sees the inputs filled and the cover check can read them.
 */
export function scrollIntoViewIfOut(element: Element): void {
  const view = element.ownerDocument.defaultView;
  if (!view) return;
  const rect = element.getBoundingClientRect();
  const x = (rect.left + rect.right) / 2;
  const y = (rect.top + rect.bottom) / 2;
  if (x >= 0 && y >= 0 && x < view.innerWidth && y < view.innerHeight) return;
  element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
}
