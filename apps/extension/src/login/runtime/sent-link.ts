import { opensLinksFrom } from "@pateat/contracts";
import { registrableSite } from "@pateat/contracts/site";
import { browser } from "wxt/browser";
import { learnedCodeWaitSenders, type CodeWaitResult } from "../../service/code-waits";
import { noteSigningIn } from "./credential-sent";
import { holdSentCode, offerLink } from "./link-offer";
import { linkFits, recipientOf, scopedRun, tabOnPage, type SentLinkScope } from "./link-scope";
import { answered, forgetResult, reportWait, type SentCodeWait } from "./sent-code";
import { awaitCodeAfterLink, registerSentCode, widenLinkWait } from "./sent-code-register";
import { noticeSentCode, showSentCode, unusedNotice } from "./sent-code-shown";
import type { CodeNoticeReason } from "../code-wait-wire";
import type { Execution } from "./types";
import type { Runtime } from "./state";

// A sign-in link sent to the person by email (ADR 0092, delivery 8): after the `sent`
// route's press, a page that says a link was sent (a `link` handler's page) is left to
// the person as `challenge`, watched, while the login's wait brings the link. The link is
// opened in the login's own tab, with `chrome.tabs.update`, and only while that tab still
// shows the same document of the link's page on the same site; nothing is pressed on the
// page it opens, which the watched login reads as after any move (ADR 0029). The link is
// never logged, never opened in another tab, opened at most once and blanked after use. A
// link from another domain's mail is `link-offer.ts`'s.

/** Why a link that came was not opened, as the popup's notice names it. */
type Refusal = Extract<
  CodeNoticeReason,
  | "recipient-differs"
  | "recipient-unread"
  | "recipient-unknown"
  | "sender-removed"
  | "unreadable"
  | "unwatched"
  | "ended"
>;

/**
 * Why the link may not be opened now, or undefined when it may: the login ended or left the
 * link page, the link is not of the site, or it was sent to another address than the item's
 * username. A link of a sender the person chose to always open (`chosen`) is checked as
 * strictly as one they are asked about: a host of the site itself, and that username.
 */
async function refusal(
  rt: Runtime,
  scope: SentLinkScope,
  result: Exclude<CodeWaitResult, { status: unknown }>,
  url: string,
): Promise<Refusal | undefined> {
  const run = scopedRun(rt, scope);
  if (!run) return "unwatched";
  // Only a link of mail the service matched by its site or a learned sender is opened: the
  // model check gives a code alone, so a link through it is refused as not the site's.
  // A link of a sender the person chose to always open is its own step's, whatever the code
  // beside it met (ADR 0092 amendment of 2026-12-24).
  const chosen = result.kind !== "code" && result.chosen === true;
  if (result.via === "model" && !chosen) return "unreadable";
  const settings = await rt.settings
    .handle({ version: 1, type: "settings.get" })
    .catch(() => undefined);
  const senders = settings?.ok ? settings.snapshot.settings : undefined;
  // The choice is read again: a sender taken off the list meanwhile opens nothing.
  if (chosen && !opensLinksFrom(senders?.linkSenders, scope.site, result.sender ?? null))
    return "sender-removed";
  const learned = chosen ? [] : learnedCodeWaitSenders(senders?.codeSenders, scope.site).email;
  if (!linkFits(url, scope.site, learned)) return "unreadable";
  const recipient = await recipientOf(rt, scope, result.recipient);
  if (recipient === "ended") return "ended";
  // An address that a remote vault did not give leaves the link closed.
  if (recipient === "unread") return "recipient-unread";
  if (recipient === "differs") return "recipient-differs";
  // A link that no one was asked about is opened only when it was surely sent to the account.
  if (chosen && recipient !== "fits") return "recipient-unknown";
  if (scopedRun(rt, scope) !== run || !(await tabOnPage(scope))) return "unwatched";
  return scopedRun(rt, scope) === run ? undefined : "unwatched";
}

/** The waits whose link is held for now, so a link page entered again opens it once. */
const holding = new WeakSet<SentCodeWait>();

/**
 * Holds the wait until its link comes, then opens it in the login's tab once
 * (`refusal`); a link not opened, or a source the service claimed and did not give, is told
 * in the popup, as fumi does not notify a claimed source.
 */
async function holdSentLink(rt: Runtime, wait: SentCodeWait, scope: SentLinkScope) {
  if (!rt.codeWaits || wait.ended || wait.delivered || holding.has(wait)) return;
  holding.add(wait);
  wait.scope = scope;
  // One that came before the login reached this page is offered now.
  void offerLink(rt, wait);
  const held = wait.result ?? holdSentCode(rt, wait);
  wait.result = held;
  const result = await held;
  // The login went on to a page that asks for a code, whose fill reads the answer
  // (`registerSentCode`).
  if (!wait.link) {
    if (wait.result === held) answered(rt, wait, result);
    return;
  }
  // A code sent by SMS is of a page after the link, which the person opened elsewhere: it is
  // kept until that page shows here (ADR 0092 amendment of 2026-12-25).
  if (
    !("status" in result) &&
    result.kind === "any" &&
    result.url === null &&
    result.channel === "sms" &&
    wait.result === held
  ) {
    answered(rt, wait, result);
    wait.kept = true;
    showSentCode(rt, wait);
    return;
  }
  if (wait.result === held) delete wait.result;
  wait.arrived = true;
  showSentCode(rt, wait, false);
  // The person opened the link they were asked about, and the wait ended with that.
  if (wait.removed && "status" in result) return;
  const waitedMs = Math.max(0, Date.now() - wait.registeredAt);
  const log = (outcome: "opened" | "ended", reason?: string) =>
    reportLink(rt, scope, outcome, { waitedMs, ...(reason ? { reason } : {}) });
  if ("status" in result) {
    noticeSentCode(rt, wait, unusedNotice(wait, result, wait.stopped ? "stopped" : "ended"));
    log("ended", result.status === "failed" ? result.error : result.status);
    return;
  }
  wait.opened = true;
  // The page asks for the link alone, also where it takes a code: that code is one the opened
  // link shows, so a mailed code without a link is never typed there (ADR 0092 amendment of
  // 2026-12-24).
  const url = result.kind === "link" ? result.url : result.kind === "any" ? result.url : null;
  if (url === null || wait.delivered || wait.stopped) {
    noticeSentCode(
      rt,
      wait,
      unusedNotice(wait, result, wait.stopped ? "stopped" : url === null ? "unreadable" : "ended"),
    );
    forgetResult(result);
    log("ended", url === null ? "unreadable" : "delivered");
    return;
  }
  const refused = await refusal(rt, scope, result, url).catch(() => "ended" as const);
  if (refused !== undefined || wait.stopped || wait.delivered) {
    noticeSentCode(rt, wait, unusedNotice(wait, result, wait.stopped ? "stopped" : refused));
    forgetResult(result);
    log("ended", wait.stopped ? "stopped" : refused);
    return;
  }
  // Opened once, in the login's own tab: the page it opens is read as after any move.
  wait.delivered = true;
  wait.came = result.channel;
  noteSigningIn(rt, scope.attemptId, [scope.origin]);
  const opened = await browser.tabs
    .update(scope.tabId, { url })
    .then(() => true)
    .catch(() => false);
  const via = result.kind !== "code" && result.chosen ? "chosen" : result.via;
  forgetResult(result);
  if (!opened) noticeSentCode(rt, wait, unusedNotice(wait, result, "unwatched"));
  log(opened ? "opened" : "ended", opened ? `via-${via}` : "update-failed");
  const run = rt.attempts.get(scope.tabId);
  if (opened && run?.metadata.id === scope.attemptId) await awaitCodeAfterLink(rt, run);
}

/**
 * The page that says a link was sent went on, by a change of its document (`changed`) or to
 * another path, to one that may ask for a code: the login's wait takes that too from now on
 * (`widenLinkWait`), and is held as before.
 */
export async function widenSentLink(rt: Runtime, run: Execution, changed: boolean): Promise<void> {
  const wait = rt.sentCodes.get(run.metadata.id);
  if (!wait?.scope) return;
  if (changed) wait.beyond = true;
  const { scope } = wait;
  const wide = await widenLinkWait(rt, run);
  if (wide) void holdSentLink(rt, wide, scope);
}

/** A `login.code-wait` line about the link, with codes and times only. */
function reportLink(
  rt: Runtime,
  scope: SentLinkScope,
  outcome: "link" | "opened" | "ended",
  detail: { reason?: string; waitedMs?: number },
) {
  const run = rt.attempts.get(scope.tabId);
  if (!run || run.metadata.id !== scope.attemptId) return;
  reportWait(rt, run, outcome, { channel: "email", ...detail });
}

/**
 * Enters a page that says a sign-in link was sent, after the `sent` route's press (ADR
 * 0092, delivery 8): with the login's wait for a link, registered before the press or now,
 * the login ends `challenge` and is watched on the page while the wait brings the link,
 * which is opened in its tab (`holdSentLink`). False, with nothing changed, when no wait can
 * bring a link: none could be registered, or the one registered before the press waits
 * for a code only; the caller then leaves the page to the person.
 */
export async function awaitSentLink(
  rt: Runtime,
  run: Execution,
  path: string,
  challenge: () => Promise<unknown>,
): Promise<boolean> {
  const wait = await registerSentCode(rt, run, true);
  if (!wait || wait.kind === "code" || wait.ended || wait.stopped) return false;
  const site = registrableSite(run.recipe.origin);
  const { document } = run.live;
  if (!site || document.frameId !== 0) return false;
  const scope: SentLinkScope = {
    attemptId: run.metadata.id,
    tabId: document.tabId,
    documentId: document.documentId,
    origin: document.origin,
    path,
    site,
  };
  wait.link = true;
  showSentCode(rt, wait);
  reportLink(rt, scope, "link", {});
  await challenge();
  // A login that did not stay watched on the page, as one that ended, took its wait along.
  if (wait.ended || rt.sentCodes.get(scope.attemptId) !== wait) return true;
  void holdSentLink(rt, wait, scope);
  return true;
}
