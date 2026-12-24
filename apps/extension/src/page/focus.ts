// Focus moves for a fill or a press (owner, 2026-10-17 04:41 UTC). Chrome moves focus
// but sends the page no `focus`, `focusin`, `blur` or `focusout` while the page does not
// have focus, because its window is not the focused one, as when the person works in
// another application while Pateat logs in, or its tab is in the background, so a page
// that reads a field only on blur missed Pateat's value. Then these send them as Chrome
// does for a focused page. They are not trusted.

import { shadowRootOf } from "./shadow";

/** The page's focused element, inside shadow roots too, closed ones included (ADR 0070). */
export function focusedElement(): Element | null {
  let active = document.activeElement;
  for (let inner = active && shadowRootOf(active)?.activeElement; inner;) {
    active = inner;
    inner = shadowRootOf(active)?.activeElement;
  }
  return active;
}

type Focusable = HTMLElement | SVGElement;

/**
 * Sends the events of a focus move from `before` to `after` that Chrome did not send because
 * the page does not have focus: `blur` and `focusout` on the element that lost focus, then
 * `focus` and `focusin` on the one that took it, each naming the other as `relatedTarget`.
 * A page that has focus, as a frame does once the move focused an element in it, got
 * Chrome's own. Returns whether `after` got its events, false when a handler of the element
 * that lost focus moved it on.
 */
function sendMove(before: Element | null, after: Element | null): boolean {
  if (document.hasFocus() || after === before) return true;
  const lost = before instanceof HTMLElement || before instanceof SVGElement ? before : null;
  const took =
    (after instanceof HTMLElement || after instanceof SVGElement) && after !== document.body
      ? after
      : null;
  const init = { view: window, composed: true };
  if (lost?.isConnected && lost !== document.body) {
    lost.dispatchEvent(new FocusEvent("blur", { ...init, relatedTarget: took }));
    lost.dispatchEvent(new FocusEvent("focusout", { ...init, bubbles: true, relatedTarget: took }));
  }
  if (focusedElement() !== after) return false;
  if (took?.isConnected) {
    took.dispatchEvent(new FocusEvent("focus", { ...init, relatedTarget: lost }));
    took.dispatchEvent(new FocusEvent("focusin", { ...init, bubbles: true, relatedTarget: lost }));
  }
  return true;
}

/** Runs `move`, which moves focus, and sends the events Chrome did not (see {@link sendMove}). */
function moveFocus(move: () => void): void {
  const before = focusedElement();
  move();
  sendMove(before, focusedElement());
}

/**
 * Follows the focus moves the page makes itself, as one that goes to the next field once a
 * field is full does. Each call of the returned function sends the events of a move made
 * since the last call, when Chrome did not (see {@link sendMove}). Without them, a page that
 * rewrites a value as its field is left, as a bank that encodes what was typed does, would
 * keep the value as it was typed and submit that. A move Pateat makes meanwhile, by
 * {@link focusElement} or {@link blurElement}, has had its events: start a new one after it.
 *
 * Chrome sent the events of a move into another frame when this page had focus before it:
 * the page then has none, and no focused element either, unlike one whose window lost focus,
 * which keeps its element. An element that never got `focus`, because a handler of the one
 * before it moved focus on, gets no `blur` from the next call.
 */
export function followFocus(): () => void {
  let last = focusedElement();
  let hadFocus = document.hasFocus();
  return () => {
    const before = last;
    const after = focusedElement();
    const intoAnotherFrame = hadFocus && !document.hasFocus() && after === document.body;
    hadFocus = document.hasFocus();
    last = intoAnotherFrame || sendMove(before, after) ? after : null;
  };
}

/**
 * Focuses `element` without scrolling; returns whether it took focus, itself or, for a
 * shadow host that delegates focus, through an element inside it.
 */
export function focusElement(element: Focusable): boolean {
  moveFocus(() => element.focus({ preventScroll: true }));
  // Its root retargets focus inside a shadow host to the host.
  return (element.getRootNode() as Document | ShadowRoot).activeElement === element;
}

/** Blurs `element`. */
export function blurElement(element: Focusable): void {
  moveFocus(() => element.blur());
}
