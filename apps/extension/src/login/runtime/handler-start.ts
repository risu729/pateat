import { handlerStartSteps, type LoginHandler, type StartHandlerKind } from "@pateat/contracts";
import { handlerReadiness } from "../wire";
import { probeMode } from "./constants";
import { note } from "./generation";
import { askedByPerson, codeStartsHeld } from "./code-start";
import { confirmRecipeOn, routesOf } from "./generation-scope";
import { showsMarker, showsNow } from "./markers";
import type { AdmitContext } from "./admit-context";
import type { LayoutChoice, LiveDocument, Readiness } from "./types";
import type { Runtime } from "./state";

/**
 * Why a page is no start at a handler of `kind` for what it shows of a sign-in: `signed-in`,
 * a signed-in marker of any of the origin's recipes, or `unread` when they cannot be read. One
 * that mails a code may show a marker all the same, as JAL's, whose member is signed in while
 * it asks for the code (#2063).
 */
export async function signedInMiss(
  rt: Runtime,
  live: LiveDocument,
  kind: StartHandlerKind,
): Promise<"signed-in" | "unread" | undefined> {
  if (kind === "sent-code") return undefined;
  const routes = await routesOf(rt, live.document.origin);
  if (!routes) return "unread";
  for (const recipe of routes)
    // oxlint-disable-next-line no-await-in-loop -- few recipes, each asked of the page once
    if (await showsMarker(rt, live, recipe)) return "signed-in";
  return undefined;
}

/**
 * A page that shows a recipe's handler and none of the origin's recipes' first or later
 * steps starts a new login at that handler (ADR 0049): a `passkey` one, as a sign-in page
 * for a remembered account that asks only for its passkey (Oracle Cloud's "FIDO
 * Authenticator Verification", 2026-12-19; owner's choice "A: start from the passkey
 * branch"), or a code one, `sent-code` or `totp`, as JAL's emailed code or Meta's
 * authenticator code opened without a sign-in step before it (amendment of 2026-12-24;
 * owner's choice "fill in and submit both"). Only in the tab's top document, with no login
 * record of the tab left, so a watched or stopped login is never released this way,
 * outside a chooser's list, while the handler still shows as its readiness asks, the
 * handlers of one recipe alone show, or the same sent code's of several (amendment of
 * 2026-12-26), and no signed-in marker of the origin's recipes shows, which a site that mails
 * a code to a signed-in person may show beside it. A code handler also starts nothing on a
 * path a `confirm` recipe starts on (ADR 0035), nor while an earlier code start of the site
 * holds it (`codeStartsHeld`), unless the person asked for this login. Then `recipe`,
 * `handler`, `start` and, when several layouts' handlers show, `layoutChoices` are set, and
 * the login is planned as any new one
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
  if (
    at.kind !== "passkey" &&
    !askedByPerson(rt, ctx.document.tabId, ctx.manual !== undefined) &&
    codeStartsHeld(rt, ctx.document.origin, ctx.incognito === true)
  )
    return miss("held");
  const stale = (): Readiness | undefined =>
    rt.documents.get(ctx.key) === ctx.live ? undefined : { ok: false, reason: "stale-document" };
  const candidates = await Promise.resolve(
    rt.recipes.handlers?.(ctx.document.origin, ctx.live.path) ?? [],
  ).catch(() => []);
  if (stale()) return stale();
  const shown: (LayoutChoice & { handler: number })[] = [];
  /* eslint-disable no-await-in-loop */
  for (const recipe of candidates)
    for (const entry of handlerStartSteps(recipe)) {
      if (entry.kind !== at.kind || entry.step.path !== ctx.live.path) continue;
      if (await showsNow(rt, ctx.live, handlerReadiness(entry))) {
        shown.push({ recipe, handler: entry.handler });
        break;
      }
    }
  if (stale()) return stale();
  if (!shown.length) return miss("missing");
  // Two recipes' handlers start neither, as two first steps do (ADR 0013), unless a sent code's
  // are the same in every part (amendment of 2026-12-26; which code an authenticator app's
  // types depends on the recipe's bindings too) but the channel, which limits no wait (ADR 0092
  // amendment of 2026-12-27). Of those, and of one recipe's layouts whose handler shows, the
  // first whose plan passes for the account is taken, as among a later step's layouts (ADR 0060).
  if (new Set(shown.map((entry) => entry.recipe.id)).size > 1) {
    const handlers = shown.map(({ recipe, handler }) =>
      JSON.stringify({ ...recipe.handlers?.[handler], channel: undefined }),
    );
    if (at.kind !== "sent-code" || new Set(handlers).size > 1) return miss("ambiguous");
  }
  if (at.kind !== "passkey") {
    const confirm = await confirmRecipeOn(rt, ctx.document.origin, ctx.live.path);
    if (stale()) return stale();
    if (confirm) return miss("confirm");
  }
  /* eslint-enable no-await-in-loop */
  const signedIn = await signedInMiss(rt, ctx.live, at.kind);
  if (stale()) return stale();
  if (signedIn) return miss(signedIn);
  ctx.recipe = shown[0]!.recipe;
  ctx.handler = shown[0]!.handler;
  ctx.layoutChoices = shown.length > 1 ? shown : [];
  const layouts = shown.filter(({ recipe }) => recipe.id === shown[0]!.recipe.id);
  ctx.layoutCount = Math.max(ctx.layoutCount, layouts.length);
  ctx.later = undefined;
  ctx.start = { path: at.path };
  return undefined;
}

/**
 * Why the plan of a login that starts at a handler does not fit it (ADR 0049 amendments of
 * 2026-12-19 and 2026-12-24), for `login.refused` `no-route` `handler-start:<why>`, or
 * undefined when it does. The plan is the `password` route, chosen as for any new login
 * but without the first page's passkey button (`handlerStart` of `planFor`), whose
 * variant's steps it records but never runs, so the item needs none of their values:
 * `fill-only` for a login that only fills, `route` for a plan that took another route or
 * would stop, `no-passkey` for an item without a passkey for the page, which answers the
 * page's request after the press, `no-totp` for one that makes no code, and
 * `no-code-waits` without the paired service that brings a mailed or texted code. The
 * relogin guard, a paused site and a tab that asks refuse before, as for any new login (ADR
 * 0062).
 */
export function handlerPlanMiss(
  plan: {
    route: { route: string };
    facts?: { passkey: boolean; totp: boolean };
    stopAt?: unknown;
    fillOnly?: unknown;
    signInFill?: unknown;
    handoff?: unknown;
  },
  kind: LoginHandler["kind"] | undefined,
  { waits }: { waits: boolean },
): string | undefined {
  if (plan.fillOnly !== undefined || plan.signInFill !== undefined) return "fill-only";
  if (plan.route.route !== "password" || plan.handoff !== undefined || plan.stopAt !== undefined)
    return "route";
  if (kind === "sent-code") return waits ? undefined : "no-code-waits";
  if (kind === "totp") return plan.facts?.totp ? undefined : "no-totp";
  return plan.facts?.passkey ? undefined : "no-passkey";
}
