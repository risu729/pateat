import {
  attemptPlan,
  TOTP_HANDLER_SLOT,
  SENT_CODE_HANDLER_SLOT,
  detailSlot,
  isDetailSlot,
  splitIdentifier,
  type DatePart,
  type LoginOperation,
} from "@pateat/contracts";
import { type LoginSecretKind, type AskedQuestion, characterSecret } from "../wire";
import { loginSecretKind, RemoteReadError } from "../vault";
import { timed } from "./spans";
import { readField } from "./field-read";
import { type Authorized, type Execution } from "./types";
import { current, change } from "./attempt";
import { allowed } from "./plan-2";
import { codeStep } from "./steps";
import { identifierSecret } from "./identifier-first";
import { detailFill, reportDetail } from "./detail-fill";
import { sentCodeValue } from "./sent-code";
import type { Runtime } from "./state";

/**
 * The vault values one operation takes to its page. `runSteps` creates it and clears it in
 * its own `finally`, whatever happens in between; the functions here only fill it.
 */
export interface StepSecrets {
  readonly values: {
    slot: string;
    value: string;
    secret?: LoginSecretKind;
    question?: AskedQuestion;
    group?: number;
    part?: DatePart;
    shortYear?: true;
  }[];
  /**
   * The secrets of chosen characters fields (ADR 0091), which the page gets only the
   * characters of, at the positions it names (`login.characters`).
   */
  readonly chosen: Map<string, string>;
  /** The check made once a sent code came, which can be long after the step's own. */
  checked?: Authorized;
  /** When the item's one-time code among the values was read. */
  codeReadAt?: number;
  expected?: { username: string };
  /** What the press that has a code sent is held to (`pressSends`). */
  destination?: { username?: string; channel?: "email" };
  list?: { username: string; others: string[] } & Record<string, unknown>;
}

/**
 * Ends an operation whose time passed before anything went to the page. A fill is recorded
 * as one that changed nothing, so it may be tried again.
 */
export async function expire(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
  reason?: "vault-replaced",
): Promise<void> {
  await change(
    rt,
    run,
    {
      type: "FAILED",
      reason: "timeout",
      ...(operation.step.kind === "fill" &&
      run.metadata.operationId === operation.operationId &&
      run.metadata.mutationIntent === true
        ? {
            mutation: "none" as const,
            operationId: operation.operationId,
            document: operation.document,
          }
        : {}),
    },
    undefined,
    "operation-invalid",
    undefined,
    // A login that only fills keeps its own reason, by which it is told apart (ADR 0066).
    run.metadata.fillOnly || run.metadata.signInFill ? undefined : reason,
  );
}

/**
 * Whether a value that the vault did not give needs no other end: a vault that changed since
 * the check gives none for the old snapshot either, so a fill is tried again with the new one
 * (ADR 0027 amendment of 2026-12-29), or the check did not allow the step, as at any other.
 */
export async function vaultMoved(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
  authorized: Authorized,
): Promise<boolean> {
  if (operation.step.kind !== "fill") return false;
  const latest = await allowed(rt, run);
  if (!latest || !current(rt, run)) return true;
  if (latest.connection.snapshotId === authorized.connection.snapshotId) return false;
  await expire(rt, run, operation, "vault-replaced");
  return true;
}

/**
 * Reads the values of a fill into `secrets`. False when the login ended, went away or waits
 * for another try instead, which is already recorded.
 */
/* eslint-disable no-await-in-loop */
export async function readStepValues(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
  authorized: Authorized,
  secrets: StepSecrets,
): Promise<boolean> {
  const { step } = operation;
  if (step.kind !== "fill") return true;
  const { values, chosen } = secrets;
  // The item's one-time code grows old while anything else is read, so it is read last.
  const oneTime = (field: (typeof step.fields)[number]) => field.slot === TOTP_HANDLER_SLOT;
  for (const field of [
    ...step.fields.filter((entry) => !oneTime(entry)),
    ...step.fields.filter(oneTime),
  ]) {
    // A `sent-code` handler's code comes from the login's wait (ADR 0092).
    if (field.slot === SENT_CODE_HANDLER_SLOT) {
      const sent = await sentCodeValue(rt, run, operation);
      if (sent === undefined) return false;
      values.push({ slot: field.slot, value: sent.code, secret: "otp" });
      secrets.checked = sent.authorized;
      continue;
    }
    // A `detail` handler's input reads the vault field linked to the login item,
    // not one of its own slots (ADR 0061).
    const own = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex]?.handler;
    if (
      isDetailSlot(field.slot) &&
      own !== undefined &&
      run.recipe.handlers?.[own]?.kind === "detail"
    ) {
      // Every part of a split value is made at once, after one read (ADR 0061).
      if (values.some((entry) => isDetailSlot(entry.slot))) continue;
      let made: Awaited<ReturnType<typeof detailFill>>;
      try {
        made = await detailFill(rt, run, authorized, operation.stepIndex);
      } catch (error) {
        // As for every other slot: nothing went to the page yet.
        if (!(error instanceof RemoteReadError)) throw error;
        if (current(rt, run)) await expire(rt, run, operation);
        return false;
      }
      if (!current(rt, run)) return false;
      const handler = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex]?.handler;
      // A card number or PIN whose digits its groups cannot take is left to the
      // person, as a split value no input takes is (ADR 0061).
      if (made === "unfit") {
        if (handler !== undefined)
          reportDetail(rt, run.live.document, run.recipe, handler, "detail-unfit");
        await change(rt, run, {
          type: "VALUE_REJECTED",
          operationId: operation.operationId,
          document: run.live.document,
          stage: "before-fill",
          challenge: true,
        });
        return false;
      }
      if (typeof made === "string") {
        if (made === "unavailable" && (await vaultMoved(rt, run, operation, authorized)))
          return false;
        if (handler !== undefined)
          reportDetail(rt, run.live.document, run.recipe, handler, `detail-${made}`);
        await change(
          rt,
          run,
          { type: "POLICY_CHANGED" },
          { cause: "field-unavailable", reason: `detail-${made}` },
        );
        return false;
      }
      const slots = step.fields.filter((entry) => isDetailSlot(entry.slot));
      if (made.length !== slots.length) {
        for (const entry of made) entry.value = "";
        await change(
          rt,
          run,
          { type: "FAILED", reason: "structural-mismatch" },
          undefined,
          "unexpected-values",
        );
        return false;
      }
      for (const [at, entry] of made.entries()) values.push({ slot: detailSlot(at), ...entry });
      continue;
    }
    const reference = authorized.binding.slots.find((entry) => entry.slot === field.slot);
    if (!reference) {
      await change(
        rt,
        run,
        { type: "FAILED", reason: "structural-mismatch" },
        undefined,
        "slot-unbound",
      );
      return false;
    }
    // An identifier typed before a passkey button never reads a secret (ADR 0027
    // amendment of 2026-12-11), whatever the policy check missed.
    if (await identifierSecret(rt, run, authorized.connection, operation.stepIndex, reference))
      return false;
    // Vault reads are serial so a denial stops before any later field is released.
    // The `totp` slot always fills a code made from its field, never the raw value.
    let value: string | undefined;
    try {
      value = await timed(rt, run, "vaultMs", () =>
        readField(rt, run, {
          account: run.metadata.account,
          connection: authorized.connection,
          fieldId: reference.fieldId,
          ...(oneTime(field) ? { code: true as const } : {}),
        }),
      );
      if (oneTime(field)) secrets.codeReadAt = Date.now();
    } catch (error) {
      // Nothing went to the page, so the fill is tried again as an expired one is.
      if (error instanceof RemoteReadError && error.expired) {
        if (current(rt, run)) await expire(rt, run, operation);
        return false;
      }
      // A failed read is not a page mutation; never reclassify it as uncertain.
      value = undefined;
    }
    if (!current(rt, run)) return false;
    // Locked, resynchronized or newly denied vault access withdraws this grant.
    if (value === undefined) {
      if (await vaultMoved(rt, run, operation, authorized)) return false;
      await change(rt, run, { type: "POLICY_CHANGED" }, { cause: "field-unavailable" });
      return false;
    }
    // An identifier its split inputs cannot take is left to the person, as a
    // personal detail no input takes is (ADR 0089); the value is never logged.
    if (field.split && !splitIdentifier(value, field.split)) {
      await change(
        rt,
        run,
        {
          type: "VALUE_REJECTED",
          operationId: operation.operationId,
          document: run.live.document,
          stage: "before-fill",
          challenge: true,
        },
        undefined,
        "identifier-unfit",
      );
      return false;
    }
    // A code, as any `totp` handler's fill, fills only a code input.
    const secret: LoginSecretKind | undefined =
      oneTime(field) ||
      (codeStep(run.recipe, run.metadata, operation.stepIndex) === "fill" &&
        attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex]?.handler !== undefined)
        ? "otp"
        : loginSecretKind(authorized.connection, run.metadata.account.itemId, reference.fieldId);
    // Only a password's or a Hidden field's characters are ever given (ADR 0091); the
    // page's request for another value's is refused, as none is held for it.
    if (field.characters !== undefined && characterSecret(secret)) chosen.set(field.slot, value);
    values.push({
      slot: field.slot,
      value: field.characters === undefined ? value : "",
      ...(secret ? { secret } : {}),
    });
  }
  return true;
}
/* eslint-enable no-await-in-loop */
