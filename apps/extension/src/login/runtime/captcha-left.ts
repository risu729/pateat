import * as v from "valibot";
import {
  attemptPlan,
  parseAttemptMetadata,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
  type LoginStep,
  type LoginTarget,
} from "@pateat/contracts";
import { entryInspectResultSchema, stateResultSchema } from "../wire";
import { current, reportAttempt, save, saveSession, send } from "./attempt";
import { CAPTCHA_LEFT_MS } from "./constants";
import { announceAgain } from "./entry-press";
import { observe } from "./reconcile";
import { forgetSentCode } from "./sent-code";
import { forget, quietly } from "./session-store";
import { afterOwnStep, readSignInState } from "./sign-in";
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
  /** The login could not be ended there, so the wait goes on without these readings. */
  failed?: true;
}

/** Keeps with the login that the click it is at met a robot check; its next save stores it. */
export function noteCaptcha(run: Execution): void {
  const { captcha, stepIndex } = run.metadata;
  if (captcha?.step === stepIndex) return;
  run.metadata = parseAttemptMetadata({ ...run.metadata, captcha: { step: stepIndex } });
  delete run.entryRead;
}

/**
 * Whether the click the login is at met a robot check, and its result is still open. The page
 * after a `sent` login's press may show its address field again beside the word that the mail
 * went out, so that route is left out: a start sends another mail.
 */
function metCaptcha(rt: Runtime, run: Execution): boolean {
  const { metadata, live } = run;
  return (
    metadata.captcha?.step === metadata.stepIndex &&
    metadata.route !== "sent" &&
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
 * The site's stored sign-in entry on `path`: whether it can be pressed now, or is not in the
 * page at all. Only reads.
 */
async function entryOn(rt: Runtime, run: Execution, path: string) {
  const recipe = (await rt.recipes.entries(run.live.document.origin).catch(() => [])).find(
    (candidate) => candidate.entry.path === path,
  );
  if (!recipe || !current(rt, run)) return undefined;
  const { target } = recipe.entry;
  const inspected = v.safeParse(
    entryInspectResultSchema,
    await send(rt, run.live, { type: "login.entry.inspect", target, timeoutMs: 0 }).catch(
      () => undefined,
    ),
  );
  if (!inspected.success || !current(rt, run)) return undefined;
  const { state, refusal, shows, inPage } = inspected.output;
  return {
    target,
    pressable: state === "unique" && refusal === undefined,
    gone: state === "missing" && inPage === undefined,
    shows,
  };
}

/**
 * Reads once, while the login's form shows, whether the site's entry on its path is gone from
 * the page: only an entry the form took the place of tells, once it shows again, that the form
 * was left. One in a header stays there behind a dialog, also where the dialog hides it.
 */
export async function readEntry(
  rt: Runtime,
  run: Execution,
  path = run.readPath?.path ?? run.live.path,
): Promise<void> {
  if (run.entryRead || run.metadata.captcha?.entryHidden) return;
  run.entryRead = true;
  const entry = await entryOn(rt, run, path);
  const { captcha } = run.metadata;
  if (!entry?.gone || !captcha || !current(rt, run)) return;
  run.metadata = parseAttemptMetadata({
    ...run.metadata,
    captcha: { ...captcha, entryHidden: true },
  });
  await save(rt, run);
}

/**
 * Whether the loaded page shows nothing of a sign-in going on, failed or done (ADR 0029) but,
 * with `form`, the first step's fields: no failure, no password or code input, no request for
 * a passkey, no evidence of a sign-in, and no modal dialog without `own`. A CAPTCHA may show
 * beside those fields only.
 */
async function nothingElse(
  rt: Runtime,
  run: Execution,
  own: LoginTarget[],
  form: boolean,
): Promise<boolean> {
  const reading = await readSignInState(rt, run);
  if (!reading?.loaded || !current(rt, run)) return false;
  const { s1, s2, s3, s4, s5, e1, e2, e3 } = reading.signs;
  if (s1 !== form || s2 || s3 || s5 || e1 || e2 || e3 || (s4 && !form)) return false;
  const state = v.safeParse(
    stateResultSchema,
    await send(rt, run.live, { type: "login.state", own }).catch(() => undefined),
  );
  if (!state.success || !state.output.ok || !current(rt, run)) return false;
  // Beside the entry a failure counts too: it says nothing of a form, but may be this login's.
  const { modal, signs } = state.output;
  return modal === undefined && !signs.alert && !signs.invalid;
}

/**
 * Whether the page is back where the login began: the fields of its first step without those
 * it filled last, or, with no field of the login's, the site's stored sign-in entry that its
 * form had taken the place of. A form that holds both is still the submitted one in its own
 * document. Anything else that a sign-in going on, failed or done shows means it is not
 * (`nothingElse`); `beside` when the first step shows without the last beside such a thing.
 * Only reads.
 */
async function showsStart(rt: Runtime, run: Execution): Promise<boolean | "beside"> {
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
  const shows = observed.targets.map((state) => state === "unique");
  const form = shows.slice(0, begins.length);
  if (observed.path === last.path && shows.slice(last === first ? 0 : begins.length).some(Boolean))
    await readEntry(rt, run, observed.path);
  if (shows.slice(begins.length).some(Boolean) || !current(rt, run)) return false;
  if (form.every(Boolean)) {
    if (observed.path !== first.path || (last === first && !afterOwnStep(rt, run))) return false;
    return (await nothingElse(rt, run, begins, true)) || "beside";
  }
  if (
    form.some(Boolean) ||
    run.metadata.captcha?.entryHidden !== true ||
    observed.path !== last.path
  )
    return false;
  const entry = await entryOn(rt, run, observed.path);
  if (!entry?.pressable || entry.shows) return false;
  return nothingElse(rt, run, [entry.target], false);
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
    if (picked && !rt.picked.has(tabId)) rt.picked.set(tabId, picked);
    if (press && !rt.entryPresses.has(tabId)) rt.entryPresses.set(tabId, press);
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
 * login there. `shown` until then: the login neither presses nor settles meanwhile. `beside`
 * when the first step's form took the last one's place beside something else, as an error: the
 * button there is not the one the login held.
 */
export async function leftCaptcha(
  rt: Runtime,
  run: Execution,
  seen: StartShown,
): Promise<"left" | "shown" | "beside" | undefined> {
  if (!metCaptcha(rt, run)) return undefined;
  if (seen.failed) return "beside";
  const now = Date.now();
  // A held button is read each round, as the next thing its wait may do is press it.
  if (run.heldForCaptcha !== true && seen.readAt !== undefined && now - seen.readAt < 500)
    return seen.since === undefined ? undefined : "shown";
  seen.readAt = now;
  const start = await showsStart(rt, run);
  if (start !== true) {
    delete seen.since;
    return start || undefined;
  }
  if (!current(rt, run)) return undefined;
  seen.since ??= now;
  if (now - seen.since < CAPTCHA_LEFT_MS) return "shown";
  if (await startOver(rt, run)) return "left";
  // Storage did not take it, or the login went on: the wait ends as without these readings,
  // but its button is not this page's.
  seen.failed = true;
  return "beside";
}
