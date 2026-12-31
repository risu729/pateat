import type { Runtime } from "./state";

// What tells that a page which got no birth date for now may get one (ADR 0035 amendment of
// 2026-12-31). It imports nothing of the login, as all parts of it that may hold such a page up
// call it when they end.

/**
 * How often one document's page is looked at again after a reason that may pass: each look needs
 * a change, but a vault that fails may count its own failure as one.
 */
export const MAX_BIRTH_DATE_LOOKS = 10;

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
