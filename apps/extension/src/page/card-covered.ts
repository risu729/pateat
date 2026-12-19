import {
  borderAt,
  boxDrawsAt,
  contentKind,
  COVERING,
  drawsBox,
  grown,
  insetShadowAt,
  inside,
  noBackground,
  opacityOf,
  outlineAt,
  outlined,
  paintsBox,
  pseudoBox,
  pseudoShown,
  shadowReach,
} from "./card-paint";
import { type Box, drawnOpacity, holdsFixed, inTopLayer, type Point, zoomOf } from "./card-style";
import { isShadowRoot } from "./node-kind";
import {
  closestAcross,
  composedOrder,
  containsAcross,
  flatContains,
  flatParent,
  selectAll,
  shadowRootOf,
  shadowRoots,
} from "./shadow";

// Whether anything is drawn over a card input, as the popup's card fill reads it before it
// puts a card's detail in (ADR 0035 amendment of 2026-12-11). The check is defence in
// depth: a page's own scripts can read what is filled anyway, so it catches the common and
// cheap ways of hiding an input, fails closed where that is cheap, and leaves out what it
// cannot read, as the ADR lists. `card-shown.ts` reads how the input itself is rendered,
// and `card-paint.ts` what a box draws by its style.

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
 * Whether `element`, of computed `style` and border box `rect`, drawn at `opacity`, draws
 * generated content at `point`: its own `content` of more than white space, in place of
 * what it holds, over its box; a list item's marker, wherever it lies; or a `::before` or
 * `::after` shown ({@link pseudoShown}) that draws there, read inside the element's box
 * or, where clicks at the point found the element (`found`), outside it too, which only
 * such a pseudo-element can draw at. Its text, image, counter or quote draws there; a box
 * draws where {@link pseudoBox} places it, by its style ({@link boxDrawsAt}), as for an
 * element around the input ({@link pseudoDrawsAt}), though for an element that does not
 * hold the input it draws over it whatever their order of painting. So an underline that
 * an element over a whole field draws along its edge counts only along that edge. A box
 * it cannot place counts at any such point where it draws by its style at all ({@link
 * drawsBox}).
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
  if (within && contentKind(style.content) === "content") return true;
  if (style.display.includes("list-item")) {
    const marker = view.getComputedStyle(element, "::marker").content;
    if (
      marker !== "none" &&
      (marker !== "normal" || style.listStyleType !== "none" || style.listStyleImage !== "none")
    )
      return true;
  }
  if (!within && !found) return false;
  const zoom = zoomOf(element);
  return (["::before", "::after"] as const).some((pseudo) => {
    const own = view.getComputedStyle(element, pseudo);
    const shown = pseudoShown(own, opacity);
    if (!shown) return false;
    if (shown.kind === "content") return true;
    const box = pseudoBox(element, own, style, rect, zoom);
    if (!box) return drawsBox(own, shown.opacity);
    const scale = zoom * (Number.parseFloat(own.zoom) || 1);
    return boxDrawsAt(own, box, point, shown.opacity, scale);
  });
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
 * How far inside the edge of its box, in CSS pixels, a point may lie and the text a box
 * holds not count there, as layout places a box at fractions of a pixel: a narrow field's
 * floating label whose box ends half a pixel below the top of the square a check reads.
 */
const TEXT_EDGE_PX = 1;

/** Whether `point` lies in `rect` within {@link TEXT_EDGE_PX} of one of its edges. */
const edgeOf = (rect: Box, point: Point) =>
  inside(rect, point) && !inside(grown(rect, -TEXT_EDGE_PX), point);

/**
 * Whether `element`, found at `point` over `input` (by clicks there with `found`; else by
 * its box holding the point), draws there as the check reads it. A top-layer `::backdrop`
 * that draws ({@link drawsBackdrop}) does. Otherwise only an element drawn at an opacity
 * ({@link drawnOpacity}, read down to the element it shares with the input) of at least
 * {@link COVERING} may, and it does when it is an SVG or MathML element, draws content of
 * its own ({@link drawsItself}: an image, a canvas, a video, a frame or a form control),
 * holds text of its own (but at a point within {@link TEXT_EDGE_PX} inside the edge of
 * its box: {@link edgeOf}), or draws by its own style there: an outline at the point
 * ({@link outlineAt}); inside its border box, a background, border image, filter,
 * backdrop filter or column rule ({@link paintsBox}), a side of its border by which the
 * point lies ({@link borderAt}) or an inset box shadow's band inside a side by which it
 * lies ({@link insetShadowAt}); or generated content ({@link generatedAt}). An outer
 * box shadow draws only outside the box, as {@link unseenCover} reads it. A shadow host
 * draws only by its own style here: what its tree draws is read apart, as {@link
 * uncovered} reads a readable one. An element around the input is read apart too, by what
 * it draws over what it holds ({@link holderDrawsAt}).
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
  const rect = Element.prototype.getBoundingClientRect.call(element);
  if (!edgeOf(rect, point))
    for (const node of element.childNodes)
      if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) return true;
  const style = view.getComputedStyle(element);
  const zoom = zoomOf(element);
  if (outlineAt(rect, style, point, opacity, zoom)) return true;
  if (
    inside(rect, point) &&
    (paintsBox(style, opacity) ||
      borderAt(style, rect, point, opacity, zoom) ||
      insetShadowAt(style, rect, point, opacity, zoom))
  )
    return true;
  return generatedAt(element, style, rect, point, view, opacity, found);
}

/**
 * Whether `element`, found at `point` over `input` (one of whose `labels` it may be in;
 * `found` as {@link drawsAt} reads it), may lie there: it draws nothing there ({@link
 * drawsAt}), as a full-page container of notices that lets clicks through, or the notched
 * outline of a text field drawn after its input; or it is one of the input's labels, or
 * inside one, and neither it nor any element from it up to the label has a background
 * ({@link noBackground}), as a floating label drawn over an input's edge. The walk up
 * stops at the first element that holds the input, whose background is drawn under it,
 * as a label drawn as a filled text field around its input and a ripple over it all;
 * an element found around the input itself, as one drawn over an input below it at a
 * negative `z-index` ({@link holderDrawsAt}), has its background read.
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
  // Found itself around the input, as it is drawn over an input below it, it is read whole.
  const holds = flatContains(element, input);
  for (let at: Element | null = element; at; at = at === label ? null : at.parentElement) {
    if (!holds && flatContains(at, input)) break;
    if (!noBackground(view.getComputedStyle(at))) return false;
  }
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
function paintLevel(chain: readonly Element[], around: string, view: Window): PaintLevel {
  let positioned = false;
  let parent = around;
  for (const at of chain) {
    const style = view.getComputedStyle(at);
    const z = stackingZ(style, parent);
    if (z !== undefined) return { z, positioned: true };
    if (style.position !== "static") positioned = true;
    // A box of `display: contents`, as a slot, leaves its parent's display to what it holds.
    if (style.display !== "contents") parent = style.display;
  }
  return { z: 0, positioned };
}

/** Where a box sits in the order its stacking context paints ({@link paintLevel}). */
type PaintLevel = { z: number; positioned: boolean };

/**
 * The `z-index` level at which a box of computed `style`, in a box of `display` `parent`,
 * makes a stacking context ({@link paintLevel}); `undefined` when it makes none.
 */
function stackingZ(style: CSSStyleDeclaration, parent: string): number | undefined {
  const z = Number.parseInt(style.zIndex, 10);
  if ((style.position !== "static" || /\b(?:flex|grid)\b/u.test(parent)) && Number.isFinite(z))
    return z;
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
    return 0;
  return undefined;
}

/**
 * `element` and the elements around it in the flat tree ({@link flatParent}), itself
 * first, as boxes are drawn: through the slot that shows an element of a host's own tree.
 */
function ancestry(element: Element): Element[] {
  const chain: Element[] = [];
  for (let at: Element | null = element; at; at = flatParent(at)) chain.push(at);
  return chain;
}

/**
 * Whether the `::before` or `::after` (`pseudo`) of `holder`, an element around an input
 * that it holds at paint level `level` ({@link paintLevel}), draws at `point` over the
 * input, the holder of computed `around`, border box `rect` and CSS `zoom`. It must be
 * shown ({@link pseudoShown}; the holder's own opacity draws the input too) and painted
 * after the input: at a higher level of the stacking context they share, positioned over
 * an input in flow, or at the same level and kind an `::after`. Then text, an image, a
 * counter or a quote draws, wherever it lies; a box draws where {@link pseudoBox} places
 * it: a background, border image, filter or column rule ({@link paintsBox}) over that box,
 * a side of its border ({@link borderAt}) or an inset shadow's band ({@link insetShadowAt})
 * by which the point lies inside it, its outline ({@link outlineAt}), or an outer shadow
 * past it ({@link shadowReach}). A box it cannot place counts where it paints over its
 * box, at any point, and is left out where it draws only lines or shadows.
 */
function pseudoDrawsAt(
  holder: Element,
  pseudo: "::before" | "::after",
  around: CSSStyleDeclaration,
  rect: Box,
  zoom: number,
  point: Point,
  level: PaintLevel,
  view: Window,
): boolean {
  const style = view.getComputedStyle(holder, pseudo);
  const shown = pseudoShown(style, 1);
  if (!shown) return false;
  const z = stackingZ(style, around.display);
  const own =
    z === undefined ? { z: 0, positioned: style.position !== "static" } : { z, positioned: true };
  const after =
    own.z !== level.z
      ? own.z > level.z
      : own.positioned !== level.positioned
        ? own.positioned
        : pseudo === "::after";
  if (!after) return false;
  if (shown.kind === "content") return true;
  const { opacity } = shown;
  const box = pseudoBox(holder, style, around, rect, zoom);
  if (!box) return paintsBox(style, opacity);
  const scale = zoom * (Number.parseFloat(style.zoom) || 1);
  return boxDrawsAt(style, box, point, opacity, scale);
}

/**
 * Whether `holder`, an element around `input` that clicks at `point` found over it (one
 * of whose `labels` it may be), draws there over the input. What a box paints of its own
 * (its background, border, inset shadow, text, or content as a form control) lies under
 * what it holds, so only its outline ({@link outlineAt}), drawn over what it holds, and
 * its `::before` and `::after` ({@link pseudoDrawsAt}) count, as a text field's underline
 * or focus ring drawn by them. Where the input lies under the holder's own box, at a
 * negative `z-index` level of a stacking context the holder does not make, the holder is
 * judged as any other element ({@link mayLieOver}).
 */
function holderDrawsAt(
  holder: Element,
  labels: readonly Element[],
  point: Point,
  input: Element,
  view: Window,
): boolean {
  const around = view.getComputedStyle(holder);
  const chain = ancestry(input);
  const level = paintLevel(chain.slice(0, chain.indexOf(holder)).reverse(), around.display, view);
  if (level.z < 0) {
    const parent = flatParent(holder);
    const context =
      !parent || stackingZ(around, view.getComputedStyle(parent).display) !== undefined;
    if (!context) return !mayLieOver(holder, labels, point, input, view, true);
  }
  const rect = Element.prototype.getBoundingClientRect.call(holder);
  const zoom = zoomOf(holder);
  if (outlineAt(rect, around, point, 1, zoom)) return true;
  return (["::before", "::after"] as const).some((pseudo) =>
    pseudoDrawsAt(holder, pseudo, around, rect, zoom, point, level, view),
  );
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
  // The display of the closest box they share: a slot of `display: contents` has none.
  let around = "contents";
  for (const at of own.slice(common)) {
    around = view.getComputedStyle(at).display;
    if (around !== "contents") break;
  }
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
      const around = flatContains(element, input);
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
      const zoom = zoomOf(element);
      const reach = shadow ? shadowReach(style.boxShadow, opacity, zoom) : undefined;
      const reached = reach && grown(rect, reach);
      for (const point of points) {
        const within = inside(rect, point);
        if (
          outline &&
          outlineAt(rect, style, point, opacity, zoom) &&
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
 * floating label drawn over an input's edge; one around it, found by a pseudo-element
 * drawn over it, must draw nothing over what it holds there ({@link holderDrawsAt}), as a
 * text field's underline or focus ring. A shadow host found over it whose tree the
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
      const covers = flatContains(hit, element)
        ? holderDrawsAt(hit, labels, point, element, view)
        : !mayLieOver(hit, labels, point, element, view, true);
      if (covers) return false;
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
