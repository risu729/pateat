import { presenceMiss } from "../page/presence";
import {
  closestAcross,
  composedParent,
  containsAcross,
  controlsOf,
  queryAll,
} from "../page/shadow";
import { shown } from "../page/text";
import { actionLabel } from "./extract-labels";
import type { Draft } from "./extract-types";

// The submit button of a code's form that a page makes transparent under its own drawing of
// it (ADR 0092 amendment of 2026-12-25), as SmartEX's password page does with 「ログイン」 (ADR
// 0064 amendment of 2026-12-24). A description leaves every transparent control out; without
// this one the judge finds no button that submits the code.

/** How far above the button the element that holds its drawing may be. */
const drawingDepth = 3;

/** What makes an element around the button more than that button's own place. */
const controls =
  "a, button, input:not([type='hidden' i]), select, textarea, [role='button' i], [role='link' i], [onclick], [tabindex], [contenteditable]";

/** A native button that submits its form and takes a click now or once the code is in. */
const submits = (element: Element): element is HTMLInputElement | HTMLButtonElement =>
  (element instanceof HTMLButtonElement && element.type === "submit") ||
  (element instanceof HTMLInputElement && (element.type === "submit" || element.type === "image"));

/** The largest part of `form` around `button`, at most {@link drawingDepth} up, with no other control. */
function placeOf(button: Element, form: Element): Element | undefined {
  let place: Element | undefined;
  let around = composedParent(button);
  for (let depth = 0; around && around !== form && depth < drawingDepth; depth += 1) {
    if (queryAll(around, controls).some((other) => other !== button)) break;
    place = around;
    around = composedParent(around);
  }
  return place;
}

/**
 * Whether a click at the button's centre reaches it or its drawing in `place`: as the page's
 * hit test says, or, for a button outside the viewport, where a shown drawing covers that
 * point.
 */
function reached(button: HTMLElement, place: Element | undefined): boolean {
  const box = button.getBoundingClientRect();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const view = button.ownerDocument.defaultView;
  const tree = button.getRootNode();
  if (!view || !(tree instanceof Document || tree instanceof ShadowRoot)) return false;
  if (x >= 0 && y >= 0 && x < view.innerWidth && y < view.innerHeight) {
    const at = tree.elementFromPoint(x, y);
    return (
      at !== null &&
      (containsAcross(button, at) || (place !== undefined && containsAcross(place, at)))
    );
  }
  return (
    place !== undefined &&
    queryAll(place, "*").some((drawing) => {
      const { left, right, top, bottom } = drawing.getBoundingClientRect();
      return (
        !containsAcross(button, drawing) &&
        shown(drawing) &&
        x > left &&
        x < right &&
        y > top &&
        y < bottom
      );
    })
  );
}

/**
 * The enabled submit buttons of `form` that are transparent and nothing else hides, each
 * with its own label or its drawing's, where a click at its centre reaches it or that
 * drawing. A trap for bots is one no click reaches, or has neither text nor drawing.
 */
export function transparentSubmits(form: HTMLFormElement): Draft[] {
  return controlsOf(form, form.ownerDocument).flatMap((element): Draft[] => {
    if (
      !submits(element) ||
      element.matches(":disabled") ||
      closestAcross(element, "[inert]") ||
      presenceMiss(element) !== "transparent" ||
      // Transparent by itself, in a part of the page that shows.
      !shown(composedParent(element)!)
    )
      return [];
    const { width, height } = element.getBoundingClientRect();
    if (width < 2 || height < 2) return [];
    const place = placeOf(element, form);
    if (!reached(element, place)) return [];
    const drawn = place instanceof HTMLElement ? place : undefined;
    const label = actionLabel(element) ?? (drawn && actionLabel(drawn));
    return label ? [{ element, role: "button", label, transparent: true }] : [];
  });
}
