import * as v from "valibot";
import {
  createRecludatBackend,
  type RecludatAttemptOptions,
  type RecludatCatalog,
  type RecludatClient,
  type RecludatSnapshot,
} from "./recludat";
import { accountSchema, catalogSchema, type RecludatAccount } from "./recludat-catalog";

// Both generations in registered Recludat scans are lowercase random UUIDs.
const generation = v.pipe(
  v.string(),
  v.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u),
);
const revisionSchema = v.strictObject({
  keyGeneration: generation,
  snapshotId: generation,
  content: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/u)),
});
export type RecludatRevision = Readonly<v.InferOutput<typeof revisionSchema>>;
const scanSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("unchanged"), revision: revisionSchema }),
  v.strictObject({ kind: v.literal("catalog"), revision: revisionSchema, catalog: catalogSchema }),
]);

type Selection = Pick<RecludatClient, "field" | "usernames" | "assertion">;
export type RecludatHost = RecludatAccount & {
  keyGeneration: string;
  /** The authenticated host finishes every page before returning a scan result. */
  scan(previous: RecludatRevision | null, signal?: AbortSignal): Promise<unknown>;
  /** A fresh exchange bound to this revision, with a final revocation check. */
  selection(revision: RecludatRevision): Selection;
};

/** One trusted extension launch and one authenticated connection. Each attempt
 * has its own document checks and choices. Only the complete metadata is shared. */
export function createRecludatSession(host: RecludatHost) {
  const { account, client, close } = openRecludatSession(host);
  return {
    backend(options: RecludatAttemptOptions) {
      return createRecludatBackend({ ...options, ...account, client });
    },
    close,
  };
}

/** Internal to the managed adapters. Only the host can supply a registered reader. */
export function openRecludatSession({ scan, selection, keyGeneration, ...binding }: RecludatHost) {
  const account = v.parse(accountSchema, binding);
  v.parse(generation, keyGeneration);
  const lifetime = new AbortController();
  let latest = 0;
  let committed = 0;
  let held:
    | { revision: RecludatRevision; catalog: RecludatCatalog; validity: AbortController }
    | undefined;

  function discard() {
    // A scan already in flight must not revive a failed or closed session.
    committed = ++latest;
    const old = held;
    held = undefined;
    old?.validity.abort();
  }

  function admit(raw: unknown) {
    const result = v.parse(scanSchema, structuredClone(raw));
    const { revision } = result;
    if (revision.keyGeneration !== keyGeneration) throw new Error("unavailable");
    if (result.kind === "unchanged") {
      if (
        !held ||
        held.revision.snapshotId !== revision.snapshotId ||
        held.revision.content !== revision.content
      )
        throw new Error("unavailable");
      return held;
    }
    const { catalog } = result;
    if (
      catalog.connectionId !== account.connectionId ||
      catalog.userId !== account.userId ||
      catalog.keyGeneration !== keyGeneration ||
      catalog.snapshotId !== revision.snapshotId ||
      held?.revision.snapshotId === revision.snapshotId
    )
      throw new Error("unavailable");
    return { revision, catalog, validity: new AbortController() };
  }

  async function refresh(signal?: AbortSignal) {
    const cancellation = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
    cancellation.throwIfAborted();
    const request = ++latest;
    const observed = committed;
    let next: ReturnType<typeof admit>;
    try {
      const raw = await scan(held ? { ...held.revision } : null, cancellation);
      next = admit(raw);
    } catch {
      // The host's failure may indicate revocation even if this caller also
      // cancelled. A pending scan could have checked just before revocation.
      if (observed === committed) discard();
      throw new Error("unavailable");
    }
    if (cancellation.aborted || request !== latest) {
      // Even a cancelled scan can tell us the current generation has changed.
      if (observed === committed && held && next !== held) discard();
      throw new Error("unavailable");
    }
    const old = held;
    committed = request;
    held = next;
    if (old !== next) old?.validity.abort();
    return next.catalog;
  }

  async function read(
    snapshot: RecludatSnapshot,
    signal: AbortSignal | undefined,
    send: (client: Selection) => Promise<unknown>,
  ) {
    const revision = held?.revision;
    if (
      !revision ||
      snapshot.connectionId !== account.connectionId ||
      snapshot.userId !== account.userId ||
      snapshot.keyGeneration !== keyGeneration ||
      snapshot.snapshotId !== revision.snapshotId
    )
      throw new Error("unavailable");
    const observed = committed;
    const current = () => held?.revision === revision && !signal?.aborted;
    try {
      const selected = selection({ ...revision });
      if (current()) {
        const answer = await send(selected);
        if (current()) return answer;
      }
    } catch {
      if (observed === committed) discard();
    }
    throw new Error("unavailable");
  }

  const client = {
    catalog: refresh,
    /** The last answer's catalog, without asking again. It may be of a vault that has changed
     * since, so it releases nothing: an exchange that names it fails then. */
    held: () => held?.catalog,
    catalogSignal(raw) {
      if (!held || held.catalog !== raw) throw new Error("unavailable");
      return held.validity.signal;
    },
    field(snapshot, id, slot, code, signal) {
      return read(snapshot, signal, (selected) =>
        selected.field({ ...snapshot }, id, slot, code, signal),
      );
    },
    usernames(snapshot, ids, signal) {
      return read(snapshot, signal, (selected) =>
        selected.usernames({ ...snapshot }, [...ids], signal),
      );
    },
    assertion(snapshot, id, input, signal) {
      return read(snapshot, signal, (selected) =>
        selected.assertion({ ...snapshot }, id, structuredClone(input), signal),
      );
    },
  } satisfies RecludatClient & { held(): unknown };
  return {
    account,
    keyGeneration,
    client,
    close() {
      lifetime.abort();
      discard();
    },
  };
}
