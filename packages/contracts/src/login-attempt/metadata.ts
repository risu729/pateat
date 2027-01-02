import * as v from "valibot";
import { chooserClickSchema } from "../login/branch-schema";
import { loginItemFactsSchema } from "../login/routes";
import { loginAccountSchema, loginDocumentSchema, loginOutcomeSchema } from "../login/account";
import { loginOriginSchema, loginPathSchema } from "../login/targets";
import { MAX_PASSWORD_ALTERNATIVES, recipeLayoutKeySchema } from "../login/route-schema";
import { ssoAttemptEntries, ssoChildShape, ssoParentShape } from "../login-attempt-sso";
import {
  identifier,
  integer,
  MAX_ATTEMPT_STEPS,
  MAX_ENTERED_HANDLERS,
  loginAttemptStateSchema,
  MAX_ATTEMPT_SUBMISSIONS,
  MAX_JUDGED_PAGES,
  WATCH_PATH_MAX,
  attemptTimingSchema,
  watched,
} from "./schema-primitives";

/** Allowlisted metadata only. Never persist an XState snapshot or resolved field values. */
export const attemptMetadataSchema = v.pipe(
  v.strictObject({
    version: v.literal(1),
    id: identifier,
    recipeId: identifier,
    recipeRevision: integer(Number.MAX_SAFE_INTEGER - 1),
    /**
     * The layout of the recipe the login runs, chosen when it started (ADR 0060); a resumed
     * login and a later revision it takes over keep it.
     */
    layout: v.optional(recipeLayoutKeySchema),
    /**
     * The other start path of the recipe (`starts`, ADR 0060 amendment of 2026-11-18) the
     * login started on: it runs the recipe's projection on that path (`projectionOn`), and
     * a resumed login, a later revision it takes over and a layout it switches to run on
     * it too. None on the recipe's own start path.
     */
    start: v.optional(loginPathSchema),
    policyRevision: integer(Number.MAX_SAFE_INTEGER - 1),
    account: loginAccountSchema,
    /** The route chosen when the login started (ADR 0027, ADR 0092 for `sent`). */
    route: v.picklist(["password", "passkey", "sent", "sso"]),
    ...ssoAttemptEntries(identifier),
    /**
     * The password route's variant chosen with it: 0 for the recipe's own steps. A
     * `passkey` route keeps the variant it falls back to, or that it was switched from,
     * when one fits (ADR 0034).
     */
    variant: v.optional(integer(MAX_PASSWORD_ALTERNATIVES)),
    /** The item's facts read when the login started; never sent anywhere. */
    facts: loginItemFactsSchema,
    /**
     * For a chooser recipe's login (ADR 0028): what it clicks on the list, or
     * `other-shown` or `account-shown` when the list's path showed that branch's form; this
     * decides the branch whose steps follow (`chooserRoute`).
     */
    chooser: v.optional(v.strictObject({ click: chooserClickSchema })),
    /**
     * Handlers this login entered, in order: `index` in the recipe's handlers, `start`,
     * where its steps begin in the attempt's plan (`attemptPlan`), and for a `detail`
     * handler the input it fills (`field`, ADR 0061).
     */
    handlers: v.pipe(
      v.array(
        v.strictObject({
          index: integer(15),
          start: integer(MAX_ATTEMPT_STEPS),
          field: v.optional(integer(2)),
        }),
      ),
      v.maxLength(MAX_ENTERED_HANDLERS),
      v.check(
        (entries) => new Set(entries.map((entry) => entry.index)).size === entries.length,
        "Duplicate entered handlers",
      ),
    ),
    document: loginDocumentSchema,
    /**
     * For a frame's login, the origin of the tab's page around it when the login started:
     * the site the login belongs to (ADR 0022).
     */
    pageOrigin: v.optional(loginOriginSchema),
    state: loginAttemptStateSchema,
    stepIndex: integer(MAX_ATTEMPT_STEPS),
    stepCount: v.pipe(integer(MAX_ATTEMPT_STEPS), v.minValue(1)),
    submissions: integer(MAX_ATTEMPT_SUBMISSIONS),
    maxSubmissions: v.pipe(integer(MAX_ATTEMPT_SUBMISSIONS), v.minValue(1)),
    retries: integer(2),
    maxRetries: v.literal(2),
    retryRequired: v.optional(v.literal(true)),
    usedOperationIds: v.pipe(
      v.array(identifier),
      v.maxLength(96),
      v.check((ids) => new Set(ids).size === ids.length, "Duplicate operation IDs"),
    ),
    operationId: v.optional(identifier),
    operationKind: v.optional(v.picklist(["fill", "click", "wait", "assert"])),
    operationEffect: v.optional(v.picklist(["prepare", "advance", "submit"])),
    /**
     * The fill of the operation in flight may make the page submit by itself, as a PIN
     * pad at its last key; read only while `operationId` is set.
     */
    operationPresses: v.optional(v.literal(true)),
    mutationIntent: v.optional(v.literal(true)),
    outcome: v.optional(loginOutcomeSchema),
    /** The login ended on an undecided page without a confirmed sign-in (ADR 0029). */
    unconfirmed: v.optional(v.literal(true)),
    /**
     * A tab the login's tab opened proved the sign-in, while `document` may still show its
     * form (ADR 0022 amendment of 2026-12-26).
     */
    openedTab: v.optional(v.literal(true)),
    /**
     * The result of the current effect step settled as unknown; cleared once the attempt
     * moves on. A settled login no longer scopes the passkey bridge (ADR 0027).
     */
    settled: v.optional(v.literal(true)),
    /**
     * The site answered a step with a sign of a failure, or with its sign-in form again
     * (ADR 0029 amendment of 2026-12-25). It ends no login: the result is unknown and the
     * login goes on being watched, but it never starts again by itself, and the site's tabs
     * ask instead of submitting. It stays for the rest of the attempt.
     */
    failureShown: v.optional(v.literal(true)),
    /**
     * After a failure shown: the plan step the last handler entered since ends before. Only
     * that handler's steps still run (`mayRunStep`), never the plan's own after them.
     */
    runsUntil: v.optional(integer(MAX_ATTEMPT_STEPS)),
    /**
     * Pages sent to be judged after the effect step `operationId`, including one whose
     * answer is pending; at most `MAX_JUDGED_PAGES` per effect step (ADR 0027).
     */
    judged: v.optional(
      v.strictObject({ operationId: identifier, pages: integer(MAX_JUDGED_PAGES) }),
    ),
    /**
     * A `password` login, in the tab's page or in a frame (ADR 0086), watched after its
     * result stopped at `challenge` (`watching`) or settled as unknown (ADR 0027): since
     * when, in epoch milliseconds, the document it began in, and the pages sent to be
     * judged since, apart from the effect step's own (`judged`). Kept by
     * `transitionLoginAttempt`. `path` is the path of that document the login was last read
     * on, as the runtime observes it, so a route the document takes in place, as a
     * single-page site's, is read once as the tab's next page, also after a worker restart
     * (ADR 0027 amendment of 2026-10-25). `code` is the digest of that document's code
     * field as the login last read it (its code source and the headings of its part of the
     * page, never a value), so a code page the document swaps in place, as Luma's dialog
     * does from the emailed code to the authenticator app's, is read once as the tab's next
     * page, also after a worker restart (ADR 0027 amendment of 2026-11-17).
     */
    watch: v.optional(
      v.strictObject({
        since: v.pipe(v.number(), v.integer(), v.minValue(0)),
        documentId: identifier,
        pages: integer(MAX_JUDGED_PAGES),
        path: v.optional(v.pipe(v.string(), v.startsWith("/"), v.maxLength(WATCH_PATH_MAX))),
        code: v.optional(v.pipe(v.string(), v.regex(/^[0-9a-f]{16}$/u))),
        /** It never starts again: it already did, or its document went on in place. */
        last: v.optional(v.literal(true)),
      }),
    ),
    /**
     * The watch of an ended login ran out while its tab still showed the document it began
     * in, as a robot check the person takes longer over: when that watch began and the pages
     * it sent to be judged, so the document after it may be watched once (`renewWatch`, ADR
     * 0027 amendment of 2026-12-25). `next` is that document, the tab's first other top
     * document since, of any origin; a later one starts no watch.
     */
    lapsedWatch: v.optional(
      v.strictObject({
        since: v.pipe(v.number(), v.integer(), v.minValue(0)),
        pages: integer(MAX_JUDGED_PAGES),
        next: v.optional(identifier),
      }),
    ),
    /**
     * The page after the final `advance` step `operationId` was sent to continue the
     * recipe (ADR 0018): at most one request per effect step, recorded before the request
     * so a restart never sends it again. `before` instead names the plan step of a final
     * `advance` click whose button stayed disabled while a password input opened, whose
     * page was sent to replace that click (ADR 0018 amendment of 2026-11-03): at most one
     * request per such step, recorded the same way.
     */
    continuation: v.optional(
      v.union([
        v.strictObject({ operationId: identifier }),
        v.strictObject({ before: integer(MAX_ATTEMPT_STEPS) }),
        // The person/page advanced a passive attempt; no Pateat operation submitted.
        v.strictObject({ after: integer(MAX_ATTEMPT_STEPS) }),
      ]),
    ),
    /** This attempt follows an account switch in its tab; it never clicks another one. */
    accountSwitched: v.optional(v.literal(true)),
    /**
     * The login started by itself in a tab whose previous login of the origin ended at a
     * challenge (ADR 0027 amendment of 2026-12-19): if it ends at one too, the tab asks.
     */
    restarted: v.optional(v.literal(true)),
    /**
     * The person pressed the button that has a page send the code its own input takes
     * (`personAskedCode`, ADR 0092 amendment of 2026-12-25): the login never presses it, in
     * whatever document or worker it goes on. Its own press is the handler in `handlers`.
     */
    codeAsked: v.optional(v.literal(true)),
    /**
     * Pateat itself chose, on a page that offers it, that the login's code comes by mail, whose
     * sender can be verified (ADR 0092 amendment of 2026-12-30): every later wait of the login
     * is for a mail alone, also after a worker restart. Gone once the choice is the person's.
     */
    codeBy: v.optional(v.literal("email")),
    /**
     * The login filled its first step again after a new document replaced the page it was
     * filling (`REFILL`, ADR 0022 amendment of 2026-12-25); it does so once.
     */
    refilled: v.optional(v.literal(true)),
    /**
     * A page on another origin of the login's site was let type its item's authenticator code
     * (ADR 0022 amendment of 2026-12-25), recorded before it may, so the login never types a
     * second one there or on its own origin (`attemptUsesCode`), also after a worker restart.
     */
    codeTyped: v.optional(v.literal(true)),
    /**
     * When the stored record last changed, in epoch milliseconds; another tab's login
     * that has not succeeded holds its origin for a limited time after it (ADR 0022).
     */
    changedAt: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
    /**
     * While its tab asks for an account (ADR 0021 D): the attempt fills the page's leading
     * fields and stops before the first step with an effect, so it never clicks or submits.
     */
    fillOnly: v.optional(v.literal(true)),
    /** Profile/site autofill across pages (ADR 0035), distinct from logout autofill. */
    signInFill: v.optional(v.literal(true)),
    fillExpired: v.optional(v.literal(true)),
    /** It filled its last safe field; the person goes on with the site's steps. */
    fillDone: v.optional(v.literal(true)),
    fillSince: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
    fillPermissionSource: v.optional(v.picklist(["site", "default"])),
    /** Structural state before a fill, retained across document/worker replacement. */
    fillBaseline: v.optional(
      v.strictObject({
        stepIndex: integer(MAX_ATTEMPT_STEPS),
        nextStep: integer(MAX_ATTEMPT_STEPS),
        documentId: identifier,
        path: v.pipe(v.string(), v.startsWith("/"), v.maxLength(WATCH_PATH_MAX)),
        ready: v.boolean(),
      }),
    ),
    /**
     * The login went back to the `password` route (ADR 0034): it never takes the `passkey`
     * route again, so before a submission it changes route at most once each way.
     */
    passkeyLeft: v.optional(v.literal(true)),
    /**
     * For an item without a password (ADR 0036): where in the attempt's plan the step that
     * fills the password is, recorded when the login starts (`passwordStopOrMiss`), or the
     * plan's step count for a route that fills none and ends with an `advance`, so the stop
     * lies just past its last step. On the `password` route no step there or after it is
     * ever prepared, whatever the item holds later; a handler entered before it moves it
     * along with the plan. A `passkey` route the login switched to keeps it, and never
     * falls back to the password. A chooser login's plan starts with its click on the list
     * (ADR 0028), unless it started on a shown branch, so its stop lies in or
     * just past the branch it runs.
     */
    stopAt: v.optional(v.pipe(integer(MAX_ATTEMPT_STEPS), v.minValue(1))),
    /**
     * Such a login sent the page at its stop to be judged (`STOP_JUDGING`, ADR 0036): at
     * most once per attempt, recorded before the request so a restart never sends it again.
     * So did a login without a stop whose page showed a passkey button its recipe does not
     * know (ADR 0036 amendment of 2026-12-25).
     */
    stopJudged: v.optional(v.literal(true)),
    /**
     * A login with a stop sent a page before it to be judged for a passkey button, at most
     * once per attempt and apart from `stopJudged` (`stopJudgedAs`, ADR 0036 amendment of
     * 2026-12-30).
     */
    judgedBeforeStop: v.optional(v.literal(true)),
    /**
     * The login entered a `passkey` handler instead of the steps still to run (`HANDLER`
     * with `instead`, ADR 0036 amendment of 2026-12-25), so its stop is the one just after
     * that handler, whatever its item holds.
     */
    pressedInstead: v.optional(v.literal(true)),
    /**
     * The login went back to a click left to the person once its CAPTCHA passed
     * (`CAPTCHA_PASSED`, ADR 0029, S4): at most once per attempt.
     */
    captchaPressed: v.optional(v.literal(true)),
    /**
     * The click that met a CAPTCHA the person had not solved, in the page before it ran or
     * in its result (ADR 0029 amendment of 2026-12-28): its step, and whether the site's
     * sign-in entry on that path was not in the page while the login's form showed, so its
     * showing again tells that the form is gone. It counts only while the login is at `step`.
     */
    captcha: v.optional(
      v.strictObject({
        step: integer(MAX_ATTEMPT_STEPS - 1),
        entryHidden: v.optional(v.literal(true)),
      }),
    ),
    /**
     * The steps before the stop type nothing but the account identifier, as the login's
     * binding reads them when it starts or takes over a continuation
     * (`identifierOnlyBefore`, #1847); a login with a stop never switches layouts.
     */
    identifierStop: v.optional(v.literal(true)),
    /**
     * A passkey may have been answered for the login that its steps do not show: on its own
     * page before its stop recorded the answer, or on a page of another origin its tab moved
     * to (ADR 0036 amendment of 2026-11-17), or a restarted worker, which keeps no record of
     * answers, recovered it. It then holds its origin as after a credential step
     * (`identifierOnly`, #1847).
     */
    maybeAnswered: v.optional(v.literal(true)),
    /**
     * The page still showed the passkey button the login had pressed, after Pateat answered
     * its request, and was not seen to sign in: the login never starts again by itself
     * (ADR 0036 amendment of 2027-01-02).
     */
    passkeyRefused: v.optional(v.literal(true)),
    /**
     * The login pressed its recipe's passkey button, then went on with the layout that
     * asks for the account on the button's page (`IDENTIFIER_LAYOUT`, ADR 0060 amendment of
     * 2026-11-18): its `password` route stops just past that layout's last step, where its
     * page's passkey request is answered with its item. Its pages are never sent to
     * continue the recipe.
     */
    passkeyButton: v.optional(v.literal(true)),
    /**
     * A `passkey` login whose button showed but could not be pressed, as one a site keeps
     * disabled until the account identifier is typed (`IDENTIFIER_FIRST`, ADR 0027
     * amendment of 2026-12-11): its plan runs this many leading identifier fills of the
     * recipe's `password` route (variant 0) before the button's click, and its binding is
     * that variant's. Going back to the `password` route drops it.
     */
    identifierFirst: v.optional(v.pipe(integer(MAX_ATTEMPT_STEPS - 1), v.minValue(1))),
    /**
     * A hand-off (ADR 0036 amendment of 2026-11-28, #1847): the login of an SSO item that
     * types its account identifier on the site's own page and presses Continue, so the
     * site sends the tab on to the identity provider. Its stop is the step after its
     * route's first `advance` (`passwordStopOrMiss`); no step before it fills more than the
     * `username` slot, read from the item's Username (`identifierStop`). It enters no
     * handler, takes no other route, continues no recipe and answers or judges nothing at
     * its stop. At its stop on the site it ends `challenge`, not watched.
     */
    ssoHandoff: v.optional(v.literal(true)),
    /** The agent of a managed browser named the account, which the login keeps (ADR 0093). */
    accountNamed: v.optional(v.literal(true)),
    /**
     * A `password` login that started at a later step of its variant, because its page
     * showed that step and none of the recipe's first steps (ADR 0049): that step's index,
     * where the route starts again after an answered passkey request falls back to it. A
     * login that started at a handler (`startHandler`) records that handler as
     * entered at this index, just past its variant's steps.
     */
    startStep: v.optional(integer(MAX_ATTEMPT_STEPS)),
    /**
     * The login started at its recipe's `passkey`, `totp` or `sent-code` handler of this
     * index, because its page showed that handler and none of the origin's recipes' first
     * or later steps (ADR 0049 amendments of 2026-12-19 and 2026-12-24): its plan runs from
     * that handler's first step at `startStep`.
     */
    startHandler: v.optional(integer(MAX_ATTEMPT_STEPS)),
    /**
     * The login started at `startStep` with that step's password fields alone, as the page
     * showed its password input without the account identifier, as for an account the
     * site remembers (ADR 0049).
     */
    startPartial: v.optional(v.literal(true)),
    /** How long the login has taken so far (`attemptTimes`), never with any value. */
    timing: attemptTimingSchema,
  }),
  v.check((metadata) => ssoParentShape(metadata), "An SSO parent has no native execution state"),
  v.check((metadata) => ssoChildShape(metadata), "An SSO child names its exact native attempt"),
  v.check(
    (metadata) =>
      metadata.startStep === undefined ||
      ((metadata.startStep > 0 || metadata.startPartial === true) &&
        metadata.variant !== undefined &&
        metadata.chooser === undefined &&
        (metadata.route !== "password" || metadata.startStep < metadata.stepCount) &&
        (metadata.stopAt === undefined || metadata.startStep < metadata.stopAt)),
    "A later start needs a password variant, inside its plan and before any stop",
  ),
  v.check(
    (metadata) =>
      (metadata.startPartial === undefined || metadata.startStep !== undefined) &&
      (metadata.startHandler === undefined ||
        (metadata.startPartial === undefined &&
          metadata.handlers[0]?.index === metadata.startHandler &&
          metadata.handlers[0].start === metadata.startStep)),
    "A start with the password alone needs its step; one at a handler enters it there",
  ),
  v.check(
    (metadata) =>
      (metadata.unconfirmed === undefined && metadata.openedTab === undefined) ||
      (metadata.state === "authenticated" && metadata.outcome === "authenticated"),
    "Only an authenticated completion can be unconfirmed or proved by an opened tab",
  ),
  v.check(
    (metadata) =>
      metadata.stopAt === undefined ||
      (metadata.variant !== undefined &&
        metadata.document.frameId === 0 &&
        (metadata.route !== "password" || metadata.stopAt <= metadata.stepCount)),
    "A stop needs a top-level password variant, inside its plan or just past it",
  ),
  // Valibot types a pipe of up to 20 items, so the two checks of the passkey button share one.
  v.check(
    (metadata) =>
      (metadata.passkeyButton === undefined ||
        (metadata.route === "password" && metadata.stopAt === metadata.stepCount)) &&
      (metadata.identifierFirst === undefined ||
        (metadata.route === "passkey" &&
          metadata.document.frameId === 0 &&
          metadata.chooser === undefined &&
          metadata.startStep === undefined &&
          metadata.stopAt === undefined &&
          metadata.fillOnly === undefined &&
          metadata.signInFill === undefined &&
          metadata.stepCount > metadata.identifierFirst)),
    "A login after the passkey button stops just past its layout's steps; only a top-level passkey login types its identifier before its button, inside its plan",
  ),
  v.check(
    (metadata) =>
      metadata.ssoHandoff === undefined ||
      (metadata.route === "password" &&
        metadata.stopAt !== undefined &&
        metadata.identifierStop === true &&
        metadata.handlers.length === 0 &&
        metadata.stopJudged === undefined &&
        metadata.judgedBeforeStop === undefined &&
        metadata.passkeyButton === undefined),
    "A hand-off stops on its password route with nothing entered or judged",
  ),
  v.check(
    (metadata) =>
      metadata.document.origin === metadata.account.origin &&
      (metadata.pageOrigin === undefined || metadata.document.frameId !== 0) &&
      metadata.stepIndex <= metadata.stepCount &&
      metadata.submissions <= metadata.maxSubmissions,
    "Inconsistent attempt scope or budget",
  ),
  v.check(
    (metadata) =>
      (metadata.route !== "password" || metadata.variant !== undefined) &&
      // A `sent` login starts by itself in the tab's own page, presses the button that sends
      // the mail and has no variant, stop or later start (ADR 0092, delivery 8).
      (metadata.route !== "sent" ||
        (metadata.variant === undefined &&
          metadata.stopAt === undefined &&
          metadata.startStep === undefined &&
          metadata.fillOnly === undefined &&
          metadata.signInFill === undefined &&
          metadata.ssoHandoff === undefined &&
          metadata.chooser === undefined &&
          metadata.document.frameId === 0)),
    "A password route needs its variant; a sent route has none and runs in the top page",
  ),
  v.check(
    (metadata) =>
      (metadata.watch !== undefined) === watched(metadata) &&
      (metadata.lapsedWatch === undefined || metadata.state === "blocked"),
    "Only a watched login has a watch, and it always has one; only an ended one has a lapsed one",
  ),
  v.check(
    (metadata) => metadata.state !== "watching" || watched(metadata),
    "Only a password login is watched",
  ),
  v.check(
    (metadata) => (metadata.operationId === undefined) === (metadata.operationKind === undefined),
    "Incomplete operation identity",
  ),
  v.check(
    (metadata) =>
      metadata.operationId === undefined ||
      metadata.usedOperationIds.includes(metadata.operationId),
    "Operation ID is not recorded",
  ),
  v.check(
    (metadata) =>
      metadata.judged === undefined ||
      metadata.usedOperationIds.includes(metadata.judged.operationId),
    "Judged operation ID is not recorded",
  ),
  v.check(
    (metadata) =>
      metadata.continuation === undefined ||
      !("operationId" in metadata.continuation) ||
      metadata.usedOperationIds.includes(metadata.continuation.operationId),
    "Continued operation ID is not recorded",
  ),
  v.check(
    (metadata) =>
      !["executing", "submit-intent", "awaiting-result"].includes(metadata.state) ||
      metadata.operationId !== undefined,
    "Missing in-flight operation",
  ),
  v.check(
    (metadata) =>
      !["submit-intent", "awaiting-result"].includes(metadata.state) ||
      metadata.operationKind === "click" ||
      (metadata.operationKind === "fill" &&
        ["advance", "submit"].includes(metadata.operationEffect ?? "prepare")),
    "Submission state requires an effectful operation",
  ),
  v.check(
    (metadata) =>
      (metadata.operationEffect === undefined && metadata.mutationIntent === undefined) ||
      metadata.operationKind === "fill" ||
      metadata.operationKind === "click",
    "Mutation metadata requires a fill or click operation",
  ),
);
export type LoginAttemptMetadata = v.InferOutput<typeof attemptMetadataSchema>;
export const parseAttemptMetadata = (value: unknown): LoginAttemptMetadata =>
  v.parse(attemptMetadataSchema, value);
