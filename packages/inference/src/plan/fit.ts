import {
  actionRoles,
  fillRoles,
  isCodeField,
  namesSecretAnswer,
  personalDataAutocompleteTokens,
  readsAsSignInPage,
  type LoginObservation,
  type ObservedCandidate,
  type SemanticSlot,
} from "@pateat/contracts";

const compatibleRoles: Record<SemanticSlot["kind"], readonly ObservedCandidate["role"][]> = {
  identifier: ["text", "email", "tel", "number"],
  secret: ["password"],
  hidden: ["password", "text", "tel"],
  "one-time-code": ["text", "tel", "number"],
};

/** True when a slot kind may be filled into an observed element role. */
export const slotFitsRole = (kind: SemanticSlot["kind"], role: ObservedCandidate["role"]) =>
  compatibleRoles[kind].includes(role);

/**
 * The Hidden fill rule of ADR 0013 as far as an observation shows it: a password input,
 * or a short numeric input (`type=tel`, or a text input with `inputmode=numeric`) whose
 * `maxlength` is 1 to 10. Observations omit lengths on number inputs, so a number input
 * is refused here although the executor would accept one.
 */
const hiddenAccepts = (candidate: ObservedCandidate) =>
  candidate.role === "password" ||
  ((candidate.role === "tel" || (candidate.role === "text" && candidate.inputMode === "numeric")) &&
    candidate.maxLength !== undefined &&
    candidate.maxLength <= 10);

/**
 * True when a slot may be filled into this element; registration passwords never qualify
 * here, though {@link slotAcceptsOn} takes a lone one on a sign-in form. A one-time code
 * goes only where the executor fills a TOTP code (ADR 0013).
 */
export const slotAccepts = (kind: SemanticSlot["kind"], candidate: ObservedCandidate) =>
  slotFitsRole(kind, candidate.role) &&
  candidate.autocomplete !== "new-password" &&
  (kind !== "hidden" || hiddenAccepts(candidate)) &&
  (kind !== "one-time-code" || isCodeField(candidate));

const personalData = new Set<string>(personalDataAutocompleteTokens);
/** Autocomplete values an identifier beside a lone `new-password` field may carry. */
const signInIdentifierHints = new Set<ObservedCandidate["autocomplete"]>([
  undefined,
  "off",
  "username",
  "email",
]);
/** Whether an element could hold a sign-in identifier next to a lone `new-password` field. */
export const signInIdentifier = (candidate: ObservedCandidate) =>
  slotAccepts("identifier", candidate) && signInIdentifierHints.has(candidate.autocomplete);

/**
 * Whether a password input marked `autocomplete="new-password"` may still take a
 * password, as on a sign-in form that marks its only password field so (owner decision,
 * 2026-10-12, ADR 0018). Read from the page alone; {@link validatePagePlan} also needs
 * the plan to fill an identifier beside it. All must hold:
 *
 * 1. It is the only password field of its form: no other input of the group is a
 *    password input or marked `current-password` or `new-password`, so there is no
 *    confirmation field.
 * 2. No input of its form carries a personal-data autocomplete token
 *    ({@link personalDataAutocompleteTokens}), which only a sign-up form asks for.
 * 3. No input of its form is marked `one-time-code`, as on a password-reset form.
 * 4. No input outside its form shows a sign-in, as the judge reads one
 *    (`createCompletionJudge`): a password input other than a `new-password` one, or an
 *    input marked `username`, `current-password` or `one-time-code`. On such a page that
 *    form signs in, and the lone field belongs to a sign-up form.
 * 5. Its form holds an input that can take an identifier and is marked `username`,
 *    `email`, `off` or nothing. The checks above already refuse every other token the
 *    observation carries today; this filter keeps any token added later out as well.
 *
 * Fields outside any form count as one form, as in plan validation.
 */
export function loneNewPassword(
  page: Pick<LoginObservation, "candidates">,
  candidate: ObservedCandidate,
): boolean {
  if (candidate.role !== "password" || candidate.autocomplete !== "new-password") return false;
  const others = page.candidates.filter((other) => other.id !== candidate.id);
  const form = others.filter((other) => other.group === candidate.group);
  return (
    !form.some(
      (other) =>
        other.role === "password" ||
        other.autocomplete === "current-password" ||
        other.autocomplete === "new-password",
    ) &&
    !form.some((other) => personalData.has(other.autocomplete ?? "")) &&
    !form.some((other) => other.autocomplete === "one-time-code") &&
    !others.some(
      (other) =>
        other.group !== candidate.group &&
        ((other.role === "password" && other.autocomplete !== "new-password") ||
          other.autocomplete === "username" ||
          other.autocomplete === "current-password" ||
          other.autocomplete === "one-time-code"),
    ) &&
    form.some(signInIdentifier)
  );
}

const secretTokens = new Set<ObservedCandidate["autocomplete"]>([
  "current-password",
  "new-password",
  "one-time-code",
]);

/**
 * The password input marked `new-password` that a page after the account's username may take
 * the password in (owner decision, 2026-12-25, ADR 0018): the page's only password input, with
 * nothing that belongs to a code or a software keyboard, on a page the extension read as a
 * sign-in page and names the words of (`signInPage`). The extension gives them only to the one
 * element to type in or choose from outside the site's own header and footer, which the
 * description does not tell from the page: another field here, as of a newsletter in the
 * footer, is one of those, unless it is in the input's own form or takes a password or a code.
 * Whether its button then only signs in is {@link signsInAlone}'s to say.
 */
export function signInPassword(
  page: Pick<LoginObservation, "candidates">,
): ObservedCandidate | undefined {
  const [field, ...more] = page.candidates.filter(({ signInPage }) => signInPage !== undefined);
  const others = page.candidates.filter(
    ({ id, role }) =>
      id !== field?.id &&
      ((fillRoles as readonly string[]).includes(role) ||
        role === "select" ||
        role === "radio-group"),
  );
  return field?.role === "password" &&
    more.length === 0 &&
    !others.some(
      (other) =>
        (field.group !== undefined && other.group === field.group) ||
        other.role === "password" ||
        secretTokens.has(other.autocomplete) ||
        other.split !== undefined ||
        other.characters !== undefined ||
        other.keypad !== undefined ||
        isCodeField(other),
    ) &&
    field.autocomplete === "new-password" &&
    field.keypad === undefined &&
    field.characters === undefined &&
    field.target.by !== "password-form-field"
    ? field
    : undefined;
}

/**
 * Whether `action` submits {@link signInPassword}'s input on a page that reads as a sign-in
 * page ({@link readsAsSignInPage}): a button of the input's form, by the page's title, what
 * it says of the input, with the heading nearest above it, and the other buttons of that form.
 * The description does not say which other headings, nor on a page without a form which
 * buttons, are those of the site's header or footer, which may offer to register: the
 * extension reads them on the page itself, before it sends the page and again before it types
 * and before it presses.
 */
export function signsInAlone(
  page: Pick<LoginObservation, "candidates" | "title">,
  field: ObservedCandidate,
  action: ObservedCandidate,
): boolean {
  const texts = (...values: (string | undefined)[]) =>
    values.filter((value) => value !== undefined);
  return (
    isActionRole(action.role) &&
    action.label !== undefined &&
    !action.overlaid &&
    action.group === field.group &&
    readsAsSignInPage({
      submit: action.label,
      title: page.title,
      headings: texts(field.signInPage?.heading),
      names: texts(field.label, field.placeholder),
      described: texts(field.description, field.signInPage?.field),
      near: [],
      buttons: page.candidates.flatMap(({ id, role, group, label }) =>
        isActionRole(role) && id !== action.id && group !== undefined && group === field.group
          ? texts(label)
          : [],
      ),
    })
  );
}

/**
 * The inputs of the split identifier `candidate` is the first part of (ADR 0089), in
 * order, when every part declares its `maxlength`; undefined for any other candidate.
 */
export function splitParts(
  page: Pick<LoginObservation, "candidates">,
  candidate: ObservedCandidate,
): ObservedCandidate[] | undefined {
  const split = candidate.split;
  if (split?.part !== 1) return undefined;
  const parts = page.candidates.filter((other) => other.split?.group === split.group);
  return parts.length === split.of && parts.every((other) => other.maxLength !== undefined)
    ? parts
    : undefined;
}

/**
 * Whether a slot may go into `candidate` as far as a split identifier goes (ADR 0089): an
 * identifier into the first part of a group, and nothing into its other parts.
 */
const splitAccepts = (
  page: Pick<LoginObservation, "candidates">,
  kind: SemanticSlot["kind"],
  candidate: ObservedCandidate,
) =>
  candidate.split === undefined ||
  (kind === "identifier" && splitParts(page, candidate) !== undefined);

/**
 * The inputs of the secret's chosen characters `candidate` is the first of (ADR 0091), in
 * order; undefined for any other candidate.
 */
export function characterMembers(
  page: Pick<LoginObservation, "candidates">,
  candidate: ObservedCandidate,
): ObservedCandidate[] | undefined {
  const characters = candidate.characters;
  if (characters?.member !== 1) return undefined;
  const members = page.candidates.filter((other) => other.characters?.group === characters.group);
  return members.length === characters.of ? members : undefined;
}

/**
 * {@link slotAccepts} on this page: a password or Hidden slot may also go into a lone
 * `new-password` field of a sign-in form ({@link loneNewPassword}). An input of a secret's
 * chosen characters (ADR 0091) takes only a password or Hidden slot, in its group's first
 * input alone, whatever its role, since the page rule already read it as such an input;
 * nothing goes into its other inputs. `afterUsername`: the page follows the one that took the
 * account's username (`advancesUsername`), so the password may also go into its
 * {@link signInPassword}.
 */
export const slotAcceptsOn = (
  page: Pick<LoginObservation, "candidates">,
  kind: SemanticSlot["kind"],
  candidate: ObservedCandidate,
  afterUsername = false,
) =>
  candidate.characters !== undefined
    ? (kind === "secret" || kind === "hidden") && characterMembers(page, candidate) !== undefined
    : splitAccepts(page, kind, candidate) &&
      (slotAccepts(kind, candidate) ||
        ((kind === "secret" || kind === "hidden") && loneNewPassword(page, candidate)) ||
        (afterUsername && kind === "secret" && signInPassword(page)?.id === candidate.id));

/**
 * Whether a Hidden slot may answer the secret question of a verification page: a text input
 * whose label, placeholder, name or id names such an answer (`namesSecretAnswer`), which
 * ADR 0013's Hidden rule refuses. The device types the value only while the page shows the
 * field's name as the question beside that input (ADR 0061), so a wrong pairing here fills
 * nothing.
 */
export const hiddenAnswers = (kind: SemanticSlot["kind"], candidate: ObservedCandidate) =>
  kind === "hidden" &&
  candidate.role === "text" &&
  candidate.split === undefined &&
  candidate.characters === undefined &&
  (candidate.autocomplete === undefined || candidate.autocomplete === "off") &&
  [
    candidate.label,
    candidate.placeholder,
    "value" in candidate.target ? candidate.target.value : undefined,
  ].some((text) => typeof text === "string" && namesSecretAnswer(text));

/** True when an observed element can carry the page action. */
export const isActionRole = (role: ObservedCandidate["role"]) =>
  (actionRoles as readonly string[]).includes(role);
