import { bitwardenEmail } from "@risu729/recludat-provider";
import * as v from "valibot";
import type { SetupReply } from "./types";

export const SETUP_PORT = "pateat.bitwarden-setup.v1";
const id = v.pipe(v.string(), v.minLength(1), v.maxLength(200));
const email = bitwardenEmail;
const password = v.pipe(v.string(), v.minLength(1));
const environment = v.variant("kind", [
  v.strictObject({ kind: v.literal("cloud"), region: v.picklist(["us", "eu"]) }),
  v.strictObject({
    kind: v.literal("self-hosted"),
    baseUrl: v.pipe(v.string(), v.maxLength(2048)),
  }),
]);
export const setupBeginSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("new"),
    environment,
    label: v.pipe(id, v.maxLength(200)),
    email,
    password,
    enabled: v.boolean(),
  }),
  v.strictObject({ kind: v.literal("existing"), connectionId: id, password }),
]);
export const setupContinuationSchema = v.pipe(
  v.strictObject({
    flowId: v.pipe(v.string(), v.uuid()),
    twoFactor: v.optional(
      v.strictObject({
        provider: v.picklist([0, 1]),
        code: v.pipe(v.string(), v.minLength(1), v.maxLength(1024)),
      }),
    ),
    newDeviceOtp: v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(1024))),
  }),
  v.check((input) => input.twoFactor !== undefined || input.newDeviceOtp !== undefined),
);
export const setupRequestSchema = v.variant("type", [
  v.strictObject({
    requestId: v.pipe(v.string(), v.uuid()),
    type: v.literal("connection.begin"),
    input: setupBeginSchema,
  }),
  v.strictObject({
    requestId: v.pipe(v.string(), v.uuid()),
    type: v.literal("connection.continue"),
    input: setupContinuationSchema,
  }),
  v.strictObject({
    requestId: v.pipe(v.string(), v.uuid()),
    type: v.picklist(["connection.cancel", "connection.send-email-code", "connection.keep-alive"]),
    flowId: id,
  }),
  v.strictObject({ requestId: v.pipe(v.string(), v.uuid()), type: v.literal("connection.status") }),
  v.strictObject({
    requestId: v.pipe(v.string(), v.uuid()),
    type: v.picklist([
      "connection.sync",
      "connection.disable",
      "connection.forget",
      "connection.delete",
      "connection.lock",
    ]),
    connectionId: id,
  }),
  v.strictObject({
    requestId: v.pipe(v.string(), v.uuid()),
    type: v.literal("connection.unlock"),
    input: v.strictObject({ connectionId: id, password }),
  }),
  v.strictObject({
    requestId: v.pipe(v.string(), v.uuid()),
    type: v.literal("connection.review"),
    input: v.strictObject({
      connectionId: id,
      itemId: v.pipe(v.string(), v.uuid()),
      snapshotId: v.pipe(v.string(), v.uuid()),
      expectedRevision: v.pipe(v.number(), v.integer(), v.minValue(0)),
      excludedFieldIds: v.pipe(v.array(id), v.maxLength(2000)),
    }),
  }),
]);
/** A waiting sign-in's end, as the worker's `Date.now()`. */
const expiresAt = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const errorCode = v.pipe(v.string(), v.minLength(1), v.maxLength(80), v.regex(/^[a-z-]+$/));
const replySchema = v.union([
  v.strictObject({
    ok: v.literal(false),
    error: v.strictObject({
      code: errorCode,
      check: v.optional(v.pipe(v.string(), v.maxLength(40), v.regex(/^[a-z-]+$/))),
      item: v.optional(v.pipe(v.string(), v.uuid())),
      revised: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
    }),
  }),
  v.strictObject({
    ok: v.literal(true),
    kind: v.literal("ready"),
    connectionId: id,
    snapshotId: v.pipe(v.string(), v.uuid()),
    policyReviewItemIds: v.pipe(v.array(id), v.maxLength(10000)),
  }),
  v.strictObject({
    ok: v.literal(true),
    kind: v.literal("mfa-required"),
    flowId: v.pipe(v.string(), v.uuid()),
    providers: v.pipe(v.array(v.picklist([0, 1])), v.maxLength(2)),
    expiresAt,
    invalidCode: v.optional(v.literal(true)),
  }),
  v.strictObject({
    ok: v.literal(true),
    kind: v.literal("email-code"),
    flowId: v.pipe(v.string(), v.uuid()),
    result: v.picklist(["sent", "rate-limited", "unavailable", "refused", "failed"]),
  }),
  v.strictObject({
    ok: v.literal(true),
    kind: v.literal("waiting"),
    flowId: v.pipe(v.string(), v.uuid()),
  }),
  v.strictObject({
    ok: v.literal(true),
    kind: v.literal("new-device-verification-required"),
    flowId: v.pipe(v.string(), v.uuid()),
    invalidOtp: v.boolean(),
    expiresAt,
  }),
  v.strictObject({
    ok: v.literal(true),
    kind: v.literal("interaction-required"),
    reason: v.picklist(["sso", "protocol-compatibility", "unsupported-challenge"]),
  }),
  v.strictObject({ ok: v.literal(true), kind: v.literal("cancelled") }),
  v.strictObject({ ok: v.literal(true), kind: v.literal("disabled"), connectionId: id }),
  v.strictObject({ ok: v.literal(true), kind: v.literal("locked"), connectionId: id }),
  v.strictObject({ ok: v.literal(true), kind: v.literal("unlocked"), connectionId: id }),
  v.strictObject({ ok: v.literal(true), kind: v.literal("forgotten"), connectionId: id }),
  v.strictObject({ ok: v.literal(true), kind: v.literal("deleted"), connectionId: id }),
  v.strictObject({
    ok: v.literal(true),
    kind: v.literal("status"),
    connections: v.pipe(
      v.array(
        v.strictObject({
          connectionId: id,
          label: id,
          email,
          environment,
          autoUnlock: v.picklist(["enabled", "disabled", "unknown"]),
          state: v.picklist([
            "configured",
            "ready",
            "locked",
            "disabled",
            "review-required",
            "unavailable",
          ]),
          providerSession: v.picklist([
            "none",
            "active",
            "refresh-required",
            "reauthentication-required",
            "unavailable",
          ]),
          snapshotId: v.optional(v.pipe(v.string(), v.uuid())),
          syncedAt: v.optional(
            v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(Number.MAX_SAFE_INTEGER)),
          ),
          unusableItems: v.optional(
            v.pipe(
              v.array(
                v.strictObject({
                  itemId: v.pipe(v.string(), v.uuid()),
                  check: v.optional(v.pipe(v.string(), v.maxLength(40), v.regex(/^[a-z-]+$/))),
                }),
              ),
              v.maxLength(100),
            ),
          ),
          unusableItemCount: v.optional(
            v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(10_000)),
          ),
          partialItems: v.optional(
            v.pipe(
              v.array(
                v.strictObject({
                  itemId: v.pipe(v.string(), v.uuid()),
                  fields: v.pipe(
                    v.array(
                      v.pipe(
                        v.string(),
                        v.maxLength(60),
                        v.regex(/^[a-zA-Z0-9]+(?:\.[a-zA-Z0-9]+)*$/u),
                      ),
                    ),
                    v.minLength(1),
                    v.maxLength(20),
                  ),
                  moreFieldCount: v.optional(
                    v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(1000)),
                  ),
                }),
              ),
              v.maxLength(100),
            ),
          ),
          partialItemCount: v.optional(
            v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(10_000)),
          ),
          syncFailure: v.optional(
            v.strictObject({
              at: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
              code: errorCode,
              check: v.optional(v.pipe(v.string(), v.maxLength(40), v.regex(/^[a-z-]+$/))),
            }),
          ),
        }),
      ),
      v.maxLength(100),
    ),
  }),
]);
export function parseSetupReply(input: unknown): SetupReply {
  return v.parse(replySchema, input) as SetupReply;
}
