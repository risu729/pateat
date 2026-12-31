import { sameLoginDocument, type LoginDocument } from "@pateat/contracts";
import { birthDatesChanged } from "./birth-date-signal";
import type { ManualStatus } from "../manual-wire";
import type { PickedAccount } from "./session-schemas";
import type { LiveDocument } from "./types";
import type { Runtime } from "./state";
import { frameKey } from "./steps";

/** Pending permission is local to one exact page and expires even if that page stops answering. */
export const MANUAL_START_MS = 5 * 60_000;
export type ManualStart = {
  document: LoginDocument;
  url: string;
  path: string;
  topUrl: string;
  topDocumentId: string | undefined;
  expiresAt: number;
  status: ManualStatus;
  pick?: PickedAccount;
  generated?: boolean;
  timer?: ReturnType<typeof setTimeout>;
  /**
   * The SSO method offer this request opened for the person's choice (ADR 0085). Ending
   * the request withdraws it, so the offer never waits past the request.
   */
  methodOffer?: AbortController;
  /** Tells the popup's start that the request now waits for the person's method choice. */
  choosing?: () => void;
};

export type ManualAuthorization = { request: ManualStart; pick: PickedAccount };

/** Planning cannot retain permission after its original request or account pick ends. */
export function manualAuthorizationCurrent(
  rt: Runtime,
  live: LiveDocument,
  authorization: ManualAuthorization,
): boolean {
  return (
    rt.documents.get(frameKey(live.document)) === live &&
    authorization.request.pick === authorization.pick &&
    manualPending(rt, live) === authorization.request
  );
}

export function manualPending(rt: Runtime, live: LiveDocument): ManualStart | undefined {
  const request = rt.manualStarts.get(live.document.tabId);
  if (!request || !request.pick || request.pick.attemptId !== undefined) return undefined;
  if (rt.picked.get(live.document.tabId) !== request.pick) return undefined;
  const top = rt.documents.get(frameKey({ tabId: live.document.tabId, frameId: 0 }));
  if (request.document.frameId !== live.document.frameId) {
    if (
      live.document.frameId === 0 &&
      (request.topUrl !== live.url || request.topDocumentId !== live.document.documentId)
    )
      endManual(rt, live.document.tabId, "page-changed", request);
    return undefined;
  }
  if (
    Date.now() >= request.expiresAt ||
    !sameLoginDocument(request.document, live.document) ||
    request.url !== live.url ||
    request.path !== live.path ||
    (live.document.frameId !== 0 &&
      (request.topUrl !== live.topUrl || request.topDocumentId !== top?.document.documentId))
  ) {
    endManual(
      rt,
      live.document.tabId,
      Date.now() >= request.expiresAt ? manualTimedOut(request) : "page-changed",
      request,
    );
    return undefined;
  }
  return request;
}

/** Drops pending authority; the retained page identity and result only describe this request. */
export function endManual(
  rt: Runtime,
  tabId: number,
  reason?: string,
  expected?: ManualStart,
): void {
  const request = rt.manualStarts.get(tabId);
  if (!request || (expected && request !== expected)) return;
  clearTimeout(request.timer);
  const offer = request.methodOffer;
  delete request.methodOffer;
  delete request.choosing;
  offer?.abort();
  const pick = request.pick;
  const promptKey = `${tabId} ${request.document.documentId}`;
  if (rt.passwordAsks.get(promptKey)?.manualRequestId === request.status.requestId) {
    rt.repromptAsking.get(promptKey)?.abort();
    rt.repromptAsking.delete(promptKey);
    rt.passwordAsks.delete(promptKey);
  }
  if (rt.repromptWaiting.get(tabId)?.pick?.manualRequestId === request.status.requestId)
    rt.repromptWaiting.delete(tabId);
  if (rt.repromptGrants.get(promptKey)?.manualRequestId === request.status.requestId)
    rt.repromptGrants.delete(promptKey);
  if (pick && pick.attemptId === undefined && rt.picked.get(tabId) === pick)
    rt.picked.delete(tabId);
  delete request.pick;
  birthDatesChanged(rt, tabId);
  delete request.timer;
  request.status = reason
    ? { requestId: request.status.requestId, state: "blocked", reason: reason.slice(0, 100) }
    : { requestId: request.status.requestId, state: "started" };
}

export function manualGenerating(rt: Runtime, live: LiveDocument): void {
  const request = manualPending(rt, live);
  if (request) request.status = { requestId: request.status.requestId, state: "generating" };
}

/** Why a request that ran out of time ended: one waiting for a method choice says so. */
export const manualTimedOut = (request: ManualStart): string =>
  request.status.state === "choosing" ? "choice-timed-out" : "timed-out";

/**
 * The request waits for the person's SSO method choice in the popup (`choosing`), or goes
 * on once it was made (ADR 0085, amendment of 2026-11-18). Only a current request changes.
 */
export function manualChoosing(
  rt: Runtime,
  live: LiveDocument,
  authorization: ManualAuthorization,
  choosing: boolean,
): void {
  if (!manualAuthorizationCurrent(rt, live, authorization)) return;
  const { request } = authorization;
  request.status = {
    requestId: request.status.requestId,
    state: choosing ? "choosing" : "evaluating",
  };
  if (choosing) request.choosing?.();
}
