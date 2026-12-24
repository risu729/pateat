import { targetState } from "../page/target-state";
import type { FormDestination } from "../page/form-destination";
import { sendMessage } from "../messaging/protocol";
import { destinationRefusal as refusedDestination } from "./destination-refusal";
import type { ExecutionDetail, ExecutionFailure, TargetState } from "./wire";
import type { ContentSession } from "./content-session";
import type { ExecuteCommand } from "./content-command";
import { accountChecks } from "./content-account-check";

/**
 * What the steps of one native login operation share (`executeNative`): its command, the
 * failure it answers with, its questions to the background and the checks of the shown
 * account. Building it reads and changes nothing.
 */
export function nativeStep(context: ContentSession, command: ExecuteCommand) {
  const operation = command.operation;
  const step = operation.step;
  const nativeCancelled = () => context.sso.cancelled(operation.attemptId);
  /**
   * What the operation has done to the page so far, one object so that `fail` reads the
   * value of the moment wherever a step sets it.
   */
  const effects = {
    /** The page may have changed by it. */
    mutated: false,
    /** A key of the page's keypad was pressed (ADR 0067). */
    keyPressed: false,
  };
  /** The chosen characters the background gave (ADR 0091), cleared however the step ends. */
  const answered: string[][] = [];
  const measured: {
    /** An advance's next step as measured just before its effect, answered with the result. */
    before?: TargetState[] | undefined;
    /** And those of another layout's next step on the same path (ADR 0060). */
    siblingsBefore?: TargetState[][] | undefined;
  } = {};
  const fail = (reason: ExecutionFailure, detail?: ExecutionDetail, fieldIndex?: number) => ({
    ok: false,
    reason,
    ...(fieldIndex === undefined ? {} : { fieldIndex }),
    // A stop after a key press leaves its characters in the field, which only the
    // page's own keys or a reload clear, so the person is told to reload it; a page
    // that may have submitted them is waited for instead (ADR 0067).
    ...(effects.keyPressed && reason !== "submitted"
      ? { detail: "keypad-pressed" as const }
      : detail
        ? { detail }
        : {}),
    mutation: effects.mutated ? "possible" : "none",
  });
  const authorize = () =>
    sendMessage("login", {
      version: 1,
      type: "login.operation.authorize",
      token: context.token,
      attemptId: operation.attemptId,
      operationId: operation.operationId,
    });
  const destinationRefusal = (read: () => FormDestination[]) =>
    refusedDestination(
      read,
      (destination) =>
        sendMessage("login", {
          version: 1,
          type: "login.destination.check",
          token: context.token,
          attemptId: operation.attemptId,
          operationId: operation.operationId,
          destination,
        }),
      () =>
        nativeCancelled()
          ? "document-cancelled"
          : Date.now() >= operation.expiresAt
            ? "operation-expired"
            : undefined,
    );
  // The account the page shows, and the check a fill left to the next press (ADR 0049).
  const checks = accountChecks(context, command, fail);
  // With an advance whose next step is on its path, that step's elements just before
  // the click or the first input; the answer reports them (ADR 0013).
  const measureNext = () => {
    const next = command.next;
    if (next)
      measured.before = next.targets.map((target) => targetState(document, target, next.require));
    measured.siblingsBefore = command.siblings?.map((sibling) =>
      sibling.targets.map((target) => targetState(document, target, sibling.require)),
    );
  };
  return {
    context,
    command,
    operation,
    step,
    effects,
    answered,
    measured,
    nativeCancelled,
    fail,
    authorize,
    destinationRefusal,
    checks,
    measureNext,
  };
}
export type NativeStep = ReturnType<typeof nativeStep>;
