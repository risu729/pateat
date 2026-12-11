import { type Box, holdsFixed, inTopLayer, transparent } from "./card-style";
import { isShadowRoot } from "./node-kind";
import {
  closestAcross,
  composedOrder,
  composedParent,
  containsAcross,
  hostsShadowTree,
  selectAll,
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
 * Whether an element of computed `style` has no background of its own: a fully
 * transparent background colour and no background image.
 */
function noBackground(style: CSSStyleDeclaration): boolean {
  return transparent(style.backgroundColor) && style.backgroundImage === "none";
}

/** Whether a line of computed `width`, `style` and `color` is drawn. */
function lineDrawn(width: string, style: string, color: string): boolean {
  return (
    Number.parseFloat(width) > 0 && style !== "none" && style !== "hidden" && !transparent(color)
  );
}

/** Whether an element of computed `style` draws a visible outline. */
const outlined = (style: CSSStyleDeclaration) =>
  style.outlineStyle !== "none" &&
  lineDrawn(style.outlineWidth, style.outlineStyle, style.outlineColor);

/**
 * Whether an element (or pseudo-element) of computed `style` draws a box: a background
 * ({@link noBackground}), a visible border or outline, a border image, a box shadow, a
 * filter or backdrop filter, or a multi-column container's visible rule between columns.
 */
function drawsBox(style: CSSStyleDeclaration): boolean {
  if (!noBackground(style) || style.borderImageSource !== "none" || style.boxShadow !== "none")
    return true;
  if (style.filter !== "none" || (style.backdropFilter !== "" && style.backdropFilter !== "none"))
    return true;
  for (const side of ["Top", "Right", "Bottom", "Left"] as const)
    if (
      lineDrawn(
        style[`border${side}Width`],
        style[`border${side}Style`],
        style[`border${side}Color`],
      )
    )
      return true;
  if (outlined(style)) return true;
  const multicol = style.columnCount !== "auto" || style.columnWidth !== "auto";
  return multicol && lineDrawn(style.columnRuleWidth, style.columnRuleStyle, style.columnRuleColor);
}

/** Whether a computed `content` generates anything. */
const generates = (content: string) => content !== "none" && content !== "normal";

/**
 * Whether `element`, of computed `style`, draws generated content: its own `content` in
 * place of what it holds, as an image, a list item's marker, or `::before` or `::after`
 * content.
 */
function drawsGenerated(element: Element, style: CSSStyleDeclaration, view: Window): boolean {
  if (generates(style.content)) return true;
  if (style.display.includes("list-item")) {
    const marker = view.getComputedStyle(element, "::marker").content;
    if (
      marker !== "none" &&
      (marker !== "normal" || style.listStyleType !== "none" || style.listStyleImage !== "none")
    )
      return true;
  }
  return ["::before", "::after"].some((pseudo) =>
    generates(view.getComputedStyle(element, pseudo).content),
  );
}

/**
 * Whether `element` is in the top layer ({@link inTopLayer}) with a `::backdrop` that
 * draws ({@link drawsBox}), over the whole viewport below it.
 */
function drawsBackdrop(element: Element, view: Window): boolean {
  return inTopLayer(element) && drawsBox(view.getComputedStyle(element, "::backdrop"));
}

/**
 * Whether `element`, of computed `style`, draws by its own style: a box ({@link
 * drawsBox}), generated content ({@link drawsGenerated}) or a backdrop ({@link
 * drawsBackdrop}).
 */
function drawsByStyle(element: Element, style: CSSStyleDeclaration, view: Window): boolean {
  return drawsBox(style) || drawsGenerated(element, style, view) || drawsBackdrop(element, view);
}

/**
 * Whether `element`, found over an input, draws nothing there: an HTML element that
 * draws no content of its own ({@link drawsItself}; an SVG or MathML element always
 * draws), holds no text of its own, has no shadow tree (whose elements the reading names
 * only by their host), and draws nothing by its style ({@link drawsByStyle}: no
 * background, visible border or outline, border image, box shadow, filter, backdrop
 * filter, column rule, own `content`, list marker, `::before` or `::after` content, or
 * top-layer `::backdrop` that draws). As a full-page container of notices that lets
 * clicks through, it leaves the input as it is.
 */
function drawsNothing(element: Element, view: Window): boolean {
  if (element.namespaceURI !== "http://www.w3.org/1999/xhtml" || drawsItself.has(element.localName))
    return false;
  if (hostsShadowTree(element)) return false;
  for (const node of element.childNodes)
    if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) return false;
  return !drawsByStyle(element, view.getComputedStyle(element), view);
}

/**
 * Whether `element`, found over `input` (one of whose `labels` it may be in), may lie
 * there: it draws nothing ({@link drawsNothing}), or it is one of the input's labels, or
 * inside one, and neither it nor any element from it up to the label has a background
 * ({@link noBackground}), as a floating label drawn over an input's edge.
 */
function mayLieOver(element: Element, labels: readonly Element[], view: Window): boolean {
  const label = labels.find((entry) => entry === element || entry.contains(element));
  if (!label) return drawsNothing(element, view);
  // The label and each element of it from the one found up to it.
  for (let at: Element | null = element; at; at = at === label ? null : at.parentElement)
    if (!noBackground(view.getComputedStyle(at))) return false;
  return true;
}

const inside = (box: Box, [x, y]: Point) =>
  x >= box.left && x < box.right && y >= box.top && y < box.bottom;

const grown = (box: Box, by: number): Box => ({
  left: box.left - by,
  top: box.top - by,
  right: box.right + by,
  bottom: box.bottom + by,
});

/**
 * Whether an element of border box `rect` and computed `style` draws its outline at
 * `point`: between its box grown by `outline-offset` and grown by that and
 * `outline-width`, as a negative offset draws it inside the box.
 */
function outlineAt(rect: Box, style: CSSStyleDeclaration, point: Point): boolean {
  if (!outlined(style)) return false;
  const offset = Number.parseFloat(style.outlineOffset) || 0;
  const width = Number.parseFloat(style.outlineWidth);
  return inside(grown(rect, offset + width), point) && !inside(grown(rect, offset), point);
}

/**
 * How far past its border box the outer shadows of a computed `box-shadow` may draw: of
 * each shadow that is not `inset` and not fully transparent, its spread, its larger
 * offset and its blur added. Chromium computes each shadow as its colour and then its
 * lengths; one it cannot read reaches everywhere.
 */
function shadowReach(boxShadow: string): number {
  if (boxShadow === "none" || boxShadow === "") return 0;
  let reach = 0;
  // Commas between shadows, not those inside a colour function.
  for (const shadow of boxShadow.split(/,(?![^()]*\))/u)) {
    const text = shadow.trim();
    if (/\binset\b/u.test(text)) continue;
    const color = /^(?:[a-z-]+\([^)]*\)|[a-z]+)/iu.exec(text)?.[0] ?? "";
    if (color && transparent(color)) continue;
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
      return Number.POSITIVE_INFINITY;
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
    reach = Math.max(reach, spread + Math.max(Math.abs(x), Math.abs(y)) + blur);
  }
  return reach;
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

/**
 * Whether `element`, neither `input` nor an element around it, may be drawn over
 * `input`, as the page's order of painting reads roughly, failing towards "over" where
 * that order is unclear: one in the top layer (or inside one) is over an input outside
 * it, and under an input inside one it is not in; otherwise the one at the higher paint
 * level ({@link paintLevel}) of the stacking context they share is over, and at the same
 * level the later one in tree order. With `outline`, for `element`'s outline, which is
 * drawn after everything in flow at its level, it is over an input in flow at its level
 * whatever their order.
 */
function drawnAbove(element: Element, input: Element, view: Window, outline = false): boolean {
  const own = ancestry(element);
  const theirs = ancestry(input);
  const shared = new Set(theirs);
  const common = own.findIndex((at) => shared.has(at));
  if (common === -1) return true;
  const ownChain = own.slice(0, common).reverse();
  const theirChain = theirs.slice(0, theirs.indexOf(own[common]!)).reverse();
  const ownTop = ownChain.some(inTopLayer);
  if (ownTop || theirChain.some(inTopLayer)) return ownTop;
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
 * `input` at one of `points`, read while every element is made hit-testable
 * ({@link everyElementHit}). It walks the document and each shadow root it reads, with a
 * few queries of each, and reads each element's computed style; only an element that may
 * cover is measured. Each of these refuses the input:
 *
 * - an element still of `pointer-events: none` or `inert`, whose border box holds a point,
 *   that may not lie over the input ({@link mayLieOver}: it draws, and is no label of the
 *   input without a background) and may be drawn over it ({@link drawnAbove});
 * - an outline drawn at a point ({@link outlineAt}): an element's around the input too,
 *   which is drawn over what it holds; or an outer box shadow of an element other than
 *   one around the input reaching a point outside its border box ({@link shadowReach}),
 *   that may be drawn over the input;
 * - a top-layer element whose `::backdrop` draws ({@link drawsBackdrop}), over the whole
 *   viewport, unless the input is inside it.
 *
 * An element of `visibility: hidden`, or drawn at an opacity of 0, or without a box, draws
 * nothing and is left out, but for its backdrop.
 */
function unseenCover(
  input: Element,
  points: readonly Point[],
  labels: readonly Element[],
  view: Window,
): boolean {
  const document = input.ownerDocument;
  for (const tree of [document, ...shadowRoots(document)]) {
    const treeInert = isShadowRoot(tree) && closestAcross(tree.host, "[inert]") !== null;
    const inert = new Set(treeInert ? [] : selectAll(tree, "[inert], [inert] *"));
    const topLayer = topLayerOf(tree);
    for (const element of selectAll(tree, "*")) {
      if (element === input) continue;
      const style = view.getComputedStyle(element);
      const resists = style.pointerEvents === "none" || treeInert || inert.has(element);
      const outline = outlined(style);
      const reach = shadowReach(style.boxShadow);
      const backdrop = topLayer.has(element) && drawsBackdrop(element, view);
      if (!resists && !outline && reach === 0 && !backdrop) continue;
      const around = containsAcross(element, input);
      if (backdrop && !around) return true;
      if (
        !Element.prototype.checkVisibility.call(element, {
          visibilityProperty: true,
          opacityProperty: true,
        })
      )
        continue;
      const rect = Element.prototype.getBoundingClientRect.call(element);
      for (const point of points) {
        const within = inside(rect, point);
        if (
          outline &&
          outlineAt(rect, style, point) &&
          (around || drawnAbove(element, input, view, true))
        )
          return true;
        if (around) continue;
        const covers =
          (resists && within && !mayLieOver(element, labels, view)) ||
          (!within && reach > 0 && inside(grown(rect, reach), point));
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
 * too. Each element found over it there must draw nothing, or be one of its labels (or
 * inside one) with no background of its own ({@link mayLieOver}), as a floating label drawn
 * over an input's edge; and nothing the reading cannot find may be drawn over it there
 * ({@link unseenCover}). So nothing the check reads covers it there, and no clip it is
 * drawn through, of any shape, leaves less of it.
 */
export function uncovered(element: Element, points: readonly Point[], view: Window): boolean {
  const root = element.getRootNode() as Document | ShadowRoot;
  const labels = "labels" in element ? [...((element as HTMLInputElement).labels ?? [])] : [];
  const reaches = ([x, y]: Point) => {
    for (const hit of root.elementsFromPoint(x, y)) {
      if (hit === element || element.contains(hit)) return true;
      if (!mayLieOver(hit, labels, view)) return false;
    }
    return false;
  };
  return everyElementHit(
    element.ownerDocument,
    () => points.every(reaches) && !unseenCover(element, points, labels, view),
  );
}
