import { pageToAgent } from "./agent-account";
import * as v from "valibot";
import {
  attemptPlan,
  mayRunStep,
  passkeyAnswersRequest,
  transitionLoginAttempt,
  type LoginAttemptEvent,
  type LoginMarkerTarget,
} from "@pateat/contracts";
import {
  awaitResultSchema,
  extractResultSchema,
  observationSchema,
  type LoginReadiness,
  type AwaitMiss,
  type TargetRequirement,
} from "../wire";
import { type Execution } from "./types";
import { mayRead } from "./plan-2";
import { send, current, stepWaitMs, change } from "./attempt";
import { probeMode, REQUEST_HOLD_MS } from "./constants";
import {
  pastStop,
  effectful,
  stopsPastPlan,
  answeredAtStop,
  advancingToStop,
  openStop,
  terminal,
} from "./attempt-state";
import { ssoChild } from "./sso-state";
import { inPlaceNext, stepTargets, markerProof } from "./steps";
import { sampleSignedIn, notJudged, learn } from "./judge";
import { answeredPress, refusedAnswer, parkedOn, bridgeAnswer } from "./passkey";
import { switchLayout, continueOn } from "./continuation";
import { listOf, listReadiness } from "./markers";
import { enterHandler, sentCodeLeftForApp } from "./handlers";
import { movedInPlace } from "./moved-in-place";
import { addressSubmitted } from "./sent-route";
import { advanceMiss, afterOwnStep, signInState, signedInAtOnce } from "./sign-in";
import { repairLaterStep } from "./repair-run";
import { pressStaySignedIn } from "./stay-signed-in";
import { markersSay } from "./seen-markers";
import type { Runtime } from "./state";

export async function observe(
  rt: Runtime,
  run: Execution,
  targets: LoginMarkerTarget[],
  require?: TargetRequirement[],
  {
    links,
    hidden,
    signIn = false,
    explain = false,
  }: { links?: boolean[]; hidden?: boolean[]; signIn?: boolean; explain?: boolean } = {},
) {
  // Exclusion/default/policy checks precede even metadata observation.
  if (!(await mayRead(rt, run))) return undefined;
  const response = await send(rt, run.live, {
    type: "login.observe",
    path: run.live.path,
    targets,
    ...(require ? { require } : {}),
    // Only a signed-in marker is looked up among links here, and it proves nothing on a
    // page that asks for a one-time code (ADR 0029 amendment of 2026-12-24).
    ...(links ? { links, signingIn: true } : {}),
    ...(hidden ? { hidden } : {}),
    ...(signIn ? { signIn: true } : {}),
    ...(explain ? { explain: true } : {}),
  });
  if (!current(rt, run)) return undefined;
  const parsed = v.safeParse(observationSchema, response);
  if (probeMode && parsed.success) run.live.observations = (run.live.observations ?? 0) + 1;
  if (parsed.success)
    run.readPath = { documentId: run.live.document.documentId, path: parsed.output.path };
  return parsed.success ? parsed.output : undefined;
}

/**
 * Asks the document to wait for a step's elements. A document that went away or was
 * cancelled leaves the attempt as it is; its replacement document resumes it. `revealed`:
 * a final `advance` click's button stayed disabled while a password input opened beside it
 * (ADR 0018 amendment of 2026-11-03), for a readiness that asks for it.
 */
export async function waitFor(
  rt: Runtime,
  run: Execution,
  readiness: LoginReadiness,
  timeoutMs = stepWaitMs(rt),
  /** Told why the step was not ready when its wait ran out, for the log. */
  onMiss?: (miss: AwaitMiss) => void,
): Promise<"ready" | "timeout" | "revealed" | "gone"> {
  try {
    const response = await send(rt, run.live, {
      type: "login.await",
      readiness,
      timeoutMs,
    });
    const parsed = v.safeParse(awaitResultSchema, response);
    if (!parsed.success) return "gone";
    if (parsed.output.reason === "timeout" && parsed.output.miss) onMiss?.(parsed.output.miss);
    if (parsed.output.ok) return "ready";
    return parsed.output.reason === "timeout" || parsed.output.reason === "revealed"
      ? parsed.output.reason
      : "gone";
  } catch {
    return "gone";
  }
}

/**
 * The field of the code page a login started at (ADR 0049 amendment of 2026-12-24). A site
 * may ask a signed-in person for a code, so its signed-in marker shows before the code went
 * in and proves nothing by itself: such a login is signed in only by the sign-in state of
 * its settled page (`signInState`), which reads `asksCodeAgain`, never at once, as a loader
 * may show for a while in place of the code page that comes back.
 */
export function startCodeField(run: Execution): LoginMarkerTarget | undefined {
  const { startHandler } = run.metadata;
  const handler = startHandler === undefined ? undefined : run.recipe.handlers?.[startHandler];
  return handler?.kind === "sent-code" || handler?.kind === "totp" ? handler.field : undefined;
}

/**
 * Whether the page may still ask for the code a login started at: its field shows, on
 * whatever path, as when a refused code is asked for again. A page that cannot be read, or
 * shows several such fields, counts as asking.
 */
export async function asksCodeAgain(rt: Runtime, run: Execution): Promise<boolean> {
  const field = startCodeField(run);
  if (!field) return false;
  const page = await observe(rt, run, [field], ["shown"]);
  return page?.targets[0] !== "missing" && page?.targets[0] !== "unusable";
}

/**
 * How a page that does not prove the sign-in ends the login: as itself, on every route
 * (owner, 2026-11-08), so an unknown page settles as unknown and is watched (ADR 0027).
 * A rejection on the `passkey` route ends `challenge` unless it shows in a new document
 * after Pateat's answer (`failureRejects`). A login that stops before its item's missing
 * password ends an unknown page as `challenge`, watched (ADR 0036).
 */
export const unproven = (
  rt: Runtime,
  run: Execution,
  result: "failure" | "challenge" | "unknown",
) =>
  (result === "failure" && !failureRejects(rt, run)) ||
  (openStop(rt, run.metadata, [run.live.document.origin, run.recipe.origin]) !== undefined &&
    result === "unknown")
    ? "challenge"
    : result;

/**
 * Checks the page after an effect step: the signed-in markers, the rejection, the plan's next
 * step, then a handler on the page (ADR 0027), and once the result would settle as
 * unknown, the sign-in state (ADR 0029) before the judge. Returns `held` while a held click's button
 * still shows in the document that clicked it, or while the sign-in form still shows after
 * a passkey answer, so the page is neither judged nor settled yet. A login with a stop
 * goes on at most to it (ADR 0036). The page after the final `advance` before a stop just
 * past the plan's last step takes the login to that stop at once when it asks for a
 * passkey (`asksPasskey`); a page known to say that a sign-in link was mailed ends it
 * `challenge` instead (ADR 0092). Otherwise it is continued as any login's page, or judged once
 * the step's wait ran out, and the login goes on to its stop when neither moved it on.
 * Returns `pressed` once it answered the page's stay-signed-in question instead of judging
 * it (ADR 0065 amendment of 2026-11-22).
 */
export async function reconcile(
  rt: Runtime,
  run: Execution,
  settleUnknown = false,
): Promise<"held" | "pressed" | undefined> {
  const nextIndex =
    run.metadata.operationKind === "click" || run.metadata.operationEffect === "advance"
      ? run.metadata.stepIndex + 1
      : run.metadata.stepIndex;
  const plan = attemptPlan(run.recipe, run.metadata) ?? [];
  // A login with a stop never goes on past it (ADR 0036).
  const next =
    pastStop(run.metadata, nextIndex) || !mayRunStep(run.metadata, nextIndex)
      ? undefined
      : plan[nextIndex]?.step;
  // An advance on the next step's own path is confirmed only by that step's elements
  // being ready, as it waits for them and as the page's description sees them, and only
  // if they were not ready that way before it ran.
  const inPlace =
    run.metadata.operationEffect === "advance" ||
    plan[run.metadata.stepIndex]?.handler !== undefined
      ? inPlaceNext(run.recipe, run.metadata, run.metadata.stepIndex)
      : undefined;
  const nextTargets = inPlace ? inPlace.targets : next ? stepTargets(next) : [];
  const { rejection } = run.recipe;
  // In a new document after the step, an element a marker needs gone counts only shown
  // (ADR 0029 amendment of 2026-11-21).
  const proof = markerProof(run.recipe, run.recipe.origin, {
    hiddenGone: afterOwnStep(rt, run),
  });
  const checks = [...proof.targets, ...(rejection ? [rejection] : [])];
  const targets = [...checks, ...nextTargets];
  const observed = await observe(
    rt,
    run,
    targets,
    [
      ...proof.shown,
      ...(rejection ? ["present" as const] : []),
      ...nextTargets.map(() => inPlace?.require ?? "present"),
    ],
    proof.links.length > 0 ? { links: proof.links, hidden: proof.hidden } : {},
  );
  if (!observed) return undefined;
  // Without a marker only the sign-in state below proves a sign-in, and so for a login that
  // started at a code page (`startCodeField`).
  if (!startCodeField(run) && markersSay(rt, run, proof, observed) === "proved") {
    const before = run.metadata;
    await change(rt, run, {
      type: "OBSERVED",
      result: "authenticated",
      document: run.live.document,
    });
    // A repeat login's page may be sampled, in the background (ADR 0029).
    sampleSignedIn(rt, run, before, observed.path);
    return undefined;
  }
  const rejectionIndex = proof.targets.length;
  const rejected = rejection !== undefined && observed.targets[rejectionIndex] === "unique";
  if (!rejected) delete run.staleRejection;
  // Once a failure was seen, its element says nothing new of a later page, which may ask
  // for the code of the person's own sign-in, but it may refuse a handler entered since.
  if (rejected && !run.staleRejection && mayRunStep(run.metadata, run.metadata.stepIndex)) {
    // A site that refused the passkey answer is the person's (ADR 0034, amended 2026-12-25).
    if (
      effectful(run.metadata) &&
      run.metadata.settled !== true &&
      run.metadata.route === "passkey" &&
      passkeyAnswersRequest(run.recipe)
    ) {
      // The banner still shows while this document is watched.
      run.staleRejection = true;
      await refusedAnswer(rt, run, "sign-in-rejected");
      return undefined;
    }
    await change(rt, run, {
      type: "OBSERVED",
      result: unproven(rt, run, "failure"),
      document: run.live.document,
    });
    return undefined;
  }
  // A login back at a stop just past its plan's last step, as after a restart or in a new
  // document, stands there again: no step's elements show the stop (ADR 0036).
  if (
    stopsPastPlan(run.metadata) &&
    run.metadata.stepIndex === run.metadata.stopAt &&
    run.metadata.operationId === undefined
  ) {
    await change(rt, run, { type: "OBSERVED", result: "continue", document: run.live.document });
    return undefined;
  }
  const offset = rejectionIndex + (rejection ? 1 : 0);
  if (
    next &&
    observed.path === next.path &&
    nextTargets.length &&
    observed.targets.slice(offset).every((state) => state === "unique") &&
    // A pending click advances only after evidence of its configured next page: another
    // path, or on the same path, next elements the advance made ready. A click that
    // submits never continues on its own path.
    (!(run.metadata.operationKind === "click" || run.metadata.operationEffect === "advance") ||
      plan[run.metadata.stepIndex]?.step.path !== next.path ||
      (inPlace !== undefined &&
        run.inPlace !== undefined &&
        run.inPlace.operationId === run.metadata.operationId &&
        run.inPlace.before.every((state) => state === "missing" || state === "unusable")))
  ) {
    const continuation: LoginAttemptEvent = {
      type: "OBSERVED",
      result: "continue",
      document: run.live.document,
    };
    // Remaining fields alone do not prove that an uncertain input effect finished.
    const candidate = transitionLoginAttempt(run.metadata, continuation);
    if (candidate.state === "ready" || candidate.state === "retryable") {
      await change(rt, run, continuation);
      return undefined;
    }
    // But a page that replaced the one the first step was filled in, as after a reload, took
    // nothing over from it: the account's name is typed again there, once, so a page that
    // submits by itself is not filled over and over (ADR 0022 amendment of 2026-12-25). A
    // password is not, as the page may have submitted it and the site refused it.
    // A field the page only keeps, as a password page's hidden or locked username, is none.
    const refill: LoginAttemptEvent = { type: "REFILL", document: run.live.document };
    if (
      run.replacedFill &&
      next.kind === "fill" &&
      next.fields.every((field) => field.slot === "username") &&
      transitionLoginAttempt(run.metadata, refill).state === "ready"
    ) {
      const shown = await observe(
        rt,
        run,
        nextTargets,
        nextTargets.map(() => "described-writable" as const),
      );
      if (!shown) return undefined;
      if (shown.path === next.path && shown.targets.every((state) => state === "unique")) {
        await change(rt, run, refill);
        return undefined;
      }
    }
  }
  // Where the recipe's layouts part, the page may show another layout's next step instead
  // of the login's own: the login goes on with that layout (ADR 0060).
  const ownShows =
    next !== undefined &&
    observed.path === next.path &&
    nextTargets.length > 0 &&
    observed.targets.slice(offset).every((state) => state === "unique");
  if (!ownShows && !run.metadata.failureShown && (await switchLayout(rt, run))) return undefined;
  if (!current(rt, run)) return undefined;
  let continued: Awaited<ReturnType<typeof continueOn>> = "none";
  // After a passkey answer at the stop, the sign-in form still showing means the site has
  // not signed in: it may still be checking the assertion for a while, then the login
  // ends at its stop (ADR 0036). A stop just past the plan's last step has no form of its
  // own; its page is held below instead.
  const stop = answeredAtStop(run.metadata) ? plan[run.metadata.stopAt!] : undefined;
  if (stop) {
    const stopFields = stepTargets(stop.step);
    const form = await observe(
      rt,
      run,
      stopFields,
      stopFields.map(() => "shown" as const),
    );
    if (!form) return undefined;
    if (form.path === stop.step.path && form.targets.some((state) => state === "unique")) {
      if (run.answeredAt !== undefined && Date.now() - run.answeredAt < REQUEST_HOLD_MS)
        return "held";
      await change(
        rt,
        run,
        { type: "OBSERVED", result: "challenge", document: run.live.document },
        undefined,
        undefined,
        undefined,
        run.metadata.facts.password || run.metadata.pressedInstead
          ? "passkey-button"
          : "password-empty",
      );
      return undefined;
    }
  }
  if (effectful(run.metadata)) {
    // A held click, a handler's or the passkey route's, is not judged while its button
    // still shows in the document that clicked it, whatever path a same-document URL
    // change has moved it to: a WebAuthn exchange or a chooser the person answers can
    // take a while (ADR 0027). A page at another path that took what a handler typed is
    // the next one instead (`movedInPlace`). A new document that shows a handler's button again goes
    // to the person through the handler's own check below; one that shows the passkey
    // route's button again on its path, as after a reload back to the start page, goes
    // to the person at once: it is never clicked again or judged.
    const inFlight = plan[run.metadata.stepIndex];
    const routeClick =
      inFlight !== undefined && inFlight.handler === undefined && run.metadata.route === "passkey";
    // The page after a `password` handler's click that asks for the password is continued
    // before the click's hold is read, since the button may stay beside the password form;
    // such a page is not held, judged or handled (ADR 0048).
    const choseByPassword =
      inFlight?.handler !== undefined &&
      run.recipe.handlers?.[inFlight.handler]?.kind === "password";
    if (choseByPassword) {
      continued = await continueOn(rt, run);
      if (continued === "moved") return undefined;
    }
    const asksPassword = continued === "qualified";
    // After answering the page's own request, the start page's sign-in form still
    // showing on its path means the site has not signed in: it may still be exchanging
    // the assertion in this document for a while, then the login is the person's (ADR
    // 0034). A settled login, watched, only reads its later pages.
    if (
      !asksPassword &&
      inFlight &&
      routeClick &&
      passkeyAnswersRequest(run.recipe) &&
      run.metadata.settled !== true &&
      run.metadata.failureShown !== true
    ) {
      let shows: boolean;
      const onList = listOf(rt, run);
      if (onList) {
        // A chooser login's start page is its list, read as its click's wait reads it,
        // since the click's target names no element by itself (ADR 0028).
        if (!(await mayRead(rt, run))) return undefined;
        const list = await waitFor(rt, run, listReadiness(rt, onList.chooser), 1);
        if (!current(rt, run) || list === "gone") return undefined;
        shows = list === "ready";
      } else {
        const form = await observe(rt, run, stepTargets(inFlight.step), ["shown"]);
        if (!form) return undefined;
        shows = form.path === inFlight.step.path && form.targets[0] === "unique";
      }
      if (shows) {
        if (run.answeredAt !== undefined && Date.now() - run.answeredAt < REQUEST_HOLD_MS)
          return "held";
        await refusedAnswer(rt, run, "sign-in-shown");
        return undefined;
      }
    } else if (
      !asksPassword &&
      inFlight &&
      (run.heldClick === run.metadata.stepIndex || routeClick)
    ) {
      // A button the page only hid counts as gone, as an app that moved on in the same
      // document and kept its old view there hidden.
      const clickTargets = stepTargets(inFlight.step);
      const clicked = await observe(
        rt,
        run,
        clickTargets,
        // A code destination's button may be a link (ADR 0092 amendment of 2026-12-24).
        clickTargets.map(() =>
          inFlight.step.kind === "click" && inFlight.step.sendsCode
            ? ("shown-control" as const)
            : ("shown" as const),
        ),
      );
      if (!clicked) return undefined;
      if (
        clicked.targets.some((state) => state !== "missing" && state !== "unusable") &&
        // The site took the sent code and asks for the next one in the same input, or it took
        // the handler's step and shows its next page at another path.
        !(
          inFlight.handler !== undefined &&
          ((await sentCodeLeftForApp(rt, run, inFlight.handler)) ||
            (await movedInPlace(
              rt,
              run,
              inFlight.handler,
              plan.flatMap(({ step, handler }) => (handler === inFlight.handler ? [step] : [])),
            )))
        )
      ) {
        if (run.heldClick === run.metadata.stepIndex && run.metadata.settled !== true) {
          // The button that sent the code of the page's own input stays beside it: the code is
          // awaited there (ADR 0092 amendment of 2026-12-25).
          if (
            inFlight.step.kind === "click" &&
            inFlight.step.codeField &&
            (await enterHandler(rt, run, observed.path)) === true
          )
            return undefined;
          return current(rt, run) ? "held" : undefined;
        }
        if (clicked.path === inFlight.step.path) {
          await change(rt, run, {
            type: "OBSERVED",
            result: "challenge",
            document: run.live.document,
            ...answeredPress(rt, run),
          });
          return undefined;
        }
      }
    }
    if (!asksPassword) {
      const handled = await enterHandler(rt, run, observed.path);
      if (handled === "held") return current(rt, run) ? "held" : undefined;
      if (handled) return undefined;
    }
    // The page after the final advance before a stop just past the plan's last step that
    // asks for a passkey takes the login to that stop at once (ADR 0036).
    if (
      advancingToStop(run.metadata) &&
      asksPasskey(rt, run, observed.path) &&
      (await toStop(rt, run))
    )
      return undefined;
    if (!choseByPassword) {
      continued = await continueOn(rt, run);
      if (continued === "moved") return undefined;
    }
  }
  // After answering the page's own request, a page still on the start page's path may be
  // exchanging the assertion before the site moves on, with its form already gone (ADR
  // 0034); so may the page after an answer at a login's stop, on the path of the step it
  // stopped at, or for a stop just past the plan's last step, on the path it answered on
  // (ADR 0036).
  const answered = plan[run.metadata.stepIndex];
  const answeredPath =
    answered === undefined
      ? answeredAtStop(run.metadata)
        ? run.answeredPath
        : undefined
      : answered.handler === undefined
        ? answered.step.path
        : undefined;
  const answering =
    ((run.metadata.route === "passkey" && passkeyAnswersRequest(run.recipe)) ||
      answeredAtStop(run.metadata)) &&
    answeredPath !== undefined &&
    observed.path === answeredPath &&
    run.answeredAt !== undefined;
  if (!settleUnknown) {
    // Before the budget runs out, a page whose loaded document reads signed in completes
    // the login at once (ADR 0029, amended 2026-11-03); the sign-in form shown again in
    // that document soon after corrects it. Not while such an answer may still be
    // exchanged, on the way to a stop, or after an advance: its next step may still be
    // rendering under a header that already names the account (E2), and the settled page
    // decides it below, as it does the next sign-in step after the final advance (ADR 0018).
    if (
      effectful(run.metadata) &&
      run.metadata.operationEffect !== "advance" &&
      continued !== "qualified" &&
      !answering &&
      !advancingToStop(run.metadata) &&
      !startCodeField(run) &&
      (await signedInAtOnce(rt, run))
    )
      await change(rt, run, {
        type: "OBSERVED",
        result: "authenticated",
        document: run.live.document,
      });
    return undefined;
  }
  // Otherwise that page is continued as any login's, or judged once the step's wait ran
  // out, and the login goes on to its stop when neither moved it on. An advance the record
  // cannot go on from, as one that failed before its intent, ends here unjudged.
  if (advancingToStop(run.metadata) && !canReachStop(rt, run)) {
    await change(rt, run, {
      type: "OBSERVED",
      result: unproven(rt, run, "unknown"),
      document: run.live.document,
    });
    return undefined;
  }
  // A hand-off sent nothing but its identifier: its page is neither read for a sign-in nor
  // judged, and the login goes on to its stop (#1847).
  if (run.metadata.ssoHandoff && (await toStop(rt, run))) return undefined;
  // Such a page is not judged until the request's hold ends, nor while it shows nothing to
  // describe, as a loader does, until the held click's wait ends.
  if (
    answering &&
    (Date.now() - (run.answeredAt ?? 0) < REQUEST_HOLD_MS || (await showsNothing(rt, run)))
  )
    return current(rt, run) ? "held" : undefined;
  // An advance on the next step's own path that was never confirmed says why in the log.
  const advance = inPlace && next ? await advanceMiss(rt, run, inPlace, next.path) : undefined;
  if (!current(rt, run) || terminal(run.metadata)) return undefined;
  const state = effectful(run.metadata) ? await signInState(rt, run, advance) : undefined;
  if (!current(rt, run) || terminal(run.metadata)) return undefined;
  // Evidence of a sign-in completes the login without a model call, on the passkey route
  // too (owner, 2026-10-24), and a failure shown next to the sign-in fields rejects it
  // (ADR 0029); on the passkey route only in a new document after Pateat's answer, and
  // otherwise it goes on as before.
  if (
    state?.confirmed &&
    (state.decision === "signed-in" || (state.decision === "rejected" && failureRejects(rt, run)))
  ) {
    await change(rt, run, {
      type: "OBSERVED",
      result: state.decision === "signed-in" ? "authenticated" : "failure",
      document: run.live.document,
    });
    return undefined;
  }
  // A sign-in page after the final advance is never judged: the judge cannot learn
  // anything from it (ADR 0018). A stay-signed-in question after the credential went is
  // answered Yes instead, as an IdP's is, and the page after it is read as this one was
  // (ADR 0065 amendment of 2026-11-22).
  delete run.unjudged;
  if (continued === "qualified") notJudged(rt, run, "continuation");
  else if (await pressStaySignedIn(rt, run)) return current(rt, run) ? "pressed" : undefined;
  else if (await learn(rt, run, state)) {
    // The judge did not settle it: what the page shows is told as for one not judged.
    if (run.metadata.outcome === "unknown-submit") notePage(rt, run, state);
    return undefined;
  }
  // A login before a stop just past its plan's last step goes on to it (ADR 0036).
  if (await toStop(rt, run)) return undefined;
  // A page that was not judged settles as unknown, whatever its signs (ADR 0029). One
  // that still showed the sign-in form (S1) without a failure that acted says so in the
  // log, as `sign-in-shown`, and so does one the judge gate held back for a route's sign-in
  // input it found there, even hidden (#1674).
  // The sign-in form shown again in the first new page after the password submission,
  // with nothing else on it, means the login did not go through: a failure shown.
  const again = state?.formAgain && state.confirmed && state.decision === "unknown";
  const result = again ? "failure" : unproven(rt, run, "unknown");
  const signInShown =
    state?.decision === "unknown" ||
    state?.decision === "rejected" ||
    run.unjudged === "sign-in-shown";
  // A password page on the next step's path after an advance whose next step never showed
  // there is sent for repair (ADR 0041 section 4).
  const stale =
    result === "unknown" &&
    state?.decision === "continuing" &&
    state.asksPassword &&
    run.metadata.operationEffect === "advance" &&
    next !== undefined &&
    observed.path === next.path
      ? nextIndex
      : undefined;
  await change(
    rt,
    run,
    { type: "OBSERVED", result, document: run.live.document },
    undefined,
    result === "unknown" && signInShown ? "sign-in-shown" : undefined,
  );
  notePage(rt, run, state);
  if (stale !== undefined) void repairLaterStep(rt, run, stale).catch(() => undefined);
  return undefined;
}

/**
 * Whether the page after the final `advance` before a stop just past the plan's last step
 * asked for a passkey after that step (ADR 0036): its document's request waits, having
 * come after the step on the `path` the page shows, or the passkey bridge answered one since
 * it. The stop hands a request of a path the page left on, so that one does not count.
 */
export function asksPasskey(rt: Runtime, run: Execution, path: string): boolean {
  const effect = rt.effects.get(run.live.document.tabId);
  const parked = parkedOn(rt, run.live.document, path);
  return (
    bridgeAnswer(rt, run) !== undefined ||
    (parked !== undefined && effect?.attemptId === run.metadata.id && parked.since >= effect.at)
  );
}

/** Whether the record of such a login can go on from its final advance to its stop. */
export function canReachStop(_rt: Runtime, run: Execution): boolean {
  const candidate = transitionLoginAttempt(run.metadata, {
    type: "OBSERVED",
    result: "continue",
    document: run.live.document,
  });
  return candidate.state === "ready" || candidate.state === "retryable";
}

/**
 * Takes such a login from its final advance to its stop, where it waits for the page's
 * passkey request (ADR 0036). Returns whether it went there.
 */
export async function toStop(rt: Runtime, run: Execution): Promise<boolean> {
  if (!advancingToStop(run.metadata) || !canReachStop(rt, run)) return false;
  await change(rt, run, { type: "OBSERVED", result: "continue", document: run.live.document });
  return true;
}

/**
 * Tells the popup whether the page a password login's result settled on, or a later one it
 * was read on, still shows the sign-in form and nothing else (ADR 0029 amendment of
 * 2026-12-24), and, on any route, the HTTP status of an error page the site answered with
 * (amendment of 2026-12-25). It changes only what the person reads: the login is watched, or
 * its tab asks, as before.
 */
export function notePage(
  rt: Runtime,
  run: Execution,
  state: Awaited<ReturnType<typeof signInState>>,
): void {
  if (!state || !current(rt, run)) return;
  const { tabId } = run.live.document;
  // A page whose marker proves nothing leaves the result as it was, and a new page withdrew it
  // from the agent: what the login's last other page showed (amendment of 2026-12-30).
  const shown = state.markerSeen ? rt.badge.status(tabId)?.login : state;
  pageToAgent(rt, run, { formShown: shown?.formShown === true, errorPage: shown?.errorPage });
  if (state.markerSeen) return;
  // An SSO flow's IdP login has no line of its own: the tab's status is the flow's.
  if (!ssoChild(rt.sso, run.metadata)) rt.badge.errorPage?.(tabId, state.errorPage);
  if (run.metadata.route !== "password") return;
  rt.badge.formShown?.(tabId, state.formShown === true);
}

/**
 * Whether Pateat's answer to the passkey request of this attempt's latest step that asked
 * for one went back after that step, on the page's origin or the recipe's, also when a
 * handler's steps ran after it (ADR 0029 amendment of 2026-10-24).
 */
export function passkeyStepAnswered(rt: Runtime, run: Execution): boolean {
  return stepAnswers(rt, run).length > 0;
}

/** Pateat's answers to the passkey request of this attempt's latest step that asked for one. */
function stepAnswers(rt: Runtime, run: Execution) {
  const { tabId, origin: pageOrigin } = run.live.document;
  const effect = rt.effects.get(tabId);
  const requestAt = effect?.attemptId === run.metadata.id ? effect.requestAt : undefined;
  if (requestAt === undefined) return [];
  return [pageOrigin, run.recipe.origin].flatMap((from) => {
    const answer = rt.passkeyAnswers.get(`${tabId} ${from}`);
    return answer && answer.at >= requestAt ? [answer] : [];
  });
}

/**
 * Whether a failure the page shows rejects the login's credential. On the `passkey` route
 * only a new document after Pateat's answer to its step's passkey request shows one, as
 * after a submitted password (owner, 2026-11-08 06:39 UTC): neither the document the
 * answer went to nor the one the step ran in, whose failure beside a password field may
 * be older than the answer. A recipe that answers the page's own request beside its
 * password form keeps its fallback to the password (ADR 0034), so a failure there rejects
 * nothing as before. The `sent` route submitted no credential while only the address went
 * (`addressSubmitted`), so no failure rejects one there. Every other route rejects one.
 */
export function failureRejects(rt: Runtime, run: Execution): boolean {
  if (addressSubmitted(run)) return false;
  if (run.metadata.route !== "passkey") return true;
  if (passkeyAnswersRequest(run.recipe)) return false;
  const { documentId } = run.live.document;
  if (rt.effects.get(run.live.document.tabId)?.document.documentId === documentId) return false;
  return stepAnswers(rt, run).some(
    (answer) => answer.documentId !== undefined && answer.documentId !== documentId,
  );
}

/** Whether the page has nothing a signed-in page's description could carry. */
export async function showsNothing(rt: Runtime, run: Execution): Promise<boolean> {
  const extracted = v.safeParse(
    extractResultSchema,
    await send(rt, run.live, { type: "login.extract", page: "signed-in" }).catch(() => undefined),
  );
  return extracted.success && !extracted.output.ok && extracted.output.reason === "no-candidates";
}
