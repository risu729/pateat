import * as v from "valibot";
import {
  CHARACTER_MEMBERS,
  listClickSchema,
  loginFieldTargetSchema,
  logoutTargetSchema,
} from "@pateat/contracts";
import { entryMisses, type ListMiss } from "../../page/account-list";
import { choicePressMisses } from "../../page/choice-signs";
import { identityMisses } from "../../page/identity-signs";
import { alertMisses } from "../../page/sign-in-state";
import { hostList, href, id, targetCheckSchema, targetStateSchema } from "./primitives";
import { LATER_MISSES } from "./readiness";

/**
 * The background's answer to a destination check: allowed only on the document's site,
 * through HTTPS unless the document is HTTP, at a site Pateat may act on, and matched by
 * the login's vault item; `unchecked` when that could not be decided now (ADR 0051).
 */
export const destinationAnswerSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true) }),
  v.strictObject({
    ok: v.literal(false),
    reason: v.picklist([
      "not-authorized",
      "insecure",
      "cross-site",
      "no-site-access",
      "item-mismatch",
      "unchecked",
    ]),
  }),
]);
export type DestinationAnswer = v.InferOutput<typeof destinationAnswerSchema>;
/**
 * The document's answer to `login.destination.option` (ADR 0092 amendment of 2026-12-30): the
 * channel of the option it chooses, when that says one, and how the mail address it shows
 * compares with the item's username, as `recipientFits`: `unknown` when nothing is to be
 * compared, `uncompared` without a username on a page that compares its address, also while it
 * shows none; not ok once the page offers none.
 */
export const destinationOptionSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    channel: v.optional(v.picklist(["email", "sms"])),
    recipient: v.picklist(["fits", "differs", "uncompared", "unknown"]),
  }),
  v.strictObject({ ok: v.literal(false) }),
]);
export type DestinationOption = v.InferOutput<typeof destinationOptionSchema>;
/**
 * The background's answer to `login.characters` (ADR 0091): the characters of the field's
 * secret at the positions asked, in order, each one UTF-16 unit; or none, when a bound of
 * `chosenCharacters` does not hold or the operation no longer holds the field.
 */
export const charactersAnswerSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    characters: v.pipe(
      v.array(v.pipe(v.string(), v.length(1))),
      v.minLength(CHARACTER_MEMBERS.min),
      v.maxLength(CHARACTER_MEMBERS.max),
    ),
  }),
  v.strictObject({ ok: v.literal(false) }),
]);

const candidateIdSchema = v.pipe(v.string(), v.regex(/^c\d{1,2}$/u));

const listCount = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(5000));
const buttonFound = v.picklist(["none", "missing", "one", "many"]);
/** What a list showed when nothing on it fits (`ListMiss`), for the log only. */
export const listMissSchema = v.strictObject({
  username: v.picklist(["email", "name", "empty"]),
  entries: listCount,
  masked: v.optional(listCount),
  sameDomain: v.optional(listCount),
  fits: v.optional(listCount),
  entryMiss: v.optional(v.picklist(entryMisses)),
  beside: listCount,
  named: v.optional(listCount),
  other: buttonFound,
  continue: buttonFound,
});
export type ListMissReport = v.InferOutput<typeof listMissSchema>;
// The page's summary and the schema name the same fields, so a field added to only one
// fails here rather than turning every list without a fit into a refused answer.
const listMissFields: [
  Exclude<keyof ListMiss, keyof ListMissReport>,
  Exclude<keyof ListMissReport, keyof ListMiss>,
] extends [never, never]
  ? (miss: ListMiss) => ListMissReport
  : never = (miss) => miss;
void listMissFields;
/**
 * What the list showed a chooser's login would click; `none` when nothing fits, with what
 * the list showed (`miss`).
 */
export const chooseResultSchema = v.variant("ok", [
  v.pipe(
    v.strictObject({
      ok: v.literal(true),
      click: v.picklist([...listClickSchema.options, "none"]),
      miss: v.optional(listMissSchema),
    }),
    v.check((result) => (result.click === "none") === (result.miss !== undefined)),
  ),
  v.strictObject({ ok: v.literal(false) }),
]);
/**
 * Which of the usernames `login.site.account` compared equals the value the page itself
 * set in the recipe's account input, when exactly one does (ADR 0028 amendment of
 * 2026-10-23); `ok: false` otherwise.
 */
export const siteAccountResultSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    index: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(31)),
  }),
  v.strictObject({
    ok: v.literal(false),
    /** The document compared its inputs' value and answers no more. */
    spent: v.optional(v.literal(true)),
  }),
]);

export type ExecutionDetail = NonNullable<v.InferOutput<typeof executionResultSchema>["detail"]>;
export type ExecutionFailure = NonNullable<v.InferOutput<typeof executionResultSchema>["reason"]>;
export const executionResultSchema = v.strictObject({
  ok: v.boolean(),
  operationId: id,
  documentId: id,
  mutation: v.picklist(["none", "possible"]),
  /**
   * `value-mismatch`: a value does not fit its input, or a keypad that already shows its
   * keys has no single key for a character of its value; nothing was filled or pressed
   * (`mutation` `none`). A keypad that shows its keys only once its field is pressed, and
   * then lacks one, or whose switched part lacks one, ends as `structural-mismatch` with
   * `keypad-key-missing`, as that press may have changed the page.
   * `keypad-missing`: a keypad field's keypad is not on the page or not beside the field;
   * `keypad-key-missing`: it showed no key, or a character of the value had no key or
   * several, so no further key was pressed, with `fill-rejected` when the recipe names no
   * keypad and the page cancelled the keyboard; `keypad-pressed`: the step stopped for any
   * reason but `submitted` after a key press, so the field holds characters the person
   * clears by reloading the page (ADR 0067).
   * `fill-rejected`: after a preparing fill the page marked a filled input invalid or
   * showed a new alert (ADR 0010), or while typing it kept a character out so the input
   * does not hold the value. Enter's form check also fails with it (`form-invalid`); that
   * attempt ends `structural-mismatch`.
   * `submitted`: after a `totp` handler's code fill the page showed that it submits the
   * code by itself (ADR 0027), or after a key press on a keypad the page moved to another
   * path or took the field out of the document, perhaps submitting the characters so far
   * (ADR 0067); nothing was clicked.
   * `captcha`: the page showed a CAPTCHA before a click, so the click was left to the
   * person (ADR 0029, S4); nothing was clicked.
   */
  reason: v.optional(
    v.picklist([
      "structural-mismatch",
      "timeout",
      "cancelled",
      "wrong-account",
      "value-mismatch",
      "fill-rejected",
      "submitted",
      "captcha",
    ]),
  ),
  /**
   * Why a step was `cancelled` or failed, for the local log only (ADR 0019): the worker did
   * not authorize it, this document was cancelled, the operation was used or expired, the
   * page moved to another path, a field changed under the fill, the step threw; or, for a
   * failure, the form was replaced, the target is missing or not writable (or, for a
   * `password` handler's click, its text no longer names the password, ADR 0048), the form
   * changed before a click, an `assert` did not hold, the step was sent values it does not
   * fill, two of its fields name the same input, its fields are in different forms, a
   * split identifier's inputs are not the ones its recipe field names (ADR 0089), no
   * group of a secret's chosen characters, each input with one position the page names,
   * is found from the first input its recipe field names, or the group found has another
   * number of inputs (`characters-mismatch`), or the background refused to give the
   * characters at those positions (`characters-refused`, ADR 0091), an
   * input refused its secret, the page's inputs have no value setter, a code field's
   * submission watch could not start, the form or the clicked button would send the form
   * off the document's origin to a destination the background did not allow, or the
   * background could not decide that now (ADR 0051). A rejected fill names typing refusal,
   * the input validity flag, a new ARIA mark, new alert/status feedback, or form validation;
   * only fixed codes leave the content script (ADR 0010). A fill of a code sent to the
   * person (ADR 0092) is refused, before anything is typed, when no watch of the person's
   * typing ran in the document (`code-unwatched`), the person typed into the code's inputs
   * or its input holds a value (`code-typed`, also between its characters), or the page's
   * words no longer say the code was sent (`code-not-sent`), or the code holds a letter
   * and its input takes digits only (`code-letters`). A whole phone number is not typed where
   * nothing the page shows says how it goes in (`phone-country`, ADR 0061). With `codeStart`, a code is not typed,
   * or its button not pressed, on a page that also asks for something else, shows an amount
   * or says the code approves something other than a sign-in (`code-page`), nor typed from
   * an authenticator app where the page's words no longer name one (`code-unnamed`), or, on a
   * page of another origin that holds the login or a page after it, where they say it was sent
   * (`code-sent`).
   */
  detail: v.optional(
    v.picklist([
      "not-authorized",
      "document-cancelled",
      "operation-used",
      "operation-expired",
      "page-changed",
      "field-changed",
      "threw",
      "form-replaced",
      "target-missing",
      "form-changed",
      "assert-failed",
      "unexpected-values",
      "fields-shared",
      "fields-split",
      "split-mismatch",
      "characters-mismatch",
      "characters-refused",
      "secret-refused",
      "unsupported-input",
      "code-watch-failed",
      "form-off-origin",
      "form-destination-unchecked",
      "keypad-missing",
      "keypad-key-missing",
      "keypad-pressed",
      "typed-refused",
      "input-value-missing",
      "input-type-mismatch",
      "input-pattern-mismatch",
      "input-too-long",
      "input-too-short",
      "input-range-underflow",
      "input-range-overflow",
      "input-step-mismatch",
      "input-bad-input",
      "input-custom-error",
      "aria-invalid",
      "alert-shown",
      "status-shown",
      "form-invalid",
      "code-unwatched",
      "code-typed",
      "code-sent",
      "code-not-sent",
      "code-letters",
      "code-unnamed",
      "code-page",
      "not-sign-in",
      "phone-country",
    ]),
  ),
  /** Zero-based index in the fill step's fields, when a field rejected the fill. */
  fieldIndex: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(19))),
  /**
   * With `wrong-account`: the command's account switch is on the page and can be clicked
   * with `login.switch`. Nothing was filled or clicked.
   */
  switchable: v.optional(v.literal(true)),
  /**
   * With the command's `next`: each of its targets just before the click or the fill's
   * first input, in the same task.
   */
  before: v.optional(v.pipe(v.array(targetStateSchema), v.maxLength(20))),
  /** With the command's `siblings`: each one's targets as `before` measures `next`'s. */
  siblingsBefore: v.optional(
    v.pipe(v.array(v.pipe(v.array(targetStateSchema), v.maxLength(20))), v.maxLength(2)),
  ),
});
/**
 * Why a step's elements were still not ready when its wait ran out, for the log only (ADR
 * 0019): `path` on another path, else the first target's {@link TargetCheck} other than
 * `ok`, else the {@link LaterMiss} of a later step or a password started alone. Never a
 * text or value of the page.
 */
export const AWAIT_MISSES = [
  "path",
  ...targetCheckSchema.options.filter((check) => check !== "ok"),
  ...LATER_MISSES.filter((miss) => miss !== "target"),
] as const;
export type AwaitMiss = (typeof AWAIT_MISSES)[number];
export const awaitResultSchema = v.strictObject({
  ok: v.boolean(),
  /** `revealed`: a password input opened beside the disabled button (`revealed` readiness). */
  reason: v.optional(v.picklist(["timeout", "cancelled", "revealed"])),
  /** With `timeout`, why the step was not ready at the last check. */
  miss: v.optional(v.picklist(AWAIT_MISSES)),
});
/** The answer to `login.code.gone`. */
export const codeGoneResultSchema = v.variant("ok", [
  /** `moved`: the page is on another path than the code's, in the same document. */
  v.strictObject({ ok: v.literal(true), moved: v.boolean() }),
  v.strictObject({ ok: v.literal(false) }),
]);
/** Why an observation is incomplete; see `ObservationGap`. Value-free codes only. */
export const observationGaps = [
  "unfillable-field",
  "unsupported-control",
  "unlocated-field",
  "unlocated-checkbox",
  "unlocated-button",
  "too-many-fields",
  "too-many-candidates",
  "too-many-accounts",
  "unlisted-accounts",
  "too-many-elements",
  "too-many-controls",
] as const;
/** The page description; validated again against `loginObservationSchema` by the caller. */
export const extractResultSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    observation: v.unknown(),
    /** Why the observation is incomplete; for diagnostics only. */
    gap: v.optional(v.picklist(observationGaps)),
    /**
     * With `unlocated-button`, which button had no locator and why, as codes only
     * (#1666); the log's `detail` reads `unlocated-button:` and this, within its 64
     * characters.
     */
    gapDetail: v.optional(v.pipe(v.string(), v.regex(/^[a-z0-9][a-z0-9.-]{0,46}$/u))),
    /**
     * A sign-in page's own words say its code was sent to the person (`codeFieldSource`), so
     * no item's authenticator code is offered for it (ADR 0027 amendment of 2026-12-24).
     */
    codeSent: v.optional(v.literal(true)),
    /** The page registers an account (`registrationPage`, ADR 0018 amendment of 2026-12-30). */
    registrationPage: v.optional(v.literal(true)),
    /** What to do with a candidate whose locator shows a username (`Aside`). */
    aside: v.optional(
      v.pipe(
        v.array(
          v.union([
            candidateIdSchema,
            v.strictObject({ id: candidateIdSchema, target: loginFieldTargetSchema }),
          ]),
        ),
        v.maxLength(48),
      ),
    ),
    /**
     * A signed-in page's description left out a disabled field that may not be a sign-in
     * field: only `signed-in` completes the page (ADR 0029).
     */
    disabledLeftOut: v.optional(v.literal(true)),
    /**
     * The page shows a radio button, select or text area, or an ARIA widget for one, that
     * is no part of a site search: an `optional` answer does not complete it (ADR 0065).
     */
    inputLeftOut: v.optional(v.literal(true)),
  }),
  v.strictObject({
    ok: v.literal(false),
    reason: v.string(),
    /** For `no-candidates`, why no field was described, as codes only; for the log. */
    detail: v.optional(v.pipe(v.string(), v.maxLength(64))),
    /**
     * For a signed-in page's `no-candidates`: it shows only click layers and leaves out no
     * field or choice (ADR 0029 amendment of 2026-11-28).
     */
    layersOnly: v.optional(v.literal(true)),
  }),
]);
/** The answer to `login.entry.hosts`. */
export const entryHostsResultSchema = v.strictObject({ ok: v.literal(true), hosts: hostList });
/** The answer to `login.terms.hosts`. */
export const termsHostsResultSchema = v.strictObject({
  ok: v.literal(true),
  hosts: hostList,
  doubted: hostList,
});
/**
 * The answer to `login.entry.inspect`: how many elements the target names, and for exactly
 * one, why it may not be pressed apart from where it leads (`refusal`), a link's `href`
 * (a button has none) and the page's URL, each as the browser resolved it (ADR 0031).
 * `shows` says that the page shows a sign-in input, or, for a missing control, a list of
 * accounts by email instead; a missing control comes with the HTTP status of the page's
 * load, for the entry's repair (ADR 0041).
 */
export const entryInspectResultSchema = v.strictObject({
  ok: v.literal(true),
  state: v.picklist(["missing", "unique", "ambiguous"]),
  shows: v.optional(v.picklist(["sign-in", "accounts"])),
  status: v.optional(v.pipe(v.number(), v.integer(), v.minValue(100), v.maxValue(599))),
  /** With `missing`: a control with the target's words is in the page all the same, hidden. */
  inPage: v.optional(v.literal(true)),
  refusal: v.optional(
    v.picklist([
      "not-link",
      "script-link",
      "submits",
      "disabled",
      "hidden",
      "no-text",
      "new-window",
      "download",
    ]),
  ),
  href: v.optional(href),
  url: href,
});
/** The answer to `login.entry.press`: whether the link or button was clicked, and why not. */
export const entryPressResultSchema = v.strictObject({
  ok: v.boolean(),
  reason: v.optional(v.picklist(["page-changed", "target-changed", "cancelled"])),
});
/**
 * The answer to `login.detail.fill` once the values are in (ADR 0061 amendment of 2027-01-01):
 * the button was pressed, or the page sent its form itself, or why the button is the person's;
 * neither when no press was asked for.
 */
export const detailFilledSchema = v.strictObject({
  ok: v.literal(true),
  pressed: v.optional(v.literal(true)),
  left: v.optional(
    v.picklist([
      "page-changed",
      /** The page emptied or changed a value, or shows a password input it did not before. */
      "form-changed",
      "value-refused",
      /** The page waits for another of its details. */
      "asks-more",
      "other-account",
      "captcha",
      "button-disabled",
      "not-allowed",
      "not-pressed",
    ]),
  ),
});
/**
 * The answer to `login.birth-date.fill` (ADR 0035 amendment of 2026-12-31): the button was
 * pressed, or the page sent its form `itself` once the date was in, or why neither. Of the date
 * it says nothing.
 */
export const birthDateFillResultSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true), itself: v.optional(v.literal(true)) }),
  v.strictObject({
    ok: v.literal(false),
    reason: v.picklist([
      // Before anything was typed.
      "edited",
      "value-unfit",
      "destination",
      "other-account",
      // At any time.
      "page-changed",
      "not-allowed",
      // After it was typed.
      "value-refused",
      "button-disabled",
      "not-pressed",
    ]),
  }),
]);
/**
 * The answer to `login.identity.look` (ADR 0035 amendment of 2026-12-31): whether the page only
 * confirms who the person is, or why it is not known to (`IdentityMiss`); `field-missing` when
 * the field is not the only one its target names. Nothing of the page's text is in it.
 */
export const identityLookResultSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true) }),
  v.strictObject({
    ok: v.literal(false),
    reason: v.picklist([...identityMisses, "field-missing", "destination", "page-changed"]),
  }),
]);
/**
 * The answer to `login.identity.press`: the button was pressed, or the page sent its form
 * `itself` once the value was in, or why neither.
 */
export const identityPressResultSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true), itself: v.optional(v.literal(true)) }),
  v.strictObject({
    ok: v.literal(false),
    reason: v.picklist([
      ...identityMisses,
      "edited",
      "other-account",
      "page-changed",
      "value-refused",
      "button-disabled",
      "not-allowed",
      "not-pressed",
    ]),
  }),
]);
/**
 * The answer to `login.choice-code.choose`: whether every named choice was chosen, and, where the
 * button was to be pressed after them, whether it was, or the page sent them `itself`, or why
 * neither (`ChoicePressMiss`): `not-taken` when a picture's click changed nothing that shows, and
 * `touched` when the person used the page meanwhile.
 */
export const choiceCodeResultSchema = v.strictObject({
  ok: v.boolean(),
  press: v.optional(
    v.variant("ok", [
      v.strictObject({ ok: v.literal(true), itself: v.optional(v.literal(true)) }),
      v.strictObject({
        ok: v.literal(false),
        reason: v.picklist([
          ...choicePressMisses,
          "not-taken",
          "touched",
          "page-changed",
          "button-disabled",
          "not-allowed",
          "not-pressed",
        ]),
      }),
    ]),
  ),
});
/**
 * The answer to `login.timed-out.look` (ADR 0031 amendment of 2026-12-28): whether the page is
 * such a notice, with its URL and its control's `href`, which a button has none of; not `ok`
 * when it was cancelled or never became quiet.
 */
export const timedOutLookResultSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(false) }),
  v.variant("shows", [
    v.strictObject({ ok: v.literal(true), shows: v.literal(false) }),
    v.strictObject({
      ok: v.literal(true),
      shows: v.literal(true),
      url: href,
      href: v.optional(href),
    }),
  ]),
]);
/** The answer to `login.timed-out.press`: whether the control was pressed. */
export const timedOutPressResultSchema = v.strictObject({ ok: v.boolean() });
/**
 * The answer to `login.logout.click` (ADR 0063): whether the control was pressed, and why
 * not: it named no shown element or several, its names say it logs out elsewhere or ends
 * the account (`unsafe`), or the page changed or the command was cancelled first.
 */
export const logoutClickResultSchema = v.strictObject({
  ok: v.boolean(),
  reason: v.optional(v.picklist(["missing", "ambiguous", "unsafe", "page-changed", "cancelled"])),
  /** With `watchMs`, how the page reacted within it: `none` when it did not. */
  reacted: v.optional(v.picklist(["navigated", "dialog", "changed", "none"])),
});
/** The answer to `login.logout.local` (ADR 0063). */
export const localLogoutResultSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true), target: logoutTargetSchema }),
  v.strictObject({
    ok: v.literal(false),
    reason: v.picklist(["none", "ambiguous", "unlocated"]),
  }),
]);
/**
 * The answer to `login.entry.check`, for the page after an entry press (ADR 0031). `signIn`
 * also holds for an input that asks for an account identifier alone (ADR 0016).
 */
export const entryCheckResultSchema = v.strictObject({
  ok: v.literal(true),
  signIn: v.boolean(),
  start: v.boolean(),
  signUp: v.boolean(),
  /**
   * Without a sign-in input, a list of accounts the page shows (ADR 0028), as it would be
   * announced: `names` without an email listed, and `other` for a control for another
   * account. A passkey-only recipe's page is repaired as such a list (ADR 0079).
   */
  list: v.optional(
    v.strictObject({
      names: v.optional(
        v.pipe(v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(64))), v.maxLength(32)),
      ),
      other: v.optional(v.literal(true)),
    }),
  ),
});
/** The answer to `login.state`: the page signs as flags only (ADR 0029). */
export const stateResultSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    signs: v.strictObject({
      password: v.boolean(),
      code: v.boolean(),
      /** With `nextCode` asked: the shown code inputs are empty, or the page refused a code. */
      nextCode: v.optional(v.picklist(["empty", "refused"])),
      captcha: v.boolean(),
      /** The shown CAPTCHA has not been solved yet (ADR 0029 amendment of 2026-11-07). */
      captchaUnsolved: v.optional(v.literal(true)),
      /** It is, or is also, a picture's characters (ADR 0029 amendment of 2026-12-30). */
      captchaPicture: v.optional(v.literal(true)),
      /** The page is only a robot check in place of the site's (ADR 0029 amendment of 2026-12-30). */
      robotCheck: v.optional(v.literal(true)),
      invalid: v.boolean(),
      alert: v.boolean(),
      /** Why `alert` does not hold on a sign-in form shown again, for the log only. */
      alertMiss: v.optional(v.picklist(alertMisses)),
      username: v.optional(v.boolean()),
      /** With a `masked` account: the page shows another one (`pageShowsOther`). */
      other: v.optional(v.literal(true)),
    }),
    /** With `own` asked: `code` holds only because of the login's own sign-in inputs. */
    ownCode: v.optional(v.literal(true)),
    /** With `own`: a modal dialog is open that holds none of those elements. */
    modal: v.optional(v.literal(true)),
    /** Whether the document has finished loading; the login completes only then. */
    loaded: v.boolean(),
    /**
     * The HTTP status of the document's own load when it is an error (400 to 599) and the
     * document shows something (ADR 0029 amendment of 2026-12-25, an error page).
     */
    errorStatus: v.optional(v.pipe(v.number(), v.integer(), v.minValue(400), v.maxValue(599))),
    /**
     * The HTTP status, 429 or 500 to 599, that the site answered a request of the page's
     * scripts with since Pateat's press there (ADR 0029 amendment of 2026-12-30).
     */
    refusedStatus: v.optional(v.pipe(v.number(), v.integer(), v.minValue(429), v.maxValue(599))),
  }),
  v.strictObject({ ok: v.literal(false) }),
]);
export const observationSchema = v.strictObject({
  path: v.string(),
  targets: v.pipe(v.array(targetStateSchema), v.maxLength(24)),
  /**
   * With `signIn` asked: whether the page has finished loading, and whether it shows a
   * visible writable password input (`password`) or an email input or one marked for a
   * username or an email address (`identifier`) that is none of the asked targets, outside
   * any form with a `new-password` or `one-time-code` input.
   */
  signIn: v.optional(
    v.strictObject({
      loaded: v.boolean(),
      password: v.boolean(),
      identifier: v.boolean(),
      /**
       * An `identifier` input that asks for the account: the page's only input to type
       * into, or one with a password input in its form (ADR 0026, amendment of 2026-11-20).
       */
      signInIdentifier: v.boolean(),
      /**
       * The page's only field is a password input marked `new-password`, and its words are
       * those of a sign-in page (`signInPage`, ADR 0018 amendment of 2026-12-25).
       */
      newPassword: v.optional(v.literal(true)),
      /**
       * The page shows no text yet, as a page still rendering in place: the RP return waits
       * for it to describe something (ADR 0026, amendment of 2026-11-20).
       */
      blank: v.boolean(),
    }),
  ),
  /** With `explain` asked: per target, the check that decided its state. */
  checks: v.optional(v.pipe(v.array(targetCheckSchema), v.maxLength(24))),
});
