import { uncovered } from "./card-covered";
import { probePoints } from "./card-shown";
import { type Box, drawnThrough, type Point, zoomOf } from "./card-style";

// What a document around a frame reads of it for the card fill once the browser could not
// confirm that the frame is visible (ADR 0035 amendment of 2026-12-19): whether its frame
// element is drawn moved only, unfiltered, and uncovered where the frame's card inputs
// lie, read by the same rule as an input of the tab's own page (`uncovered`). The frame
// says where its inputs lie in its own viewport; each document around it translates those
// boxes into its own viewport, and the next one out reads them from there.

/**
 * Where a frame's card inputs lie, in a document's viewport, and that viewport's size in
 * CSS pixels, which scales the boxes into the frame element's content box.
 */
export type FrameArea = { boxes: Box[]; width: number; height: number };

/** The most input boxes a frame sends the documents around it. */
const MAX_AREA_BOXES = 48;

/**
 * Where `elements`, of the frame of `view`, lie in its viewport: the area the documents
 * around the frame read ({@link frameAreaShown}), at most {@link MAX_AREA_BOXES} boxes.
 */
export function frameAreaOf(view: Window, elements: readonly Element[]): FrameArea {
  const boxes = elements.slice(0, MAX_AREA_BOXES).map((element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return { left, top, right, bottom };
  });
  return { boxes, width: view.innerWidth, height: view.innerHeight };
}

/**
 * Why a frame element does not show its frame's inputs ({@link frameAreaShown}): drawn
 * transformed other than moved, through a filter or a blend, covered where an input lies,
 * or with no input's part in its document's viewport.
 */
export type FrameAreaHidden = "transformed" | "filtered" | "covered" | "out-of-view";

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
function transformed(style: CSSStyleDeclaration): boolean {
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

/**
 * Whether an element of computed `style` is drawn through a `filter` of any kind or a
 * `mix-blend-mode` other than `normal`, either of which can leave the frame unreadable.
 */
const filtered = (style: CSSStyleDeclaration) =>
  (style.filter !== "" && style.filter !== "none") ||
  (style.mixBlendMode !== "" && style.mixBlendMode !== "normal");

/**
 * The frame element `element`'s content box in its document's viewport, where the frame's
 * viewport lies: its border box less its borders and padding, whose computed lengths are
 * scaled by its CSS zoom (`zoomOf`) as its box is.
 */
function contentBox(element: Element, view: Window): Box {
  const rect = element.getBoundingClientRect();
  const style = view.getComputedStyle(element);
  const zoom = zoomOf(element);
  const px = (value: string) => (Number.parseFloat(value) || 0) * zoom;
  return {
    left: rect.left + px(style.borderLeftWidth) + px(style.paddingLeft),
    top: rect.top + px(style.borderTopWidth) + px(style.paddingTop),
    right: rect.right - px(style.borderRightWidth) - px(style.paddingRight),
    bottom: rect.bottom - px(style.borderBottomWidth) - px(style.paddingBottom),
  };
}

/**
 * Whether the frame element `element`, whose frame's inputs lie at `area` in the frame's
 * viewport, shows them, read in its own document as an input of that page is read, and
 * once the browser could not confirm that the frame is visible (ADR 0035 amendment of
 * 2026-12-19): neither it nor an element it is drawn through (`drawnThrough`) is drawn
 * other than moved along the page's plane ({@link transformed}) or through a filter or a
 * blend ({@link filtered}); and at the points the cover check reads in each input's box,
 * translated into this document's viewport (`probePoints`, those inside the viewport),
 * nothing this document draws lies over the frame element (`uncovered`): an element that
 * draws nothing there, as a transparent layer that lets clicks through, and another
 * extension's closed overlay do not count, while a frame, an image or a video does. A
 * box with no part in the viewport is not read, and with none read the frame does not
 * show here. Whether the element itself is rendered, opaque enough and clipped only along
 * a box is read apart (`frameElementShown`). Answers the inputs' boxes in this document's
 * viewport, for the document around it, or why it does not show them.
 */
export function frameAreaShown(element: Element, area: FrameArea): FrameArea | FrameAreaHidden {
  const view = element.ownerDocument.defaultView;
  if (!view) return "out-of-view";
  for (const { style } of drawnThrough(element, view)) {
    if (transformed(style)) return "transformed";
    if (filtered(style)) return "filtered";
  }
  const content = contentBox(element, view);
  const scaleX = (content.right - content.left) / area.width;
  const scaleY = (content.bottom - content.top) / area.height;
  if (!(scaleX > 0 && scaleY > 0 && Number.isFinite(scaleX) && Number.isFinite(scaleY)))
    return "out-of-view";
  const boxes = area.boxes.map((box) => ({
    left: content.left + box.left * scaleX,
    top: content.top + box.top * scaleY,
    right: content.left + box.right * scaleX,
    bottom: content.top + box.bottom * scaleY,
  }));
  const { innerWidth: width, innerHeight: height } = view;
  const inView = ([x, y]: Point) => x >= 0 && y >= 0 && x < width && y < height;
  const points = boxes.flatMap((box) =>
    box.right > 0 && box.bottom > 0 && box.left < width && box.top < height
      ? probePoints(box, view).filter(inView)
      : [],
  );
  if (!points.length) return "out-of-view";
  if (!uncovered(element, points, view)) return "covered";
  return { boxes, width, height };
}
