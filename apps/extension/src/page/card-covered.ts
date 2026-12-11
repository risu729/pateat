import {
  alphaOf,
  type Box,
  drawnOpacity,
  holdsFixed,
  inTopLayer,
  MIN_CARD_INPUT_OPACITY,
  transparent,
} from "./card-style";
import { isShadowRoot } from "./node-kind";
import {
  closestAcross,
  composedOrder,
  composedParent,
  containsAcross,
  selectAll,
  shadowRootOf,
  shadowRoots,
} from "./shadow";

// Whether anything is drawn over a card input, as the popup's card fill reads it before it
// puts a card's detail in (ADR 0035 amendment of 2026-12-11). The check is defence in
// depth: a page's own scripts can read what is filled anyway, so it catches the common and
// cheap ways of hiding an input, fails closed where that is cheap, and leaves out what it
// cannot read, as the ADR lists. `card-shown.ts` reads how the input itself is rendered.

/** A point in a document's viewport, in CSS pixels. */
export type Point = readonly [x: number, y: number];

/** The style that makes every element and pseudo-element hit-testable while it applies. */
const HIT_EVERY_ELEMENT = "*, ::before, ::after { pointer-events: auto !important; }";
/** Each document's sheet of {@link HIT_EVERY_ELEMENT}, made with its own constructor. */
const hitSheets = new WeakMap<Document, CSSStyleSheet>();

/**
 * Runs `read` while every element of `document`, in its own tree and in each shadow root,
 * open or closed, but another extension's overlay (`shadow.ts`), is hit-testable ({@link
 * HIT_EVERY_ELEMENT}, adopted by the document and each shadow root, whose own styles a
 * document's sheet does not reach): an element of
 * `pointer-events: none` drawn over an input is found then. The sheet is adopted and
 * removed in the same task, before any of the page's scripts can run, and changes no
 * node, so no observer of the page hears it and nothing the page does changes the
 * reading. The page can still learn that the check ran: an element whose
 * `pointer-events` transitions with `allow-discrete` starts a transition when the sheet
 * applies and cancels it when it goes, and the page hears both as transition events after
 * the task. Such an element keeps `pointer-events: none` meanwhile, as does one whose
 * `none` wins over the sheet (its own `style` attribute's `!important`, or an `!important`
 * of an `@layer`), and an `inert` element is never hit: {@link unseenCover} reads those.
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
 * The least opacity at which what is drawn over an input counts as covering it: under it,
 * the input still reads through at least {@link MIN_CARD_INPUT_OPACITY}, as a focus overlay
 * at an opacity of 0.12 or a shadow of an alpha of 0.2 leave it.
 */
const COVERING = 1 - MIN_CARD_INPUT_OPACITY;

/** Whether a computed colour drawn at `opacity` covers ({@link COVERING}). */
const covering = (color: string, opacity: number) => alphaOf(color) * opacity >= COVERING;

/** A computed `opacity`, 1 for one it cannot read. */
const opacityOf = (style: CSSStyleDeclaration) => {
  const own = Number.parseFloat(style.opacity);
  return Number.isFinite(own) ? own : 1;
};

/**
 * Whether an element of computed `style` has no background of its own: a fully
 * transparent background colour and no background image.
 */
function noBackground(style: CSSStyleDeclaration): boolean {
  return transparent(style.backgroundColor) && style.backgroundImage === "none";
}

/** Whether a line of computed `width`, `style` and `color`, drawn at `opacity`, covers. */
function lineDrawn(width: string, style: string, color: string, opacity: number): boolean {
  return (
    Number.parseFloat(width) > 0 &&
    style !== "none" &&
    style !== "hidden" &&
    covering(color, opacity)
  );
}

/** Whether an element of computed `style`, drawn at `opacity`, draws an outline that covers. */
const outlined = (style: CSSStyleDeclaration, opacity = 1) =>
  style.outlineStyle !== "none" &&
  lineDrawn(style.outlineWidth, style.outlineStyle, style.outlineColor, opacity);

const SIDES = ["Top", "Right", "Bottom", "Left"] as const;

/** Whether an element of computed `style`, drawn at `opacity`, draws its border's `side`. */
const borderDrawn = (style: CSSStyleDeclaration, side: (typeof SIDES)[number], opacity: number) =>
  lineDrawn(
    style[`border${side}Width`],
    style[`border${side}Style`],
    style[`border${side}Color`],
    opacity,
  );

/** One shadow of a computed `box-shadow`, its lengths in CSS pixels. */
type Shadow = {
  inset: boolean;
  alpha: number;
  x: number;
  y: number;
  blur: number;
  spread: number;
};

/**
 * The shadows of a computed `box-shadow`, as Chromium computes each: its colour, its
 * lengths, then `inset`. `undefined` when one cannot be read.
 */
function shadowsOf(boxShadow: string): Shadow[] | undefined {
  if (boxShadow === "none" || boxShadow === "") return [];
  const shadows: Shadow[] = [];
  // Commas between shadows, not those inside a colour function.
  for (const shadow of boxShadow.split(/,(?![^()]*\))/u)) {
    const inset = /\binset\b/u.test(shadow);
    const text = shadow.replace(/\binset\b/u, "").trim();
    const color = /^(?:[a-z-]+\([^)]*\)|[a-z]+)/iu.exec(text)?.[0] ?? "";
    const lengths = text
      .slice(color.length)
      .trim()
      .split(/\s+/u)
      .map((length) => (/^-?[\d.]+(?:e-?\d+)?px$/u.test(length) ? Number.parseFloat(length) : NaN));
    if (
      lengths.length < 2 ||
      lengths.length > 4 ||
      lengths.some((length) => !Number.isFinite(length))
    )
      return undefined;
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
    shadows.push({ inset, alpha: color ? alphaOf(color) : 1, x, y, blur, spread });
  }
  return shadows;
}

/**
 * Whether a computed `box-shadow`, drawn at `opacity`, has an inset shadow that covers
 * ({@link COVERING}), read as drawn over its whole box; one it cannot read has.
 */
function insetShadow(boxShadow: string, opacity: number): boolean {
  const shadows = shadowsOf(boxShadow);
  return !shadows || shadows.some((shadow) => shadow.inset && shadow.alpha * opacity >= COVERING);
}

/**
 * How far past each side of its border box the outer shadows of a computed `box-shadow`,
 * drawn at `opacity`, may draw: of each shadow that is not `inset` and whose colour
 * covers ({@link COVERING}), its spread and blur, less its offset towards the other side
 * (the top `spread + blur - y`, the bottom `spread + blur + y`), at least 0. One it cannot
 * read reaches everywhere. `undefined` when none reaches past the box.
 */
function shadowReach(boxShadow: string, opacity: number): Box | undefined {
  const shadows = shadowsOf(boxShadow);
  if (!shadows) {
    const all = Number.POSITIVE_INFINITY;
    return { left: all, top: all, right: all, bottom: all };
  }
  let reach: Box | undefined;
  for (const { inset, alpha, x, y, blur, spread } of shadows) {
    if (inset || alpha * opacity < COVERING) continue;
    const grow = spread + blur;
    const own = {
      left: Math.max(0, grow - x),
      top: Math.max(0, grow - y),
      right: Math.max(0, grow + x),
      bottom: Math.max(0, grow + y),
    };
    reach = reach
      ? {
          left: Math.max(reach.left, own.left),
          top: Math.max(reach.top, own.top),
          right: Math.max(reach.right, own.right),
          bottom: Math.max(reach.bottom, own.bottom),
        }
      : own;
  }
  if (!reach || (!reach.left && !reach.top && !reach.right && !reach.bottom)) return undefined;
  return reach;
}

/**
 * Whether an element (or pseudo-element) of computed `style`, drawn at `opacity`, paints
 * over the whole of its border box: a background colour that covers ({@link covering}) or
 * a background image, a border image, an inset box shadow that covers, a filter or
 * backdrop filter, or a multi-column container's rule between columns.
 */
function paintsBox(style: CSSStyleDeclaration, opacity: number): boolean {
  if (covering(style.backgroundColor, opacity) || style.backgroundImage !== "none") return true;
  if (style.borderImageSource !== "none" || insetShadow(style.boxShadow, opacity)) return true;
  if (style.filter !== "none" || (style.backdropFilter !== "" && style.backdropFilter !== "none"))
    return true;
  const multicol = style.columnCount !== "auto" || style.columnWidth !== "auto";
  return (
    multicol &&
    lineDrawn(style.columnRuleWidth, style.columnRuleStyle, style.columnRuleColor, opacity)
  );
}

/**
 * Whether a box of computed `style`, drawn at `opacity`, draws anything by its style: it
 * paints its box ({@link paintsBox}), or draws a side of its border, an outline or an
 * outer box shadow that covers.
 */
const drawsBox = (style: CSSStyleDeclaration, opacity: number) =>
  paintsBox(style, opacity) ||
  SIDES.some((side) => borderDrawn(style, side, opacity)) ||
  outlined(style, opacity) ||
  shadowReach(style.boxShadow, opacity) !== undefined;

const inside = (box: Box, [x, y]: Point) =>
  x >= box.left && x < box.right && y >= box.top && y < box.bottom;

const grown = (box: Box, by: number): Box => ({
  left: box.left - by,
  top: box.top - by,
  right: box.right + by,
  bottom: box.bottom + by,
});

/**
 * Whether an element of border box `rect` and computed `style`, drawn at `opacity`, draws
 * a side of its border at `point`: one drawn that covers ({@link lineDrawn}), the point
 * within its width of that side's edge. Rounded corners are read as square.
 */
function borderAt(style: CSSStyleDeclaration, rect: Box, [x, y]: Point, opacity: number) {
  const width = (side: (typeof SIDES)[number]) =>
    borderDrawn(style, side, opacity) ? Number.parseFloat(style[`border${side}Width`]) : 0;
  return (
    y < rect.top + width("Top") ||
    y >= rect.bottom - width("Bottom") ||
    x < rect.left + width("Left") ||
    x >= rect.right - width("Right")
  );
}

/**
 * Whether an element of border box `rect` and computed `style`, drawn at `opacity`, draws
 * its outline at `point`: one that covers, between its box grown by `outline-offset` and
 * grown by that and `outline-width`, as a negative offset draws it inside the box.
 */
function outlineAt(rect: Box, style: CSSStyleDeclaration, point: Point, opacity = 1): boolean {
  if (!outlined(style, opacity)) return false;
  const offset = Number.parseFloat(style.outlineOffset) || 0;
  const width = Number.parseFloat(style.outlineWidth);
  return inside(grown(rect, offset + width), point) && !inside(grown(rect, offset), point);
}

/** Whether a computed `content` generates anything. */
const generates = (content: string) => content !== "none" && content !== "normal";

/** The computed `content` of an empty string, which draws nothing of its own. */
const EMPTY_CONTENT = '""';

/**
 * Whether a `::before` or `::after` of computed `style`, of an element drawn at
 * `opacity`, draws: it generates a box that is not hidden, drawn at an opacity that
 * covers once its own is multiplied in, and its content is more than an empty string
 * (text, an image, a counter or a quote) or its box draws ({@link drawsBox}), as a
 * clearfix's empty `::after` does not.
 */
function pseudoDraws(style: CSSStyleDeclaration, opacity: number): boolean {
  if (!generates(style.content) || style.display === "none") return false;
  if (style.visibility === "hidden" || style.visibility === "collapse") return false;
  const own = opacity * opacityOf(style);
  if (own < COVERING) return false;
  return style.content !== EMPTY_CONTENT || drawsBox(style, own);
}

/**
 * Whether `element`, of computed `style` and border box `rect`, drawn at `opacity`, draws
 * generated content at `point`: its own `content` other than an empty string, in place of
 * what it holds, over its box; a list item's marker, wherever it lies; or a `::before` or
 * `::after` that draws ({@link pseudoDraws}). A pseudo-element's box is not read: one
 * that draws counts over the whole of the element's box, and, where clicks at the point
 * found the element (`found`), at a point outside its box too, which only such a
 * pseudo-element can hold.
 */
function generatedAt(
  element: Element,
  style: CSSStyleDeclaration,
  rect: Box,
  point: Point,
  view: Window,
  opacity: number,
  found: boolean,
): boolean {
  const within = inside(rect, point);
  if (within && generates(style.content) && style.content !== EMPTY_CONTENT) return true;
  if (style.display.includes("list-item")) {
    const marker = view.getComputedStyle(element, "::marker").content;
    if (
      marker !== "none" &&
      (marker !== "normal" || style.listStyleType !== "none" || style.listStyleImage !== "none")
    )
      return true;
  }
  if (!within && !found) return false;
  return ["::before", "::after"].some((pseudo) =>
    pseudoDraws(view.getComputedStyle(element, pseudo), opacity),
  );
}

/**
 * Whether `element` is in the top layer ({@link inTopLayer}) with a `::backdrop` that
 * draws ({@link drawsBox}, at its own opacity), over the whole viewport below it.
 */
function drawsBackdrop(element: Element, view: Window): boolean {
  if (!inTopLayer(element)) return false;
  const style = view.getComputedStyle(element, "::backdrop");
  const opacity = opacityOf(style);
  return opacity >= COVERING && drawsBox(style, opacity);
}

/**
 * Whether `element`, found at `point` over `input` (by clicks there with `found`; else by
 * its box holding the point), draws there as the check reads it. A top-layer `::backdrop`
 * that draws ({@link drawsBackdrop}) does. Otherwise only an element drawn at an opacity
 * ({@link drawnOpacity}, read down to the element it shares with the input) of at least
 * {@link COVERING} may, and it does when it is an SVG or MathML element, draws content of
 * its own ({@link drawsItself}: an image, a canvas, a video, a frame or a form control),
 * holds text of its own, or draws by its own style there: an outline at the point
 * ({@link outlineAt}); inside its border box, a background, border image, inset box
 * shadow, filter, backdrop filter or column rule ({@link paintsBox}) or a side of its
 * border by which the point lies ({@link borderAt}); or generated content
 * ({@link generatedAt}). An outer box shadow draws only outside the box, as {@link
 * unseenCover} reads it. A shadow host draws only by its own style here: what its tree
 * draws is read apart, as {@link uncovered} reads a readable one.
 */
function drawsAt(
  element: Element,
  point: Point,
  input: Element,
  view: Window,
  found: boolean,
): boolean {
  if (drawsBackdrop(element, view)) return true;
  const opacity = drawnOpacity(element, view, input);
  if (opacity < COVERING) return false;
  if (element.namespaceURI !== "http://www.w3.org/1999/xhtml" || drawsItself.has(element.localName))
    return true;
  for (const node of element.childNodes)
    if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) return true;
  const style = view.getComputedStyle(element);
  const rect = Element.prototype.getBoundingClientRect.call(element);
  if (outlineAt(rect, style, point, opacity)) return true;
  if (inside(rect, point) && (paintsBox(style, opacity) || borderAt(style, rect, point, opacity)))
    return true;
  return generatedAt(element, style, rect, point, view, opacity, found);
}

/**
 * Whether `element`, found at `point` over `input` (one of whose `labels` it may be in;
 * `found` as {@link drawsAt} reads it), may lie there: it draws nothing there ({@link
 * drawsAt}), as a full-page container of notices that lets clicks through, or the notched
 * outline of a text field drawn after its input; or it is one of the input's labels, or
 * inside one, and neither it nor any element from it up to the label has a background
 * ({@link noBackground}), as a floating label drawn over an input's edge.
 */
function mayLieOver(
  element: Element,
  labels: readonly Element[],
  point: Point,
  input: Element,
  view: Window,
  found: boolean,
): boolean {
  const label = labels.find((entry) => entry === element || entry.contains(element));
  if (!label) return !drawsAt(element, point, input, view, found);
  // The label and each element of it from the one found up to it.
  for (let at: Element | null = element; at; at = at === label ? null : at.parentElement)
    if (!noBackground(view.getComputedStyle(at))) return false;
  return true;
}

/**
 * Where an element sits in the order its stacking context paints, read down `chain`, the
 * elements from just below the closest element it shares with another down to itself:
 * the `z-index` of the first that makes a stacking context (positioned, or a flex or grid
 * item, with a `z-index`; fixed or sticky; or of an effect that makes one, as opacity, a
 * transform, a filter, a clip, a mask, a blend or isolation), 0 for one with none; and
 * whether it, or an element above it on the way, is positioned, which paints it above
 * the context's elements in flow at the same level. `around` is the `display` of the
 * element above the chain.
 */
function paintLevel(chain: readonly Element[], around: string, view: Window) {
  let positioned = false;
  let parent = around;
  for (const at of chain) {
    const style = view.getComputedStyle(at);
    const placed = style.position !== "static";
    const z = Number.parseInt(style.zIndex, 10);
    if ((placed || /\b(?:flex|grid)\b/u.test(parent)) && Number.isFinite(z))
      return { z, positioned: true };
    if (
      style.position === "fixed" ||
      style.position === "sticky" ||
      Number.parseFloat(style.opacity) < 1 ||
      holdsFixed(style) ||
      style.isolation === "isolate" ||
      style.mixBlendMode !== "normal" ||
      (style.clipPath !== "" && style.clipPath !== "none") ||
      (style.maskImage !== "" && style.maskImage !== "none")
    )
      return { z: 0, positioned: true };
    if (placed) positioned = true;
    parent = style.display;
  }
  return { z: 0, positioned };
}

/** `element` and the elements around it across shadow trees, itself first. */
function ancestry(element: Element): Element[] {
  const chain: Element[] = [];
  for (let at: Element | null = element; at; at = composedParent(at)) chain.push(at);
  return chain;
}

/** Whether `element` is an open modal dialog. A browser without `:modal` has none. */
function modal(element: Element): boolean {
  try {
    return Element.prototype.matches.call(element, ":modal");
  } catch {
    return false;
  }
}

/**
 * Whether the top-layer element `layer` lies below the one `input` is drawn in (`theirs`,
 * the innermost around it): both are open modal dialogs, and clicks reached the input, so
 * its dialog is the one opened last, which blocks every other, and each other modal
 * dialog lies below it in the top layer, with its `::backdrop`.
 */
const modalBelow = (layer: Element, theirs: Element | undefined) =>
  theirs !== undefined && theirs !== layer && modal(layer) && modal(theirs);

/**
 * Whether `element`, neither `input` nor an element around it, may be drawn over
 * `input`, as the page's order of painting reads roughly, failing towards "over" where
 * that order is unclear, for an input clicks reached: one in the top layer (or inside
 * one) is over an input outside it, and under an input inside one it is not in, but for
 * an earlier modal dialog under the input's ({@link modalBelow}); otherwise the one at the
 * higher paint level ({@link paintLevel}) of the stacking context they share is over, and
 * at the same level the later one in tree order. With `outline`, for `element`'s outline,
 * which is drawn after everything in flow at its level, it is over an input in flow at
 * its level whatever their order.
 */
function drawnAbove(element: Element, input: Element, view: Window, outline = false): boolean {
  const own = ancestry(element);
  const theirs = ancestry(input);
  const shared = new Set(theirs);
  const common = own.findIndex((at) => shared.has(at));
  if (common === -1) return true;
  const ownChain = own.slice(0, common).reverse();
  const theirChain = theirs.slice(0, theirs.indexOf(own[common]!)).reverse();
  const ownLayer = ownChain.findLast(inTopLayer);
  const theirLayer = theirChain.findLast(inTopLayer);
  if (ownLayer || theirLayer) return ownLayer !== undefined && !modalBelow(ownLayer, theirLayer);
  const around = view.getComputedStyle(own[common]!).display;
  const mine = paintLevel(ownChain, around, view);
  const its = paintLevel(theirChain, around, view);
  if (mine.z !== its.z) return mine.z > its.z;
  if (mine.positioned !== its.positioned) return mine.positioned;
  if (outline && !mine.positioned) return true;
  return composedOrder(input, element) < 0;
}

/** The elements of `tree` in the top layer ({@link inTopLayer}). */
function topLayerOf(tree: Document | ShadowRoot): Set<Element> {
  const found = new Set<Element>();
  for (const selector of [":modal", ":popover-open", ":fullscreen"]) {
    try {
      for (const element of selectAll(tree, selector)) found.add(element);
    } catch {
      // A selector the browser does not know matches nothing.
    }
  }
  return found;
}

/**
 * Whether something the reading of `elementsFromPoint` cannot find may be drawn over
 * `input` at one of `points`, read once clicks there reached the input, while every
 * element is made hit-testable ({@link everyElementHit}). It walks the document and each
 * shadow root it reads, with a few queries of each, and reads each element's computed
 * style; only an element that may cover is measured. Each of these refuses the input:
 *
 * - an element still of `pointer-events: none` or `inert`, whose border box holds a point,
 *   that may not lie over the input there ({@link mayLieOver}: it draws there, and is no
 *   label of the input without a background) and may be drawn over it ({@link
 *   drawnAbove});
 * - an outline drawn at a point ({@link outlineAt}): an element's around the input too,
 *   which is drawn over what it holds; or an outer box shadow of an element other than
 *   one around the input reaching a point outside its border box ({@link shadowReach}),
 *   that may be drawn over the input;
 * - a top-layer element whose `::backdrop` draws ({@link drawsBackdrop}), over the whole
 *   viewport, unless the input is inside it or it is an earlier modal dialog than the
 *   input's ({@link modalBelow}).
 *
 * An element of `visibility: hidden`, or drawn at an opacity under {@link COVERING} (read
 * down to the element it shares with the input; {@link drawnOpacity}), or without a box,
 * is left out, but for its backdrop; so is an outline or a shadow whose colour does not
 * cover.
 */
function unseenCover(
  input: Element,
  points: readonly Point[],
  labels: readonly Element[],
  view: Window,
): boolean {
  const document = input.ownerDocument;
  const inputLayer = ancestry(input).find(inTopLayer);
  for (const tree of [document, ...shadowRoots(document)]) {
    const treeInert = isShadowRoot(tree) && closestAcross(tree.host, "[inert]") !== null;
    const inert = new Set(treeInert ? [] : selectAll(tree, "[inert], [inert] *"));
    const topLayer = topLayerOf(tree);
    for (const element of selectAll(tree, "*")) {
      if (element === input) continue;
      const style = view.getComputedStyle(element);
      const resists = style.pointerEvents === "none" || treeInert || inert.has(element);
      const outline = outlined(style);
      const shadow = shadowReach(style.boxShadow, 1) !== undefined;
      const backdrop = topLayer.has(element) && drawsBackdrop(element, view);
      if (!resists && !outline && !shadow && !backdrop) continue;
      const around = containsAcross(element, input);
      if (backdrop && !around && !modalBelow(element, inputLayer)) return true;
      if (
        !Element.prototype.checkVisibility.call(element, {
          visibilityProperty: true,
        })
      )
        continue;
      // An element around the input draws it at its own opacity too.
      const opacity = around ? 1 : drawnOpacity(element, view, input);
      if (opacity < COVERING) continue;
      const rect = Element.prototype.getBoundingClientRect.call(element);
      const reach = shadow ? shadowReach(style.boxShadow, opacity) : undefined;
      const reached: Box | undefined = reach && {
        left: rect.left - reach.left,
        top: rect.top - reach.top,
        right: rect.right + reach.right,
        bottom: rect.bottom + reach.bottom,
      };
      for (const point of points) {
        const within = inside(rect, point);
        if (
          outline &&
          outlineAt(rect, style, point, opacity) &&
          (around || drawnAbove(element, input, view, true))
        )
          return true;
        if (around) continue;
        const covers =
          (resists && within && !mayLieOver(element, labels, point, input, view, false)) ||
          (!within && reached !== undefined && inside(reached, point));
        if (covers && drawnAbove(element, input, view)) return true;
      }
    }
  }
  return false;
}

/**
 * Whether clicks at each of `points` (in `element`'s document's viewport) reach `element`
 * in the tree that holds it, every element and pseudo-element made hit-testable
 * ({@link everyElementHit}), so an element of `pointer-events: none` drawn over it counts
 * too. Each element found over it there must draw nothing at that point, or be one of its
 * labels (or inside one) with no background of its own ({@link mayLieOver}), as a
 * floating label drawn over an input's edge. A shadow host found over it whose tree the
 * check reads (`shadowRootOf`) is read through: each element its tree finds at the point
 * (`elementsFromPoint` of its root), down to the input or the host itself, is judged the
 * same way, a nested host's tree in turn, and then the host by its own style; a host whose
 * tree the check does not read, as another extension's closed overlay, only by its own
 * style. Nothing the reading cannot find may be drawn over it there either ({@link
 * unseenCover}). So nothing the check reads covers it there, and no clip it is drawn
 * through, of any shape, leaves less of it. Without `unseen`, as for a check repeated
 * between the characters typed, clicks are read as the page has them, without the sheet,
 * and the walk is left out: adopting the sheet restyles every element, and taking it away
 * does again, which on a page of many thousand elements costs as much as the walk.
 */
export function uncovered(
  element: Element,
  points: readonly Point[],
  view: Window,
  { unseen = true } = {},
): boolean {
  const root = element.getRootNode() as Document | ShadowRoot;
  const labels = "labels" in element ? [...((element as HTMLInputElement).labels ?? [])] : [];
  /**
   * Whether clicks at `point` in `tree` reach `element` past elements that may lie over it:
   * `true` once they do, `false` at an element that may not lie there, and, in the tree of
   * `host`, `undefined` once they reach `host` itself, under all its tree draws there.
   * Elements outside `host` found before it were read in the tree around it.
   */
  const reach = (
    tree: Document | ShadowRoot,
    point: Point,
    host?: Element,
  ): boolean | undefined => {
    const read = new Set<Element>();
    for (const hit of tree.elementsFromPoint(...point)) {
      if (hit === element || containsAcross(element, hit)) return true;
      if (hit === host) return undefined;
      if ((host && !containsAcross(host, hit)) || read.has(hit)) continue;
      read.add(hit);
      const inner = shadowRootOf(hit);
      if (inner && inner !== tree) {
        const reached = reach(inner, point, hit);
        if (reached !== undefined) return reached;
      }
      if (!mayLieOver(hit, labels, point, element, view, true)) return false;
    }
    return host ? undefined : false;
  };
  const reachedAll = () => points.every((point) => reach(root, point) === true);
  if (!unseen) return reachedAll();
  return everyElementHit(
    element.ownerDocument,
    () => reachedAll() && !unseenCover(element, points, labels, view),
  );
}
