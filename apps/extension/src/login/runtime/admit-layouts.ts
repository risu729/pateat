import {
  layoutFirstSteps,
  layoutStartTargets,
  chooserRoute,
  fillsNoIdentifier,
  startRoutes,
  type LoginChooserRecipe,
  type LoginRecipe,
  type LoginStep,
} from "@pateat/contracts";
import { firstReadiness, startReadiness } from "../wire";
import { probeMode } from "./constants";
import { type LiveDocument, type Readiness } from "./types";
import { rankedLayouts, listReadiness, showsNow } from "./markers";
import type { Runtime } from "./state";
import type { AdmitContext } from "./admit-context";

/**
 * The first steps of `layouts` that type a password or code and no identifier
 * (`fillsNoIdentifier`) and are no start on the page now, as while its form also asks for an
 * identifier (ADR 0049 amendment of 2026-12-25). Their elements alone, which rank the
 * layouts, would show them as starts.
 */
async function refusedAlone(
  rt: Runtime,
  live: LiveDocument,
  layouts: readonly LoginRecipe[],
): Promise<ReadonlySet<LoginStep>> {
  const refused = new Set<LoginStep>();
  for (const steps of layouts.flatMap(startRoutes))
    // oxlint-disable-next-line no-await-in-loop -- few steps, each asked of the page once
    if (fillsNoIdentifier(steps) && !(await showsNow(rt, live, firstReadiness(steps))))
      refused.add(steps[0]!);
  return refused;
}

/**
 * Chooses what a login on this page starts on, in `ctx`: the recipe's layout, or its list of
 * accounts or that list's "another account" form. Answers only when the document changed.
 */
export async function chooseLayout(rt: Runtime, ctx: AdmitContext): Promise<Readiness | undefined> {
  // A recipe may hold a list of accounts beside its sign-in form, as the same URL shows
  // either by the state of the browser's session (ADR 0028, owner 2026-11-04). A new login
  // there runs the list when it shows: no sign-in input, and one of the list's buttons or
  // an account listed by email, as the document reads a list. Otherwise the form's layouts
  // are chosen below. A list never shows beside a sign-in input, so the two never tie.
  if (ctx.recipe && !ctx.previous && !(probeMode && ctx.document.origin === rt.vars.origin)) {
    const list = await Promise.resolve(
      rt.recipes.chooser?.(ctx.document.origin, ctx.live.path),
    ).catch(() => undefined);
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    if (list?.id === ctx.recipe.id) {
      const lists = await Promise.resolve(
        rt.recipes.choosers?.(ctx.document.origin, ctx.live.path),
      ).catch(() => undefined);
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      const buttons = (lists?.length ? lists.map((entry) => entry.recipe) : [list]).flatMap(
        (entry) => listReadiness(rt, entry).targets,
      );
      const shows = await showsNow(rt, ctx.live, { ...listReadiness(rt, list), targets: buttons });
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      // Nor the form's layouts when the page shows the list's `other` branch's form in its
      // place, as after the person pressed the button for another account, and none of the
      // form's first steps: the branch starts there below (ADR 0028).
      const branch = chooserRoute(list, "other-shown")?.steps;
      const branchReadiness = branch?.length ? firstReadiness(branch) : undefined;
      const branchShows =
        !shows &&
        branchReadiness !== undefined &&
        branchReadiness.targets.length > 0 &&
        (await showsNow(rt, ctx.live, branchReadiness));
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      // Every layout of the form counts (ADR 0060), not only the newest.
      const forms = branchShows
        ? ((await Promise.resolve(rt.recipes.layouts?.(ctx.document.origin, ctx.live.path)).catch(
            () => undefined,
          )) ?? [{ recipe: ctx.recipe }])
        : [];
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      let formShows = false;
      /* eslint-disable no-await-in-loop */
      for (const readiness of forms.flatMap((form) => startReadiness(form.recipe))) {
        formShows = await showsNow(rt, ctx.live, readiness);
        if (formShows) break;
      }
      /* eslint-enable no-await-in-loop */
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      if (shows || (branchShows && !formShows)) ctx.recipe = undefined;
    }
  }

  // A new login on a recipe with several layouts (ADR 0060) takes the one whose start
  // page elements show most, then one of the page's language, then the newest; the
  // others follow in that order, and the first whose plan passes for the account runs.
  // A resumed login keeps its own layout.
  ctx.layoutChoices = [];

  ctx.layoutCount = 1;

  if (
    ctx.recipe &&
    !ctx.previous &&
    ctx.start?.path === ctx.live.path &&
    !(probeMode && ctx.document.origin === rt.vars.origin) &&
    rt.recipes.layouts
  ) {
    const candidates = await rt.recipes.layouts(ctx.document.origin, ctx.live.path).catch(() => []);
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    if (candidates.length > 1) {
      ctx.layoutCount = candidates.length;
      const refused = await refusedAlone(
        rt,
        ctx.live,
        candidates.map((candidate) => candidate.recipe),
      );
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      const ranked = await rankedLayouts(
        rt,
        ctx.live,
        candidates,
        layoutStartTargets,
        (layout) => layoutFirstSteps(layout, refused),
        "login",
      );
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      ctx.layoutChoices = ranked.map(({ recipe: layout }) => ({ recipe: layout }));
      ctx.layoutsLeft = candidates
        .filter(({ recipe }) => !ranked.some((entry) => entry.recipe === recipe))
        .toSorted((left, right) => right.createdAt - left.createdAt)
        .map(({ recipe }) => ({ recipe }));
      ctx.recipe = ctx.layoutChoices[0]?.recipe ?? ctx.recipe;
    }
  }

  // A chooser recipe (ADR 0028): a new login on its list runs the route of its account
  // entry until it decides what to click, and a resumed one the route of its click.
  ctx.chooser = undefined;

  if (
    !ctx.recipe &&
    !(probeMode && ctx.document.origin === rt.vars.origin) &&
    (!ctx.previous || ctx.previous.chooser)
  ) {
    ctx.chooser = await Promise.resolve(
      rt.recipes.chooser?.(
        ctx.document.origin,
        ctx.live.path,
        ctx.previous?.recipeId,
        ctx.previous?.layout,
        ctx.previous?.start,
      ),
    ).catch(() => undefined);
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    // A new login on a chooser with several layouts takes the one whose list buttons
    // show most, then one of the page's language, then the newest (ADR 0060). Which
    // account the list holds is decided only once the layout is, so the account's plan
    // does not choose here.
    if (ctx.chooser && !ctx.previous && ctx.start?.path === ctx.live.path && rt.recipes.choosers) {
      const candidates = await rt.recipes
        .choosers(ctx.document.origin, ctx.live.path)
        .catch(() => []);
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      if (candidates.length > 1) {
        ctx.layoutCount = candidates.length;
        // The list's buttons are its first step: a layout whose buttons all show fits.
        const buttons = (candidate: LoginChooserRecipe) => listReadiness(rt, candidate).targets;
        const ranked = await rankedLayouts(
          rt,
          ctx.live,
          candidates,
          buttons,
          (candidate) => [buttons(candidate)],
          "accounts",
        );
        if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
        ctx.chooser = ranked[0]?.recipe ?? ctx.chooser;
      }
    }
    if (ctx.chooser)
      ctx.recipe = chooserRoute(ctx.chooser, ctx.previous?.chooser?.click ?? "entry");
  }

  // The chooser's path shows its `other` branch's form instead of the list, as after the
  // person pressed the button for another account there: a new login starts on that
  // branch and clicks nothing on the list (ADR 0028). While the list shows, it goes first.
  ctx.shownOther = false;

  const shownRoute = ctx.chooser && chooserRoute(ctx.chooser, "other-shown");

  const shownStart = shownRoute && firstReadiness(shownRoute.steps);

  if (
    ctx.chooser &&
    shownStart?.targets.length &&
    !ctx.previous &&
    ctx.start?.path === ctx.live.path
  ) {
    const shows =
      (await showsNow(rt, ctx.live, shownStart)) &&
      !(await showsNow(rt, ctx.live, listReadiness(rt, ctx.chooser)));
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    if (shows) {
      ctx.recipe = shownRoute;
      ctx.shownOther = true;
    }
  }

  return undefined;
}
