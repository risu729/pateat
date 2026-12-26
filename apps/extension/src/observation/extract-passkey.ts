import {
  headingNamesPasskey,
  headingPasskeyButton,
  namesPasskey,
  registersPasskey,
} from "@pateat/contracts";
import { queryAll, readingPage } from "../page/shadow";
import { redactsPath } from "./path";
import type { ObservationResult, Chosen } from "./extract-types";
import { maxCandidates, fillTypes, enabled } from "./extract-controls";
import { locatorIndex, locate } from "./extract-locators";
import { describeAll, shownValue } from "./extract-candidates";
import { observe } from "./extract-observe";
import { visibleText } from "./extract-text";

/** The headings the observation carries at most. */
const MAX_HEADINGS = 8;
/** The page's header, navigation and footer, whose headings and buttons are no step of it. */
const pageChrome =
  "header, nav, footer, [role~='banner' i], [role~='navigation' i], [role~='contentinfo' i]";

/** A button-only passkey start, using the same bounded, value-free observation as login. */
export function extractPasskeyObservation(
  document: Document = globalThis.document,
  /**
   * Also a step button ("Continue", "Verify") when a heading names a passkey sign-in and no
   * button names a passkey itself, for a recipe's start-page repair (ADR 0049 amendment of
   * 2026-12-20). The service checks the answered button against the sent headings again.
   * Such a page may show the account in a read-only field, which is left out as on a login
   * page (`shownValue`, amendment of 2026-12-25).
   */
  options: { heading?: boolean } = {},
): ObservationResult {
  return readingPage(() => readPasskey(document, options.heading === true));
}

function readPasskey(document: Document, heading: boolean): ObservationResult {
  if (!document.location) return { ok: false, reason: "unsupported-page" };
  const found = fieldless(document, heading);
  if (!found) return { ok: false, reason: "no-candidates" };
  const named = passkeyButtons(document, found);
  const buttons = named.length || !heading ? named : headingPasskeyButtons(document, found);
  if (!buttons.length || buttons.length > maxCandidates)
    return { ok: false, reason: "no-candidates" };
  const result = observe(document, buttons, true);
  // The service checks a heading's button against the headings sent, which count the
  // header's and navigation's too, hidden as sent: a page they would refuse is not sent.
  if (
    result.ok &&
    !named.length &&
    !result.observation.candidates.every((button) =>
      headingPasskeyButton(button, result.observation.headings),
    )
  )
    return { ok: false, reason: "no-candidates" };
  return result;
}

/**
 * What the page shows when it has no field, fillable or not, shadow trees' included: any
 * prevents a button-only start. With `heading`, one that only shows a value is left out.
 */
function fieldless(document: Document, heading: boolean) {
  const found = describeAll(document).filter(
    (entry) => !(heading && entry.kind === "unsupported" && entry.field && shownValue(entry.field)),
  );
  return found.some((entry) =>
    entry.kind === "unsupported" ? entry.field !== undefined : fillTypes[entry.draft.role],
  )
    ? undefined
    : found;
}

/**
 * Whether the page still reads as one whose heading names the passkey sign-in that `button`
 * starts, by the rules such a button is learned with ({@link extractPasskeyObservation} with
 * `heading`): no field but one that only shows a value, and an enabled step button. It tells
 * the page from another one of its path with the same button (ADR 0049 amendment of 2026-12-26).
 */
export const headsPasskeyButton = (document: Document, button: Element): boolean =>
  readingPage(() => {
    const found = fieldless(document, true);
    return (
      found !== undefined &&
      headingPasskeyButtons(document, found).some((entry) => entry.draft.element === button)
    );
  });

/**
 * The enabled buttons among `found` whose label or lasting locator names a passkey or
 * security key and not its registration (ADR 0053), on a passkey-only start page and
 * beside an account list (ADR 0079). A script button other than a link, such as
 * `<div role="button">` or a pointer tab stop, is located by its text too, as in a login
 * form: naming a passkey already tells it from a menu or a toggle.
 */
export function passkeyButtons(
  document: Document,
  found: readonly ReturnType<typeof describeAll>[number][],
): Chosen[] {
  const tokens = redactsPath(document.location.pathname);
  const index = locatorIndex(document);
  return found.flatMap((entry) => {
    if (
      entry.kind !== "candidate" ||
      entry.draft.role !== "button" ||
      !enabled(entry.draft.element)
    )
      return [];
    const target = locate(entry.draft.element, index, { tokens, lasting: true, roles: true });
    if (!target) return [];
    const button = { target, label: entry.draft.label };
    if (!namesPasskey(button) || registersPasskey(button)) return [];
    return [{ form: entry.form, draft: entry.draft, target }];
  });
}

/** Whether the page shows one of the {@link passkeyButtons}, whatever else it shows. */
export const showsPasskeyButton = (document: Document): boolean =>
  passkeyButtons(document, describeAll(document)).length > 0;

/**
 * The enabled buttons among `found` that only take a sign-in a step on ("Continue",
 * "Verify"), outside the page's header, navigation and footer, on a page whose first `h1`
 * to `h3` headings outside them name a passkey sign-in and no registration, offer or
 * failure (`headingPasskeyButton`, ADR 0049 amendment of 2026-12-20). Read the same way
 * the observation reads its headings, before any text is hidden.
 */
function headingPasskeyButtons(
  document: Document,
  found: readonly ReturnType<typeof describeAll>[number][],
): Chosen[] {
  const headings = queryAll(document, "h1, h2, h3")
    .filter((element) => !element.closest(pageChrome))
    .flatMap((element) => {
      const text = visibleText(element);
      return text ? [text] : [];
    })
    .slice(0, MAX_HEADINGS);
  if (!headingNamesPasskey(headings)) return [];
  const tokens = redactsPath(document.location.pathname);
  const index = locatorIndex(document);
  return found.flatMap((entry) => {
    if (
      entry.kind !== "candidate" ||
      entry.draft.role !== "button" ||
      !enabled(entry.draft.element) ||
      entry.draft.element.closest(pageChrome)
    )
      return [];
    const target = locate(entry.draft.element, index, { tokens, lasting: true, roles: true });
    if (!target || !headingPasskeyButton({ target, label: entry.draft.label }, headings)) return [];
    return [{ form: entry.form, draft: entry.draft, target }];
  });
}
