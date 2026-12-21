import * as v from "valibot";
import {
  BITWARDEN_DECRYPT_CHECKS,
  derivesAuthenticationWithArgon2id,
  maxTargetUrlLength,
  type BitwardenResult,
  type LocalFieldReference,
  type PreparedBitwardenAccount,
} from "@risu729/recludat-provider";

import {
  ssoSourceInputSchema,
  ssoCandidateInputSchema,
  type SsoSourceInput,
  type SsoCandidateInput,
} from "./sso-wire";

export const CRYPTO_PORT = "pateat.crypto-host.v1";
/**
 * The checks a `crypto-failed` reply may name: the library's strict decryption checks, and
 * `worker-exception` for a command that threw in the crypto Worker.
 */
export const CRYPTO_FAILURE_CHECKS = [...BITWARDEN_DECRYPT_CHECKS, "worker-exception"] as const;
export type CryptoFailureCheck = (typeof CRYPTO_FAILURE_CHECKS)[number];
export const OFFSCREEN_PATH = "/crypto-offscreen.html";
export const MAX_MESSAGE_BYTES = 32 * 1024 * 1024;
/** How long a job may run in its Worker. */
export const JOB_BUDGET_MS = 30_000;
/**
 * An Argon2id derivation's budget. Bitwarden allows up to 10 iterations and 1024 MiB, which
 * took about 25 s in Node, so a slower device needs more than `JOB_BUDGET_MS`.
 */
export const ARGON2ID_JOB_BUDGET_MS = 60_000;
const id = v.pipe(v.string(), v.minLength(1), v.maxLength(128));
const uuid = v.pipe(v.string(), v.uuid());
/**
 * A received item strict decryption refused, which the session leaves out (ADR 0006): its
 * ID, the check that refused it and its server revision date, none of them secret.
 */
export const unusableItemSchema = v.strictObject({
  itemId: uuid,
  check: v.optional(v.picklist(BITWARDEN_DECRYPT_CHECKS)),
  revised: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
});
export type UnusableItem = v.InferOutput<typeof unusableItemSchema>;
/**
 * A received item used without the fields that did not decrypt (ADR 0006): its ID and
 * those fields' paths, such as `login.password` or `fields.2.value`, none of them secret.
 */
export const partialItemSchema = v.strictObject({
  itemId: uuid,
  fields: v.pipe(
    v.array(v.pipe(v.string(), v.maxLength(60), v.regex(/^[a-zA-Z0-9]+(?:\.[a-zA-Z0-9]+)*$/u))),
    v.minLength(1),
    v.maxLength(1_000),
  ),
});
export type PartialItem = v.InferOutput<typeof partialItemSchema>;
const base64Url = (minimum: number, maximum: number) =>
  v.pipe(v.string(), v.minLength(minimum), v.maxLength(maximum), v.regex(/^[A-Za-z0-9_-]+$/u));
const rpId = v.pipe(v.string(), v.minLength(1), v.maxLength(253));
export const sessionSchema = v.strictObject({
  brokerGeneration: uuid,
  connectionId: id,
  userId: uuid,
  sessionId: uuid,
  snapshotId: uuid,
});
export type HostSessionRef = v.InferOutput<typeof sessionSchema>;
export type HostUnlock =
  | { kind: "password"; password: string }
  | { kind: "decrypted-key"; userKey: string };
export type HostOperation =
  | { kind: "derive-auth"; input: unknown }
  | { kind: "open"; prepared: PreparedBitwardenAccount; snapshotId: string; unlock: HostUnlock }
  | { kind: "decrypt" | "list"; session: HostSessionRef; itemId: string }
  | { kind: "verify-received-ciphers" | "export-unlock" | "catalog"; session: HostSessionRef }
  | {
      kind: "resolve";
      session: HostSessionRef;
      ref: LocalFieldReference;
      allowedFieldIds: readonly string[];
      nowMs?: number;
      code?: true;
    }
  | { kind: "match-uris"; session: HostSessionRef; targetUrl: string }
  | { kind: "verify-password"; session: HostSessionRef; password: string }
  | { kind: "custom-digest"; session: HostSessionRef; itemIds: readonly string[] }
  | ({ kind: "sso-methods"; session: HostSessionRef } & SsoSourceInput)
  | ({ kind: "sso-candidates"; session: HostSessionRef } & SsoCandidateInput)
  | { kind: "login-usernames"; session: HostSessionRef; itemIds: readonly string[] }
  | { kind: "passkey-find"; session: HostSessionRef; rpId: string }
  | { kind: "passkey-rp-ids"; session: HostSessionRef; itemId: string }
  | {
      kind: "passkey-sign";
      session: HostSessionRef;
      itemId: string;
      credentialId: string;
      rpId: string;
      authenticatorData: string;
      clientDataHash: string;
    }
  | { kind: "lock"; session: HostSessionRef }
  | { kind: "close" };
/** How many items one `login-usernames` request may name (ADR 0080). */
export const LOGIN_USERNAMES_PER_REQUEST = 2_000;

export const commandSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("crypto.command"),
  generation: uuid,
  requestId: uuid,
  connectionId: id,
  operation: v.variant("kind", [
    v.strictObject({ kind: v.literal("derive-auth"), input: v.unknown() }),
    v.strictObject({
      kind: v.literal("open"),
      prepared: v.unknown(),
      snapshotId: uuid,
      unlock: v.variant("kind", [
        v.strictObject({
          kind: v.literal("password"),
          password: v.pipe(v.string(), v.minLength(1)),
        }),
        v.strictObject({
          kind: v.literal("decrypted-key"),
          userKey: v.pipe(v.string(), v.minLength(1), v.maxLength(1_048_576)),
        }),
      ]),
    }),
    v.strictObject({ kind: v.picklist(["decrypt", "list"]), session: sessionSchema, itemId: uuid }),
    v.strictObject({
      kind: v.picklist(["verify-received-ciphers", "export-unlock", "catalog"]),
      session: sessionSchema,
    }),
    v.strictObject({
      kind: v.literal("resolve"),
      session: sessionSchema,
      ref: v.strictObject({
        connectionId: id,
        userId: uuid,
        itemId: uuid,
        snapshotId: uuid,
        fieldId: id,
      }),
      allowedFieldIds: v.pipe(v.array(id), v.maxLength(2_000)),
      nowMs: v.optional(
        v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(Number.MAX_SAFE_INTEGER)),
      ),
      code: v.optional(v.literal(true)),
    }),
    v.strictObject({
      kind: v.literal("verify-password"),
      session: sessionSchema,
      password: v.pipe(v.string(), v.minLength(1)),
    }),
    v.strictObject({
      kind: v.literal("match-uris"),
      session: sessionSchema,
      targetUrl: v.pipe(v.string(), v.minLength(1), v.maxLength(maxTargetUrlLength)),
    }),
    v.strictObject({
      kind: v.literal("custom-digest"),
      session: sessionSchema,
      itemIds: v.pipe(v.array(uuid), v.maxLength(2_000)),
      // 32 bytes. Only the offscreen document sets it; the background never holds the key.
      key: v.optional(base64Url(43, 43)),
    }),
    v.strictObject({
      kind: v.literal("login-usernames"),
      session: sessionSchema,
      itemIds: v.pipe(v.array(uuid), v.maxLength(LOGIN_USERNAMES_PER_REQUEST)),
    }),
    v.strictObject({
      kind: v.literal("sso-methods"),
      session: sessionSchema,
      ...ssoSourceInputSchema.entries,
      key: v.optional(base64Url(43, 43)),
    }),
    v.strictObject({
      kind: v.literal("sso-candidates"),
      session: sessionSchema,
      ...ssoCandidateInputSchema.entries,
      key: v.optional(base64Url(43, 43)),
    }),
    v.strictObject({ kind: v.literal("passkey-find"), session: sessionSchema, rpId }),
    v.strictObject({ kind: v.literal("passkey-rp-ids"), session: sessionSchema, itemId: uuid }),
    v.strictObject({
      kind: v.literal("passkey-sign"),
      session: sessionSchema,
      itemId: uuid,
      credentialId: base64Url(1, 1366),
      rpId,
      // 37 and 32 bytes; the Worker decodes and checks them strictly.
      authenticatorData: base64Url(50, 50),
      clientDataHash: base64Url(43, 43),
    }),
    v.strictObject({ kind: v.literal("lock"), session: sessionSchema }),
    v.strictObject({ kind: v.literal("close") }),
  ]),
});
const passkeyBinding = {
  connectionId: id,
  userId: uuid,
  snapshotId: uuid,
  itemId: uuid,
  credentialId: base64Url(1, 1366),
};
/** Secret-free passkey metadata for the snapshot's live login items with one RP ID. */
export const passkeyMatchesSchema = v.strictObject({
  connectionId: id,
  userId: uuid,
  snapshotId: uuid,
  rpId,
  candidates: v.pipe(
    v.array(
      v.strictObject({
        ...passkeyBinding,
        rpId,
        userHandle: v.nullable(base64Url(1, 86)),
        discoverable: v.boolean(),
        counter: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(0xff_ff_ff_ff)),
        // 256 code points, each up to two UTF-16 units.
        userName: v.nullable(v.pipe(v.string(), v.minLength(1), v.maxLength(512))),
      }),
    ),
    v.maxLength(10_000),
  ),
  unavailableItemIds: v.pipe(v.array(uuid), v.maxLength(10_000)),
});
/** Per requested item, HMAC-SHA-256 of its decrypted custom fields under the offscreen
 * document's key, or `null` when the item is unknown or cannot be decrypted. Digests are
 * comparable only within one offscreen document and reveal only equality. */
export const customDigestsSchema = v.strictObject({
  digests: v.record(uuid, v.nullable(base64Url(43, 43))),
});
export type CustomDigests = v.InferOutput<typeof customDigestsSchema>;
/** Per requested item, the login username of a live login item in the open snapshot, or
 * `null` when it has none or is not one (ADR 0080). */
export const loginUsernamesSchema = v.strictObject({
  usernames: v.record(uuid, v.nullable(v.pipe(v.string(), v.maxLength(1024)))),
});
export type LoginUsernames = v.InferOutput<typeof loginUsernamesSchema>;
/**
 * The RP IDs of one live login item's stored passkeys, each once, for a related origins
 * check (ADR 0084): secret-free metadata, as `passkey-find` returns.
 */
export const passkeyRpIdsSchema = v.strictObject({
  connectionId: id,
  userId: uuid,
  snapshotId: uuid,
  itemId: uuid,
  rpIds: v.pipe(v.array(rpId), v.maxLength(100)),
});
export type PasskeyRpIds = v.InferOutput<typeof passkeyRpIdsSchema>;
/** One DER ECDSA P-256 signature (8 to 72 bytes) bound to the credential that made it. */
export const passkeySignatureSchema = v.strictObject({
  ...passkeyBinding,
  signature: base64Url(11, 96),
});
/** Candidate signal only: item and URI indices for one snapshot, never URI strings or values. */
export const uriCandidatesSchema = v.strictObject({
  connectionId: id,
  userId: uuid,
  snapshotId: uuid,
  targetOrigin: v.pipe(v.string(), v.minLength(1), v.maxLength(8192)),
  candidates: v.pipe(
    v.array(
      v.strictObject({
        itemId: uuid,
        matches: v.pipe(
          v.array(
            v.strictObject({
              uriIndex: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(999)),
              match: v.picklist([0, 1, 2, 3, 4]),
            }),
          ),
          v.minLength(1),
          v.maxLength(1000),
        ),
      }),
    ),
    v.maxLength(10_000),
  ),
  unavailableUris: v.pipe(
    v.array(
      v.strictObject({
        itemId: uuid,
        uriIndex: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(999)),
        reason: v.picklist([
          "unsupported-uri-match",
          "regex-unevaluated",
          "unsupported-uri-scheme",
          "invalid-uri",
          "default-match-unavailable",
          "equivalent-domains-unavailable",
        ]),
      }),
    ),
    v.maxLength(100_000),
  ),
  unavailableItemIds: v.pipe(v.array(uuid), v.maxLength(10_000)),
});
export type UriCandidates = v.InferOutput<typeof uriCandidatesSchema>;
export type HostCommand = v.InferOutput<typeof commandSchema>;

/** Whether a job derives a key with Argon2id and so gets `ARGON2ID_JOB_BUDGET_MS`. */
export function derivesArgon2id(operation: HostOperation | HostCommand["operation"]): boolean {
  if (operation.kind === "derive-auth") return derivesAuthenticationWithArgon2id(operation.input);
  // The Worker checks a master password with the account's own KDF, which the operation
  // does not name, so it gets the longer budget either way.
  if (operation.kind === "verify-password") return true;
  // An open with a retained key runs no KDF.
  if (operation.kind !== "open" || operation.unlock.kind !== "password") return false;
  const kdf: unknown = (operation.prepared as { kdf?: unknown } | null | undefined)?.kdf;
  return typeof kdf === "object" && kdf !== null && "argon2id" in kdf;
}
export const controlSchema = v.variant("type", [
  v.strictObject({ version: v.literal(1), type: v.literal("crypto.reset"), generation: uuid }),
  v.strictObject({
    version: v.literal(1),
    type: v.literal("crypto.cancel"),
    generation: uuid,
    requestId: uuid,
    session: v.optional(sessionSchema),
  }),
]);
export const lifecycleSchema = v.variant("type", [
  v.strictObject({ version: v.literal(1), type: v.literal("crypto.hello") }),
  v.strictObject({ version: v.literal(1), type: v.literal("crypto.ready"), generation: uuid }),
]);
export const replySchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("crypto.result"),
  generation: uuid,
  requestId: uuid,
  connectionId: id,
  result: v.unknown(),
});
export const progressSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("crypto.dispatched"),
  generation: uuid,
  requestId: uuid,
  connectionId: id,
});
export type HostReply = Omit<v.InferOutput<typeof replySchema>, "result"> & {
  result: BitwardenResult<unknown>;
};
export function boundedMessage(value: unknown): boolean {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_MESSAGE_BYTES;
  } catch {
    return false;
  }
}
