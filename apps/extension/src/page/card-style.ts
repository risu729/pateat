// Readings of computed style that both halves of the card fill's check of whether an input
// shows use: how the input itself is rendered and clipped (`card-shown.ts`) and whether
// anything is drawn over it (`card-covered.ts`).

/** A box in a document's viewport, in CSS pixels. */
export type Box = { left: number; top: number; right: number; bottom: number };

/** Whether a computed colour is fully transparent. */
export function transparent(color: string): boolean {
  const value = color.trim();
  if (value === "transparent") return true;
  // `rgba(0, 0, 0, 0)`, or the alpha after a slash in the other colour functions.
  const alpha =
    /^rgba\([^)]*,\s*([^,)]+)\)$/u.exec(value)?.[1] ?? /\/\s*([^)]+)\)$/u.exec(value)?.[1];
  return alpha !== undefined && Number.parseFloat(alpha) === 0;
}

/**
 * Whether `element` is in the top layer, as an open modal dialog, popover or fullscreen
 * element: its containing block is the viewport, and the elements around it neither clip
 * it nor draw it at their opacity. A selector the browser does not know matches nothing.
 */
export function inTopLayer(element: Element): boolean {
  return [":modal", ":popover-open", ":fullscreen"].some((selector) => {
    try {
      return Element.prototype.matches.call(element, selector);
    } catch {
      return false;
    }
  });
}

/**
 * Whether an element of computed `style` is the containing block of a `position: fixed`
 * descendant (and so of an absolutely placed one too), in place of the viewport.
 */
export function holdsFixed(style: CSSStyleDeclaration): boolean {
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
