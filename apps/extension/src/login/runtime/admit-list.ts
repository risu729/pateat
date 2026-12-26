import { chooserRoute, type ChooserClick, type LoginChooserRecipe } from "@pateat/contracts";
import type { ListMissReport } from "../wire";
import { dropSitePick } from "./admit-unfit";
import { listClick } from "./markers";
import { planFor } from "./plan";
import { repairChooser } from "./repair-run";
import type { Readiness } from "./types";
import type { AdmitStartContext } from "./admit-context";
import type { AllowedPlan, DeferredList, PlanScope } from "./admit-plan";
import type { Runtime } from "./state";

/** What a new login clicks on a chooser's list: `none` when nothing there fits. */
export type ListChoice = ChooserClick | "none";

/**
 * Decides what a new login clicks on a chooser's list for its account (ADR 0028), sets the
 * route that click leads to in `ctx`, and plans the account again on another branch.
 */
export async function chooseOnList(
  rt: Runtime,
  ctx: AdmitStartContext,
  chooser: LoginChooserRecipe,
  planned: AllowedPlan,
  { snapshot, asking, pausedStart, pageRequest }: PlanScope,
  deferred: DeferredList | undefined,
): Promise<
  { refused: Readiness } | { plan: AllowedPlan; click: ListChoice; listMiss?: ListMissReport }
> {
  let plan = planned;
  let click: ListChoice;
  let listMiss: ListMissReport | undefined;
  const chosen = await listClick(rt, snapshot, ctx.live, chooser, plan.account);
  if (rt.documents.get(ctx.key) !== ctx.live)
    return { refused: { ok: false, reason: "stale-document" } };
  // An account the list itself named, unless its login started already, as before the site was
  // asked for another account. It is dropped where it cannot be taken, and the page announces
  // again and asks, as it is compared once.
  // One taken over from the login that moved the tab here is not the list's.
  const listed =
    plan.chosen?.source === "site-value" && !plan.chosen.pick?.attemptId && !plan.chosen.moved;
  // Without the account's username nothing on the list can be compared with it.
  if (chosen === "unreadable" && !listed)
    return { refused: await ctx.refuse("field-unavailable", "list-username") };
  // The page no longer shows the list, or could not be asked: it announces again.
  if (!chosen || chosen === "unreadable") {
    if (listed) dropSitePick(rt, ctx);
    return { refused: { ok: false, reason: "stale-document" } };
  }
  if (typeof chosen === "string") click = chosen;
  else {
    click = "none";
    listMiss = chosen;
    // A button the chooser names that the list no longer shows, as on a list redesigned
    // or in another language, sends the list for repair while this login goes on
    // (ADR 0041 section 6).
    // Not while the account of the login that moved the tab here is tried: it is forgotten,
    // and the login of the one the person picks sends the list.
    if (!plan.chosen?.moved && (chosen.other === "missing" || chosen.continue === "missing"))
      void repairChooser(rt, ctx.live, chooser).catch(() => undefined);
  }
  // The list's own account is taken by its row only, and only where its branch can take it.
  const byRow = click === "entry" || click === "continue";
  if (listed && (!byRow || deferred)) {
    dropSitePick(rt, ctx);
    return { refused: { ok: false, reason: "stale-document" } };
  }
  // The account's row or its button leads to the branch that cannot take the stop.
  if (deferred && byRow) return { refused: await ctx.refuse("no-route", deferred.detail) };
  // Nothing fits and there is no button: the login ends on the click alone's route.
  if (deferred && click === "none") ctx.recipe = deferred.route;
  if (click === "other" || click === "continue") {
    const route = chooserRoute(chooser, click);
    if (!route) return { refused: await ctx.refuse("recipe-not-found") };
    // Another branch's route has other slots, and is planned again for the same account.
    if (click === "other") {
      const replanned = await planFor(rt, snapshot, ctx.live, route, {
        place: { moved: true },
        ...(asking ? { asking } : {}),
        ...(pageRequest ? { pageRequest } : {}),
        ...(pausedStart ? { paused: true } : {}),
      });
      if (rt.documents.get(ctx.key) !== ctx.live)
        return { refused: { ok: false, reason: "stale-document" } };
      // An item without a password goes on only when that branch can take its stop
      // (ADR 0036); the log names why not, as for the list's own route.
      if (!replanned.ok)
        return {
          refused: await ctx.refuse(
            replanned.reason,
            "detail" in replanned && typeof replanned.detail === "string"
              ? replanned.detail
              : undefined,
          ),
        };
      // The click was chosen for the planned account; another one is not logged in.
      if (
        replanned.account.connectionId !== plan.account.connectionId ||
        replanned.account.itemId !== plan.account.itemId
      )
        return { refused: await ctx.refuse("account-changed", "list-other") };
      plan = replanned;
    }
    ctx.recipe = route;
  }
  return { plan, click, ...(listMiss ? { listMiss } : {}) };
}
