import * as v from "valibot";
import { attemptPlan, awaitPerson, isDetailSlot, type LoginOperation } from "@pateat/contracts";
import { executionResultSchema } from "../wire";
import { passwordNotSubmitted } from "./failure";
import { type Execution } from "./types";
import { change } from "./attempt";
import { codeStep, selfSubmitStep } from "./steps";
import { noteCaptcha } from "./captcha-left";
import { reconcileBounded } from "./sign-in";
import { codeSubmitted } from "./handlers";
import { reportDetail } from "./detail-fill";
import { sentCodeLeft, sentCodeRefused, sentCodeSubmitted } from "./sent-code";
import { wrongAccount } from "./wrong-account";
import { leftToPerson, replyOutcome, type RepliedStep, type StepReply } from "./step-reply-policy";
import { windowsAnswered } from "./login-windows";
import { codeNotTyped } from "./code-start";
import type { MeasuredNext } from "./step-delivery";
import type { Runtime } from "./state";

/** The page's answer, when it is one to this operation from the login's document. */
export function matchReply(
  run: Execution,
  operation: LoginOperation,
  response: unknown,
): StepReply | undefined {
  const result = v.safeParse(executionResultSchema, response);
  return result.success &&
    result.output.operationId === operation.operationId &&
    result.output.documentId === run.live.document.documentId
    ? result.output
    : undefined;
}

/**
 * Records what an answer says whatever becomes of the login: whether a keypad's keys went
 * in, how the steps that may show in place stood before the effect, and whether the site may
 * still open a window after the press.
 */
export function recordReply(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
  reply: StepReply | undefined,
  { inPlace, siblings: siblingsNext }: MeasuredNext,
): void {
  if (reply) windowsAnswered(rt, run.live.document.tabId, operation.operationId, reply);
  // A keypad fill's key press counts toward the page's own submission while the fill
  // runs, and once it went in until its click is prepared; an answered stop ends it, as
  // does the next operation's answer (ADR 0067). A fill left unanswered, as by a page
  // that went away during it, keeps it for the page that follows.
  const press = rt.keypadPresses.get(run.metadata.id);
  if (press?.operationId === operation.operationId && reply?.ok) press.filled = true;
  else if (press && (press.operationId !== operation.operationId || reply))
    rt.keypadPresses.delete(run.metadata.id);
  if (
    operation.step.kind === "click" &&
    reply?.ok === false &&
    reply.mutation === "none" &&
    !leftToPerson(reply, operation.step)
  )
    passwordNotSubmitted(rt, run, operation.operationId);
  // A click left to the person under a CAPTCHA is then observed as Pateat's own click.
  if (!reply || !(reply.ok || leftToPerson(reply, operation.step))) return;
  // Without the measurement the advance can only be confirmed on another path.
  if (inPlace && reply.before?.length === inPlace.targets.length)
    run.inPlace = { operationId: operation.operationId, before: reply.before };
  const siblings = siblingsNext.flatMap(({ layout, next }, index) => {
    const before = reply.siblingsBefore?.[index];
    return before?.length === next.targets.length ? [{ layout, before }] : [];
  });
  if (siblings.length) run.siblingsInPlace = { operationId: operation.operationId, siblings };
}

/** The operation's step as the login stands now. */
const repliedStep = (
  run: Execution,
  { step, stepIndex }: LoginOperation,
  reply: StepReply | undefined,
): RepliedStep => ({
  kind: step.kind,
  ...(step.kind === "fill" ? { effect: step.effect } : {}),
  code: codeStep(run.recipe, run.metadata, stepIndex),
  selfSubmit: selfSubmitStep(
    run.recipe,
    run.metadata,
    stepIndex,
    // Only a fill that pressed keys, or a code's, answers so (ADR 0067).
    reply?.ok === false && reply.reason === "submitted" ? { stepIndex } : undefined,
  ),
});

/**
 * Acts on the page's answer to one operation. Returns whether the login may have another
 * step to run; `runSteps` still checks that it is current and `ready`.
 */
export async function applyReply(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
  reply: StepReply | undefined,
): Promise<boolean> {
  const { operationId } = operation;
  if (operation.step.kind === "fill" && reply?.ok === false && reply.mutation === "none")
    codeNotTyped(rt, run.recipe, run.metadata);
  let outcome = replyOutcome(reply, repliedStep(run, operation, reply));
  if (outcome.kind === "sent-code-refused") {
    if (await sentCodeRefused(rt, run, operation, outcome.reply)) return false;
    outcome = replyOutcome(reply, repliedStep(run, operation, reply), "sent-code-refused");
  }
  if (outcome.kind === "code-submitted") {
    if (await codeSubmitted(rt, run)) return true;
    outcome = replyOutcome(reply, repliedStep(run, operation, reply), "code-submitted");
  }
  switch (outcome.kind) {
    case "wrong-account":
      await wrongAccount(rt, run, operation, outcome.switchable);
      return false;
    case "value-rejected":
      await rejectValue(rt, run, operation, outcome);
      return false;
    case "left-to-person":
      // The person's own click, while the button is held, is their time (ADR 0019).
      run.metadata = awaitPerson(run.metadata);
      noteCaptcha(run);
      sentCodeLeft(rt, run);
      await change(rt, run, { type: "SUBMITTED", operationId }, undefined, "captcha-shown");
      // Its button is held until the person presses it or the hold ends (ADR 0029, S4),
      // and a rejection the page already showed is not taken as the person's.
      run.heldClick = operation.stepIndex;
      run.heldForCaptcha = true;
      run.staleRejection = true;
      await reconcileBounded(rt, run);
      return true;
    case "cancelled":
      await change(rt, run, { type: "CANCEL" }, undefined, outcome.stop);
      return false;
    case "failed":
      await change(
        rt,
        run,
        {
          type: "FAILED",
          reason: outcome.reason,
          mutation: outcome.mutation,
          operationId,
          document: run.live.document,
        },
        undefined,
        outcome.stop,
      );
      return false;
    case "next-step":
      await change(rt, run, { type: "OPERATION_OK", operationId });
      return true;
    case "submitted": {
      await change(rt, run, { type: "SUBMITTED", operationId });
      sentCodeSubmitted(rt, run, operation.stepIndex);
      // A handler's click and the passkey route's click are held (ADR 0027).
      const done = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex];
      if (done && (done.handler !== undefined || run.metadata.route === "passkey")) {
        run.heldClick = operation.stepIndex;
        delete run.heldForCaptcha;
      }
      // DOM navigation can replace this document. A same-page result is observed with a finite budget.
      await reconcileBounded(rt, run);
      return true;
    }
    // Both were asked above.
    case "sent-code-refused":
    case "code-submitted":
      return false;
  }
}

/** The page would not take the values of a fill, so the login ends without another try. */
async function rejectValue(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
  { stage, reply }: { stage: "before-fill" | "code-refused" | "after-fill"; reply: StepReply },
): Promise<void> {
  // A `detail` handler's value split over several inputs that fits none of them, as
  // when no option of a select matches its part, or a phone number that its input takes in
  // no form, fills nothing and leaves the page to the person (ADR 0061).
  const own = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex]?.handler;
  const unfit =
    stage === "before-fill" &&
    own !== undefined &&
    run.recipe.handlers?.[own]?.kind === "detail" &&
    operation.step.kind === "fill" &&
    (reply.detail === "phone-country" ||
      operation.step.fields.filter((field) => isDetailSlot(field.slot)).length > 1);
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
      stage,
      ...(unfit ? { challenge: true as const } : {}),
    },
    undefined,
    reply.detail,
    undefined,
    undefined,
    reply.fieldIndex,
  );
}
