import { findTargets } from "../page/targets";
import { pageChange } from "../page/page-change";
import { beyondSignInFill } from "./sign-in-fill-page";
import { stopSiteValues } from "../page/site-values";
import type { ContentSession } from "./content-session";
import type { ExecuteCommand, Respond } from "./content-command";
import { answerExecution } from "./content-execute-answer";
import { pagePath } from "./content-dom";
import { nativeStep } from "./content-native-step";
import { fillStep } from "./content-fill";
import { clickStep } from "./content-click";
import { pressEnter } from "./content-press-enter";

/** Runs one native login operation and answers it once it ended. */
export function executeNative(context: ContentSession, command: ExecuteCommand, respond: Respond) {
  const native = nativeStep(context, command);
  const { operation, nativeCancelled, fail, authorize } = native;
  const run = (async () => {
    const authorized: unknown = await authorize();
    if (authorized !== true) return fail("cancelled", "not-authorized");
    // What the page sets in its inputs from now on may be Pateat's own filling.
    stopSiteValues(window);
    if (nativeCancelled()) return fail("cancelled", "document-cancelled");
    if (context.used.has(operation.operationId)) return fail("cancelled", "operation-used");
    if (Date.now() >= operation.expiresAt) return fail("cancelled", "operation-expired");
    // The document's own origin, opaque ("null") in a sandboxed document whatever its URL.
    if (operation.document.origin !== self.origin || operation.step.path !== pagePath())
      return fail("cancelled", "page-changed");
    context.used.add(operation.operationId);
    // The answers since an earlier press say nothing about this step.
    context.responses?.stop();
    context.responses = undefined;
    const step = operation.step;
    // A sign-in fill is authorized to fill ordinary fields only (ADR 0035).
    if (operation.signInFill && beyondSignInFill(command))
      return fail("cancelled", "not-authorized");
    // Another attempt in this document starts from nothing filled.
    if (operation.attemptId !== context.filledAttempt) {
      context.forgetAttempt();
      context.filledAttempt = operation.attemptId;
    }
    // What the person asked for before this step was another page's code.
    if (step.kind !== "click" || !step.codeField) context.codeAsked = false;
    if (step.kind === "fill") return fillStep(native, step);
    if (command.values.length) return fail("structural-mismatch", "unexpected-values");
    if (step.kind === "click" && step.press === "enter")
      return await pressEnter(native, step.target, step.purpose === "submit");
    if (step.kind === "click") return clickStep(native, step);
    // An element that must be missing counts every copy, hidden or not, as a marker's
    // `absent` element does (ADR 0037 amendment of 2026-10-22).
    const satisfied = () => {
      const count = findTargets(document, step.target, { hidden: !step.present }).length;
      return step.present ? count === 1 : count === 0;
    };
    if (step.kind === "assert")
      return satisfied()
        ? { ok: true, mutation: "none" }
        : fail("structural-mismatch", "assert-failed");
    const until = Math.min(operation.expiresAt, Date.now() + step.timeoutMs);
    // Cancellation is set by the independent background message listener.
    while (!nativeCancelled() && Date.now() < until && pagePath() === step.path) {
      if (satisfied()) return { ok: true, mutation: "none" };
      // Check the current DOM serially, again at each change of the page; parallel checks
      // cannot observe later render states.
      // eslint-disable-next-line no-await-in-loop
      await pageChange(document, until, context.waits.signal);
    }
    // The page moving to another path ends the wait early; that is not a timeout.
    return nativeCancelled()
      ? fail("cancelled", "document-cancelled")
      : pagePath() !== step.path
        ? fail("timeout", "page-changed")
        : fail("timeout");
  })();
  answerExecution(run, command, respond, () => native.measured, native.answered);
}
