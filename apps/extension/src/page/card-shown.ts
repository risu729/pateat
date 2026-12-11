import { closestAcross, composedParent } from "./shadow";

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

/**
 * The opacity `element` is drawn at: its own `opacity` and `filter` `opacity()` values
 * multiplied by those of every element around it, across shadow trees.
 */
function drawnOpacity(element: Element, view: Window): number {
  let amount = 1;
  for (let at: Element | null = element; at; at = composedParent(at)) {
    const style = view.getComputedStyle(at);
    const own = Number.parseFloat(style.opacity);
    amount *= (Number.isFinite(own) ? own : 1) * filterOpacity(style.filter);
  }
  return amount;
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
    /\b(?:layout|paint|strict|content)\b/u.test(style.contain) ||
    /\b(?:transform|translate|rotate|scale|perspective|filter)\b/u.test(style.willChange) ||
    (style.containerType !== "" && style.containerType !== "normal") ||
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
 * The part of `element`'s box that the clips of the elements around it, across shadow
 * trees, leave visible. Each ancestor with a `clip-path` or a `clip` cuts it to its own
 * box. An ancestor's `overflow` other than `visible` cuts it only when that ancestor is
 * in the element's chain of containing blocks, as an overflow clip leaves out a fixed
 * element and an absolutely placed one whose containing block lies beyond it. The root
 * element's `overflow`, or `<body>`'s while the root element's is `visible`, is the
 * viewport's, which cuts it along the viewport's box. With `scrollable`, an ancestor the
 * person can scroll along an axis (`overflow` `auto` or `scroll`) does not cut it along
 * that axis, as scrolling it brings the element into view.
 */
function clippedBox(element: Element, scrollable: boolean): Box {
  const rect = element.getBoundingClientRect();
  const box: Box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  const view = element.ownerDocument.defaultView;
  if (!view) return box;
  const { documentElement: root, body } = element.ownerDocument;
  const rootStyle = view.getComputedStyle(root);
  const bodyGivesViewport =
    body !== null && rootStyle.overflowX === "visible" && rootStyle.overflowY === "visible";
  // How the element whose containing block comes next is placed.
  let position = view.getComputedStyle(element).position;
  for (let at = composedParent(element); at; at = composedParent(at)) {
    const style = view.getComputedStyle(at);
    const contains = holds(position, style, at === root);
    if (contains) position = style.position;
    const cuts =
      (style.clipPath !== "" && style.clipPath !== "none") ||
      (style.clip !== "" && style.clip !== "auto");
    let { overflowX, overflowY } = style;
    if (at === body && bodyGivesViewport) overflowX = overflowY = "visible";
    else if (at === root && bodyGivesViewport) {
      const viewport = view.getComputedStyle(body!);
      ({ overflowX, overflowY } = viewport);
    }
    const overflows = contains && (overflowX !== "visible" || overflowY !== "visible");
    if (!cuts && !overflows) continue;
    // The root element's overflow is the viewport's, which cuts along the viewport.
    const around =
      at === root && !cuts
        ? { left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight }
        : at.getBoundingClientRect();
    if (cuts || (overflows && (!scrollable || !scrolls.has(overflowX)))) {
      box.left = Math.max(box.left, around.left);
      box.right = Math.min(box.right, around.right);
    }
    if (cuts || (overflows && (!scrollable || !scrolls.has(overflowY)))) {
      box.top = Math.max(box.top, around.top);
      box.bottom = Math.min(box.bottom, around.bottom);
    }
  }
  return box;
}

/**
 * Whether a click at `element`'s centre (`x`, `y`, in its document's viewport) lands on
 * it, or on one of its labels or what such a label holds, in the tree that holds it.
 */
function uncovered(element: Element, x: number, y: number): boolean {
  const root = element.getRootNode() as Document | ShadowRoot;
  const hit = root.elementFromPoint(x, y);
  if (!hit) return false;
  if (hit === element || element.contains(hit)) return true;
  const labels = "labels" in element ? [...((element as HTMLInputElement).labels ?? [])] : [];
  return labels.some((label) => label === hit || label.contains(hit));
}

/**
 * The box `element` shows in wherever it lies against the viewport: connected, rendered,
 * not `inert`, drawn at an opacity of at least {@link MIN_CARD_INPUT_OPACITY} together
 * with every element around it (`opacity` and `opacity()` filters multiplied), and at
 * least {@link MIN_CARD_INPUT_PX} each way once the elements around it clip it
 * (`scrollable`: as {@link clippedBox} reads it). Content that `content-visibility: auto`
 * skips counts as hidden only when it is read in view (without `scrollable`), as
 * scrolling it into view renders it. `undefined` when it does not.
 */
function renderedBox(element: Element, scrollable: boolean): Box | undefined {
  const view = element.ownerDocument.defaultView;
  if (!view || !element.isConnected || closestAcross(element, "[inert]")) return undefined;
  if (
    !Element.prototype.checkVisibility.call(element, {
      opacityProperty: true,
      visibilityProperty: true,
      contentVisibilityAuto: !scrollable,
    })
  )
    return undefined;
  if (drawnOpacity(element, view) < MIN_CARD_INPUT_OPACITY) return undefined;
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
 * Whether `element` shows to the person now: rendered ({@link renderedBox}), the centre
 * of its clipped box inside its document's viewport, at least {@link MIN_CARD_INPUT_PX}
 * of that box each way inside the viewport, and not covered at that centre by another
 * element ({@link uncovered}). With `whole`, as for an input of a frame, its whole box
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
  return uncovered(element, x, y);
}

/**
 * How far, in CSS pixels, an input's box may reach past a frame's area in view: the
 * browser rounds the area it reads from the page around a frame of another origin.
 */
const AREA_ROUNDING_PX = 1;

/**
 * Whether a frame's input of box `rect` lies inside `area`, the part of the frame's
 * viewport its observer last read as in the tab's view (`FrameShown.area`; both in the
 * frame viewport's coordinates), and that part is at least {@link MIN_CARD_INPUT_PX} each
 * way: a frame clipped by the page around it shows only that part, which its visibility
 * tracking does not read.
 */
export function insideFrameArea(rect: Box, area: Box | undefined): boolean {
  return (
    area !== undefined &&
    area.right - area.left >= MIN_CARD_INPUT_PX &&
    area.bottom - area.top >= MIN_CARD_INPUT_PX &&
    rect.left >= area.left - AREA_ROUNDING_PX &&
    rect.top >= area.top - AREA_ROUNDING_PX &&
    rect.right <= area.right + AREA_ROUNDING_PX &&
    rect.bottom <= area.bottom + AREA_ROUNDING_PX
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
