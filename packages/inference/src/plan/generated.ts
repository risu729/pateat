import {
  fillRoles,
  headingPasskeyButton,
  isStepTarget,
  namesPasskey,
  registersPasskey,
  sameLoginTarget,
  type LoginObservation,
  type LoginTarget,
  type SemanticSlot,
} from "@pateat/contracts";
import { sendButtonOf } from "../send-button";
import { customSlotNames } from "./names";
import { actionPurpose, validatePagePlan } from "./page";
import type {
  GeneratedPagePlan,
  GeneratedPageRejection,
  PageAlternative,
  ValidatedGeneratedPage,
  ValidatedPagePlan,
} from "./types";

/**
 * A generated page plan reduced to what the request log may keep of it once the checks
 * refused it (ADR 0012): candidate and slot references the request holds stay and any
 * other becomes `?`. A string the model chose may quote the page or the user's field
 * names, which the plan itself must never carry.
 */
export function redactGeneratedPage(
  observation: Pick<LoginObservation, "candidates">,
  slots: readonly Pick<SemanticSlot, "id">[],
  draft: GeneratedPagePlan,
): GeneratedPagePlan {
  const candidates = new Set(observation.candidates.map((candidate) => candidate.id));
  const slotIds = new Set(slots.map((slot) => slot.id));
  const candidate = (id: string) => (candidates.has(id) ? id : "?");
  const set = ({ fields, action }: PageAlternative): PageAlternative => ({
    fields: fields.map((field) => ({
      slot: slotIds.has(field.slot) ? field.slot : "?",
      candidate: candidate(field.candidate),
    })),
    action: { candidate: candidate(action.candidate), purpose: action.purpose },
  });
  return {
    ...set(draft),
    ...(draft.accountSwitch === undefined ? {} : { accountSwitch: candidate(draft.accountSwitch) }),
    ...(draft.alternatives === undefined ? {} : { alternatives: draft.alternatives.map(set) }),
    ...(draft.passkeyButton === undefined ? {} : { passkeyButton: candidate(draft.passkeyButton) }),
    ...(draft.sendButton === undefined ? {} : { sendButton: candidate(draft.sendButton) }),
  };
}

/** At most 3 alternatives, so a password route has at most 4 variants (ADR 0027). */
export const MAX_PAGE_ALTERNATIVES = 3;

/**
 * The passkey sign-in button a generated plan named (ADR 0027), kept only when it is a
 * button of the page whose label or locator names a passkey or security key, that no set
 * fills or submits with, is not the account switch, and does not read as registering a
 * passkey. Anything else is dropped without failing the
 * plan, as the judge adds no handler for a button it cannot use.
 */
function passkeyButtonOf(
  observation: LoginObservation,
  plans: readonly ValidatedPagePlan[],
  candidateId: string | undefined,
): { passkeyButton: string; passkeyTarget: LoginTarget } | undefined {
  if (candidateId === undefined) return undefined;
  const button = observation.candidates.find((candidate) => candidate.id === candidateId);
  if (
    !button ||
    button.role !== "button" ||
    button.overlaid ||
    !isStepTarget(button.target) ||
    !namesPasskey(button) ||
    registersPasskey(button)
  )
    return undefined;
  const used = plans.flatMap((plan) => [
    ...plan.fields.map((field) => field.candidate),
    plan.action.candidate,
    ...(plan.accountSwitch === undefined ? [] : [plan.accountSwitch]),
  ]);
  // Compared by locator too, so two candidates with one locator are never both used.
  if (
    used.some((id) => {
      const other = observation.candidates.find((candidate) => candidate.id === id);
      return (
        id === button.id || (other !== undefined && sameLoginTarget(other.target, button.target))
      );
    })
  )
    return undefined;
  return { passkeyButton: button.id, passkeyTarget: button.target };
}

/**
 * Validates a generated page plan with its alternatives (ADR 0027). Custom-field slots are
 * named over all the sets ({@link customSlotNames}), so a requested slot keeps one recipe
 * slot name in every set and two never share one. Each set must pass
 * {@link validatePagePlan} on its own. Across the sets, an element is filled under one
 * recipe slot only, no set's slots repeat or are a subset of another's, no two sets fill
 * the same elements, every action submits, and the account switch is none of their
 * elements. An ambiguous mapping therefore abstains instead of becoming two variants.
 * Any failure refuses the whole plan, so a recipe never stores a set that was not checked.
 * A passkey button that fails its own checks is dropped instead (`passkeyButtonOf`).
 * A plan stored without alternatives (none answered, or dropped on another page) takes
 * its action's purpose from {@link actionPurpose}, not from the model.
 *
 * Only a start page keeps alternatives, a passkey button (ADR 0027) and a button that
 * sends a code or link (`sendButtonOf`, ADR 0092). On another page (`startPage` false) the
 * alternatives are still checked but dropped, as are those buttons, and the slots are
 * named from the first set alone, so a stored name never depends on a set that is not
 * stored. `carried` holds the names the owner's saved bindings give the request's
 * custom-field slots ({@link carriedSlotNames}). `afterUsername` says that the page follows
 * the one that took the account's username ({@link validatePagePlan}).
 */
export function validateGeneratedPage(
  observation: LoginObservation,
  slots: readonly SemanticSlot[],
  draft: GeneratedPagePlan,
  startPage = true,
  carried: ReadonlyMap<string, string> = new Map(),
  /** The page is a verification (ADR 0035), on which `validatePagePlan` takes more. */
  verification = false,
  afterUsername = false,
): { ok: true; plan: ValidatedGeneratedPage } | { ok: false; reason: GeneratedPageRejection } {
  if (slots.length === 0) {
    const button = observation.candidates.find(
      (candidate) => candidate.id === draft.action.candidate,
    );
    if (
      observation.accounts !== undefined ||
      observation.candidates.some((candidate) =>
        (fillRoles as readonly string[]).includes(candidate.role),
      ) ||
      draft.fields.length ||
      draft.alternatives?.length ||
      draft.accountSwitch !== undefined ||
      draft.action.purpose !== "submit" ||
      draft.passkeyButton !== button?.id ||
      !button ||
      button.role !== "button" ||
      button.overlaid ||
      !isStepTarget(button.target) ||
      !(namesPasskey(button) || headingPasskeyButton(button, observation.headings)) ||
      registersPasskey(button)
    )
      return { ok: false, reason: "empty-plan" };
    return {
      ok: true,
      plan: {
        fields: [],
        action: draft.action,
        passkeyButton: button.id,
        passkeyTarget: button.target,
        passkeyOnly: true,
        steps: [
          { kind: "click", path: observation.path, target: button.target, purpose: "submit" },
        ],
      },
    };
  }
  const { passkeyButton, sendButton, ...answered } = draft;
  // With alternatives every set submits, so only a lone set's purpose is read from the page.
  const sets = answered.alternatives?.length
    ? answered
    : {
        ...answered,
        action: {
          ...answered.action,
          purpose: actionPurpose(observation, slots, answered, answered.action.purpose),
        },
      };
  const validated = validateGeneratedSets(
    observation,
    slots,
    sets,
    startPage,
    carried,
    verification,
    afterUsername,
  );
  if (!validated.ok) return validated;
  if (!startPage) {
    const { alternatives: _alternatives, ...plan } = validated.plan;
    // Only the first set is stored, so its purpose is read from the page as a lone set's.
    const purpose = actionPurpose(observation, slots, plan, plan.action.purpose);
    return {
      ok: true,
      plan: {
        ...plan,
        action: { ...plan.action, purpose },
        steps: plan.steps.map((step) => (step.kind === "click" ? { ...step, purpose } : step)),
      },
    };
  }
  const kept = [validated.plan, ...(validated.plan.alternatives ?? [])];
  const passkey = passkeyButtonOf(observation, kept, passkeyButton);
  const send = sendButtonOf(observation, kept, sendButton, passkey?.passkeyButton);
  return { ok: true, plan: { ...validated.plan, ...passkey, ...send } };
}

function validateGeneratedSets(
  observation: LoginObservation,
  slots: readonly SemanticSlot[],
  draft: Omit<GeneratedPagePlan, "passkeyButton" | "sendButton">,
  startPage: boolean,
  carried: ReadonlyMap<string, string>,
  verification: boolean,
  afterUsername: boolean,
): { ok: true; plan: ValidatedGeneratedPage } | { ok: false; reason: GeneratedPageRejection } {
  const { alternatives = [], ...primaryDraft } = draft;
  const names = customSlotNames(
    observation,
    slots,
    startPage ? [primaryDraft, ...alternatives] : [primaryDraft],
    carried,
  );
  const primary = validatePagePlan(
    observation,
    slots,
    primaryDraft,
    names,
    verification,
    afterUsername,
  );
  if (!primary.ok || alternatives.length === 0) return primary;
  if (alternatives.length > MAX_PAGE_ALTERNATIVES)
    return { ok: false, reason: "too-many-variants" };
  const validated: ValidatedPagePlan[] = [];
  for (const alternative of alternatives) {
    const result = validatePagePlan(
      observation,
      slots,
      { fields: alternative.fields, action: alternative.action },
      names,
      verification,
      afterUsername,
    );
    if (!result.ok) return result;
    validated.push(result.plan);
  }
  const plans = [primary.plan, ...validated];
  // One recipe slot per element, over every set.
  const filledAs = new Map<string, string>();
  for (const field of plans.flatMap((plan) => plan.fields)) {
    const name = field.name ?? field.slot;
    if ((filledAs.get(field.candidate) ?? name) !== name)
      return { ok: false, reason: "inconsistent-candidate" };
    filledAs.set(field.candidate, name);
  }
  const filled = plans.map((plan) => new Set(plan.fields.map((field) => field.candidate)));
  if (
    filled.some((set, index) =>
      filled.some(
        (other, otherIndex) =>
          otherIndex !== index && set.size === other.size && [...set].every((c) => other.has(c)),
      ),
    )
  )
    return { ok: false, reason: "duplicate-variant" };
  const sets = plans.map((plan) => plan.fields.map((field) => field.slot));
  if (
    sets.some((set, index) =>
      sets.some(
        (other, otherIndex) => otherIndex !== index && set.every((slot) => other.includes(slot)),
      ),
    )
  )
    return { ok: false, reason: "duplicate-variant" };
  if (plans.some((plan) => plan.action.purpose !== "submit"))
    return { ok: false, reason: "variant-advance" };
  const accountSwitch = primary.plan.accountSwitch;
  if (
    accountSwitch !== undefined &&
    validated.some(
      (plan) =>
        plan.action.candidate === accountSwitch ||
        plan.fields.some((field) => field.candidate === accountSwitch),
    )
  )
    return { ok: false, reason: "duplicate-candidate" };
  return { ok: true, plan: { ...primary.plan, alternatives: validated } };
}
