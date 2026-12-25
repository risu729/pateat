import * as v from "valibot";
import {
  attemptPlan,
  type LoginOperation,
  passkeyAnswersRequest,
  routeSteps,
} from "@pateat/contracts";
import { loginReadiness, responsesReplySchema } from "../wire";
import { change, current, send } from "./attempt";
import { terminal } from "./attempt-state";
import { REQUEST_WAIT_MS } from "./constants";
import { showsNow } from "./markers";
import { fallBack, passkeyAsked } from "./passkey";
import { readSignInState } from "./sign-in";
import { chooserPickedPasskey } from "./sso/passkey-refused";
import { expire } from "./step-values";
import type { Runtime } from "./state";
import type { Execution } from "./types";

// A press of the page's own passkey button that led to no passkey request (ADR 0034
// amendment of 2026-12-25): the site never asked, so no passkey failed, and the login goes
// on to the item's password from the same form (owner, 2026-12-25 05:50 UTC).

/**
 * Whether plan step `index` presses the page's passkey button on a login that has a way on
 * without the passkey: its recorded password variant, or the chooser of the item's SSO
 * methods. Only the tab's own page, whose passkey requests the bridge sees.
 */
export function mayGoUnasked(rt: Runtime, run: Execution, index: number): boolean {
  const { metadata, recipe, live } = run;
  const pressed = attemptPlan(recipe, metadata)?.[index];
  return (
    metadata.route === "passkey" &&
    !passkeyAnswersRequest(recipe) &&
    pressed?.step.kind === "click" &&
    pressed.handler === undefined &&
    live.document.frameId === 0 &&
    metadata.failureShown !== true &&
    metadata.settled !== true &&
    (metadata.variant !== undefined || chooserPickedPasskey(rt, run))
  );
}

/** The last passkey requests of the page the login runs in. */
const asksOf = (rt: Runtime, run: Execution) =>
  rt.passkeyAsks.get(`${run.live.document.tabId} ${run.live.document.origin}`);

/**
 * A tab or window opened while the tab's login runs, as a site's own passkey popup is, may
 * hold the request the bridge does not tie to the login: it counts as one of the page.
 */
export function openedElsewhere(rt: Runtime, tabId: number): void {
  const run = rt.attempts.get(tabId);
  if (run) passkeyAsked(rt, tabId, run.live.document.origin, false);
}

/**
 * Whether the first step the login would go on with shows on the page: the recorded
 * variant's. The chooser of the SSO methods reads the page again itself.
 */
async function nextStepShows(rt: Runtime, run: Execution, path: string): Promise<boolean> {
  if (chooserPickedPasskey(rt, run)) return true;
  const { variant } = run.metadata;
  const [first] =
    variant === undefined ? [] : routeSteps(run.recipe, { route: "password", variant });
  return (
    first !== undefined &&
    first.path === path &&
    (await showsNow(rt, run.live, loginReadiness(first)))
  );
}

/**
 * When the login's passkey button was pressed in the page it still runs in, with nothing
 * since that makes the result anything else than a button that did nothing: no passkey
 * request, and no step of the person's own. A restarted worker knows neither, so it leaves
 * the page to the person as before.
 */
function unaskedPress(rt: Runtime, run: Execution): number | undefined {
  const { document } = run.live;
  const effect = rt.effects.get(document.tabId);
  if (
    run.heldClick !== run.metadata.stepIndex ||
    run.heldForCaptcha === true ||
    !mayGoUnasked(rt, run, run.metadata.stepIndex) ||
    effect?.attemptId !== run.metadata.id ||
    effect.document.documentId !== document.documentId ||
    (asksOf(rt, run)?.at ?? -1) >= effect.at
  )
    return undefined;
  const step = rt.personSteps.get(`${document.tabId} ${document.origin}`);
  return step && step.at >= effect.at ? undefined : effect.at;
}

/**
 * Goes on without the passkey while the pressed button is held, once the site shows that it
 * will not ask: an answer of its own to the page's scripts came back with an HTTP error
 * after the press, and `REQUEST_WAIT_MS` passed since the last of them; or, `expired`, the
 * hold ran out. Then the page must be the same: the button and the first field of the
 * password's steps show on their path, without a failure, an unsolved CAPTCHA or a dialog
 * that opened since, and the person did nothing there. Returns whether the login went on.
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
    reading.path !== path ||
    !(await nextStepShows(rt, run, path)) ||
    !still()
  )
    return false;
  run.unaskedSince = pressedAt;
  await fallBack(rt, run, "request-missing");
  return true;
}

/**
 * Whether the page asked for a passkey after all, in the same document, once the login went
 * on to its password: one left to the browser unread counts. A conditional request alone,
 * which each sign-in form may make for its autofill, shows no prompt and does not.
 */
function askedLate(rt: Runtime, run: Execution): boolean {
  const { document } = run.live;
  return (
    run.unaskedSince !== undefined &&
    run.metadata.route === "password" &&
    rt.effects.get(document.tabId)?.document.documentId === document.documentId &&
    (asksOf(rt, run)?.promptAt ?? -1) >= run.unaskedSince
  );
}

/**
 * Stops a login that went on to its password when the page asks for a passkey after all,
 * before its next step goes to the page: once the site asked, the password never follows.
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
