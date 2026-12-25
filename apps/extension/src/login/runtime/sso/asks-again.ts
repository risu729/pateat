// An RP page that asks for the item's own second secret after an SSO flow (#2262): no
// sign-in again, but a verification the flow cannot prove a sign-in on.
import { getItemEligibility, resolvePagePermission, type LoginAccount } from "@pateat/contracts";
import { listedBrowserSite } from "../pause";
import { heldForLogin } from "../hold";
import { itemFacts } from "../item-facts";
import { forget } from "../session-store";
import { recordKey } from "../steps";
import { verificationClassifies } from "../confirm-admit";
import { passkeyScriptsRun } from "../../../passkeys/rp-id";
import { ssoObservation } from "./entry";
import type { AdmitContext } from "../admit-context";
import type { Runtime } from "../state";
import type { Readiness } from "../types";

/** An SSO flow of the tab, running or ended, by what its page is checked for. */
type EndedFlow = { id: string; account: LoginAccount };

/**
 * Whether the RP page an SSO flow reached is classified, or filled, as a verification
 * (`verificationClassifies`, ADR 0035 amendment of 2026-12-25) although the flow holds the
 * RP: the flow's own item signs in only through its IdP, so nothing on the page could
 * start another login, and the page asks for one secret alone that a custom field of that
 * item may answer. Such a page is filled at most, never submitted.
 */
export async function ssoAsksAgain(
  rt: Runtime,
  ctx: AdmitContext,
  { id, account }: EndedFlow,
): Promise<boolean> {
  if (ctx.manual || ctx.paused || ctx.document.frameId !== 0) return false;
  if (ctx.document.origin !== account.origin) return false;
  const saved = await rt.settings.handle({ version: 1, type: "settings.get" });
  if (
    !saved.ok ||
    resolvePagePermission(saved.snapshot.settings, ctx.live.url, "sign-in")?.permission !== "auto"
  )
    return false;
  const connection = saved.catalog.connections.find((entry) => entry.id === account.connectionId);
  const eligible = getItemEligibility(
    saved.snapshot.settings,
    saved.catalog,
    account.connectionId,
    account.itemId,
  );
  if (!connection || !eligible.eligible || heldForLogin(rt, ctx.live)) return false;
  const facts = await itemFacts(
    rt,
    connection,
    { ...account, fieldIds: eligible.fieldIds },
    passkeyScriptsRun(account.origin, false) &&
      !listedBrowserSite(rt, saved.snapshot.settings, account.origin),
  );
  // An item with a sign-in of its own here may be asked for it again.
  if (facts.password || facts.discoverablePasskey) return false;
  const observation = (await ssoObservation(rt, ctx.live))?.observation;
  return (
    (await verificationClassifies(rt, ctx, eligible.item, eligible.fieldIds, observation, id)) &&
    rt.documents.get(ctx.key) === ctx.live
  );
}

/**
 * Admits such a page as one of a tab without a login: the ended flow's own record of the
 * RP is released, and no SSO offer is made on it. The flow's hold stays: any other page of
 * the RP or the IdP in the tab waits for the person as before (`interruptedAdmit`), and
 * other tabs are held as long as by the record (`heldElsewhere`).
 */
export async function admitAsksAgain(
  rt: Runtime,
  ctx: AdmitContext,
  flow: EndedFlow,
): Promise<Readiness | undefined> {
  const key = recordKey(ctx.document.tabId, flow.account.origin);
  try {
    if (rt.persisted.get(key)?.id === flow.id) await forget(rt, key);
  } catch {
    return ctx.refuse("storage-unavailable");
  }
  ctx.ssoAsksAgain = true;
  return undefined;
}
