import type { LoginTarget } from "@pateat/contracts";
import { navigationStatus } from "../page/document-load";
import { shownValue } from "../observation/extract-candidates";
import { otherKind, targetState } from "../page/target-state";
import { findTargets } from "../page/targets";
import { pagePath, stepMiss } from "./content-dom";
import { LATER_MISSES, type LoginReadiness, type ShownLater, type StartMiss } from "./wire";

// What the steps watched in a document lacked when none of them showed whole, for the log
// and a stale recipe's repair: element names and codes, never a text or value of the page.

/** Whether the one element `target` matches is a field that only shows a value (`shownValue`). */
const showsAccount = (target: LoginTarget) =>
  findTargets(document, target).some(
    (element) => element instanceof HTMLInputElement && shownValue(element),
  );

/**
 * What the first steps watched on this path miss (ADR 0041): the targets that match no
 * element, several, or one not rendered, and the HTTP status of this document's load, which a maintenance
 * page served on the login page's URL usually answers with (503). Undefined where no
 * first step is watched. A chooser's list counts too, so a chooser path that shows a
 * form instead carries what it missed, for its repair as a form (ADR 0041 section 6).
 * On a page that shows only a passkey sign-in (`passkey`), a read-only field that only shows
 * the account is missing too: no slow page makes it one to fill (ADR 0049 amendment of
 * 2026-12-25).
 */
export function startMiss(
  starts: readonly LoginReadiness[],
  passkey = false,
): StartMiss | undefined {
  const path = pagePath();
  const watched = starts.filter((start) => start.path === path && !start.later && !start.handler);
  if (!watched.length) return undefined;
  const missing = new Map<string, LoginTarget>();
  // A target some watched step may still use as it is, as a disabled button another
  // layout clicks under the same ID: `missing` is one list for every step.
  const usable = new Set(
    watched.flatMap((start) =>
      (start.barred ? [] : start.targets)
        .filter((target) => !otherKind(document, target, start.require))
        .map((target) => JSON.stringify(target)),
    ),
  );
  let found = false;
  let identifier = false;
  for (const start of watched) {
    let all = true;
    for (const target of start.targets) {
      const state = targetState(document, target, start.require);
      // An element still not rendered after the step wait counts as missing, as a form a
      // page swapped for another and kept hidden: only a shown one may be a slow page's.
      // So does one of another kind than every step that names it fills, as a link where
      // the recipe learned an input (#1847): no slow page makes it usable.
      // So does each of a step the page's account cannot take (`barred`).
      if (
        start.barred ||
        state === "missing" ||
        state === "ambiguous" ||
        targetState(document, target, "shown") === "unusable" ||
        (state === "unusable" &&
          (!usable.has(JSON.stringify(target)) || (passkey && showsAccount(target))))
      ) {
        missing.set(JSON.stringify(target), target);
        all = false;
      }
    }
    // A password step refused since its form asks for an identifier too is no step this page
    // may still show: it is as good as missing (ADR 0049 amendment of 2026-12-25).
    const refused = start.alone === true && stepMiss(start) === "identifier";
    identifier ||= refused;
    found ||= all && !refused;
  }
  const status = navigationStatus();
  const listed = [...missing.values()];
  return {
    missing: listed.slice(0, 20),
    // The worker cannot tell found targets from unlisted ones past the limit.
    ...(listed.length > 20
      ? { more: true as const, ...(found ? { found: true as const } : {}) }
      : {}),
    ...(identifier ? { identifier: true as const } : {}),
    ...(status ? { status } : {}),
  };
}
/**
 * For the log, the later steps a login may start at on this path (ADR 0049): how many,
 * how many with their password alone, and the furthest check any of them reached before
 * it was refused (`LaterMiss`). Undefined where none is.
 */
export function laterReport(starts: readonly LoginReadiness[]): ShownLater | undefined {
  const path = pagePath();
  const here = starts.filter((start) => start.later && start.path === path);
  if (!here.length) return undefined;
  const misses = here.map((start) => stepMiss(start) ?? "target");
  return {
    steps: here.length,
    partial: here.filter((start) => start.absent).length,
    miss: LATER_MISSES[Math.max(...misses.map((miss) => LATER_MISSES.indexOf(miss)))]!,
  };
}
