import { MAX_ATTEMPT_STEPS } from "./schema-primitives";
import { sameLoginDocument, type LoginDocument } from "../login/account";
import type { LoginAttemptMetadata } from "./metadata";
import type { LoginAttemptEvent } from "./events";

export const sameScope = (left: LoginDocument, right: LoginDocument) =>
  left.origin === right.origin && left.tabId === right.tabId && left.frameId === right.frameId;
/**
 * Whether a `passkey` login may type its account identifier before its button's click, its
 * plan's only step (`IDENTIFIER_FIRST`, ADR 0027 amendment of 2026-12-11): in the tab's page,
 * once, on a login of that button alone.
 */
export const mayTypeIdentifier = (
  context: LoginAttemptMetadata,
  event: Extract<LoginAttemptEvent, { type: "IDENTIFIER_FIRST" }>,
): boolean =>
  context.route === "passkey" &&
  context.identifierFirst === undefined &&
  context.stepIndex === 0 &&
  context.stepCount === 1 &&
  context.handlers.length === 0 &&
  context.chooser === undefined &&
  context.stopAt === undefined &&
  context.startStep === undefined &&
  context.fillOnly !== true &&
  context.signInFill !== true &&
  context.settled !== true &&
  context.document.frameId === 0 &&
  context.stepCount + event.steps <= MAX_ATTEMPT_STEPS &&
  sameScope(context.document, event.document);
/** A top-level page of the same tab on another origin replaced the attempt's page. */
export const leftOrigin = (left: LoginDocument, right: LoginDocument) =>
  left.frameId === 0 &&
  right.frameId === 0 &&
  left.tabId === right.tabId &&
  left.origin !== right.origin;
/**
 * A new top-level page of the same tab replaced the page around the attempt's frame, as
 * after a sign-in in a frame that hands its result to its page (ADR 0086), whatever origin
 * the new page has.
 */
export const leftFrame = (left: LoginDocument, right: LoginDocument) =>
  left.frameId !== 0 && right.frameId === 0 && left.tabId === right.tabId;
/**
 * Whether a login of an item without a password is watched at its stop with nothing in
 * flight (ADR 0036): its watch's pages are judged, though no step names them.
 */
export const watchedAtStop = (
  context: Pick<LoginAttemptMetadata, "state" | "watch" | "stopAt" | "stepIndex" | "operationId">,
): boolean =>
  context.state === "watching" &&
  context.watch !== undefined &&
  context.stopAt !== undefined &&
  context.stepIndex === context.stopAt &&
  context.operationId === undefined;
/**
 * The current operation may have submitted or changed the page. A fill whose failure
 * confirmed that it changed nothing, or that failed before its intent, waits to be tried
 * again and did not (ADR 0022).
 */
export const maySubmit = (context: LoginAttemptMetadata) =>
  context.mutationIntent === true ||
  (context.operationKind === "fill" && context.retryRequired !== true) ||
  (context.operationKind === "click" && context.submissions > 0);
/**
 * Whether the login may fill its first step again (`REFILL`, ADR 0022 amendment of
 * 2026-12-25): that step's fill, which only prepares and presses no software keyboard, is in
 * flight, nothing was submitted, and it was not filled again before.
 */
export const mayRefill = (context: LoginAttemptMetadata) =>
  context.refilled !== true &&
  context.operationId !== undefined &&
  context.operationKind === "fill" &&
  context.operationEffect === "prepare" &&
  context.operationPresses !== true &&
  context.retryRequired !== true &&
  context.submissions === 0 &&
  context.stepIndex === (context.route === "password" ? (context.startStep ?? 0) : 0) &&
  context.watch === undefined &&
  context.settled !== true &&
  context.failureShown !== true &&
  context.fillOnly !== true &&
  context.signInFill !== true;
/**
 * Whether the login stands, with nothing in flight, at its plan's last step on a `password`
 * route of its recipe's own steps, with no handler entered, no stop, no chooser and not
 * only filling: the only step whose click a continued page may replace (ADR 0018
 * amendment of 2026-11-03). That the step is an `advance` click is the runtime's to check.
 */
export const replaceable = (context: LoginAttemptMetadata) =>
  context.operationId === undefined &&
  context.retryRequired !== true &&
  context.route === "password" &&
  context.variant === 0 &&
  context.handlers.length === 0 &&
  context.chooser === undefined &&
  context.stopAt === undefined &&
  context.fillOnly !== true &&
  context.failureShown !== true &&
  context.stepIndex + 1 === context.stepCount;
export const operationMatches = (context: LoginAttemptMetadata, event: LoginAttemptEvent) =>
  "operationId" in event && event.operationId === context.operationId;
/**
 * Whether the plan step at `index` comes before the login's stop (ADR 0036): always, but
 * on the `password` route of a login with a stop.
 */
export const beforeStop = (
  context: Pick<LoginAttemptMetadata, "route" | "stopAt">,
  index: number,
): boolean =>
  context.route !== "password" || context.stopAt === undefined || index < context.stopAt;
/**
 * Whether a login of an item without a password stands at its stop (ADR 0036) with nothing
 * in flight, after it submitted the steps before it, and may still act there: answer the
 * page's passkey request, judge the page or enter a `passkey` handler before the stop.
 */
export const atStop = (context: LoginAttemptMetadata) =>
  context.route === "password" &&
  context.stopAt !== undefined &&
  context.stepIndex === context.stopAt &&
  context.operationId === undefined &&
  context.retryRequired !== true &&
  context.fillOnly !== true &&
  context.submissions > 0;
/**
 * Whether such a login answered a passkey request at its stop (`STOP_ANSWERED`), which is then
 * its operation in flight, or its last one while watched. The stop is no step that ran.
 */
export const answeredAtStop = (
  context: Pick<LoginAttemptMetadata, "route" | "stopAt" | "stepIndex" | "operationId">,
) =>
  context.route === "password" &&
  context.stopAt !== undefined &&
  context.stepIndex === context.stopAt &&
  context.operationId !== undefined;
/**
 * The submissions a handler adds to the attempt's budget: those of its steps and, after an
 * answer at a stop just past the plan's last step, one more, since that answer spent the one
 * such a stop keeps (`stepBudget`).
 */
export const handlerSubmissions = (
  context: Pick<
    LoginAttemptMetadata,
    "route" | "stopAt" | "stepIndex" | "stepCount" | "operationId"
  >,
  effects: number,
) => effects + (answeredAtStop(context) && stopsPastPlan(context) ? 1 : 0);
/**
 * Whether a login may press a passkey button its page shows instead of its next step (ADR
 * 0036 amendment of 2026-12-25): on the `password` route in the tab's page, for an item that
 * holds a passkey for the page. One of an item without a password may before its stop
 * (amendment of 2026-12-30), unless it pressed such a button already. A login that only
 * fills, hands off to an identity provider, or came back from the `passkey` route does not.
 */
export const mayPressPasskey = (
  context: Pick<
    LoginAttemptMetadata,
    | "route"
    | "stopAt"
    | "stepIndex"
    | "pressedInstead"
    | "facts"
    | "document"
    | "fillOnly"
    | "signInFill"
    | "ssoHandoff"
    | "passkeyLeft"
    | "settled"
    | "watch"
  >,
): boolean =>
  context.route === "password" &&
  (context.stopAt === undefined || context.stepIndex < context.stopAt) &&
  context.pressedInstead !== true &&
  context.facts.passkey &&
  context.document.frameId === 0 &&
  context.fillOnly !== true &&
  context.signInFill !== true &&
  context.ssoHandoff !== true &&
  context.passkeyLeft !== true &&
  context.settled !== true &&
  context.watch === undefined;
/**
 * Where a login records that it sent its page to be judged for a passkey button
 * (`STOP_JUDGING`), once each: a login with a stop still ahead apart from its stop, so a page
 * before it that taught no button leaves the stop's page its own judgement (ADR 0036
 * amendment of 2026-12-30).
 */
export const stopJudgedAs = (
  context: Pick<LoginAttemptMetadata, "stopAt" | "stepIndex">,
): "stopJudged" | "judgedBeforeStop" =>
  context.stopAt !== undefined && context.stepIndex < context.stopAt
    ? "judgedBeforeStop"
    : "stopJudged";
/**
 * Whether all the login may have sent its page is its account identifier (ADR 0036, #1847):
 * a `password` login of an item without a password that has not gone past its stop and
 * answered nothing there. No step at or after the stop is ever prepared, and the steps
 * before it type only the identifier (`identifierStop`). A handler entered before the stop
 * (a code, a detail or a passkey), a `passkey` route the login came from, and a passkey
 * that may have been answered for it outside its steps (`maybeAnswered`) each count as more.
 */
export const identifierOnly = (
  context: Pick<
    LoginAttemptMetadata,
    | "route"
    | "stopAt"
    | "identifierStop"
    | "stepIndex"
    | "operationId"
    | "handlers"
    | "passkeyLeft"
    | "maybeAnswered"
  >,
): boolean =>
  context.route === "password" &&
  context.stopAt !== undefined &&
  context.identifierStop === true &&
  (context.stepIndex < context.stopAt ||
    // At the stop only with nothing in flight: an answer there (`STOP_ANSWERED`) keeps its
    // operation until the login ends.
    (context.stepIndex === context.stopAt && context.operationId === undefined)) &&
  context.handlers.length === 0 &&
  context.passkeyLeft !== true &&
  context.maybeAnswered !== true;
/**
 * Whether a move to another origin may complete the login (ADR 0022): its current
 * operation may have submitted, or it stands at its stop after a submission (ADR 0036).
 */
export const maySignIn = (context: LoginAttemptMetadata) => maySubmit(context) || atStop(context);
/**
 * Whether a tab the login's tab opened may complete the login once its page proves the
 * sign-in (ADR 0022 amendment of 2026-12-26): a login in the tab's page whose last step
 * submitted, or answered a passkey, and whose result is not known. One that only fills, that
 * hands its account to an identity provider or runs inside an SSO flow, or that sent only its
 * account identifier does not end there. Nor does one whose own page showed a failure: it no
 * longer holds the site, and the person may have signed in with another account since.
 */
export const mayEndInOpenedTab = (context: LoginAttemptMetadata): boolean =>
  context.state !== "authenticated" &&
  context.state !== "blocked" &&
  context.document.frameId === 0 &&
  context.failureShown !== true &&
  context.fillOnly !== true &&
  context.signInFill !== true &&
  context.ssoHandoff !== true &&
  context.ssoChild === undefined &&
  context.route !== "sso" &&
  context.submissions > 0 &&
  context.operationId !== undefined &&
  context.operationEffect === "submit" &&
  context.mutationIntent === true &&
  !identifierOnly(context);
/**
 * Whether the login's stop lies just past its plan's last step (ADR 0036): its route fills
 * no password and ends with an `advance`, so no step is there.
 */
export const stopsPastPlan = (
  context: Pick<LoginAttemptMetadata, "route" | "stopAt" | "stepCount">,
) => context.route === "password" && context.stopAt === context.stepCount;
/**
 * The submissions the attempt's steps may spend. A stop just past the plan's last step
 * keeps one of `maxSubmissions` for its passkey answer (`STOP_ANSWERED`, ADR 0036), which
 * a recipe's budget never counts: no step, handler or page's own submission spends it.
 */
export const stepBudget = (
  context: Pick<LoginAttemptMetadata, "route" | "stopAt" | "stepCount" | "maxSubmissions">,
) => context.maxSubmissions - (stopsPastPlan(context) ? 1 : 0);
/**
 * Whether the plan step at `index` may still run: after a failure shown only a step of a
 * handler entered since, since the plan's own may press the site's sign-in (ADR 0029
 * amendment of 2026-12-25).
 */
export const mayRunStep = (
  context: Pick<LoginAttemptMetadata, "failureShown" | "runsUntil">,
  index: number,
): boolean =>
  context.failureShown !== true || (context.runsUntil !== undefined && index < context.runsUntil);
/** The current operation is a click or a fill that advances or submits. */
export const effectfulOperation = (context: LoginAttemptMetadata) =>
  context.operationKind === "click" ||
  context.operationEffect === "advance" ||
  context.operationEffect === "submit";
/**
 * Whether a failure shown now settles the login as unknown, so its later pages may still
 * enter handlers: only once its last step submitted. A login with steps left, or with a
 * stop, is watched instead (`watching`), which runs none of them (ADR 0029 amendment of
 * 2026-12-25).
 */
export const failureSettles = (context: LoginAttemptMetadata) =>
  context.state !== "watching" &&
  context.stopAt === undefined &&
  context.operationId !== undefined &&
  context.operationEffect === "submit" &&
  context.stepIndex + 1 >= context.stepCount;
export const confirmedNoMutation = (context: LoginAttemptMetadata, event: LoginAttemptEvent) =>
  event.type === "FAILED" &&
  event.mutation === "none" &&
  operationMatches(context, event) &&
  event.document !== undefined &&
  sameLoginDocument(context.document, event.document);

/** A fill's values the page would not accept, for this fill (ADR 0010). */
export const valueRejected = (context: LoginAttemptMetadata, event: LoginAttemptEvent) =>
  event.type === "VALUE_REJECTED" &&
  operationMatches(context, event) &&
  context.operationKind === "fill" &&
  sameLoginDocument(context.document, event.document) &&
  // Only a preparing fill is checked after filling; an effectful one has submitted,
  // unless it is a code the page kept a character of out.
  (event.stage === "before-fill" ||
    (event.stage === "after-fill"
      ? context.operationEffect === "prepare"
      : context.operationEffect === "submit"));
