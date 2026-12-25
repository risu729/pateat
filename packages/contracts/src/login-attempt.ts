import * as v from "valibot";
import { transition } from "xstate";
import type { ChooserClick } from "./login/branch-schema";
import {
  handlerSteps,
  routeSteps,
  startsLogin,
  type LoginItemFacts,
  type LoginRouteChoice,
} from "./login/routes";
import { parseLoginRecipe, type LoginAccount, type LoginDocument } from "./login/account";
import type { LoginRecipe } from "./login/route-schema";
import { signInFillTransition } from "./login-attempt-sign-in-fill";
import { ssoParentRecovered } from "./login-attempt-sso";
import {
  type AttemptTiming,
  MAX_ATTEMPT_SUBMISSIONS,
  MAX_ATTEMPT_STEPS,
  watched,
} from "./login-attempt/schema-primitives";
import { type LoginAttemptMetadata, parseAttemptMetadata } from "./login-attempt/metadata";
import { loginAttemptEventSchema } from "./login-attempt/events";
import { sameScope, replaceable, maySubmit } from "./login-attempt/policy";
import { loginAttemptMachine } from "./login-attempt/machine";
import { followPage, awaitPerson, personAnswered } from "./login-attempt/timing";

const HANDOFF_REFUSES = new Set<string>([
  "HANDLER",
  "ROUTE",
  "CONTINUING",
  "CONTINUED",
  "STOP_JUDGING",
  "STOP_ANSWERED",
]);

export function createAttemptMetadata(input: {
  id: string;
  recipe: LoginRecipe;
  policyRevision: number;
  account: LoginAccount;
  /** The route and variant chosen when the login starts. */
  choice: LoginRouteChoice;
  /**
   * For a `passkey` route that answers the start page's request: the password variant it
   * falls back to (ADR 0034).
   */
  fallback?: number;
  facts: LoginItemFacts;
  document: LoginDocument;
  /** The origin of the tab's page, for a frame's login. */
  pageOrigin?: string;
  accountSwitched?: boolean;
  /** It starts again after the tab's login ended at a challenge (ADR 0027). */
  restarted?: boolean;
  fillOnly?: boolean;
  signInFill?: boolean;
  fillPermissionSource?: "site" | "default";
  /** For a chooser recipe's login (ADR 0028): what it clicks on the list, or the branch already shown. */
  chooser?: ChooserClick;
  /** For an item without a password: where its `password` route stops (ADR 0036). */
  stopAt?: number;
  /** The steps before `stopAt` type only the account identifier (`identifierOnlyBefore`). */
  identifierStop?: boolean;
  /** The login is a hand-off, stopping after its identifier (ADR 0036, #1847). */
  ssoHandoff?: boolean;
  /** The agent of a managed browser named the account (ADR 0093). */
  accountNamed?: boolean;
  /**
   * The later step of the chosen `password` variant the login starts at, when its page
   * shows that step and none of the recipe's first steps (ADR 0049).
   */
  startAt?: number;
  /** The login starts at `startAt` with that step's password fields alone (ADR 0049). */
  startPartial?: boolean;
  /**
   * The recipe's `passkey`, `totp` or `sent-code` handler the login starts at, entered
   * before any route step, when its page shows that handler and none of the origin's
   * recipes' first or later steps (ADR 0049 amendments of 2026-12-19 and 2026-12-24): the
   * plan starts at its first step, after the chosen `password` variant's steps, which
   * never run.
   */
  startHandler?: number;
  /**
   * The other start path of the recipe (`starts`) the login starts on, the path of the
   * recipe's projection there (ADR 0060 amendment of 2026-11-18).
   */
  start?: string;
  /** The time the login took before it started, from when its first page was seen. */
  timing: Omit<AttemptTiming, "personSince" | "pageSince">;
}): LoginAttemptMetadata {
  const recipe = parseLoginRecipe(input.recipe);
  if (input.signInFill && (input.choice.route !== "password" || input.fillOnly))
    throw new Error("Sign-in autofill requires its own password-route mode");
  if (input.account.origin !== recipe.origin)
    throw new Error("Attempt origin does not match recipe");
  if (input.start !== undefined && input.start !== recipe.steps[0]!.path)
    throw new Error("A login's other start path is where its recipe starts");
  const routeLength = routeSteps(recipe, input.choice).length;
  const handler =
    input.startHandler === undefined ? undefined : recipe.handlers?.[input.startHandler];
  if (
    input.startHandler !== undefined &&
    (!handler ||
      !startsLogin(handler.kind) ||
      input.choice.route !== "password" ||
      input.startAt !== undefined ||
      input.stopAt !== undefined ||
      input.fillOnly ||
      input.signInFill ||
      input.chooser !== undefined ||
      input.ssoHandoff)
  )
    throw new Error("Only a password login without a stop starts at a handler");
  // A start at the handler records it as entered at the end of the route's steps.
  const startAt = handler ? routeLength : input.startAt;
  return parseAttemptMetadata({
    version: 1,
    id: input.id,
    recipeId: recipe.id,
    recipeRevision: recipe.revision,
    ...(recipe.layout === undefined ? {} : { layout: recipe.layout }),
    ...(input.start === undefined ? {} : { start: input.start }),
    policyRevision: input.policyRevision,
    account: input.account,
    route: input.choice.route,
    ...(input.choice.route === "password"
      ? { variant: input.choice.variant }
      : input.fallback === undefined
        ? {}
        : { variant: input.fallback }),
    facts: input.facts,
    handlers: handler ? [{ index: input.startHandler!, start: routeLength }] : [],
    document: input.document,
    ...(input.pageOrigin === undefined ? {} : { pageOrigin: input.pageOrigin }),
    state: "detected",
    stepIndex: input.choice.route === "password" ? (startAt ?? 0) : 0,
    stepCount: routeLength + (handler ? handlerSteps(handler).length : 0),
    submissions: 0,
    // A stop just past the route's last step keeps one more submission for its passkey
    // answer, which the recipe's budget does not count (ADR 0036).
    maxSubmissions: Math.min(
      MAX_ATTEMPT_SUBMISSIONS,
      recipe.maxSubmissions +
        (input.choice.route === "password" &&
        input.stopAt !== undefined &&
        input.stopAt === routeLength
          ? 1
          : 0),
    ),
    retries: 0,
    maxRetries: 2,
    usedOperationIds: [],
    ...(input.accountSwitched ? { accountSwitched: true } : {}),
    ...(input.restarted ? { restarted: true } : {}),
    ...(input.fillOnly ? { fillOnly: true } : {}),
    ...(input.signInFill
      ? {
          signInFill: true,
          fillSince: Date.now(),
          fillPermissionSource: input.fillPermissionSource ?? "default",
        }
      : {}),
    ...(input.chooser ? { chooser: { click: input.chooser } } : {}),
    ...(input.stopAt === undefined ? {} : { stopAt: input.stopAt }),
    ...(input.stopAt !== undefined && input.identifierStop ? { identifierStop: true } : {}),
    ...(input.ssoHandoff ? { ssoHandoff: true } : {}),
    ...(input.accountNamed ? { accountNamed: true } : {}),
    ...(startAt === undefined ? {} : { startStep: startAt }),
    ...(input.startAt !== undefined && input.startPartial ? { startPartial: true } : {}),
    ...(handler ? { startHandler: input.startHandler } : {}),
    timing: input.timing,
  });
}

/**
 * Applies one event. `now` starts the watch of a login that becomes watched (ADR 0027); a
 * login that stays watched keeps its watch, and one that no longer is drops it.
 */
export function transitionLoginAttempt(
  value: unknown,
  eventValue: unknown,
  now = Date.now(),
): LoginAttemptMetadata {
  const metadata = parseAttemptMetadata(value);
  if (metadata.route === "sso") throw new Error("SSO parent does not enter native transitions");
  const event = v.parse(loginAttemptEventSchema, eventValue);
  if (metadata.state === "authenticated" || metadata.state === "blocked") return metadata;
  if (metadata.signInFill) {
    const next = signInFillTransition(metadata, event, {
      sameScope,
      replaceable: replaceable(metadata),
      maxSteps: MAX_ATTEMPT_STEPS,
      maxSubmissions: MAX_ATTEMPT_SUBMISSIONS,
    });
    if (next === metadata) return metadata;
    if (next) return parseAttemptMetadata(next);
  }
  if (
    event.type === "FILL_PROGRESS" ||
    event.type === "FILL_BASELINE" ||
    event.type === "FILL_EXPIRED" ||
    event.type === "FILL_DONE" ||
    event.type === "FILL_CONTINUING" ||
    event.type === "FILL_UNCONTINUED"
  )
    return metadata;
  // A hand-off types its identifier alone (ADR 0036, #1847): it never enters a handler,
  // takes another route, continues its recipe, or judges or answers at its stop.
  if (metadata.ssoHandoff && HANDOFF_REFUSES.has(event.type)) return metadata;
  const snapshot = loginAttemptMachine.resolveState({ value: metadata.state, context: metadata });
  // A login still at its first step that has submitted nothing, and has nothing in flight
  // that may have, has no result to settle as unknown: the page goes on, at the same step, as
  // one that does not show that step yet, which the step's own bounded wait and the retries
  // decide (ADR 0022). After a fill the person may have submitted the values themselves.
  const unsubmitted =
    event.type === "OBSERVED" &&
    event.result === "unknown" &&
    metadata.submissions === 0 &&
    metadata.stepIndex === (metadata.route === "password" ? (metadata.startStep ?? 0) : 0) &&
    !maySubmit(metadata)
      ? transition(loginAttemptMachine, snapshot, { ...event, result: "continue" })[0]
      : undefined;
  const [next] =
    unsubmitted &&
    (unsubmitted.value === "ready" || unsubmitted.value === "retryable") &&
    unsubmitted.context.stepIndex === metadata.stepIndex
      ? [unsubmitted]
      : transition(loginAttemptMachine, snapshot, event);
  const { watch, ...moved } = {
    ...next.context,
    state: next.value as LoginAttemptMetadata["state"],
  };
  // A watched login waits for the person: for a code or an approval, and for the site's
  // answer to it (ADR 0019), also when its result settled as unknown. An ended login waits
  // for no one. Any other login waiting for a step's result waits for the site.
  const result = followPage(
    watched(moved)
      ? awaitPerson(moved, now)
      : watched(metadata) || moved.state === "authenticated" || moved.state === "blocked"
        ? personAnswered(moved, now)
        : moved,
    now,
  );
  if (!watched(result))
    return parseAttemptMetadata({
      ...result,
      // The tab still showed the document the watch began in when it ran out.
      ...(event.type === "WATCH_ENDED" &&
      !event.abandoned &&
      result.state === "blocked" &&
      watch !== undefined &&
      !watch.last &&
      watch.documentId === metadata.document.documentId
        ? { lapsedWatch: { since: watch.since, pages: watch.pages } }
        : {}),
    });
  return parseAttemptMetadata({
    ...result,
    watch: watch ?? {
      since: Math.max(0, Math.trunc(now)),
      documentId: result.document.documentId,
      pages: 0,
    },
  });
}

/**
 * Records that the account switch was not clicked after all: the attempt ends as
 * `wrong-account`, which keeps holding its tab like any other ended attempt.
 */
export function withdrawAccountSwitch(value: unknown): LoginAttemptMetadata {
  const metadata = parseAttemptMetadata(value);
  if (metadata.state !== "blocked" || metadata.outcome !== "account-switched") return metadata;
  return parseAttemptMetadata({ ...metadata, outcome: "wrong-account" });
}

/**
 * Whether a login whose watch ran out may be watched again (`renewWatch`): one in the tab's
 * own page whose tab still showed the page that stopped it. One that saw a failure shown, or
 * an identity provider's own login inside an SSO flow, may not.
 */
export const watchRenewable = (metadata: LoginAttemptMetadata): boolean =>
  metadata.lapsedWatch !== undefined &&
  metadata.document.frameId === 0 &&
  metadata.failureShown !== true &&
  metadata.ssoChild === undefined;

/**
 * Watches such a login again from `now`, where it stopped: a `challenge` only reads, a result
 * settled as unknown keeps its checks (ADR 0027 amendment of 2026-12-25). The new watch keeps
 * the document the first one began in, so the login's next page is read, and is its last. Any
 * other login stays as it is.
 */
export function renewWatch(value: unknown, now = Date.now()): LoginAttemptMetadata {
  const metadata = parseAttemptMetadata(value);
  if (!watchRenewable(metadata)) return metadata;
  const { lapsedWatch, ...rest } = metadata;
  return parseAttemptMetadata(
    awaitPerson(
      {
        ...rest,
        state: metadata.settled ? "reconciling" : "watching",
        watch: {
          since: Math.max(0, Math.trunc(now)),
          documentId: metadata.document.documentId,
          pages: lapsedWatch!.pages,
          last: true,
        },
      },
      now,
    ),
  );
}

/** Restart always observes; it never restores an actor snapshot with pending actions. */
export function recoverLoginAttempt(value: unknown): LoginAttemptMetadata {
  const metadata = parseAttemptMetadata(value);
  if (metadata.route === "sso") return parseAttemptMetadata(ssoParentRecovered(metadata));
  return transitionLoginAttempt(metadata, { type: "INTERRUPTED" });
}
