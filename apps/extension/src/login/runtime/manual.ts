import { asPress, confirmBusyBesideShown, yieldShownFill } from "./confirm-state";
import { sameLoginDocument, type LoginAttemptMetadata } from "@pateat/contracts";
import { browser } from "wxt/browser";
import type { ManualOfferResponse, ManualStartRequest, ManualStartResponse } from "../manual-wire";
import { frameKey, recordKey, logCode, siteOf } from "./steps";
import { siteCandidates } from "./choice-save";
import { clearChoice } from "./choice";
import { manualHeldElsewhere, tabAttempt, recordFor } from "./hold";
import { terminal, passiveFillWaiting } from "./attempt-state";
import { forget } from "./session-store";
import { forgetSentCode } from "./sent-code";
import { sentCodeOpen } from "./sent-code-shown";
import { MANUAL_START_MS, endManual, manualTimedOut, type ManualStart } from "./manual-scope";
import { cancelSso, ssoWaiting } from "./sso/flow";
import { endConfirmPick } from "./confirm-pick-scope";
import { confirmFillPage, fillRefusal } from "./confirm-pick";
import { confirmFieldChoices } from "./confirm-field";
import { confirmRecipeOn } from "./generation-scope";
import { announceUnknownPage } from "./confirm-announce";
import { addressWaiting } from "./sent-route";
import type { LiveDocument } from "./types";
import type { Runtime } from "./state";

const preparing = (request: ManualStart | undefined) => request?.pick !== undefined;
const passiveRetryable = (rt: Runtime, live: LiveDocument, record: LoginAttemptMetadata) =>
  sameLoginDocument(record.document, live.document) &&
  (passiveFillWaiting(record, rt.attempts.get(live.document.tabId)) ||
    addressWaiting(record, rt.attempts.get(live.document.tabId))) &&
  !rt.continuations.has(record.id) &&
  rt.passkeyPages.get(live.document.tabId)?.attemptId !== record.id &&
  rt.movedCodes.get(live.document.tabId)?.attemptId !== record.id &&
  !rt.options.passkeyActive?.(live.document.documentId);
/**
 * A login watched after a `challenge` runs nothing: it only waits for the person, who may
 * start over with this or another account instead (ADR 0088 amendment of 2026-12-26), as
 * after a failure shown. One with a page or a passkey of its own to go on with is not
 * replaced, nor one whose wait for a mailed or texted code the person sees and can stop.
 */
const watchRetryable = (rt: Runtime, record: LoginAttemptMetadata) => {
  if (record.state !== "watching") return false;
  if (record.failureShown === true) return true;
  const { tabId } = record.document;
  const wait = rt.sentCodes.get(record.id);
  return (
    !(wait && sentCodeOpen(wait)) &&
    !rt.continuations.has(record.id) &&
    rt.passkeyPages.get(tabId)?.attemptId !== record.id &&
    rt.movedCodes.get(tabId)?.attemptId !== record.id
  );
};
/** Whether the login is the identity provider's own inside an SSO flow that still runs. */
const runsForSso = (rt: Runtime, record: LoginAttemptMetadata) => {
  const flow = rt.sso.flows.get(record.document.tabId);
  return flow?.ended === false && flow.childId === record.id;
};
const retryable = (rt: Runtime, live: LiveDocument, record: LoginAttemptMetadata) =>
  terminal(record) ||
  // The flow goes on with that login's result, so replacing it would end the flow (ADR 0026).
  (!runsForSso(rt, record) &&
    ((record.state === "reconciling" && record.settled === true) || watchRetryable(rt, record))) ||
  passiveRetryable(rt, live, record) ||
  // An SSO flow that only waits on its RP page is not active reconciliation (ADR 0026).
  ssoWaiting(rt, live, record);

/** A fingerprint carries no URL, and makes a same-document navigation invalidate an offer. */
export async function fingerprint(rt: Runtime, live: LiveDocument): Promise<string> {
  const top = rt.documents.get(frameKey({ tabId: live.document.tabId, frameId: 0 }));
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      live.document,
      live.url,
      live.path,
      live.topUrl,
      top?.document.documentId,
      top?.url,
    ]),
  );
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Why a popup request cannot use this page now: it changed, or lacks site access. */
export async function pageRefusal(rt: Runtime, live: LiveDocument): Promise<string | undefined> {
  if (rt.documents.get(frameKey(live.document)) !== live) return "page-changed";
  const tab = await browser.tabs.get(live.document.tabId).catch(() => undefined);
  if (!tab?.url || tab.url !== (live.topUrl ?? live.url)) return "page-changed";
  const urls = [live.url, ...(live.topUrl ? [live.topUrl] : [])];
  const admissions = await Promise.all(
    urls.map((url) => rt.sites?.admission(new URL(url)).catch(() => "settings-unavailable")),
  );
  const refusal = admissions.find((admission) => admission !== "admitted");
  if (admissions.some((admission) => admission !== "admitted")) return refusal ?? "no-site-access";
  const switching = await rt.accountPicks.switchFor(
    live.document.tabId,
    siteOf(live.document.origin),
    live.incognito === true,
  );
  if (switching) return "login-running";
  return rt.documents.get(frameKey(live.document)) === live ? undefined : "page-changed";
}

function attemptRefusal(rt: Runtime, live: LiveDocument): string | undefined {
  // A fill for the account the page shows gives way to the person's own start instead.
  if (confirmBusyBesideShown(rt, live.document.tabId)) return "login-running";
  const running = rt.attempts.get(live.document.tabId);
  if (
    rt.options.passkeyActive?.(live.document.documentId) ||
    (running?.running && !passiveRetryable(rt, live, running.metadata))
  )
    return "login-running";
  if (
    rt.switchesRunning.has(live.document.tabId) ||
    rt.accountPicks.switchingHere(live.document.tabId, siteOf(live.document.origin), live.incognito)
  )
    return "login-running";
  const record = tabAttempt(rt, live.document.tabId);
  if (
    record &&
    !terminal(record) &&
    (record.account.origin !== live.document.origin || !retryable(rt, live, record))
  )
    return "login-running";
  const own = recordFor(rt, live.document.tabId, live.document.origin);
  if (own && !retryable(rt, live, own)) return "login-running";
  return manualHeldElsewhere(rt, live.document.tabId, live.document.origin)
    ? "origin-busy"
    : undefined;
}

/**
 * Why the person may not start a login on the page now. A login that runs there comes first: its
 * page may have changed its address in place, and the reload that asks for would end it.
 */
async function startRefusal(rt: Runtime, live: LiveDocument): Promise<string | undefined> {
  const running = attemptRefusal(rt, live);
  if (running === "login-running") return running;
  return (await pageRefusal(rt, live)) ?? attemptRefusal(rt, live);
}

/** Lists only live, admitted documents and completely evaluated, eligible URI matches. */
export async function manualOffer(rt: Runtime, tabId: number): Promise<ManualOfferResponse> {
  await rt.vars.loaded;
  await rt.vars.sessionLoaded;
  const tab = await browser.tabs.get(tabId).catch(() => undefined);
  if (!tab?.url || !/^https?:/.test(tab.url)) return { ok: false, reason: "no-page" };
  const snapshot = await rt.settings
    .handle({ version: 1, type: "settings.get" })
    .catch(() => undefined);
  const request = rt.manualStarts.get(tabId);
  if (request?.pick && Date.now() >= request.expiresAt)
    endManual(rt, tabId, manualTimedOut(request), request);
  if (request?.pick && tab.url !== request.topUrl) endManual(rt, tabId, "page-changed", request);
  // The tab's latest **Fill** press: while it runs, nothing else is offered.
  const press = rt.confirmFill.picks.get(tabId);
  if (press?.active && Date.now() >= press.expiresAt) endConfirmPick(press, "blocked", "timed-out");
  if (press?.active && tab.url !== press.topUrl) endConfirmPick(press, "blocked", "page-changed");
  const pressed = press ? { fill: press.status } : {};
  if (request?.pick) return { ok: true, targets: [], status: request.status, ...pressed };
  if (press?.active) return { ok: true, targets: [], ...pressed };
  const targets: Extract<ManualOfferResponse, { ok: true }>["targets"] = [];
  let reason = snapshot?.ok ? undefined : "settings-unavailable";
  if (snapshot?.ok) {
    // A page a restarted worker does not know yet (ADR 0035, ADR 0085).
    const unknown = await announceUnknownPage(rt, tabId, tab.url);
    // The top page is first. A popup choice's frame follows it, before any other frames.
    const waiting = rt.pending.get(tabId)?.document;
    const pages = [...rt.documents.values()]
      .filter((live) => live.document.tabId === tabId)
      .sort(
        (a, b) =>
          Number(b.document.frameId === 0) - Number(a.document.frameId === 0) ||
          Number(waiting && sameLoginDocument(b.document, waiting)) -
            Number(waiting && sameLoginDocument(a.document, waiting)),
      );
    const offers = await Promise.all(
      pages.slice(0, 100).map(async (live) => {
        const refused = await startRefusal(rt, live);
        if (refused) return { reason: refused };
        const found = rt.uris
          ? await siteCandidates(rt, snapshot, live).catch(() => ({ reason: "vault-unavailable" }))
          : { reason: "no-account" };
        if ("reason" in found) return { reason: found.reason };
        if (!found.candidates.length) return { reason: "no-account" };
        const scope = await fingerprint(rt, live);
        // A verification page offers **Fill** in place of **Log in now** (ADR 0035).
        const fill = await confirmFillPage(rt, live, snapshot).catch(() => false);
        // A login the tab still watches gives way to a new login, never to a **Fill**.
        const held = fill ? fillRefusal(rt, live) : undefined;
        if (held) return { reason: held };
        // Its recipe, whose one slot the person may choose a field for.
        const recipe = fill
          ? await confirmRecipeOn(rt, live.document.origin, live.path).catch(() => undefined)
          : undefined;
        if (rt.documents.get(frameKey(live.document)) !== live) return { reason: "page-changed" };
        return {
          target: {
            document: live.document,
            scope,
            ...(fill ? { fill: true as const } : {}),
            candidates: found.candidates.slice(0, 100).map(({ connectionId, itemId }) => {
              const offered =
                fill && recipe
                  ? confirmFieldChoices(
                      snapshot.snapshot.settings,
                      snapshot.catalog,
                      recipe,
                      live.path,
                      { connectionId, itemId },
                    )
                  : undefined;
              return {
                connectionId,
                itemId,
                ...(offered
                  ? {
                      fields: offered.fields,
                      ...(offered.chosen ? { chosen: offered.chosen } : {}),
                      ...(offered.saved ? { saved: true as const } : {}),
                    }
                  : {}),
              };
            }),
          },
        };
      }),
    );
    const refusals: string[] = [];
    for (const offer of offers)
      if ("target" in offer) targets.push(offer.target);
      else refusals.push(offer.reason);
    // A login a frame runs comes first: a reload the unknown page asks for would end it.
    reason = refusals.find((refusal) => refusal === "login-running") ?? unknown ?? refusals[0];
    // The top page's answer changes every frame's fingerprint, so a choice or a press on a
    // frame made before it would be lost.
    if (unknown === "page-pending") targets.length = 0;
  }
  return {
    ok: true,
    targets,
    ...(request ? { status: request.status } : {}),
    ...pressed,
    ...(!targets.length ? { reason: reason ?? "no-document" } : {}),
  };
}

/** An explicit request grants one new attempt; it never changes the site's automatic policy. */
export function manualStart(
  rt: Runtime,
  request: ManualStartRequest,
): Promise<ManualStartResponse> {
  return asPress(rt, request.document.tabId, () => startManual(rt, request));
}

async function startManual(rt: Runtime, request: ManualStartRequest): Promise<ManualStartResponse> {
  await rt.vars.loaded;
  await rt.vars.sessionLoaded;
  const { tabId } = request.document;
  if (preparing(rt.manualStarts.get(tabId))) return { ok: false, reason: "preparing" };
  const live = rt.documents.get(frameKey(request.document));
  if (!live || !sameLoginDocument(live.document, request.document))
    return { ok: false, reason: "page-changed" };
  const refuse = (reason: string): ManualStartResponse => ({ ok: false, reason: logCode(reason) });
  const refused = await startRefusal(rt, live);
  if (refused) return refuse(refused);
  if ((await fingerprint(rt, live)) !== request.scope) return refuse("page-changed");
  const snapshot = await rt.settings
    .handle({ version: 1, type: "settings.get" })
    .catch(() => undefined);
  if (!snapshot?.ok) return refuse("settings-unavailable");
  const found = rt.uris
    ? await siteCandidates(rt, snapshot, live).catch(() => undefined)
    : undefined;
  if (!found || "reason" in found) return refuse(found?.reason ?? "vault-unavailable");
  if (
    !found.candidates.some(
      (entry) => entry.connectionId === request.connectionId && entry.itemId === request.itemId,
    )
  )
    return refuse("not-a-candidate");
  const changed = await startRefusal(rt, live);
  if (changed) return refuse(changed);
  if ((await fingerprint(rt, live)) !== request.scope) return refuse("page-changed");
  // A late second click or a competing request must not replace a pending authorization.
  if (preparing(rt.manualStarts.get(tabId))) return refuse("preparing");
  const competing = attemptRefusal(rt, live);
  if (competing) return refuse(competing);
  const pick = {
    tabId,
    origin: live.document.origin,
    documentId: live.document.documentId,
    connectionId: request.connectionId,
    itemId: request.itemId,
    makeDefault: false,
    waitedMs: 0,
    manual: true as const,
    manualRequestId: request.requestId,
  };
  const pending: ManualStart = {
    document: live.document,
    url: live.url,
    path: live.path,
    topUrl: live.topUrl ?? live.url,
    topDocumentId: rt.documents.get(frameKey({ tabId, frameId: 0 }))?.document.documentId,
    expiresAt: Date.now() + MANUAL_START_MS,
    status: { requestId: request.requestId, state: "evaluating" },
    pick,
  };
  yieldShownFill(rt, tabId);
  rt.manualStarts.set(tabId, pending);
  pending.timer = setTimeout(() => {
    if (rt.manualStarts.get(tabId) === pending && pending.pick)
      endManual(rt, tabId, manualTimedOut(pending), pending);
  }, MANUAL_START_MS);
  try {
    let recorded = recordFor(rt, tabId, live.document.origin);
    if (recorded && ssoWaiting(rt, live, recorded)) {
      // The person moves past a flow that only waits: it ends as stopped, and this page,
      // which it does not cancel, goes on with the person's own login.
      cancelSso(rt, tabId, "sso-manual-request", live.document);
      recorded = recordFor(rt, tabId, live.document.origin);
    }
    if (recorded) {
      if (!retryable(rt, live, recorded)) {
        endManual(rt, tabId, "login-running", pending);
        return refuse("login-running");
      }
      const busy = attemptRefusal(rt, live);
      if (busy) {
        endManual(rt, tabId, busy, pending);
        return refuse(busy);
      }
      // Remove only the idle run before the storage write yields; an observer must not wake it meanwhile.
      if (rt.attempts.get(tabId)?.metadata.id === recorded.id) rt.attempts.delete(tabId);
      forgetSentCode(rt, recorded.id);
      if (rt.effects.get(tabId)?.attemptId === recorded.id) rt.effects.delete(tabId);
      rt.continuations.delete(recorded.id);
      await forget(rt, recordKey(tabId, live.document.origin));
    }
    const stale = await pageRefusal(rt, live);
    if (stale || rt.manualStarts.get(tabId) !== pending) {
      endManual(rt, tabId, stale ?? "page-changed", pending);
      return refuse(stale ?? "page-changed");
    }
    const scope = await fingerprint(rt, live);
    const latest = attemptRefusal(rt, live);
    if (
      rt.manualStarts.get(tabId) !== pending ||
      pending.pick !== pick ||
      Date.now() >= pending.expiresAt ||
      scope !== request.scope ||
      latest ||
      recordFor(rt, tabId, live.document.origin) ||
      rt.documents.get(frameKey(live.document)) !== live
    ) {
      endManual(rt, tabId, latest ?? "page-changed", pending);
      return refuse(latest ?? "page-changed");
    }
    rt.picked.set(tabId, pick);
    rt.movedAccounts.delete(tabId);
    clearChoice(rt, tabId);
    // No login of the tab is left by now, so a method chosen before, by the chooser or for a
    // request that ended, counts no more: the person is offered the methods again (ADR 0085).
    rt.sso.native.delete(tabId);
    // The page's admission answers the announcement once it ends; one that waits for the
    // person's sign-in method choice in the popup answers the popup now (ADR 0085).
    const choosing = new Promise<void>((resolve) => {
      pending.choosing = resolve;
    });
    // Only an announcement made for this request carries it. An admission that began
    // before it, as an automatic one that waits up to ten minutes for its method offer, is
    // not waited for: the popup would show nothing but its spinner meanwhile.
    const helloKey = tabId + ":" + live.document.frameId;
    const before = rt.hellos.get(helloKey) ?? 0;
    const announced = () => (rt.hellos.get(helloKey) ?? 0) > before;
    const admitted = (async () => {
      await browser.tabs.sendMessage(
        tabId,
        { version: 1, type: "login.reconnect", fresh: true },
        {
          frameId: live.document.frameId,
          documentId: live.document.documentId,
        },
      );
      if (announced()) await rt.admitting.get(helloKey)?.catch(() => undefined);
    })();
    // An admission that fails after the start answered `choosing` ends the request itself.
    admitted.catch(() => undefined);
    await Promise.race([admitted, choosing]);
    // The page answered without announcing for this request, as a page that announces
    // nothing or whose earlier admission still runs: nothing drives the request, so it
    // ends now rather than leaving the popup on "Preparing" until it times out.
    if (
      !announced() &&
      pending.status.state === "evaluating" &&
      rt.manualStarts.get(tabId) === pending
    )
      endManual(rt, tabId, "not-started", pending);
    if (pending.status.state === "blocked") return refuse(pending.status.reason ?? "not-started");
    return { ok: true, state: pending.status.state };
  } catch {
    endManual(rt, tabId, "unavailable", pending);
    return refuse("unavailable");
  }
}

/**
 * The person stops a request that is still preparing, as when the page never shows its
 * sign-in input. Only the named pending request ends; a started login is not stopped here.
 */
export function manualCancel(
  rt: Runtime,
  request: { tabId: number; requestId: string },
): { ok: boolean } {
  const pending = rt.manualStarts.get(request.tabId);
  if (!preparing(pending) || pending?.status.requestId !== request.requestId) return { ok: false };
  endManual(rt, request.tabId, "cancelled", pending);
  return { ok: true };
}
