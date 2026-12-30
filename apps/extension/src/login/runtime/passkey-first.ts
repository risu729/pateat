import {
  attemptPlan,
  mayPressPasskey,
  pressesStepButton,
  sameLoginTarget,
  type LoginHandler,
  type LoginMarkerTarget,
  type LoginRecipe,
  type LoginStep,
} from "@pateat/contracts";
import { passkeyInstead, type LoginReadiness } from "../wire";
import { type Execution } from "./types";
import { clicksList, listOf, listReadiness, showsNow } from "./markers";
import { current } from "./attempt";
import { observe, waitFor } from "./reconcile";
import { enterHandler } from "./handlers";
import { passkeyPassedOver } from "./methods";
import { documentKey } from "./steps";
import { judgeStop } from "./stop";
import type { Runtime } from "./state";

/**
 * A passkey before the password and before a code (ADR 0036 amendment of 2026-12-25), and
 * before the account identifier of an item without a password (of 2026-12-30): a login whose
 * item holds a passkey for the page uses the next method only while its page shows no
 * passkey button. A button the recipe knows is pressed; one it does not know is learned
 * first, as at a login's stop.
 */

/** Whether the login's item holds a passkey the person or the site has not passed over. */
export const prefersPasskey = (rt: Runtime, run: Execution): boolean =>
  run.metadata.facts.passkey &&
  run.metadata.passkeyLeft !== true &&
  !passkeyPassedOver(rt, run.metadata.id);

/** How long a login waits for the recipe's passkey button once its step's elements show. */
const LATE_BUTTON_MS = 1000;

/**
 * How the page shows a `passkey` handler's button before it is entered: not as a bare
 * "Continue" beside a field to type in, and for one a step of the recipe clicks on the same
 * path too only on a page whose heading names the passkey sign-in, so neither before nor after
 * that step's click on its own page (ADR 0049 amendment of 2026-12-26).
 */
export const passkeyRequirement = (recipe: LoginRecipe, handler: LoginHandler) =>
  pressesStepButton(recipe, handler)
    ? ("passkey-heading-button" as const)
    : ("passkey-button" as const);

/** Whether the recipe has a `passkey` handler on `path`. */
const knownOn = (run: Execution, path: string) =>
  (run.recipe.handlers ?? []).some(
    (handler) => handler.kind === "passkey" && handler.path === path,
  );

/**
 * Whether a step of the login that ran, or is in flight, sent the page an account: a click on
 * a list's button for another account names none (ADR 0028).
 */
const accountSent = (run: Execution): boolean => {
  const { chooser, operationId, stepIndex } = run.metadata;
  return (attemptPlan(run.recipe, run.metadata) ?? [])
    .slice(
      chooser?.click === "other" ? 1 : 0,
      operationId === undefined ? stepIndex : stepIndex + 1,
    )
    .some(
      ({ step }) => step.kind === "click" || (step.kind === "fill" && step.effect !== "prepare"),
    );
};

/**
 * Whether the login came to its page by a list's button for another account and has sent no
 * account since, with a passkey the page cannot name without one: its button is not pressed.
 */
export const passkeyUnnamed = (run: Execution): boolean =>
  run.metadata.chooser?.click === "other" &&
  !run.metadata.facts.discoverablePasskey &&
  !accountSent(run);

/**
 * The step of the `password` route the login is at, where it presses the page's passkey button
 * instead (`pressPasskeyFirst`): one that types on or presses the page, while the login has
 * not typed its password nor reached its stop, or before a step that types a code. A passkey
 * that is not discoverable is used only once the account's identifier was sent, as the page
 * cannot name its credential before.
 */
function passkeyStep(rt: Runtime, run: Execution): LoginStep | undefined {
  const { metadata } = run;
  if (!mayPressPasskey(metadata) || !prefersPasskey(rt, run)) return undefined;
  const plan = attemptPlan(run.recipe, metadata) ?? [];
  const at = metadata.stepIndex;
  const entry = plan[at];
  // A handler's own steps finish first, and a click on a list of accounts picks the account.
  if (!entry || entry.handler !== undefined || (at === 0 && clicksList(metadata))) return undefined;
  const { step } = entry;
  if (step.kind !== "fill" && step.kind !== "click") return undefined;
  const fills = (slot: string, from: number, to: number) =>
    plan
      .slice(from, to)
      .some(
        ({ step: other }) =>
          other.kind === "fill" && other.fields.some((field) => field.slot === slot),
      );
  if (fills("password", 0, at) && !fills("totp", at, at + 1)) return undefined;
  if (!metadata.facts.discoverablePasskey && !accountSent(run)) return undefined;
  // The recipe's own `passkey` route already chose, or could not, by this page's button.
  return run.live.document.origin === run.recipe.origin && run.recipe.passkey?.path !== step.path
    ? step
    : undefined;
}

/**
 * Whether the page at `path` is still the list of accounts the login clicked, whose own
 * passkey button (ADR 0079) may have the locator of the one its branch learned beside a form
 * on the same path: after a click for another account while the list shows, and after a click
 * on an account also when `button` is the list's own. Never once a fill field of the route
 * (`routeFields`) shows there.
 */
export async function stillOnList(
  rt: Runtime,
  run: Execution,
  path: string,
  button: LoginMarkerTarget,
  routeFields: readonly LoginMarkerTarget[],
): Promise<boolean> {
  const list = listOf(rt, run);
  // The step after the click runs only on the page behind the list.
  if (!list || run.metadata.stepIndex > 1 || list.chooser.chooser.path !== path) return false;
  const own = list.chooser.chooser.passkey?.passkey?.target;
  if (list.click !== "other" && !(own && sameLoginTarget(own, button))) return false;
  const form = await observe(
    rt,
    run,
    [...routeFields],
    routeFields.map(() => "shown" as const),
  );
  if (form?.targets.some((state) => state === "unique")) return false;
  return showsNow(rt, run.live, listReadiness(rt, list.chooser));
}

/** The document and step a login waits at. */
const placeOf = (run: Execution) =>
  `${documentKey(run.live.document)} ${run.metadata.stepIndex} ${run.metadata.handlers.length}`;

/**
 * `readiness` of the step the login is at, ready also while its form asks for an identifier
 * the login does not type once the page shows a passkey button to press instead (`orPasskey`,
 * ADR 0049 amendment of 2026-12-25), until the login looked for one there in vain.
 */
export function orPasskeyFirst(
  rt: Runtime,
  run: Execution,
  readiness: LoginReadiness,
): LoginReadiness {
  if (!readiness.alone || run.passkeyDeclined === placeOf(run)) return readiness;
  const step = passkeyStep(rt, run);
  const orPasskey = step && passkeyInstead([run.recipe], step.path);
  return orPasskey ? { ...readiness, orPasskey } : readiness;
}

/** From now on the login waits at this step for a form it may type in. */
export function passkeyDeclined(run: Execution): void {
  run.passkeyDeclined = placeOf(run);
}

/**
 * Before a step of the `password` route that types on or presses the page, once its elements
 * show: presses the page's passkey button instead (`instead`), so nothing at or after the
 * step runs, whatever becomes of the passkey. Only at a step `passkeyStep` allows. A button
 * that cannot be pressed yet, as one disabled until the account is typed, is read again
 * before the next step. Returns whether the login moved on.
 */
export async function pressPasskeyFirst(rt: Runtime, run: Execution): Promise<boolean> {
  const step = passkeyStep(rt, run);
  if (!step) return false;
  const at = run.metadata.stepIndex;
  const stopped = () =>
    current(rt, run) &&
    run.metadata.state === "ready" &&
    run.metadata.stepIndex === at &&
    mayPressPasskey(run.metadata);
  let ended = false;
  const stop = {
    end: () => {
      ended = true;
      return Promise.resolve();
    },
    instead: true as const,
  };
  if (knownOn(run, step.path)) {
    const handlers = (run.recipe.handlers ?? []).flatMap((handler) =>
      handler.kind === "passkey" && handler.path === step.path ? [handler] : [],
    );
    const targets = handlers.map((handler) => handler.target);
    const read = () =>
      observe(
        rt,
        run,
        [...targets, ...targets],
        [
          ...targets.map(() => "clickable" as const),
          ...handlers.map((handler) => passkeyRequirement(run.recipe, handler)),
        ],
      );
    let page = await read();
    if (
      page?.path === step.path &&
      page.targets.every((state) => state === "missing") &&
      firstLook(run, step.path)
    ) {
      // A site may show its button only once it asked the browser what it can do.
      const [target] = targets;
      await waitFor(
        rt,
        run,
        { path: step.path, targets: [target!], require: "clickable" },
        LATE_BUTTON_MS,
      );
      if (!current(rt, run)) return true;
      page = await read();
    }
    if (!current(rt, run)) return true;
    if (!stopped() || page?.path !== step.path) return false;
    const pressable = targets.some((_, index) =>
      [index, index + targets.length].every((state) => page.targets[state] === "unique"),
    );
    if (!pressable) return false;
    return (await enterHandler(rt, run, step.path, stop)) === true && !ended;
  }
  if (!firstLook(run, step.path, at)) return false;
  return (await judgeStop(rt, run, step.path, stopped, stop, { named: true })) && !ended;
}

/**
 * On a page after an effect step that asks for a code, or how to confirm the sign-in: learns
 * the passkey button it shows beside them when the recipe has no `passkey` handler there, and
 * enters it. Returns whether the login moved on.
 */
export async function learnSecondFactorPasskey(
  rt: Runtime,
  run: Execution,
  path: string,
): Promise<boolean> {
  const { state, operationId } = run.metadata;
  if (
    !prefersPasskey(rt, run) ||
    run.metadata.failureShown ||
    run.live.document.origin !== run.recipe.origin ||
    run.live.document.frameId !== 0 ||
    knownOn(run, path) ||
    !firstLook(run, path)
  )
    return false;
  const waiting = () =>
    current(rt, run) && run.metadata.state === state && run.metadata.operationId === operationId;
  return judgeStop(rt, run, path, waiting, undefined, { named: true });
}

/**
 * Whether this document's `path` was not looked at yet for a passkey button the login did not
 * find; with `step`, before that step, as a button may show only once the account is typed.
 */
function firstLook(run: Execution, path: string, step?: number): boolean {
  const key = [documentKey(run.live.document), step ?? "", path].join(" ");
  if (run.passkeyLooked === key) return false;
  run.passkeyLooked = key;
  return true;
}
