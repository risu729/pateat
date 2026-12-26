import {
  attemptPlan,
  identifierFirstSteps,
  routeSteps,
  transitionLoginAttempt,
  TOTP_HANDLER_SLOT,
  type LoginAccountBinding,
  type LoginAttemptEvent,
  type LoginAttemptMetadata,
  type LoginRecipe,
  type LoginStep,
  type VaultConnectionMetadata,
} from "@pateat/contracts";
import { type AwaitMiss } from "../wire";
import { loginSecretKind } from "../vault";
import { type Execution } from "./types";
import { change, current } from "./attempt";
import { observe } from "./reconcile";
import { planFor } from "./plan";
import { readsSecret } from "./button-layout";
import { timed } from "./spans";
import type { Runtime } from "./state";

/** The slots the `fill` steps among `steps` fill. */
function filledSlots(steps: readonly LoginStep[]): Set<string> {
  return new Set(
    steps.flatMap((step) => (step.kind === "fill" ? step.fields.map((field) => field.slot) : [])),
  );
}

/**
 * Whether a `passkey` login that types its identifier first would now read a secret into
 * those fills (`readsSecret`, scoped to the slots its plan's first `identifierFirst` steps
 * fill) with `binding`, the one its policy check just planned. Checked before every step
 * (`allowed`), since a recipe revised meanwhile, a vault resync that changed a field's
 * kind or a worker that restarted may change what `IDENTIFIER_FIRST` checked once (ADR
 * 0027 amendment of 2026-12-11). False for any other login.
 */
export function identifierFirstReadsSecret(
  recipe: LoginRecipe,
  metadata: LoginAttemptMetadata,
  connection: Pick<VaultConnectionMetadata, "provider" | "items">,
  binding: Pick<LoginAccountBinding, "itemId" | "slots">,
): boolean {
  if (metadata.route !== "passkey" || metadata.identifierFirst === undefined) return false;
  // A recipe whose steps no longer start with those fills plans nothing to run.
  const plan = attemptPlan(recipe, metadata);
  if (!plan) return false;
  const filled = filledSlots(plan.slice(0, metadata.identifierFirst).map(({ step }) => step));
  return readsSecret(connection, {
    itemId: binding.itemId,
    slots: binding.slots.filter((entry) => filled.has(entry.slot)),
  });
}

/**
 * Ends a `passkey` login that types its identifier first as a policy refusal when one of
 * those fills (its plan's first `identifierFirst` steps) is about to read a secret: the
 * `password` or `totp` slot, or a field that is the item's password, a TOTP code or a
 * concealed field (`loginSecretKind`). Checked for each field before its value is read,
 * beside the policy check, so no secret is read or typed there whatever that check missed
 * (ADR 0027 amendment of 2026-12-11). Returns whether it refused.
 */
export async function identifierSecret(
  rt: Runtime,
  run: Execution,
  connection: Parameters<typeof loginSecretKind>[0],
  stepIndex: number,
  { slot, fieldId }: { slot: string; fieldId: string },
): Promise<boolean> {
  const { metadata } = run;
  if (
    metadata.route !== "passkey" ||
    metadata.identifierFirst === undefined ||
    stepIndex >= metadata.identifierFirst ||
    (slot !== "password" &&
      slot !== TOTP_HANDLER_SLOT &&
      loginSecretKind(connection, metadata.account.itemId, fieldId) === undefined)
  )
    return false;
  await change(rt, run, { type: "POLICY_CHANGED" }, { cause: "plan", reason: "identifier-secret" });
  return true;
}

/**
 * A `passkey` login whose button shows on the page but cannot be pressed, as one a site
 * keeps disabled until the account identifier is typed, types that identifier first with
 * its recipe's leading `password` route fills (`identifierFirstSteps`), then waits for the
 * button and clicks it as before; the page's passkey request is answered with its item as
 * on any `passkey` login (ADR 0027 amendment of 2026-12-11, owner 2026-12-11 06:13 UTC).
 * Only before anything ran or was submitted, in the tab's page, outside a chooser and a
 * fill-only or sign-in fill login, on a recipe without alternatives; only while the
 * account's plan on that variant holds for the login's own account and its binding reads
 * no secret into those fills. The button is observed once now, before its wait, so a
 * button already shown disabled costs no step's wait, and again when its wait ran out on
 * `not-clickable` (`miss`), so one that became pressable meanwhile gets nothing typed:
 * its wait failed as before, and it is pressed on the step's retry.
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
  // Shown but disabled only: a missing, hidden or repeated button is waited for as before.
  // A pressable one is pressed: at once before its wait, or on the step's retry after a
  // wait that ran out just before it became pressable.
  const observed = await timed(rt, run, "awaitMs", () =>
    observe(rt, run, [button.target], ["clickable"], { explain: true }),
  );
  if (!observed || !current(rt, run) || run.metadata !== metadata) return false;
  if (observed.path !== button.path || observed.checks?.[0] !== "not-clickable") return false;
  const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });
  if (!current(rt, run) || run.metadata !== metadata) return false;
  // Newer settings count as long as they still plan the account (ADR 0027, amended
  // 2026-12-26).
  if (!snapshot.ok || snapshot.snapshot.revision < metadata.policyRevision) return false;
  const plan = await planFor(rt, snapshot, run.live, recipe, {
    route: { route: "password", variant: 0 },
  });
  if (!current(rt, run) || run.metadata !== metadata) return false;
  // Only the slots these fills type count: the variant's later steps never run here.
  const filled = filledSlots(routeSteps(recipe, { route: "password", variant: 0 }).slice(0, steps));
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
