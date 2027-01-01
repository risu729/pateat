import type { LoginAttemptMetadata } from "@pateat/contracts";
import { saveSession } from "./attempt";
import { forgetDetail, settleDetails } from "./detail-fill";
import { addAskFill } from "./relogin";
import { passwordBesideSso, passwordUsed } from "./methods";
import { choiceLoginRefused } from "./choice-refused";
import { ssoChild } from "./sso-state";
import { quietly } from "./session-store";
import { forgetRefusedPassword, noteRefusedPassword } from "./refused-passwords";
import { documentKey, recordKey } from "./steps";
import type { Runtime } from "./state";
import type { Execution } from "./types";

/** Whether a change of the login is the first sign of a failure it saw (`failureShown`). */
export const failedNow = (previous: LoginAttemptMetadata, next: LoginAttemptMetadata): boolean =>
  next.failureShown === true && previous.failureShown !== true;

/**
 * A login submitted its item's password: what an earlier failure kept of it ends, and only
 * another one keeps it again (ADR 0085 amendment of 2026-12-25).
 */
export function passwordSubmitted(
  rt: Runtime,
  metadata: LoginAttemptMetadata,
  operationId: string,
): void {
  passwordUsed(rt, metadata.id, metadata.handlers.length);
  const fill = rt.passwordFills.get(metadata.document.tabId);
  if (fill)
    fill.forgot = {
      operationId,
      entries: forgetRefusedPassword(metadata.account).catch(() => []),
    };
}

/** The page answered that it did not press the button: what was kept is kept on. */
export function passwordNotSubmitted(
  rt: Runtime,
  { metadata }: Execution,
  operationId: string,
): void {
  const fill = rt.passwordFills.get(metadata.document.tabId);
  // A later press, as of a code's button, sent no password.
  if (fill?.attemptId !== metadata.id || fill.forgot?.operationId !== operationId) return;
  const { entries: forgot } = fill.forgot;
  delete fill.forgot;
  void forgot
    .then((entries) => Promise.all(entries.map((entry) => noteRefusedPassword(entry))))
    .catch(() => undefined);
}

/**
 * Keeps the password of an item that also signs in with SSO from being submitted by itself
 * again after a failure shown (ADR 0085 amendment of 2026-12-25). A handler entered since the
 * password, as for a code, may be what the site refused instead. Nothing of a private window
 * is kept.
 */
function noteRefused(rt: Runtime, { metadata, live }: Execution): void {
  if (ssoChild(rt.sso, metadata) || live.incognito) return;
  const item = passwordBesideSso(rt, metadata.id, metadata.handlers.length);
  if (!item) return;
  const { origin, connectionId, itemId } = metadata.account;
  void noteRefusedPassword({ origin, connectionId, itemId, ...item }).catch(() => undefined);
}

/**
 * Marks what a failure shown changes at once, also a later one of the same login, as after
 * a handler it entered since, while the login itself goes on being watched
 * (ADR 0029 amendment of 2026-12-25). The tab and the origin's other tabs ask for an
 * account instead of submitting again, and the page that showed it is never filled again
 * (ADR 0021 D). The value of a detail it sent last is not used again (ADR 0061), and
 * nothing it fills is saved once the person finishes it, who may do so with another account
 * or value: `remember`, `settleBindingReview` and `change` check the mark for that. A login
 * in a frame asks in its frame (ADR 0086).
 */
export async function markFailure(rt: Runtime, run: Execution): Promise<void> {
  const { document } = run.live;
  run.failures = (run.failures ?? 0) + 1;
  choiceLoginRefused(rt, run.metadata.id, document, "failure-shown");
  rt.rejectedAsks.add(recordKey(document.tabId, document.origin));
  addAskFill(rt, documentKey(document));
  // Stored before the login's own record, so a restarted worker that knows of the failure
  // asks too. Without storage this worker still asks.
  await quietly(rt, () => saveSession(rt));
  // The tab asks by now, so the next page of it never waits for this.
  noteRefused(rt, run);
  // The refused value first, while the tab still keeps what this login filled without a
  // link, so that field is not filled unasked again.
  await forgetDetail(rt, run);
  await settleDetails(rt, run, false);
}
