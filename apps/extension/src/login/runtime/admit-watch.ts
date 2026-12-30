import type { LoginRecipe } from "@pateat/contracts";
import { entryPast, pressEntry, refuseEntry } from "./entry-press";
import { openForm } from "./entry-open";
import { probeMode } from "./constants";
import { publish } from "./attempt";
import { type Readiness, type Shown } from "./types";
import { confirmPage, showsAnyMarker } from "./markers";
import { confirmRecipeOn, startsFor } from "./generation-scope";
import {
  listPage,
  passkeyRepairMiss,
  repairChooserForm,
  repairStale,
  sendRepair,
} from "./repair-run";
import { manualPending, manualGenerating, endManual } from "./manual-scope";
import type { Runtime } from "./state";
import type { AdmitContext } from "./admit-context";
import { passiveSignIn, pageOff } from "./sign-in-fill";
import { admitConfirmShown } from "./confirm-admit";
import { pagePermission } from "./page-permission";
import { offerOtherBranch, offerPage } from "./admit-offer";
import { admitRegistration, watchesRegistration } from "./registration-fill";

/**
 * Answers a new login's page that shows no first step of a recipe: presses the site's sign-in
 * entry (ADR 0031), fills a verification (ADR 0035), or sends the page for generation, and
 * otherwise watches for the first steps of every recipe of its origin.
 */
export async function watchPage(rt: Runtime, ctx: AdmitContext): Promise<Readiness> {
  const starts = await startsFor(rt, ctx.document.origin);
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  // A site's sign-in entry on this path is pressed once its checks pass (ADR 0031).
  const entryRecipe =
    ctx.recipe || ctx.document.frameId !== 0 || entryPast(rt, ctx.live)
      ? undefined
      : (await rt.recipes.entries(ctx.document.origin).catch(() => [])).find(
          (candidate) => candidate.entry.path === ctx.live.path,
        );
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  if (entryRecipe && manualPending(rt, ctx.live)) {
    endManual(rt, ctx.document.tabId, "sign-in-page-required");
    return ctx.refuse("sign-in-page-required");
  }
  // A page that only fills presses no entry (ADR 0035).
  const passive = entryRecipe ? await passiveSignIn(rt, ctx.live) : false;
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  if (entryRecipe && !passive) {
    ctx.live.state = "watching";
    delete ctx.live.reason;
    await publish(rt, ctx.live);
    void pressEntry(rt, ctx.live, entryRecipe).catch(() =>
      refuseEntry(rt, ctx.live, entryRecipe, "exception"),
    );
    return { ok: false, reason: "entry", starts };
  }
  // A recipe generated as `confirm` or `unclear` starts on this path: a verification
  // while signed in, which a tab without Pateat's login fills only for the account the
  // page shows or its only matching account (`admitConfirmShown`); otherwise the page is
  // neither logged in to nor sent for generation again, and only watches (ADR 0035).
  const confirm =
    ctx.recipe || ((ctx.document.frameId !== 0 || ctx.live.topUrl) && !manualPending(rt, ctx.live))
      ? undefined
      : await confirmRecipeOn(rt, ctx.document.origin, ctx.live.path);
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  if (confirm && manualPending(rt, ctx.live)) {
    return repairManualPage(rt, ctx, confirm);
  }
  if (confirm && ctx.document.frameId === 0 && !ctx.live.topUrl) {
    const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    if (!snapshot.ok) return ctx.refuse("settings-unavailable");
    const permission = pagePermission(snapshot.snapshot.settings, ctx.live.url, "confirm");
    if (permission.permission !== "fill")
      return pageOff(rt, ctx.live, confirm, permission.source, ctx.shown?.amount);
    const visit = confirmPage(rt, ctx.live, confirm);
    // The page shows the username of one matching account (ADR 0035, amended 2026-11-22),
    // or only one account matches it (amended 2026-12-10).
    const shown = await admitConfirmShown(rt, ctx, confirm, visit);
    if (shown) return shown;
    ctx.notStarted("confirm-unsupported", visit);
    ctx.live.state = "watching";
    delete ctx.live.reason;
    await publish(rt, ctx.live);
    return { ok: false, reason: "recipe-not-found", starts, confirm: visit.first };
  }
  // A page that registers an account, which no recipe of the site starts on, takes the saved
  // password (ADR 0018 amendment of 2026-12-30).
  const registration = entryRecipe ? undefined : await admitRegistration(rt, ctx);
  if (registration) return registration;
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  const other = await offerOtherBranch(rt, ctx);
  if ("answer" in other) return other.answer;
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  const { otherBranch } = other;
  const offered = await offerPage(rt, ctx);
  if ("answer" in offered) return offered.answer;
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  const { offer, entryPage, held, unsent } = offered;
  const watches = (await watchesRegistration(rt, ctx, held)) ? { registration: true as const } : {};
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  // Only controls show where the recipe's first step is stored: one may open its form (ADR
  // 0031 amendment of 2026-12-25).
  const opening = ctx.recipe && (await openForm(rt, ctx, ctx.recipe, starts));
  if (opening) return opening;
  // No recipe of the origin and no login in the tab: ordinary browsing (ADR 0019).
  if (!ctx.recipe && !starts.length && !offer)
    return { ...(await ctx.refuse("recipe-not-found", undefined, true)), ...watches };
  // Only an origin with a recipe: elsewhere every sign-in page would be logged.
  if (ctx.recipe && starts.length) ctx.notStarted("first-step-missing");
  else if (starts.length) ctx.notStarted("no-recipe-on-path", undefined, unsent);
  if (manualPending(rt, ctx.live)) {
    if (ctx.recipe && ctx.shown?.path === ctx.live.path && !ctx.shown.opens)
      return repairManualPage(rt, ctx, ctx.recipe);
    if (ctx.unoffered?.path === ctx.live.path) {
      endManual(rt, ctx.document.tabId, ctx.unoffered.why);
      return ctx.refuse("form-not-ready");
    }
  }
  // A generated recipe's own start page that misses its first steps may be stale
  // (ADR 0041).
  if (
    ctx.recipe &&
    !ctx.chooser &&
    !ctx.later &&
    !(probeMode && ctx.live.document.origin === rt.vars.origin) &&
    ctx.shown?.path === ctx.live.path &&
    !ctx.shown.opens
  )
    repairShown(rt, ctx, ctx.recipe, ctx.shown);
  // A generated chooser's path that shows a sign-in form instead of its list, where the
  // form is no branch's page, is sent as a form (ADR 0041 section 6, #1248).
  else if (
    ctx.chooser &&
    !ctx.previous &&
    !ctx.shownBranch &&
    !(probeMode && ctx.live.document.origin === rt.vars.origin) &&
    ctx.shown?.path === ctx.live.path &&
    !ctx.shown.accounts &&
    !ctx.shown.passkey
  )
    void repairChooserForm(rt, ctx.live, ctx.chooser, ctx.shown.miss).catch(() => undefined);
  ctx.live.state = "watching";
  delete ctx.live.reason;
  await publish(rt, ctx.live);
  return {
    ok: false,
    reason: ctx.recipe ? "form-not-ready" : "recipe-not-found",
    starts,
    ...watches,
    ...(offer || otherBranch ? { generate: true as const } : {}),
    ...(offer && entryPage ? { entry: true as const } : {}),
  };
}

/** Sends `recipe`'s start page, which reported what its first steps miss, if it is stale (ADR 0041). */
export function repairShown(
  rt: Runtime,
  ctx: AdmitContext,
  recipe: LoginRecipe,
  { miss, accounts, names, passkey }: Shown,
): void {
  void repairStale(
    rt,
    ctx.live,
    recipe,
    miss,
    accounts || passkey
      ? { accounts, names, passkey, asking: ctx.ask !== undefined, paused: ctx.paused }
      : undefined,
  ).catch(() => undefined);
}

/**
 * Re-evaluates a cached page kind through the ordinary repair route and its spending limits: a
 * list of accounts as the list it is, by names only where a page's own repair would take it
 * for no signed-in page (`repairStale`), as a stored list presses its control by itself later.
 */
async function repairManualPage(
  rt: Runtime,
  ctx: AdmitContext,
  recipe: LoginRecipe,
): Promise<Readiness> {
  const manual = manualPending(rt, ctx.live);
  if (!manual) return ctx.refuse("stale-document");
  if (manual.generated) {
    endManual(rt, ctx.document.tabId, "not-a-login-page");
    return ctx.refuse("form-not-ready");
  }
  const shown = ctx.shown?.path === ctx.live.path ? ctx.shown : undefined;
  if (
    (shown?.names || shown?.passkey) &&
    (rt.afterSignIn.get(ctx.document.tabId) === ctx.document.documentId ||
      (await showsAnyMarker(rt, ctx.live, recipe)))
  ) {
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    endManual(rt, ctx.document.tabId, "not-a-login-page", manual);
    return ctx.refuse("form-not-ready");
  }
  if (!manualPending(rt, ctx.live)) return { ok: false, reason: "stale-document" };
  // A page that shows only a passkey sign-in goes for its button or not at all (ADR 0049
  // amendment of 2026-12-25).
  if (shown?.passkey) {
    const miss = await passkeyRepairMiss(rt, ctx.live, recipe);
    if (manualPending(rt, ctx.live) !== manual) return { ok: false, reason: "stale-document" };
    if (miss) {
      endManual(rt, ctx.document.tabId, "not-a-login-page", manual);
      return ctx.refuse("form-not-ready");
    }
  }
  manualGenerating(rt, ctx.live);
  ctx.live.state = "generating";
  delete ctx.live.reason;
  await publish(rt, ctx.live);
  if (!manualPending(rt, ctx.live)) return { ok: false, reason: "stale-document" };
  const page = shown?.accounts
    ? listPage(shown.names)
    : shown?.passkey
      ? { kind: "passkey" as const }
      : { identifier: shown?.miss?.identifier };
  void sendRepair(rt, ctx.live, recipe, page).then(
    (outcome) => {
      if (manualPending(rt, ctx.live) === manual && outcome?.outcome !== "recipe")
        endManual(
          rt,
          ctx.document.tabId,
          outcome && "reason" in outcome
            ? outcome.reason
            : // Its automatic report already found the saved username too long.
              ctx.live.generationSkip === "username-too-long"
              ? "username-too-long"
              : "repair-not-due",
          manual,
        );
      return undefined;
    },
    () => {
      if (manualPending(rt, ctx.live) === manual)
        endManual(rt, ctx.document.tabId, "unavailable", manual);
    },
  );
  return { ok: false, reason: "generating" };
}
