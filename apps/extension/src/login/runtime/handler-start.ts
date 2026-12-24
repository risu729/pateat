import { handlerStartSteps } from "@pateat/contracts";
import { handlerReadiness } from "../wire";
import { probeMode } from "./constants";
import { note } from "./generation";
import { routesOf } from "./generation-scope";
import { showsMarker, showsNow } from "./markers";
import type { AdmitContext } from "./admit-context";
import type { LayoutChoice, Readiness } from "./types";
import type { Runtime } from "./state";

/**
 * A page that shows a recipe's `passkey` handler and none of the origin's recipes' first
 * or later steps, as a sign-in page for a remembered account that asks only for its passkey
 * (Oracle Cloud's "FIDO Authenticator Verification", 2026-12-19), starts a new login at
 * that handler (ADR 0049 amendment of 2026-12-19, owner's choice "A: start from the
 * passkey branch"). Only in the tab's top document, with no login record of the tab left,
 * so a watched or stopped login is never released this way, outside a chooser's list,
 * while the handler still shows as its readiness asks (its button, and no writable text
 * input), the handlers of one recipe alone show, and no signed-in marker of the origin's
 * recipes shows. Then `recipe`, `handler`, `start` and, when several layouts' handlers
 * show, `layoutChoices` are set, and the login is planned as any new one
 * (`handlerPlanMiss`). Otherwise the page is not started, and why is logged as
 * `login.refused` `not-started` `handler-<why>`. Answers a refusal only for a stale
 * document.
 */
export async function admitHandlerStart(
  rt: Runtime,
  ctx: AdmitContext,
): Promise<Readiness | undefined> {
  const at = ctx.handlerStart;
  if (!at || at.path !== ctx.live.path || ctx.previous || ctx.start) return undefined;
  if (probeMode && ctx.document.origin === rt.vars.origin) return undefined;
  const miss = (why: string) => {
    note(rt, ctx.document, ctx.live.url, "not-started", `handler-${why}`);
    return undefined;
  };
  if (ctx.recorded) return miss("recorded");
  if (ctx.document.frameId !== 0 || ctx.live.topUrl) return miss("frame");
  if (ctx.chooser) return miss("chooser");
  const stale = (): Readiness | undefined =>
    rt.documents.get(ctx.key) === ctx.live ? undefined : { ok: false, reason: "stale-document" };
  const candidates = await Promise.resolve(
    rt.recipes.handlers?.(ctx.document.origin, ctx.live.path) ?? [],
  ).catch(() => []);
  if (stale()) return stale();
  const shown: (LayoutChoice & { handler: number })[] = [];
  /* eslint-disable no-await-in-loop */
  for (const recipe of candidates)
    for (const { handler, step } of handlerStartSteps(recipe)) {
      if (step.path !== ctx.live.path) continue;
      if (await showsNow(rt, ctx.live, handlerReadiness(step))) {
        shown.push({ recipe, handler });
        break;
      }
    }
  if (stale()) return stale();
  if (!shown.length) return miss("missing");
  // Two recipes' handlers start neither, as two first steps do (ADR 0013). Of one recipe's
  // layouts whose handler shows, the first whose plan passes for the account is taken, as
  // among a later step's layouts (ADR 0060).
  if (new Set(shown.map((entry) => entry.recipe.id)).size > 1) return miss("ambiguous");
  // A page that shows a signed-in marker of any of the origin's recipes is signed in.
  const routes = await routesOf(rt, ctx.document.origin);
  if (stale()) return stale();
  if (!routes) return miss("unread");
  for (const recipe of routes) {
    const marked = await showsMarker(rt, ctx.live, recipe);
    if (stale()) return stale();
    if (marked) return miss("signed-in");
  }
  /* eslint-enable no-await-in-loop */
  ctx.recipe = shown[0]!.recipe;
  ctx.handler = shown[0]!.handler;
  ctx.layoutChoices = shown.length > 1 ? shown : [];
  ctx.layoutCount = Math.max(ctx.layoutCount, shown.length);
  ctx.later = undefined;
  ctx.start = { path: at.path };
  return undefined;
}

/**
 * Why the plan of a login that starts at a `passkey` handler does not fit it (ADR 0049
 * amendment of 2026-12-19), for `login.refused` `no-route` `handler-start:<why>`, or
 * undefined when it does. The plan is the `password` route, chosen as for any new login
 * but without the first page's passkey button (`handlerStart` of `planFor`), whose
 * variant's steps it records but never runs, so the item needs none of their values:
 * `fill-only` for a login that only fills, `route` for a plan that took another route or
 * would stop, and `no-passkey` for an item without a passkey for the page, which answers
 * the page's request after the press. The relogin guard, a paused site and a tab that
 * asks refuse before, as for any new login (ADR 0062).
 */
export function handlerPlanMiss(plan: {
  route: { route: string };
  facts?: { passkey: boolean };
  stopAt?: unknown;
  fillOnly?: unknown;
  signInFill?: unknown;
  handoff?: unknown;
}): string | undefined {
  if (plan.fillOnly !== undefined || plan.signInFill !== undefined) return "fill-only";
  if (plan.route.route !== "password" || plan.handoff !== undefined || plan.stopAt !== undefined)
    return "route";
  return plan.facts?.passkey ? undefined : "no-passkey";
}
