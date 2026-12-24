import * as v from "valibot";
import {
  type BitwardenResult,
  type LocalFieldMetadata,
  type LocalFieldReference,
  type LocalFieldValue,
  type LocalCryptoSession,
  type PreparedBitwardenAccount,
  type LocalVaultMetadata,
} from "@risu729/recludat-provider";
import {
  ARGON2ID_JOB_BUDGET_MS,
  boundedMessage,
  commandSchema,
  CRYPTO_FAILURE_CHECKS,
  CRYPTO_PORT,
  derivesArgon2id,
  JOB_BUDGET_MS,
  lifecycleSchema,
  progressSchema,
  replySchema,
  sessionSchema,
  type CryptoFailureCheck,
  type CustomDigests,
  type LoginUsernames,
  type HostOperation,
  type PasskeyRpIds,
  type UriCandidates,
  type HostSessionRef,
  type HostUnlock,
  type PartialItem,
  type UnusableItem,
} from "./wire";
import type { SsoSourceInput, SsoCandidateInput, SsoMethods, SsoCandidates } from "./sso-wire";
import type { PasskeyMatches, PasskeySignRequest, PasskeySignature } from "./passkey";
import { newId } from "@pateat/contracts/ids";
import { resultCodes, unique, validHostResult, type OpenedHostSession } from "./host-result";
export type { OpenedHostSession } from "./host-result";

type Listener<T extends unknown[]> = {
  addListener(listener: (...args: T) => void): void;
  removeListener(listener: (...args: T) => void): void;
};
export interface CryptoHostPort {
  name: string;
  sender?: {
    id?: string;
    url?: string;
    documentId?: string;
    tab?: unknown;
    frameId?: number;
    nativeApplication?: string;
  };
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: Listener<[unknown]>;
  onDisconnect: Listener<[]>;
}
export interface CryptoHostDependencies {
  extensionId: string;
  offscreenUrl: string;
  getContexts(): Promise<{ documentId?: string; documentUrl?: string }[]>;
  createDocument(): Promise<void>;
  closeDocument(): Promise<void>;
  onConnect: Listener<[CryptoHostPort]>;
  randomId?: () => string;
  nowMs?: () => number;
  timeoutMs?: number;
  /** An Argon2id derivation's budget in place of `timeoutMs`. */
  argon2idTimeoutMs?: number;
  /** Only the probe build supplies deterministic metadata-only barriers. */
  checkpoint?: (stage: "before-dispatch" | "after-result") => Promise<void>;
  /** Probe-only shortened operation budget; bootstrap always retains its own budget. */
  requestTimeoutMs?: () => number | undefined;
}
const fail = (
  code:
    | "invalid-request"
    | "crypto-failed"
    | "crypto-locked"
    | "account-mismatch"
    | "cancelled"
    | "timeout"
    | "resource-limit",
): BitwardenResult<never> => ({ ok: false, error: { code } });

const detailSchemas = {
  check: v.picklist(CRYPTO_FAILURE_CHECKS),
  item: v.pipe(v.string(), v.uuid()),
  revised: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
} as const;
/**
 * Which check refused which received item, kept for the diagnostic log. Each of a check
 * code, an item ID and a revision date passes only in its own valid shape; anything else is
 * dropped.
 */
function decryptDetail(error: object): {
  check?: CryptoFailureCheck;
  item?: string;
  revised?: number;
} {
  const detail: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(detailSchemas)) {
    const value = (error as Record<string, unknown>)[key];
    if (value !== undefined && v.is(schema, value)) detail[key] = value;
  }
  return detail;
}

/** A connection's live session plus the candidate a sync opens before retiring it. */
const MAX_SESSIONS_PER_CONNECTION = 2;
/** Opens and password derivations share this turn lane; session IDs are UUIDs, never this. */
const KDF_LANE = "kdf";

/** Background-internal API. Neither the options page nor content scripts get these operations. */
export function createCryptoHost(deps: CryptoHostDependencies) {
  const random = deps.randomId ?? newId;
  const generation = random();
  const timeoutMs = deps.timeoutMs ?? JOB_BUDGET_MS;
  const argon2idTimeoutMs = deps.argon2idTimeoutMs ?? ARGON2ID_JOB_BUDGET_MS;
  const now = deps.nowMs ?? Date.now;
  let disposed = false;
  let ready = false;
  let boundPort: CryptoHostPort | undefined;
  let creation: Promise<void> | undefined;
  let nativeBootstrap = false;
  let hello: (() => void) | undefined;
  let rejectHello: (() => void) | undefined;
  const sessions = new Map<string, HostSessionRef>();
  const closing = new Set<string>();
  /** Per session, settled once every job admitted for it so far has finished. */
  const turns = new Map<string, Promise<void>>();
  const pending = new Map<
    string,
    {
      connectionId: string;
      operation: HostOperation;
      lane: string | undefined;
      budget: number;
      deadline: number;
      dispatched: boolean;
      resolve(result: BitwardenResult<unknown>): void;
      timer: ReturnType<typeof setTimeout>;
      cleanup(): void;
    }
  >();
  function finish(id: string, result: BitwardenResult<unknown>) {
    const job = pending.get(id);
    if (!job) return;
    pending.delete(id);
    clearTimeout(job.timer);
    job.cleanup();
    job.resolve(result);
  }
  function cancelMessage(requestId: string, operation: HostOperation) {
    return {
      version: 1,
      type: "crypto.cancel",
      generation,
      requestId,
      ...("session" in operation ? { session: operation.session } : {}),
    };
  }
  function cancelOwned(requestId: string, code: "crypto-locked" | "timeout") {
    const job = pending.get(requestId);
    if (!job) return;
    if ("session" in job.operation) sessions.delete(job.operation.session.sessionId);
    finish(requestId, fail(code));
    try {
      boundPort?.postMessage(cancelMessage(requestId, job.operation));
    } catch {
      if (boundPort) invalidate(boundPort);
    }
  }
  /** Fails an open whose result the host refuses and retires the session its Worker holds. */
  function refuseOpen(requestId: string, operation: HostOperation) {
    finish(requestId, fail("crypto-failed"));
    try {
      boundPort?.postMessage(cancelMessage(requestId, operation));
    } catch {
      if (boundPort) invalidate(boundPort);
    }
  }
  function terminateRef(session: HostSessionRef) {
    try {
      boundPort?.postMessage(cancelMessage(random(), { kind: "lock", session }));
    } catch {
      if (boundPort) invalidate(boundPort);
    }
  }
  function invalidate(port: CryptoHostPort) {
    if (boundPort !== port) return;
    boundPort = undefined;
    ready = false;
    sessions.clear();
    rejectHello?.();
    // Finish deletes pending jobs; process the IDs present when invalidation starts.
    for (const id of [...pending.keys()]) finish(id, fail("crypto-failed"));
  }
  async function connect(port: CryptoHostPort) {
    const sender = port.sender;
    const connectingCreation = creation;
    if (
      disposed ||
      port.name !== CRYPTO_PORT ||
      !connectingCreation ||
      !sender ||
      sender.id !== deps.extensionId ||
      sender.url !== deps.offscreenUrl ||
      sender.tab !== undefined ||
      sender.frameId !== undefined ||
      sender.nativeApplication !== undefined ||
      boundPort
    ) {
      port.disconnect();
      return;
    }
    const contexts = await deps.getContexts().catch(() => []);
    const context = contexts[0];
    if (
      disposed ||
      boundPort ||
      creation !== connectingCreation ||
      contexts.length !== 1 ||
      context?.documentUrl !== deps.offscreenUrl ||
      typeof context.documentId !== "string" ||
      context.documentId.length === 0 ||
      context.documentId.length > 256 ||
      (sender.documentId !== undefined && sender.documentId !== context.documentId)
    ) {
      port.disconnect();
      return;
    }
    // Chrome's non-tab Port sender can omit documentId. The native singleton
    // context ID is opaque (observed as 32 hex characters), not a UUID. Its exact
    // fresh URL plus browser-reported sender identity binds this Port; a provided
    // sender documentId must still match, rather than being ignored.
    boundPort = port;
    port.onDisconnect.addListener(() => invalidate(port));
    port.onMessage.addListener((message) => {
      if (boundPort !== port || disposed || !boundedMessage(message)) return;
      const lifecycle = v.safeParse(lifecycleSchema, message);
      if (lifecycle.success) {
        if (lifecycle.output.type === "crypto.hello")
          port.postMessage({ version: 1, type: "crypto.reset", generation });
        else if (lifecycle.output.generation === generation) {
          ready = true;
          hello?.();
        }
        return;
      }
      if (!ready) return;
      const progress = v.safeParse(progressSchema, message);
      if (progress.success && progress.output.generation === generation) {
        const job = pending.get(progress.output.requestId);
        if (job?.connectionId === progress.output.connectionId) job.dispatched = true;
        return;
      }
      const parsed = v.safeParse(replySchema, message);
      if (!parsed.success || parsed.output.generation !== generation) return;
      const job = pending.get(parsed.output.requestId);
      if (!job || job.connectionId !== parsed.output.connectionId) return;
      if (now() >= job.deadline) {
        cancelOwned(parsed.output.requestId, "timeout");
        return;
      }
      const result = parsed.output.result;
      if (!result || typeof result !== "object" || !("ok" in result)) {
        finish(parsed.output.requestId, fail("crypto-failed"));
        return;
      }
      if (
        result.ok === false &&
        "error" in result &&
        result.error &&
        typeof result.error === "object" &&
        "code" in result.error &&
        resultCodes.has(String(result.error.code))
      ) {
        if (
          (result.error.code === "crypto-locked" ||
            result.error.code === "timeout" ||
            result.error.code === "crypto-failed") &&
          "session" in job.operation
        ) {
          const sessionId = job.operation.session.sessionId;
          sessions.delete(sessionId);
          for (const [id, other] of pending)
            if (
              id !== parsed.output.requestId &&
              "session" in other.operation &&
              other.operation.session.sessionId === sessionId
            )
              cancelOwned(id, "crypto-locked");
          port.postMessage(cancelMessage(parsed.output.requestId, job.operation));
        }
        finish(parsed.output.requestId, {
          ok: false,
          error: {
            code: result.error.code,
            ...(result.error.code === "crypto-failed" ? decryptDetail(result.error) : {}),
          },
        } as BitwardenResult<never>);
        return;
      }
      if (result.ok !== true || !("data" in result)) {
        finish(parsed.output.requestId, fail("crypto-failed"));
        return;
      }
      if (!validHostResult(job.connectionId, job.operation, result.data, generation)) {
        if (job.operation.kind === "open") refuseOpen(parsed.output.requestId, job.operation);
        else cancelOwned(parsed.output.requestId, "crypto-locked");
        return;
      }
      if (
        "session" in job.operation &&
        job.operation.kind !== "lock" &&
        !validSession(job.operation.session)
      ) {
        finish(parsed.output.requestId, fail("crypto-locked"));
        return;
      }
      void (async () => {
        if (job.operation.kind !== "lock" && job.operation.kind !== "close")
          await deps.checkpoint?.("after-result");
        if (boundPort !== port || !pending.has(parsed.output.requestId)) return;
        if (now() >= job.deadline) {
          cancelOwned(parsed.output.requestId, "timeout");
          return;
        }
        if (
          "session" in job.operation &&
          job.operation.kind !== "lock" &&
          !validSession(job.operation.session)
        ) {
          finish(parsed.output.requestId, fail("crypto-locked"));
          return;
        }
        if (job.operation.kind === "open") {
          const opened = result.data as OpenedHostSession;
          sessions.set(opened.session.sessionId, structuredClone(opened.session));
        }
        finish(parsed.output.requestId, { ok: true, data: result.data });
      })().catch(() => {
        if (!pending.has(parsed.output.requestId)) return;
        if (job.operation.kind === "open") refuseOpen(parsed.output.requestId, job.operation);
        else finish(parsed.output.requestId, fail("crypto-failed"));
      });
    });
    // Connect can race the initial hello; this secret-free reset is idempotent.
    port.postMessage({ version: 1, type: "crypto.reset", generation });
  }
  const onConnect = (port: CryptoHostPort) => {
    if (port.name !== CRYPTO_PORT) return;
    void connect(port);
  };
  deps.onConnect.addListener(onConnect);
  async function ensure() {
    if (disposed) throw new Error();
    if (ready && boundPort) return;
    if (creation) return creation;
    // Native document creation cannot be cancelled. Quarantine a timed-out bootstrap
    // until its API call settles, rather than letting it race a replacement document.
    if (nativeBootstrap) throw new Error();
    nativeBootstrap = true;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const bounded = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        active = false;
        rejectHello?.();
        reject(new Error());
      }, timeoutMs);
    });
    const bootstrap = (async () => {
      if (
        timeoutMs < 1 ||
        timeoutMs > JOB_BUDGET_MS ||
        !Number.isInteger(timeoutMs) ||
        !v.safeParse(v.pipe(v.string(), v.uuid()), generation).success
      )
        throw new Error();
      // A new service worker never adopts an old offscreen session or its in-flight jobs.
      const contexts = await deps.getContexts();
      if (!active || disposed) throw new Error();
      if (contexts.length) await deps.closeDocument();
      if (!active || disposed) throw new Error();
      const { promise: wait, resolve, reject } = Promise.withResolvers<void>();
      hello = resolve;
      rejectHello = () => reject(new Error());
      // Prevent an unhandled rejected handshake if native document creation fails.
      void wait.catch(() => {});
      await deps.createDocument();
      if (!active || disposed) throw new Error();
      await wait;
    })().finally(() => {
      nativeBootstrap = false;
    });
    creation = Promise.race([bootstrap, bounded]);
    try {
      await creation;
    } catch (error) {
      active = false;
      if (boundPort) {
        const old = boundPort;
        invalidate(old);
        old.disconnect();
      }
      throw error;
    } finally {
      active = false;
      clearTimeout(timer!);
      hello = undefined;
      rejectHello = undefined;
      creation = undefined;
    }
  }
  /**
   * Whether another session for this connection would exceed its share. The number of
   * connections is not capped; the options page warns past Bitwarden's 5 accounts.
   */
  function sessionLimitReached(connectionId: string) {
    return (
      sessions
        .values()
        .filter((ref) => ref.connectionId === connectionId)
        .toArray().length >= MAX_SESSIONS_PER_CONNECTION
    );
  }
  function validSession(input: HostSessionRef): boolean {
    const parsed = v.safeParse(sessionSchema, input);
    if (!parsed.success || parsed.output.brokerGeneration !== generation) return false;
    const owned = sessions.get(parsed.output.sessionId);
    return (
      !!owned &&
      Object.entries(owned).every(
        ([key, value]) => parsed.output[key as keyof HostSessionRef] === value,
      )
    );
  }
  async function request<T>(
    connectionId: string,
    operation: HostOperation,
    signal?: AbortSignal,
  ): Promise<BitwardenResult<T>> {
    if (disposed) return fail("crypto-locked");
    if (closing.has(connectionId) && operation.kind !== "close") return fail("crypto-locked");
    if (signal?.aborted) return fail("cancelled");
    let command: {
      version: number;
      type: string;
      generation: string;
      requestId: string;
      connectionId: string;
      operation: HostOperation;
    };
    try {
      command = structuredClone({
        version: 1,
        type: "crypto.command",
        generation,
        requestId: random(),
        connectionId,
        operation,
      });
    } catch {
      return fail("invalid-request");
    }
    if (
      !boundedMessage(command) ||
      !v.safeParse(commandSchema, command).success ||
      pending.has(command.requestId)
    )
      return fail("invalid-request");
    operation = command.operation;
    const argon2id = derivesArgon2id(operation);
    const budget = deps.requestTimeoutMs?.() ?? (argon2id ? argon2idTimeoutMs : timeoutMs);
    if (
      !Number.isInteger(budget) ||
      budget < 1 ||
      budget > (argon2id ? ARGON2ID_JOB_BUDGET_MS : JOB_BUDGET_MS)
    )
      return fail("invalid-request");
    if (
      (operation.kind === "custom-digest" || operation.kind === "login-usernames") &&
      !unique(operation.itemIds)
    )
      return fail("invalid-request");
    if (
      operation.kind === "open" &&
      operation.prepared?.binding?.profile?.connectionId !== connectionId
    )
      return fail("account-mismatch");
    if ("session" in operation && operation.kind !== "lock" && !validSession(operation.session))
      return fail("crypto-locked");
    if (
      operation.kind === "sso-candidates" &&
      !unique(operation.candidates.map((item) => item.itemId))
    )
      return fail("invalid-request");
    const destructive = operation.kind === "lock" || operation.kind === "close";
    if (
      pending.size >= (destructive ? 16 : 8) ||
      (operation.kind === "open" && sessionLimitReached(connectionId))
    )
      return fail("resource-limit");
    // A session's Worker runs one job at a time, so a job for a busy session waits for its
    // turn here instead of being refused as `resource-limit`, as when a passkey is signed
    // while a login matches the page's URI. Opens and password derivations each run a KDF
    // in a new Worker, so they share one lane and likewise wait for each other.
    const lane =
      operation.kind === "open" || operation.kind === "derive-auth"
        ? KDF_LANE
        : "session" in operation && !destructive
          ? operation.session.sessionId
          : undefined;
    const before = lane ? turns.get(lane) : undefined;
    // A job may wait as long as the slowest job ahead of it may run, so one waiting behind an
    // Argon2id derivation is not refused before that derivation's own budget runs out.
    const waitBudget = before
      ? Math.max(
          budget,
          ...pending
            .values()
            .filter((job) => job.lane === lane)
            .map((job) => job.budget),
        )
      : budget;
    let ended: (() => void) | undefined;
    // While it waits for its turn the job has reached no Worker, so cancelling it leaves the
    // session alone.
    let waiting = before !== undefined;
    if (lane) {
      const { promise, resolve } = Promise.withResolvers<void>();
      ended = resolve;
      const turn = Promise.all([before, promise]).then(() => undefined);
      turns.set(lane, turn);
      void turn.then(() => turns.get(lane) === turn && turns.delete(lane));
    }
    return new Promise<BitwardenResult<T>>((resolve) => {
      const cancel = (code: "cancelled" | "timeout") => {
        if (!pending.has(command.requestId)) return;
        // A job that times out still waiting for its turn never ran, so the caller may retry
        // it as it would a refused one.
        if (waiting) {
          finish(command.requestId, fail(code === "timeout" ? "resource-limit" : code));
          return;
        }
        // Invalidate the session immediately; the supervisor terminates its Worker before ACK.
        if ("session" in operation) sessions.delete(operation.session.sessionId);
        finish(command.requestId, fail(code));
        const port = boundPort;
        try {
          port?.postMessage(cancelMessage(command.requestId, operation));
        } catch {
          if (port) invalidate(port);
        }
      };
      const aborted = () => cancel("cancelled");
      const timer = setTimeout(() => cancel("timeout"), waitBudget);
      pending.set(command.requestId, {
        connectionId,
        operation,
        lane,
        budget,
        deadline: now() + budget,
        dispatched: false,
        timer,
        resolve: (result) => {
          ended?.();
          resolve(result as BitwardenResult<T>);
        },
        cleanup: () => signal?.removeEventListener("abort", aborted),
      });
      signal?.addEventListener("abort", aborted, { once: true });
      void (async () => {
        await ensure();
        if (!destructive) await deps.checkpoint?.("before-dispatch");
        await before;
        waiting = false;
        const job = pending.get(command.requestId);
        if (!job) return;
        // A job that waited for its turn gets its own full budget once it reaches the Worker,
        // so time spent waiting never shortens the run and times out the session.
        if (before) {
          clearTimeout(job.timer);
          job.timer = setTimeout(() => cancel("timeout"), budget);
          job.deadline = now() + budget;
        }
        if (signal?.aborted || disposed || !boundPort || !ready) {
          finish(command.requestId, fail(signal?.aborted ? "cancelled" : "crypto-locked"));
          return;
        }
        if (
          "session" in operation &&
          operation.kind !== "lock" &&
          !validSession(operation.session)
        ) {
          finish(command.requestId, fail("crypto-locked"));
          return;
        }
        // Sessions may have opened while this open waited for its turn.
        if (operation.kind === "open" && sessionLimitReached(connectionId)) {
          finish(command.requestId, fail("resource-limit"));
          return;
        }
        boundPort.postMessage(command);
      })().catch(() => finish(command.requestId, fail("crypto-failed")));
    });
  }
  return {
    generation,
    deriveAuthentication(
      input: {
        connectionId: string;
        email: string;
        password: string;
        prelogin: { mode: "legacy" | "password"; response: unknown };
      },
      signal?: AbortSignal,
    ) {
      return request<{ connectionId: string; masterPasswordHash: string }>(
        input.connectionId,
        { kind: "derive-auth", input },
        signal,
      );
    },
    open(
      input: {
        connectionId: string;
        prepared: PreparedBitwardenAccount;
        snapshotId: string;
        unlock: HostUnlock;
      },
      signal?: AbortSignal,
    ) {
      return request<OpenedHostSession>(
        input.connectionId,
        {
          kind: "open",
          prepared: input.prepared,
          snapshotId: input.snapshotId,
          unlock: input.unlock,
        },
        signal,
      );
    },
    decryptCipher(session: HostSessionRef, itemId: string, signal?: AbortSignal) {
      return request<unknown>(session.connectionId, { kind: "decrypt", session, itemId }, signal);
    },
    verifyReceivedCiphers(session: HostSessionRef, signal?: AbortSignal) {
      return request<{
        verifiedCipherCount: number;
        unusableItems: UnusableItem[];
        partialItems: PartialItem[];
      }>(session.connectionId, { kind: "verify-received-ciphers", session }, signal);
    },
    exportUnlockMaterial(session: HostSessionRef, signal?: AbortSignal) {
      return request<{ userKey: string; metadata: LocalCryptoSession["metadata"] }>(
        session.connectionId,
        { kind: "export-unlock", session },
        signal,
      );
    },
    /** Whether a master password belongs to the session's account; checked offline. */
    verifyMasterPassword(session: HostSessionRef, password: string, signal?: AbortSignal) {
      return request<{ matches: boolean }>(
        session.connectionId,
        { kind: "verify-password", session, password },
        signal,
      );
    },
    listFields(session: HostSessionRef, itemId: string, signal?: AbortSignal) {
      return request<readonly LocalFieldMetadata[]>(
        session.connectionId,
        { kind: "list", session, itemId },
        signal,
      );
    },
    catalog(session: HostSessionRef, signal?: AbortSignal) {
      return request<LocalVaultMetadata>(
        session.connectionId,
        { kind: "catalog", session },
        signal,
      );
    },
    resolveField(
      session: HostSessionRef,
      ref: LocalFieldReference,
      grant: { allowedFieldIds: readonly string[]; nowMs?: number; code?: true },
      signal?: AbortSignal,
    ) {
      return request<LocalFieldValue>(
        session.connectionId,
        { kind: "resolve", session, ref, ...grant },
        signal,
      );
    },
    /** Provider candidates for one target URL; no URI strings, values or grants leave the Worker. */
    matchUris(session: HostSessionRef, targetUrl: string, signal?: AbortSignal) {
      return request<UriCandidates>(
        session.connectionId,
        { kind: "match-uris", session, targetUrl },
        signal,
      );
    },
    /** Per item, a digest of its decrypted custom fields keyed inside the offscreen
     * document: two sessions' digests show only whether the fields are equal. */
    customFieldDigests(session: HostSessionRef, itemIds: readonly string[], signal?: AbortSignal) {
      return request<CustomDigests>(
        session.connectionId,
        { kind: "custom-digest", session, itemIds: [...itemIds] },
        signal,
      );
    },
    /** Values remain in the Worker; username proofs are ephemeral local comparisons only. */
    ssoMethods(session: HostSessionRef, input: SsoSourceInput, signal?: AbortSignal) {
      return request<SsoMethods>(
        session.connectionId,
        { kind: "sso-methods", session, ...input },
        signal,
      );
    },
    ssoCandidates(session: HostSessionRef, input: SsoCandidateInput, signal?: AbortSignal) {
      return request<SsoCandidates>(
        session.connectionId,
        { kind: "sso-candidates", session, ...input },
        signal,
      );
    },
    /** The login usernames the Worker kept for these items when it verified the snapshot. */
    loginUsernames(session: HostSessionRef, itemIds: readonly string[], signal?: AbortSignal) {
      return request<LoginUsernames>(
        session.connectionId,
        { kind: "login-usernames", session, itemIds: [...itemIds] },
        signal,
      );
    },
    /** Secret-free metadata for every live login item whose stored passkey has this RP ID. */
    findPasskeys(session: HostSessionRef, rpId: string, signal?: AbortSignal) {
      return request<PasskeyMatches>(
        session.connectionId,
        { kind: "passkey-find", session, rpId },
        signal,
      );
    },
    /** The RP IDs of one live login item's stored passkeys, each once (ADR 0084). */
    passkeyRpIds(session: HostSessionRef, itemId: string, signal?: AbortSignal) {
      return request<PasskeyRpIds>(
        session.connectionId,
        { kind: "passkey-rp-ids", session, itemId },
        signal,
      );
    },
    /** A DER signature from the item's stored key; the key never leaves the Worker. */
    signPasskey(
      session: HostSessionRef,
      input: { itemId: string } & PasskeySignRequest,
      signal?: AbortSignal,
    ) {
      return request<PasskeySignature>(
        session.connectionId,
        {
          kind: "passkey-sign",
          session,
          itemId: input.itemId,
          credentialId: input.credentialId,
          rpId: input.rpId,
          authenticatorData: input.authenticatorData,
          clientDataHash: input.clientDataHash,
        },
        signal,
      );
    },
    /** Whether this host still holds the session: false once a lock, timeout,
     * cancellation, Worker failure or lost offscreen document has ended it. */
    isOpen(session: HostSessionRef): boolean {
      return validSession(session);
    },
    async lock(session: HostSessionRef) {
      if (!validSession(session)) return fail("crypto-locked");
      terminateRef(session);
      sessions.delete(session.sessionId);
      for (const [id, job] of pending)
        if (
          "session" in job.operation &&
          job.operation.session.sessionId === session.sessionId &&
          job.operation.kind !== "lock"
        )
          cancelOwned(id, "crypto-locked");
      return request(session.connectionId, { kind: "lock", session });
    },
    async closeConnection(connectionId: string) {
      if (closing.has(connectionId)) return fail("crypto-locked");
      closing.add(connectionId);
      for (const [id, ref] of sessions)
        if (ref.connectionId === connectionId) {
          terminateRef(ref);
          sessions.delete(id);
        }
      for (const [id, job] of pending)
        if (job.connectionId === connectionId) cancelOwned(id, "crypto-locked");
      try {
        return await request(connectionId, { kind: "close" });
      } finally {
        closing.delete(connectionId);
      }
    },
    status() {
      return {
        generation,
        ready,
        pending: pending.size,
        dispatched: [...pending.values()].filter((job) => job.dispatched).length,
        sessions: sessions.size,
        offscreenDocumentBound: !!boundPort,
      };
    },
    async dispose() {
      disposed = true;
      ready = false;
      sessions.clear();
      deps.onConnect.removeListener(onConnect);
      if (boundPort) {
        const port = boundPort;
        invalidate(port);
        port.disconnect();
      }
      await deps.closeDocument().catch(() => {});
    },
  };
}
export type CryptoHost = ReturnType<typeof createCryptoHost>;
