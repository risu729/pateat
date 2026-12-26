import {
  layoutFirstSteps,
  layoutStartTargets,
  chooserRoute,
  fillsNoIdentifier,
  laterStartSteps,
  startRoutes,
  type ChooserClick,
  type LoginChooserRecipe,
  type LoginRecipe,
  type LoginStep,
} from "@pateat/contracts";
import { firstReadiness, laterReadiness, startReadiness } from "../wire";
import { probeMode } from "./constants";
import { type LiveDocument, type Readiness } from "./types";
import { listBesideForm, listReadiness, rankedLayouts, showsNow } from "./markers";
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

/** The clicks of a login that starts on a branch the list's path already shows (ADR 0028). */
const SHOWN_BRANCHES = ["other-shown", "account-shown"] as const satisfies ChooserClick[];
export type ShownBranch = (typeof SHOWN_BRANCHES)[number];

/**
 * The branch whose form the page shows now where the list would be, as after the person
 * pressed one of the list's buttons, or where the site skipped the list for the account it
 * already knows (ADR 0028). The `other` branch goes first: its form asks for the account.
 */
async function branchShown(
  rt: Runtime,
  live: LiveDocument,
  chooser: LoginChooserRecipe,
): Promise<{ click: ShownBranch; route: LoginRecipe } | undefined> {
  for (const click of SHOWN_BRANCHES) {
    const route = chooserRoute(chooser, click);
    if (!route) continue;
    const readiness = firstReadiness(route.steps);
    // Only a step that waits for an element: one that needs none would show on any page.
    // oxlint-disable-next-line no-await-in-loop -- two branches, the first that shows counts
    if (readiness.targets.length && (await showsNow(rt, live, readiness))) return { click, route };
  }
  return undefined;
}

/** The first of a list's `layouts` one of whose branches' forms the page shows now. */
async function formInFront(
  rt: Runtime,
  live: LiveDocument,
  layouts: readonly LoginChooserRecipe[],
): Promise<{ layout: LoginChooserRecipe; click: ShownBranch } | undefined> {
  for (const layout of layouts) {
    // oxlint-disable-next-line no-await-in-loop -- few layouts, the first that shows counts
    const shown = await branchShown(rt, live, layout);
    if (shown) return { layout, click: shown.click };
  }
  return undefined;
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
  // are chosen below. A list never shows beside a password or code input or one marked for a
  // username; beside another branch's e-mail input, `listBesideForm` tells which goes first.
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
      const layouts = (lists ?? []).map((entry) => entry.recipe);
      if (!layouts.length) layouts.push(list);
      const buttons = layouts.flatMap((entry) => listReadiness(rt, entry).targets);
      const listed = await showsNow(rt, ctx.live, { ...listReadiness(rt, list), targets: buttons });
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      // Nor the form's layouts when the page shows the form of one of the list's branches in
      // its place and none of the form's first steps: the branch starts there below (ADR
      // 0028).
      const front = await formInFront(rt, ctx.live, layouts);
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      const shows =
        listed &&
        (!front || (await showsNow(rt, ctx.live, listBesideForm(rt, front.layout, ...layouts))));
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      const branch = shows ? undefined : front;
      // Every layout of the form counts (ADR 0060), not only the newest.
      const forms = branch
        ? ((await Promise.resolve(rt.recipes.layouts?.(ctx.document.origin, ctx.live.path)).catch(
            () => undefined,
          )) ?? [{ recipe: ctx.recipe }])
        : [];
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      let formShows = false;
      /* eslint-disable no-await-in-loop */
      // The password alone may be the form's own later step, which starts as such and only
      // where nothing says that the page is signed in (ADR 0049).
      const formStarts = (form: LoginRecipe) => [
        ...startReadiness(form),
        ...(branch?.click === "account-shown" ? laterStartSteps(form).map(laterReadiness) : []),
      ];
      for (const readiness of forms.flatMap((form) => formStarts(form.recipe))) {
        formShows = await showsNow(rt, ctx.live, readiness);
        if (formShows) break;
      }
      /* eslint-enable no-await-in-loop */
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      if (shows || (branch && !formShows)) ctx.recipe = undefined;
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
  let listLayouts: LoginChooserRecipe[] = [];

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
        // A form in front of the hidden list belongs to the layout that knows it, though the
        // buttons elsewhere on the page may fit another layout better.
        const newest = candidates.toSorted((left, right) => right.createdAt - left.createdAt);
        listLayouts = [...ranked, ...newest].map((candidate) => candidate.recipe);
        const front = await formInFront(rt, ctx.live, listLayouts);
        const hidden =
          front &&
          !(await showsNow(rt, ctx.live, listBesideForm(rt, front.layout, ...listLayouts)));
        if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
        ctx.chooser = (hidden ? front.layout : ranked[0]?.recipe) ?? ctx.chooser;
      }
    }
    if (ctx.chooser)
      ctx.recipe = chooserRoute(ctx.chooser, ctx.previous?.chooser?.click ?? "entry");
  }

  // The chooser's path shows the form of one of its branches instead of the list: a new
  // login starts on that branch and clicks nothing on the list (ADR 0028). While the list
  // shows (`listBesideForm`), it goes first.
  ctx.shownBranch = undefined;

  if (ctx.chooser && !ctx.previous && ctx.start?.path === ctx.live.path) {
    const shown = await branchShown(rt, ctx.live, ctx.chooser);
    const instead =
      shown && !(await showsNow(rt, ctx.live, listBesideForm(rt, ctx.chooser, ...listLayouts)));
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    if (instead) {
      ctx.recipe = shown.route;
      ctx.shownBranch = shown.click;
    }
  }

  return undefined;
}
