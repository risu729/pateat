import {
  identifierFirstSteps,
  onlyChoicesSince,
  routeSteps,
  transitionLoginAttempt,
  type LoginAttemptEvent,
} from "@pateat/contracts";
import { type AwaitMiss } from "../wire";
import { type Execution } from "./types";
import { change, current } from "./attempt";
import { observe } from "./reconcile";
import { planFor } from "./plan";
import { readsSecret } from "./button-layout";
import type { Runtime } from "./state";

/**
 * A `passkey` login whose button shows on the page but cannot be pressed, as one a site
 * keeps disabled until the account identifier is typed, types that identifier first with
 * its recipe's leading `password` route fills (`identifierFirstSteps`), then waits for the
 * button and clicks it as before; the page's passkey request is answered with its item as
 * on any `passkey` login (ADR 0027 amendment of 2026-12-11, owner 2026-12-11 06:13 UTC).
 * Only before anything ran or was submitted, in the tab's page, outside a chooser and a
 * fill-only or sign-in fill login, on a recipe without alternatives; only while the
 * account's plan on that variant holds for the login's own account and its binding reads
 * no secret into those fills. `miss` is why the click's wait ran out; without it, the
 * button is observed once now, so a button already shown disabled costs no step's wait.
 * Returns whether the login now types its identifier first.
 */
export async function typeIdentifierFirst(
  rt: Runtime,
  run: Execution,
  miss?: AwaitMiss,
): Promise<boolean> {
  const { metadata, recipe } = run;
  const button = recipe.passkey;
  const steps = identifierFirstSteps(recipe);
  if (
    !button ||
    steps === 0 ||
    metadata.state !== "ready" ||
    metadata.route !== "passkey" ||
    metadata.identifierFirst !== undefined ||
    metadata.stepIndex !== 0 ||
    metadata.stepCount !== 1 ||
    metadata.operationId !== undefined ||
    metadata.submissions > 0 ||
    metadata.handlers.length > 0 ||
    metadata.chooser !== undefined ||
    run.chooser !== undefined ||
    metadata.stopAt !== undefined ||
    metadata.startStep !== undefined ||
    metadata.fillOnly === true ||
    metadata.signInFill === true ||
    metadata.settled === true ||
    run.live.document.frameId !== 0 ||
    (miss !== undefined && miss !== "not-clickable")
  )
    return false;
  if (miss === undefined) {
    // Shown but disabled only: a missing, hidden or repeated button is waited for as before.
    const observed = await observe(rt, run, [button.target], ["clickable"], { explain: true });
    if (!observed || !current(rt, run) || run.metadata !== metadata) return false;
    if (observed.path !== button.path || observed.checks?.[0] !== "not-clickable") return false;
  }
  const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });
  if (!current(rt, run) || run.metadata !== metadata) return false;
  if (!snapshot.ok || !onlyChoicesSince(snapshot.snapshot, metadata.policyRevision)) return false;
  const plan = await planFor(rt, snapshot, run.live, recipe, {
    route: { route: "password", variant: 0 },
  });
  if (!current(rt, run) || run.metadata !== metadata) return false;
  // Only the slots these fills type count: the variant's later steps never run here.
  const filled = new Set(
    routeSteps(recipe, { route: "password", variant: 0 })
      .slice(0, steps)
      .flatMap((step) => (step.kind === "fill" ? step.fields.map((field) => field.slot) : [])),
  );
  if (
    !plan.ok ||
    plan.account.connectionId !== metadata.account.connectionId ||
    plan.account.itemId !== metadata.account.itemId ||
    readsSecret(plan.connection, {
      itemId: plan.binding.itemId,
      slots: plan.binding.slots.filter((entry) => filled.has(entry.slot)),
    }) ||
    [...filled].some((slot) => !plan.binding.slots.some((entry) => entry.slot === slot))
  )
    return false;
  const event: LoginAttemptEvent = {
    type: "IDENTIFIER_FIRST",
    steps,
    document: run.live.document,
  };
  if (transitionLoginAttempt(metadata, event).identifierFirst !== steps) return false;
  await change(rt, run, event, undefined, undefined, "identifier-first");
  return current(rt, run) && run.metadata.identifierFirst === steps;
}
