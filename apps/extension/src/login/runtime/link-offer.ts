import {
  addLinkSender,
  linkSenderSchema,
  MAX_SETTINGS_DOCUMENT_BYTES,
  settingsDocumentBytes,
  type CodeWaitCandidate,
} from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import * as v from "valibot";
import { browser } from "wxt/browser";
import type { CodeWaitResult } from "../../service/code-waits";
import { exportedSettings } from "../../service/settings-sync";
import type { LinkOfferOpenRequest, LinkOfferOpenResponse } from "../code-wait-wire";
import { noteSigningIn } from "./credential-sent";
import {
  linkFits,
  recipientOf,
  scopedRun,
  tabOnPage,
  urlOnPage,
  type SentLinkScope,
} from "./link-scope";
import { reportWait, type SentCodeWait } from "./sent-code";
import { awaitCodeAfterLink } from "./sent-code-register";
import {
  dropLinkOffer,
  givenNotice,
  noticeSentCode,
  sentCodeWaits,
  showSentCode,
} from "./sent-code-shown";
import { fromOperator } from "./site-operator";
import type { Runtime } from "./state";

// A sign-in link to the login's site in mail of another domain (ADR 0092 amendment of
// 2026-12-24): the service gives it to the login's wait as a candidate, and nothing opens it
// but the person's press in the popup, which names the mail's whole authenticated domain, unless
// the sign-in page's own terms links name that domain as the site's operator (ADR 0092 amendment
// of 2026-12-25, `site-operator.ts`): that link is opened at once, after the same checks. The
// offer lives in the worker's memory alone and goes when the login, its page or its wait does,
// when the service withdraws it, and when a link the service matched comes. A press opens it
// once, in the login's own tab.

/**
 * The link offered to the person, and the page it may be opened on; `id` is this offer's
 * alone, so a press names the very link the popup showed.
 */
export type LinkOffer = {
  id: string;
  candidate: CodeWaitCandidate;
  scope: SentLinkScope;
  /** Opened without asking (`fromOperator`), so the popup never shows it. */
  unasked?: true;
};
/** A press whose link is being opened, by the offer the popup named. */
export type LinkOpening = {
  offer: string;
  answer: Promise<LinkOfferOpenResponse>;
};

/** Why a candidate is not offered, or a press opens nothing, as the log names it. */
type Refusal =
  | "ended"
  | "unwatched"
  | "unreadable"
  | "recipient-differs"
  | "recipient-unknown"
  | "recipient-unread";

/** A `login.code-wait` line about the offer, with codes and times only. */
function log(
  rt: Runtime,
  wait: SentCodeWait,
  scope: SentLinkScope,
  outcome: "offered" | "not-offered" | "withdrawn" | "opened" | "sender-saved" | "sender-not-saved",
  reason?: string,
): void {
  const run = rt.attempts.get(scope.tabId);
  if (!run || run.metadata.id !== scope.attemptId) return;
  reportWait(rt, run, outcome, {
    channel: "email",
    waitedMs: Math.max(0, Date.now() - wait.registeredAt),
    ...(reason ? { reason } : {}),
  });
}

/**
 * Holds the wait on the service until its code or link comes. A candidate that comes
 * meanwhile, or its withdrawal, changes what the person is offered (`offerLink`).
 */
export function holdSentCode(rt: Runtime, wait: SentCodeWait): Promise<CodeWaitResult> {
  return rt.codeWaits!.awaitCodeWait(wait.handle, {
    signal: wait.controller.signal,
    onCandidate: (candidate) => {
      const scope = wait.offer?.scope;
      dropLinkOffer(wait);
      showSentCode(rt, wait);
      if (scope) log(rt, wait, scope, "withdrawn", candidate ? "replaced" : "service");
      if (!candidate) return;
      wait.foreign = candidate;
      void offerLink(rt, wait);
    },
  });
}

/**
 * Why the link may not be opened in the scope's tab now, or undefined when it may. Stricter
 * than for a matched link: only the site itself is its host, and its recipient must be the
 * item's username, never one that cannot be compared.
 */
async function refusal(
  rt: Runtime,
  scope: SentLinkScope,
  candidate: CodeWaitCandidate,
): Promise<Refusal | undefined> {
  if (!scopedRun(rt, scope)) return "unwatched";
  if (!linkFits(candidate.url, scope.site, [])) return "unreadable";
  const recipient = await recipientOf(rt, scope, candidate.recipient);
  if (recipient === "ended") return "ended";
  if (recipient !== "fits") return `recipient-${recipient}`;
  return (await tabOnPage(scope)) && scopedRun(rt, scope) ? undefined : "unwatched";
}

/**
 * Offers the wait's candidate in the popup and on the badge, once its login is watched on
 * the page that says a link was sent (`scope`), or opens it at once when it came in the site's
 * operator's mail (`fromOperator`). One that may not be opened is dropped without
 * a word to the person, as fumi notifies them of the mail itself.
 */
export async function offerLink(rt: Runtime, wait: SentCodeWait): Promise<void> {
  const { foreign: candidate, scope } = wait;
  if (!candidate || !scope || !sentCodeWaits(wait)) return;
  const refused = await refusal(rt, scope, candidate).catch(() => "ended" as const);
  if (wait.foreign !== candidate || !sentCodeWaits(wait)) return;
  if (refused !== undefined) {
    dropLinkOffer(wait);
    log(rt, wait, scope, "not-offered", refused);
    return;
  }
  if (fromOperator(wait, candidate.domain)) {
    wait.offer = { id: newId(), candidate, scope, unasked: true };
    await open(rt, wait, wait.offer, "via-operator");
    return;
  }
  wait.offer = { id: newId(), candidate, scope };
  showSentCode(rt, wait);
  log(rt, wait, scope, "offered");
}

/**
 * Takes the offer off once its tab shows another page than the link's: another document
 * (`documentId`) or another path (`url`), or is gone, as one Chrome replaced (`now` absent).
 */
export function linkOfferMoved(
  rt: Runtime,
  tabId: number,
  now?: { documentId?: string; url?: string },
): void {
  for (const wait of rt.sentCodes.values()) {
    const { scope } = wait;
    if (!wait.foreign || scope?.tabId !== tabId) continue;
    if (
      now &&
      (now.documentId === undefined || now.documentId === scope.documentId) &&
      (now.url === undefined || urlOnPage(now.url, scope))
    )
      continue;
    const offered = wait.offer !== undefined;
    dropLinkOffer(wait);
    if (!offered) continue;
    showSentCode(rt, wait);
    log(rt, wait, scope, "withdrawn", "unwatched");
  }
}

const nothing = { ok: false, reason: "no-offer" } as const;

/**
 * The person's press on the offer the popup shows: opens the link once in the login's tab.
 * A second press while it opens gets the same answer. A press on an offer that is gone or was
 * replaced by a newer link, or that names another sender or site than the offer's, opens
 * nothing.
 */
export async function openLinkOffer(
  rt: Runtime,
  request: Pick<LinkOfferOpenRequest, "tabId" | "offer" | "sender" | "site" | "always">,
): Promise<LinkOfferOpenResponse> {
  const run = rt.attempts.get(request.tabId);
  const wait = run && rt.sentCodes.get(run.metadata.id);
  if (!wait) return nothing;
  if (wait.opening?.offer === request.offer) return wait.opening.answer;
  const { offer } = wait;
  if (
    !offer ||
    offer.unasked ||
    !sentCodeWaits(wait) ||
    offer.id !== request.offer ||
    offer.candidate.domain !== request.sender ||
    offer.scope.site !== request.site
  )
    return nothing;
  const answer = open(rt, wait, offer, "via-asked", request.always).finally(() => {
    if (wait.opening?.answer === answer) delete wait.opening;
  });
  wait.opening = { offer: offer.id, answer };
  return answer;
}

async function open(
  rt: Runtime,
  wait: SentCodeWait,
  offer: LinkOffer,
  via: "via-asked" | "via-operator",
  always = false,
): Promise<LinkOfferOpenResponse> {
  const { scope, candidate } = offer;
  const { url, domain } = candidate;
  // Checked again right before it opens: the page, the login and the account may have changed since.
  const refused = await refusal(rt, scope, candidate).catch(() => "ended" as const);
  // Nothing is awaited from here to the tab's update, so a link the service matched
  // meanwhile, a withdrawal, a Stop or the login's end always wins over the press.
  if (wait.offer !== offer || !sentCodeWaits(wait)) return nothing;
  dropLinkOffer(wait);
  if (refused !== undefined) {
    showSentCode(rt, wait);
    log(rt, wait, scope, "withdrawn", refused);
    return nothing;
  }
  wait.delivered = true;
  wait.came = "email";
  showSentCode(rt, wait, false);
  noteSigningIn(rt, scope.attemptId, [scope.origin]);
  const opened = await browser.tabs
    .update(scope.tabId, { url })
    .then(() => true)
    .catch(() => false);
  // The wait has no more use: it is removed at once, so the service claims no later mail for
  // it. One it had given the wait meanwhile is told, as fumi does not notify it.
  wait.removed = true;
  wait.controller.abort();
  const gone = rt.codeWaits
    ?.removeCodeWait(wait.handle)
    .then((given) => {
      if (given) noticeSentCode(rt, wait, givenNotice(wait));
      return undefined;
    })
    .catch(() => undefined);
  if (!opened) {
    log(rt, wait, scope, "withdrawn", "update-failed");
    return nothing;
  }
  log(rt, wait, scope, "opened", via);
  // Not beside the wait just removed: a code that fits two is given to neither.
  void Promise.resolve(gone).then(() => {
    const run = rt.attempts.get(scope.tabId);
    return run?.metadata.id === scope.attemptId ? awaitCodeAfterLink(rt, run) : undefined;
  });
  if (!always) return { ok: true };
  const failed = await saveLinkSender(rt, scope.site, domain);
  log(rt, wait, scope, failed === undefined ? "sender-saved" : "sender-not-saved", failed);
  return { ok: true, saved: failed === undefined };
}

/**
 * Adds the domain to the owner's synced `linkSenders` for the site, or says why it could not
 * as a code: the link just opened stays open either way.
 */
async function saveLinkSender(
  rt: Runtime,
  site: string,
  domain: string,
): Promise<string | undefined> {
  const entry = v.safeParse(linkSenderSchema, { site, domain, addedAt: new Date().toISOString() });
  if (!entry.success) return "sender-invalid";
  if (!rt.settings.update) return "no-settings";
  let refused: string | undefined;
  try {
    await rt.settings.update(undefined, "link-sender", (snapshot) => {
      const linkSenders = addLinkSender(snapshot.settings.linkSenders ?? [], entry.output);
      const settings = { ...snapshot.settings, linkSenders };
      if (settingsDocumentBytes(exportedSettings(settings)) > MAX_SETTINGS_DOCUMENT_BYTES) {
        refused = "settings-limit";
        throw new Error(refused);
      }
      return { ...snapshot, settings };
    });
    return undefined;
  } catch {
    return refused ?? "save-failed";
  }
}
