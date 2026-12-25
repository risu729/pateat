import { loginOriginSchema, loginStepSchema } from "../login/targets";
import {
  observedText,
  unique,
  fillRoles,
  observedCandidateSchema,
  type ObservedCandidate,
  isCodeField,
} from "./candidate";
import { firstCodeField, soleJudgedInput } from "./code-fields";
import * as v from "valibot";

/** The header and navigation text of a signed-in page (ADR 0029), up to 1,000 characters. */
const observedHeaderText = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(1000),
  v.regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u),
);

const path = v.pipe(
  v.string(),
  v.check(
    (value) =>
      v.safeParse(loginStepSchema, {
        kind: "assert",
        path: value,
        target: { by: "id", value: "probe" },
        present: true,
      }).success,
    "Use an exact canonical path",
  ),
);

/**
 * The path segment every observation carries in place of one that may hold a session ID,
 * a tenant or account ID or another token (ADR 0029, extended to every page by ADR 0039),
 * such as Cloudflare's `/<account ID>/home`, sent as `/[id]/home`. Recipes are stored
 * under such a path, and the extension compares a live page with them through it.
 */
export const REDACTED_PATH_SEGMENT = "[id]";

/**
 * A page's sanitized description, with every rule of {@link loginObservationSchema} but the
 * one that it shows candidates or a list of accounts, and the one that it holds no radio
 * group. A payment page's top document whose card inputs are all in frames has neither
 * candidates nor accounts (ADR 0035 amendment of 2026-12-11): its card request lists the
 * frames instead (`cardFormRequestSchema`).
 */
export const pageObservationSchema = v.pipe(
  v.strictObject({
    version: v.literal(1),
    origin: loginOriginSchema,
    path,
    language: v.picklist(["ja", "en", "mixed"]),
    title: v.optional(observedText),
    headings: v.optional(v.pipe(v.array(observedText), v.maxLength(8))),
    /**
     * The visible text of a signed-in page's header and navigation, redacted as the rest
     * of that page, for the judge (ADR 0029); no other page carries it.
     */
    headerText: v.optional(observedHeaderText),
    /**
     * Up to three short texts a signed-in page shows near its first code field, redacted
     * as the rest of that page, for the judge to tell where the code comes from (ADR
     * 0027); no other page carries it, but one whose only input the judge may name a code
     * field carries a sentence that states that a code was sent (`codeSentStatement`).
     */
    nearCode: v.optional(v.pipe(v.array(observedText), v.minLength(1), v.maxLength(3))),
    /**
     * Up to three short texts a signed-in page without a code field shows near its
     * buttons, redacted as the rest of that page, for the judge to tell what a button
     * whose label says little starts (ADR 0027); no other page carries it, but one whose
     * first code field is a tel input only the judge may name, as it may be a phone
     * number's (ADR 0092 amendment of 2026-12-18), and a login page read for a sign-in
     * button that names no provider: the page's sentences about its buttons, wherever they
     * are (ADR 0085 amendment of 2026-12-25).
     */
    nearButtons: v.optional(v.pipe(v.array(observedText), v.minLength(1), v.maxLength(3))),
    // The extractor sets false when it dropped an element a recipe may need; such an
    // observation is rejected rather than relying on a model to guess the rest.
    // Text bounded to its length limit or redacted is not counted as dropped.
    complete: v.boolean(),
    candidates: v.pipe(v.array(observedCandidateSchema), v.maxLength(48)),
    /**
     * The entries of a list of accounts on a page without fields (ADR 0028), as their
     * redacted text, such as `Taro [email] Last used`. Only such a page may have no
     * candidates (`loginObservationSchema`; a payment page's top document that lists frames
     * is the other, `cardFormRequestSchema`): its other controls are context for judging it.
     */
    accounts: v.optional(v.pipe(v.array(observedText), v.minLength(1), v.maxLength(8))),
    /**
     * How many of the listed accounts are entries Pateat can click itself (ADR 0028); the
     * others are shown beside separate buttons, so only the list's `continue` or `other`
     * button leads on from them.
     */
    accountEntries: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(8))),
  }),
  v.check(
    (observation) =>
      observation.accountEntries === undefined ||
      (observation.accounts !== undefined &&
        observation.accountEntries <= observation.accounts.length),
    "Account entries need a list of accounts",
  ),
  v.check(
    (observation) =>
      observation.nearCode === undefined ||
      firstCodeField(observation) !== undefined ||
      soleJudgedInput(observation) !== undefined,
    "Text near a code field needs a code field",
  ),
  v.check(
    (observation) =>
      observation.nearButtons === undefined ||
      (!observation.candidates.some(isCodeField) &&
        observation.candidates.some((candidate) => candidate.role === "button")),
    "Text near buttons needs a button and no code field",
  ),
  v.check(
    (observation) => unique(observation.candidates.map((candidate) => candidate.id)),
    "Duplicate candidate IDs",
  ),
  v.check(
    (observation) => splitGroupsWhole(observation.candidates),
    "A split group needs each of its parts once, in order and in one form",
  ),
  v.check(
    (observation) => characterGroupsWhole(observation.candidates),
    "A chosen characters group needs each of its inputs once, in order, in one form and of one kind",
  ),
  v.check(
    (observation) =>
      unique(observation.candidates.map((candidate) => JSON.stringify(candidate.target))),
    "Duplicate candidate targets",
  ),
  v.check(
    (observation) =>
      observation.candidates.every(
        ({ minLength, maxLength }) =>
          minLength === undefined || maxLength === undefined || minLength <= maxLength,
      ),
    "minLength exceeds maxLength",
  ),
  v.check(
    (observation) =>
      observation.candidates.every(
        ({ role, maxLength, minLength }) =>
          (maxLength === undefined && minLength === undefined) ||
          (role !== "number" && (fillRoles as readonly string[]).includes(role)),
      ) &&
      observation.candidates.every(
        ({ role, inputMode, description }) =>
          (inputMode === undefined && description === undefined) ||
          (fillRoles as readonly string[]).includes(role),
      ),
    "Input constraints and descriptions apply only to fill roles; lengths not to number inputs",
  ),
  v.check(
    (observation) =>
      observation.candidates.every(
        ({ role, target }) => target.by !== "text" || role === "button" || role === "link",
      ),
    "Text locators apply only to buttons and links",
  ),
  v.check(
    (observation) =>
      observation.candidates.every(
        ({ role, target }) =>
          (target.by !== "autocomplete" &&
            target.by !== "label" &&
            target.by !== "password-form-name") ||
          (fillRoles as readonly string[]).includes(role),
      ),
    "Autocomplete, label and password-form name locators apply only to fields",
  ),
  // A signed-in page's description offers one for a button that may go on to the password
  // (ADR 0048 amendment of 2026-10-19), and a login page's for a login form's button that
  // nothing else names alone (ADR 0048 amendment of 2026-10-23), by its text within the
  // sign-in form after its accessible name (ADR 0072 amendment of 2026-11-17).
  v.check(
    (observation) =>
      observation.candidates.every(
        ({ role, target }) =>
          (target.by !== "accessible-name" && target.by !== "password-form-text") ||
          role === "button",
      ),
    "Accessible-name and password-form text locators apply only to buttons",
  ),
  v.check(
    (observation) =>
      observation.candidates.every(
        ({ role, target }) =>
          target.by !== "password-form-field" ||
          (target.value === "password"
            ? role === "password"
            : role === "text" || role === "email" || role === "tel"),
      ),
    "A password-form field locator applies only to a password field, or a text, email or tel one",
  ),
);

/**
 * Proposed sanitized pre-fill observation for inference. It carries structure and
 * bounded labels only: no values, hidden inputs, raw HTML, query strings or media.
 */
export const loginObservationSchema = v.pipe(
  pageObservationSchema,
  v.check(
    (observation) => observation.candidates.length > 0 || observation.accounts !== undefined,
    "An observation needs candidates or an account list",
  ),
  // Only a payment page's description holds a radio group (ADR 0035 amendment of
  // 2026-12-11): no recipe step or handler sets one.
  v.check(
    (observation) => observation.candidates.every((candidate) => candidate.role !== "radio-group"),
    "Only a payment page's description holds a radio group",
  ),
);

/**
 * Whether every split group of these candidates (ADR 0089) lists its parts 1 to `of` once
 * each, in page order, in one form (or all outside every form), each with the same `of`.
 */
function splitGroupsWhole(candidates: readonly ObservedCandidate[]): boolean {
  const groups = Map.groupBy(
    candidates.filter((candidate) => candidate.split !== undefined),
    (candidate) => candidate.split!.group,
  );
  return [...groups.values()].every(
    (parts) =>
      parts.length === parts[0]!.split!.of &&
      parts.every(
        (part, at) =>
          part.split!.part === at + 1 &&
          part.split!.of === parts.length &&
          part.group === parts[0]!.group,
      ),
  );
}

/**
 * Whether every chosen characters group of these candidates (ADR 0091) lists its inputs 1
 * to `of` once each, in page order, in one form (or all outside every form), each with
 * the same `of`, all selects or all inputs.
 */
function characterGroupsWhole(candidates: readonly ObservedCandidate[]): boolean {
  const groups = Map.groupBy(
    candidates.filter((candidate) => candidate.characters !== undefined),
    (candidate) => candidate.characters!.group,
  );
  return [...groups.values()].every(
    (members) =>
      members.length === members[0]!.characters!.of &&
      members.every(
        (member, at) =>
          member.characters!.member === at + 1 &&
          member.characters!.of === members.length &&
          member.group === members[0]!.group &&
          (member.role === "select") === (members[0]!.role === "select"),
      ),
  );
}

export type LoginObservation = v.InferOutput<typeof loginObservationSchema>;
