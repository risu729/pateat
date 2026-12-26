import {
  attemptFillRoute,
  attemptPlan,
  onlyChoicesSince,
  createAttemptMetadata,
  identifierOnlyBefore,
  keypadStep,
  recoverLoginAttempt,
  followPage,
  personAnswered,
  routeSteps,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
  sameLoginDocument,
} from "@pateat/contracts";
import type { ListMissReport } from "../wire";
import { newId } from "@pateat/contracts/ids";
import { fenceHandoff } from "./sso/handoff";
import { ssoItem } from "./sso/item";
import { handlerPlanMiss } from "./handler-start";
import { askedByPerson, codeStartsHeld, holdCodeStarts, startsWithCode } from "./code-start";
import { countIdentifierStart, identifierStart, identifierStartsLimited } from "./identifier-start";
import { quietly } from "./session-store";
import { codeAwaitsClick, autoSubmitted } from "./steps";
import { unsentCode } from "./sent-code";
import { undeliveredFill } from "./undelivered-fill";
import { saveSession, reportAttempt, report, startTiming } from "./attempt";
import { addSpan, openSpans } from "./spans";
import { openMethods } from "./methods";
import { itemRevision } from "./refused-passwords";
import { note, markNoted } from "./generation";
import { signInPermission } from "./page-permission";
import { terminal, holdsSite } from "./attempt-state";
import { holdPassword } from "./master-password";
import type { PolicyChange } from "./report";
import type { Readiness } from "./types";
import type { AdmitStartContext } from "./admit-context";
import { laterStart } from "./admit-start-policy";
import type { ListChoice } from "./admit-list";
import type { AllowedPlan, PlanScope } from "./admit-plan";
import type { Runtime } from "./state";

// The record of the login an admission resumes or starts, and its report. `resumeAttempt` and
// `startAttempt` run between the admission's last check and the login's registration, so
// nothing here waits.

/** What the start of a new login showed, beside its plan. */
export interface StartedBy {
  /** The other start path of its recipe the login starts on (ADR 0060). */
  readonly start: string | undefined;
  readonly click: ListChoice | undefined;
  readonly listMiss: ListMissReport | undefined;
  /** The vault account whose master password this login was started with, if any. */
  readonly typedFor: string | undefined;
}

/**
 * Whether this document took the place of the one `previous` filled a step in, and that fill
 * typed nothing but the account identifier and pressed no key of a software keyboard, so the
 * step may be filled again here (ADR 0022 amendment of 2026-12-25).
 */
export function replacedFill(
  rt: Runtime,
  ctx: AdmitStartContext,
  previous: LoginAttemptMetadata,
  plan: AllowedPlan,
): boolean {
  const step = attemptPlan(ctx.recipe, previous)?.[previous.stepIndex]?.step;
  return (
    step?.kind === "fill" &&
    previous.operationKind === "fill" &&
    previous.document.documentId !== ctx.document.documentId &&
    !keypadStep(step) &&
    rt.keypadPresses.get(previous.id)?.operationId !== previous.operationId &&
    identifierOnlyBefore(
      ctx.recipe,
      attemptFillRoute(previous),
      previous.stepIndex + 1,
      plan.binding.slots,
      plan.connection.items.find((entry) => entry.id === previous.account.itemId),
    )
  );
}

/** The tab's own login, gone on to this document. */
export function resumeAttempt(
  rt: Runtime,
  ctx: AdmitStartContext,
  previous: LoginAttemptMetadata,
  plan: AllowedPlan,
  { snapshot }: PlanScope,
): { metadata: LoginAttemptMetadata; policy: PolicyChange | undefined } {
  let resumedPolicy: PolicyChange | undefined;
  let resumed = recoverLoginAttempt(
    previous.document.documentId === ctx.document.documentId
      ? previous
      : undeliveredFill(
          rt,
          rt.attempts.get(ctx.document.tabId),
          unsentCode(rt, ctx.recipe, previous, ctx.document),
        ),
  );
  // The page left the document a TOTP code was filled into before its click, as a code
  // input that submits on its last digit does: the page submitted the code itself, and it
  // is never filled again (ADR 0027). So did a software keyboard's page once a key was
  // pressed (ADR 0067).
  if (
    !previous.signInFill &&
    previous.document.documentId !== ctx.document.documentId &&
    codeAwaitsClick(ctx.recipe, resumed, rt.keypadPresses.get(resumed.id))
  )
    resumed = transitionLoginAttempt(resumed, autoSubmitted(ctx.recipe, resumed));
  let metadata = transitionLoginAttempt(resumed, {
    type: "NAVIGATED",
    document: ctx.document,
  });
  // A new page ends a wait for the person's click, as their press led to it, and the
  // login waits for the site until it read that page (ADR 0019).
  if (!metadata.watch) metadata = followPage(personAnswered(metadata));
  if (ctx.revised)
    metadata = transitionLoginAttempt(metadata, {
      type: "REVISED",
      recipeRevision: ctx.recipe.revision,
    });
  if (!onlyChoicesSince(snapshot.snapshot, metadata.policyRevision) && !terminal(metadata)) {
    // A login goes on while the newer settings still plan its account, as after a vault
    // sync (ADR 0027, amended 2026-12-26).
    const kept =
      snapshot.snapshot.revision > metadata.policyRevision &&
      plan.ok &&
      // Settings that turn the page to filling only, or back, stop it (ADR 0035).
      Boolean("signInFill" in plan && plan.signInFill) === Boolean(metadata.signInFill) &&
      plan.account.connectionId === metadata.account.connectionId &&
      plan.account.itemId === metadata.account.itemId;
    metadata = transitionLoginAttempt(
      metadata,
      kept
        ? { type: "POLICY_REVISED", policyRevision: snapshot.snapshot.revision }
        : { type: "POLICY_CHANGED" },
    );
    if (!kept) resumedPolicy = { cause: "settings-revision" };
  }
  return { metadata, policy: resumedPolicy };
}

/** A new login of the planned account, or why its plan cannot start here. */
export function startAttempt(
  rt: Runtime,
  ctx: AdmitStartContext,
  plan: AllowedPlan,
  { snapshot }: PlanScope,
  { start, click, typedFor }: StartedBy,
): { refused: Promise<Readiness> } | { metadata: LoginAttemptMetadata; policy?: undefined } {
  // A new login's plan carries the facts it chose its route with.
  if (!("facts" in plan)) return { refused: ctx.refuse("no-route") };
  const startKind =
    ctx.handler === undefined ? undefined : ctx.recipe.handlers?.[ctx.handler]?.kind;
  const handlerMiss =
    ctx.handler === undefined
      ? undefined
      : handlerPlanMiss(plan, startKind, { waits: rt.codeWaits !== undefined });
  if (handlerMiss) return { refused: ctx.refuse("no-route", `handler-start:${handlerMiss}`) };
  // Another tab may have started one since this page was read; nothing waits from here to
  // `holdCodeStarts` below (ADR 0049 amendment of 2026-12-24). A first step that types an
  // authenticator app's code alone is the same page to the person, and is held too.
  const codeStart = startKind === "totp" || startKind === "sent-code";
  if (
    (codeStart ||
      (!ctx.later &&
        ctx.handler === undefined &&
        (click === undefined || ctx.shownBranch !== undefined) &&
        startsWithCode(routeSteps(ctx.recipe, plan.route)))) &&
    !askedByPerson(rt, ctx.document.tabId, ctx.manual !== undefined) &&
    codeStartsHeld(rt, ctx.document.origin, ctx.incognito === true)
  )
    return { refused: ctx.refuse("not-started", "handler-held") };
  // The same holds of `countIdentifierStart` below (ADR 0092 amendment of 2026-12-25): the
  // person's own start is neither held nor counted.
  const countsStart =
    identifierStart(ctx.recipe, plan.route.route) &&
    !askedByPerson(rt, ctx.document.tabId, ctx.manual !== undefined);
  const planned = { ...plan.account, origin: ctx.document.origin };
  if (countsStart && identifierStartsLimited(rt, planned, ctx.incognito === true))
    return { refused: ctx.refuse("no-route", "sent-not-taken:start-limit") };
  // A login that starts past the first page's passkey button (ADR 0049), for its record.
  const pastButton = !!ctx.later && !ctx.later.button && ctx.recipe.passkey !== undefined;
  // An account whose route is the passkey button that shows beside the later step
  // presses it, as on the first page (ADR 0027).
  if (ctx.later?.button && plan.route.route === "passkey") ctx.later = undefined;
  // A login that starts at a later step takes the first one that shows in the variant
  // its account fits, or a passkey answer that falls back to that variant (ADR 0049); an
  // item without a password goes no further than the step before its password.
  const startVariant =
    plan.route.route === "password"
      ? plan.route.variant
      : "fallback" in plan && typeof plan.fallback === "number"
        ? plan.fallback
        : undefined;
  const later =
    ctx.later &&
    laterStart(ctx.later, {
      variant: startVariant,
      stopAt: "stopAt" in plan && typeof plan.stopAt === "number" ? plan.stopAt : undefined,
    });
  if (later && "miss" in later) return { refused: ctx.refuse("no-route", later.miss) };
  // Where the time before the login went, for the local log and the login record (ADR
  // 0019, ADR 0055): read before `startTiming` starts the document's time again.
  const startedAt = Date.now();
  const beforeShown = ctx.live.shownAt === undefined ? 0 : ctx.live.shownAt - ctx.live.timing.since;
  const admission =
    startedAt -
    Math.max(ctx.received.at, ctx.live.timing.since) -
    Math.max(0, ctx.live.timing.serviceMs + ctx.live.timing.personMs - ctx.received.spentMs);
  const timing = startTiming(rt, ctx.live, plan.account);
  let metadata = transitionLoginAttempt(
    createAttemptMetadata({
      id: newId(),
      recipe: ctx.recipe,
      policyRevision: snapshot.snapshot.revision,
      account: {
        origin: ctx.document.origin,
        connectionId: plan.account.connectionId,
        itemId: plan.account.itemId,
      },
      choice: plan.route,
      ...("fallback" in plan ? { fallback: plan.fallback } : {}),
      facts: plan.facts,
      document: ctx.document,
      ...(ctx.document.frameId === 0 ? {} : { pageOrigin: ctx.siteOrigin }),
      accountSwitched: ctx.switched,
      accountNamed: "chosen" in plan && plan.chosen?.source === "named",
      ...(rt.restarts.has(ctx.askKey) ? { restarted: true } : {}),
      fillOnly: "fillOnly" in plan,
      signInFill: "signInFill" in plan,
      fillPermissionSource: signInPermission(snapshot.snapshot.settings, ctx.live).source,
      ...(ctx.chooser
        ? { chooser: click === undefined || click === "none" ? "entry" : click }
        : {}),
      // An item without a password stops before it (ADR 0036).
      ...("stopAt" in plan && typeof plan.stopAt === "number" ? { stopAt: plan.stopAt } : {}),
      ...("identifierStop" in plan && plan.identifierStop === true ? { identifierStop: true } : {}),
      // A hand-off stops after its identifier (ADR 0036 amendment of 2026-11-28).
      ...("handoff" in plan && plan.handoff === true ? { ssoHandoff: true } : {}),
      ...(later ? { startAt: later.startAt } : {}),
      ...(later?.partial ? { startPartial: true } : {}),
      ...(start === undefined ? {} : { start }),
      ...(ctx.handler === undefined ? {} : { startHandler: ctx.handler }),
      timing,
    }),
    { type: "RESOLVE" },
  );
  openSpans(rt, metadata.id);
  // Its page hands off no more by itself, as after Back to it (#1847).
  if (metadata.ssoHandoff) fenceHandoff(rt, ctx.document.tabId, ctx.document.origin, ctx.live.path);
  // What the item holds and why the login takes its route, for its record (ADR 0055,
  // amended 2026-11-18): an SSO method only as the method chooser offered it (ADR 0085).
  const offered = offeredNative(rt, ctx, metadata);
  openMethods(
    rt,
    metadata.id,
    [
      ...(plan.facts.discoverablePasskey ? (["passkey"] as const) : []),
      ...(offered?.methods ? (["sso"] as const) : []),
      ...(plan.facts.password ? (["password"] as const) : []),
    ],
    {
      ...(metadata.fillOnly ? { fillOnly: true as const } : {}),
      ...(metadata.signInFill ? { signInFill: true as const } : {}),
      ...(offered?.picked ? { picked: true as const } : {}),
      ...(offered?.passkeyRefused ? { passkeyRefused: true as const } : {}),
      ...(pastButton ? { later: true as const } : {}),
    },
    undefined,
    // Only a password beside an SSO method is kept back once refused.
    rt.options.sso && ssoItem(snapshot, metadata.account.connectionId, metadata.account.itemId)
      ? itemRevision(plan.connection, metadata.account.itemId)
      : undefined,
  );
  addSpan(rt, metadata.id, "beforeShownMs", beforeShown);
  addSpan(rt, metadata.id, "startMs", admission);
  rt.begunIn.delete(metadata.id);
  rt.begunIn.set(metadata.id, ctx.document.documentId);
  for (const old of rt.begunIn.keys()) {
    if (rt.begunIn.size <= 256) break;
    rt.begunIn.delete(old);
  }
  if (typedFor !== undefined) holdPassword(rt, metadata.id, typedFor);
  // For a while no other login starts by itself at a code page of the site (ADR 0049
  // amendment of 2026-12-24).
  if (codeStart) void holdCodeStarts(rt, metadata, ctx.incognito === true);
  if (countsStart) countIdentifierStart(rt, planned, ctx.incognito === true);
  // No listed account fits, and the list has no button for another one (ADR 0028).
  if (click === "none") metadata = transitionLoginAttempt(metadata, { type: "NOT_LISTED" });
  return { metadata };
}

/** What the method chooser decided for this document and the login's account. */
function offeredNative(rt: Runtime, ctx: AdmitStartContext, { account }: LoginAttemptMetadata) {
  const native = rt.sso.native.get(ctx.document.tabId);
  return native &&
    sameLoginDocument(native.document, ctx.document) &&
    native.account.connectionId === account.connectionId &&
    native.account.itemId === account.itemId
    ? native
    : undefined;
}

/** Reports the login the document started or went on with. */
export function reportStart(
  rt: Runtime,
  ctx: AdmitStartContext,
  plan: AllowedPlan,
  metadata: LoginAttemptMetadata,
  resumedPolicy: PolicyChange | undefined,
  { click, listMiss }: StartedBy,
): void {
  const ssoMiss = offeredNative(rt, ctx, metadata)?.ssoMiss;
  if (!ctx.previous)
    report(rt, ctx.document, {
      type: "start",
      tabId: ctx.document.tabId,
      origin: ctx.document.origin,
      recipeId: metadata.recipeId,
      recipeRevision: metadata.recipeRevision,
      ...(metadata.layout === undefined ? {} : { layout: metadata.layout }),
      ...(ctx.layoutCount > 1 ? { layouts: ctx.layoutCount } : {}),
      route: metadata.route,
      ...(metadata.variant === undefined ? {} : { variant: metadata.variant }),
      ...("chosen" in plan && plan.chosen
        ? {
            account: plan.chosen.source,
            ...(plan.chosen.candidates === undefined ? {} : { candidates: plan.chosen.candidates }),
            ...(plan.chosen.source === "match" ||
            plan.chosen.source === "site-value" ||
            plan.chosen.source === "named"
              ? { itemId: metadata.account.itemId }
              : {}),
          }
        : {}),
      ...(ssoMiss === undefined ? {} : { ssoMiss }),
      ...(metadata.fillOnly || metadata.signInFill ? { fillOnly: true as const } : {}),
      ...(metadata.signInFill
        ? {
            fillMode: "sign-in-fill" as const,
            permissionSource: metadata.fillPermissionSource ?? "default",
          }
        : {}),
      ...(metadata.startStep === undefined ? {} : { startStep: metadata.startStep }),
      ...(metadata.startPartial ? { startPartial: true as const } : {}),
      ...(ctx.handler === undefined ? {} : { startHandler: ctx.handler }),
      ...(click ? { click } : {}),
      ...(listMiss ? { listMiss } : {}),
    });

  // Each new document of the tab resumes the attempt; only a change is news. A restarted
  // worker's reconnect admits the tab's page again at every start, so the local log keeps
  // a repeat only when its state, outcome or step differs from the document's last one
  // (ADR 0019 amendment of 2026-12-10); the report still goes to the rest.
  const unchanged =
    ctx.previous !== undefined &&
    metadata.state === ctx.previous.state &&
    metadata.outcome === ctx.previous.outcome;
  const logged =
    unchanged &&
    markNoted(
      rt,
      `${ctx.document.tabId} ${ctx.document.documentId}`,
      `attempt ${metadata.id} ${metadata.state} ${metadata.outcome ?? ""} ${metadata.stepIndex}`,
      true,
    );
  // Kept for the worker's next start.
  if (unchanged && !logged) void quietly(rt, () => saveSession(rt));
  reportAttempt(
    rt,
    metadata,
    ctx.recipe,
    resumedPolicy,
    unchanged ? { repeat: true, ...(logged ? { logged: true as const } : {}) } : {},
  );

  // A page that resumes a login stopped after a submission while it still holds the site
  // (ADR 0022) does nothing, and says why once (ADR 0019).
  if (
    ctx.previous?.state === "blocked" &&
    metadata.state === "blocked" &&
    ctx.previous.submissions > 0 &&
    holdsSite(ctx.previous, Date.now())
  )
    note(rt, ctx.document, ctx.live.url, "not-started", "stopped-login");
}
