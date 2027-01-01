import {
  attemptRouteChoice,
  chooserRoute,
  passkeyAnswersRequest,
  passwordVariants,
  routeSteps,
  type LoginRecipe,
  type SettingsResponse,
} from "@pateat/contracts";
import {
  firstReadiness,
  loginReadiness,
  passkeyInstead,
  startReadiness,
  type LoginReadiness,
} from "../wire";
import { missNow, showsNow } from "./markers";
import { manualAuthorizationCurrent } from "./manual-scope";
import { dropSitePick } from "./admit-unfit";
import { planFor } from "./plan";
import { sentRouteMiss } from "./sent-miss";
import { secretStart } from "./steps";
import type { PickedAccount } from "./session-schemas";
import type { AdmitStartContext } from "./admit-context";
import type { Runtime } from "./state";
import type { LayoutChoice } from "./types";

/** What an admission plans its login from, fixed before the first plan. */
export interface PlanScope {
  readonly snapshot: Extract<SettingsResponse, { ok: true }>;
  /** The tab asks for an account, refused with this reason unless a pick logs in. */
  readonly asking: "account-asked" | "relogin-limit" | undefined;
  /** The document is filled while the tab asks (`fillsWhileAsking`). */
  readonly fill: boolean;
  /** Automatic login of the site is paused and no login goes on here (ADR 0062). */
  readonly pausedStart: boolean;
  /** The page's own passkey request waits for an answer (ADR 0034). */
  readonly pageRequest: boolean;
}

export type StartPlan = Awaited<ReturnType<typeof planFor>>;
export type AllowedPlan = Extract<StartPlan, { ok: true }>;

/**
 * A chooser's list read for its "another account" button alone (ADR 0036), with why the
 * account's own branch cannot take the login.
 */
export type DeferredList = { route: LoginRecipe; detail?: string };

/**
 * What a new login of `plan` waits for at the first step of its route in the layout of
 * `choice`: undefined for one that starts elsewhere, as at a later step, a handler or on a
 * list, whose own checks choose where, or that only answers the page's passkey request.
 */
function startOf(
  { recipe, later, handler }: LayoutChoice,
  { route }: AllowedPlan,
): LoginReadiness | undefined {
  if (later || handler !== undefined) return undefined;
  if (route.route === "passkey" && passkeyAnswersRequest(recipe)) return undefined;
  const steps = routeSteps(recipe, route);
  return steps.length ? firstReadiness(steps) : undefined;
}

/**
 * The passkey buttons a login of `plan` may press instead of typing at its first step, while
 * its form asks for an identifier the login does not type (`pressPasskeyFirst`, ADR 0036
 * amendment of 2026-12-25): only for an item that holds a discoverable passkey, as nothing is
 * sent there first.
 */
function passkeyOf(
  rt: Runtime,
  { live, document }: AdmitStartContext,
  { recipe }: LayoutChoice,
  plan: AllowedPlan,
): LoginReadiness["orPasskey"] {
  if (
    !("facts" in plan) ||
    !plan.facts.passkey ||
    !plan.facts.discoverablePasskey ||
    plan.route.route !== "password" ||
    "fillOnly" in plan ||
    "signInFill" in plan ||
    "stopAt" in plan ||
    document.frameId !== 0 ||
    document.origin !== recipe.origin
  )
    return undefined;
  const buttons = passkeyInstead([recipe], live.path);
  // A button is learned through the service.
  return buttons && (buttons.known.length || rt.generation) ? buttons : undefined;
}

/**
 * Whether a layout shows what a login that types would start at in it. A passkey button alone
 * is none: it may stand on any page, and an account refused there cannot take it.
 */
async function startShows(
  rt: Runtime,
  ctx: AdmitStartContext,
  { recipe, later, handler }: LayoutChoice,
): Promise<boolean> {
  if (later || handler !== undefined) return true;
  for (const { steps } of passwordVariants(recipe))
    // oxlint-disable-next-line no-await-in-loop -- few steps, each asked of the page once
    if (await showsNow(rt, ctx.live, firstReadiness(steps))) return true;
  return false;
}

/**
 * Plans the login over the recipe's layouts, a list's passkey button and a list read for
 * its "another account" button, and sets the recipe, later step and handler it chose in
 * `ctx`. Undefined when the document changed or its **Log in now** request ended meanwhile,
 * or the plan took another request's pick. `starts` alone, the first steps the account's
 * plans begin with, when none of them is a start now and one is refused since its form asks
 * for an identifier the login would not type (ADR 0049 amendment of 2026-12-25), unless the
 * page shows a passkey button the login presses instead (`passkeyOf`).
 */
export async function planStart(
  rt: Runtime,
  ctx: AdmitStartContext,
  { snapshot, asking, fill, pausedStart, pageRequest }: PlanScope,
): Promise<
  | { plan: StartPlan; viaPasskey: boolean; deferred: DeferredList | undefined; starts?: undefined }
  | { starts: LoginReadiness[] }
  | undefined
> {
  const { manual } = ctx;
  const manualCurrent = () => !manual || manualAuthorizationCurrent(rt, ctx.live, manual);

  // A **Log in now** pick plans only the request it came with (ADR 0088), or the login it
  // started, which each later page of the tab resumes under the login's own scope.
  const foreignManual = (pick: PickedAccount | undefined) =>
    pick?.manual === true &&
    pick !== manual?.pick &&
    (ctx.previous === undefined || pick.attemptId !== ctx.previous.id);

  // Each `sent` press sends a mail: only a new login in a top document takes it, in any
  // tab, shown or not (ADR 0092 amendment of 2026-12-18).
  const sentMiss = sentRouteMiss(ctx);

  const planOf = async (
    route: LoginRecipe,
    from: typeof ctx.later,
  ): Promise<StartPlan | undefined> => {
    const fresh = !ctx.previous && ctx.handler === undefined;
    const onList = ctx.chooser !== undefined && !ctx.shownBranch;
    // A login that only fills presses nothing on a list, so it needs no account there.
    const startsAt = (slot: "password" | "totp") =>
      fresh && !onList ? secretStart(route, ctx.live.path, from, slot) : [];
    const place = {
      beside: startsAt("password"),
      codes: startsAt("totp"),
      list: fresh && onList && !fill && ctx.document.frameId === 0,
      moved: !ctx.previous,
    };
    let planned = await planFor(rt, snapshot, ctx.live, route, {
      place,
      ...(sentMiss === undefined ? { sent: true } : { sentMiss }),
      ...(asking ? { asking } : {}),
      ...(fill ? { fill } : {}),
      ...(pausedStart ? { paused: true } : {}),
      ...(ctx.previous ? { route: attemptRouteChoice(ctx.previous) } : {}),
      ...(pageRequest ? { pageRequest } : {}),
      ...(from && !from.button ? { later: true } : {}),
      ...(ctx.handler === undefined ? {} : { handlerStart: true }),
    });
    if (rt.documents.get(ctx.key) !== ctx.live) return undefined;
    if (
      !manualCurrent() ||
      (planned.ok &&
        "chosen" in planned &&
        planned.chosen?.source === "pick" &&
        foreignManual(planned.chosen.pick))
    )
      return undefined;
    if (planned.ok && "fillOnly" in planned && planned.route.route !== "password") {
      planned = await planFor(rt, snapshot, ctx.live, route, {
        place,
        ...(asking ? { asking } : {}),
        ...(pausedStart ? { paused: true } : {}),
        ...(from && !from.button ? { later: true } : {}),
        ...(ctx.handler === undefined ? {} : { handlerStart: true }),
      });
      if (rt.documents.get(ctx.key) !== ctx.live) return undefined;
      if (
        !manualCurrent() ||
        (planned.ok && "chosen" in planned && foreignManual(planned.chosen?.pick))
      )
        return undefined;
    }
    return planned;
  };

  // The first layout whose plan passes for the account runs (ADR 0060); when none passes, the
  // first one's refusal stands. The page announced any route's first step, as a passkey
  // button the account cannot use, so where a layout types a password and no identifier, each
  // plan's own is checked: refused, it leaves the page to the next layout whose own shows,
  // also one that fits the page less (`layoutsLeft`). So does a layout the account cannot
  // run that only fits by such a button.
  let plan: StartPlan | undefined;
  let refused = false;
  const starts: LoginReadiness[] = [];
  const best: LayoutChoice[] = [
    { recipe: ctx.recipe, later: ctx.later, handler: ctx.handler },
    ...ctx.layoutChoices.slice(1),
  ];
  const choices = [...best, ...(ctx.layoutsLeft ?? [])];
  const checks =
    !ctx.previous &&
    !ctx.chooser &&
    choices.some(({ recipe }) => startReadiness(recipe).some((start) => start.alone));
  let chosen: { choice: LayoutChoice; plan: StartPlan } | undefined;
  // The first whose own first step is not there, though not for its form.
  let unshown: typeof chosen;
  const asked: { choice: LayoutChoice; plan: AllowedPlan; start: LoginReadiness }[] = [];
  // The first the account cannot run though its own first step shows, and whether one's does not.
  let unfit: typeof chosen;
  let unfitUnshown = false;
  /* eslint-disable no-await-in-loop */
  for (const [index, choice] of choices.entries()) {
    if (index >= best.length && !refused && (unfit || !unfitUnshown)) break;
    const next = await planOf(choice.recipe, choice.later);
    if (!next) return undefined;
    plan ??= next;
    if (!next.ok) {
      if (!checks || unfit) continue;
      if (await startShows(rt, ctx, choice)) unfit = { choice, plan: next };
      else unfitUnshown = true;
      if (rt.documents.get(ctx.key) !== ctx.live || !manualCurrent()) return undefined;
      continue;
    }
    const start = checks ? startOf(choice, next) : undefined;
    const miss = start && (await missNow(rt, ctx.live, start));
    if (rt.documents.get(ctx.key) !== ctx.live || !manualCurrent()) return undefined;
    if (!start || miss === undefined) {
      chosen = { choice, plan: next };
      break;
    }
    starts.push(start);
    if (start.alone && miss === "identifier") {
      refused = true;
      asked.push({ choice, plan: next, start });
    } else if (index < best.length) unshown ??= { choice, plan: next };
  }
  // A login that presses the page's passkey button instead types nothing on its form.
  for (const entry of chosen ? [] : asked) {
    const orPasskey = passkeyOf(rt, ctx, entry.choice, entry.plan);
    if (!orPasskey) continue;
    const miss = await missNow(rt, ctx.live, { ...entry.start, orPasskey });
    if (rt.documents.get(ctx.key) !== ctx.live || !manualCurrent()) return undefined;
    if (miss !== undefined) continue;
    chosen = entry;
    break;
  }
  // The refusal of a layout whose own first step shows stands: the page is not stale.
  chosen ??= refused ? unfit : unshown;
  if (!chosen && refused) return { starts };
  if (chosen) {
    const { choice } = chosen;
    ({ plan } = chosen);
    ctx.recipe = choice.recipe;
    ctx.later = choice.later;
    if (choice.handler !== undefined) ctx.handler = choice.handler;
  }
  if (!plan) return undefined;

  /* eslint-enable no-await-in-loop */
  // On a list beside its passkey button (ADR 0079), an account that can take the button's
  // passkey-only route takes it instead of the list, as a login recipe's passkey route goes
  // before its password route; another account uses the list. A login that only fills, or
  // asks, presses nothing, and while the button does not show the list is used.
  const passkeyRoute =
    !ctx.previous && ctx.chooser && !ctx.shownBranch
      ? chooserRoute(ctx.chooser, "passkey")
      : undefined;
  let viaPasskey = false;
  if (passkeyRoute && !(plan.ok && ("fillOnly" in plan || "signInFill" in plan))) {
    const pressed = await planFor(rt, snapshot, ctx.live, passkeyRoute, {
      place: { moved: true },
      ...(asking ? { asking } : {}),
      ...(pausedStart ? { paused: true } : {}),
      ...(pageRequest ? { pageRequest } : {}),
    });
    if (rt.documents.get(ctx.key) !== ctx.live) return undefined;
    const fits =
      pressed.ok &&
      !("fillOnly" in pressed) &&
      pressed.route.route === "passkey" &&
      (!plan.ok ||
        (pressed.account.connectionId === plan.account.connectionId &&
          pressed.account.itemId === plan.account.itemId));
    const shown = fits && (await showsNow(rt, ctx.live, loginReadiness(passkeyRoute.steps[0]!)));
    if (rt.documents.get(ctx.key) !== ctx.live) return undefined;
    if (fits && shown) {
      plan = pressed;
      ctx.recipe = passkeyRoute;
      ctx.later = undefined;
      viaPasskey = true;
    }
  }

  // A passkey-only item on a list whose account branch cannot take the stop (ADR 0036,
  // owner 2026-10-13 06:32 UTC: the account's row, else "another account") still reads
  // the list first, planned on the click alone: it goes on only through `other`, and is
  // refused with the account branch's reason, pressing nothing, when its row fits.
  let deferred: DeferredList | undefined;

  if (
    !plan.ok &&
    plan.reason === "no-route" &&
    !ctx.previous &&
    ctx.chooser &&
    !ctx.shownBranch &&
    !viaPasskey
  ) {
    const { afterAccount: _afterAccount, ...lists } = ctx.chooser.chooser;
    const bare = chooserRoute({ ...ctx.chooser, chooser: lists }, "entry");
    const alone =
      bare &&
      (await planFor(rt, snapshot, ctx.live, bare, {
        place: { moved: true },
        ...(asking ? { asking } : {}),
        ...(fill ? { fill } : {}),
        ...(pageRequest ? { pageRequest } : {}),
        ...(pausedStart ? { paused: true } : {}),
      }));
    if (rt.documents.get(ctx.key) !== ctx.live) return undefined;
    if (bare && alone && alone.ok && "stopAt" in alone && !("fillOnly" in alone)) {
      deferred = {
        route: bare,
        ...("detail" in plan && typeof plan.detail === "string" ? { detail: plan.detail } : {}),
      };
      plan = alone;
    }
  }

  // An account the list named that cannot log in leaves the choice to the person.
  if (
    !plan.ok &&
    plan.reason !== "account-ambiguous" &&
    !ctx.previous &&
    ctx.chooser &&
    !ctx.shownBranch &&
    ctx.live.siteAsked
  ) {
    dropSitePick(rt, ctx);
    plan = await planOf(ctx.recipe, ctx.later);
  }
  return plan && { plan, viaPasskey, deferred };
}
