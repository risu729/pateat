import * as v from "valibot";
import {
  attemptPlan,
  fillOnlyStops,
  keypadStep,
  nextLoginOperation,
  deliverLoginOperation,
  loginStepEffect,
  parseAttemptMetadata,
  passkeyAnswersRequest,
  recoverLoginAttempt,
  awaitPerson,
  TOTP_HANDLER_SLOT,
  SENT_CODE_HANDLER_SLOT,
  WATCH_PATH_MAX,
  detailSlot,
  isDetailSlot,
  splitIdentifier,
  type DatePart,
  validateLoginOperation,
  type LoginOperation,
} from "@pateat/contracts";
import {
  executionResultSchema,
  loginReadiness,
  type AwaitMiss,
  type LoginSecretKind,
  type AskedQuestion,
  characterSecret,
} from "../wire";
import { timed, withholdSpans } from "./spans";
import { readField } from "./field-read";
import { methodUsed } from "./methods";
import { loginSecretKind, RemoteReadError } from "../vault";
import { shownAccountUsername } from "./shown-account";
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
  send,
} from "./attempt";
import { codeStep, pathNow, selfSubmitStep, inPlaceNext } from "./steps";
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
import { stopBeforePassword } from "./stop";
import { allowed } from "./plan-2";
import { submittedByPage, codeSubmitted } from "./handlers";
import { listOf, listReadiness, listUsernames, listButtons } from "./markers";
import { waitFor } from "./reconcile";
import { switchLayout, siblingsAt } from "./continuation";
import { identifierSecret, typeIdentifierFirst } from "./identifier-first";
import { continueBefore, replaceableClick } from "./continue-before";
import { detailFill, reportDetail } from "./detail-fill";
import { pause } from "./session-store";
import { manualExecutionConflict } from "./hold";
import { fillBaseline, fillBoundary, isFillAction } from "./sign-in-fill";
import {
  leadsToSentCode,
  registerSentCode,
  sentCodeLeft,
  sentCodeRefused,
  sentCodeSubmitted,
  sentCodeValue,
} from "./sent-code";
import { wrongAccount } from "./wrong-account";
import type { Runtime } from "./state";

/* eslint-disable no-await-in-loop */
export async function drive(rt: Runtime, run: Execution): Promise<void> {
  if (run.running || manualExecutionConflict(rt, run)) return;
  run.running = true;
  try {
    // A failure that changed nothing on the page is tried again from the same step, up
    // to the attempt's retry budget; a spent budget ends it `retry-limit` (owner
    // decision, 2026-10-12). A TOTP code's click after the code is in is never retried:
    // a late click could submit an expired code (ADR 0027).
    for (;;) {
      await runSteps(rt, run);
      if (!current(rt, run) || run.metadata.state !== "retryable") return;
      const final = codeStep(run.recipe, run.metadata, run.metadata.stepIndex) === "click";
      await change(rt, run, final ? { type: "RETRY", final: true } : { type: "RETRY" });
    }
  } catch (error) {
    if (current(rt, run) && !terminal(run.metadata)) {
      run.metadata = recoverLoginAttempt(run.metadata);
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
    // code page the watched document swapped in place.
    if (current(rt, run) && (routedHere(run) || describedHere(run) || changedHere(run)))
      void drive(rt, run);
    // The watched document says once its code field changes (ADR 0027 amendment of
    // 2026-11-17).
    else if (current(rt, run)) void watchCode(rt, run).catch(() => undefined);
  }
}

/**
 * Ends an operation whose time passed before anything went to the page. A fill is recorded
 * as one that changed nothing, so it may be tried again.
 */
async function expire(rt: Runtime, run: Execution, operation: LoginOperation): Promise<void> {
  await change(
    rt,
    run,
    {
      type: "FAILED",
      reason: "timeout",
      ...(operation.step.kind === "fill" &&
      run.metadata.operationId === operation.operationId &&
      run.metadata.mutationIntent === true
        ? {
            mutation: "none" as const,
            operationId: operation.operationId,
            document: operation.document,
          }
        : {}),
    },
    undefined,
    "operation-invalid",
  );
}

/** Runs the attempt's steps until it leaves `ready`; `drive` owns errors and retries. */
export async function runSteps(rt: Runtime, run: Execution): Promise<void> {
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
      watch: { ...run.metadata.watch, path: pathNow(run.live) },
    });
    await save(rt, run);
  }
  // So is a code page the watched document swapped in place (ADR 0027 amendment of
  // 2026-11-17), its baseline dropped first so the next ask takes the page as it is then.
  const changed = changedHere(run);
  if (changed) await readChangedCode(rt, run);
  if (run.metadata.state === "watching") {
    await watchPage(rt, run, routed || described || changed);
    // A `totp` handler the watch entered runs now (ADR 0027 amendment of 2026-11-17).
    const after: string = run.metadata.state;
    if (!current(rt, run) || after !== "ready") return;
  }
  // A result that settled as unknown is watched from the next page on: the document the
  // watch began in is not read again, as when a restarted worker resumes the login there
  // (ADR 0027), unless it took another route since or showed something after a judged
  // page that described nothing.
  if (settledHere(run) && !routed && !described) return;
  if (run.metadata.state === "reconciling" || run.metadata.state === "awaiting-result")
    await reconcileBounded(rt, run);
  while (current(rt, run) && run.metadata.state === "ready") {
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
    if (!(await timed(rt, run, "checkMs", () => allowed(rt, run)))) return;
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
    // fill on a software keyboard or of a TOTP code, which the page may act on as a PIN
    // pad does at its last digit (ADR 0021 D, 0067).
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
        selfSubmitStep(run.recipe, run.metadata, run.metadata.stepIndex) === "click";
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
      // the recipe's leading fills (ADR 0027 amendment of 2026-12-11).
      if (!onList && (await typeIdentifierFirst(rt, run))) continue;
      if (!current(rt, run) || run.metadata.state !== "ready") return;
      let miss: AwaitMiss | undefined;
      const waited = await timed(rt, run, "awaitMs", () =>
        waitFor(
          rt,
          run,
          onList
            ? listReadiness(rt, onList.chooser)
            : { ...loginReadiness(upcoming), ...(revealing ? { revealed: true as const } : {}) },
          undefined,
          (reason) => (miss = reason),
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
        // Another layout's step may show where the layouts part (ADR 0060).
        if (await switchLayout(rt, run)) continue;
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
          return;
        }
      } else if (waited !== "ready") return;
      if (!(await timed(rt, run, "checkMs", () => allowed(rt, run)))) return;
      // A request the page made while the step waited still decides the route before the
      // first submission, as a chooser login's click on its list is (ADR 0034).
      if (!run.metadata.signInFill && (await switchToPasskey(rt, run))) continue;
    }
    const operation = nextLoginOperation(run.metadata, run.recipe, run.live.document, newId());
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
    // An advance whose next step is on its path is confirmed by that step's elements
    // only if they were not usable just before it (ADR 0013).
    const inPlace = inPlaceNext(run.recipe, run.metadata, operation.stepIndex);
    // So is a switch to another layout whose next step is on its path (ADR 0060).
    const siblingsNext =
      loginStepEffect(operation.step) === "advance"
        ? (await siblingsAt(rt, run, operation.stepIndex + 1))
            .flatMap((sibling) => {
              const next = inPlaceNext(sibling, run.metadata, operation.stepIndex);
              return next ? [{ layout: sibling.layout!, next }] : [];
            })
            .slice(0, 2)
        : [];
    if (!current(rt, run) || run.metadata.state !== "ready") return;
    // A code sent to the person is offered once: the wait exists before the click that
    // leads to its page (ADR 0092). Without one the code is the person's.
    if (leadsToSentCode(run, operation.stepIndex)) {
      await registerSentCode(rt, run);
      if (!current(rt, run) || run.metadata.state !== "ready") return;
    }
    delete run.inPlace;
    delete run.siblingsInPlace;
    // Known before its intent is recorded, so a stop in between takes the intent back.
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
    const authorized = await timed(rt, run, "checkMs", () => allowed(rt, run));
    if (!authorized) return;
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
    const values: {
      slot: string;
      value: string;
      secret?: LoginSecretKind;
      question?: AskedQuestion;
      group?: number;
      part?: DatePart;
      shortYear?: true;
    }[] = [];
    // The secrets of chosen characters fields (ADR 0091), which the page gets only the
    // characters of, at the positions it names (`login.characters`).
    const chosen = new Map<string, string>();
    let expected: { username: string } | undefined;
    let list: ({ username: string; others: string[] } & Record<string, unknown>) | undefined;
    let response: unknown;
    try {
      if (operation.step.kind === "fill") {
        for (const field of operation.step.fields) {
          // A `sent-code` handler's code comes from the login's wait (ADR 0092).
          if (field.slot === SENT_CODE_HANDLER_SLOT) {
            const code = await sentCodeValue(rt, run, operation, authorized);
            if (code === undefined) return;
            values.push({ slot: field.slot, value: code, secret: "otp" });
            continue;
          }
          // A `detail` handler's input reads the vault field linked to the login item,
          // not one of its own slots (ADR 0061).
          const own = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex]?.handler;
          if (
            isDetailSlot(field.slot) &&
            own !== undefined &&
            run.recipe.handlers?.[own]?.kind === "detail"
          ) {
            // Every part of a split value is made at once, after one read (ADR 0061).
            if (values.some((entry) => isDetailSlot(entry.slot))) continue;
            const made = await detailFill(rt, run, authorized, operation.stepIndex);
            if (!current(rt, run)) return;
            const handler = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex]?.handler;
            // A card number or PIN whose digits its groups cannot take is left to the
            // person, as a split value no input takes is (ADR 0061).
            if (made === "unfit") {
              if (handler !== undefined)
                reportDetail(rt, run.live.document, run.recipe, handler, "detail-unfit");
              await change(rt, run, {
                type: "VALUE_REJECTED",
                operationId: operation.operationId,
                document: run.live.document,
                stage: "before-fill",
                challenge: true,
              });
              return;
            }
            if (typeof made === "string") {
              if (handler !== undefined)
                reportDetail(rt, run.live.document, run.recipe, handler, `detail-${made}`);
              await change(
                rt,
                run,
                { type: "POLICY_CHANGED" },
                { cause: "field-unavailable", reason: `detail-${made}` },
              );
              return;
            }
            const slots = operation.step.fields.filter((entry) => isDetailSlot(entry.slot));
            if (made.length !== slots.length) {
              for (const entry of made) entry.value = "";
              await change(
                rt,
                run,
                { type: "FAILED", reason: "structural-mismatch" },
                undefined,
                "unexpected-values",
              );
              return;
            }
            for (const [at, entry] of made.entries())
              values.push({ slot: detailSlot(at), ...entry });
            continue;
          }
          const reference = authorized.binding.slots.find((entry) => entry.slot === field.slot);
          if (!reference) {
            await change(
              rt,
              run,
              { type: "FAILED", reason: "structural-mismatch" },
              undefined,
              "slot-unbound",
            );
            return;
          }
          // An identifier typed before a passkey button never reads a secret (ADR 0027
          // amendment of 2026-12-11), whatever the policy check missed.
          if (
            await identifierSecret(rt, run, authorized.connection, operation.stepIndex, reference)
          )
            return;
          // Vault reads are serial so a denial stops before any later field is released.
          // The `totp` slot always fills a code made from its field, never the raw value.
          const code = field.slot === TOTP_HANDLER_SLOT;
          let value: string | undefined;
          try {
            value = await timed(rt, run, "vaultMs", () =>
              readField(rt, run, {
                account: run.metadata.account,
                connection: authorized.connection,
                fieldId: reference.fieldId,
                ...(code ? { code: true as const } : {}),
              }),
            );
          } catch (error) {
            // Nothing went to the page, so the fill is tried again as an expired one is.
            if (error instanceof RemoteReadError && error.expired) {
              if (current(rt, run)) await expire(rt, run, operation);
              return;
            }
            // A failed read is not a page mutation; never reclassify it as uncertain.
            value = undefined;
          }
          if (!current(rt, run)) return;
          // Locked, resynchronized or newly denied vault access withdraws this grant.
          if (value === undefined) {
            await change(rt, run, { type: "POLICY_CHANGED" }, { cause: "field-unavailable" });
            return;
          }
          // An identifier its split inputs cannot take is left to the person, as a
          // personal detail no input takes is (ADR 0089); the value is never logged.
          if (field.split && !splitIdentifier(value, field.split)) {
            await change(
              rt,
              run,
              {
                type: "VALUE_REJECTED",
                operationId: operation.operationId,
                document: run.live.document,
                stage: "before-fill",
                challenge: true,
              },
              undefined,
              "identifier-unfit",
            );
            return;
          }
          // A code, as any `totp` handler's fill, fills only a code input.
          const secret: LoginSecretKind | undefined =
            code ||
            (codeStep(run.recipe, run.metadata, operation.stepIndex) === "fill" &&
              attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex]?.handler !== undefined)
              ? "otp"
              : loginSecretKind(
                  authorized.connection,
                  run.metadata.account.itemId,
                  reference.fieldId,
                );
          // Only a password's or a Hidden field's characters are ever given (ADR 0091); the
          // page's request for another value's is refused, as none is held for it.
          if (field.characters !== undefined && characterSecret(secret))
            chosen.set(field.slot, value);
          values.push({
            slot: field.slot,
            value: field.characters === undefined ? value : "",
            ...(secret ? { secret } : {}),
          });
        }
      }
      // A fill of a secret without the username, or the press of a login that started at a
      // `passkey` handler, is compared with the account the page shows (`shownAccount`).
      let username: string | undefined;
      try {
        username = await shownAccountUsername(rt, run, operation, authorized, values);
      } catch (error) {
        if (!(error instanceof RemoteReadError)) throw error;
        if (!current(rt, run)) return;
        // Only a fill can be recorded as one that changed nothing. No other step was sent.
        if (error.expired && operation.step.kind === "fill") await expire(rt, run, operation);
        else await change(rt, run, { type: "POLICY_CHANGED" }, { cause: "field-unavailable" });
        return;
      }
      if (!current(rt, run)) return;
      if (username) expected = { username };
      // A chooser login's click on its list goes where the list's choice for its account
      // is now (ADR 0028), read just before the click as a fill's values are.
      const onList = operation.stepIndex === 0 ? listOf(rt, run) : undefined;
      if (operation.step.kind === "click" && onList) {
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
        list = { ...usernames, ...listButtons(rt, onList.chooser), click: onList.click };
      }
      if (operation.step.kind === "fill" || operation.step.kind === "click")
        await pause(rt, "before-delivery");
      if (!current(rt, run)) return;
      const latest = await timed(rt, run, "checkMs", () => allowed(rt, run));
      if (!latest) return;
      // Values belong to the snapshot that authorized them; a replacement withdraws them.
      if (latest.connection.snapshotId !== authorized.connection.snapshotId) {
        await change(rt, run, { type: "POLICY_CHANGED" }, { cause: "vault-replaced" });
        return;
      }
      const after = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex + 1]?.step;
      const codeSubmit =
        codeStep(run.recipe, run.metadata, operation.stepIndex) === "fill" &&
        codeStep(run.recipe, run.metadata, operation.stepIndex + 1) === "click" &&
        after?.kind === "click"
          ? after.target
          : undefined;
      const ownHandler = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex]?.handler;
      // A `password` handler's button is pressed only while its rendered text, read in the
      // same task as the press, still names the password choice (ADR 0048).
      const passwordChoice =
        operation.step.kind === "click" &&
        ownHandler !== undefined &&
        run.recipe.handlers?.[ownHandler]?.kind === "password";
      // So is an `authenticator` handler's, while its text names an authenticator app's code
      // (ADR 0081).
      const authenticatorChoice =
        operation.step.kind === "click" &&
        ownHandler !== undefined &&
        run.recipe.handlers?.[ownHandler]?.kind === "authenticator";
      run.delivered = true;
      const { tabId } = run.live.document;
      if (
        values.some((entry) => entry.secret === "password") &&
        rt.passwordFills.get(tabId)?.attemptId !== run.metadata.id
      )
        rt.passwordFills.set(tabId, { attemptId: run.metadata.id, submitted: false });
      if (
        operation.step.kind === "click" ||
        (operation.step.kind === "fill" && operation.step.effect !== "prepare")
      ) {
        const at = Date.now();
        const request =
          (run.metadata.route === "passkey" && ownHandler === undefined) ||
          (ownHandler !== undefined && run.recipe.handlers?.[ownHandler]?.kind === "passkey");
        const before = rt.effects.get(tabId);
        // Only a handler's later steps keep the request of the step before them: a route
        // change, as a fall-back to the password after a passkey answer the site refused,
        // starts without one.
        const requestAt = request
          ? at
          : ownHandler !== undefined && before?.attemptId === run.metadata.id
            ? before.requestAt
            : undefined;
        rt.effects.set(tabId, {
          attemptId: run.metadata.id,
          at,
          document: run.live.document,
          submits: loginStepEffect(operation.step) === "submit",
          passkey:
            run.metadata.route === "passkey" ||
            (ownHandler !== undefined && run.recipe.handlers?.[ownHandler]?.kind === "passkey"),
          request,
          ...(requestAt === undefined ? {} : { requestAt }),
          ...(codeStep(run.recipe, run.metadata, operation.stepIndex) ? { code: at } : {}),
        });
        // A passkey handler's click asks for the passkey; it does not submit the password.
        const fill = rt.passwordFills.get(tabId);
        if (
          fill?.attemptId === run.metadata.id &&
          loginStepEffect(operation.step) === "submit" &&
          !rt.effects.get(tabId)?.passkey
        ) {
          fill.submitted = true;
          fill.at = at;
          methodUsed(rt, run.metadata.id, "password");
        }
      } else if (codeSubmit) {
        // The page may submit the code by itself once it is in (ADR 0027), and leave
        // before it answers, so the code counts from its delivery; the page the tab moves
        // to must still show the sign-in (ADR 0022).
        const effect = rt.effects.get(tabId);
        if (effect?.attemptId === run.metadata.id) effect.code = Date.now();
      }
      if (operation.step.kind === "fill" && rt.signInUrls.get(tabId)?.attemptId !== run.metadata.id)
        rt.signInUrls.set(tabId, { attemptId: run.metadata.id, url: run.live.url });
      // The comparison with the shown account may wait for the click that follows the fill
      // on its path, unless the page may submit without it (ADR 0049 amendment of
      // 2026-11-03).
      const following = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex + 1]?.step;
      const accountAtPress =
        expected !== undefined &&
        !run.metadata.fillOnly &&
        !run.metadata.signInFill &&
        operation.step.kind === "fill" &&
        loginStepEffect(operation.step) === "prepare" &&
        !keypadStep(operation.step) &&
        !codeSubmit &&
        codeStep(run.recipe, run.metadata, operation.stepIndex) === undefined &&
        selfSubmitStep(run.recipe, run.metadata, operation.stepIndex) === undefined &&
        following?.kind === "click" &&
        following.path === operation.step.path;
      // The operation's time counts again from its delivery, so the checks and vault reads
      // above, which an SSO hop's login repeats for its flow's scope, leave the page its
      // whole time to authorize and run the step (ADR 0026, amendment of 2026-11-21).
      const delivered = deliverLoginOperation(operation);
      run.operation = delivered;
      if (chosen.size)
        rt.chosenSecrets.set(run.metadata.id, {
          operationId: delivered.operationId,
          values: chosen,
        });
      const execute = () =>
        send(rt, run.live, {
          type: "login.execute",
          operation: delivered,
          values,
          ...(expected ? { account: expected } : {}),
          ...(accountAtPress ? { accountAtPress: true as const } : {}),
          ...(list ? { list } : {}),
          // One switch per tab: an attempt that follows a switch never clicks another.
          // A fill-only login never clicks, not even a switch (ADR 0021 D), nor does one
          // that started at a `passkey` handler: another account ends it (ADR 0049).
          ...(expected &&
          run.metadata.startHandler === undefined &&
          !run.metadata.accountSwitched &&
          !run.metadata.fillOnly &&
          !run.metadata.signInFill
            ? run.recipe.accountSwitch
              ? { accountSwitch: run.recipe.accountSwitch }
              : { otherSwitch: true as const }
            : {}),
          // A `totp` handler's code fill watches for the page submitting the code itself; a
          // handler's without a button types the code as its submission (ADR 0027).
          ...(codeSubmit
            ? { code: { submit: codeSubmit } }
            : operation.step.kind === "fill" &&
                operation.step.effect === "submit" &&
                codeStep(run.recipe, run.metadata, operation.stepIndex) === "fill"
              ? { code: {} }
              : {}),
          ...(passwordChoice ? { passwordChoice: true as const } : {}),
          ...(authenticatorChoice ? { authenticatorChoice: true as const } : {}),
          // A `detail` handler's input is filled after its choosing radio (ADR 0061).
          ...(!run.metadata.signInFill &&
          operation.step.kind === "fill" &&
          operation.step.fields.some((field) => isDetailSlot(field.slot))
            ? { choose: true as const }
            : {}),
          // An advance whose next step is on its path has the document measure that step
          // just before its effect, in the same task (ADR 0013).
          ...(inPlace ? { next: inPlace } : {}),
          ...(siblingsNext.length ? { siblings: siblingsNext.map(({ next }) => next) } : {}),
        });
      // How long a fill took is never recorded: it would tell a value's length (ADR 0012).
      // A software keyboard's presses take long enough that what is left of the login's
      // own time would tell it, so such a login logs no parts at all (ADR 0067).
      if (keypadStep(operation.step)) withholdSpans(rt, run.metadata.id);
      response =
        operation.step.kind === "fill"
          ? await execute()
          : await timed(rt, run, "commandMs", execute);
    } finally {
      for (const entry of values) entry.value = "";
      if (rt.chosenSecrets.get(run.metadata.id)?.values === chosen)
        rt.chosenSecrets.delete(run.metadata.id);
      chosen.clear();
      if (expected) expected.username = "";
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
    const result = v.safeParse(executionResultSchema, response);
    const matchedResult =
      result.success &&
      result.output.operationId === operation.operationId &&
      result.output.documentId === run.live.document.documentId;
    // A keypad fill's key press counts toward the page's own submission while the fill
    // runs, and once it went in until its click is prepared; an answered stop ends it, as
    // does the next operation's answer (ADR 0067). A fill left unanswered, as by a page
    // that went away during it, keeps it for the page that follows.
    const press = rt.keypadPresses.get(run.metadata.id);
    if (press?.operationId === operation.operationId && matchedResult && result.output.ok)
      press.filled = true;
    else if (press && (press.operationId !== operation.operationId || matchedResult))
      rt.keypadPresses.delete(run.metadata.id);
    // A click left to the person under a CAPTCHA is then observed as Pateat's own click.
    const leftToPerson =
      matchedResult &&
      !result.output.ok &&
      result.output.reason === "captcha" &&
      operation.step.kind === "click";
    // Without the measurement the advance can only be confirmed on another path.
    if (
      matchedResult &&
      (result.output.ok || leftToPerson) &&
      inPlace &&
      result.output.before?.length === inPlace.targets.length
    )
      run.inPlace = { operationId: operation.operationId, before: result.output.before };
    if (matchedResult && (result.output.ok || leftToPerson)) {
      const siblings = siblingsNext.flatMap(({ layout, next }, index) => {
        const before = result.output.siblingsBefore?.[index];
        return before?.length === next.targets.length ? [{ layout, before }] : [];
      });
      if (siblings.length) run.siblingsInPlace = { operationId: operation.operationId, siblings };
    }
    // A sent code the document would not type leaves the page to the person (ADR 0092).
    if (
      matchedResult &&
      !result.output.ok &&
      operation.step.kind === "fill" &&
      (await sentCodeRefused(rt, run, operation, result.output))
    )
      return;
    if (
      matchedResult &&
      !result.output.ok &&
      result.output.reason === "wrong-account" &&
      result.output.mutation === "none"
    ) {
      await wrongAccount(rt, run, operation, result.output.switchable === true);
      return;
    }
    // The page would not accept the values; the same values would fail again. A code
    // typed as its own submission whose character the page kept out never went in whole.
    const codeRefused =
      operation.step.kind === "fill" &&
      operation.step.effect === "submit" &&
      codeStep(run.recipe, run.metadata, operation.stepIndex) === "fill";
    if (
      matchedResult &&
      !result.output.ok &&
      operation.step.kind === "fill" &&
      ((result.output.reason === "value-mismatch" && result.output.mutation === "none") ||
        (result.output.reason === "fill-rejected" &&
          (operation.step.effect === "prepare" || codeRefused)))
    ) {
      // A `detail` handler's value split over several inputs that fits none of them, as
      // when no option of a select matches its part, fills nothing and leaves the page
      // to the person (ADR 0061).
      const own = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex]?.handler;
      const unfit =
        result.output.reason === "value-mismatch" &&
        own !== undefined &&
        run.recipe.handlers?.[own]?.kind === "detail" &&
        operation.step.fields.filter((field) => isDetailSlot(field.slot)).length > 1;
      if (unfit) reportDetail(rt, run.live.document, run.recipe, own, "detail-unfit");
      // The page's detail goes to the log and the popup, as `keypad-pressed` after a key
      // press on its keypad (ADR 0067).
      await change(
        rt,
        run,
        {
          type: "VALUE_REJECTED",
          operationId: operation.operationId,
          document: run.live.document,
          stage:
            result.output.reason === "value-mismatch"
              ? "before-fill"
              : codeRefused
                ? "code-refused"
                : "after-fill",
          ...(unfit ? { challenge: true as const } : {}),
        },
        undefined,
        result.output.detail,
        undefined,
        undefined,
        result.output.fieldIndex,
      );
      return;
    }
    // The code page showed that it submits the code by itself, or replaced its form
    // once the code was in. A code typed as its own submission is settled as one below.
    // A software keyboard's page moved or took its field away once a key was pressed,
    // as a PIN pad that submits at its last digit (ADR 0067); a keypad step's other
    // failures, as a missing key, are no submission.
    if (
      matchedResult &&
      !result.output.ok &&
      result.output.mutation === "possible" &&
      operation.step.kind === "fill" &&
      operation.step.effect === "prepare" &&
      (result.output.reason === "submitted"
        ? selfSubmitStep(run.recipe, run.metadata, operation.stepIndex) === "fill"
        : result.output.reason === "structural-mismatch" &&
          codeStep(run.recipe, run.metadata, operation.stepIndex) === "fill") &&
      (await codeSubmitted(rt, run))
    )
      continue;
    if (leftToPerson) {
      // The person's own click, while the button is held, is their time (ADR 0019).
      run.metadata = awaitPerson(run.metadata);
      sentCodeLeft(rt, run);
      await change(
        rt,
        run,
        { type: "SUBMITTED", operationId: operation.operationId },
        undefined,
        "captcha-shown",
      );
      // Its button is held until the person presses it or the hold ends (ADR 0029, S4),
      // and a rejection the page already showed is not taken as the person's.
      run.heldClick = operation.stepIndex;
      run.heldForCaptcha = true;
      run.staleRejection = true;
      await reconcileBounded(rt, run);
      if (run.metadata.state !== "ready") return;
      continue;
    }
    if (!matchedResult || !result.output.ok) {
      await change(
        rt,
        run,
        matchedResult && result.output.reason === "cancelled"
          ? { type: "CANCEL" }
          : {
              type: "FAILED",
              reason:
                matchedResult && result.output.reason === "timeout"
                  ? "timeout"
                  : "structural-mismatch",
              mutation: matchedResult ? result.output.mutation : "possible",
              operationId: operation.operationId,
              document: run.live.document,
            },
        undefined,
        !matchedResult
          ? "no-answer"
          : result.output.reason === "submitted"
            ? "page-submitted"
            : result.output.detail,
      );
      return;
    }
    if (
      operation.step.kind !== "click" &&
      !(operation.step.kind === "fill" && operation.step.effect !== "prepare")
    ) {
      await change(rt, run, { type: "OPERATION_OK", operationId: operation.operationId });
      continue;
    }
    await change(rt, run, { type: "SUBMITTED", operationId: operation.operationId });
    sentCodeSubmitted(rt, run, operation.stepIndex);
    // A handler's click and the passkey route's click are held (ADR 0027).
    const done = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex];
    if (done && (done.handler !== undefined || run.metadata.route === "passkey")) {
      run.heldClick = operation.stepIndex;
      delete run.heldForCaptcha;
    }
    // DOM navigation can replace this document. A same-page result is observed with a finite budget.
    await reconcileBounded(rt, run);
    if (run.metadata.state !== "ready") return;
  }
}
/* eslint-enable no-await-in-loop */
