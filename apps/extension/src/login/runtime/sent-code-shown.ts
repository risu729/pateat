import { registrableSite } from "@pateat/contracts/site";
import { CODE_WAIT_CLOCK_SLACK_MS, type CodeWaitResult } from "../../service/code-waits";
import type {
  CodeNotice,
  CodeNoticeReason,
  CodeWaitShown,
  CodeWaitShownKind,
  CodeWaitStopResponse,
} from "../code-wait-wire";
import { choiceCodeShown, endChoiceCode } from "./choice-code";
import type { SentCodeWait } from "./sent-code";
import { confirmCodeIn, endConfirmCode, isConfirmCode } from "./confirm-code-wait";
import type { Runtime } from "./state";

// What the person sees of a login's wait for a code sent to them (ADR 0092, delivery 7):
// the tab's badge and the popup's page section while it waits, the popup's stop of it, and
// a notice, once, of a code the service gave the wait that was not typed. Nothing here
// holds the code, its sender or its recipient; a sign-in link the person is asked about shows
// its sender's domain, its host and the site (ADR 0092 amendment of 2026-12-24).

/**
 * Whether the wait still waits for its code: none came yet (`arrived`, which also covers a
 * code the fill is about to type), and it was neither ended, stopped nor typed over. One whose
 * login knows no code page yet (`first`) is not shown.
 */
function waiting(wait: SentCodeWait): boolean {
  return (
    !wait.first && !wait.ended && !wait.arrived && !wait.delivered && !wait.stopped && !wait.typed
  );
}

/** Whether the wait still waits, and neither its end nor the clock slack after it passed. */
export const sentCodeWaits = (wait: SentCodeWait): boolean =>
  waiting(wait) && Date.now() <= wait.handle.expires + CODE_WAIT_CLOCK_SLACK_MS;

/**
 * Forgets the link of another domain the wait holds, offered or not (ADR 0092 amendment of
 * 2026-12-24): it is blanked, and nothing can open it any more.
 */
export function dropLinkOffer(wait: SentCodeWait): void {
  const { foreign } = wait;
  delete wait.offer;
  delete wait.foreign;
  if (!foreign) return;
  foreign.url = "";
  foreign.recipient = "";
}

/** The link the person is asked about, as the popup and the badge name it, never the link. */
function offerOf(wait: SentCodeWait): Pick<CodeWaitShown, "offer"> {
  if (!wait.offer || wait.offer.unasked) return {};
  const { id, candidate, scope } = wait.offer;
  const host = URL.parse(candidate.url)?.hostname;
  return host ? { offer: { id, host, site: scope.site, sender: candidate.domain } } : {};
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

/**
 * What the wait brings, as the person is told (ADR 0092, delivery 8): a link once its login
 * reached a page that says one was sent, or for a wait registered for one; either before
 * the `sent` route's next page is known; nothing for a code.
 */
function shownKind(
  wait: Pick<SentCodeWait, "kind" | "link">,
): { kind: CodeWaitShownKind } | Record<never, never> {
  if (wait.link || wait.kind === "link") return { kind: "link" };
  return wait.kind === "any" ? { kind: "any" } : {};
}

/** What the badge and the popup show of a wait that still waits. */
const shownOf = (wait: SentCodeWait): CodeWaitShown => ({
  channel: wait.channel,
  ...shownKind(wait),
  expires: wait.handle.expires,
  ...offerOf(wait),
  ...fillOf(wait),
});

/**
 * The fill a page after the login that may move money asks the person for (ADR 0035 amendment
 * of 2026-12-25), until they press it: `arrived` once the code came.
 */
function fillOf({ confirm }: SentCodeWait): Pick<CodeWaitShown, "fill"> {
  if (!confirm?.field?.money || confirm.field.approved) return {};
  return {
    fill: { id: confirm.field.fillId, ...(confirm.held ? { arrived: true as const } : {}) },
  };
}
/**
 * Whether the wait holds a code that came: until the person presses **Fill the code**, or
 * until the page after the login's mailed link asks for it (`kept`).
 */
const holds = (wait: SentCodeWait): boolean =>
  !wait.first &&
  !wait.ended &&
  (wait.confirm?.held !== undefined || (wait.kept === true && Date.now() < wait.handle.expires));

/** Whether the person sees the wait and can stop it: it waits, or holds a code that came. */
export const sentCodeOpen = (wait: SentCodeWait): boolean => sentCodeWaits(wait) || holds(wait);

/**
 * The tab's wait the person sees and stops: its running login's, or that of a page after a
 * login (`confirm`).
 */
function waitOf(rt: Runtime, tabId: number): SentCodeWait | undefined {
  const run = rt.attempts.get(tabId);
  return (run && rt.sentCodes.get(run.metadata.id)) ?? confirmCodeIn(rt, tabId);
}

/**
 * Shows the wait on its tab's badge while it waits, or takes it off (`shown` false), with any
 * link the person was asked about: a wait that no longer waits asks nothing.
 */
export function showSentCode(rt: Runtime, wait: SentCodeWait, shown = true): void {
  if (!shown) dropLinkOffer(wait);
  const tabId = tabOf(rt, wait);
  rt.badge.codeWait?.(
    tabId,
    shown && (waiting(wait) || holds(wait)) ? shownOf(wait) : choiceCodeShown(rt, tabId),
  );
}

/**
 * A notice's link mark, by what arrived (ADR 0092, delivery 8): a link, or for an `any`
 * wait's value a link alone, or a link and a code on the link page; else a code. Without
 * a value, as for a source the service claimed and did not give, by what the wait awaited:
 * a link once its login reached a page that says one was sent, or for a wait registered for
 * a link alone.
 */
function noticeKind(
  wait: Pick<SentCodeWait, "link"> & Partial<Pick<SentCodeWait, "kind">>,
  result?: Exclude<CodeWaitResult, { status: unknown }>,
): { kind: "link" | "choice" } | Record<never, never> {
  if (wait.kind === "choice") return { kind: "choice" };
  const link =
    result === undefined
      ? wait.link === true || wait.kind === "link"
      : result.kind === "any"
        ? result.url !== null && (result.value === null || wait.link === true)
        : result.kind === "link";
  return link ? { kind: "link" } : {};
}

/**
 * What the popup says of a wait's answer that was not typed, by `reason`, or undefined
 * when no code came: a code or link, worded by what arrived and by its own channel, or a
 * source the service claimed for the wait and did not give it (`spoiled`, `ambiguous`), or
 * a value its key does not open (`unreadable`), worded by the wait.
 */
export function unusedNotice(
  wait: Pick<SentCodeWait, "channel" | "link"> & Partial<Pick<SentCodeWait, "kind">>,
  result: CodeWaitResult,
  reason: CodeNoticeReason = "ended",
): CodeNotice | undefined {
  if (!("status" in result))
    return { channel: result.channel, ...noticeKind(wait, result), reason };
  const kind = noticeKind(wait);
  if (result.status === "spoiled" || result.status === "ambiguous")
    return { channel: wait.channel, ...kind, reason: result.status };
  if (result.status === "failed" && result.error === "unreadable")
    return { channel: wait.channel, ...kind, reason: "unreadable" };
  return undefined;
}

/**
 * What the popup says when the service, removing the wait, said it had given the wait a
 * code that nothing here read, as one that came while the person stopped the wait or typed,
 * or as its tab closed: the wait's channel, as the code's own is sealed.
 */
export function givenNotice(
  wait: Pick<SentCodeWait, "channel" | "stopped" | "typed" | "link" | "closed"> &
    Partial<Pick<SentCodeWait, "kind">>,
): CodeNotice {
  return {
    channel: wait.channel,
    ...noticeKind(wait),
    reason: wait.stopped ? "stopped" : wait.typed ? "typed" : wait.closed ? "closed" : "ended",
  };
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
  // A wait whose tab was closed, or whose page the login left to the person, says so,
  // whichever path told it (ADR 0092 amendments of 2026-12-18).
  const told =
    notice.reason === "ended" && (wait.closed || wait.left)
      ? { ...notice, reason: wait.closed ? ("closed" as const) : ("left" as const) }
      : notice;
  void rt.codeNotices.add(wait.site, told).catch(() => undefined);
}

/**
 * Removes the waits a stopped worker left on the service, whose keys lived in its memory, and
 * keeps a notice for each that was given a code meanwhile, as the end of a wait does
 * (`givenNotice`): nothing else would tell the person of it.
 */
export async function removeLeftoverCodes(rt: Runtime): Promise<void> {
  const given = (await rt.codeWaits?.removeLeftoverCodeWaits().catch(() => [])) ?? [];
  for (const { site, ...wait } of given)
    void rt.codeNotices.add(site, givenNotice(wait)).catch(() => undefined);
}

/**
 * The code the tab waits for, for the popup (ADR 0092): none once the held
 * request would have ended at the wait's expiry and its clock slack, as the badge, which
 * goes at the expiry, no longer shows it either.
 */
export function sentCodeShown(rt: Runtime, tabId: number): CodeWaitShown | undefined {
  const wait = waitOf(rt, tabId);
  return wait && sentCodeOpen(wait) ? shownOf(wait) : choiceCodeShown(rt, tabId);
}

/**
 * The notice of a code that came for the page's site and was not typed, given once: only
 * when the popup asked for the page it shows (`shownOrigin`) and that page is of the same
 * site as the tab's page now, so a notice is never taken by a read the popup drops.
 */
export async function sentCodeNotice(
  rt: Runtime,
  pageOrigin: string,
  shownOrigin: string | undefined,
): Promise<CodeNotice | undefined> {
  const site = registrableSite(pageOrigin);
  if (!site || !shownOrigin || registrableSite(shownOrigin) !== site) return undefined;
  return rt.codeNotices.take(site).catch(() => undefined);
}

/**
 * The popup stops the code the tab's login waits for (ADR 0092): the wait is removed on the
 * service at once, so no later source is claimed for it, and the held request ends. The
 * login's fill then reads `stopped` and ends `challenge`, leaving the code's page to the
 * person: at once while it holds the wait, else when it reaches that page. The wait of a page
 * after a login ends, also once it holds a code for the person's press, which is dropped.
 */
export function stopSentCode(rt: Runtime, tabId: number): CodeWaitStopResponse {
  const wait = waitOf(rt, tabId);
  if (!wait || !(waiting(wait) || holds(wait)))
    return endChoiceCode(rt, tabId, "stopped") ? { ok: true } : { ok: false, reason: "no-wait" };
  if (isConfirmCode(wait)) {
    wait.stopped = true;
    endConfirmCode(rt, wait, "stopped");
    return { ok: true };
  }
  wait.stopped = true;
  showSentCode(rt, wait, false);
  if (wait.kept) {
    // The code held for the page after the link is not typed: told once, as the wait's end.
    delete wait.kept;
    delete wait.result;
    noticeSentCode(rt, wait, wait.unread && { ...wait.unread, reason: "stopped" });
  }
  delete wait.candidate;
  delete wait.learn;
  wait.ended = true;
  wait.controller.abort();
  // A code the service gave the wait as the person stopped it is told, as fumi does not.
  void rt.codeWaits
    ?.removeCodeWait(wait.handle)
    .then((given) => {
      if (given) noticeSentCode(rt, wait, givenNotice(wait));
      return undefined;
    })
    .catch(() => undefined);
  return { ok: true };
}
