import {
  finishedLogin,
  recoverLoginAttempt,
  renewWatch,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
  type LoginRecipe,
} from "@pateat/contracts";
import { quietly, keep, forget } from "./session-store";
import { recordKey, documentKey } from "./steps";
import { probeMode, WATCH_MS } from "./constants";
import { saveSession, reportAttempt } from "./attempt";
import { type Readiness } from "./types";
import { confirmPage } from "./markers";
import { heldElsewhere, recordFor } from "./hold";
import { followedByShown } from "./lapsed-watch";
import { nextRecordStep, type RecordPhase, type RecordSeen } from "./admit-record-policy";
import { addAskFill } from "./relogin";
import { confirmRecipeOn, startsFor } from "./generation-scope";
import type { Runtime } from "./state";
import { pageOff, recordedFillShows } from "./sign-in-fill";
import { probeRecipe } from "../dummy";
import { explicitlyPicked, pagePermission, personPick } from "./page-permission";
import { terminal } from "./attempt-state";
import { birthDateSignedOut } from "./confirm-birth-date";
import { choiceLoginRefused } from "./choice-refused";
import { identitySignedOut } from "./identity-press";
import { codeUnsent, forgetSentCode } from "./sent-code";
import { asksForSentCode } from "./sent-code-page";
import { dropCodeStart } from "./code-start";
import { admitConfirm, offersConfirmGeneration } from "./confirm-admit";
import { onLeftPage } from "./confirm-state";
import { admitRecipe } from "./admit-recipe";
import { repairShown } from "./admit-watch";
import { signedInMiss } from "./handler-start";
import { startsAgain } from "./starts-again";
import type { AdmitContext } from "./admit-context";

export async function admitRecord(rt: Runtime, ctx: AdmitContext): Promise<Readiness> {
  // A document resumes only its own origin's record in the tab, even an ended one, also
  // one of a site the tab left, so a login never submits there again.
  ctx.recorded = recordFor(rt, ctx.document.tabId, ctx.document.origin);

  ctx.askKey = recordKey(ctx.document.tabId, ctx.document.origin);

  const confirmation = await admitConfirm(rt, ctx);
  if (confirmation) return confirmation;

  // Autofill follows its own account and step ledger; it performs no logout detection.
  if (ctx.recorded?.signInFill) {
    const recorded = ctx.recorded;
    const ended = terminal(recorded);
    // A valid explicit pick starts a normal login instead, with all normal scope checks.
    // A new document starts the fill again once its sign-in form shows, as after a reload
    // or the site showing the form again, unless the fill's next field is ready there too,
    // as in a form posted back to its own path; any new document after one that ended
    // starts again. Only replay into the same document is fenced.
    const picked = explicitlyPicked(rt, ctx.document);
    const fresh = recorded.document.documentId !== ctx.document.documentId;
    let restart = picked || (fresh && ended);
    if (!restart && fresh && ctx.start?.path === ctx.live.path) {
      const recipe =
        probeMode && ctx.document.origin === rt.vars.origin
          ? probeRecipe(rt.vars.origin, `/${recorded.recipeId.replace(/^demo-/, "")}`)
          : recorded.chooser
            ? undefined
            : await Promise.resolve(
                rt.recipes.recipe(
                  ctx.document.origin,
                  ctx.live.path,
                  recorded.recipeId,
                  recorded.layout,
                  recorded.start,
                ),
              ).catch(() => undefined);
      const goesOn =
        recipe !== undefined && (await recordedFillShows(rt, ctx.live, recipe, recorded));
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      restart = !goesOn;
    }
    // A paused site's fill that has not ended stops on its next page before any step, as
    // a paused automatic login does (ADR 0062), also one a restarted worker resumes.
    const paused =
      ctx.paused && !ended && personPick(rt, ctx.document.tabId)?.attemptId !== recorded.id;
    if (restart || paused) {
      const run = rt.attempts.get(ctx.document.tabId);
      const own = run?.metadata.id === recorded.id ? run : undefined;
      if (!ended) {
        const stopped = transitionLoginAttempt(own?.metadata ?? recoverLoginAttempt(recorded), {
          type: "POLICY_CHANGED",
        });
        if (own) own.metadata = stopped;
        reportAttempt(
          rt,
          stopped,
          own?.recipe,
          picked
            ? { cause: "plan", reason: "account-picked" }
            : paused
              ? { cause: "paused" }
              : { cause: "plan", reason: "sign-in-shown" },
        );
      }
      if (own) rt.attempts.delete(ctx.document.tabId);
      try {
        await forget(rt, ctx.askKey);
      } catch {
        return ctx.refuse("storage-unavailable");
      }
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      ctx.recorded = undefined;
    }
    return admitRecipe(rt, ctx);
  }

  /** A `confirm` page set to `off` only reports itself, as on a fresh visit (ADR 0035). */
  const confirmOff = async (confirm: LoginRecipe): Promise<Readiness | undefined> => {
    const snapshot = await rt.settings
      .handle({ version: 1, type: "settings.get" })
      .catch(() => undefined);
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    if (!snapshot?.ok) return undefined;
    const permission = pagePermission(snapshot.snapshot.settings, ctx.live.url, "confirm");
    return permission.permission === "fill"
      ? undefined
      : pageOff(rt, ctx.live, confirm, permission.source, ctx.shown?.amount);
  };

  /**
   * Whether the handler the page shows alone counts as a first step after a finished login
   * (ADR 0062 A): a `passkey` one as a logout; a code one only on another document than the
   * one a login ended signed in on, so a code refused, or asked for beside the page that
   * login read, is never answered again by itself (ADR 0049 amendment of 2026-12-24). Neither
   * a `passkey` nor a `totp` one does beside a signed-in marker, as on a page that asks a
   * signed-in person for the passkey once more: a login would not start there either, and the
   * record says that the tab is signed in (amendment of 2027-01-01).
   */
  let signedInStill = false;
  const handlerReleases = (at: AdmitContext["handlerStart"], ended = ctx.recorded) =>
    at !== undefined &&
    !signedInStill &&
    (at.kind === "passkey" ||
      (ended?.state === "authenticated" &&
        !ended.unconfirmed &&
        ended.document.documentId !== ctx.document.documentId))
      ? at
      : undefined;

  /**
   * In the tab that signed in, a page that shows an account by name beside a control for
   * another one in place of its recipe's form, as after a sign-out, is sent as a list as in
   * any tab (ADR 0028 amendment of 2026-12-24). The login's record stays: only the stored
   * list, once it shows as a first step, releases it as a logout (ADR 0021 D).
   */
  const repairAfterSignOut = async (ended: LoginAttemptMetadata): Promise<void> => {
    const { shown, live } = ctx;
    if (ended.state !== "authenticated" || !shown?.names || shown.path !== live.path) return;
    // The page a login that ended in an opened tab left is no page after a sign-out.
    if (onLeftPage(rt, ended)) return;
    if (probeMode && live.document.origin === rt.vars.origin) return;
    const recipe = await Promise.resolve(rt.recipes.recipe(live.document.origin, live.path)).catch(
      () => undefined,
    );
    if (recipe && rt.documents.get(ctx.key) === live) repairShown(rt, ctx, recipe, shown);
  };

  // Each decision sees the current context and picks after the preceding awaited effect.
  const recordStep = (phase: RecordPhase, seen: Omit<RecordSeen, "phase"> = {}, now = 0) =>
    nextRecordStep(
      ctx.recorded,
      {
        frameId: ctx.document.frameId,
        documentId: ctx.document.documentId,
        // A handler shown alone counts only as a logout after a finished login (ADR 0062
        // A); it never ends a watched or stopped one (ADR 0049, 2026-12-19).
        showsFirstStep:
          (
            ctx.start ??
            (phase.startsWith("finished") ? handlerReleases(ctx.handlerStart) : undefined)
          )?.path === ctx.live.path,
        hasTopUrl: Boolean(ctx.live.topUrl),
        paused: ctx.paused,
        probe: probeMode && ctx.document.origin === rt.vars.origin,
        pickedAttemptId: personPick(rt, ctx.document.tabId)?.attemptId,
        picked: personPick(rt, ctx.document.tabId) !== undefined,
        recordedAt: ((stored) => (stored?.id === ctx.recorded?.id ? stored?.changedAt : undefined))(
          rt.persisted.get(ctx.askKey),
        ),
        switching: ["running", "signed-out"].includes(
          rt.switchStates.get(ctx.document.tabId)?.state ?? "",
        ),
      },
      { phase, ...seen },
      now,
    );

  // A fill-only login is forgotten when it ends; one a stopped worker left ended is too.
  if (ctx.recorded && recordStep("fill-only").kind === "forget-fill-only") {
    try {
      await forget(rt, ctx.askKey);
    } catch {
      return ctx.refuse("storage-unavailable");
    }
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    ctx.recorded = undefined;
  }

  /**
   * Releases a tab's finished login of this origin once its first step shows again (ADR
   * 0021 D, ADR 0062): the page then logs in as on any visit. After a completion that its own
   * document corrects (`corrected`, ADR 0029 amended 2026-11-03), which is logged as such,
   * the tab and the origin's other tabs ask for an account instead, and that page is never
   * filled again, as after a failure shown (`markFailure`).
   * Returns a refusal when it could not, else undefined.
   */
  const releaseFinished = async (
    released: LoginAttemptMetadata,
    corrected: boolean,
  ): Promise<Readiness | undefined> => {
    const { tabId } = released.document;
    const releasedKey = recordKey(tabId, ctx.document.origin);
    const own = rt.attempts.get(tabId);
    const recipe = own?.metadata.id === released.id ? own.recipe : undefined;
    if (rt.attempts.get(tabId)?.metadata.id === released.id) rt.attempts.delete(tabId);
    forgetSentCode(rt, released.id);
    birthDateSignedOut(rt, released, ctx.live);
    identitySignedOut(rt, released, ctx.live);
    choiceLoginRefused(rt, released.id, ctx.document, "signed-out");
    const unpicked = rt.picked.get(tabId)?.attemptId === released.id && rt.picked.delete(tabId);
    // The page that corrected it is never filled with an account again.
    const rejectedPage = documentKey(released.document);
    const asked = !corrected || rt.rejectedAsks.has(releasedKey);
    const unfilled = corrected && !rt.askFills.has(rejectedPage);
    // The tab must keep asking after a restart, so its ask is stored first.
    if (!asked || unfilled) {
      rt.rejectedAsks.add(releasedKey);
      if (unfilled) addAskFill(rt, rejectedPage);
      try {
        await saveSession(rt);
      } catch {
        if (!asked) rt.rejectedAsks.delete(releasedKey);
        if (unfilled) rt.askFills.delete(rejectedPage);
        return ctx.refuse("storage-unavailable");
      }
    } else if (unpicked) void quietly(rt, () => saveSession(rt));
    try {
      await forget(rt, releasedKey);
    } catch {
      return ctx.refuse("storage-unavailable");
    }
    // A page of that tab admitted meanwhile may have resumed the record; it stops too.
    if (rt.attempts.get(tabId)?.metadata.id === released.id) rt.attempts.delete(tabId);
    // The completion becomes an unknown result with the sign-in form shown, as for a form
    // shown again before the login settled; its times went with the completion.
    if (corrected) {
      reportAttempt(
        rt,
        { ...released, state: "blocked", outcome: "unknown-submit" },
        recipe,
        undefined,
        { corrected: true, reason: "sign-in-shown" },
      );
      if (released.route === "password") rt.badge.formShown?.(tabId, true);
    }
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    return undefined;
  };

  /**
   * Ends a login whose code page the tab left before the code came (ADR 0092 amendment of
   * 2026-12-24): its wait goes, and the tab starts again once, or asks as after a stopped
   * login when it was already such a restart. Returns a refusal when it could not, else
   * undefined.
   */
  const leaveCodePage = async (
    login: LoginAttemptMetadata,
    recipe: LoginRecipe,
  ): Promise<Readiness | undefined> => {
    const { tabId } = login.document;
    const key = recordKey(tabId, ctx.document.origin);
    rt.attempts.delete(tabId);
    forgetSentCode(rt, login.id);
    dropCodeStart(rt, login);
    const pick = rt.picked.get(tabId);
    const unpicked = pick?.attemptId === login.id && rt.picked.delete(tabId);
    const marks = startsAgain(login, unpicked && !pick.site, true) ? rt.restarts : rt.stoppedAsks;
    const marked = !marks.has(key);
    marks.add(key);
    try {
      await saveSession(rt);
    } catch {
      if (marked) marks.delete(key);
      if (unpicked) rt.picked.set(tabId, pick);
      return ctx.refuse("storage-unavailable");
    }
    reportAttempt(rt, transitionLoginAttempt(login, { type: "CANCEL" }), recipe, undefined, {
      reason: "code-page-left",
    });
    try {
      await forget(rt, key);
    } catch {
      return ctx.refuse("storage-unavailable");
    }
    if (rt.attempts.get(tabId)?.metadata.id === login.id) rt.attempts.delete(tabId);
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    return undefined;
  };

  /**
   * Ends a watched login, which never signed in, once the recipe's first step shows again,
   * as after a code or an approval expired (ADR 0027). Only the watched login's tab asks
   * and fills, as after a stopped login (owner, 2026-10-13). Only its own tab's page ends
   * it: until the watch ends, the site's other tabs that share its cookies wait (owner,
   * 2026-10-23). Returns a refusal when it could not, else undefined.
   */
  const abandonWatch = async (
    watchedLogin: LoginAttemptMetadata,
  ): Promise<Readiness | undefined> => {
    const { tabId } = watchedLogin.document;
    const watchedKey = recordKey(tabId, ctx.document.origin);
    const run = rt.attempts.get(tabId);
    const own = run?.metadata.id === watchedLogin.id ? run : undefined;
    if (own) rt.attempts.delete(tabId);
    // Nor does a wait for a code sent to the person outlive it (ADR 0092).
    forgetSentCode(rt, watchedLogin.id);
    const pick = rt.picked.get(tabId);
    const unpicked = pick?.attemptId === watchedLogin.id && rt.picked.delete(tabId);
    // A login watched after a challenge starts again in this page, once (ADR 0027
    // amendment of 2026-12-19); any other the tab asks for. Either must hold after a
    // restart of the worker, so it is stored first.
    const marks = startsAgain(watchedLogin, unpicked && !pick.site) ? rt.restarts : rt.stoppedAsks;
    const marked = !marks.has(watchedKey);
    marks.add(watchedKey);
    try {
      await saveSession(rt);
    } catch {
      // The pick stays, so the tab's next page still knows the account was picked.
      if (marked) marks.delete(watchedKey);
      if (unpicked) rt.picked.set(tabId, pick);
      return ctx.refuse("storage-unavailable");
    }
    reportAttempt(
      rt,
      transitionLoginAttempt(own?.metadata ?? watchedLogin, {
        type: "WATCH_ENDED",
        abandoned: true,
      }),
      own?.recipe,
    );
    try {
      await forget(rt, watchedKey);
    } catch {
      return ctx.refuse("storage-unavailable");
    }
    // A page of that tab admitted meanwhile may have resumed the record; it stops too.
    if (rt.attempts.get(tabId)?.metadata.id === watchedLogin.id) rt.attempts.delete(tabId);
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    return undefined;
  };

  // The tab's top page left the code page before the code came, as the person going back
  // to the sign-in form: no code went to the site. The login ends there and, once, starts
  // again from the first step in the tab's next sign-in form, as after a challenge (owner,
  // 2026-12-24, ADR 0092); it does not watch on, which would hold the tab. A page that the
  // login's own press of the code's send button brought and that asks for the same code is
  // still that page (amendment of 2026-12-25).
  {
    const run = rt.attempts.get(ctx.document.tabId);
    if (
      ctx.recorded &&
      run?.metadata.id === ctx.recorded.id &&
      ctx.document.frameId === 0 &&
      run.metadata.document.frameId === 0 &&
      !terminal(run.metadata) &&
      codeUnsent(rt, run.recipe, run.metadata, ctx.document) &&
      !(await asksForSentCode(rt, run, ctx.live))
    ) {
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      const refused = await leaveCodePage(run.metadata, run.recipe);
      if (refused) return refused;
      ctx.recorded = undefined;
    }
  }

  // A watch that ran out ends the login where it stopped (ADR 0027). Its record keeps its
  // time, so it does not hold the site again.
  // The page a watch that ran out began in; another page that shows the first step then
  // asks as after a stopped login (below).
  let watchEnded: string | undefined;

  if (ctx.recorded && recordStep("watch", {}, Date.now()).kind === "end-watch") {
    watchEnded = ctx.recorded.watch?.documentId;
    const run = rt.attempts.get(ctx.document.tabId);
    const own = run?.metadata.id === ctx.recorded.id ? run : undefined;
    // It ended when the watch ran out, which may be long before this page showed; the
    // time between counts for nothing (ADR 0019).
    const endedAt = Math.min(Date.now(), (ctx.recorded.watch?.since ?? 0) + WATCH_MS);
    const ended = followedByShown(
      rt,
      transitionLoginAttempt(own?.metadata ?? ctx.recorded, { type: "WATCH_ENDED" }, endedAt),
    );
    if (own) own.metadata = ended;
    reportAttempt(rt, ended, own?.recipe, undefined, { endedAt });
    try {
      await keep(rt, ended, false);
    } catch {
      return ctx.refuse("storage-unavailable");
    }
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    ctx.recorded = ended;
  }

  // While a login is watched, its recipe's first step showing in a new page of the tab
  // means the person is back at the start, as when a code or an approval expired: the
  // login never signed in. It ends, and only this tab asks and fills without pressing
  // anything (ADR 0027). The page the watch began in never ends it.
  if (ctx.recorded && recordStep("abandon-watch").kind === "abandon-watch") {
    const refused = await abandonWatch(ctx.recorded);
    if (refused) return refused;
    ctx.recorded = undefined;
  }

  // A paused site's automatic login that has not ended stops on its next page before any
  // step, as when its pause started (ADR 0062); one a popup pick started goes on.
  if (ctx.recorded && recordStep("pause").kind === "stop-paused") {
    const run = rt.attempts.get(ctx.document.tabId);
    const own = run?.metadata.id === ctx.recorded.id ? run : undefined;
    const ended = transitionLoginAttempt(own?.metadata ?? recoverLoginAttempt(ctx.recorded), {
      type: "POLICY_CHANGED",
    });
    if (own) rt.attempts.delete(ctx.document.tabId);
    forgetSentCode(rt, ctx.recorded.id);
    reportAttempt(rt, ended, own?.recipe, { cause: "paused" });
    try {
      await forget(rt, recordKey(ctx.document.tabId, ctx.recorded.account.origin));
    } catch {
      return ctx.refuse("storage-unavailable");
    }
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    ctx.recorded = undefined;
  }

  const shownAlone = ctx.start ? undefined : handlerReleases(ctx.handlerStart);
  if (shownAlone && ctx.recorded && finishedLogin(ctx.recorded)) {
    signedInStill = (await signedInMiss(rt, ctx.live, shownAlone.kind)) !== undefined;
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  }
  const finished = recordStep("finished", {}, Date.now());

  if (ctx.recorded && finished.kind === "read-confirm") {
    // Until the recipe's first step shows again, the page keeps watching for it.
    const { correctedHere } = finished;
    // A page generated as a verification while signed in is no logout either, even when
    // it announces a start from starts read before its recipe was generated again (ADR
    // 0035): the service keeps one recipe per path, so no sign-in recipe starts there.
    const confirm = finished.read
      ? await confirmRecipeOn(rt, ctx.document.origin, ctx.live.path)
      : undefined;
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    const release = recordStep(finished.next, {
      confirm: confirm !== undefined,
      correctedHere,
    });
    if (release.kind === "keep-watching") {
      const starts = await startsFor(rt, ctx.document.origin);
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      const off = confirm && (await confirmOff(confirm));
      if (off) return off;
      // Not a recipe's first step on its path, so the login stays (ADR 0021 D).
      const visit = confirm && confirmPage(rt, ctx.live, confirm);
      // A page without a recipe in a tab whose login was confirmed may be classified once:
      // the document announces its sign-in input only after an answer that offers it.
      const offer = !confirm && (await offersConfirmGeneration(rt, ctx, ctx.recorded));
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      if (visit) ctx.notStarted("confirm-unsupported", visit);
      else ctx.notStarted("logged-in");
      if (!confirm) await repairAfterSignOut(ctx.recorded);
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      return {
        ok: false,
        reason: "logged-in",
        starts,
        ...(visit ? { confirm: visit.first } : {}),
        ...(offer ? { generate: true as const } : {}),
      };
    }
    // It shows again after a finished login, as after a logout. Only this tab's record
    // for this origin is released, and the page logs in again (ADR 0062), unless it is the
    // document the login just completed in: then the login did not sign in, and the tab
    // asks (ADR 0029, amended 2026-11-03).
    const refused = await releaseFinished(
      ctx.recorded,
      release.kind === "release-finished" && release.corrected,
    );
    if (refused) return refused;
    // Only a login that signed in mails again by itself (ADR 0092 amendment of
    // 2026-12-20): ADR 0062's limit counts only those.
    if (ctx.recorded.outcome !== "authenticated") ctx.unconfirmed = true;
    ctx.recorded = undefined;
  }

  if (ctx.recorded && recordStep("stopped").kind === "release-stopped") {
    // A login Pateat itself stopped before submitting anything holds no tab, its own
    // included: a new page of the tab logs in as a new tab would, with the saved default
    // or by asking when several accounts match (ADR 0022). One that submitted is resumed,
    // so a site that sends the tab back to its first step never gets it again; only its
    // form showing on a later page makes the tab ask and fill (below).
    const released = ctx.recorded;
    if (rt.attempts.get(ctx.document.tabId)?.metadata.id === released.id)
      rt.attempts.delete(ctx.document.tabId);
    forgetSentCode(rt, released.id);
    if (rt.picked.get(ctx.document.tabId)?.attemptId === released.id) {
      rt.picked.delete(ctx.document.tabId);
      void quietly(rt, () => saveSession(rt));
    }
    try {
      await forget(rt, ctx.askKey);
    } catch {
      return ctx.refuse("storage-unavailable");
    }
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    ctx.recorded = undefined;
  }

  if (ctx.recorded && recordStep("lapsed", {}, Date.now()).kind === "renew-watch") {
    // Nothing goes on for a recipe withdrawn since, or beside another tab's login of the
    // site; the page is then handled as after any stopped login (below).
    const withdrawn = await rt.recipes
      .withdrawn?.(ctx.document.origin, ctx.recorded.recipeId)
      .catch(() => false);
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    if (
      withdrawn !== true &&
      !heldElsewhere(rt, ctx.document.tabId, ctx.document.origin) &&
      // The page may have shown the first step meanwhile.
      recordStep("lapsed", {}, Date.now()).kind === "renew-watch"
    ) {
      const run = rt.attempts.get(ctx.document.tabId);
      const own = run?.metadata.id === ctx.recorded.id ? run : undefined;
      const renewed = renewWatch(own?.metadata ?? ctx.recorded);
      if (own) own.metadata = renewed;
      reportAttempt(rt, renewed, own?.recipe, undefined, { reason: "watch-renewed" });
      try {
        await keep(rt, renewed);
      } catch {
        return ctx.refuse("storage-unavailable");
      }
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      ctx.recorded = renewed;
    }
  }

  const submitted = recordStep("submitted", { watchEnded }, Date.now());

  if (ctx.recorded && submitted.kind === "read-confirm") {
    // A login that stopped after it submitted is resumed by the tab's later pages, so it
    // never submits again. Its form showing again on one of them asks for an account, in
    // this tab only, and fills without pressing anything (ADR 0021 D, owner's choice
    // 2026-10-12); until then the page watches for it.
    const confirm = submitted.read
      ? await confirmRecipeOn(rt, ctx.document.origin, ctx.live.path)
      : undefined;
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    const withdrawal = recordStep(submitted.next, { confirm: confirm !== undefined });
    // Nor does its recipe's first step show again once the recipe was withdrawn, as one
    // revoked on the dashboard: the tab is released as after it, so its pages may be sent
    // for generation again. A recipe that only dropped the login's layout still starts.
    const withdrawn =
      withdrawal.kind === "read-withdrawn" &&
      withdrawal.read &&
      (await rt.recipes.withdrawn?.(ctx.document.origin, ctx.recorded.recipeId).catch(() => false));
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    if (
      recordStep("submitted-withdrawn", {
        confirm: confirm !== undefined,
        withdrawn: withdrawn === true,
      }).kind === "keep-watching"
    ) {
      const starts = await startsFor(rt, ctx.document.origin);
      if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
      const off = confirm && (await confirmOff(confirm));
      if (off) return off;
      const visit = confirm && confirmPage(rt, ctx.live, confirm);
      if (visit) ctx.notStarted("confirm-unsupported", visit);
      else ctx.notStarted("stopped-login");
      return {
        ok: false,
        reason: "login-stopped",
        starts,
        ...(visit ? { confirm: visit.first } : {}),
      };
    }
    const released = ctx.recorded;
    if (rt.attempts.get(ctx.document.tabId)?.metadata.id === released.id)
      rt.attempts.delete(ctx.document.tabId);
    forgetSentCode(rt, released.id);
    const pick = rt.picked.get(ctx.document.tabId);
    const unpicked = pick?.attemptId === released.id && rt.picked.delete(ctx.document.tabId);
    // A login that ended at a challenge starts again, once (ADR 0027 amendment of
    // 2026-12-19); the tab asks after any other. Either is stored first.
    const marks = startsAgain(released, unpicked && !pick.site) ? rt.restarts : rt.stoppedAsks;
    const marked = !marks.has(ctx.askKey);
    marks.add(ctx.askKey);
    try {
      await saveSession(rt);
    } catch {
      if (marked) marks.delete(ctx.askKey);
      if (unpicked) rt.picked.set(ctx.document.tabId, pick);
      return ctx.refuse("storage-unavailable");
    }
    try {
      await forget(rt, ctx.askKey);
    } catch {
      return ctx.refuse("storage-unavailable");
    }
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    ctx.recorded = undefined;
  }

  return admitRecipe(rt, ctx);
}
