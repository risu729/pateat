import * as v from "valibot";
import {
  attemptPlan,
  type LoginOperation,
  passkeyAnswersRequest,
  routeSignInTargets,
  routeSteps,
} from "@pateat/contracts";
import {
  firstReadiness,
  responsesReplySchema,
  stateResultSchema,
  type AwaitMiss,
  type LoginReadiness,
} from "../wire";
import { change, current, send, unsubmitted } from "./attempt";
import { terminal } from "./attempt-state";
import { REQUEST_HOLD_MS, REQUEST_WAIT_MS } from "./constants";
import { missNow } from "./markers";
import { openedSinceStep } from "./opened-tab";
import { bridgeAnswer, fallBack, passkeyAsked } from "./passkey";
import { observe } from "./reconcile";
import { repairAsking } from "./repair-run";
import { readSignInState } from "./sign-in";
import { passkeyOnPage } from "./sso/on-page";
import { chooserPickedPasskey } from "./sso/passkey-refused";
import { expire } from "./step-values";
import { asksForPasskey } from "./steps";
import type { Runtime } from "./state";
import type { Execution } from "./types";

// A press of the page's own passkey button that led to no passkey request (ADR 0034
// amendment of 2026-12-25): the site never asked, so no passkey failed, and the login goes
// on to the item's password from the same form (owner, 2026-12-25 05:50 UTC). So does a login
// whose page shows no passkey button at all (amendment of 2026-12-30).

/**
 * Whether plan step `index` presses the page's passkey button on a login that has a way on
 * without the passkey, its recorded password variant or the chooser of the item's SSO methods,
 * or in place of a step that types no identifier, whose form may ask for one (`asksInstead`).
 * Only the tab's own page, whose passkey requests the bridge sees.
 */
export function mayGoUnasked(rt: Runtime, run: Execution, index: number): boolean {
  const { metadata, recipe, live } = run;
  const pressed = attemptPlan(recipe, metadata)?.[index];
  if (
    pressed?.step.kind !== "click" ||
    live.document.frameId !== 0 ||
    metadata.failureShown === true ||
    metadata.settled === true
  )
    return false;
  if (pressed.handler !== undefined) return aloneAfterPress(run, index) !== undefined;
  return (
    metadata.route === "passkey" &&
    !passkeyAnswersRequest(recipe) &&
    (metadata.variant !== undefined || chooserPickedPasskey(rt, run))
  );
}

/**
 * What the step the login started at waits for, when it types no identifier (`alone`) and plan
 * step `index` pressed the page's passkey button instead of it, by a `passkey` handler with the
 * login's stop right after it (ADR 0036 amendment of 2026-12-25).
 */
function aloneAfterPress(run: Execution, index: number): LoginReadiness | undefined {
  const { metadata, recipe } = run;
  const plan = attemptPlan(recipe, metadata) ?? [];
  const { handler } = plan[index] ?? {};
  if (
    metadata.route !== "password" ||
    handler === undefined ||
    recipe.handlers?.[handler]?.kind !== "passkey" ||
    index !== (metadata.startStep ?? 0) ||
    metadata.stopAt !== index + 1
  )
    return undefined;
  const steps = plan
    .slice(index + 1)
    .flatMap((entry) => (entry.handler === undefined ? [entry.step] : []));
  const readiness = steps.length ? firstReadiness(steps) : undefined;
  return readiness?.alone ? readiness : undefined;
}

/** The last passkey requests of the page the login runs in. */
const asksOf = (rt: Runtime, run: Execution) =>
  rt.passkeyAsks.get(`${run.live.document.tabId} ${run.live.document.origin}`);

/**
 * A tab or window opened while the tab's login runs, as a site's own passkey popup is, may
 * hold the request the bridge does not tie to the login: it counts as one of the page.
 */
export function openedElsewhere(rt: Runtime, tabId: number): void {
  openedSinceStep(rt, tabId);
  const run = rt.attempts.get(tabId);
  if (run) passkeyAsked(rt, tabId, run.live.document.origin, false, run.live.document.documentId);
}

/**
 * Why the first step the login would go on with, the recorded variant's or the one its press
 * came before, is no start on the page, or undefined when it is one. The chooser of the SSO
 * methods reads the page again itself.
 */
async function nextStepMiss(
  rt: Runtime,
  run: Execution,
  path: string,
): Promise<Awaited<ReturnType<typeof missNow>>> {
  if (chooserPickedPasskey(rt, run)) return undefined;
  const { variant, stepIndex } = run.metadata;
  const steps = variant === undefined ? [] : routeSteps(run.recipe, { route: "password", variant });
  const next =
    aloneAfterPress(run, stepIndex) ?? (steps.length ? firstReadiness(steps) : undefined);
  return next?.path === path ? missNow(rt, run.live, next) : "path";
}

/**
 * Ends a login whose passkey button led to no request on a form that asks for an identifier the
 * login does not type, as its first step's wait ends there, and sends the page for repair (ADR
 * 0049 amendment of 2026-12-25). The page stays the person's.
 */
async function asksInstead(rt: Runtime, run: Execution): Promise<void> {
  await change(
    rt,
    run,
    { type: "OBSERVED", result: "challenge", document: run.live.document },
    undefined,
    "elements-timeout",
    undefined,
    "identifier",
  );
  if (current(rt, run)) repairAsking(rt, run);
}

/**
 * When the login's passkey button was pressed in the page it still runs in, with nothing
 * since that makes the result anything else than a button that did nothing: no passkey
 * request, and no step of the person's own. A restarted worker knows neither, so it leaves
 * the page to the person as before.
 */
export function pressWithoutRequest(rt: Runtime, run: Execution): number | undefined {
  const { document } = run.live;
  const effect = rt.effects.get(document.tabId);
  if (
    run.heldClick !== run.metadata.stepIndex ||
    run.heldForCaptcha === true ||
    effect?.attemptId !== run.metadata.id ||
    effect.document.documentId !== document.documentId ||
    // Since the first press, for a login that pressed again after its identifier.
    (asksOf(rt, run)?.at ?? -1) >= Math.min(effect.at, run.unasked?.since ?? effect.at) ||
    // The page's own request came before the step it stands for (ADR 0034 amendment of
    // 2026-12-26).
    bridgeAnswer(rt, run) !== undefined
  )
    return undefined;
  const step = rt.personSteps.get(`${document.tabId} ${document.origin}`);
  return step && step.at >= effect.at ? undefined : effect.at;
}

/** Such a press of a login that may go on without the passkey (`mayGoUnasked`). */
const unaskedPress = (rt: Runtime, run: Execution): number | undefined =>
  mayGoUnasked(rt, run, run.metadata.stepIndex) ? pressWithoutRequest(rt, run) : undefined;

/**
 * Goes on without the passkey while the pressed button is held, once the site shows that it
 * will not ask: an answer of its own to the page's scripts came back with an HTTP error
 * after the press, and `REQUEST_WAIT_MS` passed since the last of them; or, `expired`, the
 * hold ran out. Then the page must be the same: the button and the first field of the
 * password's steps show on their path, without a failure, an unsolved CAPTCHA or a dialog
 * that opened since, and the person did nothing there. A form that asks for an identifier the
 * password's steps do not type ends the login instead (`asksInstead`), and one that asks for
 * none after a handler's press, which the password never follows, leaves it held. Returns
 * whether the login went on or ended.
 */
export async function wentOnUnasked(
  rt: Runtime,
  run: Execution,
  expired: boolean,
): Promise<boolean> {
  const { stepIndex } = run.metadata;
  const pressedAt = unaskedPress(rt, run);
  if (pressedAt === undefined) return false;
  const still = () =>
    current(rt, run) && run.metadata.stepIndex === stepIndex && unaskedPress(rt, run) === pressedAt;
  const replied = v.safeParse(
    responsesReplySchema,
    await send(rt, run.live, { type: "login.responses" }).catch(() => undefined),
  );
  if (!replied.success || replied.output.changed || !still()) return false;
  if (!expired && (replied.output.quietMs ?? -1) < REQUEST_WAIT_MS) return false;
  const reading = await readSignInState(rt, run);
  const { path } = attemptPlan(run.recipe, run.metadata)![stepIndex]!.step;
  if (
    !still() ||
    reading?.decision !== "unknown" ||
    !reading.loaded ||
    reading.captchaUnsolved ||
    reading.path !== path
  )
    return false;
  const miss = await nextStepMiss(rt, run, path);
  if (!still()) return false;
  if (miss === "identifier") {
    await asksInstead(rt, run);
    return true;
  }
  if (miss !== undefined || run.metadata.route !== "passkey") return false;
  run.unasked = { since: pressedAt, documentId: run.live.document.documentId };
  await fallBack(rt, run, "request-missing");
  return true;
}

/**
 * Leaves the page to the person while the pressed passkey button is held, once the site did
 * not take the passkey Pateat answered it with (ADR 0036 amendment of 2027-01-02):
 * `REQUEST_HOLD_MS` after the answer the page still offers the button on its path, to be
 * pressed again. One that is disabled or busy may still exchange the answer. A page that
 * prompted for a passkey again or opened a tab, is still loading, or shows an unsolved CAPTCHA
 * or a dialog without the sign-in form waits for something else. Those stay held. Nothing
 * signs in by itself after it (`passkeyRefused`). Returns whether the login ended.
 */
export async function leftAfterAnswer(rt: Runtime, run: Execution): Promise<boolean> {
  const { recipe, metadata, live } = run;
  const { document } = live;
  const step = attemptPlan(recipe, metadata)?.[metadata.stepIndex]?.step;
  const refused = () => {
    const at = bridgeAnswer(rt, run);
    const from = rt.passkeyAnswers.get(`${document.tabId} ${document.origin}`)?.documentId;
    return (
      current(rt, run) &&
      (from === undefined || from === document.documentId) &&
      run.heldClick === metadata.stepIndex &&
      run.metadata.operationId === metadata.operationId &&
      run.heldForCaptcha !== true &&
      at !== undefined &&
      Date.now() - at >= REQUEST_HOLD_MS &&
      (asksOf(rt, run)?.promptAt ?? 0) <= at &&
      rt.effects.get(document.tabId)?.openedTab !== true
    );
  };
  if (step?.kind !== "click" || !asksForPasskey(recipe, metadata, metadata.stepIndex)) return false;
  if (!refused()) return false;
  const page = await observe(rt, run, [step.target], ["idle-button"]);
  if (page?.path !== step.path || page.targets[0] !== "unique" || !refused()) return false;
  const own = [step.target, ...routeSignInTargets(recipe, metadata.route)].slice(0, 24);
  const state = v.safeParse(
    stateResultSchema,
    await send(rt, live, { type: "login.state", own }).catch(() => undefined),
  );
  if (!state.success || !state.output.ok || !refused()) return false;
  const { signs, modal, loaded } = state.output;
  if (!loaded || modal || signs.captchaUnsolved) return false;
  await change(
    rt,
    run,
    { type: "OBSERVED", result: "challenge", document, passkeyRefused: true },
    undefined,
    undefined,
    undefined,
    "sign-in-shown",
  );
  return true;
}

/**
 * Why a wait for the button ended on a page that shows none. One that shows disabled, or
 * several that match, are there.
 */
const NOT_SHOWN: readonly (AwaitMiss | undefined)[] = ["missing", "not-rendered", "hidden-attr"];

/**
 * Goes on without the passkey once the wait for the page's passkey button ran out (`miss`) and
 * the page shows none, neither the recipe's nor any other (`passkeyOnPage`), as a site that
 * asks the browser first whether it can use a passkey does (ADR 0034 amendment of 2026-12-30):
 * to the recorded password variant while the page shows its first step, or to the chooser of
 * the item's SSO methods. Only for a login that did nothing yet, in the document it began in,
 * which never asked for a passkey. Returns whether the login went on or ended.
 */
export async function wentOnWithoutButton(
  rt: Runtime,
  run: Execution,
  miss: AwaitMiss | undefined,
): Promise<boolean> {
  const { metadata, live } = run;
  const { documentId } = live.document;
  const since = Date.now();
  const still = () =>
    current(rt, run) &&
    run.metadata === metadata &&
    unsubmitted(rt, metadata) &&
    asksOf(rt, run)?.documentId !== documentId;
  if (
    !NOT_SHOWN.includes(miss) ||
    metadata.route !== "passkey" ||
    metadata.stepIndex !== 0 ||
    !mayGoUnasked(rt, run, 0) ||
    !still()
  )
    return false;
  const { path } = attemptPlan(run.recipe, metadata)![0]!.step;
  if ((await nextStepMiss(rt, run, path)) !== undefined || !still()) return false;
  if ((await passkeyOnPage(rt, live)) || !still()) return false;
  run.unasked = { since, documentId };
  await fallBack(rt, run, "button-missing");
  return true;
}

/**
 * Whether the page asked for a passkey after all, in the same document, once the login went
 * on to its password, or to its identifier until the button is pressed again: one left to the browser unread counts. A conditional request alone,
 * which each sign-in form may make for its autofill, shows no prompt and does not.
 */
function askedLate(rt: Runtime, run: Execution): boolean {
  const { route, identifierFirst, stepIndex } = run.metadata;
  return (
    run.unasked !== undefined &&
    (route === "password" || (identifierFirst !== undefined && stepIndex <= identifierFirst)) &&
    run.unasked.documentId === run.live.document.documentId &&
    (asksOf(rt, run)?.promptAt ?? -1) >= run.unasked.since
  );
}

/**
 * Stops a login that went on when the page asks for a passkey after all, before its next step
 * goes to the page: once the site asked, neither the password nor a second press follows.
 * An `undelivered` operation, whose intent is recorded already, is ended first: a fill as one
 * that changed nothing, a click as one that may have submitted, as `expire` records them.
 * Returns whether it stopped.
 */
export async function askedAfterAll(
  rt: Runtime,
  run: Execution,
  undelivered?: LoginOperation,
): Promise<boolean> {
  if (!askedLate(rt, run)) return false;
  if (undelivered) {
    await expire(rt, run, undelivered);
    if (current(rt, run) && run.metadata.state === "retryable")
      await change(rt, run, { type: "RETRY" });
  }
  if (current(rt, run) && !terminal(run.metadata))
    await change(rt, run, {
      type: "OBSERVED",
      result: "challenge",
      document: run.live.document,
    });
  return true;
}
