import * as v from "valibot";
import {
  attemptPlan,
  awaitPerson,
  followPage,
  personAnswered,
  routeSignInPaths,
  routeSignInTargets,
  sameLoginDocument,
  sameLoginTarget,
  transitionLoginAttempt,
  type LoginTarget,
} from "@pateat/contracts";
import {
  stateResultSchema,
  CAPTCHA_ROUND_MS,
  CAPTCHA_WAIT_MS,
  HELD_CLICK_WAIT_MS,
  type InPlaceNext,
} from "../wire";
import {
  decideSignInState,
  reachedReturnTarget,
  type ReshownMiss,
  type SignInDecision,
  type SignInSigns,
} from "../sign-in-state";
import type { AlertMiss } from "../../page/sign-in-state";
import { loginUsernameFieldId } from "../vault";
import { type Execution, type SignInReading } from "./types";
import { type AdvanceMiss } from "./report";
import { refuseStaying } from "./detail-once";
import { formAgain, formInAnswer, onlyForm, sameMarkers, markerProof, stepTargets } from "./steps";
import {
  ADVANCE_LOG_TARGETS,
  SIGN_IN_LOAD_WAIT_MS,
  WATCH_POLL_MS,
  WATCH_SETTLE_MS,
} from "./constants";
import { current, report, reportAttempt, save, send, stepWaitMs, change } from "./attempt";
import { openStop, terminal } from "./attempt-state";
import { asksCodeAgain, failureRejects, observe, reconcile, startCodeField } from "./reconcile";
import { mayRead } from "./plan-2";
import { learn } from "./judge";
import { watchedCode } from "./watched-code";
import { sentCodeLeft } from "./sent-code";
import { readField } from "./field-read";
import { onSentPage } from "./sent-route";
import { renewHeldWait } from "./sent-code-register";
import { typeIdentifierAfterPress } from "./identifier-first";
import { answeredPress } from "./passkey";
import { leftAfterAnswer, wentOnUnasked } from "./passkey-unasked";
import { armSiteWait } from "./session-store";
import { noteRobotCheck } from "./moves";
import { leftCaptcha, noteCaptcha, readEntry, type StartShown } from "./captcha-left";
import { markersSay } from "./seen-markers";
import { noteFormAgain } from "./moves";
import type { Runtime } from "./state";

/**
 * Reads and logs the sign-in state of ADR 0029 for a page no check explained: its signs
 * and what the ADR does with it. Returns the decision, `confirmed` when it was read in the
 * fully loaded document, on the passkey route too (ADR 0029 amendments of 2026-10-24 and
 * 2026-11-03), in the document the login runs in: the tab's page or its frame (ADR 0086).
 */
export async function signInState(
  rt: Runtime,
  run: Execution,
  advance?: AdvanceMiss,
): Promise<SignInReading | undefined> {
  let reading = await readSignInState(rt, run);
  // A decision counts once it is read in a fully loaded document, so a page whose signs
  // are still rendering is not settled; a document still loading is read again once its
  // `load` event fired, waited for as a signal and at most `SIGN_IN_LOAD_WAIT_MS` (ADR
  // 0082), and then read afresh, so no sign it gives was read before the load. `unknown`
  // changes nothing and is not read again, unless it is the sign-in form shown again with
  // nothing else, on which the tab asks again (ADR 0021 D).
  if (reading && !reading.loaded && acts(reading)) {
    if (!current(rt, run) || terminal(run.metadata)) return undefined;
    reading = await readSignInState(rt, run, SIGN_IN_LOAD_WAIT_MS);
    if (reading?.loaded && current(rt, run) && !terminal(run.metadata))
      reading = await readSignInState(rt, run);
  }
  if (!reading || !current(rt, run) || terminal(run.metadata)) return undefined;
  noteReading(rt, run, reading);
  reportReading(rt, run, reading, advance);
  return {
    decision: reading.decision,
    confirmed: reading.loaded && acts(reading),
    ...(reading.signs.reshown ? { reshown: true as const } : {}),
    ...(formAgain(reading.signs) ? { formAgain: true as const } : {}),
    ...(reading.formShown ? { formShown: true as const } : {}),
    ...(reading.decision === "unknown" && !reading.signs.s1 ? { markerSeen: true as const } : {}),
    ...(reading.errorPage === undefined ? {} : { errorPage: reading.errorPage }),
    ...(reading.signs.s2 && !reading.signs.s4 ? { asksPassword: true as const } : {}),
    ...(reading.signs.s3 && !reading.signs.s4 ? { asksCode: true as const } : {}),
    ...(reading.robotCheck ? { robotCheck: true as const } : {}),
  };
}

/**
 * Reads the sign-in state once while the result of a step is still observed, before its
 * budget ran out (ADR 0029, amended 2026-11-03): true when the fully loaded document reads
 * `signed-in`, after logging that reading as {@link signInState} does, so the login
 * completes at once. If the same document shows the sign-in form again soon after, the
 * result is corrected (`admitRecord`). Any other reading is not logged and waits for the
 * budget: a failure shown in the submitted document may be one from before the site
 * answered, and a page with no sign is only judged once the budget ran out.
 */
export async function signedInAtOnce(rt: Runtime, run: Execution): Promise<boolean> {
  const reading = await readSignInState(rt, run);
  if (!reading || !current(rt, run) || terminal(run.metadata)) return false;
  if (reading.decision !== "signed-in" || !reading.loaded) return false;
  reportReading(rt, run, reading);
  return true;
}

type Reading = NonNullable<Awaited<ReturnType<typeof readSignInState>>>;

/** Whether a reading would change the login: any decision but `unknown`, or the form again. */
const acts = (reading: Reading) => reading.decision !== "unknown" || formAgain(reading.signs);

/**
 * Notes that the site answered the login's last step with its sign-in form again (ADR 0022
 * amendment of 2026-12-30): a loaded document other than the one the step ran in shows it
 * once the wait for a result ran out. In the step's own document the form may only stay
 * until the site moves on.
 */
function noteReading(rt: Runtime, run: Execution, reading: Reading): void {
  if (reading.loaded && formInAnswer(reading.signs) && !inOwnStepDocument(rt, run))
    noteFormAgain(rt, run);
}

/** Logs one reading of the sign-in state as `login.state` (ADR 0019). */
function reportReading(rt: Runtime, run: Execution, reading: Reading, advance?: AdvanceMiss) {
  report(rt, run.live.document, {
    type: "state",
    tabId: run.live.document.tabId,
    origin: run.live.document.origin,
    recipeId: run.recipe.id,
    recipeRevision: run.recipe.revision,
    route: run.metadata.route,
    ...reading.signs,
    decision: reading.decision,
    ...(reading.errorPage === undefined ? {} : { errorStatus: reading.errorPage }),
    ...(run.metadata.settled ? { settled: true as const } : {}),
    ...reading.misses,
    ...advance,
  });
}

/**
 * Why an advance whose next step is on its own path (ADR 0013) was not confirmed, for the
 * log only (ADR 0019): the next step's first targets as measured just before the advance
 * (`unmeasured` without that measurement, as in another document after a worker restart
 * or for another operation), as read now with the same requirement, the check that
 * decided each reading now, and whether the page is on the step's path. Codes only.
 */
export async function advanceMiss(
  rt: Runtime,
  run: Execution,
  inPlace: InPlaceNext,
  path: string,
): Promise<AdvanceMiss | undefined> {
  const targets = inPlace.targets.slice(0, ADVANCE_LOG_TARGETS);
  const observed = await observe(
    rt,
    run,
    targets,
    targets.map(() => inPlace.require),
    { explain: true },
  );
  if (!observed?.checks) return undefined;
  const measured =
    run.inPlace && run.inPlace.operationId === run.metadata.operationId
      ? run.inPlace.before
      : undefined;
  return {
    advanceBefore: measured ? measured.slice(0, ADVANCE_LOG_TARGETS).join(".") : "unmeasured",
    advanceAfter: observed.targets.join("."),
    advanceWhy: observed.checks.join("."),
    advancePath: observed.path === path ? "same" : "other",
  };
}

/** Whether a sign-in target is the passkey route's button rather than a field (ADR 0027). */
export function passkeyButton(_rt: Runtime, run: Execution, target: LoginTarget): boolean {
  const button = run.metadata.route === "passkey" ? run.recipe.passkey?.target : undefined;
  return button !== undefined && sameLoginTarget(target, button);
}

/**
 * The page's signs of ADR 0029 and the decision they give, and whether the document has
 * finished loading. The username goes to the page's content script for its comparison
 * only.
 */
/**
 * Whether a signed-in marker of another layout of the login's recipe shows (ADR 0060),
 * read as the login's own markers are (`markersSay`), or `none`; `undefined` when the page
 * could not be read.
 */
export async function otherLayoutsMarked(
  rt: Runtime,
  run: Execution,
): Promise<ReturnType<typeof markersSay> | "none"> {
  const { recipe } = run;
  const layouts = await Promise.resolve(rt.recipes.layoutsOf?.(recipe.origin, recipe.id)).catch(
    () => undefined,
  );
  let seen = false;
  /* eslint-disable no-await-in-loop */
  for (const other of layouts ?? []) {
    if (other.layout === recipe.layout && sameMarkers(other, recipe)) continue;
    const proof = markerProof(other, other.origin, { hiddenGone: afterOwnStep(rt, run) });
    if (!proof.targets.length) continue;
    const marked = await observe(rt, run, proof.targets, proof.shown, {
      links: proof.links,
      hidden: proof.hidden,
    });
    if (!marked) return undefined;
    const say = markersSay(rt, run, proof, marked);
    if (say === "proved") return say;
    if (say) seen = true;
  }
  /* eslint-enable no-await-in-loop */
  return seen ? "seen" : "none";
}

/** The username each run read for E2, kept only as long as the run is. */
const runUsernames = new WeakMap<
  Execution,
  { itemId: string; fieldId: string; username: string | undefined }
>();

/**
 * Whether the login reads a new document after its own effect step: one other than the
 * step's, in the step's frame, while it is not watched, as a watch's pages are the
 * person's. A sign-in field such a document only keeps hidden is not
 * its sign-in form, as My Digital Connect's signed-in page keeps hidden copies of its
 * fields (ADR 0029 amendment of 2026-11-21); a form hidden again in the step's own
 * document still is. Without the step in memory, as after a worker restart, it is not.
 */
export function afterOwnStep(rt: Runtime, run: Execution): boolean {
  const effect = rt.effects.get(run.live.document.tabId);
  return (
    run.metadata.watch === undefined &&
    effect?.attemptId === run.metadata.id &&
    effect.document.frameId === run.live.document.frameId &&
    !sameLoginDocument(effect.document, run.live.document)
  );
}

/**
 * Whether the login reads the document its own effect step ran in, in the step's frame
 * (ADR 0029 amendment of 2026-11-28), watched or not. Without the step in memory, as after
 * a worker restart, it is not.
 */
export function inOwnStepDocument(rt: Runtime, run: Execution): boolean {
  const effect = rt.effects.get(run.live.document.tabId);
  return (
    effect?.attemptId === run.metadata.id &&
    effect.document.frameId === run.live.document.frameId &&
    sameLoginDocument(effect.document, run.live.document)
  );
}

export async function readSignInState(
  rt: Runtime,
  run: Execution,
  /**
   * When given, the page is read once its document has loaded, or when this many
   * milliseconds ran out first: the content script waits for its `load` event.
   */
  loadWithinMs?: number,
): Promise<
  | {
      signs: SignInSigns;
      decision: SignInDecision;
      loaded: boolean;
      /**
       * The page shows a sign-in input and no other sign (`onlyForm`). A code input (S3)
       * that is itself one of the login's sign-in inputs is no other sign.
       */
      formShown: boolean;
      /**
       * The HTTP status of an error, 400 to 599, of the first new document after this
       * attempt's submission, when it shows no sign and no evidence of a sign-in. Or that of
       * a refusal the page's own request came back with after the press, while the page still
       * shows the sign-in form alone (amendment of 2026-12-30).
       */
      errorPage?: number;
      /** The path the reading was taken on. */
      path: string;
      /** Why S1 is not read as the form shown again, or F2 not on it, for the log. */
      misses: { reshownMiss?: ReshownMiss; alertMiss?: AlertMiss };
      /** S4 shows and is not solved yet (ADR 0029 amendment of 2026-11-07). */
      captchaUnsolved: boolean;
      /** The page is only a robot check in place of the site's (amendment of 2026-12-30). */
      robotCheck: boolean;
    }
  | undefined
> {
  const { recipe, metadata } = run;
  // Each marker shown, with the fields it needs gone counted even when hidden, as the
  // completion check counts them: a login form that hides itself again after a failed
  // sign-in is not a sign-in. In a new document after the login's own step, only shown.
  // The markers are read on their own, so they never crowd out the sign-in fields.
  const proof = markerProof(recipe, recipe.origin, { hiddenGone: afterOwnStep(rt, run) });
  const fills = routeSignInTargets(recipe, metadata.route).slice(0, 24);
  // Only a shown input counts as a field: another page may give a sign-in field's locator
  // to another element, as Wise's signed-in page gave its React ID to an empty div
  // (2026-10-12), and JetBrains Account's code page the email input's test attribute to
  // its code input, which never counts (issue #1413). The passkey route's button is no
  // input and counts when shown.
  const observed = await observe(
    rt,
    run,
    fills,
    fills.map((target) => (passkeyButton(rt, run, target) ? "shown" : "shown-input")),
  );
  if (!observed) return undefined;
  const marked =
    proof.targets.length > 0
      ? await observe(rt, run, proof.targets, proof.shown, {
          links: proof.links,
          hidden: proof.hidden,
        })
      : undefined;
  if (proof.targets.length > 0 && !marked) return undefined;
  // The signed-in markers the recipe's other layouts learned count as well (ADR 0060): a
  // page of one layout's site may sign in to a page another layout learned.
  const otherMarked = await otherLayoutsMarked(rt, run);
  if (otherMarked === undefined) return undefined;
  // The code page a login started at may show again, on any path, with its code's field
  // described as another input (ADR 0049 amendment of 2026-12-24).
  const asksCode = await asksCodeAgain(rt, run);
  if (!current(rt, run)) return undefined;
  const authorized = await mayRead(rt, run);
  if (!authorized) return undefined;
  let username: string | undefined;
  // A login that stops before its item's missing password is not signed in by its
  // username in the header or navigation (E2): the page after the identifier may show it
  // before the sign-in (ADR 0036). Nor is a `sent` login by the address on the page its
  // press left, still on a sign-in path: only the address was submitted, and the page names
  // it to say where the link or code went (ADR 0029 amendment of 2026-12-24). The username
  // is not read for either at all.
  const addressSent =
    onSentPage(rt, run) && routeSignInPaths(recipe, metadata.route).includes(observed.path);
  const usernameField =
    openStop(rt, metadata, [run.live.document.origin, recipe.origin]) === undefined && !addressSent
      ? loginUsernameFieldId(authorized.connection, metadata.account.itemId)
      : undefined;
  if (usernameField) {
    // The state is read every round of a step's observation (ADR 0029, amended
    // 2026-11-03), so the run's username is taken from the vault once per account.
    const kept = runUsernames.get(run);
    if (kept?.itemId === metadata.account.itemId && kept.fieldId === usernameField)
      ({ username } = kept);
    else {
      try {
        username = await readField(rt, run, {
          account: metadata.account,
          connection: authorized.connection,
          fieldId: usernameField,
        });
        runUsernames.set(run, {
          itemId: metadata.account.itemId,
          fieldId: usernameField,
          username,
        });
      } catch {
        username = undefined;
      }
      if (!current(rt, run)) return undefined;
    }
  }
  const says = [marked && markersSay(rt, run, proof, marked), otherMarked];
  const s1 = observed.targets.slice(0, fills.length).some((state) => state === "unique");
  const { tabId, origin: pageOrigin } = run.live.document;
  const effect = rt.effects.get(tabId);
  // The sign-in form shown again in the first new document of the login's frame after this
  // attempt's password submission (the tab's top document for a top-level login, ADR 0086),
  // as by a site that answers a failed submission with its sign-in page: its inputs' marks
  // and the alerts next to it are read without the step's own reading (owner, 2026-10-12
  // 22:03 UTC). A later document, such as the person's own retry, is not; nor is one after
  // an advance or a passkey step. Without the step in memory, as after a worker restart, it
  // is not read.
  const reshownMiss: ReshownMiss | undefined =
    effect?.attemptId !== metadata.id
      ? "no-effect"
      : effect.passkey
        ? "passkey-step"
        : !effect.submits
          ? "not-submit"
          : sameLoginDocument(effect.document, run.live.document)
            ? "same-document"
            : effect.next === undefined
              ? "late"
              : effect.next !== run.live.document.documentId
                ? "later-document"
                : undefined;
  const reshown = s1 && reshownMiss === undefined;
  let response: unknown;
  try {
    response = await send(rt, run.live, {
      type: "login.state",
      ...(username ? { account: { username } } : {}),
      ...(reshown ? { fields: fills } : {}),
      ...(s1 ? { own: fills } : { swapped: fills }),
      ...(loadWithinMs === undefined ? {} : { loadWithinMs }),
    });
  } catch {
    return undefined;
  }
  if (!current(rt, run)) return undefined;
  const parsed = v.safeParse(stateResultSchema, response);
  if (!parsed.success || !parsed.output.ok) return undefined;
  const page = parsed.output.signs;
  if (page.robotCheck) noteRobotCheck(run.live);
  const requested = rt.passkeyRequests.get(`${tabId} ${pageOrigin}`);
  const answered = rt.passkeyAnswers.get(`${tabId} ${pageOrigin}`)?.at;
  const signInUrl = rt.signInUrls.get(tabId);
  const signs: SignInSigns = {
    s1,
    s2: page.password,
    s3: page.code || asksCode,
    s4: page.captcha,
    // After a step that asked for a passkey itself, its request counts only while no
    // answer of Pateat's followed it: one still open, left to the browser, or another
    // after the answer (ADR 0029 amendment of 2026-10-24).
    s5:
      effect?.attemptId === metadata.id &&
      requested !== undefined &&
      requested >= effect.at &&
      (!effect.request || answered === undefined || answered < requested),
    // A failure counts only next to the sign-in fields.
    f1: s1 && page.invalid,
    f2: s1 && page.alert,
    e1: says.includes("proved"),
    ...(says.includes("seen") ? { e1Seen: true as const } : {}),
    e2: page.username === true,
    // The document's path now, which follows a route change of a single-page site.
    e3:
      signInUrl?.attemptId === metadata.id &&
      reachedReturnTarget(
        signInUrl.url,
        `${pageOrigin}${observed.path}`,
        routeSignInPaths(recipe, metadata.route),
      ),
    ...(reshown ? { reshown: true as const } : {}),
  };
  // Value-free reasons for the log: why the form was not read as shown again, or why no
  // alert beside it counted (ADR 0019).
  const misses =
    s1 && reshownMiss !== undefined
      ? { reshownMiss }
      : reshown && !signs.f2 && page.alertMiss !== undefined
        ? { alertMiss: page.alertMiss }
        : {};
  const decision = decideSignInState(signs);
  const formShown = onlyForm(parsed.output.ownCode ? { ...signs, s3: false } : signs);
  const errorPage =
    decision === "judge" && reshownMiss === undefined
      ? parsed.output.errorStatus
      : formShown
        ? parsed.output.refusedStatus
        : undefined;
  return {
    signs,
    decision,
    ...(errorPage === undefined ? {} : { errorPage }),
    loaded: parsed.output.loaded,
    formShown,
    path: observed.path,
    misses,
    captchaUnsolved: page.captchaUnsolved === true,
    robotCheck: page.robotCheck === true,
  };
}

/**
 * Whether the login's document shows a CAPTCHA the person has not solved yet (ADR 0029,
 * S4), read alone: no vault field is read for it. False when the page could not be read.
 */
export async function captchaUnsolved(rt: Runtime, run: Execution): Promise<boolean> {
  return (await stateSigns(rt, run))?.captchaUnsolved === true;
}

/** What the page's shown code inputs say of the next code, or `undefined` when nothing. */
export async function nextCodeSign(rt: Runtime, run: Execution) {
  return (await stateSigns(rt, run, { nextCode: true }))?.nextCode;
}

/** The page's sign-in signs, as `login.state` reads them, or `undefined` unread. */
async function stateSigns(rt: Runtime, run: Execution, ask: { nextCode?: true } = {}) {
  let response: unknown;
  try {
    response = await send(rt, run.live, { type: "login.state", ...ask });
  } catch {
    return undefined;
  }
  const parsed = v.safeParse(stateResultSchema, response);
  return parsed.success && parsed.output.ok ? parsed.output.signs : undefined;
}

/**
 * Waits in the login's document until a CAPTCHA the person has not solved passes or goes,
 * `CAPTCHA_ROUND_MS` at most: the page checks it again only when it changes, so the worker
 * reads nothing meanwhile, and is kept up, as no read resets its idle timeout (ADR 0029
 * amendment of 2026-12-26). The login's wait for a sent code is registered anew before it
 * runs out (`renewHeldWait`). A page that cannot be read ends it at once.
 */
async function captchaSettles(rt: Runtime, run: Execution): Promise<void> {
  const started = Date.now();
  // The press that makes the site send its code may come long after the login's wait began.
  await renewHeldWait(rt, run);
  rt.vars.captchaWaits += 1;
  armSiteWait(rt);
  try {
    await send(rt, run.live, { type: "login.state", captchaWithinMs: CAPTCHA_ROUND_MS });
  } catch {
    // The document went: the next round reads where the login is.
  } finally {
    rt.vars.captchaWaits -= 1;
    armSiteWait(rt);
  }
  // A page that answers at once, as one whose CAPTCHA passed just then, is read no more
  // often than every half second, as before (ADR 0029, S4).
  const left = started + 500 - Date.now();
  if (left > 0) await new Promise<void>((resolve) => setTimeout(resolve, left));
}

/**
 * A click left to the person under a CAPTCHA whose CAPTCHA passed, by itself as Cloudflare
 * Turnstile does in a background tab or solved by the person, while its button shows
 * pressable on the step's path: the login goes back to that click, which its steps then
 * press as their own, once per login (ADR 0029, S4, owner 2026-12-19 and 2026-12-24).
 * Only a CAPTCHA this wait read unsolved counts as passed. `seen` keeps, across the wait's
 * rounds, whether it did, and when it last read it unsolved: a press of the person's own
 * since then (their trusted click on the form's submit button or Enter in it, ADR 0034)
 * leaves the button theirs for the rest of the wait, so a person who presses as soon as
 * they solved it is not followed by a second press. Returns whether the login went back.
 */
async function pressAfterCaptcha(
  rt: Runtime,
  run: Execution,
  seen: { unsolved: boolean; now: boolean; since: number; pressed: boolean },
): Promise<boolean> {
  seen.now = false;
  const { stepIndex } = run.metadata;
  const step = attemptPlan(run.recipe, run.metadata)?.[stepIndex]?.step;
  if (run.heldForCaptcha !== true || run.heldClick !== stepIndex || step?.kind !== "click")
    return false;
  const readAt = Date.now();
  const signs = await stateSigns(rt, run);
  if (!signs || !current(rt, run)) return false;
  // The person may still be typing a picture's characters, and only they know when they are
  // done: the button stays theirs for the rest of the wait (ADR 0029 amendment of 2026-12-30).
  if (signs.captchaPicture) seen.pressed = true;
  // A press made while the CAPTCHA was still unsolved sent nothing the site took. One that
  // asks again after Pateat's own press is read too, so its wait lasts as long, but is the
  // person's to press.
  if (signs.captchaUnsolved === true) {
    seen.unsolved = true;
    seen.now = true;
    seen.since = readAt;
    return false;
  }
  if (run.metadata.captchaPressed === true) return false;
  if (!seen.unsolved || personPressed(rt, run, seen)) return false;
  const observed = await observe(rt, run, stepTargets(step), ["clickable"]);
  if (!observed || observed.path !== step.path || observed.targets[0] !== "unique") return false;
  if (!current(rt, run) || run.metadata.stepIndex !== stepIndex || personPressed(rt, run, seen))
    return false;
  const event = { type: "CAPTCHA_PASSED" as const, document: run.live.document };
  // A login the machine would not take back, as one whose budget is spent, keeps waiting
  // for the person.
  const back = transitionLoginAttempt(run.metadata, event);
  if (back.state !== "ready" || back.captchaPressed !== true) return false;
  // The person's wait ends here; the press is Pateat's own.
  run.metadata = followPage(personAnswered(run.metadata));
  delete run.heldClick;
  delete run.heldForCaptcha;
  await change(rt, run, event);
  return current(rt, run) && run.metadata.state === "ready";
}

/**
 * Whether the person stepped on their own in the login's document since `seen.since` (ADR
 * 0034), kept in `seen.pressed` once read, as the tab's step may be forgotten meanwhile.
 */
export function personPressed(
  rt: Runtime,
  run: Execution,
  seen: { since: number; pressed: boolean },
): boolean {
  const { document } = run.live;
  const step = rt.personSteps.get(`${document.tabId} ${document.origin}`);
  if (step && step.documentId === document.documentId && step.at >= seen.since) seen.pressed = true;
  return seen.pressed;
}

/**
 * Whether the page a step's result is read on waits for the person, as it still shows the
 * sign-in form (S1): over a CAPTCHA (ADR 0029, S4, amendment of 2026-11-07), as a site that
 * asks for one only once its button was pressed does, or after the `sent` route's press.
 * With no failure next to the form (`unknown`) it waits while it shows a CAPTCHA the person
 * has not solved (`unsolved`), or, once one showed while this result was read (`shown`),
 * after it closed (`after`): the site may go on once the person presses its button again.
 * In the document of the `sent` route's press it waits without a CAPTCHA too, and beside a
 * failure (`address`): the site refused no credential, only an address or the browser, and
 * the person may press again there (amendment of 2026-12-25). Another failure next to the
 * form or a sign-in in the loaded document (`decides`) and any other reading (`undefined`)
 * are read as without a wait; a page that could not be read, or one still loading that
 * would decide, is `unread`. On the passkey route a failure next to the form waits as
 * `unknown` does, but in a new document after Pateat's answer (`failureRejects`). A page that
 * is only a robot check in place of the site's (`robot-check`) waits as one with a CAPTCHA
 * unsolved does, whatever else: the tab's next document is the step's page (amendment of
 * 2026-12-30). Only reads.
 */
async function formWait(
  rt: Runtime,
  run: Execution,
  shown: boolean,
): Promise<"unsolved" | "robot-check" | "after" | "address" | "decides" | "unread" | undefined> {
  const reading = await readSignInState(rt, run);
  if (!reading) return "unread";
  if (reading.robotCheck) return "robot-check";
  noteReading(rt, run, reading);
  // A failure that rejects nothing leaves the form waiting.
  const decides =
    reading.decision === "signed-in" ||
    (reading.decision === "rejected" && failureRejects(rt, run));
  // Only a loaded document decides, as the settled reading counts only then.
  if (decides) return reading.loaded ? "decides" : "unread";
  if (reading.decision !== "unknown" && reading.decision !== "rejected") return undefined;
  if (reading.captchaUnsolved) return "unsolved";
  if (onSentPage(rt, run)) return "address";
  return shown ? "after" : undefined;
}

// State transitions, journal writes and DOM effects form an ordered protocol.
// Parallel execution would race policy checks or repeat submission side effects.
/* eslint-disable no-await-in-loop */
export async function reconcileBounded(rt: Runtime, run: Execution): Promise<void> {
  // An advance is confirmed by the next step's elements, which get the same wait as any
  // fill or click; other results keep the shorter observation budget. A page that proves
  // the sign-in completes the login in the round that reads it, also by its sign-in state
  // (ADR 0029, amended 2026-11-03); only a page nothing proves waits for the budget to run
  // out before it is settled or judged.
  const budget = () => (run.metadata.operationEffect === "advance" ? stepWaitMs(rt) : 3000);
  let until = Date.now() + budget();
  // A held click's button may show this long before the page is left to the person; one
  // left to them under a CAPTCHA as long as they may take to solve it (ADR 0029, S4), and
  // however long a CAPTCHA still shows unsolved (amendment of 2026-12-26).
  const holdUntil =
    Date.now() + (run.heldForCaptcha === true ? CAPTCHA_WAIT_MS : HELD_CLICK_WAIT_MS);
  // The wait for the person of this result, if any: that one began, what the page waits
  // for now, and until when it may (ADR 0029, S4, amendment of 2026-11-07). A later
  // document of the login reads its own result in its own call.
  let waiting:
    | { wait?: "unsolved" | "robot-check" | "after" | "address"; until: number }
    | undefined;
  run.addressWaiting = false;
  // Whether a click held under a CAPTCHA read it unsolved, in this round too, when it last
  // did, and whether the person pressed since.
  const seen = { unsolved: false, now: false, since: Date.now(), pressed: false };
  // When the result's wait last read its CAPTCHA unsolved.
  let lastUnsolved = Date.now();
  // An SSO hop's document the tab has left is read no more: the tab's next page resumes the
  // login (ADR 0026, amendment of 2026-11-20). Nor is the one that just showed a failure:
  // the login goes on with the tab's next page (ADR 0029 amendment of 2026-12-25).
  const { failures } = run;
  const observing = () =>
    ["awaiting-result", "reconciling"].includes(run.metadata.state) &&
    run.failures === failures &&
    run.leftDocument !== run.live;
  // Each round re-authorizes against settings, so the longer advance budget polls slower.
  const interval = run.metadata.operationEffect === "advance" ? 200 : 50;
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const start: StartShown = {};
  while (current(rt, run) && observing()) {
    // Back where the login began after a robot check, the login ends and the tab starts
    // again (amendment of 2026-12-28). Until that is sure nothing is pressed or settled,
    // but a sign-in, a failure or a next step that shows meanwhile counts as usual.
    const left = await leftCaptcha(rt, run, start);
    if (left === "left" || !current(rt, run) || !observing()) return;
    if (left === "shown") until = Math.max(until, Date.now() + budget());
    let settle = Date.now() >= until;
    // Whether this round read the page's CAPTCHA unsolved for the result's wait.
    let unsolvedRead = false;
    // Once the result would settle, a page that waits for the person (`formWait`) is
    // neither settled nor judged, but still read every round, so a next step or a sign-in
    // that shows meanwhile goes on as usual.
    if (settle) {
      const read = await formWait(rt, run, waiting !== undefined);
      unsolvedRead = read === "unsolved" || read === "robot-check";
      if (unsolvedRead) lastUnsolved = Date.now();
      if (read === "unsolved") {
        // Its page is not read again until the CAPTCHA goes, so the entry is read now.
        noteCaptcha(run);
        await readEntry(rt, run);
      }
      if (!current(rt, run) || !observing()) return;
      // A page that could not be read this round changes nothing about a running wait.
      const wait = read === "unread" ? waiting?.wait : read === "decides" ? undefined : read;
      if (wait) {
        if (waiting?.wait !== wait) {
          // Logged as the click left to the person under a CAPTCHA is (ADR 0019).
          if (!waiting?.wait)
            reportAttempt(rt, run.metadata, run.recipe, undefined, {
              stop: wait === "address" ? "sign-in-shown" : "captcha-shown",
            });
          // On the page of the `sent` route's press the first bound stays, however often a
          // CAPTCHA beside its form asks again.
          const kept = waiting !== undefined && onSentPage(rt, run) ? waiting.until : undefined;
          waiting = { wait, until: kept ?? Date.now() + CAPTCHA_WAIT_MS };
        }
        // A CAPTCHA still unsolved waits for the person however long they take, as long as
        // the document shows it (amendment of 2026-12-26). Readings that fail keep it for
        // the bound after the last that read it, so a document that went without a new one
        // ends.
        const bound =
          read === "unread" && (wait === "unsolved" || wait === "robot-check")
            ? Math.max(waiting.until, lastUnsolved + CAPTCHA_WAIT_MS)
            : waiting.until;
        if (!unsolvedRead && Date.now() >= bound) {
          await change(rt, run, {
            type: "OBSERVED",
            result: "challenge",
            document: run.live.document,
          });
          return;
        }
        if (run.metadata.timing.personSince === undefined) {
          // The person's time, kept with the record as for a held click (ADR 0019).
          run.metadata = awaitPerson(run.metadata);
          sentCodeLeft(rt, run);
          await save(rt, run);
          if (!current(rt, run) || !observing()) return;
        }
        // Only once the record is saved, so no write of this login follows its replacement.
        run.addressWaiting = wait === "address" || run.metadata.failureShown === true;
        settle = false;
      } else if (waiting?.wait) {
        delete waiting.wait;
        run.addressWaiting = false;
        run.metadata = followPage(personAnswered(run.metadata));
        // A failure or a sign-in decides in this round, as without a wait. A page that
        // moved on from the form otherwise gets the step's usual budget for its answer.
        if (read === undefined) {
          until = Date.now() + budget();
          settle = false;
        }
      }
    }
    const held = await reconcile(rt, run, settle);
    if (!current(rt, run) || !observing()) return;
    // The page after a pressed stay-signed-in question gets the usual budget for its
    // answer, so one the press changed in place is read and judged as any login's page
    // (ADR 0065 amendment of 2026-11-22); one that went away resumes in the next document.
    if (held === "pressed") {
      until = Date.now() + budget();
      await sleep(interval);
      continue;
    }
    if (left === "shown") {
      await sleep(500);
      continue;
    }
    if (waiting?.wait && !held) {
      // The page itself tells when its unsolved CAPTCHA passes or goes.
      if (unsolvedRead) await captchaSettles(rt, run);
      else await sleep(500);
      continue;
    }
    // A held button gone means the person pressed it (ADR 0019); the site's answer to the
    // press is then waited for.
    if (!held) run.metadata = followPage(personAnswered(run.metadata));
    if (held) {
      // The first step's own button may be the same element as the held one.
      if (left === "beside") seen.now = false;
      else if (await pressAfterCaptcha(rt, run, seen)) return;
      if (!current(rt, run) || !observing()) return;
      // A CAPTCHA this round read unsolved keeps the click the person's, however long; once it
      // passed or went, the person has the whole bound from the last reading that had it.
      const expired =
        !seen.now &&
        Date.now() >= Math.max(holdUntil, seen.unsolved ? seen.since + CAPTCHA_WAIT_MS : 0);
      // It only opened the view that asks for the identifier first (ADR 0027).
      if (await typeIdentifierAfterPress(rt, run)) return;
      if (!current(rt, run) || !observing()) return;
      // The page's passkey button led to no request: on to the password (ADR 0034).
      if (await wentOnUnasked(rt, run, expired)) return;
      if (!current(rt, run) || !observing()) return;
      // The site did not take the passkey Pateat answered it with (ADR 0036).
      if (await leftAfterAnswer(rt, run)) return;
      if (!current(rt, run) || !observing()) return;
      if (expired) {
        // A press left to the person under a CAPTCHA may have sent nothing.
        if (run.heldForCaptcha !== true) await refuseStaying(rt, run);
        if (!current(rt, run) || !observing()) return;
        await change(rt, run, {
          type: "OBSERVED",
          result: "challenge",
          document: run.live.document,
          ...answeredPress(rt, run),
        });
        return;
      }
      // Once the button is gone, the result gets the usual budget, counted from the end of a
      // wait in the page, which tells itself when its unsolved CAPTCHA passes or goes.
      until = Math.max(until, Date.now() + 3000);
      if (seen.now) {
        await captchaSettles(rt, run);
        until = Math.max(until, Date.now() + 3000);
      } else await sleep(500);
      continue;
    }
    // A failed observation leaves the attempt for its next document to reconcile.
    if (settle) return;
    await sleep(interval);
  }
}

/**
 * Checks a new page of the tab while the login is watched after a `challenge` (ADR 0027),
 * reading only: it never fills or clicks, but for the TOTP of a page that asks for an
 * authenticator app's code, and the code sent where the person chose (`watchedCode`, ADR
 * 0027 amendment of 2026-11-17, ADR 0092 amendment of 2026-12-24). The login completes on a
 * signed-in marker or on a `signed-in` reading of the loaded document, each as soon as the page shows it (ADR
 * 0029 amendment of 2026-11-03), except a marker the page showed before the login began
 * (`markersSay`), and once `WATCH_SETTLE_MS` ran out without either, on a
 * confirmed sign-in state (ADR 0029: E1 to E3). A page with no sign of a sign-in going on
 * and no evidence is judged, from the watch's own pages: `signed-in` completes and
 * `rejected` marks a failure shown, and that or any other answer, a refusal or a spent
 * budget leaves it watched, with a warning in the log. The document the watch began
 * in is not checked again.
 */
export async function watchPage(rt: Runtime, run: Execution, routed = false): Promise<void> {
  const { watch } = run.metadata;
  if (!watch || (run.live.document.documentId === watch.documentId && !routed)) return;
  const proof = markerProof(run.recipe);
  const watching = () => current(rt, run) && run.metadata.state === "watching";
  const authenticated = () =>
    change(rt, run, { type: "OBSERVED", result: "authenticated", document: run.live.document });
  // Only a sign of a sign-in acts before the bound; the other readings, and the judge,
  // wait for it as after a click. Each reading waits for the one before.
  const until = Date.now() + WATCH_SETTLE_MS;
  const start: StartShown = {};
  for (;;) {
    const left = await leftCaptcha(rt, run, start);
    if (left === "left" || !watching()) return;
    if (proof.targets.length > 0 && !startCodeField(run)) {
      const observed = await observe(rt, run, proof.targets, proof.shown, {
        links: proof.links,
        hidden: proof.hidden,
      });
      if (!observed || !watching()) return;
      if (markersSay(rt, run, proof, observed) === "proved") {
        await authenticated();
        return;
      }
    }
    const signedIn = !startCodeField(run) && (await signedInAtOnce(rt, run));
    if (!watching()) return;
    if (signedIn) {
      await authenticated();
      return;
    }
    if (left !== "shown" && Date.now() >= until) break;
    await new Promise<void>((resolve) => setTimeout(resolve, WATCH_POLL_MS));
  }
  if (!watching()) return;
  const state = await signInState(rt, run);
  // One that is only a robot check is neither read for a code nor judged: the page it stands
  // in for comes as the tab's next one (ADR 0029 amendment of 2026-12-30).
  if (!watching() || state?.robotCheck) return;
  if (state?.decision === "signed-in" && state.confirmed) {
    await change(rt, run, {
      type: "OBSERVED",
      result: "authenticated",
      document: run.live.document,
    });
    return;
  }
  // The sign-in form shown again with a failure, in the first new document after the
  // submission, rejects the password even after the watch began (owner, 22:03 UTC). On
  // the `passkey` route nothing typed was rejected, nor on the `sent` route while only the
  // address was submitted: the watch goes on (ADR 0027).
  const typed = run.metadata.route !== "passkey";
  if (
    typed &&
    state?.decision === "rejected" &&
    state.confirmed &&
    state.reshown &&
    failureRejects(rt, run)
  ) {
    await change(rt, run, {
      type: "OBSERVED",
      result: "failure",
      document: run.live.document,
    });
    return;
  }
  // So is that form shown again with nothing else on it, as when the submitted page
  // settled first.
  if (typed && state?.formAgain && state.confirmed && state.decision === "unknown") {
    await change(rt, run, {
      type: "OBSERVED",
      result: "failure",
      document: run.live.document,
    });
    return;
  }
  // A page that asks for an authenticator app's code gets the item's TOTP once (ADR 0027
  // amendments of 2026-11-17 and 2026-11-22), also one with no sign of a sign-in going on.
  if (
    (state?.decision === "continuing" || state?.decision === "judge") &&
    state.confirmed &&
    (await watchedCode(rt, run, state))
  )
    return;
  // Only a page with no sign of a sign-in going on is judged; an undecided answer never
  // completes a watched login, an optional page after the sign-in does (ADR 0065).
  if (state?.decision === "judge") await learn(rt, run, state);
}
