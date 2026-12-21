import * as v from "valibot";
import { accountPolicy } from "@pateat/contracts";
import {
  createRecludatAttempt,
  type RecludatContext,
  type RecludatAttemptOptions,
} from "./recludat";
import {
  accountSchema,
  admitCatalog,
  admitContext,
  quarantinedItemIdsSchema,
} from "./recludat-catalog";
import { openRecludatSession, type RecludatHost } from "./recludat-session";

const roster = v.strictObject({
  askEveryTime: v.boolean(),
  connections: v.array(
    v.strictObject({
      ...accountSchema.entries,
      keyGeneration: v.string(),
      quarantinedItemIds: quarantinedItemIdsSchema,
    }),
  ),
});

/** The host reports the whole launch roster, including disabled connections.
 * Quarantine belongs to a connection, even when item IDs coincide. */
export type RecludatSetContext = Omit<RecludatContext, "quarantinedItemIds"> &
  v.InferOutput<typeof roster>;

/** One trusted launch. A new roster or enrollment needs a fresh set. Hosts
 * own authentication and revocation, as for a single registered session. */
export function createRecludatConnectionSet(hosts: readonly RecludatHost[]) {
  const sessions = new Map(
    hosts.map((host) => {
      const session = openRecludatSession(host);
      return [session.account.connectionId, session];
    }),
  );
  if (sessions.size !== hosts.length) throw new Error("Duplicate managed connection");
  const lifetime = new AbortController();

  function close() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    for (const session of sessions.values()) session.close();
  }

  function sameRegistrations(entries: RecludatSetContext["connections"]) {
    if (!Array.isArray(entries) || entries.length !== sessions.size) return false;
    const seen = new Set<string>();
    for (const entry of entries) {
      const session = sessions.get(entry?.connectionId);
      if (
        !session ||
        seen.has(entry.connectionId) ||
        session.account.server !== entry.server ||
        session.account.userId !== entry.userId ||
        session.keyGeneration !== entry.keyGeneration
      )
        return false;
      seen.add(entry.connectionId);
    }
    return true;
  }

  return {
    backend({ current, ...options }: RecludatAttemptOptions<RecludatSetContext>) {
      return createRecludatAttempt({
        ...options,
        mode: "set",
        connection: (id) => sessions.get(id),
        choice: ({ connectionId, id, label }) => Object.freeze({ connectionId, id, label }),
        async current() {
          lifetime.signal.throwIfAborted();
          const fresh = await current();
          lifetime.signal.throwIfAborted();
          // Check enrollment before the document or policy. Once any attempt
          // observes a different roster, restoring it cannot revive old choices.
          if (!sameRegistrations(fresh?.connections)) {
            close();
            throw new Error("unavailable");
          }
          const { connections, askEveryTime, ...context } = fresh;
          if ("quarantinedItemIds" in context) throw new Error("unavailable");
          const ctx = admitContext({ ...context, quarantinedItemIds: [] });
          const registered = v.parse(roster, { connections, askEveryTime });
          return { ...ctx, ...registered };
        },
        async scan(ctx, signal) {
          const enabled = ctx.connections.filter(({ server, userId }) => {
            const resolved = accountPolicy(ctx.settings, { provider: "bitwarden", server, userId });
            if (!resolved.ok) throw new Error("unavailable");
            return resolved.policy?.enabled;
          });
          if (
            ctx.attempt &&
            !enabled.some((entry) => entry.connectionId === ctx.attempt?.connectionId)
          )
            throw new Error("unavailable");

          // All enabled sessions participate even when one login already owns
          // the attempt. Only its own catalog must match the attempt snapshot.
          const readers = enabled.map((entry) => ({
            entry,
            client: sessions.get(entry.connectionId)!.client,
          }));
          const results = await Promise.all(
            readers.map(async ({ entry, client }) => {
              const raw = await client.catalog(signal);
              const validity = client.catalogSignal(raw);
              const source = admitCatalog(raw, entry, {
                ...ctx,
                attempt: ctx.attempt?.connectionId === entry.connectionId ? ctx.attempt : null,
                quarantinedItemIds: entry.quarantinedItemIds,
              });
              return { source, validity };
            }),
          );
          // The session aborts its exact catalog's signal on any replacement,
          // failure or close, even if another attempt observes it first.
          return {
            sources: results.map(({ source }) => source),
            signal: AbortSignal.any([
              lifetime.signal,
              ...(signal ? [signal] : []),
              ...results.map(({ validity }) => validity),
            ]),
            async confirm(cancel) {
              await Promise.all(readers.map(({ client }) => client.catalog(cancel)));
            },
          };
        },
      });
    },
    close,
  };
}
