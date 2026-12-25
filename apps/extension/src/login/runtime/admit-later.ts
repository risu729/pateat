import {
  passwordVariants,
  languageDecides,
  rankLayouts,
  laterStartSteps,
  routeSteps,
  type LoginRecipe,
} from "@pateat/contracts";
import { firstReadiness, laterReadiness, loginReadiness } from "../wire";
import { probeMode } from "./constants";
import { type Readiness, type LayoutChoice } from "./types";
import { showsNow, showsAnyMarker, observedLanguage } from "./markers";
import type { Runtime } from "./state";
import type { AdmitContext } from "./admit-context";

/**
 * Chooses in `ctx` the later step a new login starts at, on a page that shows one and none of
 * the recipe's first steps (ADR 0049). Answers when the document changed or shows no step.
 */
export async function chooseLaterStep(
  rt: Runtime,
  ctx: AdmitContext,
): Promise<Readiness | undefined> {
  // A page that shows a later `fill` step of a recipe and none of the recipe's first
  // steps, as a password page shown again after a logout for an account the site
  // remembers, starts a new login at that step (ADR 0049, owner 2026-10-18). A first step
  // that shows goes first, another recipe's too; a chooser's branches never start there.
  ctx.later = undefined;

  if (
    !ctx.previous &&
    !ctx.chooser &&
    ctx.start?.path === ctx.live.path &&
    !(probeMode && ctx.document.origin === rt.vars.origin) &&
    rt.recipes.later
  ) {
    const candidates = await rt.recipes.later(ctx.document.origin, ctx.live.path).catch(() => []);
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    if (candidates.length) {
      // The start page's passkey button may stay beside a later step, as on a page that
      // shows it at each stage: only a `password` variant's first step goes first, and the
      // button is offered to the account as on the first page (ADR 0027).
      let firstShows = false;
      // Any layout the start page ranked best counts (ADR 0060), not only the first.
      const layoutsHere = [
        ...(ctx.recipe ? [ctx.recipe] : []),
        ...ctx.layoutChoices.slice(1).map((choice) => choice.recipe),
      ];
      /* eslint-disable no-await-in-loop */
      for (const variant of layoutsHere.flatMap((layout) => passwordVariants(layout))) {
        firstShows = await showsNow(rt, ctx.live, firstReadiness(variant.steps));
        if (firstShows) break;
      }
      const showing: {
        recipe: LoginRecipe;
        variants: Map<number, number[]>;
        partial: Set<string>;
      }[] = [];
      if (!firstShows)
        for (const candidate of candidates) {
          // A page that shows one of the recipe's signed-in markers, those of any of its
          // layouts (ADR 0060), is signed in, as a single-page app asking for the password
          // again before a sensitive action: no login starts there.
          if (await showsAnyMarker(rt, ctx.live, candidate)) continue;
          const variants = new Map<number, number[]>();
          // A step that shows whole goes before the same step with its password alone.
          const whole = new Set<string>();
          const partial = new Set<string>();
          for (const entry of laterStartSteps(candidate)) {
            const { variant, index, step, partial: part } = entry;
            const at = `${variant}:${index}`;
            if (step.path !== ctx.live.path || whole.has(at)) continue;
            if (await showsNow(rt, ctx.live, laterReadiness(entry))) {
              if (part) partial.add(at);
              else whole.add(at);
              const indices = variants.get(variant) ?? [];
              if (!indices.includes(index)) variants.set(variant, [...indices, index]);
            }
          }
          if (variants.size) showing.push({ recipe: candidate, variants, partial });
        }
      /* eslint-enable no-await-in-loop */
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      const buttonShows = async (button: LoginRecipe | undefined) =>
        button?.passkey !== undefined &&
        button.passkey.path === ctx.live.path &&
        (await showsNow(
          rt,
          ctx.live,
          loginReadiness(routeSteps(button, { route: "passkey" })[0]!),
        ));
      // Two recipes whose later steps show start neither, as two first steps do (ADR 0013).
      // Layouts of one recipe are told apart as at its start page (ADR 0060): by how many
      // of their later steps show, the page's language and age, then the account's plan.
      const shownRecipes = new Set(showing.map((entry) => entry.recipe.id));
      if (shownRecipes.size === 1) {
        let ranked = showing;
        if (showing.length > 1) {
          // Each layout's language and creation time, from the recipe's layouts.
          const group = await Promise.resolve(
            rt.recipes.layouts?.(ctx.document.origin, showing[0]!.recipe.steps[0]!.path),
          ).catch(() => undefined);
          const metaOf = (entry: LoginRecipe) =>
            group?.find((candidate) => candidate.recipe.layout === entry.layout);
          const laterCandidates = showing.map((entry) => {
            const meta = metaOf(entry.recipe);
            return {
              recipe: entry,
              ...(meta?.language ? { language: meta.language } : {}),
              createdAt: meta?.createdAt ?? 0,
            };
          });
          // Each shows later steps, whole or with their password alone, so only how many
          // show tells them apart.
          const laterShown = showing.map((entry) => ({
            starts: true,
            missing: 0,
            shown: [...entry.variants.values()].reduce((sum, steps) => sum + steps.length, 0),
          }));
          let order = rankLayouts(laterCandidates, laterShown);
          if (languageDecides(order))
            order = rankLayouts(
              laterCandidates,
              laterShown,
              await observedLanguage(rt, ctx.live, "login"),
            );
          ranked = order.map(({ recipe: entry }) => entry);
        }
        ctx.layoutCount = Math.max(ctx.layoutCount, showing.length);
        const choices: LayoutChoice[] = await Promise.all(
          ranked.map(async (entry) => ({
            recipe: entry.recipe,
            later: {
              variants: entry.variants,
              partial: entry.partial,
              button: await buttonShows(entry.recipe),
            },
          })),
        );
        ctx.layoutChoices = choices.length > 1 ? choices : [];
        ctx.recipe = choices[0]!.recipe;
        ctx.later = choices[0]!.later;
      } else if (showing.length > 1) ctx.recipe = undefined;
      else if (!firstShows && !(await buttonShows(ctx.recipe)))
        // No step that may start a login shows, as when the one that announced the page
        // went, or it shows beside a signed-in marker: the document tries again, up to
        // its limit (START_TRIES).
        return { ok: false, reason: "stale-document" };
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    }
  }

  return undefined;
}
