import { observedAutocompleteTokens, observedInputModes } from "../login/autocomplete-tokens";
import { CHARACTER_MEMBERS } from "../login/characters";
import { SPLIT_PART_LENGTH, SPLIT_PARTS } from "../login/split";
import {
  loginKeypadTargetSchema,
  loginMarkerTargetSchema,
  signInWordsSchema,
} from "../login/targets";
import * as v from "valibot";

export const identifier = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(64),
  v.regex(/^[a-zA-Z0-9_.:-]+$/),
);

// Observed text is untrusted page content. Bound it and forbid control, format
// (including bidirectional overrides) and line/paragraph separator characters;
// redacting private label text is the extractor's responsibility.
export const observedText = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(120),
  v.regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u),
);

/** One observed text, as a candidate's label or a heading is. */
export { observedText as observedTextSchema };

export const unique = (values: string[]) => new Set(values).size === values.length;

/**
 * Element roles an observation may describe. Fill roles accept a slot value; action
 * roles are clicked. Links and checkboxes are context (a reset or sign-up link), except
 * that a recipe's account switch may be a link. A `select` (a single-choice `<select>`,
 * described only on a judged page, without its options) is only ever a split birth date's
 * or card expiry date's part (ADR 0061) or a card's brand. A `radio-group` (the native
 * radio buttons of one `name` in one form, described without their choices and located by
 * that `name`) is only on a payment page's description and only ever a card's brand (ADR
 * 0035 amendment of 2026-12-11).
 */
export const fillRoles = ["text", "email", "tel", "number", "password"] as const;

export const actionRoles = ["button"] as const;

export const candidateRoleSchema = v.picklist([
  ...fillRoles,
  ...actionRoles,
  "link",
  "checkbox",
  "select",
  "radio-group",
]);

/**
 * How many inputs a code split into one input per digit has: 6 to 8 for an authenticator
 * app's code (ADR 0027), and from 4 for one sent to the person, as APA Hotel's SMS code of
 * 4 (ADR 0027 amendment of 2026-12-24).
 */
export const SPLIT_CODE_LENGTH = { sent: 4, totp: 6, max: 8 } as const;

export const textLength = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1024));

/** One allowlisted, value-free page element. The ID is local to this observation. */
export const observedCandidateSchema = v.pipe(
  v.strictObject({
    id: identifier,
    role: candidateRoleSchema,
    // A link may be named by its path (`href`) on a signed-in page, as a marker only, and a
    // button by its accessible name there, as a `password` handler's button only.
    target: loginMarkerTargetSchema,
    label: v.optional(observedText),
    placeholder: v.optional(observedText),
    // Text the page ties to a fill-role field with `aria-describedby`, such as a hint that
    // the field takes three digits; left out when it repeats the label.
    description: v.optional(observedText),
    autocomplete: v.optional(v.picklist([...observedAutocompleteTokens, "off"])),
    group: v.optional(identifier),
    // Page-declared input constraints. Lengths are UTF-16 code units, as HTML counts them.
    // The extractor omits a length outside 1-1024 (0, absent or effectively unbounded
    // values such as 524288), omits minlength when it exceeds maxlength, and omits
    // lengths on number inputs, where browsers ignore them, so one odd attribute never
    // rejects the whole observation. Constraints appear only on fill roles. `pattern` is deliberately absent:
    // evaluating a page-supplied expression locally could hang the caller.
    maxLength: v.optional(textLength),
    minLength: v.optional(textLength),
    inputMode: v.optional(v.picklist(observedInputModes)),
    // A read-only fill-role field that takes its characters from the page's software
    // keyboard, located by its container (ADR 0067). The keys and their labels
    // are never described.
    keypad: v.optional(loginKeypadTargetSchema),
    // A click layer named by the text laid over it (ADR 0090): a button whose `label` is
    // that text, which only a plan's action may be.
    overlaid: v.optional(v.literal(true)),
    // A native submit button of the code field's form at opacity 0, pressed through the
    // drawing that shows its label (ADR 0092 amendment of 2026-12-25), on a judged page's
    // description only: a code's submit button and nothing else.
    transparent: v.optional(v.literal(true)),
    // One part of an identifier split over several inputs (ADR 0089), on a login page's
    // description only: the group, this input's place in it from 1 and how many inputs it
    // has. The inputs stay candidates of their own.
    split: v.optional(
      v.strictObject({
        group: identifier,
        part: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(SPLIT_PARTS.max)),
        of: v.pipe(
          v.number(),
          v.integer(),
          v.minValue(SPLIT_PARTS.min),
          v.maxValue(SPLIT_PARTS.max),
        ),
      }),
    ),
    // How many inputs the code has that is split into one input per digit from this one on
    // (ADR 0027 amendment of 2026-12-24), on a judged page's description only and only when
    // nothing names some of the others alone, or when the boxes may hold letters (amendment
    // of 2026-12-25), which are then left out: the code goes into them by their place in the
    // form.
    digits: v.optional(
      v.pipe(
        v.number(),
        v.integer(),
        v.minValue(SPLIT_CODE_LENGTH.sent),
        v.maxValue(SPLIT_CODE_LENGTH.max),
      ),
    ),
    // One input or select of a secret's chosen characters (ADR 0091), on a login page's
    // description only: the group, this input's place in it from 1 and how many inputs it
    // has. The position the page names next to it is never sent: it changes on every
    // visit. The inputs stay candidates of their own.
    characters: v.optional(
      v.strictObject({
        group: identifier,
        member: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(CHARACTER_MEMBERS.max)),
        of: v.pipe(
          v.number(),
          v.integer(),
          v.minValue(CHARACTER_MEMBERS.min),
          v.maxValue(CHARACTER_MEMBERS.max),
        ),
      }),
    ),
    // On a login page's description only: this password input marked `new-password` is the
    // page's only field and the page reads as a sign-in page, saying these words (ADR 0018
    // amendment of 2026-12-25). They are stored with the steps, never sent to a model.
    signInPage: v.optional(signInWordsSchema),
  }),
  v.check(
    (candidate) =>
      candidate.signInPage === undefined ||
      (candidate.role === "password" && candidate.autocomplete === "new-password"),
    "Only a password input for a new password carries its sign-in page's words",
  ),
  v.check(
    (candidate) =>
      candidate.keypad === undefined || (fillRoles as readonly string[]).includes(candidate.role),
    "Only a fill-role field has a keypad",
  ),
  v.check(
    (candidate) =>
      candidate.characters === undefined ||
      ((((candidate.role === "password" || candidate.role === "tel") &&
        candidate.maxLength === 1) ||
        (candidate.role === "select" && candidate.maxLength === undefined)) &&
        candidate.keypad === undefined &&
        candidate.split === undefined &&
        candidate.autocomplete !== "one-time-code" &&
        candidate.characters.member <= candidate.characters.of &&
        ["id", "name", "test-id", "data-test"].includes(candidate.target.by)),
    "A chosen character is a password or tel input of 1 character or a select, located by an attribute",
  ),
  v.check(
    (candidate) =>
      candidate.split === undefined ||
      ((candidate.role === "text" || candidate.role === "tel") &&
        candidate.keypad === undefined &&
        candidate.split.part <= candidate.split.of &&
        candidate.maxLength !== undefined &&
        candidate.maxLength >= SPLIT_PART_LENGTH.min &&
        candidate.maxLength <= SPLIT_PART_LENGTH.max),
    "A split part is a text or tel field of 2 to 8 characters",
  ),
  v.check(
    (candidate) =>
      candidate.digits === undefined ||
      ((fillRoles as readonly string[]).includes(candidate.role) &&
        (candidate.maxLength === 1 ||
          (candidate.maxLength === undefined && candidate.digits >= SPLIT_CODE_LENGTH.totp)) &&
        candidate.keypad === undefined &&
        candidate.split === undefined &&
        candidate.characters === undefined),
    "The first input of a split code takes one character, or shows no length from 6 inputs on",
  ),
  v.check(
    (candidate) =>
      candidate.target.by !== "code-boxes" || `${candidate.digits}` === candidate.target.value,
    "A field located as a split code's boxes counts them",
  ),
  v.check(
    (candidate) =>
      candidate.overlaid === undefined ||
      (candidate.role === "button" && candidate.label !== undefined),
    "A click layer is a button with a label",
  ),
  v.check(
    (candidate) =>
      candidate.transparent === undefined ||
      (candidate.role === "button" &&
        candidate.label !== undefined &&
        candidate.overlaid === undefined),
    "A transparent button is a button with a label",
  ),
  // A radio group's `name` locator matches each of its radio buttons, so the code that
  // fills one must take the button it chooses among them and never ask for a single match.
  v.check(
    (candidate) =>
      candidate.role !== "radio-group" ||
      (candidate.target.by === "name" &&
        !("within" in candidate.target && candidate.target.within) &&
        candidate.autocomplete === undefined &&
        candidate.placeholder === undefined &&
        candidate.maxLength === undefined &&
        candidate.minLength === undefined &&
        candidate.split === undefined),
    "A radio group is located by its radio buttons' name alone and carries no autocomplete, placeholder, length or split",
  ),
);

export type ObservedCandidate = v.InferOutput<typeof observedCandidateSchema>;

/**
 * Whether the executor would fill a TOTP code into this element (ADR 0013, the extension's
 * `acceptsSecret`): a fill-role input with `autocomplete="one-time-code"`, or a numeric,
 * tel or number input whose `maxlength` is 1 to 10. Observations omit lengths on number
 * inputs, so a number input counts only with the autocomplete hint. The first box of a split
 * code that says how many there are (`digits`) is one whatever it takes, as Steam's plain
 * text boxes (ADR 0027 amendment of 2026-12-25). A select is never one,
 * whatever its `autocomplete` says, since no code is chosen from a list. A part of an
 * identifier split over several inputs (`split`, ADR 0089) is never one either, whatever
 * its type, as that rule is kept apart from a code's (owner, 2026-11-21), nor is an input of
 * a secret's chosen characters (`characters`, ADR 0091).
 */
export function isCodeField(candidate: ObservedCandidate): boolean {
  if (!(fillRoles as readonly string[]).includes(candidate.role)) return false;
  if (candidate.split !== undefined || candidate.characters !== undefined) return false;
  return (
    candidate.autocomplete === "one-time-code" ||
    candidate.digits !== undefined ||
    ((candidate.inputMode === "numeric" ||
      candidate.role === "tel" ||
      candidate.role === "number") &&
      candidate.maxLength !== undefined &&
      candidate.maxLength >= 1 &&
      candidate.maxLength <= 10)
  );
}
