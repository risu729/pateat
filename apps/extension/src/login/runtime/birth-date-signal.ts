import type { Runtime } from "./state";
import type { LiveDocument } from "./types";

// What tells that a page which got no birth date, or no press of its passkey button, for now may
// get one (ADR 0035 amendments of 2026-12-31). It imports nothing of the login, as all parts of it that may hold such a page up
// call it when they end.

/**
 * How often one document's page is looked at again after a reason that may pass: each look needs
 * a change, but a vault that fails may count its own failure as one.
 */
const MAX_LOOKS = 10;

/**
 * Something ended in the tab, or for every tab the settings, a pause or the vault changed: a
 * page that got no date for a reason that may have passed is looked at again. A fill under way
 * hears of it when it ends.
 */
export function birthDatesChanged(rt: Runtime, tabId?: number): void {
  const { work, waiting } = rt.birthDates;
  for (const [id, entry] of work) if (tabId === undefined || id === tabId) entry.changed = true;
  for (const id of waiting.keys())
    if ((tabId === undefined || id === tabId) && !work.has(id)) rt.birthDates.look(id);
}

/**
 * Has the page of `live` looked at again once something changed, as `reason` may pass: `new` when
 * it did not wait for that before, or undefined when it was looked at often enough.
 */
export function waitForChange(
  rt: Runtime,
  { document: { tabId, documentId } }: LiveDocument,
  reason: string,
): "new" | "known" | undefined {
  const { waiting } = rt.birthDates;
  const known = waiting.get(tabId);
  const before = known?.documentId === documentId ? known : undefined;
  const looks = (before?.looks ?? 0) + 1;
  if (looks > MAX_LOOKS) return undefined;
  waiting.set(tabId, { documentId, reason, looks });
  return before?.reason === reason ? "known" : "new";
}
