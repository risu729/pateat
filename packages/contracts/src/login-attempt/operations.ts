import * as v from "valibot";
import {
  handlerSteps,
  passwordVariants,
  routeSlots,
  routeSteps,
  passwordOnly,
  identifierFirstSteps,
  type LoginRouteChoice,
} from "../login/routes";
import {
  loginDocumentSchema,
  loginOperationSchema,
  parseLoginRecipe,
  sameLoginDocument,
  type LoginDocument,
  type LoginOperation,
} from "../login/account";
import { loginStepEffect, type LoginStep } from "../login/targets";
import { TOTP_HANDLER_SLOT, type LoginRecipe } from "../login/route-schema";
import { effectfulStep, fillOnlyStep, fillOnlyStops } from "../login-attempt-steps";
import { type LoginAttemptMetadata, parseAttemptMetadata, attemptMetadataSchema } from "./metadata";
import { beforeStop, stepBudget } from "./policy";

/** The route and variant an attempt recorded when it started; an SSO parent (ADR 0085) has none. */
export function attemptRouteChoice(
  metadata: Pick<LoginAttemptMetadata, "route" | "variant">,
): LoginRouteChoice {
  if (metadata.route === "passkey") return { route: "passkey" };
  if (metadata.route === "sent") return { route: "sent" };
  if (metadata.route === "sso") throw new Error("SSO parent has no native execution route");
  // The schema requires a variant for the password route.
  return { route: metadata.route, variant: metadata.variant ?? 0 };
}

/**
 * The route whose binding a running login fills with: its own, but the `password` route's
 * variant 0 for a `passkey` login that types its identifier before its button, whose fills
 * are that variant's (`identifierFirst`, ADR 0027 amendment of 2026-12-11).
 */
export function attemptFillRoute(
  metadata: Pick<LoginAttemptMetadata, "route" | "variant" | "identifierFirst">,
): LoginRouteChoice {
  return metadata.route === "passkey" && metadata.identifierFirst !== undefined
    ? { route: "password", variant: 0 }
    : attemptRouteChoice(metadata);
}

/**
 * The slots the attempt's entered handlers fill beside its route's (ADR 0027): `totp` once
 * it entered a `totp` handler. A login's binding covers them too; they are never saved.
 */
export function handlerSlots(
  recipe: LoginRecipe,
  metadata: Pick<LoginAttemptMetadata, "handlers">,
): string[] {
  return metadata.handlers.some((entry) => recipe.handlers?.[entry.index]?.kind === "totp")
    ? [TOTP_HANDLER_SLOT]
    : [];
}
/**
 * Whether the login types a TOTP code already: its route fills the `totp` slot, it entered a
 * `totp` handler, or a page on another origin of its site took one (`codeTyped`). A login types one code at most, so a wrong code is never
 * retried into a lockout (ADR 0027).
 */
export function attemptUsesCode(
  recipe: LoginRecipe,
  metadata: Pick<LoginAttemptMetadata, "route" | "variant" | "handlers" | "codeTyped">,
): boolean {
  return (
    metadata.codeTyped === true ||
    routeSlots(recipe, attemptRouteChoice(metadata)).includes(TOTP_HANDLER_SLOT) ||
    handlerSlots(recipe, metadata).length > 0
  );
}

/**
 * The attempt's steps: its route's steps, with each entered handler's steps inserted at
 * its `start`, in the order they were entered. `handler` is the recipe handler index of a
 * handler's step. Undefined when an entered handler is missing from the recipe.
 */
export function attemptPlan(
  recipe: LoginRecipe,
  metadata: Pick<
    LoginAttemptMetadata,
    "route" | "variant" | "handlers" | "startStep" | "startPartial" | "identifierFirst"
  >,
): { step: LoginStep; handler?: number }[] | undefined {
  // A login that started with its step's password alone fills only that there.
  const started = (step: LoginStep | undefined): LoginStep | undefined =>
    metadata.startPartial && step?.kind === "fill" ? passwordOnly(step) : step;
  // A page's own passkey request answered on a later start stands on that step (ADR 0049).
  const from =
    metadata.route === "passkey" && metadata.startStep !== undefined
      ? started(passwordVariants(recipe)[metadata.variant ?? 0]?.steps[metadata.startStep])
      : undefined;
  const plan: { step: LoginStep; handler?: number }[] = routeSteps(
    recipe,
    attemptRouteChoice(metadata),
    from,
  ).map((step) => ({ step }));
  // A `passkey` login whose button waits for the identifier types it first (ADR 0027
  // amendment of 2026-12-11); a recipe whose steps no longer start so runs nothing.
  if (metadata.route === "passkey" && metadata.identifierFirst !== undefined) {
    if (identifierFirstSteps(recipe) < metadata.identifierFirst) return undefined;
    plan.unshift(
      ...passwordVariants(recipe)[0]!
        .steps.slice(0, metadata.identifierFirst)
        .map((step) => ({ step })),
    );
  }
  if (metadata.route === "password" && metadata.startStep !== undefined && metadata.startPartial) {
    const step = started(plan[metadata.startStep]?.step);
    if (!step) return undefined;
    plan[metadata.startStep] = { step };
  }
  for (const entry of metadata.handlers) {
    const handler = recipe.handlers?.[entry.index];
    if (!handler || entry.start > plan.length) return undefined;
    plan.splice(
      entry.start,
      0,
      ...handlerSteps(handler, entry.field).map((step) => ({ step, handler: entry.index })),
    );
  }
  return plan;
}

/**
 * How long a step's operation stays valid: from when the worker builds it, and again from
 * when it delivers it to the page, after its checks and vault reads (`deliverLoginOperation`).
 */
export const LOGIN_OPERATION_MS = 15_000;

export function nextLoginOperation(
  value: unknown,
  recipeValue: unknown,
  document: LoginDocument,
  operationId: string,
  now = Date.now(),
): LoginOperation | undefined {
  const metadata = parseAttemptMetadata(value);
  const recipe = parseLoginRecipe(recipeValue);
  if (
    metadata.state !== "ready" ||
    metadata.retryRequired === true ||
    !sameLoginDocument(metadata.document, document) ||
    metadata.recipeId !== recipe.id ||
    metadata.recipeRevision !== recipe.revision ||
    metadata.layout !== recipe.layout ||
    metadata.account.origin !== recipe.origin ||
    metadata.usedOperationIds.includes(operationId)
  )
    return undefined;
  // The machine cannot see the recipe, so the plan's length checks the recorded handlers.
  const plan = attemptPlan(recipe, metadata);
  const step = plan?.length === metadata.stepCount ? plan[metadata.stepIndex]?.step : undefined;
  if (
    !step ||
    // The step that fills the password of an item without one, and every later step, never
    // runs (ADR 0036).
    !beforeStop(metadata, metadata.stepIndex) ||
    // A fill-only attempt never takes a step with an effect, a keypad or a code (ADR 0021 D).
    ((metadata.fillOnly === true || metadata.signInFill === true) && fillOnlyStops(step)) ||
    (effectfulStep(step) && metadata.submissions >= stepBudget(metadata))
  )
    return undefined;
  return v.parse(loginOperationSchema, {
    version: 1,
    attemptId: metadata.id,
    operationId,
    policyRevision: metadata.policyRevision,
    document,
    stepIndex: metadata.stepIndex,
    // A fill-only attempt fills a step's other fields without its code.
    step: metadata.fillOnly === true || metadata.signInFill === true ? fillOnlyStep(step) : step,
    ...(metadata.signInFill ? { signInFill: true } : {}),
    expiresAt: now + LOGIN_OPERATION_MS,
  });
}

/** Browser identity and current policy must be rechecked immediately before execution. */
export function validateLoginOperation(
  operation: LoginOperation,
  metadata: LoginAttemptMetadata,
  document: LoginDocument,
  policyRevision: number,
  now = Date.now(),
): boolean {
  const parsedOperation = v.safeParse(loginOperationSchema, operation);
  const parsedMetadata = v.safeParse(attemptMetadataSchema, metadata);
  const parsedDocument = v.safeParse(loginDocumentSchema, document);
  if (!parsedOperation.success || !parsedMetadata.success || !parsedDocument.success) return false;
  const readyToExecute =
    loginStepEffect(operation.step) !== undefined && loginStepEffect(operation.step) !== "prepare"
      ? metadata.state === "submit-intent"
      : metadata.state === "executing";
  return (
    readyToExecute &&
    !(
      (metadata.fillOnly === true || metadata.signInFill === true) &&
      fillOnlyStep(operation.step) !== operation.step
    ) &&
    operation.signInFill === metadata.signInFill &&
    beforeStop(metadata, operation.stepIndex) &&
    (!(operation.step.kind === "fill" || operation.step.kind === "click") ||
      metadata.mutationIntent === true) &&
    operation.attemptId === metadata.id &&
    operation.operationId === metadata.operationId &&
    operation.stepIndex === metadata.stepIndex &&
    operation.step.kind === metadata.operationKind &&
    loginStepEffect(operation.step) === metadata.operationEffect &&
    operation.policyRevision === policyRevision &&
    metadata.policyRevision === policyRevision &&
    sameLoginDocument(operation.document, document) &&
    sameLoginDocument(metadata.document, document) &&
    now < operation.expiresAt &&
    operation.expiresAt <= now + LOGIN_OPERATION_MS
  );
}

/**
 * The operation as the worker delivers it to the page: valid for `LOGIN_OPERATION_MS` from
 * now, so the worker's own checks and vault reads before its delivery, which an SSO hop's
 * login repeats for its flow's scope, do not spend the page's time for its authorization
 * and its effect (ADR 0026, amendment of 2026-11-21).
 */
export function deliverLoginOperation<T extends LoginOperation>(operation: T, now = Date.now()): T {
  return { ...operation, expiresAt: now + LOGIN_OPERATION_MS };
}
