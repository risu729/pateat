import {
  alphaOf,
  type Box,
  holdsFixed,
  MIN_CARD_INPUT_OPACITY,
  type Point,
  transparent,
} from "./card-style";

// What a box draws by its computed style, as the card fill's cover check (`card-covered.ts`)
// reads it at a point over a card input (ADR 0035 amendment of 2026-12-11): its
// background, border, outline and box shadows, and its generated content, each at the
// element's CSS zoom, rounded corners read as square.

/**
 * The least opacity at which what is drawn over an input counts as covering it: under it,
 * the input still reads through at least {@link MIN_CARD_INPUT_OPACITY}, as a focus overlay
 * at an opacity of 0.12 or a shadow of an alpha of 0.2 leave it.
 */
export const COVERING = 1 - MIN_CARD_INPUT_OPACITY;

/** Whether a computed colour drawn at `opacity` covers ({@link COVERING}). */
const covering = (color: string, opacity: number) => alphaOf(color) * opacity >= COVERING;

/** A computed `opacity`, 1 for one it cannot read. */
export const opacityOf = (style: CSSStyleDeclaration) => {
  const own = Number.parseFloat(style.opacity);
  return Number.isFinite(own) ? own : 1;
};

/**
 * Whether an element of computed `style` has no background of its own: a fully
 * transparent background colour and no background image.
 */
export function noBackground(style: CSSStyleDeclaration): boolean {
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
export const outlined = (style: CSSStyleDeclaration, opacity = 1) =>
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
export function shadowsOf(boxShadow: string): Shadow[] | undefined {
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
 * How far from each side of its box the shadows of a computed `box-shadow` of one kind
 * (`inset` or outer), drawn at `opacity` and at CSS `zoom`, may draw, as the widest of
 * each shadow of that kind whose colour covers ({@link COVERING}): an outer shadow past
 * its border box by its spread and blur less its offset towards the other side (the top
 * `spread + blur - y`, the bottom `spread + blur + y`), an inset shadow inside its padding
 * box by its spread and blur and its offset away from that side (the top
 * `spread + blur + y`, the bottom `spread + blur - y`), each at least 0. A `box-shadow`
 * it cannot read draws everywhere. `undefined` when none draws.
 */
function shadowBands(
  boxShadow: string,
  inset: boolean,
  opacity: number,
  zoom = 1,
): Box | undefined {
  const shadows = shadowsOf(boxShadow);
  if (!shadows) {
    const all = Number.POSITIVE_INFINITY;
    return { left: all, top: all, right: all, bottom: all };
  }
  let bands: Box | undefined;
  for (const shadow of shadows) {
    if (shadow.inset !== inset || shadow.alpha * opacity < COVERING) continue;
    const grow = shadow.spread + shadow.blur;
    // An outer shadow's offset moves it towards a side; an inset one's away from it.
    const x = inset ? -shadow.x : shadow.x;
    const y = inset ? -shadow.y : shadow.y;
    const own = {
      left: Math.max(0, grow - x) * zoom,
      top: Math.max(0, grow - y) * zoom,
      right: Math.max(0, grow + x) * zoom,
      bottom: Math.max(0, grow + y) * zoom,
    };
    bands = bands
      ? {
          left: Math.max(bands.left, own.left),
          top: Math.max(bands.top, own.top),
          right: Math.max(bands.right, own.right),
          bottom: Math.max(bands.bottom, own.bottom),
        }
      : own;
  }
  if (!bands || (!bands.left && !bands.top && !bands.right && !bands.bottom)) return undefined;
  return bands;
}

/** How far past each side of its border box an outer box shadow draws ({@link shadowBands}). */
export const shadowReach = (boxShadow: string, opacity: number, zoom = 1) =>
  shadowBands(boxShadow, false, opacity, zoom);

/** The width of each side of the border of an element of computed `style`, at `zoom`. */
function borderWidths(style: CSSStyleDeclaration, zoom: number): Box {
  const width = (side: (typeof SIDES)[number]) =>
    (Number.parseFloat(style[`border${side}Width`]) || 0) * zoom;
  return { left: width("Left"), top: width("Top"), right: width("Right"), bottom: width("Bottom") };
}

/**
 * Whether an element (or pseudo-element) of computed `style`, drawn at `opacity`, paints
 * over the whole of its border box: a background colour that covers ({@link covering}) or
 * a background image, a border image, a filter or backdrop filter, or a multi-column
 * container's rule between columns.
 */
export function paintsBox(style: CSSStyleDeclaration, opacity: number): boolean {
  if (covering(style.backgroundColor, opacity) || style.backgroundImage !== "none") return true;
  if (style.borderImageSource !== "none") return true;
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
 * paints its box ({@link paintsBox}), or draws a side of its border, an outline, or an
 * inset or outer box shadow that covers ({@link shadowBands}).
 */
export const drawsBox = (style: CSSStyleDeclaration, opacity: number) =>
  paintsBox(style, opacity) ||
  SIDES.some((side) => borderDrawn(style, side, opacity)) ||
  outlined(style, opacity) ||
  shadowBands(style.boxShadow, true, opacity) !== undefined ||
  shadowReach(style.boxShadow, opacity) !== undefined;

/** Whether `point` lies in `box`, its right and bottom edges left out. */
export const inside = (box: Box, [x, y]: Point) =>
  x >= box.left && x < box.right && y >= box.top && y < box.bottom;

/** `box` with each side moved out by `by`, or by that side of `by`. */
export function grown(box: Box, by: number | Box): Box {
  const out = typeof by === "number" ? { left: by, top: by, right: by, bottom: by } : by;
  return {
    left: box.left - out.left,
    top: box.top - out.top,
    right: box.right + out.right,
    bottom: box.bottom + out.bottom,
  };
}

/** `box` with each side moved in by that side of `by`. */
export const shrunk = (box: Box, by: Box): Box => ({
  left: box.left + by.left,
  top: box.top + by.top,
  right: box.right - by.right,
  bottom: box.bottom - by.bottom,
});

/**
 * Whether an element of border box `rect` and computed `style`, drawn at `opacity` and at
 * CSS `zoom` (`zoomOf`), draws a side of its border at `point`: one drawn that
 * covers ({@link lineDrawn}), the point within its width of that side's edge. Rounded
 * corners are read as square.
 */
export function borderAt(
  style: CSSStyleDeclaration,
  rect: Box,
  [x, y]: Point,
  opacity: number,
  zoom: number,
) {
  const width = (side: (typeof SIDES)[number]) =>
    borderDrawn(style, side, opacity) ? Number.parseFloat(style[`border${side}Width`]) * zoom : 0;
  return (
    y < rect.top + width("Top") ||
    y >= rect.bottom - width("Bottom") ||
    x < rect.left + width("Left") ||
    x >= rect.right - width("Right")
  );
}

/**
 * Whether an element of border box `rect` and computed `style`, drawn at `opacity` and at
 * CSS `zoom`, draws an inset box shadow at `point`: one that covers, in its band inside
 * a side of the element's padding box ({@link shadowBands}), the whole padding box only
 * where the bands of opposite sides meet. Rounded corners are read as square.
 */
export function insetShadowAt(
  style: CSSStyleDeclaration,
  rect: Box,
  point: Point,
  opacity: number,
  zoom: number,
): boolean {
  const bands = shadowBands(style.boxShadow, true, opacity, zoom);
  if (!bands) return false;
  const padding = shrunk(rect, borderWidths(style, zoom));
  return inside(padding, point) && !inside(shrunk(padding, bands), point);
}

/**
 * Whether an element of border box `rect` and computed `style`, drawn at `opacity` and at
 * CSS `zoom`, draws its outline at `point`: one that covers, between its box grown by
 * `outline-offset` and grown by that and `outline-width`, as a negative offset draws it
 * inside the box.
 */
export function outlineAt(
  rect: Box,
  style: CSSStyleDeclaration,
  point: Point,
  opacity: number,
  zoom: number,
): boolean {
  if (!outlined(style, opacity)) return false;
  const offset = (Number.parseFloat(style.outlineOffset) || 0) * zoom;
  const width = Number.parseFloat(style.outlineWidth) * zoom;
  return inside(grown(rect, offset + width), point) && !inside(grown(rect, offset), point);
}

/**
 * Whether a box of computed `style` and border box `box`, drawn at `opacity` and at CSS
 * `zoom`, draws at `point` by its style: its outline ({@link outlineAt}); inside the box,
 * a background, border image, filter or column rule ({@link paintsBox}), a side of its
 * border ({@link borderAt}) or an inset shadow's band ({@link insetShadowAt}) by which the
 * point lies; outside it, an outer box shadow that reaches the point ({@link shadowReach}).
 */
export function boxDrawsAt(
  style: CSSStyleDeclaration,
  box: Box,
  point: Point,
  opacity: number,
  zoom: number,
): boolean {
  if (outlineAt(box, style, point, opacity, zoom)) return true;
  if (inside(box, point))
    return (
      paintsBox(style, opacity) ||
      borderAt(style, box, point, opacity, zoom) ||
      insetShadowAt(style, box, point, opacity, zoom)
    );
  const reach = shadowReach(style.boxShadow, opacity, zoom);
  return reach !== undefined && inside(grown(box, reach), point);
}

/** A CSS string's escapes (`\a0 `, `\"`) read as the characters they stand for. */
const unescaped = (text: string) =>
  text.replace(/\\(?:([\da-f]{1,6})\s?|(.))/giu, (_, hex?: string, char?: string) =>
    hex ? String.fromCodePoint(Math.min(Number.parseInt(hex, 16), 0xfffd)) : (char ?? ""),
  );

/**
 * What a computed `content` draws: `none` for none (`none`, `normal`); `box` for strings
 * of white space alone (a no-break space too), as a clearfix's `" "` or an underline's
 * `"\00a0"`, which draw no text but give the box a line; else `content`, for text, an
 * image, a counter or a quote. Alternative text after a `/` is not drawn.
 */
export function contentKind(content: string): "none" | "box" | "content" {
  if (content === "none" || content === "normal") return "none";
  for (const [token] of content.matchAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/|[^\s"'/]+/gu)) {
    if (token === "/") break;
    const quoted = token.startsWith('"') || token.startsWith("'");
    if (!quoted || unescaped(token.slice(1, -1)).trim() !== "") return "content";
  }
  return "box";
}

/**
 * Whether a box of computed `style` is drawn flat: a `transform` or `scale` that scales
 * it to nothing along an axis, as an underline grown by `scaleX()` once its input is
 * focused.
 */
function flattened(style: CSSStyleDeclaration): boolean {
  if (style.scale !== "" && style.scale !== "none") {
    const [x = 1, y = x] = style.scale.trim().split(/\s+/u).map(Number.parseFloat);
    if (x === 0 || y === 0) return true;
  }
  const matrix = /^matrix(3d)?\(([^)]*)\)$/u.exec(style.transform);
  if (!matrix) return false;
  const m = matrix[2]!.split(",").map(Number);
  const [x, y] = matrix[1]
    ? [Math.hypot(m[0]!, m[1]!, m[2]!), Math.hypot(m[4]!, m[5]!, m[6]!)]
    : [Math.hypot(m[0]!, m[1]!), Math.hypot(m[2]!, m[3]!)];
  return x === 0 || y === 0;
}

/**
 * The opacity a `::before` or `::after` of computed `style`, of an element drawn at
 * `opacity`, is drawn at, once its own is multiplied in, and what its content draws
 * ({@link contentKind}); `undefined` when it draws nothing at all: it generates no box,
 * its box is hidden or drawn flat ({@link flattened}), or its opacity does not cover.
 */
export function pseudoShown(style: CSSStyleDeclaration, opacity: number) {
  const kind = contentKind(style.content);
  if (kind === "none" || style.display === "none") return undefined;
  if (style.visibility === "hidden" || style.visibility === "collapse") return undefined;
  const own = opacity * opacityOf(style);
  if (own < COVERING || flattened(style)) return undefined;
  return { kind, opacity: own };
}

/**
 * Whether a `::before` or `::after` of computed `style`, of an element drawn at
 * `opacity`, draws ({@link pseudoShown}): its content is more than white space (text, an
 * image, a counter or a quote) or its box draws ({@link drawsBox}), as a clearfix's
 * `::after` of `" "` does not.
 */
export function pseudoDraws(style: CSSStyleDeclaration, opacity: number): boolean {
  const shown = pseudoShown(style, opacity);
  return shown !== undefined && (shown.kind === "content" || drawsBox(style, shown.opacity));
}

/** How far, in CSS pixels, layout may round the box read from a pseudo-element's offsets. */
const LAYOUT_ROUNDING_PX = 1;

/** The translation of a computed `transform` that only moves its box; `undefined` else. */
function translation(transform: string): readonly [x: number, y: number] | undefined {
  if (transform === "" || transform === "none") return [0, 0];
  const m = /^matrix\(([^)]*)\)$/u.exec(transform)?.[1]?.split(",").map(Number);
  if (m?.length !== 6 || m[0] !== 1 || m[1] !== 0 || m[2] !== 0 || m[3] !== 1) return undefined;
  return [m[4]!, m[5]!];
}

/**
 * Whether a box of computed `style` is drawn where it is laid out, but for a translation
 * ({@link translation}): no transform else, and no `translate`, `rotate` or `scale`.
 */
const unmoved = (style: CSSStyleDeclaration) =>
  translation(style.transform) !== undefined &&
  [style.translate, style.rotate, style.scale].every((value) => value === "" || value === "none");

/**
 * The border box of a `::before` or `::after` of computed `style`, of `element`, of
 * computed `around`, border box `rect` and CSS `zoom` (`zoomOf`), that is its containing
 * block: one absolutely placed in a positioned element, or one that holds fixed boxes
 * ({@link holdsFixed}), or fixed in the latter. Its computed `left`, `top`, `width` and
 * `height` (the used values, in pixels, Chromium gives a placed box) and margins place it
 * from the element's padding box, moved by its translation and back by how far the
 * element is scrolled, as such a box moves with what a scroll container holds
 * (`scrollLeft` is 0 or less in one scrolled from the right, and reads the same way). The
 * root element's and the document's scrolling element's scrolling is the viewport's,
 * which moves their box already. `undefined` where that does not read it: it is not so
 * placed, the element or it is transformed otherwise ({@link unmoved}), a length is not
 * in pixels, or its `right` or `bottom` disagree with that box beyond {@link
 * LAYOUT_ROUNDING_PX}, as when it is over-constrained.
 */
export function pseudoBox(
  element: Element,
  style: CSSStyleDeclaration,
  around: CSSStyleDeclaration,
  rect: Box,
  zoom: number,
): Box | undefined {
  const contained =
    style.position === "absolute"
      ? around.position !== "static" || holdsFixed(around)
      : style.position === "fixed" && holdsFixed(around);
  if (!contained || !unmoved(around) || !unmoved(style)) return undefined;
  const own = zoom * (Number.parseFloat(style.zoom) || 1);
  const px = (name: string) => {
    const value = style.getPropertyValue(name);
    return /^-?[\d.]+(?:e-?\d+)?px$/u.test(value) ? Number.parseFloat(value) * own : Number.NaN;
  };
  // Read past a form's controls named as these properties.
  const read = <T>(of: object, name: string) => Reflect.get(of, name, element) as T;
  const { documentElement, scrollingElement } = read<Document>(Node.prototype, "ownerDocument");
  const viewport = element === documentElement || element === scrollingElement;
  // Scroll offsets are in the element's own CSS pixels, before its zoom.
  const scrollX = viewport ? 0 : read<number>(Element.prototype, "scrollLeft") * zoom;
  const scrollY = viewport ? 0 : read<number>(Element.prototype, "scrollTop") * zoom;
  const padding = grown(shrunk(rect, borderWidths(around, zoom)), {
    left: scrollX,
    top: scrollY,
    right: -scrollX,
    bottom: -scrollY,
  });
  const [dx, dy] = translation(style.transform)!;
  // From the padding box's start along an axis to its end, the box's two edges.
  const axis = (start: "left" | "top", end: "right" | "bottom", size: "width" | "height") => {
    const outer =
      style.boxSizing === "border-box"
        ? 0
        : px(`padding-${start}`) +
          px(`padding-${end}`) +
          px(`border-${start}-width`) +
          px(`border-${end}-width`);
    const near = padding[start] + px(start) + px(`margin-${start}`);
    const far = near + px(size) + outer;
    const other = padding[end] - px(end) - px(`margin-${end}`);
    // A length that is not in pixels makes the difference `NaN`, which fails too.
    return Math.abs(far - other) <= LAYOUT_ROUNDING_PX ? [near, far] : undefined;
  };
  const x = axis("left", "right", "width");
  const y = axis("top", "bottom", "height");
  if (!x || !y) return undefined;
  return {
    left: x[0]! + dx * own,
    top: y[0]! + dy * own,
    right: x[1]! + dx * own,
    bottom: y[1]! + dy * own,
  };
}
