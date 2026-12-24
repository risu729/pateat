import { itemAsksForMasterPassword } from "@pateat/contracts";
import { probeMode, REPROMPT_GRANT_MS } from "./constants";
import { askMasterPassword } from "./master-password";
import type { Readiness } from "./types";
import type { AdmitStartContext } from "./admit-context";
import type { AllowedPlan, PlanScope } from "./admit-plan";
import type { Runtime } from "./state";

/**
 * Checks that a new login's recipe still stands, and gives the other start path of the
 * recipe it starts on, if it is one (ADR 0060 amendment of 2026-11-18).
 */
export async function startPathOf(
  rt: Runtime,
  ctx: AdmitStartContext,
): Promise<{ refused: Readiness } | { start?: string }> {
  // The lookup answered from the cache while the sync it started may be revoking the
  // recipe, as one removed on the dashboard minutes ago: that sync ends first, and a
  // recipe or layout it removed never starts.
  if (
    !(probeMode && ctx.document.origin === rt.vars.origin) &&
    (await rt.recipes
      .withdrawn?.(ctx.document.origin, ctx.recipe.id, ctx.recipe.layout)
      .catch(() => false))
  ) {
    if (rt.documents.get(ctx.key) !== ctx.live)
      return { refused: { ok: false, reason: "stale-document" } };
    return { refused: await ctx.refuse("recipe-not-found", "withdrawn") };
  }
  if (rt.documents.get(ctx.key) !== ctx.live)
    return { refused: { ok: false, reason: "stale-document" } };
  // A login on another path its recipe starts on (`starts`) runs the recipe's projection
  // there and records the path, so a resumed login runs that projection again (ADR 0060
  // amendment of 2026-11-18). An unread answer starts nothing, as its steps' paths could
  // not be told on the next page.
  const startPath = ctx.recipe.steps[0]!.path;
  const aliased =
    probeMode && ctx.document.origin === rt.vars.origin
      ? false
      : rt.recipes.startAlias
        ? await rt.recipes
            .startAlias(ctx.document.origin, ctx.recipe.id, startPath)
            .catch(() => undefined)
        : false;
  if (rt.documents.get(ctx.key) !== ctx.live)
    return { refused: { ok: false, reason: "stale-document" } };
  if (aliased === undefined)
    return { refused: await ctx.refuse("recipe-not-found", "start-unread") };
  return aliased ? { start: startPath } : {};
}

/**
 * Asks for the master password an item's re-prompt wants before a new login, or gives the
 * vault account it was typed for. It waits for nothing, so the checks before it still hold.
 */
export function masterPasswordFor(
  rt: Runtime,
  ctx: AdmitStartContext,
  plan: AllowedPlan,
  { snapshot }: PlanScope,
): { refused: Promise<Readiness> } | { typedFor?: string } {
  const { manual } = ctx;
  // An item with Bitwarden's re-prompt starts a login on a site that honours it only
  // after its master password was typed for this document; until then the page is
  // neither filled nor pressed, and the chooser window asks (owner, 2026-10-23 12:46 UTC).
  // Its username may already have been read to match the page's accounts, as Bitwarden
  // shows usernames without asking.
  // The started login goes on across its pages, and answers the site's passkey request
  // with that item (ADR 0027), without asking again.
  const connection = snapshot.catalog.connections.find(
    (entry) => entry.id === plan.account.connectionId,
  );
  const item = connection?.items.find((entry) => entry.id === plan.account.itemId);
  if (connection && itemAsksForMasterPassword(snapshot.snapshot.settings, item, ctx.live.url)) {
    const grantKey = `${ctx.document.tabId} ${ctx.document.documentId}`;
    const grant = rt.repromptGrants.get(grantKey);
    if (
      grant?.connectionId === plan.account.connectionId &&
      grant.itemId === plan.account.itemId &&
      (grant.manualRequestId === undefined ||
        grant.manualRequestId === manual?.request.status.requestId) &&
      Date.now() - grant.at <= REPROMPT_GRANT_MS
    ) {
      rt.repromptGrants.delete(grantKey);
      if (ctx.document.frameId === 0) rt.repromptWaiting.delete(ctx.document.tabId);
      return { typedFor: grant.connectionId };
    } else {
      const awaiting = {
        document: ctx.document,
        account: {
          origin: ctx.document.origin,
          connectionId: plan.account.connectionId,
          itemId: plan.account.itemId,
        },
        ...(rt.picked.get(ctx.document.tabId)?.documentId === ctx.document.documentId
          ? { pick: { ...rt.picked.get(ctx.document.tabId)! } }
          : {}),
      };
      if (ctx.document.frameId === 0) rt.repromptWaiting.set(ctx.document.tabId, awaiting);
      const promptManual = rt.manualStarts.get(ctx.document.tabId);
      if (promptManual?.pick && promptManual.pick === rt.picked.get(ctx.document.tabId))
        promptManual.status = {
          requestId: promptManual.status.requestId,
          state: "evaluating",
          reason: "master-password-reprompt",
        };
      void askMasterPassword(rt, awaiting, connection, item!);
      return { refused: ctx.refuse("master-password-reprompt") };
    }
  }
  return {};
}
