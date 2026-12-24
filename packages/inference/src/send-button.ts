import {
  isLoginTarget,
  namesPasskey,
  registersPasskey,
  sameLoginTarget,
  type LoginObservation,
  type LoginTarget,
} from "@pateat/contracts";
import type { ValidatedPagePlan } from "./plan/types";

/**
 * The button a generated start-page plan named as sending a sign-in code or link to the
 * account's address (ADR 0092, delivery 8), the `sent` route's press, kept only when it is
 * a button of the page located as a click step may be, the plan's first set types the
 * built-in `username` slot, it is none of the plan's fields, its account switch or the
 * passkey button, it names no passkey, and it is the plan's own action only when that set
 * types the username alone, as on a page that signs in by email only. Anything else is
 * dropped without failing the plan, as a passkey button is.
 */
export function sendButtonOf(
  observation: Pick<LoginObservation, "candidates">,
  plans: readonly ValidatedPagePlan[],
  candidateId: string | undefined,
  passkeyButton: string | undefined,
): { sendButton: string; sendTarget: LoginTarget } | undefined {
  const [primary] = plans;
  if (candidateId === undefined || !primary) return undefined;
  const button = observation.candidates.find((candidate) => candidate.id === candidateId);
  if (
    !button ||
    button.role !== "button" ||
    button.overlaid ||
    !isLoginTarget(button.target) ||
    namesPasskey(button) ||
    registersPasskey(button) ||
    !primary.fields.some((field) => field.slot === "username")
  )
    return undefined;
  const target = button.target;
  const same = (id: string | undefined) => {
    if (id === undefined) return false;
    const other = observation.candidates.find((candidate) => candidate.id === id);
    return id === button.id || (other !== undefined && sameLoginTarget(other.target, target));
  };
  const fields = plans.flatMap((plan) => plan.fields.map((field) => field.candidate));
  if (
    fields.some(same) ||
    plans.some((plan) => same(plan.accountSwitch)) ||
    same(passkeyButton) ||
    plans.slice(1).some((plan) => same(plan.action.candidate)) ||
    (same(primary.action.candidate) && !primary.fields.every((field) => field.slot === "username"))
  )
    return undefined;
  return { sendButton: button.id, sendTarget: target };
}
