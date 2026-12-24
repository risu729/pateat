import { recipeStartSteps, recoverLoginAttempt, transitionLoginAttempt } from "@pateat/contracts";
import { loginReadiness } from "../wire";
import { probeRecipe } from "../dummy";
import { keep } from "./session-store";
import { probeMode } from "./constants";
import { reportAttempt } from "./attempt";
import { askFor } from "./choice";
import { type Readiness } from "./types";
import { tabAttempt, recordFor } from "./hold";
import { terminal } from "./attempt-state";
import { reviewRequests } from "./passkey";
import type { Runtime } from "./state";
import { admitStart } from "./admit-start";
import type { AdmitContext, AdmitStartContext } from "./admit-context";
import { admitHandlerStart } from "./handler-start";
import { chooseLayout } from "./admit-layouts";
import { chooseLaterStep } from "./admit-later";
import { watchPage } from "./admit-watch";
import { runningRevision } from "./admit-recipe-policy";

export async function admitRecipe(rt: Runtime, ctx: AdmitContext): Promise<Readiness> {
  // The tab asks for an account after the site rejected its login or another tab's login
  // of the origin, which shares its session, or after its own login stopped (ADR 0021 D);
  // it may fill the page once then, pressing nothing (below).
  ctx.ask = ctx.recorded ? undefined : askFor(rt, ctx.document.tabId, ctx.document.origin);

  // A tab runs one attempt at a time; another one still running holds it.
  const running = tabAttempt(rt, ctx.document.tabId);

  if (running && !terminal(running) && running.id !== ctx.recorded?.id)
    return ctx.refuse("tab-busy");

  // After an account switch, the tab's next document of that origin starts a new
  // attempt, which may use another recipe. It carries the switch, so it never clicks
  // another one.
  ctx.switched = ctx.recorded?.state === "blocked" && ctx.recorded.outcome === "account-switched";

  ctx.previous = ctx.switched ? undefined : ctx.recorded;

  // Look up the recipe first: a page without one never opens the policy catalog or vault.
  ctx.recipe =
    probeMode && ctx.document.origin === rt.vars.origin
      ? ctx.previous
        ? probeRecipe(rt.vars.origin, `/${ctx.previous.recipeId.replace(/^demo-/, "")}`)
        : probeRecipe(rt.vars.origin, ctx.live.path)
      : // A chooser login resumes on its list's layout, never on the recipe's sign-in form.
        ctx.previous?.chooser
        ? undefined
        : // A resumed login runs on the other start path it started on, if any (ADR 0060
          // amendment of 2026-11-18).
          await rt.recipes.recipe(
            ctx.document.origin,
            ctx.live.path,
            ctx.previous?.recipeId,
            ctx.previous?.layout,
            ctx.previous?.start,
          );

  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };

  const layout = await chooseLayout(rt, ctx);
  if (layout) return layout;
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };

  const laterStep = await chooseLaterStep(rt, ctx);
  if (laterStep) return laterStep;
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };

  // A page that shows only a recipe's `passkey` handler starts a login there (ADR 0049
  // amendment of 2026-12-19): `start` is set then.
  const handlerStale = await admitHandlerStart(rt, ctx);
  if (handlerStale) return handlerStale;

  // A new attempt starts only once the document reports a first step of its recipe ready:
  // any route's or variant's, or the path alone when one of them needs no element. Until
  // then it watches the first steps of every recipe for its origin; this reads no
  // settings, policy catalog or vault.
  if (
    !ctx.previous &&
    (!ctx.recipe ||
      (recipeStartSteps(ctx.recipe).every((step) => loginReadiness(step).targets.length) &&
        ctx.start?.path !== ctx.live.path))
  )
    return watchPage(rt, ctx);

  // A resumed attempt keeps its own recipe revision; a replaced or different recipe never
  // takes it over. A newer revision that only adds handlers or markers is taken over
  // when this worker still holds the recorded one to compare (ADR 0027); after a restart
  // only the recorded revision resumes.
  ctx.revised = false;

  let replaced = false;

  if (
    ctx.previous &&
    ctx.recipe &&
    ctx.previous.recipeId === ctx.recipe.id &&
    ctx.previous.recipeRevision !== ctx.recipe.revision
  ) {
    const known = rt.attempts.get(ctx.document.tabId);
    const held =
      known?.metadata.id === ctx.previous.id &&
      known.recipe.id === ctx.previous.recipeId &&
      known.recipe.revision === ctx.previous.recipeRevision
        ? known.recipe
        : undefined;
    const runs = runningRevision(ctx.previous, held, ctx.recipe);
    if (runs === "recorded") ctx.recipe = held;
    else if (runs === "next") ctx.revised = true;
    else {
      ctx.recipe = undefined;
      replaced = true;
    }
  }

  if (
    !ctx.recipe ||
    ctx.recipe.origin !== ctx.document.origin ||
    (ctx.previous && ctx.previous.recipeId !== ctx.recipe.id)
  ) {
    // A resumed login its recipe no longer runs ends here: a revision replaced its own, or
    // after a restart is one this worker cannot compare, or the recipe or its layout was
    // withdrawn. Left running, every later page of the tab would resume it and be refused,
    // the recipe's first step included, until the tab closed. It moves to this page and
    // stops as under other settings, so it never submits again; the rules for a stopped
    // login apply from the tab's next page on (ADR 0021 D, ADR 0022). A lookup that could
    // not read the recipes leaves it to resume (owner, 2026-10-23).
    const ends =
      ctx.previous &&
      !(probeMode && ctx.document.origin === rt.vars.origin) &&
      (replaced ||
        // A chooser login's chooser no longer has the route of its click: a revision
        // dropped it, as the one the login ran had it.
        (ctx.previous.chooser !== undefined && ctx.chooser !== undefined && !ctx.recipe) ||
        (!ctx.recipe &&
          (await rt.recipes
            .withdrawn?.(ctx.document.origin, ctx.previous.recipeId, ctx.previous.layout)
            .catch(() => false))));
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    const latest = ends ? recordFor(rt, ctx.document.tabId, ctx.document.origin) : undefined;
    if (latest && latest.id === ctx.previous?.id && !terminal(latest)) {
      const run = rt.attempts.get(ctx.document.tabId);
      const own = run?.metadata.id === latest.id ? run : undefined;
      let ended = transitionLoginAttempt(own?.metadata ?? recoverLoginAttempt(latest), {
        type: "NAVIGATED",
        document: ctx.document,
      });
      if (!terminal(ended)) ended = transitionLoginAttempt(ended, { type: "POLICY_CHANGED" });
      if (own) own.metadata = ended;
      rt.continuations.delete(ended.id);
      reportAttempt(rt, ended, own?.recipe, { cause: "recipe-changed" });
      try {
        await keep(rt, ended);
      } catch {
        return ctx.refuse("storage-unavailable");
      }
      // A conditional request of the page waits for how this login ends (ADR 0034).
      reviewRequests(rt);
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    }
    return ctx.refuse("recipe-not-found");
  }

  return admitStart(rt, ctx as AdmitStartContext);
}
