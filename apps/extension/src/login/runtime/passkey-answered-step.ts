import { attemptPlan, passkeyAnswersRequest, type LoginOperation } from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import { change, current } from "./attempt";
import { atStop } from "./attempt-state";
import { drive } from "./run-steps";
import type { Runtime } from "./state";
import { asksForPasskey } from "./steps";
import type { Execution } from "./types";

/**
 * When Pateat answered the passkey request the login's page made by itself, while the login
 * stands at the click that would ask for it (ADR 0034 amendment of 2026-12-26): in the
 * login's own document, with its own item, and since its last effect step. A page that asks
 * while it loads may keep its button disabled from then on.
 */
function answeredStep(rt: Runtime, run: Execution): number | undefined {
  const { metadata, recipe, live } = run;
  const { tabId, origin, documentId } = live.document;
  const step = attemptPlan(recipe, metadata)?.[metadata.stepIndex]?.step;
  const answer = rt.passkeyAnswers.get(`${tabId} ${origin}`);
  const effect = rt.effects.get(tabId);
  return step?.kind === "click" &&
    asksForPasskey(recipe, metadata, metadata.stepIndex) &&
    // The route without a button answers the page's request itself.
    !(metadata.route === "passkey" && passkeyAnswersRequest(recipe)) &&
    !metadata.signInFill &&
    !metadata.fillOnly &&
    !atStop(metadata) &&
    answer?.attemptId === metadata.id &&
    answer.documentId === documentId &&
    answer.item?.connectionId === metadata.account.connectionId &&
    answer.item.itemId === metadata.account.itemId &&
    (effect?.attemptId !== metadata.id || answer.at >= effect.at)
    ? answer.at
    : undefined;
}

/** From here the page is read as after a press of the button that asked for the passkey. */
function asPressed(rt: Runtime, run: Execution, at: number): void {
  const { document } = run.live;
  rt.effects.set(document.tabId, {
    attemptId: run.metadata.id,
    at,
    document,
    submits: false,
    passkey: true,
    request: true,
    requestAt: at,
  });
  run.heldClick = run.metadata.stepIndex;
  delete run.heldForCaptcha;
}

/**
 * Counts the click the login stands at as done by the page, whose own request Pateat
 * answered: the button is never pressed. Returns whether it was, so its result is read next.
 */
export async function takePasskeyAnswer(rt: Runtime, run: Execution): Promise<boolean> {
  const at = answeredStep(rt, run);
  if (at === undefined || !current(rt, run) || run.metadata.state !== "ready") return false;
  const operationId = newId();
  const taken = change(rt, run, { type: "AUTO_SUBMITTED", operationId, passkey: true });
  // The record changed at once, before the page can go on; only its saving is awaited.
  if (run.metadata.operationId !== operationId) {
    await taken;
    return false;
  }
  asPressed(rt, run, at);
  await taken;
  return true;
}

/**
 * The same for a click that is recorded but not sent, as while the vault was read for it.
 * Returns whether the click counts as sent.
 */
export async function passkeyStepDone(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
): Promise<boolean> {
  const at = run.delivered ? undefined : answeredStep(rt, run);
  if (at === undefined || run.metadata.state !== "submit-intent") return false;
  delete run.operation;
  await change(rt, run, { type: "SUBMITTED", operationId: operation.operationId });
  if (current(rt, run)) asPressed(rt, run, at);
  return true;
}

/**
 * The bridge answered a passkey request of the tab. When the login stands at the click that
 * would have asked for it, the click is done now, not once its wait ends: the page may leave
 * before that, and its next page is read only as one after a step.
 */
export async function passkeyAnsweredStep(rt: Runtime, tabId: number): Promise<void> {
  const run = rt.attempts.get(tabId);
  if (run?.metadata.state !== "ready" || answeredStep(rt, run) === undefined) return;
  const taken = takePasskeyAnswer(rt, run);
  // Read once the running steps stop, whose wait ends here.
  run.passkeyTaken = true;
  run.endStepWait?.();
  if ((await taken) && current(rt, run) && !run.running) await drive(rt, run);
}

/** A step's wait, which ends early once the page did the step (`passkeyAnsweredStep`). */
export async function stepWaitOrAnswer<T>(run: Execution, waited: Promise<T>): Promise<T | "gone"> {
  try {
    return await Promise.race([
      waited,
      new Promise<"gone">((resolve) => (run.endStepWait = () => resolve("gone"))),
    ]);
  } finally {
    delete run.endStepWait;
  }
}
