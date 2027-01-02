import { ssoDescribed, ssoMoved } from "./sso/moved";
import { authorizeSso } from "./sso-effects";
import { ssoAuthorizeSchema, stayAuthorizeSchema } from "../sso-operation-wire";
import { authorizeStay } from "./stay-signed-in";
import { cancelSso, ssoVaultChanged } from "./sso/flow";
import { dropSsoMappings } from "./sso-scope";
import * as v from "valibot";
import { ssoPopupMessage } from "./sso-choices";
import { authorizeConfirmation } from "./confirm-fill";
import { cancelConfirm, confirmBusy, forgetConfirmTab } from "./confirm-state";
import {
  CHOICE_ONLY_CAUSES,
  chosenCharacters,
  sameLoginDocument,
  validateLoginOperation,
  type LoginAttemptMetadata,
  type LoginDocument,
  type SettingsChangeCause,
} from "@pateat/contracts";
import { browser } from "wxt/browser";
import {
  authorizeSchema,
  charactersRequestSchema,
  destinationCheckSchema,
  detailAuthorizeSchema,
  keypadPressSchema,
  cancelSchema,
  configureSchema,
  helloSchema,
  observationSchema,
  statusSchema,
  submittedSchema,
  movedSchema,
  describedSchema,
  codeChangedSchema,
  codeTypedSchema,
  personSubmittedSchema,
  personStepSchema,
  probeControlSchema,
} from "../wire";
import { DEMO_PROBE_ACCOUNT } from "../dummy";
import {
  choiceRequestSchema,
  defaultChosenRequestSchema,
  pauseRequestSchema,
  pauseStateRequestSchema,
  pickRequestSchema,
  repromptRequestSchema,
  statusRequestSchema,
  switchRequestSchema,
} from "../choice-wire";
import { senderDocumentOrigin, senderPageUrl } from "../../messaging/sender";
import {
  detailFillRequestSchema,
  detailRemoveRequestSchema,
  detailRequestSchema,
} from "../detail-wire";
import {
  confirmFillRequestSchema,
  manualCancelRequestSchema,
  manualOfferRequestSchema,
  manualStartRequestSchema,
} from "../manual-wire";
import { confirmPickStart } from "./confirm-pick";
import { probeMode } from "./constants";
import { type Sender, type Execution } from "./types";
import { change, send, current, saveSession, report, inProgress, unsubmitted } from "./attempt";
import { forgetSentCode, sentCodeTyped, sweepSentCodes } from "./sent-code";
import { stopSentCode } from "./sent-code-shown";
import { openLinkOffer } from "./link-offer";
import { codeWaitStopRequestSchema, linkOfferOpenRequestSchema } from "../code-wait-wire";
import { confirmCodeTyped, forgetConfirmCodes, recheckConfirmCodes } from "./confirm-code";
import { watchesHere, watchMessage } from "./page-watches";
import { forgetAgentTab } from "./agent-account";
import { popupChoice, popupStatus, pickFor, clearChoice, defaultChosenFor } from "./choice";
import {
  pauseFor,
  pauseStateFor,
  pausingSettings,
  settingsPause,
  showTabPause,
  pauseOf,
  stopNewlyPaused,
} from "./pause";
import { switchFor } from "./switch-run";
import { manualCancel, manualOffer, manualStart } from "./manual";
import { endManual } from "./manual-scope";
import { popupDetail, popupDetailFill, popupDetailRemove, detailFillCurrent } from "./detail-popup";
import { repromptFor, dropReprompt } from "./master-password";
import { routedHere, describedHere, changedHere, terminal, idle } from "./attempt-state";
import { drive } from "./run-steps";
import { confirmationPress, mayPressKeys, noteKeypadPress } from "./keypad-presses";
import { frameKey, choiceKey } from "./steps";
import { notePersonSubmitted } from "./credential-sent";
import { ready } from "./generation";
import { destinationRefusal, accountDestinationRefusal } from "./step-destination";
import { allowed, mayRun } from "./plan-2";
import { reviewRequests, secondFactorAfterCompletion } from "./passkey";
import { armSiteWait, dropKept, quietly, scopes } from "./session-store";
import { leaveConfirm } from "./markers";
import { rejectedElsewhere, recordFor } from "./hold";
import { forgetClosedSites } from "./relogin";
import { forgetPrivateSignIns } from "./signed-in-by-hand";
import { defaultDecides } from "./site-default";
import type { Runtime } from "./state";
import { personStepped } from "./passkey-named";
import { bindingRepairRequestSchema, bindingReviewRequestSchema } from "../binding-review-wire";
import { popupBindingReview, pickBindingReview, clearBindingReview } from "./binding-review";

export const probeDocument = (rt: Runtime, url: URL) =>
  probeMode &&
  url.origin === rt.vars.origin &&
  url.protocol === "http:" &&
  url.hostname === "127.0.0.1";

// The synthetic fixture embeds its frames in a page on another loopback port to test refusal.
export const probeTop = (_rt: Runtime, url: URL) =>
  probeMode && url.protocol === "http:" && url.hostname === "127.0.0.1";

export const admitted = async (rt: Runtime, url: URL) =>
  probeDocument(rt, url) ||
  (rt.sites !== undefined && (await rt.sites.admission(url)) === "admitted");

/**
 * The browser-identified document. A frame inside the page is admitted only when the
 * tab's page is admitted too; excluded sites stop it on either side (ADR 0017). A
 * document whose origin is not its URL's, such as a page the site isolates with a CSP
 * `sandbox` header or a sandboxed frame, is not the site and is refused.
 */
export async function identify(rt: Runtime, sender: Sender): Promise<LoginDocument | undefined> {
  if (
    sender.id !== browser.runtime.id ||
    sender.tab?.id === undefined ||
    sender.frameId === undefined ||
    !sender.documentId ||
    // A prerendered page also has a nonzero frame ID; it is not a frame of the tab.
    (sender as { documentLifecycle?: string }).documentLifecycle === "prerender" ||
    !sender.url ||
    senderDocumentOrigin(sender) === undefined
  )
    return undefined;
  if (sender.tab.incognito !== undefined) rt.incognitoTabs.set(sender.tab.id, sender.tab.incognito);
  try {
    const url = new URL(sender.url);
    if (!(await admitted(rt, url))) return undefined;
    if (sender.frameId !== 0) {
      // Only the top page's URL is known here, not its origin. A sandboxed top page still
      // cannot have a login filled under it: its frames inherit the sandbox, so their own
      // origin check above refuses them.
      const top = sender.tab.url ? new URL(sender.tab.url) : undefined;
      if (!top || !(probeTop(rt, top) || (await admitted(rt, top)))) return undefined;
    }
    return {
      origin: url.origin,
      tabId: sender.tab.id,
      frameId: sender.frameId,
      documentId: sender.documentId,
    };
  } catch {
    return undefined;
  }
}

/**
 * The sender of an announcement with the URL its document has now. The browser keeps the
 * URL a document loaded with, so a frame says its own, which counts only on the origin the
 * browser named and at another path: a changed query or fragment alone leaves the loaded
 * URL, so a request made for that page still holds. The tab's page needs none: `admit`
 * reads the tab's URL.
 */
export function senderNow(sender: Sender, url: string | undefined): Sender {
  if (!url || !sender.url || !sender.frameId) return sender;
  const loaded = URL.parse(sender.url);
  const now = URL.parse(url);
  return loaded && now && now.origin === loaded.origin && now.pathname !== loaded.pathname
    ? { ...sender, url: now.href }
    : sender;
}

export const trusted = (_rt: Runtime, sender: Sender) =>
  sender.id === browser.runtime.id &&
  senderPageUrl(sender) === browser.runtime.getURL("/options.html") &&
  !sender.tab?.url?.startsWith("http:");

export const fromPopup = (_rt: Runtime, sender: Sender) =>
  sender.id === browser.runtime.id &&
  senderPageUrl(sender) === browser.runtime.getURL("/popup.html");

export async function handle(rt: Runtime, message: unknown, sender: Sender): Promise<unknown> {
  if (v.safeParse(ssoAuthorizeSchema, message).success) return authorizeSso(rt, message, sender);
  if (v.safeParse(stayAuthorizeSchema, message).success) return authorizeStay(rt, message, sender);
  // Probe controls are compiled into every build but answer only in the probe build.
  if (probeMode && trusted(rt, sender)) {
    const control = v.safeParse(probeControlSchema, message);
    if (control.success) {
      if (control.output.action === "release") {
        if (!rt.vars.releaseCheckpoint) return { ok: false, reason: "checkpoint-not-paused" };
        rt.vars.releaseCheckpoint();
        return { ok: true };
      }
      if (rt.vars.armed || rt.vars.checkpoint) return { ok: false, reason: "checkpoint-busy" };
      rt.vars.armed = control.output.checkpoint;
      rt.vars.armTimer = setTimeout(() => {
        rt.vars.armed = undefined;
      }, 30000);
      return { ok: true };
    }
    const config = v.safeParse(configureSchema, message);
    if (config.success) {
      await rt.vars.loaded;
      if (rt.persisted.size) return { ok: false, reason: "attempts-exist" };
      rt.vars.origin = config.output.origin;
      rt.vars.account = config.output.account ?? DEMO_PROBE_ACCOUNT;
      rt.vars.probePasskey = config.output.passkey;
      rt.vars.probeTotp = config.output.totp === true;
      rt.vars.probeNoPassword = config.output.password === "empty";
      rt.vars.probeStepWaitMs = config.output.stepWaitMs;
      await rt.probeConfig.write({
        origin: rt.vars.origin,
        ...(config.output.account ? { account: rt.vars.account } : {}),
        ...(rt.vars.probePasskey ? { passkey: rt.vars.probePasskey } : {}),
        ...(rt.vars.probeTotp ? { totp: true } : {}),
        ...(rt.vars.probeNoPassword ? { password: "empty" as const } : {}),
        ...(rt.vars.probeStepWaitMs === undefined ? {} : { stepWaitMs: rt.vars.probeStepWaitMs }),
      });
      return { ok: true };
    }
    if (v.safeParse(statusSchema, message).success) {
      await rt.vars.loaded;
      return {
        version: 1,
        ok: true,
        ...(rt.vars.checkpoint ? { checkpoint: rt.vars.checkpoint } : {}),
        attempts: [
          ...rt.persisted.values(),
          ...[...rt.sso.flows.values()].flatMap((work) =>
            work.parent && !rt.persisted.values().some((record) => record.id === work.parent!.id)
              ? [work.parent]
              : [],
          ),
        ],
        // Tabs that ask because the site rejected their login (ADR 0021 D).
        asks: [...rt.rejectedAsks].map(() => "rejected"),
        documents: [...rt.documents.values()].map((live) => ({
          ...live.document,
          ...(live.state ? { state: live.state } : {}),
          ...(live.reason ? { reason: live.reason } : {}),
          ...(live.observations ? { observations: live.observations } : {}),
        })),
      };
    }
    const cancel = v.safeParse(cancelSchema, message);
    if (cancel.success) {
      const run = rt.attempts.get(cancel.output.tabId);
      if (!run) return { ok: false, reason: "attempt-not-found" };
      await change(rt, run, { type: "CANCEL" });
      await send(rt, run.live, { type: "login.cancel" }).catch(() => undefined);
      return { ok: true };
    }
    return undefined;
  }
  if (fromPopup(rt, sender)) {
    const sso = ssoPopupMessage(rt, message);
    if (sso) return sso;
    const manualGet = v.safeParse(manualOfferRequestSchema, message);
    if (manualGet.success) return manualOffer(rt, manualGet.output.tabId);
    const manualRun = v.safeParse(manualStartRequestSchema, message);
    if (manualRun.success) return manualStart(rt, manualRun.output);
    const manualStop = v.safeParse(manualCancelRequestSchema, message);
    if (manualStop.success) return manualCancel(rt, manualStop.output);
    const confirmFill = v.safeParse(confirmFillRequestSchema, message);
    if (confirmFill.success) return confirmPickStart(rt, confirmFill.output);
    const ask = v.safeParse(choiceRequestSchema, message);
    if (ask.success) return popupChoice(rt, ask.output.tabId);
    const pausing = v.safeParse(pauseRequestSchema, message);
    if (pausing.success)
      return pauseFor(
        rt,
        pausing.output.tabId,
        pausing.output.paused ? pausing.output.length : undefined,
      );
    const pauseState = v.safeParse(pauseStateRequestSchema, message);
    if (pauseState.success) return pauseStateFor(rt, pauseState.output.tabId);
    const asked = v.safeParse(statusRequestSchema, message);
    if (asked.success) return popupStatus(rt, asked.output.tabId, asked.output.pageOrigin);
    const stopWait = v.safeParse(codeWaitStopRequestSchema, message);
    if (stopWait.success) return stopSentCode(rt, stopWait.output.tabId);
    const openLink = v.safeParse(linkOfferOpenRequestSchema, message);
    if (openLink.success) return openLinkOffer(rt, openLink.output);
    const pick = v.safeParse(pickRequestSchema, message);
    if (pick.success) return pickFor(rt, pick.output);
    const switched = v.safeParse(switchRequestSchema, message);
    if (switched.success) return switchFor(rt, switched.output);
    const review = v.safeParse(bindingReviewRequestSchema, message);
    if (review.success)
      return popupBindingReview(rt, review.output.tabId, review.output.reconnect === true);
    const repair = v.safeParse(bindingRepairRequestSchema, message);
    if (repair.success) return pickBindingReview(rt, repair.output);
    const detail = v.safeParse(detailRequestSchema, message);
    if (detail.success) return popupDetail(rt, detail.output.tabId);
    const fill = v.safeParse(detailFillRequestSchema, message);
    if (fill.success) return popupDetailFill(rt, fill.output);
    const remove = v.safeParse(detailRemoveRequestSchema, message);
    if (remove.success) return popupDetailRemove(rt, remove.output.tabId, remove.output.detail);
    const reprompt = v.safeParse(repromptRequestSchema, message);
    if (reprompt.success) return repromptFor(rt, reprompt.output.tabId);
    const chosen = v.safeParse(defaultChosenRequestSchema, message);
    if (chosen.success) return defaultChosenFor(rt, chosen.output.tabId);
    return undefined;
  }
  if (v.safeParse(personSubmittedSchema, message).success) {
    // Recorded at once, before the tab's next page announces: the page's own document,
    // as the browser names it, of a page Pateat does not fill (ADR 0035).
    const visit = sender.tab?.id === undefined ? undefined : rt.confirmVisits.get(sender.tab.id);
    if (
      visit &&
      sender.id === browser.runtime.id &&
      sender.frameId === 0 &&
      sender.documentId === visit.document.documentId
    )
      visit.submitted = true;
    return undefined;
  }
  const watched = watchMessage(rt, message, sender);
  if (watched) return watched;
  const step = v.safeParse(personStepSchema, message);
  if (step.success) {
    // The person's own sign-in step in the tab's top document (ADR 0034 amendment of
    // 2026-11-17); a frame's, as a payment provider's form, is none.
    const document = await identify(rt, sender);
    if (document) personStepped(rt, document, step.output.path);
    return undefined;
  }
  const moved = v.safeParse(movedSchema, message);
  if (moved.success) {
    // A route of the document a login is watched in, or one it took while the login was
    // read, is read once (ADR 0027 amendment of 2026-10-25). The document says its path,
    // which the tab's URL may not show yet.
    const document = await identify(rt, sender);
    if (document && ssoMoved(rt, document, moved.output.token)) return undefined;
    const run = document ? rt.attempts.get(document.tabId) : undefined;
    if (!document || document.frameId !== 0 || !run || !current(rt, run)) return undefined;
    if (!sameLoginDocument(run.live.document, document)) return undefined;
    const observed = v.safeParse(
      observationSchema,
      await send(rt, run.live, { type: "login.observe", path: run.live.path, targets: [] }).catch(
        () => undefined,
      ),
    );
    if (!observed.success || !current(rt, run)) return undefined;
    run.live.route = observed.output.path;
    if (routedHere(run)) void drive(rt, run);
    return undefined;
  }
  const described = v.safeParse(describedSchema, message);
  if (described.success) {
    // The document whose judged page described nothing now shows something, or whose
    // modal in front of the route's closed sign-in dialog closed: it is read once more as
    // the tab's next page (ADR 0027 amendment of 2026-11-04, ADR 0029 amendment of
    // 2026-12-10).
    const document = await identify(rt, sender);
    // Or an SSO flow's RP page that waits for its signed-in view (ADR 0026, 2026-11-20).
    if (document && ssoDescribed(rt, document, described.output.token)) return undefined;
    const run = document ? rt.attempts.get(document.tabId) : undefined;
    if (!document || document.frameId !== 0 || !run || !current(rt, run)) return undefined;
    if (
      !sameLoginDocument(run.live.document, document) ||
      run.live.token !== described.output.token ||
      run.emptyJudged !== document.documentId
    )
      return undefined;
    delete run.emptyJudged;
    run.described = document.documentId;
    if (describedHere(run)) void drive(rt, run);
    return undefined;
  }
  const changed = v.safeParse(codeChangedSchema, message);
  if (changed.success) {
    // The watched document's code field changed in place: its page is read once more as
    // the tab's next page (ADR 0027 amendment of 2026-11-17).
    const document = await identify(rt, sender);
    const run = document ? rt.attempts.get(document.tabId) : undefined;
    if (!document || document.frameId !== 0 || !run || !current(rt, run)) return undefined;
    if (
      !sameLoginDocument(run.live.document, document) ||
      run.live.token !== changed.output.token ||
      run.codeWatches?.documentId !== document.documentId ||
      !run.codeWatches.armed
    )
      return undefined;
    run.codeWatches.armed = false;
    // A change reported once the login left the watch, as while its TOTP handler runs, is
    // not read later: the next watch asks again from the page as it is then.
    run.codeChanged = { documentId: document.documentId, digest: changed.output.digest };
    if (changedHere(run)) void drive(rt, run);
    else delete run.codeChanged;
    return undefined;
  }
  if (v.safeParse(codeTypedSchema, message).success) {
    // The person typed into the code input a login waits to type a sent code into (ADR
    // 0092): the wait stops, and the input is theirs.
    const document = await identify(rt, sender);
    const run = document ? rt.attempts.get(document.tabId) : undefined;
    const token = (message as { token: string }).token;
    if (
      document &&
      run &&
      current(rt, run) &&
      sameLoginDocument(run.live.document, document) &&
      run.live.token === token
    )
      sentCodeTyped(rt, run);
    if (document) confirmCodeTyped(rt, document, token);
    return undefined;
  }
  if (v.safeParse(submittedSchema, message).success) {
    const document = await identify(rt, sender);
    if (document) notePersonSubmitted(rt, document);
    // A sign-in in a frame counts for the tab's page, whose next page is skipped.
    const page =
      document && document.frameId !== 0
        ? rt.documents.get(frameKey({ tabId: document.tabId, frameId: 0 }))?.document
        : document;
    if (page)
      rt.signInSubmits.set(page.tabId, {
        origin: page.origin,
        documentId: page.documentId,
        at: Date.now(),
      });
    return undefined;
  }
  const hello = v.safeParse(helloSchema, message);
  if (hello.success) {
    rt.options.vault?.refreshIfStale();
    const answer = ready(
      rt,
      senderNow(sender, hello.output.url),
      hello.output.token,
      hello.output.start,
      hello.output.signIn,
      hello.output.shown,
      hello.output.list,
      hello.output.entry,
      hello.output.unoffered,
      hello.output.switched,
    ).then(async (result) => ({
      ...result,
      ...(await watchesHere(rt, sender, hello.output.token)),
    }));
    const tabId = sender.tab?.id;
    const { announced } = rt.options;
    if (announced && sender.frameId === 0 && tabId !== undefined && sender.url) {
      const { url } = sender;
      void answer.finally(() => announced(tabId, url)).catch(() => undefined);
    }
    return answer;
  }
  const detailAuthorization = v.safeParse(detailAuthorizeSchema, message);
  if (detailAuthorization.success) {
    const request = detailAuthorization.output;
    const grant = rt.detailFills.get(request.fillId);
    const document = await identify(rt, sender);
    if (
      !grant ||
      !document ||
      grant.live.token !== request.token ||
      !sameLoginDocument(grant.live.document, document) ||
      (grant.live.topUrl !== undefined &&
        (!sender.tab?.url ||
          new URL(sender.tab.url).origin !== new URL(grant.live.topUrl).origin)) ||
      !(await detailFillCurrent(rt, request.fillId, grant))
    )
      return false;
    for (const value of request.destinations) {
      const destination = URL.parse(value);
      if (
        !destination ||
        // eslint-disable-next-line no-await-in-loop
        (await accountDestinationRefusal(
          rt,
          {
            origin: document.origin,
            account: grant.offer.account,
            policyRevision: grant.policyRevision,
          },
          destination,
        )) !== undefined
      )
        return false;
    }
    if (request.stage === "press") {
      if (!grant.presses || !(await detailFillCurrent(rt, request.fillId, grant))) return false;
      await grant.keep();
    }
    return detailFillCurrent(rt, request.fillId, grant);
  }
  const destinationCheck = v.safeParse(destinationCheckSchema, message);
  if (destinationCheck.success) {
    const confirmationDestination = URL.parse(destinationCheck.output.destination);
    if (!confirmationDestination) return { ok: false, reason: "not-authorized" };
    const confirmed = await authorizeConfirmation(
      rt,
      destinationCheck.output,
      sender,
      confirmationDestination,
    );
    if (confirmed !== undefined)
      return confirmed ? { ok: true } : { ok: false, reason: "not-authorized" };
    const found = await operationRun(rt, destinationCheck.output, sender);
    const destination = URL.parse(destinationCheck.output.destination);
    if (
      !found ||
      !destination ||
      !validateLoginOperation(
        found.operation,
        found.run.metadata,
        found.document,
        found.run.metadata.policyRevision,
      )
    )
      return { ok: false, reason: "not-authorized" };
    const reason = await destinationRefusal(rt, found.run, destination);
    return reason ? { ok: false, reason } : { ok: true };
  }
  // Keys are pressed only while the fill is the attempt's own, or one after the login, and
  // authorized, and from then on a login's replaced page may be its own submission (ADR 0067).
  const keypadPress = v.safeParse(keypadPressSchema, message);
  if (keypadPress.success) {
    const confirmed = await confirmationPress(rt, keypadPress.output, sender);
    if (confirmed !== undefined) return confirmed;
    const found = await operationRun(rt, keypadPress.output, sender);
    if (
      !found ||
      found.operation.step.kind !== "fill" ||
      !validateLoginOperation(
        found.operation,
        found.run.metadata,
        found.document,
        found.run.metadata.policyRevision,
      ) ||
      !mayPressKeys(
        rt,
        found.document.tabId,
        found.operation,
        Boolean(found.run.metadata.fillOnly || found.run.metadata.signInFill),
      )
    )
      return false;
    noteKeypadPress(rt, found.run, found.operation);
    return true;
  }
  // The characters of a secret at the positions the page names now (ADR 0091): once per
  // field and operation, within the bounds of `chosenCharacters`, never the whole value.
  const characters = v.safeParse(charactersRequestSchema, message);
  if (characters.success) {
    const request = characters.output;
    const found = await operationRun(rt, request, sender);
    const held = found && rt.chosenSecrets.get(found.run.metadata.id);
    const value = held?.values.get(request.slot);
    held?.values.delete(request.slot);
    const filling = found?.operation.step;
    const field =
      filling?.kind === "fill"
        ? filling.fields.find((entry) => entry.slot === request.slot)
        : undefined;
    if (
      !found ||
      value === undefined ||
      held?.operationId !== found.operation.operationId ||
      found.operation.signInFill ||
      field?.characters !== request.positions.length ||
      !validateLoginOperation(
        found.operation,
        found.run.metadata,
        found.document,
        found.run.metadata.policyRevision,
      )
    )
      return { ok: false };
    const chosen = chosenCharacters(value, request.positions);
    return chosen ? { ok: true, characters: chosen } : { ok: false };
  }
  const authorization = v.safeParse(authorizeSchema, message);
  if (!authorization.success) return undefined;
  const confirmed = await authorizeConfirmation(rt, authorization.output, sender);
  if (confirmed !== undefined) return confirmed;
  const found = await operationRun(rt, authorization.output, sender, mayRun);
  if (!found) return false;
  return validateLoginOperation(
    found.operation,
    found.run.metadata,
    found.document,
    found.run.metadata.policyRevision,
  );
}

/**
 * The attempt whose current operation the sender's document asks about, while that
 * document still holds it and the settings still allow it; a frame's attempt holds only
 * while the tab still shows the page it matched.
 */
export async function operationRun(
  rt: Runtime,
  request: { token: string; attemptId: string; operationId: string },
  sender: Sender,
  check: typeof mayRun = (_, run) => allowed(rt, run),
): Promise<
  | { run: Execution; operation: NonNullable<Execution["operation"]>; document: LoginDocument }
  | undefined
> {
  const document = await identify(rt, sender);
  if (!document) return undefined;
  const run = rt.attempts.get(document.tabId);
  const operation = run?.operation;
  if (
    !run ||
    !operation ||
    !current(rt, run) ||
    run.live.token !== request.token ||
    run.metadata.id !== request.attemptId ||
    operation.operationId !== request.operationId ||
    !sameLoginDocument(run.live.document, document) ||
    (run.live.topUrl !== undefined &&
      (!sender.tab?.url || new URL(sender.tab.url).origin !== new URL(run.live.topUrl).origin))
  )
    return undefined;
  if (!(await check(rt, run))) return undefined;
  return { run, operation, document };
}

/**
 * Settings were synced from the service or saved locally, as by a vault sync: every
 * running login is checked against the new settings and stops only when they no longer
 * plan its account on its page (ADR 0027, amended 2026-12-26 for any login, not only a
 * watched one), or, below, when they newly pause its page. An SSO method offer and an
 * SSO flow end only when what they read changed, so a sync of unrelated settings keeps
 * the offer the person is answering (ADR 0085). A save of only a choice
 * (`CHOICE_ONLY_CAUSES`) changes nothing running logins or open offers were authorized
 * under, so it stops none of them.
 */
export function settingsChanged(
  rt: Runtime,
  _source: "synced" | "saved",
  cause?: SettingsChangeCause,
): void {
  // Every save drops the SSO flows' kept mappings, a choice-only one too (ADR 0026,
  // amendment of 2026-11-22).
  dropSsoMappings(rt);
  if (cause !== undefined && CHOICE_ONLY_CAUSES.has(cause)) return;
  void rt.ssoChoices?.settingsChanged().catch(() => undefined);
  // An SSO flow ends only when what it depends on changed; its effects check meanwhile.
  void ssoVaultChanged(rt, "sso-settings-changed").catch(() => undefined);
  // A confirmation's document asks again before it fills, so stopping the work is enough;
  // its content script keeps reading the page (ADR 0035 delivery 3).
  cancelConfirm(rt);
  void recheckConfirmCodes(rt, "settings");
  for (const tabId of rt.bindingReviews.keys()) clearBindingReview(rt, tabId);
  const checks: Promise<void>[] = [];
  for (const run of rt.attempts.values()) {
    if (terminal(run.metadata)) continue;
    checks.push(
      (async () => {
        if (await allowed(rt, run).catch(() => undefined)) return;
        // Stop in-flight DOM waits promptly once the new settings ended the login.
        if (rt.attempts.get(run.live.document.tabId) === run && terminal(run.metadata))
          void send(rt, run.live, { type: "login.cancel" }).catch(() => undefined);
      })(),
    );
  }
  // A site default saved for a page's origin ends its popup choice (ADR 0034).
  void choiceDefaults(rt);
  void Promise.all(checks).catch(() => undefined);
  void rulesChanged(rt).catch(() => undefined);
}

/**
 * Applies changed pausing settings, exclusion rules or automatic login in private
 * windows, as the popup's pause and resume apply a pause (ADR 0062): every tab's badge
 * shows its page's pause, waiting conditional passkey requests of a page the settings now
 * pause go to the browser, and the tabs of a login that the settings change stopped on
 * such a page announce again, so they ask as paused pages. A page refused as paused, or a
 * choice offered because of a pause, that only the old settings paused announces again,
 * so it logs in at once; one a running pause still covers stays.
 */
export async function rulesChanged(rt: Runtime): Promise<void> {
  await rt.vars.sessionLoaded;
  await rt.vars.policyRead;
  const after = await pausingSettings(rt);
  if (!after) return;
  const before = rt.vars.appliedPolicy;
  rt.vars.appliedPolicy = after;
  if (before !== undefined && JSON.stringify(before) === JSON.stringify(after)) return;
  const was = (page: {
    url: string;
    topUrl?: string | undefined;
    incognito?: boolean | undefined;
  }) => settingsPause(rt, before, page) !== undefined;
  const tabs = await browser.tabs.query({}).catch(() => []);
  await Promise.all(tabs.map((tab) => showTabPause(rt, tab).catch(() => undefined)));
  const incognitoOf = new Map(tabs.map((tab) => [tab.id, tab.incognito]));
  const announce = new Set<number>();
  const paused = await stopNewlyPaused(rt, before, after, incognitoOf);
  for (const parked of [...rt.parkedRequests])
    if (
      settingsPause(rt, after, {
        url: parked.origin,
        incognito: parked.incognito ?? incognitoOf.get(parked.tabId),
      })
    )
      parked.settle({ kind: "delegate", reason: "paused" });
  reviewRequests(rt);
  for (const live of rt.documents.values()) {
    // eslint-disable-next-line no-await-in-loop
    const now = await pauseOf(rt, live);
    if (now && paused.has(live.document.tabId)) announce.add(live.document.tabId);
    else if (!now && live.reason === "paused" && was(live)) announce.add(live.document.tabId);
  }
  for (const [tabId, waiting] of [...rt.pending]) {
    if (!waiting.paused) continue;
    const live = rt.documents.get(frameKey(waiting.document));
    const page = live ?? { url: waiting.document.origin, incognito: incognitoOf.get(tabId) };
    // eslint-disable-next-line no-await-in-loop
    if (!(await pauseOf(rt, page)) && was(page) && rt.pending.get(tabId) === waiting) {
      clearChoice(rt, tabId);
      announce.add(tabId);
    }
  }
  for (const id of announce)
    void browser.tabs
      .sendMessage(id, { version: 1, type: "login.reconnect" })
      .catch(() => undefined);
}

/**
 * Ends each popup choice whose origin has a site default by now, so the page's own
 * conditional request no longer waits for a pick (ADR 0034): after settings are saved or
 * synced, after a pick saves its account, and before a choice is checked.
 */
export async function choiceDefaults(rt: Runtime): Promise<void> {
  if (!rt.choicePasskeys.size) return;
  const snapshot = await rt.settings
    .handle({ version: 1, type: "settings.get" })
    .catch(() => undefined);
  if (!snapshot?.ok) return;
  let ended = false;
  for (const [tabId, entry] of rt.choicePasskeys) {
    const waiting = rt.pending.get(tabId);
    if (
      waiting &&
      !entry.defaulted &&
      entry.key === choiceKey(waiting) &&
      defaultDecides(rt, snapshot, waiting.document.origin)
    ) {
      entry.defaulted = true;
      ended = true;
    }
  }
  if (ended) reviewRequests(rt);
}

/**
 * The last incognito window closed: the browser dropped that session, so what Pateat kept
 * for it ends too (ADR 0062, ADR 0063): its pauses, its sites that ask every time, its
 * switch picks, its relogin counts and its sign-ins by hand. A later incognito window starts
 * afresh.
 */
export async function incognitoClosed(rt: Runtime): Promise<void> {
  const windows = await browser.windows.getAll().catch(() => undefined);
  if (!windows || windows.some((window) => window.incognito)) return;
  rt.sso.pauseIntents.clearPrivate();
  await rt.vars.sessionLoaded;
  let changed = false;
  for (const kept of [rt.relogins, rt.codeStarts, rt.identifierStarts, rt.seenMarkers])
    for (const [key, entry] of kept)
      if (entry.incognito) {
        kept.delete(key);
        changed = true;
      }
  if (changed) void quietly(rt, () => saveSession(rt));
  await Promise.all([
    rt.pauses.clearIncognito().catch(() => undefined),
    rt.accountPicks.forgetIncognito().catch(() => undefined),
    forgetPrivateSignIns(rt).catch(() => undefined),
  ]);
}

/**
 * Forgets a closed tab, or the gone page of a replaced one. A closed tab's login that had
 * not ended is logged as ended there (ADR 0019, amended 2026-11-04); a replaced tab's
 * goes on in the new tab, which its record moved to first.
 */
export function forgetTab(rt: Runtime, tabId: number, closed = false): void {
  cancelSso(rt, tabId, "sso-tab-closed");
  rt.sso.native.delete(tabId);
  rt.sso.passkeyRefused.delete(tabId);
  rt.sso.noteTried(tabId);
  // A closed or replaced tab's interrupted hold has no page left to hold.
  if (rt.sso.interrupted.delete(tabId)) void rt.sso.write().catch(() => undefined);
  rt.ssoChoices?.invalidateTab(tabId, "page-changed");
  forgetConfirmTab(rt, tabId);
  forgetConfirmCodes(rt, tabId, closed);
  clearBindingReview(rt, tabId);
  endManual(rt, tabId, "page-changed");
  rt.manualStarts.delete(tabId);
  rt.switchStates.delete(tabId);
  void rt.accountPicks.endSwitch(tabId);
  const visit = rt.confirmVisits.get(tabId);
  if (visit) leaveConfirm(rt, visit);
  dropReprompt(rt, tabId);
  rt.signInSubmits.delete(tabId);
  rt.passwordFills.delete(tabId);
  rt.afterSignIn.delete(tabId);
  rt.createdTabs.delete(tabId);
  rt.leftFrames.delete(tabId);
  rt.movedFrames.delete(tabId);
  for (const key of rt.hellos.keys()) if (key.startsWith(`${tabId}:`)) rt.hellos.delete(key);
  for (const [key, live] of rt.documents)
    if (live.document.tabId === tabId) rt.documents.delete(key);
  const gone = rt.attempts.get(tabId);
  // The stored record as the run is dropped, so the step below can tell whether a site-wait
  // alarm replaced it in between.
  const storedAtDrop =
    gone && [...rt.persisted.values()].find((metadata) => metadata.id === gone.metadata.id);
  if (gone) rt.continuations.delete(gone.metadata.id);
  // A closed tab's wait for a sent code is removed: nothing types its code (ADR 0092). A
  // replaced tab's login goes on in the new tab with its wait; any other wait whose login
  // is gone goes too.
  if (gone && closed) forgetSentCode(rt, gone.metadata.id, true);
  rt.attempts.delete(tabId);
  sweepSentCodes(rt);
  for (const byTab of [rt.effects, rt.formsAgain, rt.passkeyPages]) byTab.delete(tabId);
  rt.movedCodes.delete(tabId);
  rt.movedAccounts.delete(tabId);
  rt.accountsMoved.delete(tabId);
  rt.signInUrls.delete(tabId);
  rt.stayPresses.delete(tabId);
  rt.choicePasskeys.delete(tabId);
  rt.popupAnswers.delete(tabId);
  rt.cardListLogs.delete(tabId);
  clearTimeout(rt.entryTimers.get(tabId));
  rt.entryTimers.delete(tabId);
  for (const key of rt.entryRefused) if (key.startsWith(`${tabId} `)) rt.entryRefused.delete(key);
  for (const map of [rt.passkeyRequests, rt.passkeyAsks, rt.passkeyAnswers, rt.personSteps])
    for (const key of map.keys()) if (key.startsWith(`${tabId} `)) map.delete(key);
  void rt.vars.sessionLoaded.then(async () => {
    let changed = rt.pending.delete(tabId);
    forgetAgentTab(rt, tabId);
    if (rt.picked.delete(tabId)) changed = true;
    if (rt.detailOffers.delete(tabId)) changed = true;
    if (rt.pendingDetails.delete(tabId)) changed = true;
    // Each origin the tab asked for, logged once its asking ends, since the origin's other
    // tabs stop asking with it after a rejection and log in again (ADR 0021 D).
    const ended = new Map<string, "rejected" | "stopped-login">();
    for (const { origin: asked } of scopes(rt, rt.rejectedAsks).filter(
      (entry) => entry.tabId === tabId,
    ))
      ended.set(asked, "rejected");
    for (const { origin: asked } of scopes(rt, rt.stoppedAsks).filter(
      (entry) => entry.tabId === tabId,
    ))
      if (!ended.has(asked)) ended.set(asked, "stopped-login");
    for (const keys of [rt.stoppedAsks, rt.rejectedAsks, rt.restarts])
      for (const key of keys)
        if (key.startsWith(`${tabId} `)) changed = keys.delete(key) || changed;
    for (const [asked, ask] of ended)
      report(
        rt,
        { frameId: 0 },
        {
          type: "ask-ended",
          tabId,
          origin: asked,
          ask,
          cause: "tab-closed",
          ...(rejectedElsewhere(rt, tabId, asked) ? { elsewhere: true as const } : {}),
        },
      );
    for (const keys of [rt.askFills, rt.ssoCancels, rt.ssoClassified, rt.ssoHandoffs])
      for (const key of keys.keys())
        if (key.startsWith(`${tabId} `)) changed = keys.delete(key) || changed;
    for (const tabs of [rt.entryPresses, rt.openedTabs]) if (tabs.delete(tabId)) changed = true;
    // A site's re-logins count until all of its tabs closed (ADR 0062).
    if (rt.relogins.size && (await forgetClosedSites(rt))) changed = true;
    for (const key of rt.noted.keys())
      if (key.startsWith(`${tabId} `)) changed = rt.noted.delete(key) || changed;
    // Kept until here, so `elsewhere` above compares the closed tab's window.
    rt.incognitoTabs.delete(tabId);
    if (changed) await quietly(rt, () => saveSession(rt));
    return undefined;
  });
  rt.vars.storageQueue = rt.vars.storageQueue
    .then(async () => {
      await rt.vars.loaded;
      const ended = new Map<string, LoginAttemptMetadata>();
      for (const [key, metadata] of rt.persisted)
        if (metadata.document.tabId === tabId) {
          ended.set(metadata.id, metadata);
          rt.persisted.delete(key);
        }
      // The running login's own metadata may be newer than its stored record, unless a
      // site-wait alarm replaced the stored record after the run was dropped above, as when
      // it ended the login or settled its watch.
      const stored = gone && ended.get(gone.metadata.id);
      if (gone && gone.metadata.document.tabId === tabId && stored === storedAtDrop)
        ended.set(gone.metadata.id, gone.metadata);
      if (closed)
        for (const metadata of ended.values()) {
          reportClosed(rt, metadata);
          dropKept(rt, metadata.id);
        }
      // A closed tab's login no longer waits for the site (ADR 0022).
      armSiteWait(rt);
      await rt.attemptRecords.write([...rt.persisted.values()]);
      return undefined;
    })
    .catch(() => {
      rt.vars.storageHealthy = false;
    });
}

/**
 * Logs a closed tab's login that had not ended, without its page's URL (ADR 0019), also
 * one whose tab closed while the worker was stopped.
 */
export function reportClosed(rt: Runtime, metadata: LoginAttemptMetadata): void {
  if (terminal(metadata)) return;
  report(
    rt,
    { frameId: 0 },
    {
      type: "attempt-closed",
      tabId: metadata.document.tabId,
      origin: metadata.document.origin,
      recipeId: metadata.recipeId,
      recipeRevision: metadata.recipeRevision,
      route: metadata.route,
      state: metadata.state,
      stepIndex: metadata.stepIndex,
      stepCount: metadata.stepCount,
      ...(metadata.outcome ? { outcome: metadata.outcome } : {}),
      ...(metadata.settled ? { settled: true as const } : {}),
      ...(metadata.watch ? { watched: true as const } : {}),
      ...(unsubmitted(rt, metadata) ? { unsubmitted: true as const } : {}),
      // A fill-only login's lines stay on the device (ADR 0066).
      ...(metadata.fillOnly || metadata.signInFill ? { fillOnly: true as const } : {}),
      cause: "tab-closed",
    },
  );
}

/**
 * Whether a login is in progress; a policy write now would stop it. An attempt between
 * pages has no current document, so its saved state counts too, once it is loaded;
 * a settled one counts only as `inProgress` says.
 */
export async function active(rt: Runtime): Promise<boolean> {
  await rt.vars.loaded;
  if (confirmBusy(rt) || rt.sso.flows.size > 0) return true;
  return (
    rt.attempts
      .values()
      .some((run: Execution) =>
        run.metadata.signInFill
          ? run.metadata.operationId !== undefined && !terminal(run.metadata)
          : inProgress(rt, run),
      ) ||
    rt.persisted
      .values()
      .some((metadata) => !metadata.signInFill && !terminal(metadata) && !idle(metadata))
  );
}

/**
 * The vault item of the login a tab is running on an origin. The passkey bridge answers
 * that login's requests with this item only (ADR 0027). A login runs while its record,
 * in memory or read back from storage after a worker restart, is neither authenticated
 * nor blocked, its result has not settled as unknown since it last moved on, and it is
 * not watched (ADR 0027). A request of `documentId` that asks for the second factor of a
 * login that just completed in that document is that login's too (ADR 0029, amended
 * 2026-11-17).
 */
export async function loginAccount(
  rt: Runtime,
  tabId: number,
  siteOrigin: string,
  documentId?: string,
): Promise<{ connectionId: string; itemId: string } | undefined> {
  await rt.vars.loaded;
  const metadata = recordFor(rt, tabId, siteOrigin);
  return metadata &&
    ((!terminal(metadata) && !idle(metadata)) ||
      secondFactorAfterCompletion(rt, metadata, documentId))
    ? { connectionId: metadata.account.connectionId, itemId: metadata.account.itemId }
    : undefined;
}
