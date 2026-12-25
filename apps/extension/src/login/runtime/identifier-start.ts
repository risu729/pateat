import {
  identifierOnlyButton,
  type LoginAttemptMetadata,
  type LoginRecipe,
  type LoginRoute,
} from "@pateat/contracts";
import { saveSession } from "./attempt";
import { RELOGIN_LIMIT, RELOGIN_WINDOW_MS } from "./constants";
import { quietly } from "./session-store";
import type { IdentifierStarts } from "./session-schemas";
import type { Runtime } from "./state";
import { reloginKey, siteOf } from "./steps";

// A login that types an account's username and presses a page's Continue without knowing where
// it leads (ADR 0092 amendment of 2026-12-25) mostly ends with the person, so the re-login
// guard (ADR 0062), which counts sign-ins, never stops it. Its starts are counted instead,
// however each ended.

type Account = Pick<LoginAttemptMetadata["account"], "origin" | "connectionId" | "itemId">;

/** Whether a login on `route` of the recipe is one whose starts are counted. */
export const identifierStart = (recipe: LoginRecipe, route: LoginRoute): boolean =>
  route === "sent" && identifierOnlyButton(recipe) !== undefined;

export const identifierStartKey = (entry: Omit<IdentifierStarts, "at">): string =>
  `${reloginKey(entry.site, entry.incognito)} ${entry.connectionId} ${entry.itemId}`;

const entryOf = ({ origin, connectionId, itemId }: Account, incognito: boolean) => ({
  site: siteOf(origin) ?? origin,
  incognito,
  connectionId,
  itemId,
});

/** The starts still inside the window; a clock set back drops them rather than keep them. */
const recent = (at: readonly number[], now: number) =>
  at.filter((time) => now - time >= 0 && now - time < RELOGIN_WINDOW_MS);

/** Whether two such logins of the account started on the site in the last 10 minutes. */
export function identifierStartsLimited(rt: Runtime, account: Account, incognito: boolean) {
  const kept = rt.identifierStarts.get(identifierStartKey(entryOf(account, incognito)));
  return kept !== undefined && recent(kept.at, Date.now()).length >= RELOGIN_LIMIT;
}

/** Counts such a login as it starts, in every tab of its normal or incognito session. */
export function countIdentifierStart(rt: Runtime, account: Account, incognito: boolean): void {
  const now = Date.now();
  const entry = entryOf(account, incognito);
  const key = identifierStartKey(entry);
  const at = [...recent(rt.identifierStarts.get(key)?.at ?? [], now), now].slice(-RELOGIN_LIMIT);
  rt.identifierStarts.delete(key);
  for (const [old, { at: times }] of rt.identifierStarts)
    if (!recent(times, now).length || rt.identifierStarts.size >= 256)
      rt.identifierStarts.delete(old);
  rt.identifierStarts.set(key, { ...entry, at });
  void quietly(rt, () => saveSession(rt));
}
