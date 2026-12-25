import {
  isStepTarget,
  targetValues,
  type LoginEntryRecipe,
  type LoginObservation,
} from "@pateat/contracts";
import type { GeneratedPageRejection } from "./types";

/**
 * Text the observation shows in place of an address, a masked value or a run of four or
 * more digits; a control holding one may be an account, which is never clicked as `other`
 * or `continue`.
 */
export const accountText = /\[(?:email|masked|number|account)\]|@|\d{4}/u;

/**
 * The locator a sign-in entry is pressed by: never `autocomplete`, `label` or
 * `accessible-name` (ADR 0031).
 */
export type EntryTarget = LoginEntryRecipe["entry"]["target"];
/**
 * The generation role's entry answer (ADR 0031): the candidate that opens sign-in to an
 * existing account on a page without a login form, and its locator.
 */
export type ValidatedEntry = { entry: string; target: EntryTarget };
export type EntryRejection = Extract<
  GeneratedPageRejection,
  "unknown-candidate" | "incompatible-role" | "account-text"
>;

/**
 * Checks the candidate an entry answer names (ADR 0031): a candidate of the page, a
 * `link` or a `button`, located by `id`, `name`, `test-id` or
 * `text`, and with no label or locator value that may name an account, by ADR 0028's
 * rule for the `other` button (`accountText`).
 */
export function validateEntry(
  observation: Pick<LoginObservation, "candidates">,
  candidateId: string,
): { ok: true; entry: ValidatedEntry } | { ok: false; reason: EntryRejection } {
  const candidate = observation.candidates.find((entry) => entry.id === candidateId);
  if (candidate === undefined) return { ok: false, reason: "unknown-candidate" };
  const { target } = candidate;
  if (
    (candidate.role !== "link" && candidate.role !== "button") ||
    !isStepTarget(target) ||
    target.by === "autocomplete" ||
    target.by === "label" ||
    target.by === "password-form-name"
  )
    return { ok: false, reason: "incompatible-role" };
  if (
    [candidate.label, ...targetValues(target)].some(
      (text) => text !== undefined && accountText.test(text),
    )
  )
    return { ok: false, reason: "account-text" };
  return { ok: true, entry: { entry: candidate.id, target } };
}

/**
 * An entry answer reduced to what the request log may keep of it once refused: the
 * candidate ID when the request holds it, otherwise `?` (as {@link redactGeneratedPage}).
 */
export const redactEntry = (
  observation: Pick<LoginObservation, "candidates">,
  candidateId: string,
) => ({
  decision: "entry" as const,
  entry: observation.candidates.some((candidate) => candidate.id === candidateId)
    ? candidateId
    : "?",
});
