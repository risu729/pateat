import { flatContains, flatParent } from "./shadow";

// Readings of computed style that both halves of the card fill's check of whether an input
// shows use: how the input itself is rendered and clipped (`card-shown.ts`) and whether
// anything is drawn over it (`card-covered.ts`).

/** A box in a document's viewport, in CSS pixels. */
export type Box = { left: number; top: number; right: number; bottom: number };

/** A point in a document's viewport, in CSS pixels. */
export type Point = readonly [x: number, y: number];

/**
 * The least opacity a card input is drawn at, together with every element around it: a
 * nearly transparent input is one the person cannot read. A cover drawn over it at less
 * than `1 - MIN_CARD_INPUT_OPACITY` leaves it as readable, and does not count.
 */
export const MIN_CARD_INPUT_OPACITY = 0.5;

/** The alpha of a computed colour, from 0 to 1; 1 for one it cannot read. */
export function alphaOf(color: string): number {
  const value = color.trim();
  if (value === "transparent") return 0;
  // `rgba(0, 0, 0, 0.5)`, or the alpha after a slash in the other colour functions.
  const alpha =
    /^rgba\([^)]*,\s*([^,)]+)\)$/u.exec(value)?.[1] ?? /\/\s*([^)]+)\)$/u.exec(value)?.[1];
  if (alpha === undefined) return 1;
  const number = Number.parseFloat(alpha);
  if (!Number.isFinite(number)) return 1;
  return Math.min(1, Math.max(0, alpha.trim().endsWith("%") ? number / 100 : number));
}

/** Whether a computed colour is fully transparent. */
export const transparent = (color: string) => alphaOf(color) === 0;

/**
 * The effective CSS `zoom` of `element`, its own multiplied by that of every element around
 * it (`currentCSSZoom`), which scales its box but not the lengths of its computed style;
 * 1 where the browser does not say.
 */
export function zoomOf(element: Element): number {
  const zoom = element.currentCSSZoom;
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}

/**
 * Whether `element` is in the top layer, as an open modal dialog, popover or fullscreen
 * element: its containing block is the viewport, and the elements around it neither clip
 * it nor draw it at their opacity. A selector the browser does not know matches nothing.
 */
export function inTopLayer(element: Element): boolean {
  return [":modal", ":popover-open", ":fullscreen"].some((selector) => {
    try {
      return Element.prototype.matches.call(element, selector);
    } catch {
      return false;
    }
  });
}

/**
 * Whether an element of computed `style` is the containing block of a `position: fixed`
 * descendant (and so of an absolutely placed one too), in place of the viewport.
 */
export function holdsFixed(style: CSSStyleDeclaration): boolean {
  const set = (value: string | undefined) =>
    value !== undefined && value !== "" && value !== "none";
  return (
    set(style.transform) ||
    set(style.translate) ||
    set(style.rotate) ||
    set(style.scale) ||
    set(style.perspective) ||
    set(style.filter) ||
    set(style.backdropFilter) ||
    style.transformStyle === "preserve-3d" ||
    /\b(?:layout|paint|strict|content)\b/u.test(style.contain) ||
    /\b(?:transform|translate|rotate|scale|perspective|filter|contain)\b/u.test(style.willChange) ||
    style.contentVisibility === "auto" ||
    style.contentVisibility === "hidden"
  );
}

/**
 * Whether an element of computed `style` is the containing block of a descendant placed
 * by `position`: any for one in flow or `relative` or `sticky`, a positioned one or the
 * root element (`root`, whose box the initial containing block stands for) for an
 * absolutely placed one, and only one that {@link holdsFixed} for a fixed one.
 */
export function holds(position: string, style: CSSStyleDeclaration, root: boolean): boolean {
  if (position === "fixed") return holdsFixed(style);
  if (position === "absolute") return root || style.position !== "static" || holdsFixed(style);
  return true;
}

/**
 * The elements `element` is drawn through, itself first, in the flat tree ({@link
 * flatParent}): each element around it up to the first in the top layer ({@link
 * inTopLayer}), through the slot that shows an element of a shadow host's own tree and
 * the elements of the shadow tree around that slot, leaving out those of `display:
 * contents`, as a slot, which have no box to clip, place or draw it with.
 */
export function* drawnThrough(element: Element, view: Window) {
  for (let at: Element | null = element; at; at = flatParent(at)) {
    const style = view.getComputedStyle(at);
    if (at === element || style.display !== "contents") yield { at, style };
    if (inTopLayer(at)) return;
  }
}

/** The product of the `opacity()` functions of a computed `filter`. */
export function filterOpacity(filter: string): number {
  let amount = 1;
  for (const [, argument = ""] of filter.matchAll(/opacity\(([^)]*)\)/gu)) {
    const text = argument.trim();
    if (!text) continue;
    const number = Number.parseFloat(text);
    if (!Number.isFinite(number)) continue;
    amount *= Math.min(1, Math.max(0, text.endsWith("%") ? number / 100 : number));
  }
  return amount;
}

/** The mask properties whose image, other than `none`, may hide what it masks. */
const maskImages = ["mask-image", "-webkit-mask-image", "-webkit-mask-box-image-source"];

/**
 * Whether an element of computed `style` draws itself and what it holds through an effect
 * whose result cannot be read: an SVG filter (`url()` in its `filter`) or a mask image,
 * either of which can make it fully transparent.
 */
export function unreadableEffect(style: CSSStyleDeclaration): boolean {
  return (
    style.filter.includes("url(") ||
    maskImages.some((property) => {
      const value = style.getPropertyValue(property);
      return value !== "" && value !== "none";
    })
  );
}

/**
 * The opacity `element` is drawn at: its own `opacity` and `filter` `opacity()` values
 * multiplied by those of every element it is drawn through ({@link drawnThrough}). For an
 * input (no `over`), 0 when one of them has an SVG filter or a mask ({@link
 * unreadableEffect}), as it may hide the input. For an element drawn over the input
 * `over`, the walk ends below the first element that holds `over` too in the flat tree
 * (`flatContains`), whose opacity
 * draws both alike, and such an effect is read as none, as it may leave the cover opaque.
 */
export function drawnOpacity(element: Element, view: Window, over?: Element): number {
  let amount = 1;
  for (const { at, style } of drawnThrough(element, view)) {
    if (over && at !== element && flatContains(at, over)) break;
    if (unreadableEffect(style)) {
      if (!over) return 0;
      continue;
    }
    const own = Number.parseFloat(style.opacity);
    amount *= (Number.isFinite(own) ? own : 1) * filterOpacity(style.filter);
  }
  return amount;
}
