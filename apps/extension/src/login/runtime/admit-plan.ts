import {
  attemptRouteChoice,
  chooserRoute,
  type LoginRecipe,
  type SettingsResponse,
} from "@pateat/contracts";
import { loginReadiness } from "../wire";
import { showsNow } from "./markers";
import { manualAuthorizationCurrent } from "./manual-scope";
import { planFor } from "./plan";
import { sentRouteMiss } from "./sent-miss";
import type { PickedAccount } from "./session-schemas";
import type { AdmitStartContext } from "./admit-context";
import type { Runtime } from "./state";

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
 * Plans the login over the recipe's layouts, a list's passkey button and a list read for
 * its "another account" button, and sets the recipe, later step and handler it chose in
 * `ctx`. Undefined when the document changed or its **Log in now** request ended meanwhile,
 * or the plan took another request's pick.
 */
export async function planStart(
  rt: Runtime,
  ctx: AdmitStartContext,
  { snapshot, asking, fill, pausedStart, pageRequest }: PlanScope,
): Promise<
  { plan: StartPlan; viaPasskey: boolean; deferred: DeferredList | undefined } | undefined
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
    let planned = await planFor(rt, snapshot, ctx.live, route, {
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

  let plan = await planOf(ctx.recipe, ctx.later);

  if (!plan) return undefined;

  // Another layout of the recipe, next in order, runs when the account's plan passes on
  // it and not on the first (ADR 0060); when none passes, the first one's refusal stands.
  /* eslint-disable no-await-in-loop */
  for (const choice of ctx.layoutChoices.slice(1)) {
    if (plan.ok) break;
    const next = await planOf(choice.recipe, choice.later);
    if (!next) return undefined;
    if (next.ok) {
      plan = next;
      ctx.recipe = choice.recipe;
      ctx.later = choice.later;
      if (choice.handler !== undefined) ctx.handler = choice.handler;
    }
  }

  /* eslint-enable no-await-in-loop */
  // On a list beside its passkey button (ADR 0079), an account that can take the button's
  // passkey-only route takes it instead of the list, as a login recipe's passkey route goes
  // before its password route; another account uses the list. A login that only fills, or
  // asks, presses nothing, and while the button does not show the list is used.
  const passkeyRoute =
    !ctx.previous && ctx.chooser && !ctx.shownOther
      ? chooserRoute(ctx.chooser, "passkey")
      : undefined;
  let viaPasskey = false;
  if (passkeyRoute && !(plan.ok && ("fillOnly" in plan || "signInFill" in plan))) {
    const pressed = await planFor(rt, snapshot, ctx.live, passkeyRoute, {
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
    !ctx.shownOther &&
    !viaPasskey
  ) {
    const { afterAccount: _afterAccount, ...lists } = ctx.chooser.chooser;
    const bare = chooserRoute({ ...ctx.chooser, chooser: lists }, "entry");
    const alone =
      bare &&
      (await planFor(rt, snapshot, ctx.live, bare, {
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

  return { plan, viaPasskey, deferred };
}
