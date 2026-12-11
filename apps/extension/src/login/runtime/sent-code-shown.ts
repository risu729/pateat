import { registrableSite } from "@pateat/contracts/site";
import type { CodeWaitResult } from "../../service/code-waits";
import type {
  CodeNotice,
  CodeNoticeReason,
  CodeWaitShown,
  CodeWaitStopResponse,
} from "../code-wait-wire";
import type { SentCodeWait } from "./sent-code";
import type { Runtime } from "./state";

// What the person sees of a login's wait for a code sent to them (ADR 0092, delivery 7):
// the tab's badge and the popup's page section while it waits, the popup's stop of it, and
// a notice, once, of a code the service gave the wait that was not typed. Nothing here
// holds the code, its sender or its recipient.

/** Whether the wait still waits for its code. */
function waiting(wait: SentCodeWait): boolean {
  return !wait.ended && !wait.delivered && !wait.stopped && !wait.typed;
}

/**
 * The tab the wait's login runs in now, as a tab Chrome replaced takes it on; else the
 * last one known.
 */
function tabOf(rt: Runtime, wait: SentCodeWait): number {
  for (const [tabId, run] of rt.attempts)
    if (rt.sentCodes.get(run.metadata.id) === wait) wait.tabId = tabId;
  return wait.tabId;
}

/** Shows the wait on its tab's badge while it waits, or takes it off (`shown` false). */
export function showSentCode(rt: Runtime, wait: SentCodeWait, shown = true): void {
  rt.badge.codeWait?.(
    tabOf(rt, wait),
    shown && waiting(wait) ? { channel: wait.channel, expires: wait.handle.expires } : undefined,
  );
}

/**
 * What the popup says of a wait's answer that was not typed, by `reason`, or undefined
 * when no code came: a code, or a source the service claimed for the wait and did not
 * give it (`spoiled`, `ambiguous`), or a value its key does not open (`unreadable`).
 * The channel is the code's own, else the wait's.
 */
export function unusedNotice(
  wait: Pick<SentCodeWait, "channel">,
  result: CodeWaitResult,
  reason: CodeNoticeReason = "ended",
): CodeNotice | undefined {
  if (!("status" in result)) return { channel: result.channel, reason };
  if (result.status === "spoiled" || result.status === "ambiguous")
    return { channel: wait.channel, reason: result.status };
  if (result.status === "failed" && result.error === "unreadable")
    return { channel: wait.channel, reason: "unreadable" };
  return undefined;
}

/**
 * Keeps the notice for the popup of the wait's site, once per wait: fumi does not notify
 * the person of a source the service claimed (ADR 0092).
 */
export function noticeSentCode(
  rt: Runtime,
  wait: SentCodeWait,
  notice: CodeNotice | undefined,
): void {
  delete wait.unread;
  if (!notice || wait.noticed || !wait.site) return;
  wait.noticed = true;
  void rt.codeNotices.add(wait.site, notice).catch(() => undefined);
}

/** The code the tab's running login waits for, for the popup (ADR 0092). */
export function sentCodeShown(rt: Runtime, tabId: number): CodeWaitShown | undefined {
  const run = rt.attempts.get(tabId);
  const wait = run && rt.sentCodes.get(run.metadata.id);
  return wait && waiting(wait)
    ? { channel: wait.channel, expires: wait.handle.expires }
    : undefined;
}

/** The notice of a code that came for the page's site and was not typed, given once. */
export async function sentCodeNotice(
  rt: Runtime,
  pageOrigin: string,
): Promise<CodeNotice | undefined> {
  const site = registrableSite(pageOrigin);
  return site ? rt.codeNotices.take(site).catch(() => undefined) : undefined;
}

/**
 * The popup stops the code the tab's login waits for (ADR 0092): the wait is removed on the
 * service at once, so no later source is claimed for it, and the held request ends. The
 * login's fill then reads `stopped` and ends `challenge`, leaving the code's page to the
 * person: at once while it holds the wait, else when it reaches that page.
 */
export function stopSentCode(rt: Runtime, tabId: number): CodeWaitStopResponse {
  const run = rt.attempts.get(tabId);
  const wait = run && rt.sentCodes.get(run.metadata.id);
  if (!wait || !waiting(wait)) return { ok: false, reason: "no-wait" };
  showSentCode(rt, wait, false);
  wait.stopped = true;
  delete wait.candidate;
  delete wait.learn;
  wait.ended = true;
  wait.controller.abort();
  void rt.codeWaits?.removeCodeWait(wait.handle);
  return { ok: true };
}
