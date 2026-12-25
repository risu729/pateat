import { type DeviceModel, type DeviceModelCall } from "@pateat/contracts";
import {
  choiceAttempts,
  CLEF_LIMITS,
  CLEF_MODEL,
  MAX_OUTPUT_TOKENS,
  modelRoleOf,
  nextAttempt,
  ROLE_LIMITS,
  roleChoices,
  servedModel,
  type GenerationCall,
  type GenerationCallResult,
  type GenerationCallTimings,
  type RoleChoice,
} from "@pateat/generation";
import {
  claudeWorstCaseRates,
  clefModels,
  createClaudeGenerationModel,
  createClefBindingModel,
  estimateClaudeCostUsd,
  estimateClefCostUsd,
  outputRejection,
  unknownUsage,
  type ClaudeCredential,
  type ClaudeModelChoice,
  type FiniteChoiceModel,
  type InferenceOutcome,
} from "@pateat/inference";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { inferenceLocks, inferenceLog } from "../db/schema";
import { readWifCredential, resolveClaudeCredential } from "./credentials";
import { readIssuerConfig } from "./issuer";
import { deviceClefRelay, deviceRelay, reserveOnce, Unsent, type Reservation } from "./call-relays";
import { fastFailingModels, readModelConfig } from "./models";
import { newId } from "@pateat/contracts/ids";

import { periods, addSpend, acquireSlot, limitReached } from "./call-budget";
import {
  purgeExpiredLog,
  observationHash,
  pageKindColumns,
  loggedResult,
  recipeColumns,
} from "./call-log";
import type { Db, CallEnv } from "./call-types";

/**
 * What a call is charged when the provider reports no usage: its upper bound at its
 * model's rates, since a request holds at most `maxInputBytes` tokens (ADR 0003).
 */
const worstCaseMicroUsd = ({ rates }: ClaudeModelChoice) => {
  const { input, output } = claudeWorstCaseRates(rates, ROLE_LIMITS.maxInputBytes);
  return ROLE_LIMITS.maxInputBytes * input + MAX_OUTPUT_TOKENS * output;
};

const credentialUnavailable = {
  not_configured: "credentials-not-configured",
  rejected: "credentials-rejected",
  issuer_unavailable: "issuer-unavailable",
  failed: "token-exchange-failed",
} as const;

type Called<T> = Extract<GenerationCallResult<T>, { status: "called" }>;

/** Whose key a request's calls use: the owner's credential, or the device's (ADR 0040). */
type CallerKey =
  | { credential: ClaudeCredential }
  /** `index` is the call's place among the request's calls, so its response's. */
  | { device: DeviceModel; index: number };

export async function runCall<T>(
  env: CallEnv,
  ownerId: string,
  call: GenerationCall<T>,
  startedAt: number,
): Promise<GenerationCallResult<T>> {
  const db = drizzle(env.DB);
  const start = Date.now();
  const held = await acquireSlot(db, ownerId, start);
  if (!held) return { status: "unavailable", reason: "busy" };
  try {
    const { device } = call;
    // The spend stops count the owner's credential only; a device's key pays its own calls.
    const blocked =
      (await call.gate?.(start)) ?? (device ? undefined : await limitReached(db, ownerId, start));
    if (blocked) return { status: "unavailable", reason: blocked };

    /**
     * Hands the device the request's next model call. The first one is counted before the
     * device makes it (`beforeDeviceCall`): the passes that carry its responses follow it.
     */
    const handOut = async (next: DeviceModelCall["call"]): Promise<GenerationCallResult<T>> => {
      const refused = device?.responses.length
        ? undefined
        : await call.beforeDeviceCall?.(Date.now());
      return refused
        ? { status: "unavailable", reason: refused }
        : { status: "device-call", call: next };
    };
    const reservation = reserveOnce(async () => {
      const refused = await call.beforeSend?.(Date.now());
      if (refused) throw new Unsent(refused);
    });

    // Clef answers first where it can (ADR 0083). A device with its own key calls the
    // models itself, so the service's binding takes no part in its requests.
    if (call.firstChoice && !device && env.AI) {
      // Only an owner who set up Claude is served (chosen by an agent): an owner without a
      // credential gets no Clef call the operator pays for, as before. A service that cannot
      // sign the credential's token request stops here too, before the request takes its
      // attempt, as it did before Clef. A token exchange that fails after Clef abstained
      // still ends the request with its attempt taken and Clef's calls charged.
      if (!(await readWifCredential(env.DB, ownerId)))
        return { status: "unavailable", reason: credentialUnavailable.not_configured };
      if (!readIssuerConfig(env))
        return { status: "unavailable", reason: credentialUnavailable.issuer_unavailable };
      let first: Awaited<ReturnType<typeof sendClefCall<T>>>;
      try {
        first = await sendClefCall(
          db,
          ownerId,
          call,
          call.firstChoice,
          createClefBindingModel({ ai: env.AI, modelId: CLEF_MODEL }),
          "service",
          reservation,
          startedAt,
        );
      } catch (error) {
        // `beforeSend` stopped the request before its first model request was sent.
        if (error instanceof Unsent) return { status: "unavailable", reason: error.reason };
        throw error;
      }
      // A request that asks Claude itself beside Clef takes Clef's outcome as it is.
      if (first.outcome.status === "ok" || call.firstChoice.alone)
        return {
          status: "called",
          ...first,
          served: { provider: "cloudflare", model: CLEF_MODEL },
          promptVersion: call.firstChoice.promptVersion,
        };
      // Claude's row counts Clef's call in its time before the model. Clef's spend may have reached a stop before Claude is asked.
      const stopped = await limitReached(db, ownerId, Date.now());
      if (stopped) return { status: "unavailable", reason: stopped };
    }

    // Clef alone could not be asked through the binding (no binding, or a device's key):
    // such a request goes on to neither Claude nor a device. No caller sends one; the
    // reason is the nearest the contract has, a model the service is not set up to call.
    if (call.firstChoice?.alone)
      return { status: "unavailable", reason: credentialUnavailable.not_configured };

    // A device with its own key and a Cloudflare token makes Clef's calls itself, as it
    // makes Claude's (ADR 0083): they come first among its calls, and Claude's follow.
    let claudeIndex = 0;
    /** Clef's calls the device made, which the row of Claude's last run logs first. */
    let clefToLog = false;
    if (call.firstChoice && device?.clef) {
      const relay = deviceClefRelay(device);
      let probe: InferenceOutcome<T>;
      try {
        probe = await call.firstChoice.invoke(relay.model);
      } catch {
        probe = { status: "failed", error: "provider-error", calls: 1, usage: unknownUsage };
      }
      const next = relay.next();
      if (next) return await handOut(next);
      claudeIndex = relay.used();
      clefToLog = true;
      if (probe.status === "ok") {
        let first: Awaited<ReturnType<typeof sendClefCall<T>>>;
        try {
          first = await sendClefCall(
            db,
            ownerId,
            call,
            call.firstChoice,
            // Each run of the role takes the device's responses anew.
            deviceClefRelay(device).model,
            "device",
            reservation,
            startedAt,
          );
        } catch (error) {
          if (error instanceof Unsent) return { status: "unavailable", reason: error.reason };
          throw error;
        }
        // Logged already, whatever it answered this time.
        clefToLog = false;
        if (first.outcome.status === "ok")
          return {
            status: "called",
            ...first,
            served: { provider: "cloudflare", model: CLEF_MODEL },
            promptVersion: call.firstChoice.promptVersion,
          };
      }
    }

    let caller: CallerKey;
    let tokenMs = 0;
    if (device) caller = { device, index: claudeIndex };
    else {
      const tokenStart = Date.now();
      const credential = await resolveClaudeCredential(env, ownerId);
      tokenMs = Date.now() - tokenStart;
      if (credential.status !== "ready")
        return { status: "unavailable", reason: credentialUnavailable[credential.status], tokenMs };
      caller = { credential: credential.credential };
    }

    const [{ config }, fastFailing] = await Promise.all([
      readModelConfig(env.DB, ownerId),
      fastFailingModels(env.DB, ownerId, Date.now(), device ? "device" : "service"),
    ]);
    const choices = roleChoices(config, modelRoleOf(call.role), fastFailing);

    // The role's choices in order (owner decision, 2026-10-23 11:31 UTC): a refusal
    // asks the next choice; fast mode that failed asks the same model at the standard
    // speed; a call at the standard speed that timed out is made once more (ADR 0014
    // amendment of 2026-12-25); any other failure ends the request. Each call first
    // checks the spend stops. The calls depend on each other's outcome, so they run in
    // turn. A `dry` run writes and logs nothing: it only finds whether the device still
    // has a call to make (ADR 0040).
    const run = async (
      dry: boolean,
    ): Promise<Called<T> | Extract<GenerationCallResult<T>, { status: "device-call" }>> => {
      let last: Called<T> | undefined;
      let key = caller;
      for (const attempt of choices.flatMap(choiceAttempts)) {
        if (last !== undefined) {
          const next = nextAttempt(last, attempt);
          if (next === "skip") continue;
          // oxlint-disable-next-line no-await-in-loop
          if (next === "stop" || (!device && (await limitReached(db, ownerId, Date.now())))) {
            break;
          }
        }
        // Later calls' time before the model includes the calls before; they run no exchange.
        // oxlint-disable-next-line no-await-in-loop
        const sent = await sendCall(
          db,
          ownerId,
          call,
          { choice: attempt, caller: key, reservation, dry },
          { startedAt, tokenMs: last === undefined ? tokenMs : 0 },
        );
        if ("deviceCall" in sent) return { status: "device-call", call: sent.deviceCall };
        if ("device" in key) key = { ...key, index: key.index + 1 };
        last = {
          status: "called",
          ...sent,
          timings: last
            ? { ...last.timings, modelMs: last.timings.modelMs + sent.timings.modelMs }
            : sent.timings,
          served: servedModel(attempt),
        };
      }
      return last!;
    };
    // The device's responses take effect only once it has made every call the request needs,
    // so a request it answers in several runs reserves its attempt and logs its calls once.
    if (device) {
      const probe = await run(true);
      if (probe.status === "device-call") return await handOut(probe.call);
    }
    try {
      // Clef's calls the device made are logged once, as Claude's are, before Claude's.
      if (clefToLog && call.firstChoice && device)
        await sendClefCall(
          db,
          ownerId,
          call,
          call.firstChoice,
          deviceClefRelay(device).model,
          "device",
          reservation,
          startedAt,
        );
      return await run(false);
    } catch (error) {
      // `beforeSend` stopped the request before its first model request was sent.
      if (error instanceof Unsent) return { status: "unavailable", reason: error.reason };
      throw error;
    }
  } finally {
    // Only this request's slot: one it lost after `lockMs` belongs to another request now.
    await db
      .delete(inferenceLocks)
      .where(
        and(
          eq(inferenceLocks.ownerId, ownerId),
          eq(inferenceLocks.slot, held.slot),
          eq(inferenceLocks.lockId, held.lockId),
        ),
      );
  }
}

/**
 * Sends one model call for `runCall`, in its slot, then charges it to the spend stops
 * from reported usage at its model's rates (the worst case when usage is unknown) and logs
 * it. Nothing is reserved before the call (owner, 2026-10-23 11:31 and 12:16 UTC): with at
 * most `concurrentCalls` requests at a time per owner, a stop is overshot by at most the
 * calls running when it was crossed (owner, 2026-10-23 22:05 UTC).
 * `callClaude` keeps the calls running past a client disconnect so each is charged. A
 * request the role refused locally was never sent, so it gets no log row here: its route
 * logs it (ADR 0012).
 */
async function sendCall<T>(
  db: Db,
  ownerId: string,
  call: GenerationCall<T>,
  model: { choice: RoleChoice; caller: CallerKey; reservation: Reservation; dry?: boolean },
  time: { startedAt: number; tokenMs: number },
): Promise<
  | { outcome: InferenceOutcome<T>; logId?: string; timings: GenerationCallTimings }
  | { deviceCall: DeviceModelCall["call"] }
> {
  const { choice, caller, reservation, dry } = model;
  // The periods the call started in, even when it ends on the next UTC day.
  const [month, day] = periods(Date.now());

  let outcome: InferenceOutcome<T>;
  const modelStart = Date.now();
  const relay = "device" in caller ? deviceRelay(caller, dry ? undefined : reservation) : undefined;
  try {
    outcome = await call.invoke(
      "device" in caller
        ? // No key is sent: the relay hands the request to the device instead.
          createClaudeGenerationModel({ apiKey: "device", choice, fetch: relay!.fetch })
        : createClaudeGenerationModel({
            ...caller.credential,
            choice,
            beforeRequest: reservation.run,
          }),
    );
  } catch {
    // The roles return their errors; this only guards the spend and the log row.
    outcome = { status: "failed", error: "provider-error", calls: 1, usage: unknownUsage };
  }
  // A call the device has not made yet: nothing was written, charged or logged for it.
  if (relay?.next) return { deviceCall: relay.next };
  // The device's own time limit ran out, which the role cannot tell from a failed request.
  if (relay?.timedOut && outcome.status === "failed") outcome = { ...outcome, error: "timeout" };
  if (dry) return { outcome, timings: { preModelMs: 0, tokenMs: 0, modelMs: 0 } };
  // A failed write stopped the request before it was sent, so it fails as before a call.
  await reservation.settled();
  if (reservation.error !== undefined) throw reservation.error;
  // Date.now() advances across I/O on Workers, which is all these spans wait on. The
  // first call's writes count before the model call, as they did before it was sent.
  const reservedMs = reservation.ms;
  reservation.ms = 0;
  const timings = {
    preModelMs: modelStart - time.startedAt + reservedMs,
    tokenMs: time.tokenMs,
    modelMs: Date.now() - modelStart - reservedMs,
  };
  const estimate = estimateClaudeCostUsd(outcome.usage, choice.rates);
  if (outcome.calls === 0) return { outcome, timings };
  const source = relay ? "device" : "service";
  const micro =
    estimate === undefined
      ? worstCaseMicroUsd(choice) * outcome.calls
      : Math.ceil(estimate * 1_000_000);
  const finished = Date.now();
  // Codes only, for the Worker's own logs; the request log row holds the rest.
  const rejection = outcome.status === "failed" ? outputRejection(outcome) : undefined;
  if (rejection)
    console.info("Model output refused", {
      role: call.role,
      promptVersion: call.promptVersion,
      rejection,
    });
  const logId = newId();
  await db.batch([
    db.insert(inferenceLog).values({
      id: logId,
      ownerId,
      role: call.role,
      provider: "anthropic",
      source,
      modelId: choice.modelId,
      effort: choice.effort,
      speed: choice.speed,
      promptVersion: call.promptVersion,
      origin: call.origin,
      path: call.path,
      request: call.request,
      result: loggedResult(call, outcome),
      answer: outcome.answer ?? null,
      outcome: outcome.status === "failed" ? outcome.error : outcome.status,
      ...recipeColumns(call.recipe),
      ...pageKindColumns(call.request, outcome.answer),
      build: PATEAT_BUILD_REVISION,
      observationHash: await observationHash(call.request.observation),
      inputTokens: outcome.usage.inputTokens,
      outputTokens: outcome.usage.outputTokens,
      costMicroUsd: micro,
      ...timings,
      // The device's token exchange and model call happen where the service cannot time them.
      ...(relay ? { tokenMs: null, modelMs: null } : {}),
      createdAt: finished,
    }),
    // The spend stops count the owner's credential only (ADR 0040).
    ...(relay
      ? []
      : [
          addSpend(db, ownerId, month, outcome.calls, micro),
          addSpend(db, ownerId, day, outcome.calls, micro),
        ]),
  ]);
  try {
    await purgeExpiredLog(db, finished);
  } catch {
    console.error("Inference log purge failed");
  }
  return { outcome, logId, timings };
}

/**
 * Clef's charge for a call that reported no usage: the input bound at its rate, since
 * Clef charges no output (ADR 0083).
 */
const clefWorstCaseMicroUsd = Math.ceil(
  CLEF_LIMITS.maxInputBytes * clefModels[CLEF_MODEL].inputUsdPerMillion,
);

/**
 * Asks Clef through the Workers AI binding for `runCall` (ADR 0083), in the request's
 * slot, after the request's `beforeSend` writes, then charges its calls to the spend stops
 * at Workers AI's rate and logs them in one row with Clef's answers. Like `sendCall`, a
 * request the role refused before any call gets no row.
 */
async function sendClefCall<T>(
  db: Db,
  ownerId: string,
  call: GenerationCall<T>,
  first: NonNullable<GenerationCall<T>["firstChoice"]>,
  /** Clef through the binding, or the calls the device made (ADR 0040), which it pays. */
  clef: FiniteChoiceModel,
  source: "service" | "device",
  reservation: Reservation,
  startedAt: number,
): Promise<{ outcome: InferenceOutcome<T>; logId?: string; timings: GenerationCallTimings }> {
  const [month, day] = periods(Date.now());
  const modelStart = Date.now();
  const model: FiniteChoiceModel = {
    ...clef,
    doDecide: async (options) => {
      await reservation.run();
      return clef.doDecide(options);
    },
  };
  let outcome: InferenceOutcome<T>;
  try {
    outcome = await first.invoke(model);
  } catch {
    // The role returns its errors; this only guards the spend and the log row.
    outcome = { status: "failed", error: "provider-error", calls: 1, usage: unknownUsage };
  }
  await reservation.settled();
  if (reservation.error !== undefined) throw reservation.error;
  const reservedMs = reservation.ms;
  reservation.ms = 0;
  const timings = {
    preModelMs: modelStart - startedAt + reservedMs,
    tokenMs: 0,
    modelMs: Date.now() - modelStart - reservedMs,
  };
  if (outcome.calls === 0) return { outcome, timings };
  const estimate = estimateClefCostUsd(outcome.usage.inputTokens, CLEF_MODEL);
  const micro =
    estimate === undefined
      ? clefWorstCaseMicroUsd * outcome.calls
      : Math.ceil(estimate * 1_000_000);
  const finished = Date.now();
  const logId = newId();
  const result = loggedResult(call, outcome);
  await db.batch([
    db.insert(inferenceLog).values({
      id: logId,
      ownerId,
      role: call.role,
      provider: "cloudflare",
      source,
      modelId: CLEF_MODEL,
      effort: null,
      speed: null,
      promptVersion: first.promptVersion,
      origin: call.origin,
      path: call.path,
      request: call.request,
      result,
      answer: outcome.answer ?? null,
      outcome: outcome.status === "failed" ? outcome.error : outcome.status,
      ...recipeColumns(call.recipe),
      // Clef answers a plan's kind and `irreversible` in its value, not as a plan answer.
      ...pageKindColumns(
        call.request,
        outcome.status === "ok" && typeof result === "object" && result !== null
          ? { decision: "plan", ...result }
          : undefined,
      ),
      build: PATEAT_BUILD_REVISION,
      observationHash: await observationHash(call.request.observation),
      inputTokens: outcome.usage.inputTokens,
      outputTokens: outcome.usage.outputTokens,
      costMicroUsd: micro,
      ...timings,
      // The device's calls happen where the service cannot time them.
      ...(source === "device" ? { modelMs: null } : {}),
      createdAt: finished,
    }),
    // The spend stops count the owner's own calls only; a device's token pays its own.
    ...(source === "device"
      ? []
      : [
          addSpend(db, ownerId, month, outcome.calls, micro),
          addSpend(db, ownerId, day, outcome.calls, micro),
        ]),
  ]);
  try {
    await purgeExpiredLog(db, finished);
  } catch {
    console.error("Inference log purge failed");
  }
  return { outcome, logId, timings };
}
