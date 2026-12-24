import { uncovered } from "./card-covered";
import { shadowsOf } from "./card-paint";
import {
  alphaOf,
  type Box,
  drawnOpacity,
  drawnThrough,
  filterOpacity,
  holdsFixed,
  MIN_CARD_INPUT_OPACITY,
  type Point,
  transparent,
  unreadableEffect,
  zoomOf,
} from "./card-style";
import type { FrameReading } from "./frame-shown";
import { flatParent, readingPage } from "./shadow";

// Whether a payment form's input shows to the person, as the popup's card fill reads it
// before it puts a card's detail in (ADR 0035 amendment of 2026-12-11): stricter than the
// executor's own checks, since a card number must never go into an input the person
// cannot see. Whether anything is drawn over it is read apart (`card-covered.ts`), and so is
// a frame's own showing in the tab's page (`frame-shown.ts`).

/** The fewest CSS pixels each way a card input's visible box has. */
export const MIN_CARD_INPUT_PX = 8;

/**
 * Why a card input does not show now ({@link cardControlHidden}), as the card fill's log
 * names it: not rendered (disconnected, not drawn, or content skipped), `inert`, drawn
 * transparent ({@link CardControlFaint}), smaller than {@link MIN_CARD_INPUT_PX} either way
 * itself (`tiny`) or once the elements around it clip it (`clipped`), out of the viewport,
 * not whole in a frame's viewport, or covered.
 */
export type CardControlHidden =
  | "not-rendered"
  | "inert"
  | CardControlFaint
  | "tiny"
  | "clipped"
  | "out-of-view"
  | "not-whole"
  | "covered";

/**
 * Which reading made a card input transparent, by the CSS that does it: its own `opacity`
 * or `opacity()` filter below {@link MIN_CARD_INPUT_OPACITY} (`opacity`), or only together
 * with those of the elements it is drawn through (`opacity-around`), a mask image or an SVG
 * filter on it or around it (`mask`), or its text drawn fully transparent, by `color`
 * (`text-color`) or `-webkit-text-fill-color` (`text-fill-color`).
 */
export type CardControlFaint =
  | "opacity"
  | "opacity-around"
  | "mask"
  | "text-color"
  | "text-fill-color";

/**
 * Whether `element`, with every element it is drawn through, is drawn too transparent to
 * read, and by which CSS ({@link CardControlFaint}); undefined when it is not.
 */
function faintBy(element: Element, view: Window): CardControlFaint | undefined {
  if (drawnOpacity(element, view) < MIN_CARD_INPUT_OPACITY) {
    const around = [...drawnThrough(element, view)];
    if (around.some(({ style }) => unreadableEffect(style))) return "mask";
    const own = around[0]!.style;
    const opacity = Number.parseFloat(own.opacity);
    return (Number.isFinite(opacity) ? opacity : 1) * filterOpacity(own.filter) <
      MIN_CARD_INPUT_OPACITY
      ? "opacity"
      : "opacity-around";
  }
  const text =
    element instanceof HTMLSelectElement ||
    (element instanceof HTMLInputElement &&
      element.type !== "radio" &&
      element.type !== "checkbox");
  if (!text) return undefined;
  const style = view.getComputedStyle(element);
  if (textDrawn(style)) return undefined;
  return transparent(style.color) ? "text-color" : "text-fill-color";
}

/** The most a text shadow that draws an input's glyphs is blurred, in CSS pixels. */
const MAX_TEXT_SHADOW_BLUR_PX = 1;
/** The farthest a text shadow that draws an input's glyphs lies from them, in CSS pixels. */
const MAX_TEXT_SHADOW_OFFSET_PX = 4;

/**
 * Whether an input of computed `style` draws the glyphs of its text: filled by its
 * `-webkit-text-fill-color` (which Chromium computes from `color` when the page sets none,
 * and which fills the glyphs in its place when the page does, so a transparent `color`
 * alone hides nothing), outlined by a `-webkit-text-stroke` of at least
 * {@link MIN_CARD_INPUT_OPACITY}, or drawn by a sharp `text-shadow` that close and that
 * opaque, as a page that hides the caret with `color: transparent; text-shadow: 0 0 0 #000`
 * does.
 */
function textDrawn(style: CSSStyleDeclaration): boolean {
  if (!transparent(style.getPropertyValue("-webkit-text-fill-color"))) return true;
  const stroke = Number.parseFloat(style.getPropertyValue("-webkit-text-stroke-width"));
  if (
    stroke > 0 &&
    alphaOf(style.getPropertyValue("-webkit-text-stroke-color")) >= MIN_CARD_INPUT_OPACITY
  )
    return true;
  return (shadowsOf(style.textShadow) ?? []).some(
    (shadow) =>
      !shadow.inset &&
      shadow.alpha >= MIN_CARD_INPUT_OPACITY &&
      shadow.blur <= MAX_TEXT_SHADOW_BLUR_PX &&
      Math.abs(shadow.x) <= MAX_TEXT_SHADOW_OFFSET_PX &&
      Math.abs(shadow.y) <= MAX_TEXT_SHADOW_OFFSET_PX,
  );
}

/**
 * How far, in CSS pixels, an input's box may lie past where it is read whole: the browser
 * rounds the area it reads from the page around a frame of another origin, and a frame's
 * viewport is a whole number of pixels while the box it holds may be fractional, as an
 * input of 19.2 pixels in a frame of 19.2 pixels, whose `innerHeight` is 19.
 */
const AREA_ROUNDING_PX = 1;

/** The `overflow` values whose box the person can scroll. */
const scrolls = new Set(["auto", "scroll"]);

/**
 * Whether an element of computed `style` is the containing block of a descendant placed
 * by `position`: any for one in flow or `relative` or `sticky`, a positioned one or the
 * root element (`root`, whose box the initial containing block stands for) for an
 * absolutely placed one, and only one that {@link holdsFixed} for a fixed one.
 */
function holds(position: string, style: CSSStyleDeclaration, root: boolean): boolean {
  if (position === "fixed") return holdsFixed(style);
  if (position === "absolute") return root || style.position !== "static" || holdsFixed(style);
  return true;
}

/**
 * Whether an element of computed `style` applies any containment (`contain`,
 * `container-type` or `content-visibility`), which keeps `<body>`'s `overflow` from
 * being the viewport's when it is on the root element or `<body>`.
 */
function contained(style: CSSStyleDeclaration): boolean {
  return (
    (style.contain !== "" && style.contain !== "none") ||
    (style.containerType !== "" && style.containerType !== "normal") ||
    (style.contentVisibility !== "" && style.contentVisibility !== "visible")
  );
}

/**
 * A length of a computed value in CSS pixels, a percentage of `whole`, or the two added
 * as Chromium computes them (`calc(100% - 90px)`, as of a `rect()` clip-path), its pixels
 * at CSS `zoom` (`zoomOf`): a computed length is not zoomed, while the box it cuts is.
 */
function lengthOf(text: string, whole: number, zoom: number): number | undefined {
  const value = text.trim();
  const sum = /^calc\((-?[\d.]+(?:e-?\d+)?)%\s+([+-])\s+([\d.]+(?:e-?\d+)?)px\)$/u.exec(value);
  if (sum) {
    const pixels = (sum[2] === "-" ? -1 : 1) * Number(sum[3]) * zoom;
    const amount = (Number(sum[1]) / 100) * whole + pixels;
    return Number.isFinite(amount) ? amount : undefined;
  }
  const number = Number.parseFloat(value);
  if (!Number.isFinite(number)) return undefined;
  if (/^-?[\d.]+(?:e-?\d+)?%$/u.test(value)) return (number / 100) * whole;
  if (/^-?[\d.]+(?:e-?\d+)?(?:px)?$/u.test(value)) return number * zoom;
  return undefined;
}

/**
 * The part of a box `rect` a computed `clip-path` of an `inset()`, at CSS `zoom`, leaves,
 * its rounded corners left out; `undefined` for any other value, or an inset it cannot
 * measure.
 */
function insetOf(clipPath: string, rect: Box, zoom: number): Box | undefined {
  const inset = /^(?:[a-z-]+\s+)?inset\((.*)\)(?:\s+[a-z-]+)?$/u.exec(clipPath)?.[1];
  // Each side a length, a percentage, or a `calc()` of the two.
  const text = inset?.split(/\s+round\s+/u)[0]!.trim();
  const side = /calc\([^()]*\)|[^\s()]+/gu;
  if (!text || text.replace(side, "").trim() !== "") return undefined;
  const sides = text.match(side);
  if (!sides || sides.length < 1 || sides.length > 4) return undefined;
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  const [top, right = top, bottom = top, left = right] = sides as [string, ...string[]];
  const t = lengthOf(top, height, zoom);
  const r = lengthOf(right!, width, zoom);
  const b = lengthOf(bottom!, height, zoom);
  const l = lengthOf(left!, width, zoom);
  if (t === undefined || r === undefined || b === undefined || l === undefined) return undefined;
  return { left: rect.left + l, top: rect.top + t, right: rect.right - r, bottom: rect.bottom - b };
}

/**
 * Whether an element of computed `style` clips what it draws, if at all, only to a box
 * {@link clipOf} measures: no `clip-path`, one of a reference box alone (as
 * `border-box`), or an `inset()` (Chromium computes `rect()` and `xywh()` to one). A
 * polygon, a circle, an ellipse, a path or an SVG clip path can leave any part of the
 * element unseen, which the clip's bounding box does not show.
 */
function boxClip(style: CSSStyleDeclaration): boolean {
  const { clipPath } = style;
  return (
    clipPath === "" ||
    clipPath === "none" ||
    /^[a-z-]+$/u.test(clipPath) ||
    insetOf(clipPath, { left: 0, top: 0, right: 0, bottom: 0 }, 1) !== undefined
  );
}

/**
 * The box a computed `clip-path` or (on an absolutely placed or fixed element) `clip`
 * leaves of an element of box `rect` and CSS `zoom`: an `inset()` or `rect()` it can
 * measure cuts it to the part it leaves; any other cuts it to `rect`. `undefined` when it
 * has neither.
 */
function clipOf(style: CSSStyleDeclaration, of: Box, zoom: number): Box | undefined {
  // A `DOMRect`'s edges are getters, which spreading it leaves out.
  const rect: Box = { left: of.left, top: of.top, right: of.right, bottom: of.bottom };
  const { clipPath, clip, position } = style;
  const clips = position === "absolute" || position === "fixed";
  let box: Box | undefined;
  if (clipPath !== "" && clipPath !== "none") box = insetOf(clipPath, rect, zoom) ?? { ...rect };
  if (clips && clip !== "" && clip !== "auto") {
    const edges = /^rect\(([^)]*)\)$/u.exec(clip)?.[1]?.split(/\s*,\s*|\s+/u);
    let cut: Box = { ...rect };
    if (edges?.length === 4) {
      const [top, right, bottom, left] = edges.map((edge) =>
        edge === "auto" ? undefined : lengthOf(edge, 0, zoom),
      );
      cut = {
        left: rect.left + (left ?? 0),
        top: rect.top + (top ?? 0),
        right: right === undefined ? rect.right : rect.left + right,
        bottom: bottom === undefined ? rect.bottom : rect.top + bottom,
      };
    }
    box = box ? intersect(box, cut) : cut;
  }
  return box;
}

/** The part two boxes share; empty boxes keep their edges crossed. */
function intersect(a: Box, b: Box): Box {
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

/**
 * The part of `element`'s box that the clips of the elements it is drawn through
 * ({@link drawnThrough}) leave visible. Its own `clip-path` or `clip`, and each such
 * ancestor's, cuts it ({@link clipOf}). An ancestor's `overflow` other than `visible` cuts
 * it only when that ancestor is in the element's chain of containing blocks, as an
 * overflow clip leaves out a fixed element and an absolutely placed one whose containing
 * block lies beyond it. The root element's `overflow`, or `<body>`'s while the root
 * element's is `visible` and neither applies containment, is the viewport's, which cuts it
 * along the viewport's box. With `scrollable`, an ancestor the person can scroll along an
 * axis (`overflow` `auto` or `scroll`) does not cut it along that axis, as scrolling it
 * brings the element into view. The walk ends at an element in the top layer, whose
 * containing block is the viewport.
 */
function clippedBox(element: Element, scrollable: boolean): Box {
  const rect = element.getBoundingClientRect();
  let box: Box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  const view = element.ownerDocument.defaultView;
  if (!view) return box;
  const { documentElement: root, body } = element.ownerDocument;
  const rootStyle = view.getComputedStyle(root);
  const bodyGivesViewport =
    body !== null &&
    rootStyle.overflowX === "visible" &&
    rootStyle.overflowY === "visible" &&
    !contained(rootStyle) &&
    !contained(view.getComputedStyle(body));
  // How the element whose containing block comes next is placed.
  let position = "";
  for (const { at, style } of drawnThrough(element, view)) {
    const own = at === element;
    const contains = !own && holds(position, style, at === root);
    if (own || contains) position = style.position;
    const cut = clipOf(style, own ? box : at.getBoundingClientRect(), zoomOf(at));
    if (cut) box = intersect(box, cut);
    if (own) continue;
    let { overflowX, overflowY } = style;
    if (at === body && bodyGivesViewport) overflowX = overflowY = "visible";
    else if (at === root && bodyGivesViewport) {
      const viewport = view.getComputedStyle(body!);
      ({ overflowX, overflowY } = viewport);
    }
    if (!contains || (overflowX === "visible" && overflowY === "visible")) continue;
    // The root element's overflow is the viewport's, which cuts along the viewport.
    const around =
      at === root
        ? { left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight }
        : at.getBoundingClientRect();
    if (!scrollable || !scrolls.has(overflowX)) {
      box.left = Math.max(box.left, around.left);
      box.right = Math.min(box.right, around.right);
    }
    if (!scrollable || !scrolls.has(overflowY)) {
      box.top = Math.max(box.top, around.top);
      box.bottom = Math.min(box.bottom, around.bottom);
    }
  }
  return box;
}

/**
 * The box `element` shows in wherever it lies against the viewport: connected, rendered,
 * not `inert`, drawn at an opacity of at least {@link MIN_CARD_INPUT_OPACITY} together
 * with every element it is drawn through (`opacity` and `opacity()` filters multiplied;
 * none through an SVG filter or a mask), its text not fully transparent, and at least
 * {@link MIN_CARD_INPUT_PX} each way once the elements around it clip it (`scrollable`:
 * as {@link clippedBox} reads it). Content that `content-visibility: auto` skips counts as
 * hidden only when it is read in view (without `scrollable`), as scrolling it into view
 * renders it. Why it does not ({@link CardControlHidden}) when it does not.
 */
function renderedBox(element: Element, scrollable: boolean): Box | CardControlHidden {
  const view = element.ownerDocument.defaultView;
  if (!view || !element.isConnected) return "not-rendered";
  // `inert` makes the elements of the flat tree below it inert, a slotted one too.
  for (let at: Element | null = element; at; at = flatParent(at))
    if (Element.prototype.hasAttribute.call(at, "inert")) return "inert";
  // Opacity is read by `drawnOpacity`, which stops at the top layer as drawing does.
  if (
    !Element.prototype.checkVisibility.call(element, {
      visibilityProperty: true,
      contentVisibilityAuto: !scrollable,
    })
  )
    return "not-rendered";
  const faint = faintBy(element, view);
  if (faint) return faint;
  const box = clippedBox(element, scrollable);
  if (box.right - box.left < MIN_CARD_INPUT_PX || box.bottom - box.top < MIN_CARD_INPUT_PX) {
    const own = element.getBoundingClientRect();
    return own.width < MIN_CARD_INPUT_PX || own.height < MIN_CARD_INPUT_PX ? "tiny" : "clipped";
  }
  return box;
}

/**
 * Whether `element` is rendered to show once scrolled into view, wherever it lies against
 * the viewport and the boxes around it the person can scroll ({@link renderedBox}): read
 * before it is scrolled to, and again for an input already seen in view while another one
 * is filled.
 */
export function cardControlRendered(element: Element): boolean {
  return typeof renderedBox(element, true) !== "string";
}

/**
 * Whether a frame element shows the frame it holds, wherever it lies against the viewport,
 * as a page around a frame reads it for the card fill: rendered as {@link
 * cardControlRendered} reads an input (not `inert`, drawn at an opacity of at least
 * {@link MIN_CARD_INPUT_OPACITY} with every element it is drawn through and through no SVG
 * filter or mask, and at least {@link MIN_CARD_INPUT_PX} each way once they clip it), and
 * clipped by neither its own `clip-path` nor that of any element it is drawn through up to
 * the top layer other than along a box ({@link boxClip}). An observer inside the frame
 * reads neither a mask nor such a clip of a page around it: it reads the frame's content
 * as visible, and its area in view as the clip's bounding box.
 */
export function frameElementShown(element: Element): boolean {
  const view = element.ownerDocument.defaultView;
  if (!view) return false;
  for (const { style } of drawnThrough(element, view)) if (!boxClip(style)) return false;
  return typeof renderedBox(element, true) !== "string";
}

/**
 * The points a cover check reads in `box` (in `view`'s viewport): its centre, and the
 * corners of a square of {@link MIN_CARD_INPUT_PX} around it kept inside the box's part in
 * the viewport, of `size` when given (as less its scroll bars), else of its inner size.
 */
export function probePoints(
  box: Box,
  view: Window,
  size: { width: number; height: number } = { width: view.innerWidth, height: view.innerHeight },
): Point[] {
  const half = (MIN_CARD_INPUT_PX - 1) / 2;
  const left = Math.max(box.left, 0);
  const right = Math.min(box.right, size.width);
  const top = Math.max(box.top, 0);
  const bottom = Math.min(box.bottom, size.height);
  const x = (box.left + box.right) / 2;
  const y = (box.top + box.bottom) / 2;
  const cx = Math.min(Math.max(x, left + half + 0.5), right - half - 0.5);
  const cy = Math.min(Math.max(y, top + half + 0.5), bottom - half - 0.5);
  return [
    [x, y],
    [cx - half, cy - half],
    [cx + half, cy - half],
    [cx - half, cy + half],
    [cx + half, cy + half],
  ];
}

/**
 * Whether a box `rect` lies whole inside `view`'s viewport, within {@link AREA_ROUNDING_PX}
 * of each edge, as the viewport's size is read in whole pixels.
 */
function insideViewport(rect: Box, view: Window): boolean {
  return (
    rect.left >= -AREA_ROUNDING_PX &&
    rect.top >= -AREA_ROUNDING_PX &&
    rect.right <= view.innerWidth + AREA_ROUNDING_PX &&
    rect.bottom <= view.innerHeight + AREA_ROUNDING_PX
  );
}

/**
 * Whether `element` shows to the person now: rendered ({@link renderedBox}), the centre
 * of its clipped box inside its document's viewport, at least {@link MIN_CARD_INPUT_PX}
 * of that box each way inside the viewport, and neither covered by another element nor
 * clipped away at that centre or around it ({@link uncovered}, at {@link probePoints}).
 * With `whole`, as for an input of a frame, its whole box also lies inside the viewport
 * ({@link insideViewport}).
 * Without `unseen`, as while a value is typed, the cover check reads only what clicks at
 * those points find, and leaves out its walk of the whole page for what they cannot.
 */
export function cardControlShown(element: Element, options: ShownOptions = {}): boolean {
  return cardControlHidden(element, options) === undefined;
}

type ShownOptions = { whole?: boolean; unseen?: boolean };

/**
 * Why `element` does not show to the person now, as {@link cardControlShown} reads it;
 * `undefined` when it shows.
 */
export function cardControlHidden(
  element: Element,
  { whole = false, unseen = true }: ShownOptions = {},
): CardControlHidden | undefined {
  // One reading of the page: each closed root is asked for once.
  return readingPage(() => hiddenNow(element, whole, unseen));
}

function hiddenNow(
  element: Element,
  whole: boolean,
  unseen: boolean,
): CardControlHidden | undefined {
  const view = element.ownerDocument.defaultView;
  if (!view) return "not-rendered";
  const box = renderedBox(element, false);
  if (typeof box === "string") return box;
  const width = view.innerWidth;
  const height = view.innerHeight;
  const x = (box.left + box.right) / 2;
  const y = (box.top + box.bottom) / 2;
  if (x < 0 || y < 0 || x >= width || y >= height) return "out-of-view";
  if (
    Math.min(box.right, width) - Math.max(box.left, 0) < MIN_CARD_INPUT_PX ||
    Math.min(box.bottom, height) - Math.max(box.top, 0) < MIN_CARD_INPUT_PX
  )
    return "out-of-view";
  if (whole && !insideViewport(element.getBoundingClientRect(), view)) return "not-whole";
  return uncovered(element, probePoints(box, view), view, { unseen }) ? undefined : "covered";
}

/**
 * Whether a frame's element of box `rect` shows whole in the tab's view, as the frame's
 * observer last read it (`FrameShown.reading`, all in the frame viewport's coordinates):
 * the part of it in view (`own`) is its whole box, within {@link AREA_ROUNDING_PX}, and at
 * least {@link MIN_CARD_INPUT_PX} each way, so nothing in or around the frame clips it;
 * and nothing of the page around the frame covers it, as its own reading is visible, or
 * it lies inside the part of the frame's root element in view read as visible (`frame`).
 * With `area`, as once the browser could not confirm that the frame is visible (ADR 0035
 * amendment of 2026-12-19), only the part in view is read, and the documents around the
 * frame read what covers it (`frameAreaShown`).
 * The root element's reading leaves out what the frame itself draws over the element,
 * as an icon or a label drawn over an input; the element's own reading counts those as
 * covering it. So the root element's reading may stand in for the element's own only
 * for an element `cardControlShown` read first, which finds what the frame draws over it
 * at its centre, of `pointer-events: none` too: callers read it before this.
 */
export function insideFrameArea(
  rect: Box,
  own: FrameReading | undefined,
  frame: FrameReading | undefined,
  { area: byArea = false }: { area?: boolean } = {},
): boolean {
  if (!own) return false;
  const area = own.area;
  const near = (a: number, b: number) => Math.abs(a - b) <= AREA_ROUNDING_PX;
  if (
    area.right - area.left < MIN_CARD_INPUT_PX ||
    area.bottom - area.top < MIN_CARD_INPUT_PX ||
    !near(rect.left, area.left) ||
    !near(rect.top, area.top) ||
    !near(rect.right, area.right) ||
    !near(rect.bottom, area.bottom)
  )
    return false;
  if (byArea || own.visible) return true;
  return (
    frame !== undefined &&
    frame.visible &&
    area.left >= frame.area.left - AREA_ROUNDING_PX &&
    area.top >= frame.area.top - AREA_ROUNDING_PX &&
    area.right <= frame.area.right + AREA_ROUNDING_PX &&
    area.bottom <= frame.area.bottom + AREA_ROUNDING_PX
  );
}

/**
 * Whether a radio button of a card brand's group is rendered: itself, or, as a styled
 * group hides its native buttons, one of its labels ({@link cardControlRendered}).
 */
export function cardChoiceRendered(radio: HTMLInputElement): boolean {
  return cardControlRendered(radio) || [...(radio.labels ?? [])].some(cardControlRendered);
}

/**
 * Brings `element` into its document's view when part of its box is outside it ({@link
 * insideViewport}), at once and not smoothly, so the person sees the input filled and the
 * cover check can read it.
 */
function scrollIntoViewIfOut(element: Element): void {
  const view = element.ownerDocument.defaultView;
  if (!view) return;
  if (insideViewport(element.getBoundingClientRect(), view)) return;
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
