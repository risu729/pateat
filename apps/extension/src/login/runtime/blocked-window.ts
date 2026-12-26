import * as v from "valibot";
import { routeSignInTargets } from "@pateat/contracts";
import { observationSchema, stateResultSchema } from "../wire";
import { current, send } from "./attempt";
import { terminal } from "./attempt-state";
import { REQUEST_HOLD_MS } from "./constants";
import { passkeyButton } from "./sign-in";
import { ssoChild } from "./sso-state";
import type { Runtime } from "./state";
import { markerProof } from "./steps";
import type { Execution } from "./types";

// A site that opens its signed-in screen in a new window after a passkey sign-in that
// Pateat's own press started: Chrome blocks that window, and an extension gets no event for
// it (ADR 0029 amendment of 2026-12-26, #2210). Read only when the popup asks, never stored.

/** The popup asks again a second later, so a page that takes longer is left out. */
const READ_MS = 1000;

/**
 * Whether the tab's login sent Pateat's passkey to the document it still runs in, at least
 * `REQUEST_HOLD_MS` ago, the time a site gets to take one, without a result and without a
 * page seen since the step in a tab that the login's tab opened. An SSO flow's IdP login has
 * no line of its own: the tab's status is the flow's.
 */
function mayBeBlocked(rt: Runtime, run: Execution): boolean {
  if (run.metadata.route !== "passkey") return false;
  if (terminal(run.metadata) || ssoChild(rt.sso, run.metadata)) return false;
  const { tabId, origin, documentId } = run.live.document;
  const effect = rt.effects.get(tabId);
  const answer = rt.passkeyAnswers.get(`${tabId} ${origin}`);
  return (
    effect?.attemptId === run.metadata.id &&
    effect.openedTab !== true &&
    answer?.documentId === documentId &&
    answer.at >= effect.at &&
    Date.now() - answer.at >= REQUEST_HOLD_MS
  );
}

/** The reads that still wait for their page, one per login, as the popup asks every second. */
const reads = new WeakMap<Execution, Promise<boolean>>();

/**
 * Whether the login's document still shows an input of its sign-in form, and neither a sign
 * of another step (a code, a CAPTCHA, a passkey prompt after the answer, a dialog without the
 * form) nor a signed-in marker. The passkey button alone is no form. The login's own readings
 * (`readSignInState`) check its settings and vault again and end it when they changed, so
 * this one is apart: it reads no vault, changes nothing, and only the popup's text uses it.
 */
async function showsForm(rt: Runtime, run: Execution): Promise<boolean> {
  const { recipe, live, metadata } = run;
  const { tabId, origin } = live.document;
  const proof = markerProof(recipe, origin);
  const inputs = routeSignInTargets(recipe, metadata.route)
    .filter((target) => !passkeyButton(rt, run, target))
    .slice(0, 24 - proof.targets.length);
  if (!inputs.length) return false;
  const seen = v.safeParse(
    observationSchema,
    await send(rt, live, {
      type: "login.observe",
      path: live.path,
      targets: [...proof.targets, ...inputs],
      require: [...proof.shown, ...inputs.map(() => "shown-input" as const)],
      links: [...proof.links, ...inputs.map(() => false)],
      hidden: [...proof.hidden, ...inputs.map(() => false)],
    }),
  );
  if (!seen.success || !seen.output.targets.slice(proof.targets.length).includes("unique"))
    return false;
  const state = v.safeParse(
    stateResultSchema,
    await send(rt, live, { type: "login.state", own: inputs }),
  );
  if (!state.success || !state.output.ok) return false;
  const { signs, ownCode, modal } = state.output;
  const answered = rt.passkeyAnswers.get(`${tabId} ${origin}`)?.at ?? 0;
  const requested = rt.passkeyRequests.get(`${tabId} ${origin}`) ?? 0;
  return (
    !(signs.code && !ownCode) &&
    !signs.captcha &&
    !modal &&
    requested <= answered &&
    !proof.proves(seen.output.targets)
  );
}

/**
 * Whether Chrome may have blocked a window of the site: {@link mayBeBlocked}, and the page,
 * read now, still shows its sign-in form and asks for no other step. False for a page that
 * is gone or does not answer within `READ_MS`.
 */
export async function windowMayBeBlocked(rt: Runtime, tabId: number): Promise<boolean> {
  const run = rt.attempts.get(tabId);
  if (!run || !mayBeBlocked(rt, run)) return false;
  let read = reads.get(run);
  if (!read) {
    read = showsForm(rt, run)
      .catch(() => false)
      .finally(() => reads.delete(run));
    reads.set(run, read);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const shows = await Promise.race([
    read,
    new Promise<false>((resolve) => {
      timer = setTimeout(resolve, READ_MS, false);
    }),
  ]);
  clearTimeout(timer);
  // The login may have ended, or a window opened, while the page was read.
  return shows && current(rt, run) && mayBeBlocked(rt, run);
}
