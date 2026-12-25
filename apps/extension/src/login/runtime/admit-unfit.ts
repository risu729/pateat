import { passkeyAnswersRequest } from "@pateat/contracts";
import { startReadiness, type LoginReadiness } from "../wire";
import { startsFor } from "./generation-scope";
import { quietly } from "./session-store";
import { CHOICE_SAVED } from "./constants";
import { pauseOf } from "./pause";
import { saveSession, publish } from "./attempt";
import { offerChoice } from "./choice";
import { retryAfterSync } from "./generation";
import { noteChoice } from "./choice-save";
import { requestCame, reviewRequests, restartForRequest } from "./passkey";
import { offerBindingReview } from "./binding-review";
import { repairUnfit } from "./repair-run";
import { ssoWithoutButton } from "./sso/passkey-refused";
import type { Readiness } from "./types";
import type { AdmitStartContext } from "./admit-context";
import type { UnfitRoute } from "./admit-start-policy";
import type { PlanScope, StartPlan } from "./admit-plan";
import { DEFAULT_ITEM_GONE } from "./site-default";
import type { Runtime } from "./state";

type RefusedPlan = Extract<StartPlan, { ok: false }>;

/**
 * Sends the start page of a recipe the chosen item cannot run for repair (ADR 0058 A).
 * Until the answer the page waits as for a generation; a page the repair did not answer
 * with a recipe is refused as it would have been.
 */
export async function repairStart(
  rt: Runtime,
  ctx: AdmitStartContext,
  plan: RefusedPlan,
  unfit: UnfitRoute,
  awaitsRequest: boolean,
): Promise<Readiness> {
  // A pause that started meanwhile admits the document again (ADR 0062). Log in now is the
  // person's own start on a site paused or not.
  if (!ctx.manual && (await pauseOf(rt, ctx.live)) !== undefined)
    return { ok: false, reason: CHOICE_SAVED };
  if (awaitsRequest) {
    ctx.live.awaitsPageRequest = true;
    ctx.live.repairing = true;
  }
  ctx.live.state = "generating";
  delete ctx.live.reason;
  await publish(rt, ctx.live);
  void repairUnfit(rt, ctx.live, ctx.recipe, {
    reason: plan.reason,
    ...("detail" in plan && typeof plan.detail === "string" ? { detail: plan.detail } : {}),
    route: unfit,
  })
    .catch(() => undefined)
    .finally(() => {
      // A request that waited for it is decided again, also when the repair failed.
      delete ctx.live.repairing;
      reviewRequests(rt);
    });
  return { ok: false, reason: "generating" };
}

/**
 * An account the page's value picked for a login that did not start is dropped, so a default
 * saved or a logout later decides this document again.
 */
export function dropSitePick(rt: Runtime, { document }: AdmitStartContext): void {
  const site = rt.picked.get(document.tabId);
  if (!site?.site || site.attemptId !== undefined || site.documentId !== document.documentId)
    return;
  rt.picked.delete(document.tabId);
  void quietly(rt, () => saveSession(rt));
}

/**
 * Keeps watching a page whose form asks for an identifier the account's login would not type,
 * and that no other layout starts on (ADR 0049 amendment of 2026-12-25), as one that shows no
 * first step. The layouts' first steps the account cannot take, as a passkey button's for an
 * item without a passkey, are answered as `barred`, or the page would announce them again: it
 * reports what it misses after the step wait, and goes for repair, or starts once the form
 * asks no more or a first step of `starts`, those the account can take, shows. Nor is a
 * passkey button beside that form a start for it (`orPasskey`).
 */
export async function watchRefused(
  rt: Runtime,
  ctx: AdmitStartContext,
  starts: readonly LoginReadiness[],
): Promise<Readiness> {
  dropSitePick(rt, ctx);
  const key = (start: LoginReadiness) => JSON.stringify(start);
  const taken = new Set(starts.map(key));
  const barred = new Set(
    [
      ctx.recipe,
      ...[...ctx.layoutChoices, ...(ctx.layoutsLeft ?? [])].map((choice) => choice.recipe),
    ]
      .flatMap((layout) => startReadiness(layout).map(key))
      .filter((start) => !taken.has(start)),
  );
  const watched = (await startsFor(rt, ctx.document.origin)).map(
    ({ orPasskey: _button, ...start }) => start,
  );
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  ctx.live.state = "watching";
  delete ctx.live.reason;
  await publish(rt, ctx.live);
  return {
    ok: false,
    reason: "form-not-ready",
    starts: watched.map((start) =>
      barred.has(key(start)) ? { ...start, barred: true as const } : start,
    ),
  };
}

/** Refuses a login its account's plan does not allow, offering what the person can choose. */
export async function refuseStart(
  rt: Runtime,
  ctx: AdmitStartContext,
  plan: RefusedPlan,
  { snapshot }: PlanScope,
  {
    unfit,
    kept,
    awaitsRequest,
  }: {
    unfit: UnfitRoute | undefined;
    /** What kept its page from repair (`repairKept`). */
    kept: string | undefined;
    awaitsRequest: boolean;
  },
): Promise<Readiness> {
  if (!ctx.previous && !ctx.switched && "repair" in plan && plan.repair)
    await offerBindingReview(rt, snapshot, ctx.live, ctx.recipe, plan.repair);
  const candidates =
    "candidates" in plan && Array.isArray(plan.candidates) ? plan.candidates : undefined;
  dropSitePick(rt, ctx);
  // Only a fresh start can be restarted with a picked account (ADR 0021). The page
  // after an account switch belongs to that login, so it offers none.
  if (!ctx.previous && !ctx.switched && candidates) {
    const asked = "ask" in plan && plan.ask === true ? ctx.ask : undefined;
    const pausedChoice = "paused" in plan && plan.paused === true;
    offerChoice(rt, ctx.document, candidates, asked, pausedChoice);
    // Outside an ask, the page's own conditional request may wait for the pick, on a
    // recipe without a passkey button (ADR 0034); a paused site hands it on (ADR 0062).
    noteChoice(
      rt,
      ctx.document,
      candidates,
      !asked && !pausedChoice && ctx.document.frameId === 0 && passkeyAnswersRequest(ctx.recipe),
    );
  }
  const refused = await ctx.refuse(
    plan.reason,
    (unfit === "sent" && kept && `sent-not-taken:repair-${kept}`) ||
      ("detail" in plan && typeof plan.detail === "string"
        ? plan.detail
        : plan.reason === "account-asked"
          ? // Why the tab asks: its own rejection or stopped login, or another tab's
            // rejection (ADR 0021 D).
            ctx.ask
          : // No vault item matches the page, which a vault sync may change.
            "noUriMatch" in plan && plan.noUriMatch
            ? "no-uri-match"
            : undefined),
    undefined,
    candidates?.length,
  );
  // Asked while the page still holds vault replacement off, so a check started by
  // this page's announcement cannot apply before the miss is registered. The saved
  // account's item may be one another device added since the last sync (#2345).
  if (
    !ctx.previous &&
    !ctx.switched &&
    (("noUriMatch" in plan && plan.noUriMatch) ||
      plan.reason === "item-missing" ||
      plan.reason === "item-unreadable" ||
      ("detail" in plan && plan.detail === DEFAULT_ITEM_GONE))
  )
    retryAfterSync(rt, ctx.live, plan.reason);
  const waits = awaitsRequest && rt.documents.get(ctx.key) === ctx.live;
  if (waits) ctx.live.awaitsPageRequest = true;
  // The item's other methods follow a passkey the page's recipe has no button for (ADR 0085),
  // unless the page asks for the passkey itself by now.
  if (unfit === "passkey" && !requestCame(rt, ctx.live) && ssoWithoutButton(rt, ctx.live))
    return refused;
  if (waits) restartForRequest(rt, ctx.live);
  return refused;
}
