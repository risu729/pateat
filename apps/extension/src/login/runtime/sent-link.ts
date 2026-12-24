import { registrableSite } from "@pateat/contracts/site";
import { browser } from "wxt/browser";
import {
  learnedCodeWaitSenders,
  recipientFits,
  type CodeWaitResult,
} from "../../service/code-waits";
import { observedPath } from "../../observation/path";
import { loginUsernameFieldId, RemoteReadError } from "../vault";
import { readField } from "./field-read";
import { terminal } from "./attempt-state";
import { allowed } from "./plan-2";
import { forgetResult, registerSentCode, reportWait, type SentCodeWait } from "./sent-code";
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
// never logged, never opened in another tab, opened at most once and blanked after use.

/** Where the link may be opened: the login, its tab and the link page's document. */
export type SentLinkScope = {
  attemptId: string;
  tabId: number;
  documentId: string;
  origin: string;
  path: string;
  site: string;
};

/** Why a link that came was not opened, as the popup's notice names it. */
type Refusal = Extract<
  CodeNoticeReason,
  "recipient-differs" | "recipient-unread" | "unreadable" | "unwatched" | "ended"
>;

/**
 * The login, still the same one in the scope's tab, still watched on the link page's own
 * document, or undefined.
 */
function scopedRun(rt: Runtime, scope: SentLinkScope): Execution | undefined {
  const run = rt.attempts.get(scope.tabId);
  if (!run || run.metadata.id !== scope.attemptId || terminal(run.metadata)) return undefined;
  if (run.metadata.state !== "watching") return undefined;
  const { document } = run.live;
  return document.documentId === scope.documentId &&
    document.frameId === 0 &&
    document.tabId === scope.tabId &&
    document.origin === scope.origin
    ? run
    : undefined;
}

/** Whether the scope's tab still shows the link page's origin and path. */
async function tabOnPage(scope: SentLinkScope): Promise<boolean> {
  const tab = await browser.tabs.get(scope.tabId).catch(() => undefined);
  const shown = tab?.url === undefined ? undefined : URL.parse(tab.url);
  return (
    shown !== undefined &&
    shown !== null &&
    shown.origin === scope.origin &&
    // The scope's path is the handler's, as observed (ADR 0039): a token segment of the
    // page's own path, as `/login/check-email/<uuid>`, reads as one there.
    observedPath(shown.pathname) === scope.path &&
    registrableSite(shown.origin) === scope.site
  );
}

/**
 * Whether the link may sign in to the scope's site: an https URL without user info whose
 * host has the site, or a learned email sender itself, as its registrable domain, as the
 * service matched it (ADR 0092, Matching). Checked again here, as the service is not the
 * only safeguard.
 */
export function linkFits(url: string, site: string, learned: readonly string[]): boolean {
  const parsed = URL.parse(url);
  if (!parsed || parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "")
    return false;
  const found = registrableSite(parsed.origin);
  if (!found) return false;
  return (
    found === site || learned.some((sender) => sender.toLowerCase().replace(/\.$/u, "") === found)
  );
}

/**
 * Why the link may not be opened now, or undefined when it may: the login ended or left the
 * link page, the link is not of the site, or it was sent to another address than the item's
 * username. The username is read from the vault only now, and dropped at once.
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
  if (result.via === "model") return "unreadable";
  const settings = await rt.settings
    .handle({ version: 1, type: "settings.get" })
    .catch(() => undefined);
  const learned = settings?.ok
    ? learnedCodeWaitSenders(settings.snapshot.settings.codeSenders, scope.site).email
    : [];
  if (!linkFits(url, scope.site, learned)) return "unreadable";
  const authorized = await allowed(rt, run);
  if (!authorized || scopedRun(rt, scope) !== run) return "ended";
  const fieldId = loginUsernameFieldId(authorized.connection, run.metadata.account.itemId);
  let unread = false;
  let username = fieldId
    ? await readField(rt, run, {
        account: run.metadata.account,
        connection: authorized.connection,
        fieldId,
      }).catch((error: unknown) => {
        unread = error instanceof RemoteReadError;
        return undefined;
      })
    : undefined;
  // An address that a remote vault did not give leaves the link closed.
  if (unread) return "recipient-unread";
  const fits = username ? recipientFits(result.recipient, username) : "unknown";
  username = "";
  if (fits === "differs") return "recipient-differs";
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
  const held =
    wait.result ?? rt.codeWaits.awaitCodeWait(wait.handle, { signal: wait.controller.signal });
  wait.result = held;
  const result = await held;
  if (wait.result === held) delete wait.result;
  wait.arrived = true;
  showSentCode(rt, wait, false);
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
  const opened = await browser.tabs
    .update(scope.tabId, { url })
    .then(() => true)
    .catch(() => false);
  forgetResult(result);
  if (!opened) noticeSentCode(rt, wait, unusedNotice(wait, result, "unwatched"));
  log(opened ? "opened" : "ended", opened ? `via-${result.via}` : "update-failed");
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
  const wait = await registerSentCode(rt, run);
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
