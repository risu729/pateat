import * as v from "valibot";
import { loginDocumentSchema } from "../login/account";
import { recipeLayoutKeySchema } from "../login/route-schema";
import {
  integer,
  MAX_ATTEMPT_STEPS,
  WATCH_PATH_MAX,
  identifier,
  MAX_RECIPE_STEPS,
  MAX_RECIPE_EFFECTS,
  MAX_ATTEMPT_SUBMISSIONS,
} from "./schema-primitives";

export const loginAttemptEventSchema = v.variant("type", [
  v.strictObject({ type: v.literal("RESOLVE") }),
  v.strictObject({ type: v.literal("FILL_EXPIRED") }),
  v.strictObject({ type: v.literal("FILL_DONE") }),
  v.strictObject({ type: v.literal("FILL_CONTINUING"), after: integer(MAX_ATTEMPT_STEPS) }),
  v.strictObject({ type: v.literal("FILL_UNCONTINUED"), after: integer(MAX_ATTEMPT_STEPS) }),
  v.strictObject({ type: v.literal("FILL_PROGRESS"), stepIndex: integer(MAX_ATTEMPT_STEPS) }),
  v.strictObject({
    type: v.literal("FILL_BASELINE"),
    nextStep: integer(MAX_ATTEMPT_STEPS),
    path: v.pipe(v.string(), v.startsWith("/"), v.maxLength(WATCH_PATH_MAX)),
    ready: v.boolean(),
  }),
  v.strictObject({
    type: v.literal("PREPARE"),
    operationId: identifier,
    kind: v.picklist(["fill", "click", "wait", "assert"]),
    effect: v.optional(v.picklist(["prepare", "advance", "submit"])),
    /**
     * The step's fill may make the page submit by itself, as a PIN pad at its last key or
     * a code input at its last digit (the extension's `selfSubmitStep`).
     */
    presses: v.optional(v.literal(true)),
  }),
  v.strictObject({ type: v.literal("MUTATION_INTENT"), operationId: identifier }),
  v.strictObject({ type: v.literal("OPERATION_OK"), operationId: identifier }),
  v.strictObject({ type: v.literal("SUBMIT_INTENT"), operationId: identifier }),
  v.strictObject({ type: v.literal("SUBMITTED"), operationId: identifier }),
  v.pipe(
    v.strictObject({
      type: v.literal("OBSERVED"),
      result: v.picklist([
        "continue",
        "authenticated",
        // A sign that the sign-in failed: never a verdict on the credential (`failureShown`).
        "failure",
        "challenge",
        "unknown",
      ]),
      document: v.optional(loginDocumentSchema),
      unconfirmed: v.optional(v.literal(true)),
      /**
       * The page of a tab the login's tab opened proved the sign-in (ADR 0022 amendment of
       * 2026-12-26). It names no document: the login's own page stays its document.
       */
      openedTab: v.optional(v.literal(true)),
      /** The page still showed the pressed passkey button after Pateat answered its request. */
      passkeyRefused: v.optional(v.literal(true)),
    }),
    v.check(
      (event) => event.unconfirmed === undefined || event.result === "authenticated",
      "Only an authenticated observation can be unconfirmed",
    ),
    v.check(
      (event) =>
        event.openedTab === undefined ||
        (event.result === "authenticated" &&
          event.unconfirmed === undefined &&
          event.document === undefined),
      "An opened tab only proves a sign-in, and is no document of the login",
    ),
    v.check(
      (event) => event.passkeyRefused === undefined || event.result === "challenge",
      "Only a challenge can follow a refused passkey",
    ),
  ),
  /**
   * `signedIn`: the runtime confirmed that a top-level move to another origin finished the
   * sign-in, as after a passkey answer for that site (ADR 0022). Only an attempt that may
   * have submitted then completes; any other move to another origin ends it as before.
   * `answered`: Pateat answered a passkey request for the login that its steps do not show,
   * on its own page or on the page of another origin that held it (`maybeAnswered`).
   */
  v.strictObject({
    type: v.literal("NAVIGATED"),
    document: loginDocumentSchema,
    signedIn: v.optional(v.literal(true)),
    answered: v.optional(v.literal(true)),
  }),
  v.strictObject({ type: v.literal("INTERRUPTED") }),
  /**
   * The tab's top page is no web page Pateat can read, as `about:blank` or a browser page,
   * once the login's wait for the site ran out (ADR 0022, amended 2026-11-04): a top-level
   * attempt ends as a move to another origin would, `answered` as for `NAVIGATED`.
   */
  v.strictObject({ type: v.literal("LEFT"), answered: v.optional(v.literal(true)) }),
  v.strictObject({
    type: v.literal("FAILED"),
    reason: v.picklist(["structural-mismatch", "timeout"]),
    mutation: v.optional(v.picklist(["none", "possible"])),
    operationId: v.optional(identifier),
    document: v.optional(loginDocumentSchema),
  }),
  /**
   * The page shows another account than the selected one, found before any mutation of
   * this fill. It ends the attempt without a retry; `switched` records that the recipe's
   * account switch was clicked.
   */
  v.strictObject({
    type: v.literal("WRONG_ACCOUNT"),
    operationId: identifier,
    document: loginDocumentSchema,
    switched: v.optional(v.literal(true)),
  }),
  /**
   * The page would not accept this fill's values (ADR 0010): `before-fill` when a value
   * does not fit its input and nothing was filled, `after-fill` when the page rejected
   * a preparing fill, `code-refused` when the page kept a character of a TOTP code typed as
   * its own submission out of an input it still shows (ADR 0027 amendment of 2026-10-23),
   * so it never had the whole code. It ends the attempt without a retry, since the same
   * values would be rejected again. `challenge` marks a `detail` handler's value split over
   * several inputs that fits none of them, as when no option of a select matches its part
   * (ADR 0061), or an identifier its split inputs cannot take (`identifier-unfit`, ADR
   * 0089), where nothing was filled, or a code sent to the person that the document would
   * not type, or stopped typing once the person typed there (ADR 0092): the page is left
   * to the person as a challenge.
   */
  v.strictObject({
    type: v.literal("VALUE_REJECTED"),
    operationId: identifier,
    document: loginDocumentSchema,
    stage: v.picklist(["before-fill", "after-fill", "code-refused"]),
    challenge: v.optional(v.literal(true)),
  }),
  /**
   * The attempt takes over a newer revision of its recipe that only adds handlers or
   * signed-in markers (`extendsRecipe`, ADR 0027); the runtime checks that before sending it.
   */
  v.strictObject({
    type: v.literal("REVISED"),
    recipeRevision: integer(Number.MAX_SAFE_INTEGER - 1),
  }),
  /**
   * A page after the current effect step is about to be sent to be judged. It counts
   * against the step's pages before the request, so a restart cannot resend without
   * bound (ADR 0027). A login watched at its stop (ADR 0036) has no step in flight, so its
   * watch's pages name none.
   */
  v.strictObject({ type: v.literal("JUDGING"), operationId: v.optional(identifier) }),
  /** The page sent under `JUDGING` reached no model, so it is given back. */
  v.strictObject({ type: v.literal("UNJUDGED"), operationId: v.optional(identifier) }),
  /**
   * The watch of a login (ADR 0027) is over: it ends where it stopped, `challenge` or an
   * unknown result, and its later pages are no longer read. `abandoned`: the recipe's first
   * step showed again before the login signed in, so it ends `challenge-abandoned` from a
   * `challenge`, else `watch-abandoned`.
   */
  v.strictObject({ type: v.literal("WATCH_ENDED"), abandoned: v.optional(v.literal(true)) }),
  /**
   * The page after the final `advance` step `operationId` is about to be sent to continue
   * the recipe (ADR 0018). Recorded before the request: one request per effect step.
   */
  v.strictObject({ type: v.literal("CONTINUING"), operationId: identifier }),
  /**
   * The page at plan step `before`, the final `advance` click whose button stayed disabled
   * while a password input opened, is about to be sent to replace that click (ADR 0018
   * amendment of 2026-11-03). Recorded before the request: one request per such step.
   */
  v.strictObject({ type: v.literal("CONTINUING"), before: integer(MAX_ATTEMPT_STEPS) }),
  /** The request sent under `CONTINUING` reached no model, so it is given back. */
  v.strictObject({ type: v.literal("UNCONTINUED"), operationId: identifier }),
  v.strictObject({ type: v.literal("UNCONTINUED"), before: integer(MAX_ATTEMPT_STEPS) }),
  /**
   * The attempt takes over the revision that continues its recipe on the page after its
   * final `advance` step (`continuesRecipe`, ADR 0018): its `steps` follow that step, and
   * its `effects` grow the submission budget. The runtime checks the revision and that it
   * resolves to the attempt's account before sending it. A login whose stop lay just past
   * its plan's last step names its new stop among or just past those steps (`stopAt`, ADR
   * 0036): the step that fills the password, which never runs.
   */
  v.strictObject({
    type: v.literal("CONTINUED"),
    recipeRevision: integer(Number.MAX_SAFE_INTEGER - 1),
    steps: v.pipe(integer(MAX_RECIPE_STEPS), v.minValue(1)),
    effects: v.pipe(integer(MAX_RECIPE_EFFECTS), v.minValue(1)),
    document: loginDocumentSchema,
    stopAt: v.optional(v.pipe(integer(MAX_ATTEMPT_STEPS), v.minValue(1))),
    /** The steps before that new stop type only the account identifier (#1847). */
    identifierStop: v.optional(v.literal(true)),
    /**
     * The `steps` replace the plan's final `advance` click the attempt is at, which never
     * ran (`continuation.before`), instead of following it; that click's effect is no
     * longer counted (ADR 0018 amendment of 2026-11-03).
     */
    replacesLast: v.optional(v.literal(true)),
  }),
  /**
   * The login runs another layout of its recipe from here on (ADR 0060): one whose steps
   * before the step at hand are the attempt's own, and whose step there shows on the page
   * while the attempt's own does not. After an effect step that may have advanced, the login
   * goes on to that step, as on `OBSERVED` `continue`; with nothing in flight it stays at its
   * step. `steps` and `maxSubmissions` are the layout's, and `recipeRevision` the revision it
   * was read from. Only a `password` login on its recipe's own steps (variant 0) switches,
   * with no handler entered, no stop, no chooser and not only filling; the runtime checks the
   * layout's earlier steps and the account's plan on it before sending it.
   */
  v.strictObject({
    type: v.literal("LAYOUT"),
    layout: recipeLayoutKeySchema,
    recipeRevision: integer(Number.MAX_SAFE_INTEGER - 1),
    steps: v.pipe(integer(MAX_ATTEMPT_STEPS), v.minValue(1)),
    maxSubmissions: v.pipe(integer(MAX_ATTEMPT_SUBMISSIONS), v.minValue(1)),
    document: loginDocumentSchema,
  }),
  /**
   * A new document of the login's tab shows the first step again whose fill the page
   * before it took with it, as a reload while Pateat typed does (ADR 0022 amendment of
   * 2026-12-25): the login fills it again, once. The runtime checks that the step fills only
   * the account identifier and that its fields can be written on the new page.
   */
  v.strictObject({ type: v.literal("REFILL"), document: loginDocumentSchema }),
  /**
   * Before the `passkey` route's click on its button, which shows on the page but cannot be
   * pressed (`not-clickable`), as a button kept disabled until the account identifier is
   * typed (ADR 0027 amendment of 2026-12-11): the login first runs the leading `steps`
   * identifier fills of its recipe's `password` route (`identifierFirstSteps`), then the
   * click. It stays on the `passkey` route, whose page's request is answered as before.
   * The runtime checks the steps and the account's plan on them before sending it.
   * `IDENTIFIER_LAYOUT` may follow the click, as on any `passkey` login.
   *
   * `pressed`: after that click instead, which only opened the view of the page that asks for
   * the identifier and disables the button until then (ADR 0027 amendment of 2026-12-30). The
   * login then types it and presses once more; the first press stays spent. The runtime
   * checks that the page made no passkey request and replaced the button it pressed.
   */
  v.strictObject({
    type: v.literal("IDENTIFIER_FIRST"),
    steps: v.pipe(integer(MAX_ATTEMPT_STEPS - 1), v.minValue(1)),
    document: loginDocumentSchema,
    pressed: v.optional(v.literal(true)),
  }),
  /**
   * After the `passkey` route's click on its button, the page on the button's path shows
   * another layout of the recipe that asks for the account first (`identifierLayoutAfter`,
   * ADR 0060 amendment of 2026-11-18): the login runs that layout's `password` route
   * (variant 0) from its first step and stops just past its last step, where its page's
   * passkey request is answered with its item (ADR 0036); it never fills a password. A login
   * that typed its identifier first (`IDENTIFIER_FIRST`) takes it too, after the click.
   * `steps` and `maxSubmissions` are the layout's; the click's submission stays spent, and
   * one more is kept for the answer. The runtime checks the layout and the account's plan
   * on it before sending it.
   */
  v.strictObject({
    type: v.literal("IDENTIFIER_LAYOUT"),
    layout: recipeLayoutKeySchema,
    recipeRevision: integer(Number.MAX_SAFE_INTEGER - 1),
    steps: v.pipe(integer(MAX_ATTEMPT_STEPS), v.minValue(1)),
    maxSubmissions: v.pipe(integer(MAX_ATTEMPT_SUBMISSIONS), v.minValue(1)),
    document: loginDocumentSchema,
  }),
  /**
   * After an effect step, the page shows the recipe's handler `handler` (its index in the
   * recipe's handlers): its `steps` follow the effect step, and its `effects` grow the
   * submission budget (ADR 0027). At a login's stop before its item's missing password, with
   * nothing in flight, a `passkey` handler's steps go in before the stop step instead, which
   * moves along (ADR 0036, owner 2026-10-13 05:39 UTC); the runtime checks the kind.
   */
  v.strictObject({
    type: v.literal("HANDLER"),
    handler: integer(15),
    /** A `detail` handler's input that the login fills (ADR 0061). */
    field: v.optional(integer(2)),
    steps: v.pipe(integer(4), v.minValue(1)),
    effects: v.pipe(integer(4), v.minValue(1)),
    document: loginDocumentSchema,
    /**
     * A `passkey` handler pressed instead of the route steps still to run (`mayPressPasskey`,
     * ADR 0036 amendment of 2026-12-25): its steps go in before the step at hand, and the
     * login's stop is then just after them, so it never types the password the page also asks
     * for, nor another step of a login that had a stop, whatever becomes of the passkey.
     */
    instead: v.optional(v.literal(true)),
    /** The handler's press has the code come by mail, as the page shows (`codeBy`, ADR 0092). */
    codeBy: v.optional(v.literal("email")),
  }),
  /**
   * The page submitted a TOTP code by itself (ADR 0027), as a code input that submits on
   * its last digit does: after the code's fill, before its click found the button. The
   * click step counts as done by the page under `operationId`, a new effect step, so the
   * page is settled and judged as after a click; the code is never filled again.
   * `routeStep` marks a route step's code rather than a `totp` handler's. The runtime checks that the
   * steps are such a code's fill and click.
   *
   * `passkey` marks the click of a passkey button instead, before it was sent (ADR 0034
   * amendment of 2026-12-26): the page asked for the passkey by itself and Pateat answered
   * with the login's item. The runtime checks the step and the answer.
   */
  v.strictObject({
    type: v.literal("AUTO_SUBMITTED"),
    operationId: identifier,
    routeStep: v.optional(v.literal(true)),
    passkey: v.optional(v.literal(true)),
  }),
  /**
   * A login of an item without a password reached its stop (ADR 0036) and its document's
   * passkey request is answered there with its item: the answer counts as a submission
   * under `operationId`, a new click step at the stop, so the page is settled and judged as
   * after a click. Recorded before a waiting request is answered, or once the passkey
   * bridge answered one.
   */
  v.strictObject({ type: v.literal("STOP_ANSWERED"), operationId: identifier }),
  /**
   * Such a login at its stop, with no passkey request in time, sends the page there to be
   * judged so a `passkey` handler can be learned for its button (ADR 0036, owner 2026-10-13
   * 05:39 UTC). Once per attempt, recorded before the request. So does a login that may press
   * a passkey button instead of its next step (`mayPressPasskey`), or that has a handler of
   * the page after its last effect step to run, when the page shows a passkey button the
   * recipe does not know (amendment of 2026-12-25).
   */
  v.strictObject({ type: v.literal("STOP_JUDGING") }),
  /**
   * A chooser's list shows no account that fits the login's own, and no button for another
   * account (ADR 0028): the login ends before its first step, as `account-not-listed`.
   */
  v.strictObject({ type: v.literal("NOT_LISTED") }),
  /**
   * The login changes route (ADR 0034), with `steps`, the new route's step count. Before
   * anything was submitted, a `password` login switches to the `passkey` route when the
   * start page asks for a passkey by itself, or back when that request goes away, once
   * each way. After
   * the `passkey` route's answer, or a press of its button that led to no request, a page
   * that still shows the sign-in form falls back to the `password` route's recorded
   * variant, once. The runtime checks the recipe.
   */
  v.strictObject({
    type: v.literal("ROUTE"),
    // A login never switches to or from the `sent` route (ADR 0092, delivery 8).
    route: v.picklist(["password", "passkey"]),
    steps: v.pipe(integer(MAX_ATTEMPT_STEPS), v.minValue(1)),
  }),
  /**
   * Tries a step that failed without changing the page again. `final` ends the attempt as
   * a spent budget does: the runtime never retries a `totp` handler's click once its code
   * is in, since a late click could submit an expired code (ADR 0027).
   */
  v.strictObject({ type: v.literal("RETRY"), final: v.optional(v.literal(true)) }),
  /**
   * A click left to the person under a CAPTCHA (ADR 0029, S4) whose CAPTCHA passed, by
   * itself or solved by the person, while its button still shows: the login goes back to
   * the same click, which Pateat presses once (owner, 2026-12-19 and 2026-12-24), with one
   * more submission in its budget. The
   * runtime checks that the click was left under a CAPTCHA and that it passed.
   */
  v.strictObject({ type: v.literal("CAPTCHA_PASSED"), document: loginDocumentSchema }),
  /**
   * The login's authorization was withdrawn. `undelivered` names a prepared operation the
   * page never received, whose reserved effect is taken back so the record shows nothing
   * in flight (ADR 0022).
   */
  v.strictObject({ type: v.literal("POLICY_CHANGED"), undelivered: v.optional(identifier) }),
  /**
   * The login still has its account on its page under newer settings, as after a vault
   * sync or a change for another site: it goes on under their revision (ADR 0027, amended
   * 2026-12-26 for any login, not only a watched one).
   */
  v.strictObject({
    type: v.literal("POLICY_REVISED"),
    policyRevision: integer(Number.MAX_SAFE_INTEGER - 1),
  }),
  v.strictObject({ type: v.literal("CANCEL") }),
]);
export type LoginAttemptEvent = v.InferOutput<typeof loginAttemptEventSchema>;
