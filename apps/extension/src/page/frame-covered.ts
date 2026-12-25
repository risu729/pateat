import { uncovered } from "./card-covered";
import { MIN_CARD_INPUT_PX, probePoints } from "./card-shown";
import { type Box, drawnThrough, type Point, SVG_NS, transformed, zoomOf } from "./card-style";

// What a document around a frame reads of it for the card fill once the browser could not
// confirm that the frame is visible (ADR 0035 amendment of 2026-12-19): whether its frame
// element is drawn moved only, unfiltered, at the size of the frame's viewport, and
// uncovered where the frame's card inputs lie, read by the same rule as an input of the
// tab's own page (`uncovered`). The frame says where its inputs lie in its own viewport;
// each document around it translates those boxes into its own viewport, and the next one
// out reads them from there.

/**
 * Where a frame's card inputs lie, in a document's viewport, and that viewport's size in
 * CSS pixels, which the frame element's content box must match at its CSS zoom.
 */
export type FrameArea = { boxes: Box[]; width: number; height: number };

/** The most input boxes a frame sends the documents around it (`cardFrameAreaSchema`). */
const MAX_AREA_BOXES = 48;

/**
 * Where `elements`, of the frame of `view`, lie in its viewport: the area the documents
 * around the frame read ({@link frameAreaShown}); `undefined` for more than
 * {@link MAX_AREA_BOXES} elements, which the frame does not send.
 */
export function frameAreaOf(view: Window, elements: readonly Element[]): FrameArea | undefined {
  if (elements.length > MAX_AREA_BOXES) return undefined;
  const boxes = elements.map((element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return { left, top, right, bottom };
  });
  return { boxes, width: view.innerWidth, height: view.innerHeight };
}

/**
 * Scrolls `elements`, of a frame, into the tab's view together as far as they fit: the
 * one whose box starts highest, then the one whose box ends lowest, each by the least
 * scroll (`nearest`), which the browser carries to every document around the frame. So
 * inputs that fit in the tab's view together all lie in it, as each document around the
 * frame reads them ({@link frameAreaShown}), once each was brought to the view's centre
 * in turn.
 */
export function showTogether(elements: readonly Element[]): void {
  const boxes = elements.map((element) => ({ element, box: element.getBoundingClientRect() }));
  const first = boxes.reduce<(typeof boxes)[number] | undefined>(
    (best, entry) => (best && best.box.top <= entry.box.top ? best : entry),
    undefined,
  );
  const last = boxes.reduce<(typeof boxes)[number] | undefined>(
    (best, entry) => (best && best.box.bottom >= entry.box.bottom ? best : entry),
    undefined,
  );
  for (const entry of [first, last])
    entry?.element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
}

/**
 * Why a frame element does not show its frame's inputs ({@link frameAreaShown}): drawn
 * transformed other than moved (inside an SVG drawing too), through a filter or a blend,
 * at another size than the frame's viewport (`resized`), with an input's box smaller than
 * {@link MIN_CARD_INPUT_PX} either way (`tiny`) or wholly out of its document's viewport,
 * or covered where an input lies.
 */
export type FrameAreaHidden =
  | "transformed"
  | "filtered"
  | "resized"
  | "tiny"
  | "out-of-view"
  | "covered";

/** The namespace of SVG elements, whose drawing may scale or turn what they hold. */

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
 * The size of `view`'s viewport less its scroll bars, where the page's content shows: the
 * root element's client size in a standards-mode document, which never exceeds the
 * window's inner size; the inner size in a quirks-mode one, whose root element's client
 * size is that element's own.
 */
function viewportSize(view: Window): { width: number; height: number } {
  const { document } = view;
  const root = document.compatMode === "CSS1Compat" ? document.documentElement : null;
  return {
    width: root ? Math.min(view.innerWidth, root.clientWidth) : view.innerWidth,
    height: root ? Math.min(view.innerHeight, root.clientHeight) : view.innerHeight,
  };
}

/**
 * Whether the frame element `element`, whose frame's inputs lie at `area` in the frame's
 * viewport, shows them, read in its own document as an input of that page is read, and
 * once the browser could not confirm that the frame is visible (ADR 0035 amendment of
 * 2026-12-19): neither it nor an element it is drawn through (`drawnThrough`) is drawn
 * other than moved along the page's plane ({@link transformed}), inside an SVG drawing,
 * whose `viewBox` scales what it holds with no transform the style shows, or through a
 * filter or a blend ({@link filtered}); its content box is the frame's viewport at its
 * CSS zoom (`zoomOf`), within a pixel of rounding either way, so a frame element scaled
 * by other means, or resized since the frame read where its inputs lie, is refused
 * (`resized`); each input's box, translated into this document's viewport, is at least
 * {@link MIN_CARD_INPUT_PX} each way (`tiny`) and has a part, and at least one of the
 * points the cover check reads (`probePoints`), in the viewport less its scroll bars
 * (`out-of-view`);
 * and at each of those points nothing this document draws lies over the frame element
 * (`uncovered`): an element that draws nothing there, as a transparent layer that lets
 * clicks through, and another extension's closed overlay do not count, while a frame, an
 * image or a video does. Whether the element itself is rendered, opaque enough and
 * clipped only along a box is read apart (`frameElementShown`). Answers the inputs' boxes
 * in this document's viewport, for the document around it, or why it does not show them.
 */
export function frameAreaShown(element: Element, area: FrameArea): FrameArea | FrameAreaHidden {
  const view = element.ownerDocument.defaultView;
  if (!view) return "out-of-view";
  for (const { at, style } of drawnThrough(element, view)) {
    if (at.namespaceURI === SVG_NS || transformed(style)) return "transformed";
    if (filtered(style)) return "filtered";
  }
  const content = contentBox(element, view);
  const zoom = zoomOf(element);
  const slack = Math.max(1, zoom);
  if (
    !(area.width > 0 && area.height > 0) ||
    !(Math.abs(content.right - content.left - area.width * zoom) <= slack) ||
    !(Math.abs(content.bottom - content.top - area.height * zoom) <= slack)
  )
    return "resized";
  const boxes = area.boxes.map((box) => ({
    left: content.left + box.left * zoom,
    top: content.top + box.top * zoom,
    right: content.left + box.right * zoom,
    bottom: content.top + box.bottom * zoom,
  }));
  if (
    boxes.some(
      (box) => box.right - box.left < MIN_CARD_INPUT_PX || box.bottom - box.top < MIN_CARD_INPUT_PX,
    )
  )
    return "tiny";
  const size = viewportSize(view);
  const inView = ([x, y]: Point) => x >= 0 && y >= 0 && x < size.width && y < size.height;
  const points: Point[] = [];
  for (const box of boxes) {
    const part = box.right > 0 && box.bottom > 0 && box.left < size.width && box.top < size.height;
    // The square's corners are kept inside the box's part in view, so with none they are not.
    const shown = part ? probePoints(box, view, size).filter(inView) : [];
    if (!shown.length) return "out-of-view";
    points.push(...shown);
  }
  if (!uncovered(element, points, view)) return "covered";
  return { boxes, width: view.innerWidth, height: view.innerHeight };
}
