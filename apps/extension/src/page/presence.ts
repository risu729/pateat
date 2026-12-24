import { drawnThrough, holds } from "./card-style";
import { attributeHidden, fieldInputTypes, shown } from "./text";

/** Whether an animation or transition of `element` has not ended, as of a box that opens. */
const animated = (element: Element) =>
  Element.prototype.getAnimations
    .call(element)
    .some(({ playState }) => playState === "running" || playState === "paused");

/**
 * Whether `element` is an input to type in that shows nowhere because an element around it
 * cuts off what lies outside its box (`overflow` other than `visible`) and that box is under
 * 2 pixels wide or high. Money Forward ID keeps its password input for password managers
 * this way on the page that asks for the email alone: 22 by 40 pixels inside a 0 by 0
 * `<div>` with `overflow: hidden` (cloud Chromium, 2026-12-24). An input placed outside that
 * element's box chain is not cut, nor is one whose box is opening ({@link animated}). The
 * root element and `<body>`, whose `overflow` is usually the viewport's, never count.
 * Buttons and other controls are left as they are: a click presses them unseen.
 */
function clippedAway(element: HTMLElement, view: Window): boolean {
  if (!(element instanceof HTMLInputElement) || !fieldInputTypes.has(element.type)) return false;
  const { documentElement: root, body } = element.ownerDocument;
  let position = "";
  for (const { at, style } of drawnThrough(element, view)) {
    if (at === root || at === body) return false;
    if (at !== element && !holds(position, style, false)) continue;
    ({ position } = style);
    // An inline box cuts nothing off.
    if (at === element || style.display === "inline") continue;
    const box = at.getBoundingClientRect();
    if (
      ((style.overflowX !== "visible" && box.width < 2) ||
        (style.overflowY !== "visible" && box.height < 2)) &&
      !animated(at)
    )
      return true;
  }
  return false;
}

/**
 * Whether a control is on the page: `visible`, `faint` when it is rendered but
 * transparent or tiny (a trap, or a real input under a styled widget), or `absent`
 * when it is hidden, moved before the page's start, where trap inputs usually go, or cut
 * off whole by an element around it.
 * A control transparent only while it or an ancestor fades in from opacity 0 counts as
 * opaque, as `shown` does (2026-10-17), and so does a fillable input transparent only
 * under its own shown label (2026-10-23) or laid over boxes drawn for it (2026-11-17).
 */
export function presence(element: HTMLElement): "visible" | "faint" | "absent" {
  const miss = presenceMiss(element);
  if (miss === undefined) return "visible";
  return miss === "transparent" || miss === "tiny" ? "faint" : "absent";
}

/**
 * Why {@link presence} does not read a control as `visible`, checked in its order: an
 * attribute hides it (`hidden-attr`: `hidden`, `inert` or `aria-hidden`), it is not
 * rendered otherwise (`not-rendered`), it is moved before the page's start (`off-start`),
 * it is transparent and not fading in or revealed by its label (`transparent`), it is
 * under 2 pixels wide or high (`tiny`), or an element of no size around it cuts it off
 * ({@link clippedAway}, `clipped`). Undefined when it is visible. For the log only (ADR
 * 0019).
 */
export function presenceMiss(
  element: HTMLElement,
): "hidden-attr" | "not-rendered" | "off-start" | "transparent" | "tiny" | "clipped" | undefined {
  const view = element.ownerDocument.defaultView;
  if (!view) return "not-rendered";
  if (!shown(element, false)) return attributeHidden(element) ? "hidden-attr" : "not-rendered";
  const rect = element.getBoundingClientRect();
  if (rect.right + view.scrollX <= 0 || rect.bottom + view.scrollY <= 0) return "off-start";
  if (!shown(element)) return "transparent";
  if (rect.width < 2 || rect.height < 2) return "tiny";
  if (clippedAway(element, view)) return "clipped";
  return undefined;
}
