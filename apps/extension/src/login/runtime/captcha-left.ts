import * as v from "valibot";
import {
  attemptPlan,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
  type LoginStep,
} from "@pateat/contracts";
import { entryInspectResultSchema } from "../wire";
import { current, reportAttempt, saveSession, send } from "./attempt";
import { CAPTCHA_LEFT_MS } from "./constants";
import { announceAgain } from "./entry-press";
import { observe } from "./reconcile";
import { forgetSentCode } from "./sent-code";
import { forget, quietly } from "./session-store";
import { afterOwnStep } from "./sign-in";
import { ssoChild } from "./sso-state";
import { startsAgain } from "./starts-again";
import type { Runtime } from "./state";
import { recordKey, stepTargets } from "./steps";
import type { Execution } from "./types";

// A login whose robot check failed or was left, in a tab back where the login began (ADR 0029
// amendment of 2026-12-28): it ends, and the tab starts again once.

type Fill = Extract<LoginStep, { kind: "fill" }>;

/** What a wait for a login's result read of its start so far. */
export interface StartShown {
  /** Since when every reading showed the start. */
  since?: number;
  readAt?: number;
}

/** Whether the login's last submission met a robot check, and it still waits for its result. */
function metCaptcha(rt: Runtime, run: Execution): boolean {
  const { metadata, live } = run;
  return (
    (run.captchaAsked === true || metadata.captchaPressed === true) &&
    ["awaiting-result", "reconciling", "watching"].includes(metadata.state) &&
    metadata.failureShown !== true &&
    metadata.fillOnly !== true &&
    metadata.signInFill !== true &&
    live.document.frameId === 0 &&
    live.topUrl === undefined &&
    !ssoChild(rt.sso, metadata)
  );
}

/**
 * Whether the page is back where the login began: the fields of its first step without those
 * it filled last, or, with no field of the login's, the site's stored sign-in entry. A form
 * that holds both is still the submitted one in its own document; in a new one it counts
 * only without a password, as the password form shown again is a failure (ADR 0021 D). Only
 * reads.
 */
async function showsStart(rt: Runtime, run: Execution): Promise<boolean> {
  const fills = (attemptPlan(run.recipe, run.metadata) ?? [])
    .slice(0, run.metadata.stepIndex + 1)
    .flatMap(({ step }): Fill[] => (step.kind === "fill" ? [step] : []));
  const [first] = fills;
  const last = fills.at(-1);
  if (!first || !last) return false;
  const [begins, ends] = [stepTargets(first), last === first ? [] : stepTargets(last)];
  const observed = await observe(
    rt,
    run,
    [...begins, ...ends],
    [...begins, ...ends].map(() => "writable" as const),
  );
  if (!observed) return false;
  const form = observed.targets.slice(0, begins.length);
  if (observed.targets.slice(begins.length).some((state) => state === "unique")) return false;
  if (form.every((state) => state === "unique"))
    return (
      observed.path === first.path &&
      (last !== first ||
        (afterOwnStep(rt, run) && first.fields.every(({ slot }) => slot !== "password")))
    );
  if (form.includes("unique")) return false;
  const entry = (await rt.recipes.entries(run.live.document.origin).catch(() => [])).find(
    (candidate) => candidate.entry.path === observed.path,
  );
  if (!entry || !current(rt, run)) return false;
  const inspected = v.safeParse(
    entryInspectResultSchema,
    await send(rt, run.live, {
      type: "login.entry.inspect",
      target: entry.entry.target,
      timeoutMs: 0,
    }).catch(() => undefined),
  );
  if (!inspected.success) return false;
  const { state, refusal, shows } = inspected.output;
  return state === "unique" && refusal === undefined && shows === undefined;
}

/**
 * Ends the login, which holds the site's other tabs no more, and has its page announce itself
 * as a new one: the tab starts again once, pressing the site's entry again where the form is
 * behind it, or asks as after a stopped login when this was already such a restart.
 */
async function startOver(rt: Runtime, run: Execution): Promise<boolean> {
  const { live } = run;
  const login: LoginAttemptMetadata = run.metadata;
  const { tabId, origin } = live.document;
  const key = recordKey(tabId, origin);
  const pick = rt.picked.get(tabId);
  const picked = pick?.attemptId === login.id ? pick : undefined;
  const again = startsAgain(login, picked !== undefined && !picked.site, true);
  const marks = again ? rt.restarts : rt.stoppedAsks;
  const marked = !marks.has(key);
  const press = again ? rt.entryPresses.get(tabId) : undefined;
  marks.add(key);
  if (picked) rt.picked.delete(tabId);
  if (press) rt.entryPresses.delete(tabId);
  // Either must hold after a restart of the worker, so it is stored first.
  const stored = await saveSession(rt).then(
    () => true,
    () => false,
  );
  // Nor does a login that ended or moved to another document meanwhile end here.
  if (!stored || !current(rt, run)) {
    if (marked) marks.delete(key);
    if (picked) rt.picked.set(tabId, picked);
    if (press) rt.entryPresses.set(tabId, press);
    if (stored) await quietly(rt, () => saveSession(rt));
    return false;
  }
  rt.attempts.delete(tabId);
  forgetSentCode(rt, login.id);
  reportAttempt(rt, transitionLoginAttempt(login, { type: "CANCEL" }), run.recipe, undefined, {
    reason: "captcha-left",
  });
  await forget(rt, key).catch(() => undefined);
  if (again) {
    // The page is no page after a sign-in, nor one whose entry already opened its form.
    clearTimeout(rt.entryTimers.get(tabId));
    rt.entryTimers.delete(tabId);
    rt.signInSubmits.delete(tabId);
    rt.afterSignIn.delete(tabId);
    delete live.entryPast;
  }
  void announceAgain(live, true);
  return true;
}

/**
 * Reads, in a round of a wait for the result of a login that met a robot check, whether the
 * tab is back where the login began, and once it showed that for `CAPTCHA_LEFT_MS` ends the
 * login there. `shown` until then: the page is neither pressed nor settled meanwhile.
 */
export async function leftCaptcha(
  rt: Runtime,
  run: Execution,
  seen: StartShown,
): Promise<"left" | "shown" | undefined> {
  if (!metCaptcha(rt, run)) return undefined;
  const now = Date.now();
  // A held button is read each round, as the next thing its wait may do is press it.
  if (run.heldForCaptcha !== true && seen.readAt !== undefined && now - seen.readAt < 500)
    return seen.since === undefined ? undefined : "shown";
  seen.readAt = now;
  if (!(await showsStart(rt, run))) {
    delete seen.since;
    return undefined;
  }
  if (!current(rt, run)) return undefined;
  seen.since ??= now;
  if (now - seen.since < CAPTCHA_LEFT_MS) return "shown";
  if (await startOver(rt, run)) return "left";
  // Storage did not take it, or the login went on: this reading counts for nothing.
  delete seen.since;
  return undefined;
}
