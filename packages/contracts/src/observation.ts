import { observedAutocompleteTokens, observedInputModes } from "./login/autocomplete-tokens";
import { CHARACTER_MEMBERS } from "./login/characters";
import { detailLength } from "./login/details";
import { SPLIT_PART_LENGTH, SPLIT_PARTS } from "./login/split";
import {
  loginKeypadTargetSchema,
  loginMarkerTargetSchema,
  loginOriginSchema,
  loginStepSchema,
  sameLoginTarget,
  type LoginMarkerTarget,
} from "./login/targets";
import {
  recipeSlotIdSchema,
  type DatePart,
  type DetailFormat,
  type DetailPartFormat,
  type LoginDetail,
} from "./settings";
import * as v from "valibot";

const identifier = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(64),
  v.regex(/^[a-zA-Z0-9_.:-]+$/),
);
// Observed text is untrusted page content. Bound it and forbid control, format
// (including bidirectional overrides) and line/paragraph separator characters;
// redacting private label text is the extractor's responsibility.
const observedText = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(120),
  v.regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u),
);
/** One observed text, as a candidate's label or a heading is. */
export { observedText as observedTextSchema };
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
const unique = (values: string[]) => new Set(values).size === values.length;

/**
 * The path segment every observation carries in place of one that may hold a session ID,
 * a tenant or account ID or another token (ADR 0029, extended to every page by ADR 0039),
 * such as Cloudflare's `/<account ID>/home`, sent as `/[id]/home`. Recipes are stored
 * under such a path, and the extension compares a live page with them through it.
 */
export const REDACTED_PATH_SEGMENT = "[id]";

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

const textLength = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1024));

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
    // nothing names some of the others alone, which are then left out: the code goes into
    // them by their place in the form.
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
  }),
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
        candidate.maxLength === 1 &&
        candidate.keypad === undefined &&
        candidate.split === undefined &&
        candidate.characters === undefined),
    "The first input of a split code takes one character",
  ),
  v.check(
    (candidate) =>
      candidate.overlaid === undefined ||
      (candidate.role === "button" && candidate.label !== undefined),
    "A click layer is a button with a label",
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
     * 0027); no other page carries it.
     */
    nearCode: v.optional(v.pipe(v.array(observedText), v.minLength(1), v.maxLength(3))),
    /**
     * Up to three short texts a signed-in page without a code field shows near its
     * buttons, redacted as the rest of that page, for the judge to tell what a button
     * whose label says little starts (ADR 0027); no other page carries it, but one whose
     * first code field is a tel input only the judge may name, as it may be a phone
     * number's (ADR 0092 amendment of 2026-12-18).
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
      observation.nearCode === undefined || firstCodeField(observation) !== undefined,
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

/** Character classes of a value shape, in their canonical order. */
export const valueCharacterClasses = [
  "ascii-digit",
  "ascii-letter",
  "ascii-symbol",
  "fullwidth",
  "space",
  "other",
] as const;

/**
 * Coarse shape of a visible identifier value (ADR 0010): its UTF-16 length, the
 * character classes it contains in canonical order, and whether it is email-shaped.
 * It never carries characters or their positions.
 */
export const valueShapeSchema = v.strictObject({
  length: textLength,
  classes: v.pipe(
    v.array(v.picklist(valueCharacterClasses)),
    v.minLength(1),
    v.check(
      (classes) =>
        classes.every(
          (entry, index) =>
            index === 0 ||
            valueCharacterClasses.indexOf(entry) >
              valueCharacterClasses.indexOf(classes[index - 1]!),
        ),
      "Use unique classes in canonical order",
    ),
  ),
  email: v.boolean(),
});

const fieldCount = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1000));

/**
 * A semantic slot the caller wants mapped. Values and account bindings are never part of
 * the model's input; the service matches a slot to the owner's saved bindings only to
 * keep their slot names (ADR 0027). `fieldName` is the user's name for an allowed vault
 * field, with `fieldPosition` among the item's custom fields of that name when several
 * share it (ADR 0013, ADR 0027). `hidden` is a Bitwarden Hidden custom field, filled
 * under the Hidden rule of ADR 0013. `valueShape` is allowed only on identifier slots
 * backed by a visible value (ADR 0010), so never on secret, hidden or one-time-code slots.
 */
export const semanticSlotSchema = v.pipe(
  v.strictObject({
    id: identifier,
    kind: v.picklist(["identifier", "secret", "hidden", "one-time-code"]),
    description: observedText,
    fieldName: v.optional(observedText),
    fieldPosition: v.optional(
      v.strictObject({ position: fieldCount, count: v.pipe(fieldCount, v.minValue(2)) }),
    ),
    valueShape: v.optional(valueShapeSchema),
  }),
  v.check(
    (slot) => slot.valueShape === undefined || slot.kind === "identifier",
    "Only identifier slots may carry a value shape",
  ),
  v.check(
    (slot) =>
      slot.fieldPosition === undefined ||
      (slot.fieldName !== undefined && slot.fieldPosition.position <= slot.fieldPosition.count),
    "A field position needs a field name and must be within its count",
  ),
);
export const semanticSlotsSchema = v.pipe(
  v.array(semanticSlotSchema),
  v.minLength(1),
  v.maxLength(20),
  v.check((slots) => unique(slots.map((slot) => slot.id)), "Duplicate slots"),
  v.check(
    (slots) =>
      unique(
        slots.flatMap(({ fieldName, fieldPosition }) =>
          fieldName === undefined
            ? []
            : [JSON.stringify([fieldName, fieldPosition?.position, fieldPosition?.count])],
        ),
      ),
    "Duplicate vault fields",
  ),
);

/** Slot IDs a custom-field slot may not take, in any case: the built-in slots keep theirs. */
export const reservedSlotIds = ["username", "password", "totp"] as const;
/**
 * The recipe slot ID of a custom-field slot (ADR 0027): any recipe slot ID other than a
 * built-in slot's, compared without case.
 */
export const customSlotIdSchema = v.pipe(
  recipeSlotIdSchema,
  v.check(
    (value) => !(reservedSlotIds as readonly string[]).includes(value.toLowerCase()),
    "Use a slot ID other than a built-in slot",
  ),
);

export type LoginObservation = v.InferOutput<typeof loginObservationSchema>;
export type ObservedCandidate = v.InferOutput<typeof observedCandidateSchema>;
export type SemanticSlot = v.InferOutput<typeof semanticSlotSchema>;
export type ValueShape = v.InferOutput<typeof valueShapeSchema>;

/**
 * Slot meanings the extension sends for generation, one per built-in vault login field.
 * The real-page corpus sends the same ones, so its benchmark matches production.
 */
export const builtInLoginSlots = {
  username: {
    id: "username",
    kind: "identifier",
    description: "account username, email address or login ID",
  },
  password: { id: "password", kind: "secret", description: "account password" },
  totp: { id: "totp", kind: "one-time-code", description: "one-time authentication code" },
} as const satisfies Record<string, SemanticSlot>;

/**
 * Descriptions of custom-field slots by kind (ADR 0027). The field name carries the
 * meaning, so the description only says where the value comes from. The real-page corpus
 * sends the same ones.
 */
export const customFieldSlotDescriptions = {
  identifier: "value of the user's vault field named in fieldName",
  secret: "secret value of the user's vault field named in fieldName",
  hidden: "concealed value of the user's vault field named in fieldName, such as a PIN",
  "one-time-code": "one-time code from the user's vault field named in fieldName",
} as const satisfies Record<SemanticSlot["kind"], string>;

/**
 * Whether the executor would fill a TOTP code into this element (ADR 0013, the extension's
 * `acceptsSecret`): a fill-role input with `autocomplete="one-time-code"`, or a numeric,
 * tel or number input whose `maxlength` is 1 to 10. Observations omit lengths on number
 * inputs, so a number input counts only with the autocomplete hint. A select is never one,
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
    ((candidate.inputMode === "numeric" ||
      candidate.role === "tel" ||
      candidate.role === "number") &&
      candidate.maxLength !== undefined &&
      candidate.maxLength >= 1 &&
      candidate.maxLength <= 10)
  );
}

/**
 * The inputs of a code split into one input per digit that `field` is one of (ADR 0027,
 * owner decision 2026-10-12 19:21 UTC), in page order, when each has an attribute or
 * visible-name locator: every fill-role input of its form that {@link isCodeField} accepts,
 * when each takes one character (`maxlength` 1) and there are 4 to 8, counting those the
 * first says the description leaves out (`digits`; {@link splitCodeLength}); or every
 * fill-role input of its form, 6 to 8, when the first declares no `maxlength` and each is an
 * `unmarkedDigit` (ADR 0027 amendment of 2026-11-07, as Epic Games' six inputs are, and
 * Notion's of 2026-11-04; amendment of 2026-12-11: the first need not be marked
 * `one-time-code`, as on SNAR, where none is). Undefined for any other field.
 */
export function splitCodeInputs(
  page: Pick<LoginObservation, "candidates">,
  field: ObservedCandidate,
): ObservedCandidate[] | undefined {
  const located = (inputs: ObservedCandidate[], min: number) =>
    splitCodeLength(inputs) >= min &&
    splitCodeLength(inputs) <= SPLIT_CODE_LENGTH.max &&
    inputs.includes(field) &&
    inputs.every((input) => input.target.by !== "text");
  // An input of a secret's chosen characters is no digit of a code (ADR 0091).
  const typed = page.candidates.filter(
    (candidate) =>
      candidate.group === field.group &&
      (fillRoles as readonly string[]).includes(candidate.role) &&
      candidate.characters === undefined,
  );
  const inputs = typed.filter((candidate) => isCodeField(candidate));
  if (
    located(inputs, SPLIT_CODE_LENGTH.sent) &&
    inputs.every((input, at) => input.maxLength === 1 && (at === 0 || input.digits === undefined))
  )
    return inputs;
  // A code split into inputs that declare no `maxlength`, as the extension's
  // `splitCodeInputs` reads it (ADR 0027 amendments of 2026-11-04, 2026-11-07 and
  // 2026-12-11): every fill-role input of the form, the first without a `maxlength`,
  // whether or not it is marked `one-time-code`.
  const first = typed[0];
  return first !== undefined &&
    first.maxLength === undefined &&
    located(typed, SPLIT_CODE_LENGTH.totp) &&
    typed.every(unmarkedDigit)
    ? typed
    : undefined;
}

/**
 * How many inputs a split code has, from those of it the page describes in page order: as
 * many, or as many as its first says when nothing names some of them alone (`digits`).
 */
export const splitCodeLength = (inputs: readonly ObservedCandidate[]): number =>
  Math.max(inputs.length, inputs[0]?.digits ?? 0);

/**
 * The page's first code field: the first input {@link isCodeField} accepts, or else the
 * first input of a code split into one input per digit ({@link splitCodeInputs}), as
 * SNAR's six `inputmode="numeric"` inputs without `maxlength` or `autocomplete` are (ADR
 * 0027 amendment of 2026-12-11): its texts tell where the code comes from, as a single
 * code field's do. Else the page's only tel input the judge may name a code field
 * ({@link judgedCodeInput}), whatever text inputs it shows, as Zenn's
 * `<input type="tel" placeholder="1234-5678">` (ADR 0092 amendment of 2026-12-18): its
 * texts are carried too, while a text input's are not, as a page's only text input is as
 * often a search box. Undefined on a page with none of these.
 */
export function firstCodeField(page: {
  candidates: ObservedCandidate[];
}): ObservedCandidate | undefined {
  const tels = page.candidates.filter(
    (candidate) => candidate.role === "tel" && judgedCodeInput(candidate),
  );
  return (
    page.candidates.find(isCodeField) ??
    page.candidates.find((candidate) => splitCodeInputs(page, candidate)?.[0] === candidate) ??
    (tels.length === 1 ? tels[0] : undefined)
  );
}

/**
 * A digit input of a code split into inputs that may declare no `maxlength`, as the
 * extension's `unmarkedDigit` reads one (ADR 0027 amendment of 2026-11-04): a text input
 * with `inputmode="numeric"`, or a tel or number input, that declares no `maxlength` or 1
 * and whose `autocomplete` names nothing but `off` or `one-time-code`.
 */
function unmarkedDigit(candidate: ObservedCandidate): boolean {
  return (
    (candidate.maxLength === undefined || candidate.maxLength === 1) &&
    (candidate.autocomplete === undefined ||
      candidate.autocomplete === "off" ||
      candidate.autocomplete === "one-time-code") &&
    (candidate.role === "tel" ||
      candidate.role === "number" ||
      (candidate.role === "text" && candidate.inputMode === "numeric"))
  );
}

/**
 * A text input with no `inputmode` or one of `text` or `numeric`, that declares no
 * `maxlength` or one of 6 to 10, and whose `autocomplete` names nothing or only `off` (ADR
 * 0027 amendments of 2026-11-07, 2026-11-08 and 2026-11-21), as HCP Cloud's "Enter your
 * one-time code", Supabase's "Authentication code" and ImmiAccount's
 * `<input id="authenticationCode" maxlength="6">` are, or a tel input that declares no
 * `maxlength`, as Zenn's sent code's `<input type="tel" placeholder="1234-5678">` (ADR 0092
 * amendment of 2026-12-18): a `totp` or `sent-code` handler's code field when
 * the judge names it, though {@link isCodeField} does not count it as a code input
 * anywhere else. The extension's TOTP fill rule takes it the same way (`acceptsSecret`).
 */
export function judgedCodeInput(candidate: ObservedCandidate): boolean {
  if (candidate.autocomplete !== undefined && candidate.autocomplete !== "off") return false;
  // A tel input with no `maxlength`, as Zenn's code field (ADR 0092 amendment of
  // 2026-12-18); one with a `maxlength` of 1 to 10 is a code field anywhere (`isCodeField`).
  if (candidate.role === "tel")
    return candidate.maxLength === undefined && candidate.characters === undefined;
  return (
    candidate.role === "text" &&
    (candidate.inputMode === undefined ||
      candidate.inputMode === "text" ||
      candidate.inputMode === "numeric") &&
    (candidate.maxLength === undefined || (candidate.maxLength >= 6 && candidate.maxLength <= 10))
  );
}

/**
 * Whether `field` and `button` of this page may be a `totp` handler's code field and the
 * button that submits it (ADR 0027): a fill-role input located by an attribute or its
 * visible name (ADR 0037) that
 * {@link isCodeField} or {@link judgedCodeInput} accepts, either with at least 6 characters
 * when it limits them and the only such input in its form, or the first of a code split
 * into one input per digit ({@link splitCodeInputs}), at least 6, or 4 for a `sent-code`
 * handler (`sent`, ADR 0027 amendment of 2026-12-24), which the executor fills one digit
 * per input; and a button of that form, or no button on a page that submits the code once
 * it is in (ADR 0027 amendment of 2026-10-23). The judge and the recipe assembly both check
 * this.
 */
export function isTotpCode(
  page: Pick<LoginObservation, "candidates">,
  field: ObservedCandidate,
  button: ObservedCandidate | undefined,
  options?: { sent?: boolean },
): boolean {
  return totpCodeRefusal(page, field, button, options) === undefined;
}

/**
 * Why {@link isTotpCode} refuses `field` and `button`, for the log, or undefined when it
 * accepts them: the field is no fill-role input (`not-input`), is located by its text
 * (`text-locator`), is no code input (`not-code-field`), limits the code below 6
 * characters, or splits one below 6 without `sent` (`code-too-short`), is one of several
 * code inputs of its form that are no split code, or not the first of one
 * (`several-code-fields`), or the button is no button (`submit-not-button`) or not of the
 * field's form (`submit-other-form`). Without a button, the field's form must show none
 * (`submit-unnamed`): a form with a button is taken to submit the code with it, so a code
 * typed there without its click would wait for the person.
 */
export function totpCodeRefusal(
  page: Pick<LoginObservation, "candidates">,
  field: ObservedCandidate,
  button: ObservedCandidate | undefined,
  { sent = false }: { sent?: boolean } = {},
): string | undefined {
  if (!(fillRoles as readonly string[]).includes(field.role)) return "not-input";
  if (field.target.by === "text") return "text-locator";
  if (!isCodeField(field) && !judgedCodeInput(field)) return "not-code-field";
  const split = splitCodeInputs(page, field);
  if (split) {
    if (split[0] !== field) return "several-code-fields";
    if (!sent && splitCodeLength(split) < SPLIT_CODE_LENGTH.totp) return "code-too-short";
  } else {
    if (field.maxLength !== undefined && field.maxLength < 6) return "code-too-short";
    // A field taken only as the judge named it counts the inputs taken so as code inputs
    // too.
    const judged = !isCodeField(field);
    if (
      page.candidates.some(
        (other) =>
          other !== field &&
          other.group === field.group &&
          (isCodeField(other) || (judged && judgedCodeInput(other))),
      )
    )
      return "several-code-fields";
  }
  if (!button)
    return field.group !== undefined &&
      page.candidates.some(
        (candidate) => candidate.role === "button" && candidate.group === field.group,
      )
      ? "submit-unnamed"
      : undefined;
  if (button.role !== "button") return "submit-not-button";
  if (button.group !== field.group) return "submit-other-form";
  return undefined;
}

/**
 * The input roles each detail's fill rule admits; `card-code` also limits the length, and
 * a value written with `/` or `-` never goes into a number input, which takes digits only.
 * A split date's part may also be a select; a card's brand is only ever a select or a
 * radio group, and its holder name goes into a text input only.
 */
function admitsDetail(
  {
    detail,
    format,
    part,
  }: {
    detail: LoginDetail;
    format?: DetailFormat | DetailPartFormat | undefined;
    part?: DatePart | number | undefined;
  },
  field: ObservedCandidate,
): boolean {
  if (typeof part === "string") return ["text", "tel", "number", "select"].includes(field.role);
  if (field.role === "number" && format !== undefined && /[/-]/u.test(format)) return false;
  if (detail === "card-code")
    return (
      field.role === "password" ||
      ((field.role === "text" || field.role === "tel") &&
        (field.maxLength === 3 || field.maxLength === 4))
    );
  if (detail === "secret-answer") return field.role === "text" || field.role === "password";
  if (detail === "card-brand") return field.role === "select" || field.role === "radio-group";
  if (detail === "card-name") return field.role === "text";
  if (detail === "card-number" || detail === "pin")
    return ["password", "text", "tel", "number"].includes(field.role);
  return ["text", "tel", "number"].includes(field.role);
}

/**
 * Why `field` and `button` of this page may not be a `detail` handler's input for
 * `entry` and the button that submits it (ADR 0061), for the log, or undefined when they
 * may. The field must be an input the detail's fill rule admits (`not-input`): a text,
 * tel or number input for a birth date, the last four digits, a card's expiry date or a
 * member ID, but no number input for a format with `/` or `-`; a password input, or a
 * text or tel input limited to 3 or 4 characters, for a card's security code; a password,
 * text, tel or number input for a whole card number or a PIN; a text or password input
 * for a secret question's answer. No other detail takes a password input, so a second
 * password the judge takes for the last four digits is not kept. It must not be located
 * by its text (`text-locator`), an answer not by its label (`label-locator`), nor be
 * marked as a sign-in, email or code field (`sign-in-field`), nor declare a `maxlength`
 * shorter than the value (`too-short`); the button must be a button (`submit-not-button`)
 * of the field's form (`submit-other-form`). The judge and the recipe assembly both
 * check this.
 *
 * One input of a value split over several (`part`, ADR 0061): a date's year, month or
 * day goes into a text, tel or number input or a select, and a `maxlength` must hold its
 * format (4 for a four-digit year, 2 otherwise); a card number's or PIN's digit group goes
 * where the whole value would, and the input must declare a `maxlength` (`no-length`),
 * the group's `length` when the entry has one (`length-changed`).
 */
export function detailInputRefusal(
  entry: {
    detail: LoginDetail;
    format?: DetailFormat | DetailPartFormat | undefined;
    part?: DatePart | number | undefined;
    length?: number | undefined;
  },
  field: ObservedCandidate,
  button: ObservedCandidate,
): string | undefined {
  // A card's holder name and brand are only a payment form's (ADR 0035 amendment of
  // 2026-12-11): no sign-in page's handler fills them.
  if (entry.detail === "card-name" || entry.detail === "card-brand") return "not-input";
  const refusal = detailFieldRefusal(entry, field);
  if (refusal) return refusal;
  if (button.role !== "button") return "submit-not-button";
  if (button.group !== field.group) return "submit-other-form";
  return undefined;
}

/**
 * Why `field` may not take `entry`, as {@link detailInputRefusal} says without a button:
 * the input checks a payment form's card inputs share with a `detail` handler's (ADR 0035
 * amendment of 2026-12-11), which no button submits.
 */
export function detailFieldRefusal(
  entry: {
    detail: LoginDetail;
    format?: DetailFormat | DetailPartFormat | undefined;
    part?: DatePart | number | undefined;
    length?: number | undefined;
  },
  field: ObservedCandidate,
): string | undefined {
  const admitted = admitsDetail(entry, field);
  if (!admitted) return "not-input";
  if (field.target.by === "text") return "text-locator";
  // An answer's label may be the account's own question, which a shared recipe never holds.
  if (entry.detail === "secret-answer" && field.target.by === "label") return "label-locator";
  if (
    field.autocomplete === "username" ||
    field.autocomplete === "email" ||
    field.autocomplete === "current-password" ||
    field.autocomplete === "new-password" ||
    field.autocomplete === "one-time-code"
  )
    return "sign-in-field";
  if (typeof entry.part === "number") {
    if (field.maxLength === undefined) return "no-length";
    if (entry.length !== undefined && field.maxLength !== entry.length) return "length-changed";
  } else {
    const needed =
      entry.part === undefined
        ? detailLength({ detail: entry.detail, format: entry.format as DetailFormat | undefined })
        : entry.format === "yyyy"
          ? 4
          : 2;
    if (field.maxLength !== undefined && field.maxLength < needed) return "too-short";
  }
  return undefined;
}

/**
 * Whether a page that still shows one of `fillTargets`, a route's fill fields, also shows
 * another form beside them that a `detail` handler may be learned from (ADR 0061): a
 * text, tel or number input that is none of `fillTargets`, in a form other than every
 * shown fill field's, with a button in that form. The extension sends such a page with
 * `beside`, and the service judges it only then.
 */
export function showsBesideForm(
  page: Pick<LoginObservation, "candidates">,
  fillTargets: readonly LoginMarkerTarget[],
): boolean {
  const fill = (candidate: ObservedCandidate) =>
    fillTargets.some((target) => sameLoginTarget(target, candidate.target));
  const groups = page.candidates.filter(fill).map((candidate) => candidate.group);
  if (!groups.length) return false;
  return page.candidates.some(
    (input) =>
      (input.role === "text" || input.role === "tel" || input.role === "number") &&
      input.group !== undefined &&
      !fill(input) &&
      !groups.includes(input.group) &&
      page.candidates.some((button) => button.role === "button" && button.group === input.group),
  );
}

/** Whether the page shows an input the executor would fill a TOTP code into. */
export function showsCodeField(observation: Pick<LoginObservation, "candidates">): boolean {
  return observation.candidates.some(isCodeField);
}

/**
 * The slots offered for a page: one-time-code slots only when the page shows a code field,
 * so the slots never tell the model whether an account has TOTP (ADR 0027).
 */
export function slotsForPage(
  observation: Pick<LoginObservation, "candidates">,
  slots: readonly SemanticSlot[],
): SemanticSlot[] {
  const code = showsCodeField(observation);
  return slots.filter((slot) => code || slot.kind !== "one-time-code");
}
