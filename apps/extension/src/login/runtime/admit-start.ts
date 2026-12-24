import { ssoChildOn } from "./sso-scope";
import { registerSsoChild } from "./sso-state";
import { bindNativeChoice } from "./sso/passkey-refused";
import { fenceHandoff } from "./sso/handoff";
import {
  onlyChoicesSince,
  attemptRouteChoice,
  createAttemptMetadata,
  isGeneratedRecipeId,
  passkeyAnswersRequest,
  recoverLoginAttempt,
  followPage,
  personAnswered,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
  itemAsksForMasterPassword,
  chooserRoute,
  type ChooserClick,
  type LoginRecipe,
  sameLoginDocument,
} from "@pateat/contracts";
import { browser } from "wxt/browser";
import { loginReadiness, type ListMissReport as ListMiss } from "../wire";
import { observedPath } from "../../observation/path";
import { newId } from "@pateat/contracts/ids";
import { quietly } from "./session-store";
import type { PickedAccount } from "./session-schemas";
import { documentKey, codeAwaitsClick, autoSubmitted } from "./steps";
import { unsentCode } from "./sent-code";
import { asksEveryTime } from "./entry-press";
import { probeMode, CHOICE_SAVED, REPROMPT_GRANT_MS, PASSKEY_SIGNED_IN } from "./constants";
import { pauseOf } from "./pause";
import { saveSession, reportAttempt, publish, report, startTiming, save } from "./attempt";
import { addSpan, openSpans } from "./spans";
import { dropMethods, openMethods } from "./methods";
import { clearChoice, offerChoice } from "./choice";
import { type Readiness, type Execution } from "./types";
import { listClick, showsNow } from "./markers";
import { note, markNoted, recipeInUse, retryAfterSync, choicesSaved } from "./generation";
import { tabAttempt, recordFor, heldForLogin, showHeld } from "./hold";
import { signInPermission } from "./page-permission";
import { endManual, manualAuthorizationCurrent } from "./manual-scope";
import { terminal, holdsSite } from "./attempt-state";
import { askMasterPassword, holdPassword } from "./master-password";
import { type PolicyChange } from "./report";
import { addAskFill, reloginLimited } from "./relogin";
import { noteChoice } from "./choice-save";
import {
  reviewRequests,
  parkedOn,
  restartForRequest,
  retryAfterPasskey,
  passkeySignedInAt,
} from "./passkey";
import { startsFor } from "./generation-scope";
import { offerBindingReview, attachBindingReview, detachBindingReview } from "./binding-review";
import { repairUnfit, repairChooser } from "./repair-run";
import { planFor } from "./plan";
import { drive } from "./run-steps";
import type { Runtime } from "./state";
import type { AdmitStartContext } from "./admit-context";
import { sentRepairDetail, sentRouteMiss } from "./sent-miss";
import { handlerPlanMiss } from "./handler-start";

export async function admitStart(rt: Runtime, ctx: AdmitStartContext): Promise<Readiness> {
  const savedBefore = rt.vars.remembered;
  const manual = ctx.manual;
  const manualCurrent = () => !manual || manualAuthorizationCurrent(rt, ctx.live, manual);
  if (!manualCurrent()) return ctx.refuse("manual-request-ended");
  if (manual && ctx.previous) return ctx.refuse("tab-busy");

  const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });

  if (!snapshot.ok) return ctx.refuse(snapshot.error.code);

  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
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

  const asking = ctx.ask === "relogin-limit" ? ctx.ask : ctx.ask ? "account-asked" : undefined;

  // A new login reads its item's facts once and chooses its route from them (ADR 0027);
  // a resumed one keeps those in its record, so a sync cannot change its route.
  // While the tab asks after a rejection, a stopped login or an abandoned watch, a
  // document is filled once on each path with the single account to use, without
  // pressing anything (ADR 0021 D); the passkey route has nothing to fill, and the relogin
  // limit fills nothing (ADR 0062). A single-page app that shows its next step in place,
  // as a password page after its email page, gets that step filled as a new document
  // would (ADR 0049). A page the site rejected a login on is never filled again, on any
  // path. A site that asks every time after a one-time pick fills nothing, also while
  // the tab asks for another reason (ADR 0063).
  const filledKey = `${documentKey(ctx.document)} ${ctx.live.path}`;

  const fill =
    asking === "account-asked" &&
    !everyTime &&
    !ctx.previous &&
    !ctx.switched &&
    !rt.askFills.has(documentKey(ctx.document)) &&
    !rt.askFills.has(filledKey);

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
  ): Promise<Awaited<ReturnType<typeof planFor>> | undefined> => {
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

  // A hand-off runs once per method choice (#1847): its document never starts it again.
  const handoff = rt.sso.native.get(ctx.document.tabId);
  if (
    !ctx.previous &&
    handoff?.handoff &&
    handoff.attemptId !== undefined &&
    sameLoginDocument(handoff.document, ctx.document)
  )
    return ctx.refuse("no-route", "sso-identifier:ended");
  let plan = await planOf(ctx.recipe, ctx.later);

  if (!plan) return { ok: false, reason: "stale-document" };

  // Another layout of the recipe, next in order, runs when the account's plan passes on
  // it and not on the first (ADR 0060); when none passes, the first one's refusal stands.
  /* eslint-disable no-await-in-loop */
  for (const choice of ctx.layoutChoices.slice(1)) {
    if (plan.ok) break;
    const next = await planOf(choice.recipe, choice.later);
    if (!next) return { ok: false, reason: "stale-document" };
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
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    const fits =
      pressed.ok &&
      !("fillOnly" in pressed) &&
      pressed.route.route === "passkey" &&
      (!plan.ok ||
        (pressed.account.connectionId === plan.account.connectionId &&
          pressed.account.itemId === plan.account.itemId));
    const shown = fits && (await showsNow(rt, ctx.live, loginReadiness(passkeyRoute.steps[0]!)));
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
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
  let deferred: { route: LoginRecipe; detail?: string } | undefined;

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
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    if (bare && alone && alone.ok && "stopAt" in alone && !("fillOnly" in alone)) {
      deferred = {
        route: bare,
        ...("detail" in plan && typeof plan.detail === "string" ? { detail: plan.detail } : {}),
      };
      plan = alone;
    }
  }

  // A generated recipe the chosen item cannot run, where it holds what a route the recipe
  // lacks needs (also `sent`, ADR 0092 delivery 8), has its start page sent for repair in
  // this visit (ADR 0058 A, amended by ADR 0041): only for a new login of the tab's page,
  // or of a frame of it for the password route (ADR 0086), that starts at the recipe's
  // first step, neither while the tab asks nor after an account switch, nor on a chooser's
  // list, and while no login of the recipe runs or is watched in any tab. Until the answer
  // the page waits as for a generation; a page the repair did not answer with a recipe is
  // refused as it would have been.
  const missing = !plan.ok && "unfit" in plan && ctx.handler === undefined ? plan.unfit : undefined;
  const unfit =
    missing === "passkey" || missing === "password" || missing === "sent" ? missing : undefined;

  // Such a recipe still answers the page's own passkey request, which may come only after
  // this start (ADR 0034 amendment of 2026-10-25).
  const awaitsRequest =
    unfit === "passkey" &&
    !pageRequest &&
    !ctx.previous &&
    !ctx.switched &&
    !ctx.ask &&
    !pausedStart &&
    ctx.document.frameId === 0 &&
    !ctx.live.topUrl &&
    passkeyAnswersRequest(ctx.recipe);

  if (
    !plan.ok &&
    unfit &&
    !ctx.previous &&
    !ctx.switched &&
    !ctx.ask &&
    !ctx.chooser &&
    !ctx.shownOther &&
    !deferred &&
    !ctx.later &&
    !pausedStart &&
    (unfit !== "passkey" || ctx.document.frameId === 0) &&
    !(probeMode && ctx.document.origin === rt.vars.origin) &&
    isGeneratedRecipeId(ctx.recipe.id) &&
    rt.generation?.claimRepair &&
    rt.repairs &&
    !recipeInUse(rt, ctx.recipe.id)
  ) {
    // A pause that started meanwhile admits the document again (ADR 0062).
    if ((await pauseOf(rt, ctx.live)) !== undefined) return { ok: false, reason: CHOICE_SAVED };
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

  if (!plan.ok) {
    if (!ctx.previous && !ctx.switched && "repair" in plan && plan.repair)
      await offerBindingReview(rt, snapshot, ctx.live, ctx.recipe, plan.repair);
    const candidates =
      "candidates" in plan && Array.isArray(plan.candidates) ? plan.candidates : undefined;
    // An account the page's value picked for a login that did not start is dropped, so
    // a default saved or a logout later decides this document again.
    const site = rt.picked.get(ctx.document.tabId);
    if (site?.site && site.attemptId === undefined && site.documentId === ctx.document.documentId) {
      rt.picked.delete(ctx.document.tabId);
      void quietly(rt, () => saveSession(rt));
    }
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
      (unfit === "sent" && sentRepairDetail(rt, ctx, deferred, pausedStart)) ||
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
    // this page's announcement cannot apply before the miss is registered.
    if (!ctx.previous && !ctx.switched && "noUriMatch" in plan && plan.noUriMatch)
      retryAfterSync(rt, ctx.live, plan.reason);
    if (awaitsRequest && rt.documents.get(ctx.key) === ctx.live) {
      ctx.live.awaitsPageRequest = true;
      restartForRequest(rt, ctx.live);
    }
    return refused;
  }

  if (heldForLogin(rt, ctx.live)) {
    showHeld(rt, ctx.document.tabId);
    return ctx.refuse("origin-busy");
  }

  // A new login on a chooser's list decides what it clicks there for its account (ADR
  // 0028), and takes the route that click leads to. A fill-only login presses nothing.
  let click: ChooserClick | "none" | undefined = ctx.shownOther
    ? "other-shown"
    : viaPasskey
      ? "passkey"
      : undefined;

  let listMiss: ListMiss | undefined;

  if (
    !ctx.previous &&
    ctx.chooser &&
    !ctx.shownOther &&
    !viaPasskey &&
    !("fillOnly" in plan || "signInFill" in plan)
  ) {
    const chosen = await listClick(rt, snapshot, ctx.live, ctx.chooser, plan.account);
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    // Without the account's username nothing on the list can be compared with it.
    if (chosen === "unreadable") return ctx.refuse("field-unavailable", "list-username");
    // The page no longer shows the list, or could not be asked: it announces again.
    if (!chosen) return { ok: false, reason: "stale-document" };
    if (typeof chosen === "string") click = chosen;
    else {
      click = "none";
      listMiss = chosen;
      // A button the chooser names that the list no longer shows, as on a list redesigned
      // or in another language, sends the list for repair while this login goes on
      // (ADR 0041 section 6).
      if (chosen.other === "missing" || chosen.continue === "missing")
        void repairChooser(rt, ctx.live, ctx.chooser).catch(() => undefined);
    }
    // The account's row or its button leads to the branch that cannot take the stop.
    if (deferred && (click === "entry" || click === "continue"))
      return ctx.refuse("no-route", deferred.detail);
    // Nothing fits and there is no button: the login ends on the click alone's route.
    if (deferred && click === "none") ctx.recipe = deferred.route;
    if (click === "other" || click === "continue") {
      const route = chooserRoute(ctx.chooser, click);
      if (!route) return ctx.refuse("recipe-not-found");
      // Another branch's route has other slots, and is planned again for the same account.
      if (click === "other") {
        const replanned = await planFor(rt, snapshot, ctx.live, route, {
          ...(asking ? { asking } : {}),
          ...(pageRequest ? { pageRequest } : {}),
          ...(pausedStart ? { paused: true } : {}),
        });
        if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
        // An item without a password goes on only when that branch can take its stop
        // (ADR 0036); the log names why not, as for the list's own route.
        if (!replanned.ok)
          return ctx.refuse(
            replanned.reason,
            "detail" in replanned && typeof replanned.detail === "string"
              ? replanned.detail
              : undefined,
          );
        // The click was chosen for the planned account; another one is not logged in.
        if (
          replanned.account.connectionId !== plan.account.connectionId ||
          replanned.account.itemId !== plan.account.itemId
        )
          return ctx.refuse("account-changed", "list-other");
        plan = replanned;
      }
      ctx.recipe = route;
    }
  }

  // The vault account whose master password this new login was started with, if any.
  let typedFor: string | undefined;

  if (manual && (!("chosen" in plan) || plan.chosen?.pick !== manual.pick))
    return ctx.refuse("manual-request-ended");

  // The other start path of its recipe a new login starts on, if it is one (ADR 0060
  // amendment of 2026-11-18).
  let start: string | undefined;

  if (!ctx.previous) {
    // The lookup answered from the cache while the sync it started may be revoking the
    // recipe, as one removed on the dashboard minutes ago: that sync ends first, and a
    // recipe or layout it removed never starts.
    if (
      !(probeMode && ctx.document.origin === rt.vars.origin) &&
      (await rt.recipes
        .withdrawn?.(ctx.document.origin, ctx.recipe.id, ctx.recipe.layout)
        .catch(() => false))
    ) {
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      return ctx.refuse("recipe-not-found", "withdrawn");
    }
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    // A login on another path its recipe starts on (`starts`) runs the recipe's projection
    // there and records the path, so a resumed login runs that projection again (ADR 0060
    // amendment of 2026-11-18). An unread answer starts nothing, as its steps' paths could
    // not be told on the next page.
    const startPath = ctx.recipe.steps[0]!.path;
    const aliased =
      probeMode && ctx.document.origin === rt.vars.origin
        ? false
        : rt.recipes.startAlias
          ? await rt.recipes
              .startAlias(ctx.document.origin, ctx.recipe.id, startPath)
              .catch(() => undefined)
          : false;
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    if (aliased === undefined) return ctx.refuse("recipe-not-found", "start-unread");
    if (aliased) start = startPath;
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
    // An item with Bitwarden's re-prompt starts a login on a site that honours it only
    // after its master password was typed for this document; until then the page is
    // neither filled nor pressed, and the chooser window asks (owner, 2026-10-23 12:46 UTC).
    // Its username may already have been read to match the page's accounts, as Bitwarden
    // shows usernames without asking.
    // The started login goes on across its pages, and answers the site's passkey request
    // with that item (ADR 0027), without asking again.
    const connection = snapshot.catalog.connections.find(
      (entry) => entry.id === plan.account.connectionId,
    );
    const item = connection?.items.find((entry) => entry.id === plan.account.itemId);
    if (connection && itemAsksForMasterPassword(snapshot.snapshot.settings, item, ctx.live.url)) {
      const grantKey = `${ctx.document.tabId} ${ctx.document.documentId}`;
      const grant = rt.repromptGrants.get(grantKey);
      if (
        grant?.connectionId === plan.account.connectionId &&
        grant.itemId === plan.account.itemId &&
        (grant.manualRequestId === undefined ||
          grant.manualRequestId === manual?.request.status.requestId) &&
        Date.now() - grant.at <= REPROMPT_GRANT_MS
      ) {
        rt.repromptGrants.delete(grantKey);
        typedFor = grant.connectionId;
        if (ctx.document.frameId === 0) rt.repromptWaiting.delete(ctx.document.tabId);
      } else {
        const awaiting = {
          document: ctx.document,
          account: {
            origin: ctx.document.origin,
            connectionId: plan.account.connectionId,
            itemId: plan.account.itemId,
          },
          ...(rt.picked.get(ctx.document.tabId)?.documentId === ctx.document.documentId
            ? { pick: { ...rt.picked.get(ctx.document.tabId)! } }
            : {}),
        };
        if (ctx.document.frameId === 0) rt.repromptWaiting.set(ctx.document.tabId, awaiting);
        const promptManual = rt.manualStarts.get(ctx.document.tabId);
        if (promptManual?.pick && promptManual.pick === rt.picked.get(ctx.document.tabId))
          promptManual.status = {
            requestId: promptManual.status.requestId,
            state: "evaluating",
            reason: "master-password-reprompt",
          };
        void askMasterPassword(rt, awaiting, connection, item!);
        return ctx.refuse("master-password-reprompt");
      }
    }
  }

  // A pause that started while this announcement was handled stops what it would start
  // or go on with by itself: the document is admitted again and refused as paused. A
  // login a popup pick started goes on (ADR 0062).
  const picking = ctx.previous
    ? rt.picked.get(ctx.document.tabId)?.attemptId === ctx.previous.id
    : "chosen" in plan && (plan.chosen?.source === "pick" || plan.chosen?.source === "switch");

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

  if (
    recordFor(rt, ctx.document.tabId, ctx.document.origin)?.id !== ctx.recorded?.id ||
    (latest && !terminal(latest) && latest.id !== ctx.recorded?.id)
  )
    return ctx.refuse("tab-busy");

  // A passkey Pateat returned to the tab's page, outside a login of it, signed that page
  // in: the site moves on by itself, so no login runs there by itself, as one would fill
  // and submit the password over the passkey's sign-in, also from a later step such as a
  // password page shown alone. Read here, after the admission's last wait, so an answer
  // returned while it waited counts too. A pick in the popup or an account switch still
  // logs in, and the page announces again when the answer's window ends, so a step the
  // site shows after the passkey, such as a one-time code, is filled then.
  const answeredAt =
    ctx.previous || picking ? undefined : passkeySignedInAt(rt, ctx.live, ctx.siteOrigin);
  if (answeredAt !== undefined) {
    const refused = await ctx.refuse(PASSKEY_SIGNED_IN);
    retryAfterPasskey(rt, ctx.live, answeredAt);
    return refused;
  }

  let metadata: LoginAttemptMetadata;

  let resumedPolicy: PolicyChange | undefined;

  if (ctx.previous) {
    let resumed = recoverLoginAttempt(unsentCode(rt, ctx.recipe, ctx.previous, ctx.document));
    // The page left the document a TOTP code was filled into before its click, as a code
    // input that submits on its last digit does: the page submitted the code itself, and it
    // is never filled again (ADR 0027). So did a software keyboard's page once a key was
    // pressed (ADR 0067).
    if (
      !ctx.previous.signInFill &&
      ctx.previous.document.documentId !== ctx.document.documentId &&
      codeAwaitsClick(ctx.recipe, resumed, rt.keypadPresses.get(resumed.id))
    )
      resumed = transitionLoginAttempt(resumed, autoSubmitted(ctx.recipe, resumed));
    metadata = transitionLoginAttempt(resumed, {
      type: "NAVIGATED",
      document: ctx.document,
    });
    // A new page ends a wait for the person's click, as their press led to it, and the
    // login waits for the site until it read that page (ADR 0019).
    if (!metadata.watch) metadata = followPage(personAnswered(metadata));
    if (ctx.revised)
      metadata = transitionLoginAttempt(metadata, {
        type: "REVISED",
        recipeRevision: ctx.recipe.revision,
      });
    if (!onlyChoicesSince(snapshot.snapshot, metadata.policyRevision) && !terminal(metadata)) {
      // A watched login keeps watching while the newer settings still plan its account
      // (ADR 0027).
      const kept =
        metadata.watch !== undefined &&
        snapshot.snapshot.revision > metadata.policyRevision &&
        plan.ok &&
        plan.account.connectionId === metadata.account.connectionId &&
        plan.account.itemId === metadata.account.itemId;
      metadata = transitionLoginAttempt(
        metadata,
        kept
          ? { type: "POLICY_REVISED", policyRevision: snapshot.snapshot.revision }
          : { type: "POLICY_CHANGED" },
      );
      if (!kept) resumedPolicy = { cause: "settings-revision" };
    }
  } else {
    // A new login's plan carries the facts it chose its route with.
    if (!("facts" in plan)) return ctx.refuse("no-route");
    const handlerMiss = ctx.handler === undefined ? undefined : handlerPlanMiss(plan);
    if (handlerMiss) return ctx.refuse("no-route", `handler-start:${handlerMiss}`);
    // A login that starts past the first page's passkey button (ADR 0049), for its record.
    const pastButton = !!ctx.later && !ctx.later.button && ctx.recipe.passkey !== undefined;
    // An account whose route is the passkey button that shows beside the later step
    // presses it, as on the first page (ADR 0027).
    if (ctx.later?.button && plan.route.route === "passkey") ctx.later = undefined;
    // A login that starts at a later step takes the first one that shows in the variant
    // its account fits, or a passkey answer that falls back to that variant (ADR 0049); an
    // item without a password goes no further than the step before its password.
    const startVariant =
      plan.route.route === "password"
        ? plan.route.variant
        : "fallback" in plan && typeof plan.fallback === "number"
          ? plan.fallback
          : undefined;
    const startAt =
      ctx.later && startVariant !== undefined
        ? ctx.later.variants.get(startVariant)?.[0]
        : undefined;
    if (ctx.later && startAt === undefined) return ctx.refuse("no-route", "later-variant");
    if (ctx.later && "stopAt" in plan && typeof plan.stopAt === "number" && plan.stopAt <= startAt!)
      return ctx.refuse("no-route", "password-empty:later-start");
    // Where the time before the login went, for the local log and the login record (ADR
    // 0019, ADR 0055): read before `startTiming` starts the document's time again.
    const startedAt = Date.now();
    const beforeShown =
      ctx.live.shownAt === undefined ? 0 : ctx.live.shownAt - ctx.live.timing.since;
    const admission =
      startedAt -
      Math.max(ctx.received.at, ctx.live.timing.since) -
      Math.max(0, ctx.live.timing.serviceMs + ctx.live.timing.personMs - ctx.received.spentMs);
    const timing = startTiming(rt, ctx.live, plan.account);
    metadata = transitionLoginAttempt(
      createAttemptMetadata({
        id: newId(),
        recipe: ctx.recipe,
        policyRevision: snapshot.snapshot.revision,
        account: {
          origin: ctx.document.origin,
          connectionId: plan.account.connectionId,
          itemId: plan.account.itemId,
        },
        choice: plan.route,
        ...("fallback" in plan ? { fallback: plan.fallback } : {}),
        facts: plan.facts,
        document: ctx.document,
        ...(ctx.document.frameId === 0 ? {} : { pageOrigin: ctx.siteOrigin }),
        accountSwitched: ctx.switched,
        ...(rt.restarts.has(ctx.askKey) ? { restarted: true } : {}),
        fillOnly: "fillOnly" in plan,
        signInFill: "signInFill" in plan,
        fillPermissionSource: signInPermission(snapshot.snapshot.settings, ctx.live).source,
        ...(ctx.chooser
          ? { chooser: click === undefined || click === "none" ? "entry" : click }
          : {}),
        // An item without a password stops before it (ADR 0036).
        ...("stopAt" in plan && typeof plan.stopAt === "number" ? { stopAt: plan.stopAt } : {}),
        ...("identifierStop" in plan && plan.identifierStop === true
          ? { identifierStop: true }
          : {}),
        // A hand-off stops after its identifier (ADR 0036 amendment of 2026-11-28).
        ...("handoff" in plan && plan.handoff === true ? { ssoHandoff: true } : {}),
        ...(startAt === undefined ? {} : { startAt }),
        ...(startAt !== undefined && ctx.later?.partial.has(`${startVariant}:${startAt}`)
          ? { startPartial: true }
          : {}),
        ...(start === undefined ? {} : { start }),
        ...(ctx.handler === undefined ? {} : { startHandler: ctx.handler }),
        timing,
      }),
      { type: "RESOLVE" },
    );
    openSpans(rt, metadata.id);
    // Its page hands off no more by itself, as after Back to it (#1847).
    if (metadata.ssoHandoff)
      fenceHandoff(rt, ctx.document.tabId, ctx.document.origin, ctx.live.path);
    // What the item holds and why the login takes its route, for its record (ADR 0055,
    // amended 2026-11-18): an SSO method only as the method chooser offered it (ADR 0085).
    const native = rt.sso.native.get(ctx.document.tabId);
    const offered = native && sameLoginDocument(native.document, ctx.document) ? native : undefined;
    openMethods(
      rt,
      metadata.id,
      [
        ...(plan.facts.discoverablePasskey ? (["passkey"] as const) : []),
        ...(offered?.methods ? (["sso"] as const) : []),
        ...(plan.facts.password ? (["password"] as const) : []),
      ],
      {
        ...(metadata.fillOnly ? { fillOnly: true as const } : {}),
        ...(metadata.signInFill ? { signInFill: true as const } : {}),
        ...(offered?.picked ? { picked: true as const } : {}),
        ...(offered?.passkeyRefused ? { passkeyRefused: true as const } : {}),
        ...(pastButton ? { later: true as const } : {}),
      },
    );
    addSpan(rt, metadata.id, "beforeShownMs", beforeShown);
    addSpan(rt, metadata.id, "startMs", admission);
    rt.begunIn.delete(metadata.id);
    rt.begunIn.set(metadata.id, ctx.document.documentId);
    for (const old of rt.begunIn.keys()) {
      if (rt.begunIn.size <= 256) break;
      rt.begunIn.delete(old);
    }
    if (typedFor !== undefined) holdPassword(rt, metadata.id, typedFor);
    // No listed account fits, and the list has no button for another one (ADR 0028).
    if (click === "none") metadata = transitionLoginAttempt(metadata, { type: "NOT_LISTED" });
  }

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
  bindNativeChoice(rt, ctx.document, metadata);

  reviewRequests(rt);

  if (!ctx.previous)
    report(rt, ctx.document, {
      type: "start",
      tabId: ctx.document.tabId,
      origin: ctx.document.origin,
      recipeId: metadata.recipeId,
      recipeRevision: metadata.recipeRevision,
      ...(metadata.layout === undefined ? {} : { layout: metadata.layout }),
      ...(ctx.layoutCount > 1 ? { layouts: ctx.layoutCount } : {}),
      route: metadata.route,
      ...(metadata.variant === undefined ? {} : { variant: metadata.variant }),
      ...("chosen" in plan && plan.chosen
        ? {
            account: plan.chosen.source,
            ...(plan.chosen.candidates === undefined ? {} : { candidates: plan.chosen.candidates }),
            ...(plan.chosen.source === "match" || plan.chosen.source === "site-value"
              ? { itemId: metadata.account.itemId }
              : {}),
          }
        : {}),
      ...(metadata.fillOnly || metadata.signInFill ? { fillOnly: true as const } : {}),
      ...(metadata.signInFill
        ? {
            fillMode: "sign-in-fill" as const,
            permissionSource: metadata.fillPermissionSource ?? "default",
          }
        : {}),
      ...(metadata.startStep === undefined ? {} : { startStep: metadata.startStep }),
      ...(metadata.startPartial ? { startPartial: true as const } : {}),
      ...(ctx.handler === undefined ? {} : { startHandler: ctx.handler }),
      ...(click ? { click } : {}),
      ...(listMiss ? { listMiss } : {}),
    });

  // Each new document of the tab resumes the attempt; only a change is news. A restarted
  // worker's reconnect admits the tab's page again at every start, so the local log keeps
  // a repeat only when its state, outcome or step differs from the document's last one
  // (ADR 0019 amendment of 2026-12-10); the report still goes to the rest.
  const unchanged =
    ctx.previous !== undefined &&
    metadata.state === ctx.previous.state &&
    metadata.outcome === ctx.previous.outcome;
  const logged =
    unchanged &&
    markNoted(
      rt,
      `${ctx.document.tabId} ${ctx.document.documentId}`,
      `attempt ${metadata.id} ${metadata.state} ${metadata.outcome ?? ""} ${metadata.stepIndex}`,
      true,
    );
  // Kept for the worker's next start.
  if (unchanged && !logged) void quietly(rt, () => saveSession(rt));
  reportAttempt(
    rt,
    metadata,
    ctx.recipe,
    resumedPolicy,
    unchanged ? { repeat: true, ...(logged ? { logged: true as const } : {}) } : {},
  );

  // A page that resumes a login stopped after a submission while it still holds the site
  // (ADR 0022) does nothing, and says why once (ADR 0019).
  if (
    ctx.previous?.state === "blocked" &&
    metadata.state === "blocked" &&
    ctx.previous.submissions > 0 &&
    holdsSite(ctx.previous, Date.now())
  )
    note(rt, ctx.document, ctx.live.url, "not-started", "stopped-login");

  // The choice, pick and ask markers form one session update. Snapshot only once they
  // all name the started login, rather than relying on a deferred save callback.
  let sessionChanged = manual !== undefined;
  const bindingReviewAttached = attachBindingReview(
    rt,
    run,
    "stored" in plan ? plan.stored : undefined,
  );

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
