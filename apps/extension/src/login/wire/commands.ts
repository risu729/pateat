import * as v from "valibot";
import { ssoCommandSchemas } from "../sso-operation-wire";
import {
  codeChoicesSchema,
  datePartSchema,
  listClickSchema,
  loginFieldTargetSchema,
  loginOperationSchema,
  loginOriginSchema,
  loginMarkerTargetSchema,
  loginTargetSchema,
  logoutPurposeSchema,
  MAX_CODE_CHOICES,
} from "@pateat/contracts";
import {
  CAPTCHA_ROUND_MS,
  DESCRIBED_WATCH_MAX_MS,
  ENTRY_SIGN_IN_WAIT_MS,
  LOGIN_STEP_WAIT_MS,
  LOGOUT_REACTION_MS,
  SENT_CODE_WATCH_MAX_MS,
} from "./constants";
import {
  hostList,
  href,
  id,
  inPlaceNextSchema,
  loginSecretKinds,
  path,
  questionSchema,
  targetRequirementSchema,
} from "./primitives";
import { loginReadinessSchema } from "./readiness";

/**
 * What a chooser's login needs to choose on its list (ADR 0028): the chosen item's
 * username, the other matching items' usernames and the chooser's buttons. The usernames
 * never leave the content script.
 */
const listInputSchema = v.strictObject({
  username: v.pipe(v.string(), v.maxLength(4096)),
  others: v.pipe(v.array(v.pipe(v.string(), v.maxLength(4096))), v.maxLength(32)),
  /** Whether `others` holds every other matching item's username; else no masked text fits. */
  othersComplete: v.boolean(),
  other: v.optional(loginTargetSchema),
  continue: v.optional(loginTargetSchema),
});

/** What a fill value of a split detail (ADR 0061) says about the input it goes into. */
const splitPartEntries = {
  /**
   * A card number's or PIN's digit group goes only into an input whose `maxlength` is this,
   * the group's length, or the last group's input's when its digits are fewer.
   */
  group: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(19))),
  /** A split date's part, whose range a select's option values must lie in. */
  part: v.optional(datePartSchema),
  /** A card expiry year, which a select may write with two or four digits. */
  shortYear: v.optional(v.literal(true)),
};

export const commandSchema = v.variant("type", [
  ...ssoCommandSchemas,
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.fill.change"),
    token: id,
    timeoutMs: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(LOGIN_STEP_WAIT_MS)),
    /**
     * A sign-in fill's next step (ADR 0035): answered once it is ready, else at the next
     * sign of a change of the page. With `settled`, it was ready before the fill already,
     * and only a move of the page to another path answers.
     */
    readiness: v.optional(loginReadinessSchema),
    settled: v.optional(v.literal(true)),
    /** Learned handlers not entered yet (ADR 0061): answered too once one of them shows. */
    handlers: v.optional(v.pipe(v.array(loginReadinessSchema), v.minLength(1), v.maxLength(8))),
    /**
     * The worker found nothing to do after the previous answer: the page waits for its next
     * change before it reads the steps again, so a disagreement never repeats at once.
     */
    changed: v.optional(v.literal(true)),
  }),
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.observe"),
    token: id,
    path: v.string(),
    // A signed-in marker may name a link by its path (ADR 0029).
    targets: v.pipe(v.array(loginMarkerTargetSchema), v.maxLength(24)),
    /**
     * Per target, what its one element must be to count as `unique`
     * (`targetRequirementSchema`); otherwise it is `unusable`. Without it, any one element
     * counts, hidden or not.
     */
    require: v.optional(v.pipe(v.array(targetRequirementSchema), v.maxLength(24))),
    /**
     * Per target, whether a text locator may also name a link by its text, as for an
     * account switch: set for a completion marker, which may be a link (ADR 0018).
     */
    links: v.optional(v.pipe(v.array(v.boolean()), v.maxLength(24))),
    /**
     * Per target, whether hidden elements count when an attribute or `autocomplete` locator
     * names several (`findTargets`): set for a signed-in marker and the elements it needs
     * missing (ADR 0029), which keep counting every copy (ADR 0037 amendment of
     * 2026-10-22).
     */
    hidden: v.optional(v.pipe(v.array(v.boolean()), v.maxLength(24))),
    /**
     * A login is running: a signed-in marker (a target with `links`) shown on a page that
     * asks for a one-time code or where to send it (`pageAsksForCode`) answers `unusable`,
     * as it proves nothing there (ADR 0029 amendment of 2026-12-24).
     */
    signingIn: v.optional(v.literal(true)),
    /**
     * Also answer `signIn`: whether the page has loaded and which sign-in inputs other than
     * `targets` it shows, to continue a recipe on (ADR 0018).
     */
    signIn: v.optional(v.literal(true)),
    /** Also answer `checks`, why each target has its state, for the log (ADR 0019). */
    explain: v.optional(v.literal(true)),
  }),
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.execute"),
    token: id,
    operation: loginOperationSchema,
    values: v.pipe(
      v.array(
        v.strictObject({
          slot: id,
          value: v.pipe(v.string(), v.maxLength(4096)),
          /** Secret values fill only matching inputs; other values fill any writable input. */
          secret: v.optional(v.picklist(loginSecretKinds)),
          /**
           * A secret question's answer goes in only while the input still asks this
           * field's question (ADR 0061), checked just before it is typed.
           */
          question: v.optional(questionSchema),
          ...splitPartEntries,
        }),
      ),
      v.maxLength(20),
    ),
    /**
     * The selected account's username, sent only with a fill of a secret but no username,
     * and with the click of a login that started at a `passkey` handler, compared just
     * before its press (ADR 0049 amendment of 2026-12-19). The page must not show another
     * account; it never leaves the content script.
     */
    account: v.optional(v.strictObject({ username: v.pipe(v.string(), v.maxLength(4096)) })),
    /** The recipe's account switch, clicked when the page shows another account. */
    accountSwitch: v.optional(loginTargetSchema),
    /**
     * With `account`: the page may show no identifier yet, and the fill's own click
     * follows on its path, so the comparison may wait for that click (ADR 0049 amendment
     * of 2026-11-03). Never for a fill-only login, a software keyboard's or a code's fill,
     * whose page may submit without that click.
     */
    accountAtPress: v.optional(v.literal(true)),
    /**
     * With the code's fill, and the click after it, of a login that started at that code's
     * handler (ADR 0049 amendment of 2026-12-24): the page is read again as at the start
     * (`codePageMiss`), and before the fill the code's inputs are still empty, the page's
     * words still name the code's source, and its header and navigation are compared with
     * `account` too, whose person may be signed in there. Otherwise nothing is typed or
     * pressed. `moved-totp` is the code of a login held by a page of another origin of its
     * site (ADR 0022 amendment of 2026-12-25), whose words may name no source, only never
     * say that the code was sent, and which may show an amount outside the code's own form
     * (amendment of 2026-12-26). `step-totp` is the code of a login whose first step types it
     * alone (amendment of 2027-01-01): its words may name no source, only never say that the
     * code was sent, and neither another text input nor an amount outside the code's form counts.
     */
    codeStart: v.optional(v.picklist(["sent-code", "totp", "moved-totp", "step-totp"])),
    /**
     * Without the recipe's switch: the page's own control for another account may be
     * clicked when the page shows another account (ADR 0078).
     */
    otherSwitch: v.optional(v.literal(true)),
    /**
     * With a chooser's click on its list (ADR 0028): the click goes to the element the
     * list's choice names, and only when that choice is `click`.
     */
    list: v.optional(v.strictObject({ ...listInputSchema.entries, click: listClickSchema })),
    /**
     * With a `totp` handler's code fill (ADR 0027): the button that submits the code. The
     * fill then watches for the page submitting the code by itself before it answers.
     * Without `submit`, with the fill of a `totp` handler without a button (`effect:
     * "submit"`, ADR 0027 amendment of 2026-10-23): the code is typed as a person types it,
     * one digit per input for a split code, and its last character is the submission.
     */
    code: v.optional(v.strictObject({ submit: v.optional(loginTargetSchema) })),
    /**
     * With `code`: the code goes into a page after the login and nothing sends it (ADR 0035
     * amendment of 2026-12-25).
     */
    confirmCode: v.optional(v.literal(true)),
    /**
     * With a verification page's fill of an authenticator app's code (ADR 0035 amendment of
     * 2026-12-31): `awaited` when a code sent to the person is awaited for the page's field,
     * so only one that names such an app takes this code; `reset` on a page that resets a
     * password (amendment of 2027-01-02).
     */
    appCode: v.optional(
      v.strictObject({
        awaited: v.optional(v.literal(true)),
        reset: v.optional(v.literal(true)),
      }),
    ),
    /**
     * With a verification page's fill (same amendment): the page may go on or send its form by
     * itself once the value is in, which refuses nothing.
     */
    goesOn: v.optional(v.literal(true)),
    /**
     * With a `detail` handler's fill (ADR 0061): the input's choosing radio button is
     * checked first, in the same task as the fill (`chooseFor`).
     */
    choose: v.optional(v.literal(true)),
    /**
     * With a `password` handler's click (ADR 0048): the button is pressed only while it,
     * read in the same task as the press, names the password as the way to confirm the
     * sign-in as `password-choice` takes it (`namesPasswordChoice`, or with an accessible
     * name `namesPasswordControl`); otherwise nothing is pressed and the step fails as one
     * whose target is missing. A click whose target is named by its accessible name is
     * pressed only with it.
     */
    passwordChoice: v.optional(v.literal(true)),
    /**
     * With an `authenticator` handler's click (ADR 0081): the button is pressed only while
     * it, read in the same task as the press, still names an authenticator app's code as
     * `authenticator-choice` takes it; otherwise nothing is pressed and the step fails as
     * one whose target is missing.
     */
    authenticatorChoice: v.optional(v.literal(true)),
    /**
     * With an `email-code` handler's click (ADR 0092 amendment of 2026-12-25): the button is
     * pressed only while its page passes `email-code-choice`, read in the same task.
     */
    emailCodeChoice: v.optional(v.literal(true)),
    /** With it, that page must pass `email-code-choice-strict` (amendment of 2026-12-30). */
    emailCodeStrict: v.optional(v.literal(true)),
    /**
     * With the click that has the site send a one-time code where the page shows (ADR 0092
     * amendment of 2026-12-30): the item's username when it is an email address and the page
     * compares it, and the channel the login waits on. Read in the task of the press: nothing is
     * pressed on a page whose address cannot be that username, or that sends the code another
     * way.
     */
    destination: v.optional(
      v.strictObject({
        username: v.optional(v.pipe(v.string(), v.maxLength(4096))),
        channel: v.optional(v.literal("email")),
      }),
    ),
    /**
     * With the click of a `passkey` handler whose button a step of the recipe clicks on the
     * same path too (ADR 0049 amendment of 2026-12-26): the button is pressed only while its
     * page passes `passkey-heading-button`, read in the same task, so never on the page of
     * that step.
     */
    passkeyPage: v.optional(v.literal(true)),
    /**
     * With a `sent-code` handler's fill, and the click after it, once the login, or the person
     * it left the choice to, chose on the page before where its code goes (ADR 0092 amendment
     * of 2026-12-24): the page's words need not say the code was sent, only name no
     * authenticator app. After the person's own steps the page must also be a sign-in's code
     * page, as at a start (`codePageMiss`), before the fill and before the click.
     */
    codeChosen: v.optional(v.picklist(["login", "person"])),
    /**
     * With the click that submits a one-time code in the page itself, not a frame: a dialog the page then opens that asks only
     * whether to stay signed in is answered without it (`staySignedInAnswer`, ADR 0092
     * amendment of 2026-12-25).
     */
    codeSubmit: v.optional(v.literal(true)),
    /**
     * With an advance whose next step is on its own path (ADR 0013): that step's elements,
     * measured in the same task as the click or the fill's first input, just before it. The
     * answer reports them as `before`.
     */
    next: v.optional(inPlaceNextSchema),
    /**
     * With an advance where another layout of the recipe goes on along the same steps (ADR
     * 0060): that layout's next step on the advance's path, measured as `next` is. The answer
     * reports them as `siblingsBefore`, in this order.
     */
    siblings: v.optional(v.pipe(v.array(inPlaceNextSchema), v.maxLength(2))),
    /**
     * With the press of a page's passkey button that the login may go on from without a
     * passkey (ADR 0034 amendment of 2026-12-25), or after typing the identifier it then
     * asks for (ADR 0027 amendment of 2026-12-30): the page's registrable site, whose
     * answers to the page's scripts are followed from the press on (`login.responses`). With
     * a press that sends the password too, for `refusedStatus` (ADR 0029 amendment of
     * 2026-12-30).
     */
    responses: v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(253))),
  }),
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.await"),
    token: id,
    readiness: loginReadinessSchema,
    timeoutMs: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(LOGIN_STEP_WAIT_MS)),
  }),
  v.strictObject({ version: v.literal(1), type: v.literal("login.cancel"), token: id }),
  /** Withdraw one native attempt without cancelling same-document SSO inspection/effects. */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.native.cancel"),
    token: id,
    attemptId: id,
  }),
  /**
   * The popup's **Fill** of a personal detail (ADR 0061): types each value into the one
   * writable input its `target` names on `path`, or chooses its option in a select for a
   * split date's part, after checking the first input's choosing radio button, and with `press`
   * presses the page's button once. Every input is checked before any is filled. Outside any
   * login: no operation, and no submission it counts.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.detail.fill"),
    token: id,
    path,
    /** The pending, document-bound fill whose destinations the background authorizes. */
    fillId: id,
    expiresAt: v.pipe(v.number(), v.integer(), v.minValue(0)),
    origin: loginOriginSchema,
    /** The shown handler button, checked for a submitter's `formaction` before filling. */
    submit: loginTargetSchema,
    fields: v.pipe(
      v.array(
        v.strictObject({
          target: loginFieldTargetSchema,
          value: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
          secret: v.optional(v.picklist(loginSecretKinds)),
          question: v.optional(questionSchema),
          ...splitPartEntries,
        }),
      ),
      v.minLength(1),
      v.maxLength(6),
    ),
    /** The login item's username: the page must not show another account. */
    account: v.optional(v.strictObject({ username: v.pipe(v.string(), v.maxLength(4096)) })),
    /**
     * Press the button once the values are in (ADR 0061 amendment of 2027-01-01), unless one of
     * `others`, the inputs of the page's other details, still waits for a value.
     */
    press: v.optional(
      v.strictObject({ others: v.pipe(v.array(loginFieldTargetSchema), v.maxLength(18)) }),
    ),
  }),
  /**
   * The tab had a login of the top document's site: the document says from now on what its pages
   * show of money and how the next ones are reached, before its admission is decided (ADR 0035
   * amendment of 2027-01-01).
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.pages.watch"),
    token: id,
  }),
  /**
   * A login of the top document's origin signed in here: the document says from now on when it
   * shows a page that asks only for the birth date to confirm it (`birthDateShownSchema`).
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.birth-date.watch"),
    token: id,
  }),
  /**
   * Types the birth date into the inputs of a page on `path` that asks for nothing else, and
   * presses its one button, once (ADR 0035 amendment of 2026-12-31). The document finds both
   * itself, and asks before it types and before it presses (`birthDateAuthorizeSchema`).
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.birth-date.fill"),
    token: id,
    fillId: id,
    path,
    origin: loginOriginSchema,
    expiresAt: v.pipe(v.number(), v.integer(), v.minValue(0)),
    date: v.strictObject({
      year: v.pipe(v.string(), v.regex(/^\d{4}$/u)),
      month: v.pipe(v.string(), v.regex(/^\d{2}$/u)),
      day: v.pipe(v.string(), v.regex(/^\d{2}$/u)),
    }),
    /** The login item's username: the page must not show another account. */
    account: v.optional(v.strictObject({ username: v.pipe(v.string(), v.maxLength(4096)) })),
  }),
  /**
   * Whether the page on `path` only confirms who the person is by `value` in the one field
   * `target` names, still empty (ADR 0035 amendment of 2026-12-31). From then on the document
   * notes whether the page sends its form by itself.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.identity.look"),
    token: id,
    pressId: id,
    path,
    origin: loginOriginSchema,
    target: loginFieldTargetSchema,
    /** The login's password, or the vault field by its name and the question it answers. */
    value: v.union([
      v.strictObject({ password: v.literal(true) }),
      v.strictObject({
        name: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
        question: v.optional(questionSchema),
      }),
    ]),
  }),
  /**
   * Presses the one button of the page that `login.identity.look` found, once, now that Pateat
   * typed `value` into its field. The document reads the page anew and asks right before it
   * presses (`identityAuthorizeSchema`).
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.identity.press"),
    token: id,
    pressId: id,
    expiresAt: v.pipe(v.number(), v.integer(), v.minValue(0)),
    value: v.pipe(v.string(), v.minLength(1), v.maxLength(4096)),
    /** The login item's username: the page must not show another account. */
    account: v.optional(v.strictObject({ username: v.pipe(v.string(), v.maxLength(4096)) })),
  }),
  /**
   * Which of the login item's answer fields, each by its name or by the question the owner
   * confirmed for it, is the secret question shown beside `target` (ADR 0061); page text
   * never leaves the document.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.detail.question"),
    token: id,
    path,
    target: loginFieldTargetSchema,
    names: v.pipe(v.array(questionSchema), v.maxLength(100)),
  }),
  /**
   * What the page shows beside the card detail input `target` and in its title (ADR
   * 0061): the last four digits of masked card numbers and card brands, never its text.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.detail.card"),
    token: id,
    path,
    target: loginFieldTargetSchema,
  }),
  /**
   * Where the option that a `code-destination` handler's page has Pateat choose, or with
   * `emailCodeChoice` the button that passes `email-code-choice`, and with `emailCodeStrict`
   * `email-code-choice-strict`, sends the code (ADR 0092 amendment of 2026-12-30), and whether
   * the address it shows can be `username`, given only once the page answered `uncompared`.
   * Neither leaves the document.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.destination.option"),
    token: id,
    path,
    target: loginTargetSchema,
    emailCodeChoice: v.optional(v.literal(true)),
    emailCodeStrict: v.optional(v.literal(true)),
    username: v.optional(v.pipe(v.string(), v.maxLength(4096))),
  }),
  /**
   * Asks what a chooser's login would click on the list this document shows (ADR 0028),
   * without clicking anything.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.choose"),
    token: id,
    path,
    list: listInputSchema,
  }),
  /**
   * Asks which of `usernames` equals the value the page itself put into the account input
   * `targets` name, else shows beside `beside`, before anyone typed (ADR 0028 amendments
   * of 2026-10-23 and 2026-12-25). Answered once per document; only
   * the index leaves the content script.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.site.account"),
    token: id,
    path,
    targets: v.pipe(v.array(loginFieldTargetSchema), v.maxLength(8)),
    /** Password inputs, beside which the page shows its account as text. */
    beside: v.exactOptional(
      v.pipe(v.array(loginFieldTargetSchema), v.minLength(1), v.maxLength(8)),
    ),
    /** The same for inputs of an authenticator app's code. */
    codes: v.exactOptional(v.pipe(v.array(loginFieldTargetSchema), v.minLength(1), v.maxLength(8))),
    /** Compares the only account the page lists instead, once it is quiet. */
    list: v.exactOptional(v.literal(true)),
    usernames: v.pipe(
      v.array(v.pipe(v.string(), v.maxLength(4096))),
      v.minLength(2),
      v.maxLength(32),
    ),
  }),
  /**
   * Clicks the account switch a `wrong-account` result of `operationId` reported as
   * `switchable`, once the attempt has recorded the switch.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.switch"),
    token: id,
    operationId: id,
  }),
  /**
   * Describes the page without values: a login page to generate a recipe from, or the
   * page after a generated recipe's final submission (ADR 0018).
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.extract"),
    token: id,
    /**
     * `passkey-heading` is a passkey page whose step button ("Continue") only a heading that
     * names a passkey sign-in makes one, sent for a recipe's start-page repair (ADR 0049
     * amendment of 2026-12-20).
     */
    page: v.picklist([
      "login",
      "signed-in",
      "accounts",
      "entry",
      "passkey",
      "passkey-heading",
      "logout",
    ]),
    /**
     * For a list of accounts (ADR 0028): the shown texts that equal a matching item's
     * username that is not an email, hidden from the observation as `[account]`.
     */
    names: v.optional(
      v.pipe(v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(64))), v.maxLength(32)),
    ),
    /**
     * For a login page that continues a recipe (ADR 0018): the fields the recipe already
     * fills on this path. One of them shown read-only or disabled, as an email address shown
     * again beside the password, is left out rather than making the page incomplete. For a
     * judged page (`signed-in`), those the recipe locates by its sign-in form, which are
     * located so there too (ADR 0037 amendment of 2026-12-25).
     */
    known: v.optional(v.pipe(v.array(loginFieldTargetSchema), v.maxLength(24))),
    /**
     * For a page without a login form (`entry`, ADR 0031): the hosts the worker found on
     * the page's site among those `login.entry.hosts` listed. A link elsewhere is left out.
     */
    onSite: v.optional(hostList),
    /** With the texts that say what a login page's buttons sign in with (`nearButtons`). */
    signOn: v.optional(v.literal(true)),
    /**
     * The description goes to the service (ADR 0016): a frame that does not show in the
     * tab's page answers `frame-hidden` instead (ADR 0086).
     */
    shown: v.optional(v.literal(true)),
  }),
  /**
   * After a judged page whose description had nothing to send (`no-candidates`), as a page
   * still loading shows (ADR 0027 amendment of 2026-11-04): the document reports once, with
   * `login.document.described`, when a page after the sign-in (`signed-in`) would describe
   * something, checking at each change of the page (ADR 0082) for up to `timeoutMs`, or,
   * with `layers`, when it shows only click layers too (ADR 0029 amendment of 2026-11-28).
   * With `modals`, it reports instead once a modal dialog open when it began closes (ADR
   * 0029 amendment of 2026-12-10). A later watch replaces it; it answers at once and never
   * mutates.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.extract.watch"),
    token: id,
    timeoutMs: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(DESCRIBED_WATCH_MAX_MS)),
    /** The page did not complete the login only because it showed no click layers. */
    layers: v.optional(v.literal(true)),
    /**
     * Reports once the page no longer shows nothing (the `signIn` reading's `blank`):
     * visible text, also in shadow trees, or something to describe (ADR 0026, amendment
     * of 2026-11-20).
     */
    shown: v.optional(v.literal(true)),
    /**
     * Reports once one of the modal dialogs open when the watch began (`openModals`) is
     * no longer open, or at once when none is: the worker found a route's sign-in input
     * hidden in a closed dialog behind one (ADR 0029 amendment of 2026-12-10).
     */
    modals: v.optional(v.literal(true)),
  }),
  /**
   * While a login is watched in this document (ADR 0027 amendment of 2026-11-17): answers
   * the digest of its first shown code field (`codePageDigest`), then reports once, with
   * `login.document.code-changed`, when the digest differs from `baseline` (the one the
   * worker kept, else the one it answered), checking at each change of the page (ADR 0082)
   * for up to `timeoutMs`. A later watch replaces it; it never mutates.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.code.watch"),
    token: id,
    baseline: v.optional(v.pipe(v.string(), v.regex(/^[0-9a-f]{16}$/u))),
    /** Also a text input that nothing marks as a code's (ADR 0092 amendment of 2026-12-25). */
    plain: v.optional(v.literal(true)),
    timeoutMs: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(DESCRIBED_WATCH_MAX_MS)),
  }),
  /**
   * After the code of a login held by a page of another origin went in (ADR 0022 amendment
   * of 2026-12-25): answers `ok` once the page shows neither the code's `field` nor any
   * password input, code input or CAPTCHA, read at each of its changes, and whether it
   * left `path` in place; not `ok` when `timeoutMs` ran out first.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.code.gone"),
    token: id,
    path,
    field: loginFieldTargetSchema,
    timeoutMs: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(LOGIN_STEP_WAIT_MS)),
  }),
  /**
   * While the login waits for a code sent to the person (ADR 0092): reports once, with
   * `login.document.code-typed`, when the person types into the code input `target` on
   * `path`, or into another of the code's text inputs, by a trusted event, for up to
   * `timeoutMs`; without `target`, into any text input of the page the person's choice of the
   * code's address led to (ADR 0092 amendment of 2026-12-24). It never reads a value. A later watch, or the login's end or watch, stops
   * it; the document keeps whether the person typed, and refuses the code's fill if so.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.sent-code.watch"),
    token: id,
    path,
    target: v.optional(loginFieldTargetSchema),
    timeoutMs: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(SENT_CODE_WATCH_MAX_MS)),
  }),
  /**
   * Chooses the pictures or checkboxes at the places `chosen` of `names`, while the page on
   * `path` shows just those and nothing is chosen (ADR 0092 amendment of 2026-12-31). With
   * `press` it then presses the page's one button that sends them, once, when the page took every
   * choice (`choicePress`, third amendment of that day), and asks right before
   * (`choiceAuthorizeSchema`); `login` says that a login of the tab stopped at the page. It
   * presses no other control.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.choice-code.choose"),
    token: id,
    path,
    names: codeChoicesSchema,
    chosen: v.pipe(
      v.array(v.pipe(v.number(), v.integer(), v.minValue(0))),
      v.minLength(1),
      v.maxLength(MAX_CODE_CHOICES),
    ),
    press: v.optional(
      v.strictObject({
        id,
        expiresAt: v.pipe(v.number(), v.integer(), v.minValue(0)),
        login: v.optional(v.literal(true)),
      }),
    ),
  }),
  /**
   * How long the page's scripts have been without an answer of their own site since one came
   * back with an HTTP error after the press (`responses`).
   */
  v.strictObject({ version: v.literal(1), type: v.literal("login.responses"), token: id }),
  /** The document's title, which a wait for a code sent to the person sends (ADR 0092). */
  v.strictObject({ version: v.literal(1), type: v.literal("login.title"), token: id }),
  /** Lists the hosts the page's terms and privacy links lead to (ADR 0092, 2026-12-25). */
  v.strictObject({ version: v.literal(1), type: v.literal("login.terms.hosts"), token: id }),
  /** Lists the hosts the page's URL and its links name (ADR 0031). */
  v.strictObject({ version: v.literal(1), type: v.literal("login.entry.hosts"), token: id }),
  /**
   * Waits up to `timeoutMs` for an entry recipe's target to name exactly one element and
   * describes it, for the worker's checks before the press (ADR 0031). Never clicks.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.entry.inspect"),
    token: id,
    target: loginTargetSchema,
    timeoutMs: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(LOGIN_STEP_WAIT_MS)),
  }),
  /**
   * Presses the entry the worker checked, only while the page's URL is still `url` and the
   * target still names exactly one element: a link whose `href` is still `href`, or, without
   * `href`, a button (ADR 0031).
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.entry.press"),
    token: id,
    target: loginTargetSchema,
    href: v.optional(href),
    url: href,
  }),
  /**
   * Asks, once the page loaded and is quiet, whether it only says that its session timed out
   * and shows one control that leads back into the site (ADR 0031 amendment of 2026-12-28).
   * Never clicks.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.timed-out.look"),
    token: id,
    timeoutMs: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(LOGIN_STEP_WAIT_MS)),
  }),
  /**
   * Presses that control, only while the page's URL is still `url`, it is still such a page
   * and the control is a link whose `href` is still `href`, or, without `href`, a button.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.timed-out.press"),
    token: id,
    href: v.optional(href),
    url: href,
  }),
  /**
   * Waits up to `timeoutMs` for a logout recipe's target (ADR 0063) to name a shown element
   * and presses it when it names exactly one whose names say nothing more than `purpose`
   * (`safeLogoutControl`), only while the page's URL is still the one the command found.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.logout.click"),
    token: id,
    target: loginTargetSchema,
    /** What the click is for: a control whose name says more is never pressed (ADR 0063). */
    purpose: logoutPurposeSchema,
    timeoutMs: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(LOGIN_STEP_WAIT_MS)),
    /**
     * After the press, how long to watch the page for a reaction: the URL changing, a new
     * open dialog or menu, or the control going away (ADR 0063, owner 2026-10-23).
     */
    watchMs: v.optional(
      v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(LOGOUT_REACTION_MS)),
    ),
  }),
  /**
   * Finds the page's one control that says it logs out of this site, by its words, and
   * answers its locator (ADR 0063); the page's text never leaves it otherwise.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.logout.local"),
    token: id,
    /**
     * The hosts the worker found on the page's site among those `login.entry.hosts`
     * listed: a logout link elsewhere is not this site's.
     */
    onSite: hostList,
  }),
  /**
   * Waits up to `timeoutMs` on the page after an entry press for a sign-in input or one of
   * `starts` ready, then reports those and whether a sign-up form shows (ADR 0031). With
   * `pressed`, asks the pressed document itself, only while its URL is still that one: an
   * input for an identifier the page showed beside others before the press does not count.
   * With `accounts`, a list of accounts beside a control for another one (ADR 0028) ends the
   * wait too.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.entry.check"),
    token: id,
    pressed: v.optional(v.strictObject({ url: href })),
    accounts: v.optional(v.literal(true)),
    starts: v.pipe(v.array(loginReadinessSchema), v.maxLength(32)),
    timeoutMs: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(ENTRY_SIGN_IN_WAIT_MS)),
  }),
  /**
   * Reads the page signs of ADR 0029 after an effect step that no check explained. The
   * username, when given, is compared with the header and navigation and never leaves the
   * content script. `fields`, the route's sign-in elements, is given for the first new
   * top document after a password submission that shows the sign-in form again: F1 and F2
   * are then read on those of them that are shown writable inputs, and on the alerts next
   * to them, without an earlier reading to compare with.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.state"),
    token: id,
    /**
     * `masked` also counts an all-digit username shown masked anywhere on the page, for
     * the fill of the account a verification page shows (ADR 0035, amended 2026-11-22).
     */
    account: v.optional(
      v.strictObject({
        username: v.pipe(v.string(), v.maxLength(4096)),
        masked: v.optional(v.literal(true)),
      }),
    ),
    fields: v.optional(v.pipe(v.array(loginTargetSchema), v.maxLength(24))),
    /** The login's sign-in inputs, which are not a code step's though one may look like it. */
    own: v.optional(v.pipe(v.array(loginTargetSchema), v.maxLength(24))),
    /**
     * The same inputs, on a page that shows none of them as a sign-in's. An input one finds
     * there that names itself a code's asks for the code (ADR 0029 amendment of 2026-12-25).
     */
    swapped: v.optional(v.pipe(v.array(loginTargetSchema), v.maxLength(24))),
    /** Asks what the shown code inputs say of the next code (ADR 0027 amendment of 2026-12-27). */
    nextCode: v.optional(v.literal(true)),
    /**
     * Reads the page once its document has loaded, waiting for its `load` event at most
     * this many milliseconds (ADR 0029, amended 2026-11-03; ADR 0082).
     */
    loadWithinMs: v.optional(
      v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(LOGIN_STEP_WAIT_MS)),
    ),
    /**
     * Reads the page once it no longer shows an unsolved CAPTCHA, checking that only when the
     * page changes, at most this many milliseconds (ADR 0029 amendment of 2026-12-26).
     */
    captchaWithinMs: v.optional(
      v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(CAPTCHA_ROUND_MS)),
    ),
  }),
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.status"),
    token: id,
    state: v.string(),
    stepIndex: v.number(),
    outcome: v.optional(v.string()),
  }),
]);
