import type { FrameReading } from "./frame-shown";
import { closestAcross, composedParent, hostsShadowTree, shadowRoots } from "./shadow";

// Whether a payment form's input shows to the person, as the popup's card fill reads it
// before it puts a card's detail in (ADR 0035 amendment of 2026-12-11): stricter than the
// executor's own checks, since a card number must never go into an input the person
// cannot see. A frame's own showing in the tab's page is read apart (`frame-shown.ts`).

/** The fewest CSS pixels each way a card input's visible box has. */
export const MIN_CARD_INPUT_PX = 8;

type Box = { left: number; top: number; right: number; bottom: number };

/**
 * The least opacity a card input is drawn at, together with every element around it: a
 * nearly transparent input is one the person cannot read.
 */
export const MIN_CARD_INPUT_OPACITY = 0.5;

/** The product of the `opacity()` functions of a computed `filter`. */
function filterOpacity(filter: string): number {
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
function unreadableEffect(style: CSSStyleDeclaration): boolean {
  return (
    style.filter.includes("url(") ||
    maskImages.some((property) => {
      const value = style.getPropertyValue(property);
      return value !== "" && value !== "none";
    })
  );
}

/**
 * Whether `element` is in the top layer, as an open modal dialog, popover or fullscreen
 * element: its containing block is the viewport, and the elements around it neither clip
 * it nor draw it at their opacity. A selector the browser does not know matches nothing.
 */
function inTopLayer(element: Element): boolean {
  return [":modal", ":popover-open", ":fullscreen"].some((selector) => {
    try {
      return Element.prototype.matches.call(element, selector);
    } catch {
      return false;
    }
  });
}

/**
 * The elements `element` is drawn through, itself first, across shadow trees: each
 * element around it up to the first in the top layer ({@link inTopLayer}), leaving out
 * those of `display: contents`, which have no box to clip, place or draw it with.
 */
function* drawnThrough(element: Element, view: Window) {
  for (let at: Element | null = element; at; at = composedParent(at)) {
    const style = view.getComputedStyle(at);
    if (at === element || style.display !== "contents") yield { at, style };
    if (inTopLayer(at)) return;
  }
}

/**
 * The opacity `element` is drawn at: its own `opacity` and `filter` `opacity()` values
 * multiplied by those of every element it is drawn through ({@link drawnThrough}); 0 when
 * one of them has an SVG filter or a mask ({@link unreadableEffect}).
 */
function drawnOpacity(element: Element, view: Window): number {
  let amount = 1;
  for (const { style } of drawnThrough(element, view)) {
    if (unreadableEffect(style)) return 0;
    const own = Number.parseFloat(style.opacity);
    amount *= (Number.isFinite(own) ? own : 1) * filterOpacity(style.filter);
  }
  return amount;
}

/** Whether a computed colour is fully transparent. */
function transparent(color: string): boolean {
  const value = color.trim();
  if (value === "transparent") return true;
  // `rgba(0, 0, 0, 0)`, or the alpha after a slash in the other colour functions.
  const alpha =
    /^rgba\([^)]*,\s*([^,)]+)\)$/u.exec(value)?.[1] ?? /\/\s*([^)]+)\)$/u.exec(value)?.[1];
  return alpha !== undefined && Number.parseFloat(alpha) === 0;
}

/**
 * Whether the text `element` shows is drawn fully transparent, its `color` or its
 * `-webkit-text-fill-color`: a text input or select whose value the person cannot read.
 */
function transparentText(element: Element, style: CSSStyleDeclaration): boolean {
  const text =
    element instanceof HTMLSelectElement ||
    (element instanceof HTMLInputElement &&
      element.type !== "radio" &&
      element.type !== "checkbox");
  return (
    text &&
    (transparent(style.color) || transparent(style.getPropertyValue("-webkit-text-fill-color")))
  );
}

/** The `overflow` values whose box the person can scroll. */
const scrolls = new Set(["auto", "scroll"]);

/**
 * Whether an element of computed `style` is the containing block of a `position: fixed`
 * descendant (and so of an absolutely placed one too), in place of the viewport.
 */
function holdsFixed(style: CSSStyleDeclaration): boolean {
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
 * as Chromium computes them (`calc(100% - 90px)`, as of a `rect()` clip-path).
 */
function lengthOf(text: string, whole: number): number | undefined {
  const value = text.trim();
  const sum = /^calc\((-?[\d.]+(?:e-?\d+)?)%\s+([+-])\s+([\d.]+(?:e-?\d+)?)px\)$/u.exec(value);
  if (sum) {
    const amount = (Number(sum[1]) / 100) * whole + (sum[2] === "-" ? -1 : 1) * Number(sum[3]);
    return Number.isFinite(amount) ? amount : undefined;
  }
  const number = Number.parseFloat(value);
  if (!Number.isFinite(number)) return undefined;
  if (/^-?[\d.]+(?:e-?\d+)?%$/u.test(value)) return (number / 100) * whole;
  if (/^-?[\d.]+(?:e-?\d+)?(?:px)?$/u.test(value)) return number;
  return undefined;
}

/**
 * The part of a box `rect` a computed `clip-path` of an `inset()` leaves, its rounded
 * corners left out; `undefined` for any other value, or an inset it cannot measure.
 */
function insetOf(clipPath: string, rect: Box): Box | undefined {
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
  const t = lengthOf(top, height);
  const r = lengthOf(right!, width);
  const b = lengthOf(bottom!, height);
  const l = lengthOf(left!, width);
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
    insetOf(clipPath, { left: 0, top: 0, right: 0, bottom: 0 }) !== undefined
  );
}

/**
 * The box a computed `clip-path` or (on an absolutely placed or fixed element) `clip`
 * leaves of an element of box `rect`: an `inset()` or `rect()` it can measure cuts it to
 * the part it leaves; any other cuts it to `rect`. `undefined` when it has neither.
 */
function clipOf(style: CSSStyleDeclaration, of: Box): Box | undefined {
  // A `DOMRect`'s edges are getters, which spreading it leaves out.
  const rect: Box = { left: of.left, top: of.top, right: of.right, bottom: of.bottom };
  const { clipPath, clip, position } = style;
  const clips = position === "absolute" || position === "fixed";
  let box: Box | undefined;
  if (clipPath !== "" && clipPath !== "none") box = insetOf(clipPath, rect) ?? { ...rect };
  if (clips && clip !== "" && clip !== "auto") {
    const edges = /^rect\(([^)]*)\)$/u.exec(clip)?.[1]?.split(/\s*,\s*|\s+/u);
    let cut: Box = { ...rect };
    if (edges?.length === 4) {
      const [top, right, bottom, left] = edges.map((edge) =>
        edge === "auto" ? undefined : lengthOf(edge, 0),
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
    const cut = clipOf(style, own ? box : at.getBoundingClientRect());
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

/** The style that makes every element and pseudo-element hit-testable while it applies. */
const HIT_EVERY_ELEMENT = "*, ::before, ::after { pointer-events: auto !important; }";
/** Each document's sheet of {@link HIT_EVERY_ELEMENT}, made with its own constructor. */
const hitSheets = new WeakMap<Document, CSSStyleSheet>();

/**
 * Runs `read` while every element of `document`, in its own tree and in each shadow root,
 * open or closed, is hit-testable ({@link HIT_EVERY_ELEMENT}, adopted by the document and
 * each shadow root, whose own styles a document's sheet does not reach): an element of
 * `pointer-events: none` drawn over an input is found then. The sheet is adopted and
 * removed in the same task, before any of the page's scripts can run, and changes no
 * node, so no observer of the page hears it. An element's own `style` attribute
 * (`pointer-events: none !important`) and `inert` still keep it out of the reading.
 */
function everyElementHit<T>(document: Document, read: () => T): T {
  const view = document.defaultView as (Window & typeof globalThis) | null;
  let sheet = hitSheets.get(document);
  if (!sheet && view) {
    sheet = new view.CSSStyleSheet();
    sheet.replaceSync(HIT_EVERY_ELEMENT);
    hitSheets.set(document, sheet);
  }
  if (!sheet) return read();
  const trees: (Document | ShadowRoot)[] = [];
  try {
    for (const tree of [document, ...shadowRoots(document)]) {
      tree.adoptedStyleSheets.push(sheet);
      trees.push(tree);
    }
    return read();
  } finally {
    for (const tree of trees) {
      const sheets = tree.adoptedStyleSheets;
      const at = sheets.lastIndexOf(sheet);
      if (at !== -1) sheets.splice(at, 1);
    }
  }
}

/** The elements a box drawn over an input shows itself by, whatever its own style. */
const drawsItself = new Set([
  "audio",
  "button",
  "canvas",
  "embed",
  "iframe",
  "img",
  "input",
  "meter",
  "object",
  "progress",
  "select",
  "textarea",
  "video",
]);

/**
 * Whether an element of computed `style` has no background of its own: a fully
 * transparent background colour and no background image.
 */
function noBackground(style: CSSStyleDeclaration): boolean {
  return transparent(style.backgroundColor) && style.backgroundImage === "none";
}

/**
 * Whether `element`, found over an input, draws nothing there: an HTML element that
 * draws no content of its own ({@link drawsItself}; an SVG or MathML element always
 * draws), holds no text of its own, has no shadow tree (whose elements the reading names
 * only by their host), no background ({@link noBackground}), no visible border, border
 * image, box shadow, filter or backdrop filter, and no `::before` or `::after` content.
 * As a full-page container of notices that lets clicks through, it leaves the input as
 * it is.
 */
function drawsNothing(element: Element, view: Window): boolean {
  if (element.namespaceURI !== "http://www.w3.org/1999/xhtml" || drawsItself.has(element.localName))
    return false;
  if (hostsShadowTree(element)) return false;
  for (const node of element.childNodes)
    if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) return false;
  const style = view.getComputedStyle(element);
  if (!noBackground(style) || style.borderImageSource !== "none" || style.boxShadow !== "none")
    return false;
  if (style.filter !== "none" || (style.backdropFilter !== "" && style.backdropFilter !== "none"))
    return false;
  for (const side of ["Top", "Right", "Bottom", "Left"] as const)
    if (
      Number.parseFloat(style[`border${side}Width`]) > 0 &&
      style[`border${side}Style`] !== "none" &&
      style[`border${side}Style`] !== "hidden" &&
      !transparent(style[`border${side}Color`])
    )
      return false;
  return ["::before", "::after"].every((pseudo) => {
    const { content } = view.getComputedStyle(element, pseudo);
    return content === "none" || content === "normal";
  });
}

/**
 * Whether clicks in `box` around its centre (`x`, `y`, in `element`'s document's
 * viewport), at that centre and at the corners of a square of {@link MIN_CARD_INPUT_PX}
 * kept inside the box's part in the viewport, each reach `element` in the tree that
 * holds it, every element and pseudo-element made hit-testable ({@link everyElementHit}),
 * so an element of `pointer-events: none` drawn over it counts too. Each element found
 * over it there must draw nothing ({@link drawsNothing}), or be one of its labels (or
 * inside one) with no background of its own ({@link noBackground}), as a floating label
 * drawn over an input's edge. Nothing covers it there, and no clip it is drawn through,
 * of any shape, leaves less of it.
 */
function uncovered(element: Element, box: Box, view: Window): boolean {
  const root = element.getRootNode() as Document | ShadowRoot;
  const labels = "labels" in element ? [...((element as HTMLInputElement).labels ?? [])] : [];
  const reaches = (x: number, y: number) => {
    for (const hit of root.elementsFromPoint(x, y)) {
      if (hit === element || element.contains(hit)) return true;
      const label = labels.find((entry) => entry === hit || entry.contains(hit));
      if (label) {
        // The label and each element of it from the one found up to it.
        for (let at: Element | null = hit; at; at = at === label ? null : at.parentElement)
          if (!noBackground(view.getComputedStyle(at))) return false;
      } else if (!drawsNothing(hit, view)) return false;
    }
    return false;
  };
  const half = (MIN_CARD_INPUT_PX - 1) / 2;
  const left = Math.max(box.left, 0);
  const right = Math.min(box.right, view.innerWidth);
  const top = Math.max(box.top, 0);
  const bottom = Math.min(box.bottom, view.innerHeight);
  const x = (box.left + box.right) / 2;
  const y = (box.top + box.bottom) / 2;
  const cx = Math.min(Math.max(x, left + half + 0.5), right - half - 0.5);
  const cy = Math.min(Math.max(y, top + half + 0.5), bottom - half - 0.5);
  return everyElementHit(element.ownerDocument, () =>
    [
      [x, y],
      [cx - half, cy - half],
      [cx + half, cy - half],
      [cx - half, cy + half],
      [cx + half, cy + half],
    ].every(([px, py]) => reaches(px!, py!)),
  );
}

/**
 * The box `element` shows in wherever it lies against the viewport: connected, rendered,
 * not `inert`, drawn at an opacity of at least {@link MIN_CARD_INPUT_OPACITY} together
 * with every element it is drawn through (`opacity` and `opacity()` filters multiplied;
 * none through an SVG filter or a mask), its text not fully transparent, and at least
 * {@link MIN_CARD_INPUT_PX} each way once the elements around it clip it (`scrollable`:
 * as {@link clippedBox} reads it). Content that `content-visibility: auto` skips counts as
 * hidden only when it is read in view (without `scrollable`), as scrolling it into view
 * renders it. `undefined` when it does not.
 */
function renderedBox(element: Element, scrollable: boolean): Box | undefined {
  const view = element.ownerDocument.defaultView;
  if (!view || !element.isConnected || closestAcross(element, "[inert]")) return undefined;
  // Opacity is read by `drawnOpacity`, which stops at the top layer as drawing does.
  if (
    !Element.prototype.checkVisibility.call(element, {
      visibilityProperty: true,
      contentVisibilityAuto: !scrollable,
    })
  )
    return undefined;
  if (drawnOpacity(element, view) < MIN_CARD_INPUT_OPACITY) return undefined;
  if (transparentText(element, view.getComputedStyle(element))) return undefined;
  const box = clippedBox(element, scrollable);
  if (box.right - box.left < MIN_CARD_INPUT_PX || box.bottom - box.top < MIN_CARD_INPUT_PX)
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
  return renderedBox(element, true) !== undefined;
}

/**
 * Whether `element` shows to the person now: rendered ({@link renderedBox}), the centre
 * of its clipped box inside its document's viewport, at least {@link MIN_CARD_INPUT_PX}
 * of that box each way inside the viewport, and neither covered by another element nor
 * clipped away around that centre ({@link uncovered}). With `whole`, as for an input of a frame, its whole box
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
  return uncovered(element, box, view);
}

/**
 * How far, in CSS pixels, an input's box may differ from its part a frame's observer read
 * in view: the browser rounds the area it reads from the page around a frame of another
 * origin.
 */
const AREA_ROUNDING_PX = 1;

/**
 * Whether a frame's element of box `rect` shows whole in the tab's view, as the frame's
 * observer last read it (`FrameShown.reading`, all in the frame viewport's coordinates):
 * the part of it in view (`own`) is its whole box, within {@link AREA_ROUNDING_PX}, and at
 * least {@link MIN_CARD_INPUT_PX} each way, so nothing in or around the frame clips it;
 * and nothing of the page around the frame covers it, as its own reading is visible, or
 * it lies inside the part of the frame's root element in view read as visible (`frame`).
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
  if (own.visible) return true;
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
