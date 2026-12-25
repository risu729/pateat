import { masked, maskedBox } from "./card-mask";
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

export const SVG_NS = "http://www.w3.org/2000/svg";

/** The numbers of a computed `matrix()` or `matrix3d()`, or `undefined` for another value. */
function matrixOf(transform: string): number[] | undefined {
  const inner = /^matrix(?:3d)?\(([^)]*)\)$/u.exec(transform.trim())?.[1];
  if (inner === undefined) return undefined;
  const numbers = inner.split(",").map((part) => Number(part.trim()));
  return numbers.every(Number.isFinite) ? numbers : undefined;
}

/**
 * Whether a computed `transform` moves its element along the page's plane at most: none,
 * or a matrix of a 2D translation, as Chromium computes `translate()` to.
 */
function translationOnly(transform: string): boolean {
  if (transform === "" || transform === "none") return true;
  const numbers = matrixOf(transform);
  if (!numbers) return false;
  if (numbers.length === 6) {
    const [a, b, c, d] = numbers;
    return a === 1 && b === 0 && c === 0 && d === 1;
  }
  if (numbers.length !== 16) return false;
  // Column-major: all but the translation along x and y is the identity's.
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  return numbers.every((number, at) => at === 12 || at === 13 || number === identity[at]);
}

/**
 * Whether an element of computed `style` is drawn other than moved along the page's plane:
 * a `transform` other than a 2D translation, a `rotate` of any angle but zero, a `scale`
 * other than 1, a `translate` along the third axis, or an `offset-path`, which places and
 * may turn it along a path.
 */
export function transformed(style: CSSStyleDeclaration): boolean {
  const set = (value: string | undefined) =>
    value !== undefined && value !== "" && value !== "none";
  const { rotate, scale, translate, offsetPath } = style;
  return (
    !translationOnly(style.transform) ||
    (set(rotate) && !/(?:^|\s)0(?:deg|rad|grad|turn)?$/u.test(rotate)) ||
    (set(scale) && !scale.split(/\s+/u).every((part) => Number(part) === 1)) ||
    (set(translate) && (translate.split(/\s+/u)[2] ?? "0px") !== "0px") ||
    set(offsetPath)
  );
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

/**
 * The part of `element`'s box that its mask leaves opaque ({@link maskedBox}); undefined
 * without a mask and for one that cannot be read. Clicks reach an input where a mask hides
 * it, so unlike a clip read wrongly the cover check does not find it: a mask counts as
 * read only while `element` and all it is drawn through are moved at most ({@link
 * transformed}) and lie in no SVG drawing, so its box has the size and direction of the
 * mask's.
 */
export function maskOpaqueBox(
  element: Element,
  style: CSSStyleDeclaration,
  view: Window,
): Box | undefined {
  if (!masked(style)) return undefined;
  for (const { at, style: around } of drawnThrough(element, view))
    if (at.namespaceURI === SVG_NS || transformed(around)) return undefined;
  return maskedBox(element, style, zoomOf(element));
}

/**
 * Whether `element`, of computed `style`, draws itself and what it holds through an effect
 * whose result cannot be read: an SVG filter (`url()` in its `filter`) or a mask image,
 * either of which can make it fully transparent, but for a mask whose opaque part
 * {@link maskOpaqueBox} reads.
 */
export function unreadableEffect(
  element: Element,
  style: CSSStyleDeclaration,
  view: Window,
): boolean {
  return (
    style.filter.includes("url(") ||
    (masked(style) && maskOpaqueBox(element, style, view) === undefined)
  );
}

/**
 * The opacity `element` is drawn at: its own `opacity` and `filter` `opacity()` values
 * multiplied by those of every element it is drawn through ({@link drawnThrough}). For an
 * input (no `over`), 0 when one of them has an SVG filter or a mask that cannot be read
 * ({@link unreadableEffect}), as it may hide the input; what a mask that can be read leaves
 * of it is its box's to say. For an element drawn over the input
 * `over`, the walk ends below the first element that holds `over` too in the flat tree
 * (`flatContains`), whose opacity
 * draws both alike, and any such effect is read as none, as it may leave the cover opaque.
 */
export function drawnOpacity(element: Element, view: Window, over?: Element): number {
  let amount = 1;
  for (const { at, style } of drawnThrough(element, view)) {
    if (over) {
      if (at !== element && flatContains(at, over)) break;
      if (style.filter.includes("url(") || masked(style)) continue;
    } else if (unreadableEffect(at, style, view)) return 0;
    const own = Number.parseFloat(style.opacity);
    amount *= (Number.isFinite(own) ? own : 1) * filterOpacity(style.filter);
  }
  return amount;
}
