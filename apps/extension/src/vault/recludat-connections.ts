import * as v from "valibot";
import { accountPolicy } from "@pateat/contracts";
import {
  createRecludatAttempt,
  type RecludatClient,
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

const registrationSchema = v.strictObject({ ...accountSchema.entries, keyGeneration: v.string() });
/** One registered connection of the launch, as the host reports it now. */
export type RecludatRegistration = v.InferOutput<typeof registrationSchema>;

const roster = v.strictObject({
  askEveryTime: v.boolean(),
  connections: v.array(
    v.strictObject({
      ...registrationSchema.entries,
      quarantinedItemIds: quarantinedItemIdsSchema,
    }),
  ),
});

/** The host reports the whole launch roster, including disabled connections.
 * Quarantine belongs to a connection, even when item IDs coincide. */
export type RecludatSetContext = Omit<RecludatContext, "quarantinedItemIds"> &
  v.InferOutput<typeof roster>;

type Client = ReturnType<typeof openRecludatSession>["client"];

/** How long a cancelled read holds the next scan, for the host to report the cancellation. */
export const CANCELLED_READ_MS = 1_000;

/** Settles with `read`, or a moment after its caller cancels it if the host never answers. */
function released(read: Promise<unknown>, signal: AbortSignal | undefined): Promise<void> {
  const over = Promise.withResolvers<void>();
  let grace: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    grace = setTimeout(over.resolve, CANCELLED_READ_MS);
  };
  const settle = () => {
    signal?.removeEventListener("abort", stop);
    clearTimeout(grace);
    over.resolve();
  };
  if (signal?.aborted) stop();
  else signal?.addEventListener("abort", stop, { once: true });
  read.then(settle, settle);
  return over.promise;
}

/** A session keeps only its newest scan, so two overlapping ones would refuse the older
 * caller. Scan in turn instead. The failure of a cancelled read would also retire the scan
 * after it, so that one waits for the failure, though not for a host that never answers. */
function inTurn(client: Client) {
  let last: Promise<unknown> = Promise.resolve();
  function exchange<T>(read: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
    const over = released(read, signal);
    const wait = () => {
      last = Promise.all([last, over]);
    };
    signal?.addEventListener("abort", wait, { once: true });
    void over.then(() => signal?.removeEventListener("abort", wait));
    return read;
  }
  return {
    ...client,
    /** The catalog that an exchange may name. Waits as a scan does: a scan that runs may bring
     * a newer one, and an exchange refused for the older one would fail that scan too. */
    async known(signal: AbortSignal | undefined) {
      await last;
      signal?.throwIfAborted();
      return client.held();
    },
    catalog(signal: AbortSignal | undefined) {
      const before = last;
      const turn = before.then(() => client.catalog(signal));
      const over = released(turn, signal);
      last = before.then(() => over);
      return turn;
    },
    field: (...args) => exchange(client.field(...args), args[4]),
    usernames: (...args) => exchange(client.usernames(...args), args[2]),
    assertion: (...args) => exchange(client.assertion(...args), args[3]),
  } satisfies RecludatClient & { known(signal?: AbortSignal): Promise<unknown> };
}

/** One trusted launch. A new roster or enrollment needs a fresh set. Hosts
 * own authentication and revocation, as for a single registered session. */
export function createRecludatConnectionSet(hosts: readonly RecludatHost[]) {
  const sessions = new Map(
    hosts.map((host) => {
      const session = openRecludatSession(host);
      return [session.account.connectionId, { ...session, client: inTurn(session.client) }];
    }),
  );
  if (sessions.size !== hosts.length) throw new Error("Duplicate managed connection");
  const lifetime = new AbortController();

  function close() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    for (const session of sessions.values()) session.close();
  }

  function sameRegistrations(entries: readonly RecludatRegistration[]) {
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

  // Once any caller observes a different roster, restoring it cannot revive
  // old choices.
  function checkRoster(entries: readonly RecludatRegistration[]) {
    lifetime.signal.throwIfAborted();
    if (sameRegistrations(entries)) return;
    close();
    throw new Error("unavailable");
  }

  return {
    /** One connection's fresh metadata, for settings and the choice of an account. It
     * grants nothing: a value still needs a backend with a live document. */
    async metadata(
      registered: readonly RecludatRegistration[],
      connectionId: string,
      signal?: AbortSignal,
    ) {
      checkRoster(registered);
      const session = sessions.get(connectionId);
      if (!session) throw new Error("unavailable");
      const raw = await session.client.catalog(signal);
      return admitCatalog(raw, session.account, { attempt: null, quarantinedItemIds: [] });
    },
    /** One connection's reader for an SSO sign-in's comparisons, which have no page. Each read
     * still names the exact catalog it belongs to, which the host checks again. */
    reader(registered: readonly RecludatRegistration[], connectionId: string) {
      checkRoster(registered);
      return sessions.get(connectionId)?.client;
    },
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
          // Check enrollment before the document or policy.
          checkRoster(fresh?.connections);
          const { connections, askEveryTime, ...context } = fresh;
          if ("quarantinedItemIds" in context) throw new Error("unavailable");
          const ctx = admitContext({ ...context, quarantinedItemIds: [] });
          const registered = v.parse(roster, { connections, askEveryTime });
          return { ...ctx, ...registered };
        },
        async scan(ctx, signal, forExchange = false) {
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
          // An exchange names the catalog that its choice came from, and the host answers
          // only while that is still the vault's. Asking the host the same before and after
          // would each time read the whole vault from the provider once more.
          const sole = enabled.length === 1 ? enabled[0] : undefined;
          const exchanged = forExchange ? (ctx.attempt ?? sole)?.connectionId : undefined;
          const results = await Promise.all(
            readers.map(async ({ entry, client }) => {
              const known = entry.connectionId === exchanged && (await client.known(signal));
              const raw = known || (await client.catalog(signal));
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
            exchanged,
            async confirm(cancel, all = false) {
              const asked = readers.filter(({ entry }) => all || entry.connectionId !== exchanged);
              await Promise.all(asked.map(({ client }) => client.catalog(cancel)));
            },
          };
        },
      });
    },
    close,
  };
}
