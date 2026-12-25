import type { Box } from "./card-style";

// The one mask the card fill's check reads (ADR 0035 amendment of 2026-12-25): a
// `linear-gradient()` along a side of the element, as Yahoo! Shopping fades the end of an
// input under its eye button. Any other mask may hide what it masks and stays unread.

/** The mask properties whose image, other than `none`, may hide what it masks. */
const maskImages = ["mask-image", "-webkit-mask-image", "-webkit-mask-box-image-source"];

/** Whether a computed mask image property names an image. */
const maskSet = (value: string) => value !== "" && value !== "none";

/** Whether an element of computed `style` is drawn through a mask image, whatever it leaves. */
export const masked = (style: CSSStyleDeclaration): boolean =>
  maskImages.some((property) => maskSet(style.getPropertyValue(property)));

/**
 * A length of a computed value in CSS pixels, a percentage of `whole`, or the two added
 * as Chromium computes them (`calc(100% - 90px)`, as of a `rect()` clip-path), its pixels
 * at CSS `zoom` (`zoomOf`): a computed length is not zoomed, while the box it cuts is.
 */
export function lengthOf(text: string, whole: number, zoom: number): number | undefined {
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

/** The parts of a function's arguments that its own commas separate. */
function parts(text: string): string[] {
  const found = [""];
  let depth = 0;
  for (const letter of text) {
    if (letter === "(") depth++;
    if (letter === ")") depth--;
    if (letter === "," && depth === 0) found.push("");
    else found[found.length - 1] += letter;
  }
  return depth === 0 ? found.map((part) => part.trim()) : [];
}

/** Where a gradient begins, by its computed direction; without one it begins at the top. */
const beginnings = new Map([
  ["to right", "left"],
  ["90deg", "left"],
  ["to left", "right"],
  ["270deg", "right"],
  ["to bottom", "top"],
  ["180deg", "top"],
  ["to top", "bottom"],
  ["0deg", "bottom"],
] as const);

/** Whether a computed `rgb()` or `rgba()` colour is opaque; undefined for any other colour. */
function opaque(color: string): boolean | undefined {
  if (/^rgb\([\d., ]+\)$/u.test(color)) return true;
  const alpha = /^rgba\([\d., ]*,\s*([\d.]+)\)$/u.exec(color)?.[1];
  return alpha === undefined ? undefined : Number(alpha) >= 1;
}

/**
 * The longest stretch of a gradient of `length` CSS pixels that its colour `stops` draw
 * fully opaque; undefined when none is, or one of them cannot be read, as a hint between two
 * colours or a colour between others that names no place.
 */
function opaqueStretch(
  stops: readonly string[],
  length: number,
  zoom: number,
): readonly [from: number, to: number] | undefined {
  const points: { at: number; opaque: boolean }[] = [];
  for (const [index, stop] of stops.entries()) {
    const [, color = "", places = ""] = /^(rgba?\([^()]*\))\s*(.*)$/u.exec(stop) ?? [];
    const solid = opaque(color);
    if (solid === undefined) return undefined;
    const named: string[] = places.match(/calc\([^()]*\)|[^\s()]+/gu) ?? [];
    if (!named.length && index === 0) named.push("0px");
    if (!named.length && index === stops.length - 1) named.push("100%");
    if (!named.length || named.length > 2) return undefined;
    for (const place of named) {
      const at = lengthOf(place, length, zoom);
      if (at === undefined) return undefined;
      // A stop placed before the one it follows is drawn where that one is.
      points.push({ at: Math.max(at, points.at(-1)?.at ?? at), opaque: solid });
    }
  }
  const [first, last] = [points[0], points.at(-1)];
  if (points.length < 2 || !first || !last) return undefined;
  // The first colour is drawn before its stop and the last one after its own.
  const drawn = [
    { ...first, at: Math.min(first.at, 0) },
    ...points,
    { ...last, at: Math.max(last.at, length) },
  ];
  let longest: readonly [number, number] | undefined;
  let from: number | undefined;
  for (const point of drawn) {
    if (!point.opaque) {
      from = undefined;
      continue;
    }
    from ??= point.at;
    const [start, end] = [Math.max(from, 0), Math.min(point.at, length)];
    if (end > start && (!longest || end - start > longest[1] - longest[0])) longest = [start, end];
  }
  return longest;
}

/**
 * The `display` values whose box is one piece on its line or block. One broken over lines, as
 * an inline or a ruby one, is masked as if its pieces lay side by side.
 */
const whole = new Set([
  "block",
  "flow-root",
  "list-item",
  "flex",
  "grid",
  "inline-block",
  "inline-flex",
  "inline-grid",
]);

/**
 * The part of the box of `element`, at CSS `zoom`, that its mask leaves fully opaque, when the mask is one
 * `linear-gradient()` along a side of the box and lies over the whole box, as a mask does
 * that sets only its image; undefined for any other mask, one that leaves no such part, and
 * an element without a mask. What the gradient only fades counts as hidden.
 */
export function maskedBox(
  element: Element,
  style: CSSStyleDeclaration,
  zoom: number,
): Box | undefined {
  const value = (property: string) => style.getPropertyValue(property);
  const image = value("mask-image");
  const layer = /^linear-gradient\((.*)\)$/u.exec(image)?.[1];
  if (
    layer === undefined ||
    maskSet(value("-webkit-mask-box-image-source")) ||
    value("mask-size") !== "auto" ||
    value("mask-position") !== "0% 0%" ||
    value("mask-origin") !== "border-box" ||
    value("mask-clip") !== "border-box" ||
    value("mask-mode") !== "match-source" ||
    !whole.has(style.display)
  )
    return undefined;
  const stops = parts(layer);
  const named = beginnings.get(stops[0] as Parameters<typeof beginnings.get>[0]);
  if (named) stops.shift();
  const begins = named ?? "top";
  const { left, top, right, bottom } = element.getBoundingClientRect();
  const across = begins === "left" || begins === "right";
  const stretch = opaqueStretch(stops, across ? right - left : bottom - top, zoom);
  if (!stretch) return undefined;
  const [from, to] = stretch;
  if (begins === "left") return { left: left + from, top, right: left + to, bottom };
  if (begins === "right") return { left: right - to, top, right: right - from, bottom };
  if (begins === "top") return { left, top: top + from, right, bottom: top + to };
  return { left, top: bottom - to, right, bottom: bottom - from };
}
