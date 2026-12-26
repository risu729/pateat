import {
  attemptPlan,
  loginStepEffect,
  SENT_CODE_HANDLER_SLOT,
  TOTP_HANDLER_SLOT,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
} from "@pateat/contracts";
import type { Runtime } from "./state";
import type { Execution } from "./types";

/**
 * The login whose page went away before it got the fill in flight, as while the vault was
 * still read: nothing was typed, so the fill failed with nothing changed and the next document
 * of the tab gets it, rather than read as one that the page may have submitted (ADR 0022
 * amendment of 2026-12-26). Any other login stands as it was:
 * - one of a worker that restarted, which cannot tell (`run` is not that login's then);
 * - one whose page the person sent themselves, as the site may have refused what they typed;
 * - one at a code's fill, as a code the person typed may have gone in (ADR 0092);
 * - one with an earlier step on the page, which the new page does not have any more;
 * - one whose fill itself moves the page on;
 * - one without a retry left, so a page that keeps reloading is watched as before.
 */
export function undeliveredFill(
  { personSteps }: Pick<Runtime, "personSteps">,
  run: Execution | undefined,
  metadata: LoginAttemptMetadata,
): LoginAttemptMetadata {
  const { operationId, document, stepIndex } = metadata;
  if (
    run?.metadata.id !== metadata.id ||
    run.delivered ||
    operationId === undefined ||
    run.operation?.operationId !== operationId ||
    metadata.retries >= metadata.maxRetries ||
    personSteps.get(`${document.tabId} ${document.origin}`)?.documentId === document.documentId
  )
    return metadata;
  const { step } = run.operation;
  if (
    step.kind !== "fill" ||
    loginStepEffect(step) !== "prepare" ||
    step.fields.some(({ slot }) => slot === TOTP_HANDLER_SLOT || slot === SENT_CODE_HANDLER_SLOT) ||
    attemptPlan(run.recipe, metadata)?.[stepIndex - 1]?.step.path === step.path
  )
    return metadata;
  return transitionLoginAttempt(metadata, {
    type: "FAILED",
    reason: "timeout",
    mutation: "none",
    operationId,
    document,
  });
}
