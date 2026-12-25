import {
  fillRoles,
  isCodeField,
  isLoginTarget,
  isStepTarget,
  loginStepSchema,
  namesPasskey,
  registersPasskey,
  signsInWithPasskey,
  type LoginObservation,
  type ObservedCandidate,
  type SemanticSlot,
} from "@pateat/contracts";
import * as v from "valibot";
import {
  characterMembers,
  isActionRole,
  signInIdentifier,
  signInPassword,
  signsInAlone,
  slotAccepts,
  hiddenAnswers,
  slotAcceptsOn,
  splitParts,
} from "./fit";
import { customSlotNames } from "./names";
import type { PagePlan, PlanRejection, ValidatedPagePlan } from "./types";

/**
 * The form a button outside every form presses for: the one form the plan's fields share,
 * when that form holds the page's only password field and shows no button of its own, no
 * field outside every form is on the page, and the action names no passkey and comes
 * right after that form's last element in page order, with no other element between
 * them but a passkey sign-in button, so another button outside every form may follow it. Such a button
 * can only be one the extractor kept beside that password form (`besideDepth`), as Sakura
 * Internet's login button follows its form (2026-10-23) and LeetCode's "Sign In" button
 * follows its form, before a "Sign Up" button outside it too (2026-11-07). Undefined for
 * any other action, which presses for its own group.
 */
export function besideForm(
  page: Pick<LoginObservation, "candidates">,
  fields: readonly ObservedCandidate[],
  action: ObservedCandidate,
): string | undefined {
  if (action.group !== undefined || namesPasskey(action) || registersPasskey(action))
    return undefined;
  const groups = new Set(fields.map((field) => field.group));
  const [group] = groups;
  if (groups.size !== 1 || group === undefined) return undefined;
  const passwords = page.candidates.filter((candidate) => candidate.role === "password");
  if (passwords.length === 0 || passwords.some((password) => password.group !== group))
    return undefined;
  const at = page.candidates.findIndex((candidate) => candidate.id === action.id);
  // A passkey button is described wherever the page shows it (ADR 0027 amendment of
  // 2026-12-25), so one between the form and its button is no other button of the row.
  const formBefore =
    page.candidates
      .slice(0, at)
      .filter((candidate) => candidate.group === group || !signsInWithPasskey(candidate))
      .at(-1)?.group === group;
  const formAfter = page.candidates.slice(at + 1).some((candidate) => candidate.group === group);
  return !formBefore ||
    formAfter ||
    page.candidates.some(
      (candidate) =>
        (isActionRole(candidate.role) && candidate.group === group) ||
        (candidate.group === undefined &&
          (fillRoles as readonly string[]).includes(candidate.role)),
    )
    ? undefined
    : group;
}

/**
 * Local semantic validation shared by every role. Model output never reaches the
 * executor without passing these checks and the shared recipe step contract. Each
 * custom-field slot is filled under its name in `names`, by default the one
 * {@link customSlotNames} gives it on this plan alone. On a `verification` page a Hidden
 * slot may also answer a secret question ({@link hiddenAnswers}). `afterUsername`: the page
 * follows the one that took the account's username, so the password alone may go into its only
 * input marked `new-password` while the page reads as a sign-in page ({@link signsInAlone});
 * such steps are marked `signInPage` with the words the page says, which the extension
 * compares each time it reads the page again.
 */
export function validatePagePlan(
  observation: LoginObservation,
  slots: readonly SemanticSlot[],
  plan: PagePlan,
  names: ReadonlyMap<string, string> = customSlotNames(observation, slots, [plan]),
  verification = false,
  afterUsername = false,
): { ok: true; plan: ValidatedPagePlan } | { ok: false; reason: PlanRejection } {
  if (plan.fields.length === 0) return { ok: false, reason: "empty-plan" };
  // A link named by its path is only ever a signed-in marker (ADR 0029), and a button named
  // by its accessible name only a `password` handler's (ADR 0048) or the plan's click
  // (ADR 0048 amendment of 2026-10-23), never a field or the account switch.
  const candidates = new Map(
    observation.candidates.flatMap(({ target, ...candidate }) =>
      isLoginTarget(target) ? [[candidate.id, { ...candidate, target }] as const] : [],
    ),
  );
  const requested = new Map(slots.map((slot) => [slot.id, slot]));
  const usedSlots = new Set<string>();
  const usedCandidates = new Set<string>();
  for (const field of plan.fields) {
    const slot = requested.get(field.slot);
    if (slot === undefined) return { ok: false, reason: "unknown-slot" };
    const candidate = candidates.get(field.candidate);
    if (candidate === undefined) return { ok: false, reason: "unknown-candidate" };
    if (usedSlots.has(field.slot)) return { ok: false, reason: "duplicate-slot" };
    if (usedCandidates.has(field.candidate)) return { ok: false, reason: "duplicate-candidate" };
    if (
      !slotAcceptsOn(observation, slot.kind, candidate, afterUsername) &&
      !(verification && hiddenAnswers(slot.kind, candidate))
    )
      return { ok: false, reason: "incompatible-role" };
    usedSlots.add(field.slot);
    usedCandidates.add(field.candidate);
  }
  // A custom-field slot is stored under the name the page gives it, so no path copies the
  // vault's field names into the recipe (ADR 0027); a page's label may still read the same.
  const nameOf = (slot: string) =>
    requested.get(slot)!.fieldName === undefined ? undefined : names.get(slot);
  const action = candidates.get(plan.action.candidate);
  if (action === undefined) return { ok: false, reason: "unknown-candidate" };
  // The plan's last field as the action submits its form as pressing Enter there does, for
  // a form that shows no button to press (ADR 0064): only a field inside a form, never a
  // code.
  // For an identifier split over several inputs (ADR 0089), Enter is pressed in its last
  // part, which the model may name as the action as well as the first.
  const lastField = candidates.get(plan.fields.at(-1)!.candidate)!;
  const lastPart = splitParts(observation, lastField)?.at(-1);
  const pressed = lastPart === undefined ? undefined : candidates.get(lastPart.id);
  const submitsForm =
    (lastField.id === action.id || pressed?.id === action.id) &&
    action.group !== undefined &&
    !isCodeField(action);
  if (usedCandidates.has(action.id) && !submitsForm)
    return { ok: false, reason: "duplicate-candidate" };
  if (!submitsForm && !isActionRole(action.role)) return { ok: false, reason: "incompatible-role" };
  // A click layer is pressed only while it shows its label (ADR 0090).
  if (
    action.overlaid &&
    (action.label === undefined || !isStepTarget(action.target) || action.target.by === "text")
  )
    return { ok: false, reason: "incompatible-role" };
  // One plan must stay within a single form: every filled element and the action share
  // one group, or none has a group. A grouped field with an ungrouped action fails closed,
  // unless the action is the button beside a form without one of its own (`besideForm`).
  const filledCandidates = plan.fields.map((field) => candidates.get(field.candidate)!);
  const groups = new Set([...filledCandidates, action].map((candidate) => candidate.group));
  if (groups.size > 1 && besideForm(observation, filledCandidates, action) === undefined)
    return { ok: false, reason: "mixed-groups" };
  // A field located by its sign-in form is found while the form's own buttons say the same,
  // so the button that acts must be one of them: neither one beside the form nor Enter, which
  // is for a form that shows none (ADR 0037 amendment of 2026-12-25).
  if (
    filledCandidates.some(
      ({ target, group }) =>
        target.by === "password-form-field" && (submitsForm || group !== action.group),
    )
  )
    return { ok: false, reason: "incompatible-role" };
  // On the page after the account's username, its only field may be marked `new-password`.
  const signInField = afterUsername ? signInPassword(observation) : undefined;
  const signInPage =
    signInField?.signInPage !== undefined &&
    !submitsForm &&
    plan.action.purpose === "submit" &&
    plan.fields.length === 1 &&
    plan.fields[0]!.slot === "password" &&
    plan.fields[0]!.candidate === signInField.id &&
    signsInAlone(observation, signInField, action) &&
    signInField.signInPage;
  // Elsewhere a secret in a lone `new-password` field needs the plan to fill an identifier
  // of the same form there, so a form that asks for a new password alone is never signed up
  // with.
  if (
    !signInPage &&
    plan.fields.some((field) => {
      const candidate = candidates.get(field.candidate)!;
      return (
        candidate.characters === undefined &&
        candidate.autocomplete === "new-password" &&
        !slotAccepts(requested.get(field.slot)!.kind, candidate)
      );
    }) &&
    !plan.fields.some(
      (field) =>
        requested.get(field.slot)!.kind === "identifier" &&
        signInIdentifier(candidates.get(field.candidate)!),
    )
  )
    return { ok: false, reason: "lone-new-password" };
  // The switch is clicked instead of signing in: a button or link the plan does not use.
  const accountSwitch =
    plan.accountSwitch === undefined ? undefined : candidates.get(plan.accountSwitch);
  if (plan.accountSwitch !== undefined) {
    if (accountSwitch === undefined) return { ok: false, reason: "unknown-candidate" };
    if (usedCandidates.has(accountSwitch.id) || accountSwitch.id === action.id)
      return { ok: false, reason: "duplicate-candidate" };
    if (
      (!isActionRole(accountSwitch.role) && accountSwitch.role !== "link") ||
      accountSwitch.overlaid ||
      !isStepTarget(accountSwitch.target)
    )
      return { ok: false, reason: "incompatible-role" };
  }

  const steps = v.parse(v.array(loginStepSchema), [
    {
      kind: "fill",
      path: observation.path,
      fields: plan.fields.map((field) => {
        const candidate = candidates.get(field.candidate)!;
        const { target, keypad } = candidate;
        // An identifier split over several inputs names its first input and each part's
        // length (ADR 0089), both from the observation.
        const split = splitParts(observation, candidate)?.map((part) => part.maxLength!);
        // A secret's chosen characters name the first input and how many there are (ADR
        // 0091), from the observation; the positions are read on the page at fill time.
        const characters = characterMembers(observation, candidate)?.length;
        // A field on the page's software keyboard is entered there (ADR 0067): the
        // keypad comes from the observation, never from the model.
        return {
          slot: nameOf(field.slot) ?? field.slot,
          target,
          ...(keypad ? { keypad } : {}),
          ...(split ? { split } : {}),
          ...(characters ? { characters } : {}),
        };
      }),
      ...(signInPage ? { signInPage } : {}),
    },
    {
      kind: "click",
      path: observation.path,
      target: submitsForm && pressed ? pressed.target : action.target,
      purpose: plan.action.purpose,
      ...(submitsForm ? { press: "enter" } : {}),
      ...(action.overlaid ? { shows: action.label } : {}),
      ...(signInPage ? { signInPage } : {}),
    },
  ]);
  return {
    ok: true,
    plan: {
      fields: plan.fields.map((field) => {
        const name = nameOf(field.slot);
        return { slot: field.slot, candidate: field.candidate, ...(name ? { name } : {}) };
      }),
      action: { candidate: plan.action.candidate, purpose: plan.action.purpose },
      ...(accountSwitch
        ? { accountSwitch: accountSwitch.id, switchTarget: accountSwitch.target }
        : {}),
      steps,
    },
  };
}

/**
 * The purpose of a plan's action, read from the page instead of taken from the model
 * (owner, 2026-10-22, #834): a click after only identifiers advances unless its form (or,
 * for an action outside any form, the form it presses for, {@link besideForm}, else every
 * input outside one) also shows a password or code
 * input the plan leaves empty, which the click would then submit; any other click submits. A plan that names an unknown slot or candidate keeps `fallback`, for
 * {@link validatePagePlan} to refuse.
 */
export function actionPurpose(
  observation: LoginObservation,
  slots: readonly SemanticSlot[],
  plan: Pick<PagePlan, "fields"> & { action: { candidate: string } },
  fallback: PagePlan["action"]["purpose"],
): PagePlan["action"]["purpose"] {
  const action = observation.candidates.find((candidate) => candidate.id === plan.action.candidate);
  const kinds = plan.fields.map((field) => slots.find((slot) => slot.id === field.slot)?.kind);
  if (action === undefined || kinds.includes(undefined)) return fallback;
  if (kinds.some((kind) => kind !== "identifier")) return "submit";
  const filled = new Set(plan.fields.map((field) => field.candidate));
  const fields = observation.candidates.filter((candidate) => filled.has(candidate.id));
  const group = besideForm(observation, fields, action) ?? action.group;
  return observation.candidates.some(
    (candidate) =>
      candidate.group === group &&
      !filled.has(candidate.id) &&
      (candidate.role === "password" ||
        ((fillRoles as readonly string[]).includes(candidate.role) && isCodeField(candidate))),
  )
    ? "submit"
    : "advance";
}
