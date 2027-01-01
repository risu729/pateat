import {
  clickDestinations,
  formDestinations,
  submitterDestinations,
} from "../page/form-destination";
import { disabledControl } from "../page/target-state";
import { lookOnChange } from "./content-dom";

// What a page that only confirms who the person is needs before its one button is pressed: a
// birth date's (`content-birth-date.ts`) and a password's or a secret answer's
// (`content-identity-page.ts`, ADR 0035 amendments of 2026-12-31), and the pictures or checkboxes
// that a mail names (`content-choice-press.ts`, ADR 0092).

/** Resolves true once `button` can be pressed, or false at `until`: a page may wait for the value. */
export function pressable(button: HTMLElement, until: number): Promise<boolean> {
  if (!disabledControl(button)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const end = (usable: boolean) => {
      clearTimeout(limit);
      watch.stop();
      resolve(usable);
    };
    const watch = lookOnChange(document, () => {
      if (!disabledControl(button)) end(true);
    });
    const limit = setTimeout(() => end(false), Math.max(0, until - Date.now()));
  });
}

/**
 * Where the values of `controls` go. Every control that can submit the form counts, as a pressed
 * Enter uses its default button (ADR 0051).
 */
export const pressDestinations = (
  controls: readonly (HTMLInputElement | HTMLSelectElement)[],
  button: HTMLElement,
) => [
  ...controls.flatMap((control) => formDestinations(control, "fill")),
  ...submitterDestinations([...controls]),
  ...clickDestinations(button),
];
/** The ones off the document's origin, which the worker allows or not. */
export const otherOrigins = (destinations: ReturnType<typeof pressDestinations>): string[] => [
  ...new Set(destinations.flatMap((entry) => (entry.kind === "other-origin" ? [entry.url] : []))),
];
