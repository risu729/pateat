import {
  recoverLoginAttempt,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
  type LoginDocument,
} from "@pateat/contracts";
import { browser } from "wxt/browser";
import { noteSignedIn, reportAttempt } from "./attempt";
import { siteWaitOver, watchOver } from "./attempt-state";
import { remember } from "./choice-save";
import { WATCH_MS } from "./constants";
import { noteMovedAccount } from "./moved-account";
import { answeredOutside } from "./moves";
import { endPickedPause } from "./pause";
import { countRelogin, signedInNow } from "./relogin";
import { keep } from "./session-store";
import type { Runtime } from "./state";
import type { Execution } from "./types";

/**
 * Ends the tab's top-level attempt `latest`, run by `run` if it still runs, on its
 * tab's move to the page of `moved`, completed when `signedIn` (ADR 0022). Returns
 * whether the record was stored.
 */
export async function endMove(
  rt: Runtime,
  { tabId, incognito }: { tabId: number; incognito: boolean },
  run: Execution | undefined,
  latest: LoginAttemptMetadata,
  moved: LoginDocument,
  signedIn: boolean,
  // A passkey answered for the login that its steps may not show (#1847).
  answered = answeredOutside(rt, tabId, latest),
): Promise<boolean> {
  const before = run?.metadata ?? recoverLoginAttempt(latest);
  // A login that did not sign in here ended when its wait for the site or its watch ran
  // out, if one did before this page showed; the time between counts for nothing (ADR
  // 0019, ADR 0022 amended 2026-11-03).
  const now = Date.now();
  const endedAt = signedIn
    ? now
    : (siteWaitOver(before, now) ??
      (watchOver(before, now) ? Math.min(now, before.watch!.since + WATCH_MS) : now));
  const ended = transitionLoginAttempt(
    before,
    {
      type: "NAVIGATED",
      document: moved,
      ...(signedIn ? { signedIn } : {}),
      ...(answered ? { answered } : {}),
    },
    endedAt,
  );
  noteMovedAccount(rt, before, ended, moved);
  return storeEnd(rt, { incognito, origin: moved.origin }, run, before, ended, { endedAt });
}

/**
 * Logs and stores `ended`, a login of `before` that ended on another page than the one its
 * execution `run` reads, if it still runs: the page its tab moved to, or the page of a tab
 * it opened (ADR 0022). `origin` is that page's. Returns whether the record was stored.
 */
export async function storeEnd(
  rt: Runtime,
  { incognito, origin }: { incognito: boolean; origin: string },
  run: Execution | undefined,
  before: LoginAttemptMetadata,
  ended: LoginAttemptMetadata,
  flags: { endedAt?: number; reason?: string },
): Promise<boolean> {
  const { tabId } = ended.document;
  noteSignedIn(rt, before, ended, origin);
  countRelogin(rt, before, ended, incognito);
  if (signedInNow(rt, before, ended)) void endPickedPause(rt, ended, run?.live);
  if (run) run.metadata = ended;
  rt.moveJudgements.delete(ended.id);
  if (rt.movedCodes.get(tabId)?.attemptId === ended.id) rt.movedCodes.delete(tabId);
  reportAttempt(rt, ended, run?.recipe, undefined, flags);
  try {
    await keep(rt, ended);
  } catch {
    return false;
  }
  if (ended.state === "authenticated" && run?.choice) await remember(rt, run);
  return true;
}

/** Has a document announce itself again, as one that was refused while a move was decided. */
export const announceAgain = (
  tabId: number,
  { frameId, documentId }: Pick<LoginDocument, "frameId" | "documentId">,
) =>
  void browser.tabs
    .sendMessage(tabId, { version: 1, type: "login.reconnect" }, { frameId, documentId })
    .catch(() => undefined);

/**
 * Has the frames of a moved login's new page that were refused while its top page decided the
 * move announce again, as a sign-in form of the new site in a frame then starts its own login.
 */
export function announceMovedFrames(rt: Runtime, tabId: number, attemptId: string): void {
  const refused = rt.movedFrames.get(tabId);
  if (refused?.attemptId !== attemptId) return;
  rt.movedFrames.delete(tabId);
  for (const frame of refused.frames) announceAgain(tabId, frame);
}
