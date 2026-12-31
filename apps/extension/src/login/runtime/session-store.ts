import { endHandoffChoice, ssoChild } from "./sso-state";
import { liftHandoffFence } from "./sso/handoff";
import { parseAttemptMetadata, type LoginAttemptMetadata } from "@pateat/contracts";
import { storage } from "wxt/utils/storage";
import { watchBirthDate } from "./birth-date-watch";
import { forgetConfirmProof, rememberConfirmAuthentication } from "./confirm-state";
import { recordKey } from "./steps";
import { terminal } from "./attempt-state";
import { dropMethods } from "./methods";
import { SITE_MOVE_MS, SITE_WAIT_MS, WATCH_MS } from "./constants";
import { reviewWindows } from "./login-windows";
import { sentCodeOver } from "./sent-code";
import { OPENED_JUDGED_KEY } from "./session-schemas";
import { forgetSeenMarkers } from "./seen-markers";
import type { Runtime } from "./state";

// Toolbar and session storage failures only lose the badge or a pick; never a login.
export const quietly = (_rt: Runtime, work: () => Promise<unknown>) =>
  Promise.try(work).then(
    () => undefined,
    () => undefined,
  );

export const scopes = (_rt: Runtime, keys: Set<string>) =>
  [...keys].map((key) => {
    const at = key.indexOf(" ");
    return { tabId: Number(key.slice(0, at)), origin: key.slice(at + 1) };
  });

export async function pause(rt: Runtime, at: "before-delivery" | "before-ack"): Promise<void> {
  if (import.meta.env.MODE !== "probe" || rt.vars.armed !== at) return;
  clearTimeout(rt.vars.armTimer);
  rt.vars.armed = undefined;
  rt.vars.checkpoint = at;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      rt.vars.releaseCheckpoint = undefined;
      rt.vars.checkpoint = undefined;
      reject(new Error("Synthetic checkpoint expired"));
    }, 5000);
    rt.vars.releaseCheckpoint = () => {
      clearTimeout(timer);
      rt.vars.checkpoint = undefined;
      rt.vars.releaseCheckpoint = undefined;
      resolve();
    };
  });
}

/**
 * Stores the record of a login that may have ended other than by a step's result (`change`,
 * which ends its wait itself), as on a page of another origin, and ends its wait for a code
 * sent to the person then (ADR 0092 amendment of 2026-12-25). `progressed` as `keepRecord`'s.
 */
export async function keep(
  rt: Runtime,
  metadata: LoginAttemptMetadata,
  progressed = true,
  authorize?: () => boolean,
): Promise<void> {
  if (authorize && !authorize()) return;
  sentCodeOver(rt, metadata);
  await keepRecord(rt, metadata, progressed, authorize);
}

/** Stores a record; `progressed` false keeps its time, as for a watch that ran out. */
export async function keepRecord(
  rt: Runtime,
  metadata: LoginAttemptMetadata,
  progressed = true,
  authorize?: () => boolean,
): Promise<void> {
  if (authorize && !authorize()) return;
  const key = recordKey(metadata.document.tabId, metadata.account.origin);
  const previous = rt.persisted.get(key);
  const next = parseAttemptMetadata({ ...metadata, changedAt: undefined });
  // Only the login's own progress counts as a change. A new page of its tab (another
  // `documentId`), a page sent to be judged, newer settings a watch took over or the
  // login's own times keep the time, so a tab left browsing the site after a login that
  // did not succeed stops holding it.
  const progress = (record: LoginAttemptMetadata) =>
    JSON.stringify({
      ...record,
      document: { ...record.document, documentId: undefined },
      judged: undefined,
      watch: undefined,
      policyRevision: undefined,
      changedAt: undefined,
      timing: undefined,
    });
  const unchanged =
    previous?.changedAt !== undefined && (!progressed || progress(previous) === progress(next));
  // Re-inserted, so the last record of a tab is the one it wrote last.
  rt.persisted.delete(key);
  rt.persisted.set(key, { ...next, changedAt: unchanged ? previous.changedAt : Date.now() });
  if (terminal(metadata)) noteOpenedJudged(rt, metadata.id, false);
  // A hand-off that ended, on any path, ends its method choice (#1847).
  if (metadata.ssoHandoff && terminal(metadata))
    endHandoffChoice(rt.sso, metadata.document.tabId, metadata.id);
  // A login of the tab signed in, the SSO flow's own included: its site's pages may hand
  // off again (#1847). The IdP's own login inside a flow does not count.
  if (metadata.state === "authenticated" && !ssoChild(rt.sso, metadata))
    liftHandoffFence(rt, metadata.document.tabId, [
      metadata.account.origin,
      metadata.document.origin,
    ]);
  // The site signed someone in, so a marker its pages showed before may have been true.
  if (metadata.state === "authenticated" && !metadata.unconfirmed)
    for (const { origin } of [metadata.account, metadata.document])
      forgetSeenMarkers(rt, origin, metadata.document.tabId);
  await write(rt);
  if (
    !ssoChild(rt.sso, metadata) &&
    (!authorize || authorize()) &&
    metadata.state === "authenticated" &&
    !metadata.unconfirmed &&
    (previous?.state !== "authenticated" || previous.unconfirmed)
  )
    // The login itself goes on without its proof: confirmation filling refuses instead.
    await rememberConfirmAuthentication(rt, metadata).catch(() => {
      rt.confirmFill.healthy = false;
    });
  watchBirthDate(rt, metadata.document.tabId);
}

/**
 * Keeps that a login sent a page of a tab it opened to the judge, or drops it, as once the
 * login ends (ADR 0022 amendment of 2026-12-26).
 */
export function noteOpenedJudged(rt: Runtime, attemptId: string, judged: boolean): void {
  if (rt.openedJudged.has(attemptId) === judged) return;
  if (judged) rt.openedJudged.add(attemptId);
  else rt.openedJudged.delete(attemptId);
  void quietly(rt, () => storage.setItem(OPENED_JUDGED_KEY, [...rt.openedJudged]));
}

/** Drops what is kept of a login until it ends: its record went, so it never ends. */
export function dropKept(rt: Runtime, attemptId: string): void {
  // It names no method (ADR 0055).
  dropMethods(rt, attemptId);
  noteOpenedJudged(rt, attemptId, false);
}

/** Releases one tab's record for one origin, as after a logout (ADR 0062). */
export async function forget(rt: Runtime, key: string): Promise<void> {
  const released = rt.persisted.get(key);
  rt.persisted.delete(key);
  if (released) {
    forgetConfirmProof(rt, released.document.tabId, released.account.origin);
    dropKept(rt, released.id);
  }
  await write(rt);
}

/** Throws `storage-failed`, a Pateat error code the log keeps (ADR 0019). */
export async function write(rt: Runtime): Promise<void> {
  reviewWindows(rt);
  rt.vars.storageQueue = rt.vars.storageQueue.then(async () => {
    if (!rt.vars.storageHealthy) throw new Error("storage-failed");
    // The records as they are when the write runs, so a write queued behind a closed
    // tab's release does not store its record again.
    await rt.attemptRecords.write([...rt.persisted.values()]);
    return undefined;
  });
  armSiteWait(rt);
  try {
    await rt.vars.storageQueue;
  } catch {
    rt.vars.storageHealthy = false;
    throw new Error("storage-failed");
  }
}

/**
 * Sets the site-wait alarm for the first stored login whose wait for the site or watch
 * runs out (ADR 0022, amended 2026-11-03), or clears it when none waits. One that already
 * ran out and still waits, as while the tab's running login or a page that asked for a
 * passkey decides it, is looked at again `SITE_MOVE_MS` later, Chrome's shortest alarm
 * delay. Tells `keepAwake` whether a login waits for the site or for the person's CAPTCHA
 * in the page (ADR 0029 amendment of 2026-12-26); a watch alone does not.
 */
export function armSiteWait(rt: Runtime, now = Date.now()): void {
  const schedule = rt.options.siteWait;
  if (!schedule) return;
  let when: number | undefined;
  let awake = false;
  for (const stored of rt.persisted.values()) {
    const run = rt.attempts.get(stored.document.tabId)?.metadata;
    const record = run?.id === stored.id ? run : stored;
    if (terminal(record)) continue;
    if (record.timing.pageSince !== undefined) awake = true;
    // The same persistent alarm also ends a watch whose page never announces again.
    for (const [since, duration] of [
      [record.timing.pageSince, SITE_WAIT_MS],
      [record.watch?.since, WATCH_MS],
      [record.signInFill ? record.fillSince : undefined, WATCH_MS],
    ] as const) {
      if (since === undefined) continue;
      // A clock set back before either wait began ends it too.
      const due = since <= now && since + duration > now ? since + duration : now + SITE_MOVE_MS;
      when = Math.min(when ?? due, due);
    }
  }
  // A login waiting in the page for the person's CAPTCHA reads nothing meanwhile.
  if (rt.vars.captchaWaits > 0) awake = true;
  if (awake !== rt.vars.siteWaitAwake) {
    rt.vars.siteWaitAwake = awake;
    rt.options.keepAwake?.(awake);
  }
  if (when === rt.vars.siteWaitAt) return;
  rt.vars.siteWaitAt = when;
  // A failed call is made again by the next write.
  void Promise.try(() => schedule(when)).catch(() => {
    if (rt.vars.siteWaitAt === when) rt.vars.siteWaitAt = Number.NaN;
  });
}
