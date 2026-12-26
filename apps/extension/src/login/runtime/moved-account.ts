import type { LoginAttemptMetadata, LoginDocument } from "@pateat/contracts";
import { RELOGIN_WINDOW_MS, SITE_MOVE_MS } from "./constants";
import { pickInUse } from "./hold";
import type { Runtime } from "./state";
import type { LiveDocument } from "./types";

// The account of a login whose tab moved to another site's page, for the login that starts on
// that page (ADR 0028 amendment of 2026-12-26).

/** How long after the move a document that asked in time may still start a login with it. */
const MOVED_PAGE_MS = 2 * 60_000;

/** The account a tab's last login used, and the origin it moved the tab to. */
export type MovedAccount = {
  attemptId: string;
  /** The origin of the page the tab moved to. */
  origin: string;
  connectionId: string;
  itemId: string;
  /** When the login's last step was sent. */
  at: number;
  /** The last document that asked for it in time. */
  documentId?: string;
};

/**
 * Remembers the account of a login that ended as its last step moved its tab to `moved`, in
 * memory only. Not that of a login that only fills, is part of an SSO sign-in, or was left to
 * the person before the move, as they may have gone there themselves. Nor, for a time after a
 * login of the tab started with such an account, that of a login whose account the person did
 * not pick: two sites that send the tab back and forth would be logged in to over and over.
 */
export function noteMovedAccount(
  rt: Runtime,
  before: LoginAttemptMetadata,
  ended: LoginAttemptMetadata,
  moved: LoginDocument,
): void {
  const { tabId } = moved;
  const step = rt.effects.get(tabId);
  const pick = rt.picked.get(tabId);
  const byPerson = pick?.attemptId === before.id && !pick.site;
  const taken = rt.accountsMoved.get(tabId);
  rt.movedAccounts.delete(tabId);
  if (
    ended.outcome !== "left-origin" ||
    moved.origin === before.account.origin ||
    before.document.frameId !== 0 ||
    before.fillOnly ||
    before.signInFill ||
    before.ssoChild !== undefined ||
    before.ssoHandoff ||
    before.settled === true ||
    before.state === "watching" ||
    step?.attemptId !== before.id ||
    (!byPerson && taken !== undefined && Date.now() - taken < RELOGIN_WINDOW_MS)
  )
    return;
  const { connectionId, itemId } = before.account;
  rt.movedAccounts.set(tabId, {
    attemptId: before.id,
    origin: moved.origin,
    connectionId,
    itemId,
    // A page may send a code by itself once it was typed, long after the click before it.
    at: Math.max(step.at, step.code ?? 0),
  });
}

/**
 * The one of `candidates` that the tab's login used when its step moved the tab to this page's
 * origin at most `SITE_MOVE_MS` ago, or `MOVED_PAGE_MS` for a document that asked by then, whose
 * form may not be ready or whose code page may be learned first. None while the pick of another
 * login of the tab is in use, or once the person picked an account there.
 */
export function movedAccount<T extends { connectionId: string; itemId: string }>(
  rt: Runtime,
  { document }: LiveDocument,
  candidates: readonly T[],
): T | undefined {
  const { tabId, documentId, frameId, origin } = document;
  const moved = rt.movedAccounts.get(tabId);
  if (!moved || moved.origin !== origin || frameId !== 0) return undefined;
  const pick = pickInUse(rt, tabId)?.attemptId;
  if (pick !== undefined && pick !== moved.attemptId) return undefined;
  const age = Date.now() - moved.at;
  if (age > (moved.documentId === documentId ? MOVED_PAGE_MS : SITE_MOVE_MS)) return undefined;
  const found = candidates.find(
    ({ connectionId, itemId }) => connectionId === moved.connectionId && itemId === moved.itemId,
  );
  if (found) moved.documentId = documentId;
  return found;
}

/**
 * Forgets the account of the login that moved the tab to `document`, once that document asked
 * for it. Whether there was one.
 */
export function forgetMovedAccount(
  rt: Runtime,
  { tabId, documentId }: Pick<LoginDocument, "tabId" | "documentId">,
): boolean {
  return rt.movedAccounts.get(tabId)?.documentId === documentId && rt.movedAccounts.delete(tabId);
}

/**
 * A new login `attemptId` starts in `document`. It uses up the account the last one handed on,
 * so a later one there, as after a logout, does not get it. `account` is that account when the
 * login took it: it is kept as the login's pick for its later pages, in place of one the ended
 * login still has. Whether the session changed.
 */
export function startMovedAccount(
  rt: Runtime,
  { tabId, documentId, origin }: LoginDocument,
  attemptId: string,
  account: { connectionId: string; itemId: string } | undefined,
): boolean {
  rt.movedAccounts.delete(tabId);
  if (!account) return false;
  const { connectionId, itemId } = account;
  rt.accountsMoved.set(tabId, Date.now());
  rt.picked.set(tabId, {
    ...{ tabId, origin, documentId, connectionId, itemId, attemptId },
    ...{ makeDefault: false, waitedMs: 0, site: true },
  });
  return true;
}
