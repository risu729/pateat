import type { LoginStep } from "@pateat/contracts";
import type * as v from "valibot";
import type { executionResultSchema } from "../wire";

/** What the page answered to one operation. */
export type StepReply = v.InferOutput<typeof executionResultSchema>;

/** The step the operation ran, as far as its answer is read by it. */
export interface RepliedStep {
  readonly kind: LoginStep["kind"];
  /** A fill's own effect, which a click does not have. */
  readonly effect?: "prepare" | "advance" | "submit" | undefined;
  /** Where the step stands in a TOTP or sent code's entry (`codeStep`). */
  readonly code: "fill" | "click" | undefined;
  /** Where it stands in an entry the page may submit by itself (`selfSubmitStep`). */
  readonly selfSubmit: "fill" | "click" | undefined;
}

/** An answer whose own handling may turn out not to take it. */
type Offered = "sent-code-refused" | "code-submitted";

/** What an answer to a step means for the login. */
export type ReplyOutcome =
  | { kind: "sent-code-refused"; reply: StepReply }
  | { kind: "wrong-account"; switchable: boolean }
  | {
      kind: "value-rejected";
      stage: "before-fill" | "code-refused" | "after-fill";
      reply: StepReply;
    }
  | { kind: "code-submitted" }
  | { kind: "left-to-person" }
  | { kind: "cancelled"; stop: StepReply["detail"] }
  | {
      kind: "failed";
      reason: "timeout" | "structural-mismatch";
      mutation: StepReply["mutation"];
      stop: StepReply["detail"] | "no-answer" | "page-submitted";
    }
  | { kind: "next-step" }
  | { kind: "submitted" };

/** Whether a click was left to the person under a CAPTCHA (ADR 0029, S4). */
export const leftToPerson = (reply: StepReply | undefined, step: Pick<RepliedStep, "kind">) =>
  reply !== undefined && !reply.ok && reply.reason === "captcha" && step.kind === "click";

/**
 * Decide what the page's answer to one step means. `reply` is undefined when the page gave
 * no answer to this operation in this document. The handling of `sent-code-refused` and
 * `code-submitted` may not take the answer; the caller then asks again with that outcome as
 * `declined`, reading the step afresh, and gets the next one that applies.
 */
export function replyOutcome(
  reply: StepReply | undefined,
  step: RepliedStep,
  declined?: Offered,
): ReplyOutcome {
  // The login may have submitted: nothing says that this operation changed nothing.
  if (!reply)
    return {
      kind: "failed",
      reason: "structural-mismatch",
      mutation: "possible",
      stop: "no-answer",
    };
  if (reply.ok)
    return step.kind === "click" || (step.kind === "fill" && step.effect !== "prepare")
      ? { kind: "submitted" }
      : { kind: "next-step" };
  // A sent code the document would not type leaves the page to the person (ADR 0092).
  if (step.kind === "fill" && declined === undefined) return { kind: "sent-code-refused", reply };
  if (declined !== "code-submitted") {
    if (reply.reason === "wrong-account" && reply.mutation === "none")
      return { kind: "wrong-account", switchable: reply.switchable === true };
    if (step.kind === "fill") {
      // The page would not accept the values; the same values would fail again. A code
      // typed as its own submission whose character the page kept out never went in whole.
      const codeRefused = step.effect === "submit" && step.code === "fill";
      if (reply.reason === "value-mismatch" && reply.mutation === "none")
        return { kind: "value-rejected", stage: "before-fill", reply };
      if (reply.reason === "fill-rejected" && (step.effect === "prepare" || codeRefused))
        return {
          kind: "value-rejected",
          stage: codeRefused ? "code-refused" : "after-fill",
          reply,
        };
      // The code page showed that it submits the code by itself, or replaced its form
      // once the code was in. A code typed as its own submission is settled as one below.
      // A software keyboard's page moved or took its field away once a key was pressed,
      // as a PIN pad that submits at its last digit (ADR 0067); a keypad step's other
      // failures, as a missing key, are no submission.
      if (
        reply.mutation === "possible" &&
        step.effect === "prepare" &&
        (reply.reason === "submitted"
          ? step.selfSubmit === "fill"
          : reply.reason === "structural-mismatch" && step.code === "fill")
      )
        return { kind: "code-submitted" };
    }
  }
  if (leftToPerson(reply, step)) return { kind: "left-to-person" };
  if (reply.reason === "cancelled") return { kind: "cancelled", stop: reply.detail };
  return {
    kind: "failed",
    reason: reply.reason === "timeout" ? "timeout" : "structural-mismatch",
    mutation: reply.mutation,
    stop: reply.reason === "submitted" ? "page-submitted" : reply.detail,
  };
}
