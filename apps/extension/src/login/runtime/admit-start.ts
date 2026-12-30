import { ssoChildOn } from "./sso-scope";
import { personPick } from "./page-permission";
import { registerSsoChild } from "./sso-state";
import { bindNativeChoice } from "./sso/passkey-refused";
import {
  isGeneratedRecipeId,
  passkeyAnswersRequest,
  passwordVariants,
  sameLoginDocument,
} from "@pateat/contracts";
import { browser } from "wxt/browser";
import { type ListMissReport } from "../wire";
import { observedPath } from "../../observation/path";
import { quietly } from "./session-store";
import { documentKey } from "./steps";
import { asksEveryTime } from "./entry-press";
import { probeMode, CHOICE_SAVED, PASSKEY_SIGNED_IN } from "./constants";
import { pauseOf } from "./pause";
import { saveSession, publish, save } from "./attempt";
import { dropMethods } from "./methods";
import { clearChoice } from "./choice";
import { type Readiness, type Execution } from "./types";
import { recipeInUse, choicesSaved } from "./generation";
import { tabAttempt, recordFor, heldForLogin, showHeld } from "./hold";
import { endManual, manualAuthorizationCurrent } from "./manual-scope";
import { terminal } from "./attempt-state";
import { keepAnswers } from "./detail-once";
import { addAskFill, reloginLimited } from "./relogin";
import { itemRevision, passwordRefused } from "./refused-passwords";
import { registrableSite } from "@pateat/contracts/site";
import { endConfirmCodes } from "./confirm-code-wait";
import { takeStartWait } from "./sent-code-register";
import { reviewRequests, parkedOn, retryAfterPasskey, passkeyAnsweredOn } from "./passkey";
import { startsFor } from "./generation-scope";
import { attachBindingReview, detachBindingReview } from "./binding-review";
import { drive } from "./run-steps";
import {
  awaitsPageRequest,
  fillsWhileAsking,
  repairKept,
  type StartFacts,
} from "./admit-start-policy";
import { planStart, type AllowedPlan, type PlanScope, type StartPlan } from "./admit-plan";
import { refuseStart, repairStart, watchRefused } from "./admit-unfit";
import { forgetMovedAccount, startMovedAccount } from "./moved-account";
import { chooseOnList, type ListChoice } from "./admit-list";
import { masterPasswordFor, startPathOf } from "./admit-ready";
import {
  reportStart,
  resumeAttempt,
  startAttempt,
  type StartedBy,
  replacedFill,
} from "./admit-attempt";
import type { Runtime } from "./state";
import type { AdmitStartContext } from "./admit-context";

/**
 * Whether a new login of `plan` would give the site an account's identifier, password or
 * passkey, or ask it for a sent code, rather than only fill a later step or press nothing.
 */
function signsInAnew(ctx: AdmitStartContext, plan: AllowedPlan): boolean {
  if ("fillOnly" in plan || "signInFill" in plan) return false;
  const kind = ctx.handler === undefined ? undefined : ctx.recipe.handlers?.[ctx.handler]?.kind;
  if (kind) return kind === "passkey";
  if (plan.route.route !== "password") return true;
  const { variant } = plan.route;
  const steps = passwordVariants(ctx.recipe)[variant]?.steps ?? [];
  const from = ctx.later?.variants.get(variant)?.[0] ?? 0;
  return steps
    .slice(from)
    .some(
      (step) =>
        step.kind === "fill" &&
        step.fields.some(({ slot }) => slot === "username" || slot === "password"),
    );
}

/**
 * Whether a new login by itself would submit a password the site refused (ADR 0085). One that
 * starts at a handler, hands off to an IdP or stops before a password submits none.
 */
async function refusedBefore(rt: Runtime, ctx: AdmitStartContext, plan: StartPlan) {
  if (!plan.ok || ctx.previous || ctx.switched || ctx.manual || ctx.handler !== undefined)
    return false;
  if ("handoff" in plan || "stopAt" in plan) return false;
  // An entry of a page's account list leads to the password, which the list's recipe may
  // not say.
  const listed = ctx.chooser !== undefined && !ctx.shownBranch;
  if (plan.route.route !== "password" || !(listed || signsInAnew(ctx, plan))) return false;
  if ("chosen" in plan && pickedByPerson(plan.chosen?.source)) return false;
  if (nativePick(rt, ctx)) return false;
  const { origin, connectionId, itemId } = plan.account;
  const revision = itemRevision(plan.connection, itemId);
  return passwordRefused({ origin, connectionId, itemId, ...revision });
}

/** Whether the person picked the item's password in this document's method choice. */
function nativePick(rt: Runtime, ctx: AdmitStartContext): boolean {
  const native = rt.sso.native.get(ctx.document.tabId);
  return native?.picked === true && sameLoginDocument(native.document, ctx.document);
}

const pickedByPerson = (source: string | undefined) => source === "pick" || source === "switch";

/**
 * The answer where the chosen account cannot log in. The one of the login that moved the tab
 * here is forgotten, and the page admitted again without it, which leaves the choice to the
 * person (ADR 0028 amendment of 2026-12-26).
 */
const unlessMoved = (rt: Runtime, ctx: AdmitStartContext, refused: Readiness): Readiness =>
  refused.reason !== "stale-document" && forgetMovedAccount(rt, ctx.document)
    ? { ok: false, reason: CHOICE_SAVED }
    : refused;

export async function admitStart(rt: Runtime, ctx: AdmitStartContext): Promise<Readiness> {
  const savedBefore = rt.vars.remembered;
  const manual = ctx.manual;
  const manualCurrent = () => !manual || manualAuthorizationCurrent(rt, ctx.live, manual);
  if (!manualCurrent()) return ctx.refuse("manual-request-ended");
  if (manual && ctx.previous) return ctx.refuse("tab-busy");

  const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });

  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  if (!snapshot.ok) return ctx.refuse(snapshot.error.code);
  if (!manualCurrent()) return ctx.refuse("manual-request-ended");

  // A close/navigation can happen while settings storage was awaited.
  try {
    const tab = await browser.tabs.get(ctx.document.tabId);
    if (
      !tab.url ||
      rt.documents.get(ctx.key) !== ctx.live ||
      (ctx.live.topUrl
        ? new URL(tab.url).origin !== new URL(ctx.live.topUrl).origin
        : new URL(tab.url).origin !== ctx.document.origin ||
          observedPath(new URL(tab.url).pathname) !== ctx.live.path)
    )
      return ctx.refuse("stale-document");
  } catch {
    return ctx.refuse("closed-tab");
  }

  // Two automatic logins of the site that ended `authenticated` within 10 minutes, in
  // any tab of this normal or incognito session, keep a third from starting: the tab asks
  // instead, so a site that logs out again at once is not logged in over and over. A pick
  // in the popup still logs in, and is not counted (ADR 0062).
  if (
    !ctx.ask &&
    !ctx.previous &&
    !ctx.switched &&
    reloginLimited(rt, ctx.document.origin, ctx.incognito === true)
  )
    ctx.ask = "relogin-limit";

  // A pick that did not make its account the default makes the site ask every time until
  // the browser closes or a default is saved for it (ADR 0063).
  const everyTime =
    !ctx.previous &&
    !ctx.switched &&
    (await asksEveryTime(rt, ctx.document.origin, ctx.incognito === true, snapshot));

  if (!ctx.ask && everyTime) ctx.ask = "one-time-pick";

  if (ctx.ask && heldForLogin(rt, ctx.live)) {
    showHeld(rt, ctx.document.tabId);
    return ctx.refuse("origin-busy");
  }

  // A new login reads its item's facts once and chooses its route from them (ADR 0027);
  // a resumed one keeps those in its record, so a sync cannot change its route.
  // While the tab asks after a rejection, a stopped login or an abandoned watch, a
  // document is filled once on each path with the single account to use; the passkey route
  // has nothing to fill. A single-page app that shows its next step in place, as a password
  // page after its email page, gets that step filled as a new document would (ADR 0049).
  const filledKey = `${documentKey(ctx.document)} ${ctx.live.path}`;

  const askScope = () => ({
    asking:
      ctx.ask === "relogin-limit" ? ctx.ask : ctx.ask ? ("account-asked" as const) : undefined,
    fill: fillsWhileAsking(
      { resumed: ctx.previous !== undefined, switched: ctx.switched, ask: ctx.ask },
      {
        everyTime,
        rejected: rt.askFills.has(documentKey(ctx.document)),
        onPath: rt.askFills.has(filledKey),
      },
    ),
  });

  // A new login answers the page's own passkey request when its item holds a passkey
  // (ADR 0034), as one picked in the popup and one on a chooser's list do, instead of
  // clicking there; a login that only fills keeps its form. Only a request that came on the
  // path the page shows counts: one its page moved away from in place is never answered
  // (ADR 0034 amendment of 2026-11-17).
  const pageRequest =
    !ctx.previous &&
    ctx.handler === undefined &&
    ctx.document.frameId === 0 &&
    parkedOn(rt, ctx.document, ctx.live.path) !== undefined;

  // A paused site starts no login by itself; a resumed one goes on (ADR 0062).
  const pausedStart = ctx.paused && !ctx.previous;

  // A hand-off runs once per method choice (#1847): its document never starts it again.
  const handoff = rt.sso.native.get(ctx.document.tabId);
  if (
    !ctx.previous &&
    handoff?.handoff &&
    handoff.attemptId !== undefined &&
    sameLoginDocument(handoff.document, ctx.document)
  )
    return ctx.refuse("no-route", "sso-identifier:ended");
  let scope: PlanScope = { snapshot, ...askScope(), pausedStart, pageRequest };
  let planned = await planStart(rt, ctx, scope);
  if (!planned || rt.documents.get(ctx.key) !== ctx.live)
    return { ok: false, reason: "stale-document" };
  if (planned.starts) return watchRefused(rt, ctx, planned.starts);
  // The site refused this password of an item that also signs in with SSO: the page is
  // planned again as one of a tab that asks, so it is filled and nothing is pressed.
  if (!ctx.ask && (await refusedBefore(rt, ctx, planned.plan))) {
    ctx.ask = "password-refused";
    // Its automatic choice of the password then logs in for no one but the person's pick.
    const native = rt.sso.native.get(ctx.document.tabId);
    if (native && sameLoginDocument(native.document, ctx.document)) native.refused = true;
    scope = { ...scope, ...askScope() };
    planned = await planStart(rt, ctx, scope);
    if (!planned) return { ok: false, reason: "stale-document" };
    if (planned.starts) return watchRefused(rt, ctx, planned.starts);
  }
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  const { viaPasskey, deferred } = planned;
  let { plan } = planned;

  if (!plan.ok) {
    // Nor is a recipe repaired, or a binding shown for review, for an account nobody chose here.
    if (forgetMovedAccount(rt, ctx.document)) return { ok: false, reason: CHOICE_SAVED };
    // A generated recipe the chosen item cannot run, where it holds what a route the recipe
    // lacks needs (also `sent`, ADR 0092 delivery 8), may be repaired in this visit.
    const missing = "unfit" in plan && ctx.handler === undefined ? plan.unfit : undefined;
    const unfit =
      missing === "passkey" || missing === "password" || missing === "sent" ? missing : undefined;
    const facts: StartFacts = {
      resumed: ctx.previous !== undefined,
      switched: ctx.switched,
      ask: ctx.ask,
      paused: pausedStart,
      top: ctx.document.frameId === 0,
    };
    const awaitsRequest = awaitsPageRequest(
      unfit,
      { ...facts, top: facts.top && !ctx.live.topUrl },
      { pending: pageRequest, answers: passkeyAnswersRequest(ctx.recipe) },
    );
    const kept =
      unfit &&
      repairKept(unfit, {
        ...facts,
        chooser: ctx.chooser !== undefined,
        shownBranch: ctx.shownBranch !== undefined,
        deferred: deferred !== undefined,
        later: ctx.later !== undefined,
        probe: probeMode && ctx.document.origin === rt.vars.origin,
        generated: isGeneratedRecipeId(ctx.recipe.id),
        repairs: rt.generation?.claimRepair !== undefined && rt.repairs !== undefined,
        inUse: recipeInUse(rt, ctx.recipe.id),
      });
    return unfit && !kept
      ? repairStart(rt, ctx, plan, unfit, awaitsRequest)
      : refuseStart(rt, ctx, plan, scope, { unfit, kept, awaitsRequest });
  }

  if (heldForLogin(rt, ctx.live)) {
    showHeld(rt, ctx.document.tabId);
    return ctx.refuse("origin-busy");
  }

  // A new login on a chooser's list decides what it clicks there for its account (ADR
  // 0028), and takes the route that click leads to. A fill-only login presses nothing.
  let click: ListChoice | undefined = ctx.shownBranch ?? (viaPasskey ? "passkey" : undefined);

  let listMiss: ListMissReport | undefined;

  const { chooser } = ctx;
  if (
    !ctx.previous &&
    chooser &&
    !ctx.shownBranch &&
    !viaPasskey &&
    !("fillOnly" in plan || "signInFill" in plan)
  ) {
    const chosen = await chooseOnList(rt, ctx, chooser, plan, scope, deferred);
    if ("refused" in chosen) return unlessMoved(rt, ctx, chosen.refused);
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    ({ plan, click, listMiss } = chosen);
    // Such a login would only end there, as the list neither shows the account nor has a button
    // for another one.
    if (click === "none" && forgetMovedAccount(rt, ctx.document))
      return { ok: false, reason: CHOICE_SAVED };
  }

  // The vault account whose master password this new login was started with, if any.
  let typedFor: string | undefined;

  if (manual && (!("chosen" in plan) || plan.chosen?.pick !== manual.pick))
    return ctx.refuse("manual-request-ended");

  // The other start path of its recipe a new login starts on, if it is one (ADR 0060
  // amendment of 2026-11-18).
  let start: string | undefined;

  if (!ctx.previous) {
    const path = await startPathOf(rt, ctx);
    if ("refused" in path) return path.refused;
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    ({ start } = path);
    // Another login's account choice, being saved now or saved since this snapshot was read,
    // bumps the revision this new login would be checked against: it is admitted again.
    await choicesSaved(rt);
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    if (rt.savingChoices.size || rt.vars.remembered !== savedBefore)
      return { ok: false, reason: CHOICE_SAVED };
    if (heldForLogin(rt, ctx.live)) {
      showHeld(rt, ctx.document.tabId);
      return ctx.refuse("origin-busy");
    }
    const typed = masterPasswordFor(rt, ctx, plan, scope);
    if ("refused" in typed) return typed.refused;
    ({ typedFor } = typed);
  }

  // A pause that started while this announcement was handled stops what it would start
  // or go on with by itself: the document is admitted again and refused as paused. A
  // login a popup pick started goes on (ADR 0062).
  const picking = ctx.previous
    ? personPick(rt, ctx.document.tabId)?.attemptId === ctx.previous.id
    : "chosen" in plan && pickedByPerson(plan.chosen?.source);

  if (!ctx.paused && !picking && (await pauseOf(rt, ctx.live)) !== undefined) {
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    return { ok: false, reason: CHOICE_SAVED };
  }

  if (!ctx.previous && rt.persisted.size >= 100) return ctx.refuse("attempt-limit");

  if (manual) {
    const tab = await browser.tabs.get(ctx.document.tabId).catch(() => undefined);
    if (!tab || tab.url !== manual.request.topUrl) {
      endManual(rt, ctx.document.tabId, "page-changed", manual.request);
      return ctx.refuse("stale-document");
    }
    if (!manualCurrent()) return ctx.refuse("manual-request-ended");
    if (heldForLogin(rt, ctx.live)) return ctx.refuse("origin-busy");
  }

  // Another document of the tab, such as a frame, may have started an attempt while this
  // one was checked, and the tab runs one attempt at a time. Nothing below awaits until
  // the attempt is registered.
  const latest = tabAttempt(rt, ctx.document.tabId);
  const recorded = recordFor(rt, ctx.document.tabId, ctx.document.origin);

  if (
    recorded?.id !== ctx.recorded?.id ||
    (latest && !terminal(latest) && latest.id !== ctx.recorded?.id)
  )
    return ctx.refuse("tab-busy");

  // A passkey Pateat returned to the tab's page, outside a login of it, signed that page
  // in: the site moves on by itself, so no login runs there by itself, as one would fill
  // and submit the password over the passkey's sign-in, also from a later step such as a
  // password page shown alone. Read here, after the admission's last wait, so an answer
  // returned while it waited counts too. A pick in the popup or an account switch still
  // logs in, and the page announces again when the answer's window ends, so a step the
  // site shows after the passkey, such as a one-time code, is filled then. A login that
  // signs in again does not start there: the site did not take the passkey (ADR 0034).
  const answered =
    ctx.previous || picking ? undefined : passkeyAnsweredOn(rt, ctx.live, ctx.siteOrigin);
  if (answered && (answered.waits || signsInAnew(ctx, plan))) {
    const refused = await ctx.refuse(PASSKEY_SIGNED_IN);
    if (answered.waits) retryAfterPasskey(rt, ctx.live, answered.at);
    return refused;
  }

  // An SSO sign-in of this account failed in the tab (ADR 0085, amended 2026-12-25).
  if (
    !ctx.previous &&
    !picking &&
    !manual &&
    rt.sso.triedMethod(ctx.document.tabId, plan.account) !== undefined &&
    signsInAnew(ctx, plan)
  )
    return unlessMoved(rt, ctx, await ctx.refuse("sso-interrupted"));

  // A pick made meanwhile in the popup goes first.
  const moved = !ctx.previous && "chosen" in plan && plan.chosen?.moved === true;
  if (moved && !rt.movedAccounts.has(ctx.document.tabId))
    return { ok: false, reason: CHOICE_SAVED };

  const startedBy: StartedBy = { start, click, listMiss, typedFor };
  // The person may have asked for the page's code since the admission read the login's record
  // (`personAskedCode`, ADR 0092 amendment of 2026-12-25).
  const previous =
    ctx.previous && recorded?.codeAsked
      ? { ...ctx.previous, codeAsked: true as const, codeBy: undefined }
      : ctx.previous;
  const attempt = previous
    ? resumeAttempt(rt, ctx, previous, plan, scope)
    : startAttempt(rt, ctx, plan, scope, startedBy);
  if ("refused" in attempt) return unlessMoved(rt, ctx, await attempt.refused);
  const { metadata } = attempt;

  const run: Execution = {
    metadata,
    recipe: ctx.recipe,
    live: ctx.live,
    running: false,
    ...(ctx.chooser && metadata.chooser ? { chooser: ctx.chooser } : {}),
    // Each document re-derives the choice; every step still checks it is the attempt's account.
    ...(plan.choice &&
    !terminal(metadata) &&
    plan.account.connectionId === metadata.account.connectionId &&
    plan.account.itemId === metadata.account.itemId
      ? { choice: plan.choice }
      : {}),
    ...(ctx.ask && "asked" in plan ? { asked: { candidates: plan.asked, ask: ctx.ask } } : {}),
    ...(previous && replacedFill(rt, ctx, previous, plan) ? { replacedFill: true as const } : {}),
  };

  // A new document after an advance on the same path, as a form posted back to its own
  // path, is checked against what the advancing document showed before it (ADR 0013).
  const before = rt.attempts.get(ctx.document.tabId);

  if (
    before?.inPlace &&
    before.metadata.id === metadata.id &&
    before.inPlace.operationId === metadata.operationId
  )
    run.inPlace = before.inPlace;

  if (
    before?.siblingsInPlace &&
    before.metadata.id === metadata.id &&
    before.siblingsInPlace.operationId === metadata.operationId
  )
    run.siblingsInPlace = before.siblingsInPlace;

  keepAnswers(rt, run, before);

  if (!manualCurrent()) {
    rt.begunIn.delete(metadata.id);
    rt.repromptTyped.delete(metadata.id);
    return ctx.refuse("manual-request-ended");
  }
  if (manual) {
    manual.pick.attemptId = metadata.id;
    endManual(rt, ctx.document.tabId, undefined, manual.request);
  }
  const ssoParent = ssoChildOn(rt, ctx.document);
  if (ssoParent && metadata.id !== ssoParent.childId) {
    // An SSO hop's own login sends no record; its parent names the method.
    dropMethods(rt, metadata.id);
    if (!registerSsoChild(rt.sso, ssoParent, metadata)) return ctx.refuse("sso-child-changed");
    delete run.choice;
  }
  rt.attempts.set(ctx.document.tabId, run);
  // A page after an earlier login gives its code's wait up to this one (ADR 0035, 2026-12-25);
  // one registered for the login that would start on this page is this login's (ADR 0049).
  takeStartWait(rt, run);
  endConfirmCodes(
    rt,
    { site: registrableSite(ctx.recipe.origin), tabId: ctx.document.tabId },
    "login",
  );
  bindNativeChoice(rt, ctx.document, metadata);

  reviewRequests(rt);

  reportStart(rt, ctx, plan, metadata, attempt.policy, startedBy);

  // The choice, pick and ask markers form one session update. Snapshot only once they
  // all name the started login, rather than relying on a deferred save callback.
  let sessionChanged = manual !== undefined;
  const bindingReviewAttached = attachBindingReview(
    rt,
    run,
    "stored" in plan ? plan.stored : undefined,
  );

  if (
    !ctx.previous &&
    startMovedAccount(rt, ctx.document, metadata.id, moved ? plan.account : undefined)
  )
    sessionChanged = true;

  const pick = rt.picked.get(ctx.document.tabId);

  if (
    !ctx.previous &&
    pick?.connectionId === plan.account.connectionId &&
    pick.itemId === plan.account.itemId &&
    (pick.attemptId === undefined
      ? pick.documentId === ctx.document.documentId
      : // The login a pick started goes on past an account switch.
        ctx.switched && pick.attemptId === ctx.recorded?.id)
  ) {
    pick.attemptId = metadata.id;
    if (pick.manual) endManual(rt, ctx.document.tabId);
    sessionChanged = true;
  }

  // The login an account switch's pick started ends that pick and the switch (ADR 0063).
  if (!ctx.previous && "chosen" in plan && plan.chosen?.source === "switch") {
    rt.switchStates.delete(ctx.document.tabId);
    void rt.accountPicks.endSwitch(ctx.document.tabId);
  }

  // A login started while the tab asks, as by a pick, ends the tab's asking for this
  // origin, and that of the origin's other tabs it began; filling the page only does not,
  // and the document is not filled again on this path. It takes the tab's restart mark.
  if (metadata.fillOnly) {
    addAskFill(rt, filledKey);
    sessionChanged = true;
  } else if (!ctx.previous) {
    for (const marks of [rt.rejectedAsks, rt.stoppedAsks, rt.restarts])
      if (marks.delete(ctx.askKey)) sessionChanged = true;
  }

  // clearChoice saves the completed update before notifying a badge that may reenter.
  // A repair's attempt is recorded before its first step. Without that record the repair
  // is dropped: its first step then plans without the override and stops unfilled.
  if (bindingReviewAttached) await saveSession(rt).catch(() => detachBindingReview(rt, run));
  else if (!rt.pending.has(ctx.document.tabId) && sessionChanged)
    void quietly(rt, () => saveSession(rt));

  clearChoice(rt, ctx.document.tabId);

  // A hold's tooltip no longer applies once the tab logs in.
  rt.badge.note(ctx.document.tabId, undefined);

  await save(rt, run);

  await publish(rt, ctx.live, metadata);

  void drive(rt, run);

  // A page of a watched login watches for the recipe's first step, which ends the
  // login (ADR 0027).
  if (metadata.watch && ctx.document.documentId !== metadata.watch.documentId) {
    const starts = await startsFor(rt, ctx.document.origin);
    if (rt.documents.get(ctx.key) === ctx.live) return { ok: true, starts };
  }

  return { ok: true };
}
