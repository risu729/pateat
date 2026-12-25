import { SSO_INTERRUPTED_HOLD_MS, type SsoWork } from "../sso-state";
import { admitAsksAgain, ssoAsksAgain } from "./asks-again";
import type { AdmitContext } from "../admit-context";
import { personPick } from "../page-permission";
import type { Runtime } from "../state";

/**
 * Whether an ended flow may have spent its entry: a click intent was made durable or
 * pressed, or the tab already reached the IdP. A flow that stopped before that, as when
 * preparing its entry failed, pressed nothing, so it leaves no hold.
 */
const mayHaveSpent = (work: SsoWork) =>
  work.phase === "at-idp" ||
  work.phase === "returning-rp" ||
  (work.operation !== undefined && work.operation.stage !== "prepared");

/** Holds the tab's RP and IdP origins after a flow ended unconfirmed and may have clicked. */
export function holdInterrupted(rt: Runtime, tabId: number, work: SsoWork): void {
  // A flow whose sign-in was recorded holds nothing; one read as signed in whose record
  // was still being written may yet end unsigned (ADR 0026, amendment of 2026-11-20).
  if (work.recorded || !mayHaveSpent(work)) return;
  rt.sso.interrupted.delete(tabId);
  rt.sso.interrupted.set(tabId, {
    id: work.id,
    document: work.rpLive.document,
    account: work.account,
    idp: { ...work.selected.account, origin: work.selected.origin },
    method: work.source.method.number,
    sourceEvidence: work.source.sourceEvidence,
    phase: work.phase,
    at: Date.now(),
  });
}

/**
 * Ends a tab's interrupted hold once the tab's top document is on another origin than the
 * flow's RP and IdP, or once the hold has run its time. Returns whether one was ended. The
 * tab still remembers the method, so no other one follows it by itself (`tried`).
 */
export function releaseInterrupted(rt: Runtime, tabId: number, topOrigin?: string): boolean {
  const held = rt.sso.interrupted.get(tabId);
  if (
    !held ||
    (Date.now() - (held.at ?? 0) < SSO_INTERRUPTED_HOLD_MS &&
      (topOrigin === undefined || [held.account.origin, held.idp.origin].includes(topOrigin)))
  )
    return false;
  rt.sso.noteTried(tabId, {
    tabId,
    account: held.account,
    method: held.method,
    at: Date.now(),
  });
  rt.sso.interrupted.delete(tabId);
  void rt.sso.write().catch(() => undefined);
  return true;
}

/**
 * An interrupted flow is never replayed: until its hold ends, an automatic login on its
 * RP or IdP origin in that tab waits for the person. Other origins are not held.
 */
export async function interruptedAdmit(rt: Runtime, ctx: AdmitContext) {
  const { tabId, frameId, origin } = ctx.document;
  releaseInterrupted(rt, tabId, frameId === 0 ? origin : undefined);
  const chosen = !!ctx.manual || personPick(rt, tabId)?.documentId === ctx.document.documentId;
  if (chosen) rt.sso.noteTried(tabId);
  const held = rt.sso.interrupted.get(tabId);
  if (!held || ![held.account.origin, held.idp.origin].includes(origin)) return undefined;
  if (chosen) {
    rt.sso.interrupted.delete(tabId);
    await rt.sso.write();
    return undefined;
  }
  // The entry's own page is the site's sign-in; one the tab showed since may ask for the
  // item's second secret, which is filled at most.
  if (
    held.document.documentId !== ctx.document.documentId &&
    (await ssoAsksAgain(rt, ctx, held)) &&
    rt.sso.interrupted.get(tabId) === held
  )
    return admitAsksAgain(rt, ctx, held);
  return ctx.refuse("sso-interrupted");
}
