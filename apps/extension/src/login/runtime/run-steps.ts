import {
  attemptPlan,
  fillOnlyStops,
  deliverLoginOperation,
  nextLoginOperation,
  loginStepEffect,
  onSignInPage,
  parseAttemptMetadata,
  passkeyAnswersRequest,
  recoverLoginAttempt,
  LOGIN_OPERATION_MS,
  TOTP_HANDLER_SLOT,
  WATCH_PATH_MAX,
  validateLoginOperation,
} from "@pateat/contracts";
import type { AwaitMiss, LoginReadiness } from "../wire";
import { timed } from "./spans";
import { RemoteReadError } from "../vault";
import { pressCompared, pressSends, sendsTo, shownAccountUsername } from "./shown-account";
import { newId } from "@pateat/contracts/ids";
import { type Execution } from "./types";
import {
  current,
  change,
  reportAttempt,
  report,
  unsubmitted,
  save,
  publish,
  endFillOnly,
} from "./attempt";
import { clicksAfterCode, pathNow, selfSubmitStep, inPlaceNext, stepReadiness } from "./steps";
import {
  terminal,
  routedHere,
  settledHere,
  atStop,
  describedHere,
  changedHere,
} from "./attempt-state";
import { watchCode, readChangedCode } from "./code-watch";
import { DocumentGone } from "./document-gone";
import { captchaUnsolved, watchPage, reconcileBounded } from "./sign-in";
import { switchToPasskey, answerRequest } from "./passkey";
import { passkeyStepDone, stepWaitOrAnswer, takePasskeyAnswer } from "./passkey-answered-step";
import { askedAfterAll, wentOnWithoutButton } from "./passkey-unasked";
import { stopBeforePassword } from "./stop";
import { orPasskeyFirst, passkeyDeclined, pressPasskeyFirst } from "./passkey-first";
import { allowed, DELIVERY_CHECK_MS, mayRead } from "./plan-2";
import { driveUnlocked, enterUnlocked } from "./detail-reprompt";
import { submittedByPage, codeSubmitted } from "./handlers";
import { listOf, listReadiness, listUsernames, listButtons, showsNow } from "./markers";
import { waitFor } from "./reconcile";
import { switchLayout, siblingsAt } from "./continuation";
import { repairAsking, repairMissingStep } from "./repair-run";
import { heldAfterRepair, noteStepWait } from "./repair-guard";
import { typeIdentifierFirst } from "./identifier-first";
import { continueBefore, replaceableClick } from "./continue-before";
import { pause } from "./session-store";
import { manualExecutionConflict } from "./hold";
import { fillBaseline, fillBoundary, isFillAction } from "./sign-in-fill";
import { watchPersonsTyping } from "./sent-code";
import {
  awaitFirstCode,
  dropEarlierWait,
  leadsToSentCode,
  awaitsSentCode,
  mayLeadToFirstCode,
  registerSentCode,
} from "./sent-code-register";
import { widenSentLink } from "./sent-link";
import { readOperator } from "./site-operator";
import { expire, readStepValues, vaultMoved, type StepSecrets } from "./step-values";
import { allowWindows, windowsOver } from "./login-windows";
import { undeliveredFill } from "./undelivered-fill";
import { deliverStep, type MeasuredNext } from "./step-delivery";
import { applyReply, matchReply, recordReply } from "./step-reply";
import type { Runtime } from "./state";

/* eslint-disable no-await-in-loop */
export async function drive(rt: Runtime, run: Execution): Promise<void> {
  if (run.running || manualExecutionConflict(rt, run)) return;
  run.running = true;
  try {
    // A failure that changed nothing on the page is tried again from the same step, up
    // to the attempt's retry budget; a spent budget ends it `retry-limit` (owner
    // decision, 2026-10-12). The click that sends a typed code is never retried: a late
    // click could submit an expired code (ADR 0027).
    for (;;) {
      await runSteps(rt, run);
      if (!current(rt, run) || run.metadata.state !== "retryable") return;
      const final = clicksAfterCode(run.recipe, run.metadata, run.metadata.stepIndex);
      await change(rt, run, final ? { type: "RETRY", final: true } : { type: "RETRY" });
    }
  } catch (error) {
    if (error instanceof DocumentGone)
      windowsOver(rt, run.live.document.tabId, run.metadata.operationId, "page-left");
    if (current(rt, run) && !terminal(run.metadata)) {
      // The page went away before it got the fill, as in a reload: the next document gets it.
      if (error instanceof DocumentGone && error.unreceived) run.delivered = false;
      run.metadata = recoverLoginAttempt(undeliveredFill(rt, run, run.metadata));
      // A submit that replaced the document is how most logins go on: the next document
      // resumes the attempt, so this is no exception (2026-10-12 logs).
      if (error instanceof DocumentGone)
        reportAttempt(rt, run.metadata, run.recipe, undefined, {
          stop: "document-gone",
          // A fill-only login keeps `fill-only` as its reason.
          ...(run.metadata.fillOnly ? {} : { reason: error.reason }),
        });
      else
        report(rt, run.metadata.document, {
          type: "exception",
          tabId: run.metadata.document.tabId,
          origin: run.metadata.document.origin,
          recipeId: run.metadata.recipeId,
          recipeRevision: run.metadata.recipeRevision,
          route: run.metadata.route,
          state: run.metadata.state,
          stepIndex: run.metadata.stepIndex,
          ...(unsubmitted(rt, run.metadata) ? { unsubmitted: true as const } : {}),
          ...(run.metadata.fillOnly || run.metadata.signInFill ? { fillOnly: true as const } : {}),
          name: error instanceof Error ? error.name : typeof error,
          ...(error instanceof Error ? { message: error.message } : {}),
          ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
        });
      await save(rt, run).catch(() => undefined);
      await publish(rt, run.live, run.metadata);
    }
  } finally {
    run.running = false;
    // A route the document took while the login was read is read once it is watched.
    // So is a page that showed something after its judged page described nothing, and a
    // code page the watched document swapped in place. So is the result of a passkey step the
    // page did meanwhile (ADR 0034 amendment of 2026-12-26).
    // First comes a detail whose master password the vault took meanwhile (ADR 0061 amendment
    // of 2027-01-01).
    if (current(rt, run) && run.unlocked) void driveUnlocked(rt, run).catch(() => undefined);
    else if (
      current(rt, run) &&
      (run.passkeyTaken || routedHere(run) || describedHere(run) || changedHere(run))
    )
      void drive(rt, run);
    // The watched document says once its code field changes (ADR 0027 amendment of
    // 2026-11-17).
    else if (current(rt, run)) void watchCode(rt, run).catch(() => undefined);
  }
}

/** Runs the attempt's steps until it leaves `ready`; `drive` owns errors and retries. */
export async function runSteps(rt: Runtime, run: Execution): Promise<void> {
  delete run.passkeyTaken;
  if (
    run.metadata.signInFill &&
    (run.metadata.state === "reconciling" || run.metadata.state === "awaiting-result")
  ) {
    run.metadata = recoverLoginAttempt(run.metadata);
    await save(rt, run);
  }
  if (run.metadata.signInFill && run.metadata.state !== "ready") return;
  // A route the watch's own document took since, as a single-page site's after its
  // sign-in, is read once as the tab's next page, recorded first so a restarted worker
  // does not read it again (ADR 0027 amendment of 2026-10-25).
  const routed = routedHere(run);
  // So is a document of the login once it shows something after its judged page described
  // nothing, as a page still loading does (ADR 0027 amendment of 2026-11-04), or once a
  // modal dialog in front of the route's closed sign-in dialog closed, as ANA's
  // confirmation of the sign-in (ADR 0029 amendment of 2026-12-10); in memory only. In the
  // watch's own document its path is recorded too, as a route's, so a route reported with
  // it is not read again.
  const described = describedHere(run);
  if (described) delete run.described;
  const { watch } = run.metadata;
  if (
    routed ||
    (described &&
      watch !== undefined &&
      watch.documentId === run.live.document.documentId &&
      watch.path !== pathNow(run.live) &&
      pathNow(run.live).length <= WATCH_PATH_MAX)
  ) {
    run.metadata = parseAttemptMetadata({
      ...run.metadata,
      watch: {
        ...run.metadata.watch,
        path: pathNow(run.live),
        // The tab went on in place from the page that stopped the login.
        ...(watch?.path === undefined ? {} : { last: true }),
      },
    });
    await save(rt, run);
  }
  // So is a code page the watched document swapped in place (ADR 0027 amendment of
  // 2026-11-17), its baseline dropped first so the next ask takes the page as it is then.
  const changed = changedHere(run);
  if (changed) await readChangedCode(rt, run);
  if (!current(rt, run)) return;
  // The page reads on meanwhile: the wait it may need then is awaited there.
  if (changed || routed) void widenSentLink(rt, run, changed);
  // Before the page of a code whose address the person chose, or of one after a mailed link,
  // settles and is read, they may type and submit it themselves (ADR 0092 amendments of
  // 2026-12-24 and 2026-12-25).
  watchPersonsTyping(rt, run);
  // The detail whose master password the vault took (ADR 0061 amendment of 2027-01-01).
  if (run.unlocked) await enterUnlocked(rt, run);
  if (!current(rt, run)) return;
  if (run.metadata.state === "watching") {
    await watchPage(rt, run, routed || described || changed);
    // A `totp` handler the watch entered runs now (ADR 0027 amendment of 2026-11-17).
    const after: string = run.metadata.state;
    if (!current(rt, run) || after !== "ready") return;
  }
  // A result that settled as unknown is watched from the next page on: the document the
  // watch began in is not read again, as when a restarted worker resumes the login there
  // (ADR 0027), unless it took another route since or showed something after a judged
  // page that described nothing, or drew a code page.
  if (settledHere(run) && !routed && !described && !changed) return;
  if (run.metadata.state === "reconciling" || run.metadata.state === "awaiting-result") {
    // Read for the code page it drew alone, so nothing else is pressed beside it.
    if (changed && !routed && !described) run.lateCode = true;
    await reconcileBounded(rt, run).finally(() => delete run.lateCode);
  }
  while (current(rt, run) && run.metadata.state === "ready") {
    if (await askedAfterAll(rt, run)) return;
    // The page's own passkey request decides the route before anything is submitted,
    // and that route answers it instead of taking a step on the page (ADR 0034).
    if (!run.metadata.signInFill && (await switchToPasskey(rt, run))) continue;
    if (
      run.metadata.route === "passkey" &&
      run.metadata.stepIndex === 0 &&
      passkeyAnswersRequest(run.recipe)
    ) {
      await answerRequest(rt, run);
      // A step that was not authorized or not prepared leaves the login where it was, as
      // a refused step does below; it is driven again from the page.
      if (
        current(rt, run) &&
        run.metadata.state === "ready" &&
        run.metadata.route === "passkey" &&
        run.metadata.stepIndex === 0
      )
        return;
      continue;
    }
    // A login of an item without a password fills nothing at its stop, but answers its
    // page's passkey request there (ADR 0036).
    if (!run.metadata.signInFill && atStop(run.metadata)) {
      await stopBeforePassword(rt, run);
      if (current(rt, run) && run.metadata.state === "ready" && atStop(run.metadata)) return;
      continue;
    }
    // The page asked for the passkey by itself and has it: its button is not pressed (ADR 0034
    // amendment of 2026-12-26).
    if (await takePasskeyAnswer(rt, run)) {
      await reconcileBounded(rt, run);
      continue;
    }
    if (!(await timed(rt, run, "checkMs", () => mayRead(rt, run)))) return;
    // A fill or click waits for its elements before any intent, vault read or value
    // delivery; a slow render is not a failure until the owner-approved limit passes.
    const upcoming = attemptPlan(run.recipe, run.metadata)?.[run.metadata.stepIndex]?.step;
    if (run.metadata.signInFill) {
      if (!upcoming || !isFillAction(upcoming)) {
        if (await fillBoundary(rt, run)) continue;
        return;
      }
      await fillBaseline(rt, run);
      if (!current(rt, run) || run.metadata.state !== "ready") return;
    }
    // A fill-only login stops before anything that may advance or submit, and before a
    // TOTP code, which the page may act on at its last digit (ADR 0021 D).
    if (run.metadata.fillOnly && (!upcoming || fillOnlyStops(upcoming))) {
      await endFillOnly(rt, run);
      return;
    }
    if (upcoming?.kind === "fill" || upcoming?.kind === "click") {
      // A code input may submit by itself once the code is in, as one that submits on
      // its last digit does, and so may a software keyboard; its click then has nothing
      // left to do (ADR 0027, ADR 0067).
      const afterCode =
        upcoming.kind === "click" &&
        selfSubmitStep(
          run.recipe,
          run.metadata,
          run.metadata.stepIndex,
          rt.keypadPresses.get(run.metadata.id),
        ) === "click";
      if (afterCode && (await submittedByPage(rt, run, upcoming))) {
        if (!current(rt, run) || run.metadata.state !== "ready") return;
        if (await codeSubmitted(rt, run)) continue;
        await change(
          rt,
          run,
          { type: "FAILED", reason: "structural-mismatch" },
          undefined,
          "code-not-submitted",
        );
        return;
      }
      if (!current(rt, run) || run.metadata.state !== "ready") return;
      // A chooser login's click on its list waits for the list (ADR 0028).
      const onList = run.metadata.stepIndex === 0 ? listOf(rt, run) : undefined;
      // A final advance click also watches for a password input opening beside its
      // disabled button, whose page then replaces it (ADR 0018 amendment of 2026-11-03).
      const revealing = !onList && replaceableClick(rt, run, upcoming);
      // A passkey button shown disabled until the identifier is typed gets it first, with
      // the recipe's leading fills (ADR 0027 amendment of 2026-12-11), or only after its wait
      // when they leave out a password (amendment of 2027-01-01).
      if (!onList && (await typeIdentifierFirst(rt, run))) continue;
      if (!current(rt, run) || run.metadata.state !== "ready") return;
      // Only the tab's own page takes a password in an input marked `new-password` (ADR
      // 0018 amendment of 2026-12-25).
      if (onSignInPage(upcoming) && run.live.document.frameId !== 0) {
        await change(
          rt,
          run,
          { type: "FAILED", reason: "structural-mismatch" },
          undefined,
          "not-sign-in",
        );
        return;
      }
      let miss: AwaitMiss | undefined;
      noteStepWait(rt, run);
      const awaited: LoginReadiness = onList
        ? listReadiness(rt, onList.chooser)
        : {
            ...orPasskeyFirst(rt, run, stepReadiness(run.recipe, run.metadata, upcoming)),
            ...(revealing ? { revealed: true as const } : {}),
          };
      const waited = await timed(rt, run, "awaitMs", () =>
        stepWaitOrAnswer(
          run,
          waitFor(rt, run, awaited, undefined, (reason) => (miss = reason)),
        ),
      );
      if (!current(rt, run) || run.metadata.state !== "ready") return;
      if (waited === "revealed") {
        // Taken over, the login goes on at the page's first step; otherwise it waits for
        // its click again, as for any step, and does not ask again.
        await continueBefore(rt, run);
        if (!current(rt, run) || run.metadata.state !== "ready") return;
        continue;
      }
      if (waited === "timeout") {
        if (
          afterCode &&
          (await submittedByPage(rt, run, upcoming)) &&
          current(rt, run) &&
          run.metadata.state === "ready" &&
          (await codeSubmitted(rt, run))
        )
          continue;
        if (!current(rt, run) || run.metadata.state !== "ready") return;
        // So does one that only became disabled while its wait ran (same amendment).
        if (miss === "not-clickable" && !onList && (await typeIdentifierFirst(rt, run, miss)))
          continue;
        if (!current(rt, run) || run.metadata.state !== "ready") return;
        // A page that shows no passkey button gets the item's next way (ADR 0034 amendment of
        // 2026-12-30).
        if (await wentOnWithoutButton(rt, run, miss)) continue;
        if (!current(rt, run) || run.metadata.state !== "ready") return;
        // Another layout's step may show where the layouts part (ADR 0060).
        if (await switchLayout(rt, run)) continue;
        if (!current(rt, run) || run.metadata.state !== "ready") return;
        // So may the layout a repair of the page adds, as for a start page in another
        // language whose input matched and whose button does not (ADR 0041 amendment of
        // 2026-12-25).
        if ((await repairMissingStep(rt, run, miss)) && (await switchLayout(rt, run))) continue;
        if (!current(rt, run) || run.metadata.state !== "ready") return;
        // A button the page keeps disabled beside a CAPTCHA the person has not solved yet,
        // as Zenn's send button beside Cloudflare Turnstile, is no failed step: the click
        // is sent, the document leaves it to the person, and the login waits for their
        // press as for any click under a CAPTCHA (ADR 0029, S4, amendment of 2026-12-19).
        const captchaHolds =
          miss === "not-clickable" &&
          !onList &&
          upcoming.kind === "click" &&
          (await captchaUnsolved(rt, run));
        if (!current(rt, run) || run.metadata.state !== "ready") return;
        // Which check still failed, as `not-clickable` for a disabled button (#1139). A
        // fill-only login keeps `fill-only` as its reason (ADR 0066).
        if (!captchaHolds) {
          await change(
            rt,
            run,
            { type: "FAILED", reason: "structural-mismatch" },
            undefined,
            "elements-timeout",
            undefined,
            run.metadata.fillOnly ? undefined : miss,
          );
          // A form that asks for an identifier this login does not type is not waited for
          // again (ADR 0049 amendment of 2026-12-25).
          if (awaited.alone && miss === "identifier" && current(rt, run)) {
            await change(rt, run, { type: "RETRY", final: true });
            repairAsking(rt, run);
          }
          return;
        }
      } else if (waited !== "ready") return;
      if (!(await timed(rt, run, "checkMs", () => mayRead(rt, run)))) return;
      if (await askedAfterAll(rt, run)) return;
      // A request the page made while the step waited still decides the route before the
      // first submission, as a chooser login's click on its list is (ADR 0034).
      if (!run.metadata.signInFill && (await switchToPasskey(rt, run))) continue;
      // On a page sent for repair, neither the step nor a passkey button is pressed once the
      // person went on themselves (ADR 0041 amendment of 2026-12-25).
      if (await heldAfterRepair(rt, run)) return;
      // A passkey button the page shows is pressed instead of typing the password or a code
      // (ADR 0036 amendment of 2026-12-25).
      if (await pressPasskeyFirst(rt, run)) continue;
      if (!current(rt, run) || run.metadata.state !== "ready") return;
      // The step may have been ready for that button alone, while its form asks for an
      // identifier: nothing is typed there, and it is waited for again as without a button.
      if (awaited.orPasskey) {
        passkeyDeclined(run);
        const { orPasskey: _button, ...alone } = awaited;
        const asks = !(await showsNow(rt, run.live, alone));
        if (asks) continue;
        if (!current(rt, run) || run.metadata.state !== "ready") return;
      }
    }
    let operation = nextLoginOperation(run.metadata, run.recipe, run.live.document, newId());
    if (!operation) {
      await change(
        rt,
        run,
        { type: "FAILED", reason: "structural-mismatch" },
        undefined,
        "no-operation",
      );
      return;
    }
    const { operationId, stepIndex } = operation;
    // An advance whose next step is on its path is confirmed by that step's elements
    // only if they were not usable just before it (ADR 0013).
    const inPlace = inPlaceNext(run.recipe, run.metadata, stepIndex);
    // So is a switch to another layout whose next step is on its path (ADR 0060).
    const siblings =
      loginStepEffect(operation.step) === "advance"
        ? (await siblingsAt(rt, run, stepIndex + 1))
            .flatMap((sibling) => {
              const next = inPlaceNext(sibling, run.metadata, stepIndex);
              return next ? [{ layout: sibling.layout!, next }] : [];
            })
            .slice(0, 2)
        : [];
    if (!current(rt, run) || run.metadata.state !== "ready") return;
    const sendsCode = clicksAfterCode(run.recipe, run.metadata, stepIndex);
    // A code sent to the person is offered once: the wait exists before the click that
    // leads to its page (ADR 0092). Without one the code is the person's.
    const sentCode = leadsToSentCode(run, stepIndex);
    if (sentCode) {
      // Nothing is registered for a press that is not made (ADR 0041).
      if (await heldAfterRepair(rt, run)) return;
      dropEarlierWait(rt, run);
      await readOperator(rt, run, await registerSentCode(rt, run));
      if (!current(rt, run) || run.metadata.state !== "ready") return;
      // Its time starts now: a service that does not answer would use all of it up, and the
      // click would never go to the page. A typed code's click stays without more time, as a
      // late one could submit an expired code (ADR 0027).
      if (!sendsCode)
        operation =
          nextLoginOperation(run.metadata, run.recipe, run.live.document, operationId) ?? operation;
    }
    // Read last before the intent: the checks since the page was sent for repair took time the
    // person may have used (ADR 0041 amendment of 2026-12-25).
    if (await heldAfterRepair(rt, run)) return;
    if (!sentCode && mayLeadToFirstCode(run, stepIndex)) awaitFirstCode(rt, run);
    const measured: MeasuredNext = { inPlace, siblings };
    delete run.inPlace;
    delete run.siblingsInPlace;
    // The site sends no code that no wait would bring (ADR 0092 amendment of 2026-12-25).
    if (operation.step.kind === "click" && operation.step.codeField && !awaitsSentCode(rt, run)) {
      await change(rt, run, {
        type: "OBSERVED",
        result: "challenge",
        document: run.live.document,
      });
      return;
    }
    if (!current(rt, run) || run.metadata.state !== "ready") return;
    // Known before its intent is recorded, so a stop in between takes the intent back. A
    // check that took newer settings over since it was made left the login's revision
    // newer than the operation's (ADR 0027, amended 2026-12-26).
    operation.policyRevision = run.metadata.policyRevision;
    run.operation = operation;
    run.delivered = false;
    // A CAPTCHA's longer hold belongs to the click it was left for alone.
    delete run.heldForCaptcha;
    await change(rt, run, {
      type: "PREPARE",
      operationId: operation.operationId,
      kind: operation.step.kind,
      effect: loginStepEffect(operation.step),
      // A fill the page may submit by itself (ADR 0067, ADR 0027) keeps holding the origin
      // when the tab leaves it in flight (ADR 0022).
      ...(selfSubmitStep(run.recipe, run.metadata, operation.stepIndex) === "fill"
        ? { presses: true as const }
        : {}),
    });
    if (operation.step.kind === "click")
      await change(rt, run, { type: "SUBMIT_INTENT", operationId: operation.operationId });
    else if (operation.step.kind === "fill")
      await change(rt, run, { type: "MUTATION_INTENT", operationId: operation.operationId });
    // A chooser login's click on its list takes the usernames of its accounts (ADR 0028).
    const onList =
      operation.step.kind === "click" && operation.stepIndex === 0 ? listOf(rt, run) : undefined;
    const fills = operation.step.kind === "fill";
    const compares = Boolean(onList) || pressCompared(run, operation);
    // The values of a fill are read with this check's snapshot, which refuses them once the
    // vault has changed, and the check before delivery reads the vault for every step (ADR 0093
    // amendment of 2026-12-30). A compared press gets no new try after such a refusal, and a
    // fill that already had one takes no other for the vault.
    const authorized = await timed(rt, run, "checkMs", () =>
      compares || (fills && run.metadata.retries > 0) ? allowed(rt, run) : mayRead(rt, run),
    );
    if (!authorized) return;
    // A managed vault answers one read at a time, so the check waits for those of other tabs,
    // and the operation's time starts again after it (ADR 0093 amendment of 2026-12-26). A typed
    // code's click gets no more time here either (ADR 0027).
    if (!sendsCode) run.operation = operation = deliverLoginOperation(operation);
    if (
      !validateLoginOperation(
        operation,
        run.metadata,
        run.live.document,
        run.metadata.policyRevision,
      )
    ) {
      // Nothing went to the page, so a fill is tried again, as one the page refused before
      // any input is, rather than observed as one that may have submitted.
      await expire(rt, run, operation);
      return;
    }
    const secrets: StepSecrets = { values: [], chosen: new Map() };
    // The item's one-time code grows old while anything else is read, so it is read last.
    const fillsCode =
      operation.step.kind === "fill" &&
      operation.step.fields.some(({ slot }) => slot === TOTP_HANDLER_SLOT);
    let response: unknown;
    try {
      if (!fillsCode && !(await readStepValues(rt, run, operation, authorized, secrets))) return;
      // A fill of a secret without the username, or the press of a login that started at a
      // `passkey` handler, is compared with the account the page shows (`shownAccount`).
      let username: string | undefined;
      try {
        username = await shownAccountUsername(
          rt,
          run,
          operation,
          secrets.checked ?? authorized,
          fillsCode ? [{ secret: "otp" }] : secrets.values,
        );
      } catch (error) {
        if (!(error instanceof RemoteReadError)) throw error;
        if (!current(rt, run)) return;
        // Only a fill can be recorded as one that changed nothing. No other step was sent.
        if (error.expired && operation.step.kind === "fill") await expire(rt, run, operation);
        else if (secrets.checked || !(await vaultMoved(rt, run, operation, authorized)))
          await change(rt, run, { type: "POLICY_CHANGED" }, { cause: "field-unavailable" });
        return;
      }
      if (!current(rt, run)) return;
      if (pressSends(run, operation)) secrets.destination = sendsTo(run, username);
      else if (username) secrets.expected = { username };
      if (fillsCode && !(await readStepValues(rt, run, operation, authorized, secrets))) return;
      // A chooser login's click on its list goes where the list's choice for its account
      // is now (ADR 0028), read just before the click as a fill's values are.
      if (onList) {
        const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });
        if (!current(rt, run)) return;
        if (!snapshot.ok) {
          await change(rt, run, { type: "POLICY_CHANGED" }, { cause: "field-unavailable" });
          return;
        }
        const usernames = await listUsernames(rt, snapshot, run.live, run.metadata.account, () =>
          current(rt, run),
        );
        if (!current(rt, run)) return;
        if (!usernames) {
          await change(rt, run, { type: "POLICY_CHANGED" }, { cause: "field-unavailable" });
          return;
        }
        secrets.list = { ...usernames, ...listButtons(rt, onList.chooser), click: onList.click };
      }
      if (operation.step.kind === "fill" || operation.step.kind === "click")
        await pause(rt, "before-delivery");
      if (!current(rt, run)) return;
      // Before the last checks, which nothing may follow (`deliverStep`).
      await allowWindows(rt, run, operation);
      if (!current(rt, run)) return;
      const checkedSince = Date.now();
      const latest = await timed(rt, run, "checkMs", () => allowed(rt, run));
      if (!latest) return;
      // Values belong to the snapshot that authorized them; a replacement withdraws them. A
      // fill then reads them again in a new try, and a click that needs none goes on, as the
      // login's account was just checked against the new one (ADR 0027 amendment of
      // 2026-12-29). A sent code comes once, so its fill gets no new try.
      const basis = secrets.checked ?? authorized;
      if (latest.connection.snapshotId !== basis.connection.snapshotId) {
        if (fills && !secrets.checked) {
          await expire(rt, run, operation, "vault-replaced");
          return;
        }
        if (fills || compares) {
          await change(rt, run, { type: "POLICY_CHANGED" }, { cause: "vault-replaced" });
          return;
        }
      }
      // The last check may have waited for other tabs' reads. A new try reads a new code, and
      // a typed one is not sent any more.
      const { codeReadAt = Infinity } = secrets;
      if (
        sendsCode
          ? Date.now() >= operation.expiresAt
          : Date.now() - codeReadAt >= LOGIN_OPERATION_MS
      ) {
        await expire(rt, run, operation);
        return;
      }
      if (await askedAfterAll(rt, run, operation)) return;
      // The page's own request was answered while the press was prepared (same amendment).
      if (await passkeyStepDone(rt, run, operation)) {
        await reconcileBounded(rt, run);
        continue;
      }
      // The page is given the code that came, and says itself when it refused it.
      if (secrets.checked) delete rt.sentCodes.get(run.metadata.id)?.unread;
      run.deliveryCheck = {
        operationId: operation.operationId,
        since: checkedSince,
        until: Date.now() + DELIVERY_CHECK_MS,
      };
      response = await deliverStep(rt, run, operation, secrets, measured);
    } finally {
      if (!run.delivered)
        windowsOver(rt, run.live.document.tabId, operation.operationId, "not-pressed");
      const { values, chosen, expected, destination, list } = secrets;
      for (const entry of values) entry.value = "";
      if (rt.chosenSecrets.get(run.metadata.id)?.values === chosen)
        rt.chosenSecrets.delete(run.metadata.id);
      chosen.clear();
      if (expected) expected.username = "";
      delete destination?.username;
      if (list) {
        list.username = "";
        list.others.fill("");
      }
    }
    if (!current(rt, run)) return;
    if (operation.step.kind === "fill" || operation.step.kind === "click")
      await pause(rt, "before-ack");
    if (!current(rt, run)) return;
    delete run.operation;
    const reply = matchReply(run, operation, response);
    recordReply(rt, run, operation, reply, measured);
    if (!(await applyReply(rt, run, operation, reply))) return;
  }
}
/* eslint-enable no-await-in-loop */
