import {
  TOTP_HANDLER_SLOT,
  attemptPlan,
  type LoginAttemptMetadata,
  type LoginRecipe,
  type LoginStep,
} from "@pateat/contracts";
import { saveSession } from "./attempt";
import { personPick } from "./page-permission";
import { terminal } from "./attempt-state";
import { clicksList } from "./markers";
import { CODE_START_HOLD_MS } from "./constants";
import { quietly } from "./session-store";
import { reloginKey, siteOf } from "./steps";
import type { Runtime } from "./state";

// A login that starts at a code page (ADR 0049 amendment of 2026-12-24) has no step before
// it that a site's own limits or the re-login guard (ADR 0062) would count, so a refused
// code whose page shows again, or opens in another tab, could be answered over and over.
// The site is held for a time from the moment such a login starts, and so it is once a login
// types its code on another origin of the site (ADR 0022 amendment of 2026-12-25).

const keyOf = (origin: string, incognito: boolean) =>
  reloginKey(siteOf(origin) ?? origin, incognito);

/** Whether a login that runs `steps` from the first types an authenticator app's code alone there. */
export const startsWithCode = ([first]: readonly LoginStep[]): boolean =>
  first?.kind === "fill" && first.fields.every((field) => field.slot === TOTP_HANDLER_SLOT);

/**
 * The kind of code the login's page asked for when it started there: that of its handler, or
 * `step-totp` where its first step types an authenticator app's code alone. Such a page is the
 * same to the person, and has no step before it either. Undefined for any other login, and for
 * one that came there by its click on a list of accounts.
 */
export function startedAtCode(
  recipe: LoginRecipe,
  metadata: LoginAttemptMetadata,
): "sent-code" | "totp" | "step-totp" | undefined {
  if (metadata.startHandler !== undefined) {
    const kind = recipe.handlers?.[metadata.startHandler]?.kind;
    return kind === "sent-code" || kind === "totp" ? kind : undefined;
  }
  if (metadata.startStep !== undefined || clicksList(metadata)) return undefined;
  const first = attemptPlan(recipe, metadata)?.[0];
  return first?.handler === undefined && startsWithCode(first ? [first.step] : [])
    ? "step-totp"
    : undefined;
}

/**
 * Whether another login started at a code page of the origin's site, or typed its code on
 * another origin of it, a short time ago.
 */
export function codeStartsHeld(rt: Runtime, origin: string, incognito: boolean): boolean {
  const held = rt.codeStarts.get(keyOf(origin, incognito));
  const age = held ? Date.now() - held.at : -1;
  // A clock set back drops the hold rather than keeping it longer.
  return age >= 0 && age < CODE_START_HOLD_MS;
}

/**
 * Whether the person asked for the tab's next login in the popup: no hold stops it. The
 * account the page itself shows (`site`) is Pateat's own pick, not the person's.
 */
export function askedByPerson(rt: Runtime, tabId: number, manual: boolean): boolean {
  const pick = personPick(rt, tabId);
  return manual || (pick !== undefined && pick.attemptId === undefined);
}

/**
 * Holds the site of a login that starts at a code page, or types its code on another origin
 * of the site, in every tab of its session. Answers once the hold was given to be stored.
 */
export function holdCodeStarts(
  rt: Runtime,
  { id, account }: Pick<LoginAttemptMetadata, "id" | "account">,
  incognito: boolean,
  /** The login typed its code on another origin of the site: only its start counts. */
  moved = false,
): Promise<void> {
  const key = keyOf(account.origin, incognito);
  const before = rt.codeStarts.get(key);
  const again = codeStartsHeld(rt, account.origin, incognito);
  rt.codeStarts.delete(key);
  rt.codeStarts.set(key, {
    site: siteOf(account.origin) ?? account.origin,
    incognito,
    attemptId: id,
    at: Date.now(),
    ...(again ? { again: true as const } : {}),
    // One that started at a code page before keeps what its end does.
    ...(moved && before?.attemptId !== id ? { moved: true as const } : {}),
  });
  for (const oldest of rt.codeStarts.keys()) {
    if (rt.codeStarts.size <= 256) break;
    rt.codeStarts.delete(oldest);
  }
  return quietly(rt, () => saveSession(rt));
}

/** The site's hold as it is, for {@link undoCodeStart}. */
export const codeStartOf = (rt: Runtime, origin: string, incognito: boolean) =>
  rt.codeStarts.get(keyOf(origin, incognito));

/**
 * Puts back the site's hold from before a login's own, `before`, once its page took nothing of
 * the code: nothing was typed, so nothing was refused, and the page's own recipe may type it.
 */
export function undoCodeStart(
  rt: Runtime,
  attemptId: string,
  before: ReturnType<typeof codeStartOf>,
): void {
  const [key] = holdOf(rt, attemptId) ?? [];
  if (key === undefined) return;
  if (before) rt.codeStarts.set(key, before);
  else rt.codeStarts.delete(key);
  void quietly(rt, () => saveSession(rt));
}

/**
 * Starts a hold's time again, once, for a login that left its page to the person and for one
 * that ended, signed in included: a site that asks a signed-in person for a code looks
 * signed in all the while, so a refused code could read as a sign-in and be submitted again.
 * Called with every report of a login, so with each way it ends.
 */
export function codeStartEnded(rt: Runtime, login: LoginAttemptMetadata): void {
  const [key, held] = holdOf(rt, login.id) ?? [];
  if (key === undefined || !held || held.moved) return;
  const left = terminal(login) ? "ended" : login.watch ? "watched" : undefined;
  if (!left || held.left === "ended" || held.left === left) return;
  rt.codeStarts.set(key, { ...held, left, at: Date.now() });
  void quietly(rt, () => saveSession(rt));
}

/**
 * Drops the hold of a login that ended while it still waited for its first code: nothing
 * was submitted, so no code was refused, and the tab's next page may start again as after
 * any such login (ADR 0092 amendment of 2026-12-24). A login that submitted another code
 * before keeps it, and so does one the person asked for while the site was held. The caller
 * saves the session.
 */
export function dropCodeStart(
  rt: Runtime,
  { id, submissions }: Pick<LoginAttemptMetadata, "id" | "submissions">,
): void {
  if (submissions > 0) return;
  const [key, held] = holdOf(rt, id) ?? [];
  if (key !== undefined && !held?.again) rt.codeStarts.delete(key);
}

/**
 * Drops the hold of a login whose first step would type the code alone and whose page took
 * nothing of it, as one that shows an amount: that is read only there, after the start, and no
 * code was refused. A hold from before the login stays.
 */
export function codeNotTyped(rt: Runtime, recipe: LoginRecipe, login: LoginAttemptMetadata): void {
  if (startedAtCode(recipe, login) !== "step-totp" || login.stepIndex > 0) return;
  const [key, held] = holdOf(rt, login.id) ?? [];
  if (key === undefined || held?.again) return;
  rt.codeStarts.delete(key);
  void quietly(rt, () => saveSession(rt));
}

const holdOf = (rt: Runtime, attemptId: string) =>
  [...rt.codeStarts].find(([, held]) => held.attemptId === attemptId);
