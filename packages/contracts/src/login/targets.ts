import * as v from "valibot";
import { parseSiteUrl, recipeSlotIdSchema } from "../settings";
import { charactersCountSchema } from "./characters";
import { splitLengthsSchema } from "./split";

export const loginIdentifierSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(120),
  v.regex(/^[a-zA-Z0-9_.:-]+$/),
);
export const identifier = loginIdentifierSchema;
export const revision = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(0),
  v.maxValue(Number.MAX_SAFE_INTEGER - 1),
);
export const loginOriginSchema = v.pipe(
  v.string(),
  v.maxLength(300),
  v.check((value) => parseSiteUrl(value)?.origin === value, "Use an exact HTTP(S) origin"),
);
export const path = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(300),
  v.regex(/^\/(?!\/)[^?#\\\s]*$/),
  v.check(
    (value) => new URL(value, "https://example.test").pathname === value,
    "Use an exact canonical path",
  ),
);
/** An exact canonical URL path, as recipe steps and observations carry it. */
export const loginPathSchema = path;
export const unique = (values: string[]) => new Set(values).size === values.length;

/**
 * `autocomplete` tokens an input can be located by. `new-password` is left out: a
 * recipe never names a field for a new password. `webauthn` marks the field a passkey
 * fills, which tells it from another field with the same first token, such as a hidden
 * copy of the password field.
 */
export const loginAutocompleteTokens = [
  "username",
  "email",
  "current-password",
  "one-time-code",
  "webauthn",
] as const;
/**
 * An attribute locator: the element whose `id`, `name`, `data-testid` or `data-test` equals the
 * value, or the `<input>` whose `autocomplete` attribute holds the token among its
 * whitespace-separated tokens, ignoring case (for fields with no `id` or `name`, such as
 * `autocomplete="username webauthn"`). `id` and `name` take any ASCII except whitespace
 * and control characters, as ASP.NET (`ctl00$Main$txtUserId`) and Rails (`user[login]`)
 * names need; the executor compares attribute strings, so the value never becomes a
 * selector.
 */
const attributeValue = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(120),
  v.regex(/^[\x21-\x7e]+$/u),
);
const testIdValue = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(120),
  v.regex(/^[a-zA-Z0-9_.:-]+$/),
);
/**
 * The shadow hosts a locator looks inside (ADR 0070), outermost first: each the one
 * element whose `id`, `name`, `data-testid` or `data-test` equals its value, the first among the
 * page's elements and each later one among those of the shadow tree of the host before
 * it, nested trees included. The locator then names the one element among those of the
 * last host's shadow tree. Only for an element of a shadow tree that no locator names
 * once in the whole page, as an input every component of a page reuses its inner ID for.
 */
export const loginHostChainSchema = v.pipe(
  v.array(
    v.variant("by", [
      v.strictObject({ by: v.picklist(["id", "name"]), value: attributeValue }),
      v.strictObject({ by: v.picklist(["test-id", "data-test"]), value: testIdValue }),
    ]),
  ),
  v.minLength(1),
  v.maxLength(3),
);
const within = v.optional(loginHostChainSchema);
export const loginAttributeTargetSchema = v.variant("by", [
  v.strictObject({ by: v.picklist(["id", "name"]), value: attributeValue, within }),
  // `data-test` is the test attribute some pages use instead (Duolingo's sign-in
  // submit, 2026-10-23; ADR 0071).
  v.strictObject({ by: v.picklist(["test-id", "data-test"]), value: testIdValue, within }),
  v.strictObject({
    by: v.literal("autocomplete"),
    value: v.picklist(loginAutocompleteTokens),
    within,
  }),
]);
/**
 * A button locator: the one button whose text equals the value. The text is a
 * `<button>`'s rendered text, an `<input type="submit|button">`'s value, an
 * `<input type="image">`'s alt, or the rendered text of an `<a>` that runs a script
 * instead of following a link (no `href` but an `onclick` or `role="button"`, a
 * `javascript:` URL, or an empty or fragment-only `href` with either), with whitespace
 * collapsed to single spaces and format characters removed. Native buttons are matched
 * first; such links only when no native button shows the text. It matches buttons only,
 * so fills never use it; a recipe's `accountSwitch` and completion markers alone also
 * match another `<a href>` link by its rendered text (or an image-only link's `alt`)
 * when no button shows it.
 */
export const loginTextTargetSchema = v.strictObject({
  by: v.literal("text"),
  value: v.pipe(
    v.string(),
    v.minLength(1),
    v.maxLength(120),
    v.regex(/^[^\s\p{Cc}\p{Cf}]+(?: [^\s\p{Cc}\p{Cf}]+)*$/u),
  ),
});
/**
 * A field locator by its visible name (ADR 0037): the one shown fillable `<input>` (text,
 * email, tel, number or password) whose name equals the value. The name is the rendered
 * text of the elements its `aria-labelledby` names, else of its `<label>` elements, else
 * its `aria-label`, else its `placeholder`, the first that is not empty, with whitespace
 * collapsed to single spaces and format characters removed, and at most 120 characters,
 * each run of four or more digits read as `[number]` (ADR 0092 amendment of 2026-12-18).
 * It names fields only, for a field with no unique `id`, `name`, `data-testid` or
 * `autocomplete` locator but a stable one; hidden inputs never match. A control is named
 * by its accessible name with {@link loginAccessibleNameTargetSchema} instead, which is
 * counted apart, so a button and a field with the same name never make either ambiguous.
 */
export const loginLabelTargetSchema = v.strictObject({
  by: v.literal("label"),
  value: loginTextTargetSchema.entries.value,
  /**
   * The name is instead the text of the `<label>` right before the input that the page ties
   * to no control, for an input that the page names by nothing else, as 「部店」 on Saison
   * Asset Management's sign-in page (ADR 0037 amendment of 2027-01-01). Only such an input
   * matches then, and never without this.
   */
  untied: v.optional(v.literal(true)),
  within,
});
/**
 * A control locator by its accessible name (ADR 0048 amendment of 2026-10-19): the one
 * shown control whose name equals the value. The name is the rendered text of the
 * elements its `aria-labelledby` names, else its `aria-label`, the first that is not
 * empty, with whitespace collapsed to single spaces and format characters removed, and
 * at most 120 characters. A control is a button or a script button, as a text locator
 * matches them, or a link to a fragment of its own document that opens in the same tab
 * and downloads nothing (`<a href="#">`); fields never match. It names a `password`
 * handler's button, such as `<a href="#" aria-label="Select Password.">Select</a>` beside
 * another "Select" for a phone, or a route step's click on a login form's button (ADR 0048
 * amendment of 2026-10-23), such as an `<input type="submit">` without a `value` labelled
 * by the text beside it, when no `id`, `name`, `data-testid` or unique text names it; a
 * route step's click never presses a fragment link by it. Wait and assert steps, the
 * `passkey` route, other handlers, signed-in markers, the rejection and the account
 * switch never use it.
 */
export const loginAccessibleNameTargetSchema = v.strictObject({
  by: v.literal("accessible-name"),
  value: loginTextTargetSchema.entries.value,
});
/**
 * A field locator by its `name` within the sign-in form (ADR 0072): the one shown
 * element whose `name` equals the value and whose form also holds a shown password input
 * not marked `new-password`, as the account field beside Hacker News's password, whose
 * create-account form below shares the names `acct` and `pw`. It names fields only, for a
 * field that no other locator names alone.
 */
export const loginPasswordFormNameTargetSchema = v.strictObject({
  by: v.literal("password-form-name"),
  value: loginAttributeTargetSchema.options[0].entries.value,
});
/**
 * A button locator by its text within the sign-in form (ADR 0072 amendment of
 * 2026-11-17): the one shown native button (`<button>`, or an `<input>` of type `submit`,
 * `button` or `image`) whose text, as a text locator reads it, equals the value and whose
 * form also holds a shown password input not marked `new-password`, as United's "Sign in"
 * submit beside the password, whose site header shows another "Sign in" button. It names
 * a route step's click only, for a login form's button that neither its text nor its
 * accessible name names alone in the whole page.
 */
export const loginPasswordFormTextTargetSchema = v.strictObject({
  by: v.literal("password-form-text"),
  value: loginTextTargetSchema.entries.value,
});
/**
 * A locator of a split code (ADR 0027 amendment of 2026-12-25): the first input of the
 * page's one code split into that many shown inputs of one character, 4 to 8, in one form
 * or outside every form, as Steam's five boxes, which carry no `id`, `name` or visible name,
 * or into 6 to 8 digit inputs that declare no `maxlength`, as Tigerair Taiwan's six.
 * Only a `totp` or `sent-code` handler's code field uses it, when nothing else names it.
 */
export const loginCodeBoxesTargetSchema = v.strictObject({
  by: v.literal("code-boxes"),
  value: v.picklist(["4", "5", "6", "7", "8"]),
});
/**
 * A field locator by the sign-in form it was learned in (ADR 0037 amendment of 2026-12-25),
 * for a field that nothing lasting names, as Bic Camera's two, whose `name`s are other random
 * values on every load. `password` is the page's one shown `<input type="password">`, and
 * `account` the one shown input to type text in of the same `<form>`, of type text, email or
 * tel. It names the field only while the form reads as it did then: `button` is the text of
 * all the form's shown buttons, and `text` what the page says of the field, with the heading
 * before it, absent when it says nothing, so the same form for a new password, a sign-up or
 * another task is not found. `alone` says that the password input was the form's only field
 * to type in, and is absent for `account`. Only a route's fills, waits and checks and a signed-in marker's
 * `absent` elements use it, never a click: Enter is for a form that shows no button (ADR
 * 0064), and then `button` would not say what the form does.
 */
export const loginPasswordFormFieldTargetSchema = v.strictObject({
  by: v.literal("password-form-field"),
  value: v.picklist(["account", "password"]),
  button: loginTextTargetSchema.entries.value,
  text: v.optional(loginTextTargetSchema.entries.value),
  alone: v.optional(v.literal(true)),
});
/**
 * A locator a fill names its field by: an attribute one, the field's visible name, its
 * name within or its place in the sign-in form, or a split code's boxes for a code handler's
 * fill alone.
 */
export const loginFieldTargetSchema = v.variant("by", [
  ...loginAttributeTargetSchema.options,
  loginLabelTargetSchema,
  loginPasswordFormNameTargetSchema,
  loginPasswordFormFieldTargetSchema,
  loginCodeBoxesTargetSchema,
]);
/**
 * An allowlisted element locator; recipes cannot supply CSS, code, URLs or values. A recipe
 * uses an accessible-name locator only for a `password` handler's button or a route step's
 * click, a button's text within the sign-in form only for a route step's click, a field's
 * place in that form only for a route step other than a click and for a marker's `absent`
 * elements, and a split code's boxes only for a `totp` or `sent-code` handler's code
 * field.
 */
export const loginTargetSchema = v.variant("by", [
  ...loginAttributeTargetSchema.options,
  loginTextTargetSchema,
  loginLabelTargetSchema,
  loginAccessibleNameTargetSchema,
  loginPasswordFormNameTargetSchema,
  loginPasswordFormTextTargetSchema,
  loginPasswordFormFieldTargetSchema,
  loginCodeBoxesTargetSchema,
]);
/**
 * A signed-in marker's link locator (ADR 0029): the one `<a href>` link to the page's own
 * origin whose path equals the value, such as an account link to `/my` whose text is the
 * person's nickname (owner's choice, 2026-10-13). Letters, `-`, `.`, `_`, `~` and `/`
 * only, so the path never carries a number, an ID or a percent-encoded name; the link's
 * query and fragment are not compared. Only completion markers use it.
 */
export const loginLinkTargetSchema = v.strictObject({
  by: v.literal("href"),
  value: v.pipe(v.string(), v.maxLength(120), v.regex(/^(?:\/[A-Za-z._~-]+)+\/?$/u)),
});
/** A signed-in marker's locator: any element locator, or a link by its path. */
export const loginMarkerTargetSchema = v.variant("by", [
  ...loginTargetSchema.options,
  loginLinkTargetSchema,
]);
/**
 * The element that holds a page's software keyboard (ADR 0067): an `id`, `data-testid`
 * or class locator of the keypad's container or an ancestor of it, or its position from
 * the field (owner's choice, 2026-10-23 13:01 UTC). A class names the one element of the
 * document whose class list holds the value. A position is `<up>:<path>`: from the field
 * up that many parents, then down the child elements at each index of the dot-separated
 * path, as `3:1.0`. A class or a position names the keypad only while the element it
 * finds holds the page's one keypad. A fill field that names one takes its characters
 * only from the keypad's keys, one press per character, and may be read-only. The recipe
 * carries no key, label or layout: the executor reads the keys on the page.
 */
export const loginKeypadTargetSchema = v.variant("by", [
  v.strictObject({
    by: v.literal("id"),
    value: loginAttributeTargetSchema.options[0].entries.value,
  }),
  loginAttributeTargetSchema.options[1],
  v.strictObject({
    by: v.literal("class"),
    value: v.pipe(v.string(), v.maxLength(120), v.regex(/^-?[A-Za-z_][A-Za-z0-9_-]*$/u)),
  }),
  v.strictObject({
    by: v.literal("position"),
    value: v.pipe(
      v.string(),
      v.regex(/^(?:[1-9]|1\d|20):(?:0|[1-9]\d?)(?:\.(?:0|[1-9]\d?)){0,11}$/u),
    ),
  }),
]);
const fields = v.pipe(
  v.array(
    v.pipe(
      v.strictObject({
        slot: recipeSlotIdSchema,
        target: loginFieldTargetSchema,
        keypad: v.optional(loginKeypadTargetSchema),
        /**
         * An identifier split over several inputs (ADR 0089): each part's `maxlength`, in
         * page order. `target` names the first input; the extension finds the others from
         * it by the page rule and fills them all or none.
         */
        split: v.optional(splitLengthsSchema),
        /**
         * Chosen characters of a secret (ADR 0091): how many one-character inputs or
         * selects the page asks the characters in. `target` names the first one by an
         * attribute, never by its text, which holds the position that changes on every
         * visit; the extension finds the others and reads their positions on the page at
         * fill time, and only the characters at those positions reach the page.
         */
        characters: v.optional(charactersCountSchema),
      }),
      v.check(
        (field) => field.keypad === undefined || field.split === undefined,
        "A split field is never entered on a keypad",
      ),
      v.check(
        (field) =>
          field.characters === undefined ||
          (field.keypad === undefined &&
            field.split === undefined &&
            ["id", "name", "test-id", "data-test"].includes(field.target.by)),
        "Chosen characters are named by an attribute, never on a keypad or split",
      ),
    ),
  ),
  v.minLength(1),
  v.maxLength(20),
  v.check((entries) => unique(entries.map((entry) => entry.slot)), "Duplicate fill slots"),
  v.check(
    (entries) => unique(entries.map((entry) => JSON.stringify(entry.target))),
    "Duplicate fill targets",
  ),
);
const signInWord = v.optional(loginTextTargetSchema.entries.value);
/**
 * What a sign-in page whose only field is a password input marked `new-password` said when it
 * was learned (ADR 0018 amendment of 2026-12-25), each cut and redacted as a described label
 * is: its title, the heading nearest above the field, the field's own names, and its button.
 */
export const signInWordsSchema = v.strictObject({
  title: signInWord,
  heading: signInWord,
  field: signInWord,
  button: loginTextTargetSchema.entries.value,
});
export type SignInWords = v.InferOutput<typeof signInWordsSchema>;
/** Whether such a page says exactly what another did. */
export const sameSignInWords = (left: SignInWords, right: SignInWords): boolean =>
  (["title", "heading", "field", "button"] as const).every((part) => left[part] === right[part]);
/**
 * On the fill of a password input marked `new-password` that is its page's only field, and on
 * the press after it (ADR 0018 amendment of 2026-12-25): the page is typed into and submitted
 * only while it reads as a sign-in page and says exactly these words, read again just before
 * each. Only on the page after the one that took the account's identifier
 * ({@link signInPageSteps}).
 */
const signInPage = v.optional(signInWordsSchema);
export const loginStepSchema = v.variant("kind", [
  v.pipe(
    v.strictObject({
      kind: v.literal("fill"),
      path,
      fields,
      effect: v.optional(v.picklist(["prepare", "advance", "submit"]), "prepare"),
      event: v.optional(v.picklist(["input", "change"])),
      signInPage,
    }),
    v.check(
      (step) =>
        step.effect === "prepare"
          ? step.event === undefined
          : step.fields.length === 1 && step.event !== undefined,
      "Effectful fill requires one field and one trigger event",
    ),
    v.check(
      (step) => step.effect === "prepare" || step.fields.every((field) => !field.keypad),
      "A keypad field is entered by a preparing fill",
    ),
    v.check(
      (step) => step.effect === "prepare" || step.fields.every((field) => !field.split),
      "A split field is filled by a preparing fill",
    ),
    v.check(
      (step) => step.effect === "prepare" || step.fields.every((field) => !field.characters),
      "Chosen characters are filled by a preparing fill",
    ),
    v.check(
      ({ signInPage: marked, effect, fields: [field, ...others] }) =>
        marked === undefined ||
        (effect === "prepare" &&
          others.length === 0 &&
          field!.slot === "password" &&
          field!.keypad === undefined &&
          field!.split === undefined &&
          field!.characters === undefined),
      "A sign-in page's new-password field takes the password alone",
    ),
  ),
  v.pipe(
    v.strictObject({
      kind: v.literal("click"),
      path,
      target: loginTargetSchema,
      purpose: v.picklist(["advance", "submit"]),
      /**
       * For a form that shows no button to press (ADR 0064): the target is the field the
       * fill just before typed last, and the step submits that field's form as pressing
       * Enter there does instead of clicking anything.
       */
      press: v.optional(v.literal("enter")),
      /**
       * For a click layer (ADR 0090): the text laid over it when the recipe was made, which
       * it must still show when clicked.
       */
      shows: v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(120))),
      /**
       * A `code-destination` handler's press (ADR 0092 amendment of 2026-12-24): the page's
       * one address or number for the code is chosen just before it, and the page's question
       * whether to send the code there is answered after it. Never a route step's.
       */
      sendsCode: v.optional(v.literal(true)),
      /**
       * With `sendsCode`, the code's input on a page that takes the code itself (its amendment
       * of 2026-12-25): the page's only field, still empty when the button is pressed.
       */
      codeField: v.optional(loginFieldTargetSchema),
      signInPage,
    }),
    v.check(
      (step) =>
        (step.press === undefined && step.shows === undefined) ||
        (step.target.by !== "text" &&
          step.target.by !== "accessible-name" &&
          step.target.by !== "password-form-text"),
      "Enter is pressed in a field, and a click layer is located by an attribute",
    ),
    v.check(
      (step) => step.target.by !== "password-form-field",
      "A field named by its place in the sign-in form is never clicked, nor Enter pressed in it",
    ),
    v.check(
      (step) => step.press === undefined || step.shows === undefined,
      "Enter is never pressed in a click layer",
    ),
    v.check(
      (step) =>
        step.sendsCode === undefined || (step.press === undefined && step.shows === undefined),
      "A code is sent by pressing a button",
    ),
    v.check(
      (step) => step.codeField === undefined || step.sendsCode === true,
      "Only a press that sends a code names the code's input",
    ),
    v.check(
      (step) =>
        step.signInPage === undefined ||
        (step.purpose === "submit" &&
          step.press === undefined &&
          step.shows === undefined &&
          step.sendsCode === undefined),
      "A sign-in page's new-password field is submitted by pressing its button",
    ),
  ),
  v.strictObject({
    kind: v.literal("wait"),
    path,
    target: loginTargetSchema,
    present: v.boolean(),
    timeoutMs: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(15000)),
  }),
  v.strictObject({
    kind: v.literal("assert"),
    path,
    target: loginTargetSchema,
    present: v.boolean(),
  }),
]);
/**
 * Whether a fill types into no field but a password input located by its form
 * ({@link isLonePassword}), beside at most a code.
 */
export const fillsLonePassword = (
  step: Extract<v.InferOutput<typeof loginStepSchema>, { kind: "fill" }>,
): boolean =>
  step.fields.some((field) => isLonePassword(field.target)) &&
  step.fields.every((field) => isLonePassword(field.target) || field.slot === "totp");
/** Whether a step runs only while its page reads as a sign-in page (`signInPage`). */
export const onSignInPage = (step: v.InferOutput<typeof loginStepSchema> | undefined): boolean =>
  (step?.kind === "fill" || step?.kind === "click") && step.signInPage !== undefined;
/**
 * Whether steps end with the `advance` that sent the account's username on: the last fill
 * typed it, only that advance follows it, and no step fills the password (ADR 0018 amendment
 * of 2026-12-25). Only the page after such steps may take a marked fill.
 */
export function advancesUsername(steps: readonly v.InferOutput<typeof loginStepSchema>[]): boolean {
  const last = steps.at(-1);
  const filled = steps.map((step) => step.kind).lastIndexOf("fill");
  const fills = (step: (typeof steps)[number] | undefined, slot: string) =>
    step?.kind === "fill" && step.fields.some((field) => field.slot === slot);
  return (
    last !== undefined &&
    loginStepEffect(last) === "advance" &&
    fills(steps[filled], "username") &&
    steps
      .slice(filled, -1)
      .every((step) => ["prepare", undefined].includes(loginStepEffect(step))) &&
    !steps.some((step) => fills(step, "password"))
  );
}
/**
 * Whether each marked fill of a route follows the page that took the username
 * ({@link advancesUsername}) and comes right before its own press on its page, marked with the
 * same words, and no other press is marked. So no route starts with one.
 */
export const signInPageSteps = (steps: readonly v.InferOutput<typeof loginStepSchema>[]): boolean =>
  steps.every((step, index) => {
    if (!(step.kind === "fill" || step.kind === "click") || !step.signInPage) return true;
    if (step.kind === "click")
      return steps[index - 1]?.kind === "fill" && onSignInPage(steps[index - 1]);
    const after = steps[index + 1];
    return (
      advancesUsername(steps.slice(0, index)) &&
      after?.kind === "click" &&
      after.signInPage !== undefined &&
      sameSignInWords(after.signInPage, step.signInPage) &&
      after.path === step.path
    );
  });
export const stepTargetCount = (step: v.InferOutput<typeof loginStepSchema>) =>
  step.kind === "fill" ? step.fields.length : 1;
/**
 * Ways a start page offers to sign in (ADR 0027); one is chosen from the item's facts
 * when a login starts. `password` runs the recipe's steps; `passkey` clicks the start
 * page's passkey sign-in button; `sent` types the username and presses the button that
 * sends a code or sign-in link (ADR 0092, delivery 8).
 */
export const loginRouteSchema = v.picklist(["password", "passkey", "sent"]);

export type LoginTarget = v.InferOutput<typeof loginTargetSchema>;
export type LoginMarkerTarget = v.InferOutput<typeof loginMarkerTargetSchema>;
/** Whether a locator may name a step's or a handler's element: any but a link's path. */
export const isLoginTarget = (target: LoginMarkerTarget): target is LoginTarget =>
  target.by !== "href";
/**
 * Whether a locator may name any route step's element, or a handler's other than a
 * `password` handler's button: neither a link's path (ADR 0029) nor an accessible name
 * (ADR 0048 amendment of 2026-10-19), which a route step's click alone may also use
 * (ADR 0048 amendment of 2026-10-23), nor a button's text within the sign-in form, which
 * only a route step's click uses (ADR 0072 amendment of 2026-11-17), nor a field's
 * place in that form, which only a route's own fields use (ADR 0037 amendment of 2026-12-25),
 * nor a split code's boxes, which only a code handler's field uses (ADR 0027 amendment of
 * 2026-12-25).
 */
export const isStepTarget = (
  target: LoginMarkerTarget,
): target is Exclude<
  LoginTarget,
  { by: "accessible-name" | "password-form-text" | "password-form-field" | "code-boxes" }
> =>
  target.by !== "href" &&
  target.by !== "accessible-name" &&
  target.by !== "password-form-text" &&
  target.by !== "password-form-field" &&
  target.by !== "code-boxes";
/**
 * Whether a locator names a password input by its form alone (ADR 0037 amendment of
 * 2026-12-25), which another page of the path that asks for a password in the same words also
 * shows, so no login starts at it.
 */
export const isLonePassword = (target: LoginMarkerTarget): boolean =>
  target.by === "password-form-field" && target.value === "password";
/**
 * Whether two locators name the same element: the same kind and value, in the same hosts, with
 * the same words of the sign-in form and the same kind of label.
 */
export const sameLoginTarget = (left: LoginMarkerTarget, right: LoginMarkerTarget) =>
  left.by === right.by &&
  left.value === right.value &&
  (left.by !== "password-form-field" ||
    (right.by === "password-form-field" &&
      left.button === right.button &&
      left.text === right.text &&
      left.alone === right.alone)) &&
  (left.by !== "label" || (right.by === "label" && left.untied === right.untied)) &&
  sameHosts(
    "within" in left ? left.within : undefined,
    "within" in right ? right.within : undefined,
  );
const sameHosts = (left?: LoginHostChain, right?: LoginHostChain) =>
  (left?.length ?? 0) === (right?.length ?? 0) &&
  (left ?? []).every(
    (host, index) => host.by === right![index]!.by && host.value === right![index]!.value,
  );
export type LoginHostChain = v.InferOutput<typeof loginHostChainSchema>;
/**
 * What the page itself writes in a locator that names its element: its value and those of the
 * hosts it looks inside (ADR 0070), or the text of a field located by its sign-in form.
 */
export const targetValues = (target: LoginMarkerTarget): string[] =>
  target.by === "password-form-field"
    ? target.text === undefined
      ? []
      : [target.text]
    : [
        target.value,
        ...("within" in target ? (target.within ?? []) : []).map((host) => host.value),
      ];
export type LoginAttributeTarget = v.InferOutput<typeof loginAttributeTargetSchema>;
export type LoginFieldTarget = v.InferOutput<typeof loginFieldTargetSchema>;
export type LoginKeypadTarget = v.InferOutput<typeof loginKeypadTargetSchema>;
export type LoginStep = v.InferOutput<typeof loginStepSchema>;
export type LoginEffect = "prepare" | "advance" | "submit";
export function loginStepEffect(step: LoginStep): LoginEffect | undefined {
  return step.kind === "fill" ? step.effect : step.kind === "click" ? step.purpose : undefined;
}
/**
 * Whether a fill presses keys on a page's software keyboard (ADR 0067). Its fill prepares,
 * but the page may act on a press, as a PIN pad that submits at its last digit does.
 */
export const keypadStep = (step: LoginStep): boolean =>
  step.kind === "fill" && step.fields.some((field) => field.keypad !== undefined);
