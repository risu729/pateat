import type { LoginAttemptMetadata } from "@pateat/contracts";
import { saveSession } from "./attempt";
import { forgetDetail, settleDetails } from "./detail-fill";
import { addAskFill } from "./relogin";
import { quietly } from "./session-store";
import { documentKey, recordKey } from "./steps";
import type { Runtime } from "./state";
import type { Execution } from "./types";

/** Whether a change of the login is the first sign of a failure it saw (`failureShown`). */
export const failedNow = (previous: LoginAttemptMetadata, next: LoginAttemptMetadata): boolean =>
  next.failureShown === true && previous.failureShown !== true;

/**
 * Marks what a failure shown changes at once, also a later one of the same login, as after
 * a handler it entered since, while the login itself goes on being watched
 * (ADR 0029 amendment of 2026-12-25). The tab and the origin's other tabs ask for an
 * account instead of submitting again, and the page that showed it is never filled again
 * (ADR 0021 D). The links of the details it typed are not used again (ADR 0061), and
 * nothing it fills is saved once the person finishes it, who may do so with another account
 * or value: `remember`, `settleBindingReview` and `change` check the mark for that. A login
 * in a frame asks in its frame (ADR 0086).
 */
export async function markFailure(rt: Runtime, run: Execution): Promise<void> {
  const { document } = run.live;
  run.failures = (run.failures ?? 0) + 1;
  rt.rejectedAsks.add(recordKey(document.tabId, document.origin));
  addAskFill(rt, documentKey(document));
  // Stored before the login's own record, so a restarted worker that knows of the failure
  // asks too. Without storage this worker still asks.
  await quietly(rt, () => saveSession(rt));
  // The refused values first, while the tab still keeps what this login filled from
  // an only candidate, so that candidate is not filled unasked again.
  await forgetDetail(rt, run);
  await settleDetails(rt, run, false);
}
