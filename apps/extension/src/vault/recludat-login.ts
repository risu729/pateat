import {
  equalBytes,
  fromBase64Url,
  sha256,
  toBase64Url,
  type BridgedGetRequest,
} from "@risu729/recludat-provider/webauthn";
import {
  accountPolicy,
  canonicalJson,
  getItemEligibility,
  LOGIN_OPERATION_MS,
  type LocalSettings,
  type SettingsSnapshot,
  type VaultCatalog,
} from "@pateat/contracts";
import { reviewBlockedItems } from "../connections/policy";
import { createRegexRunner, type RegexRunner } from "../crypto/regex";
import { matchLoginUris } from "../crypto/uri-candidates";
import {
  RemoteReadError,
  type LoginFieldPage,
  type LoginFieldRequest,
  type LoginFieldScope,
  type LoginFieldSource,
  type PageUsernameSource,
} from "../login/vault";
import type { PasskeyPageRequest } from "../passkeys/runtime";
import { needsRelatedOrigins } from "../passkeys/related-origins";
import type { PasskeyVault } from "../passkeys/vault";
import type { MetadataProvider } from "../settings";
import { serialRegexRunner } from "./recludat";
import type { AdmittedCatalog } from "./recludat-catalog";
import {
  createRecludatConnectionSet,
  type RecludatRegistration,
  type RecludatSetContext,
} from "./recludat-connections";
import { passkeyMatches } from "./recludat-passkeys";
import type { RecludatHost } from "./recludat-session";
import { createRecludatSso } from "./recludat-sso";
import type { LiveUriMatcher } from "./site-candidates";

/** How old the metadata may be that a login reads its page with (ADR 0093). A login that
 * waits, for a CAPTCHA for example, thus learns of a revocation or a removed item. */
export const HELD_MS = 30_000;

type CatalogConnection = VaultCatalog["connections"][number];

export type RecludatLaunch = {
  /** False while locked, signed out or waiting for the first settings sync. */
  ready: boolean;
  /** Every registered connection of the launch, also one the settings turn off. */
  connections: readonly RecludatRegistration[];
};

/** Gives each read its turn. The vault answers one request at a time and is read anew for each,
 * so the reads of several tabs would only wait inside each other's time. While both wait, one
 * with `first` and one without take turns, so neither waits for all of the other. A read that
 * `cancel` ends before its turn never starts. */
function createTurns() {
  type Turn = { first: boolean; start(): void };
  const waiting: Turn[] = [];
  let busy = false;
  let lastFirst = false;
  const next = () => {
    const due = waiting.findIndex(({ first }) => first !== lastFirst);
    const [turn] = waiting.splice(Math.max(due, 0), 1);
    busy = turn !== undefined;
    if (!turn) return;
    lastFirst = turn.first;
    turn.start();
  };
  return async <T>(
    read: () => Promise<T>,
    { first = false, cancel }: { first?: boolean; cancel?: AbortSignal | undefined } = {},
  ): Promise<T> => {
    cancel?.throwIfAborted();
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const turn: Turn = { first, start: resolve };
    const leave = () => {
      const index = waiting.indexOf(turn);
      // Its turn may have come in the same moment, and is then given on below.
      if (index < 0) return;
      waiting.splice(index, 1);
      reject(cancel?.reason);
    };
    waiting.push(turn);
    if (!busy) next();
    cancel?.addEventListener("abort", leave, { once: true });
    try {
      await promise;
    } finally {
      cancel?.removeEventListener("abort", leave);
    }
    try {
      cancel?.throwIfAborted();
      return await read();
    } finally {
      next();
    }
  };
}

/** Runs `read` for at most as long as a login's operation is valid. What it leaves running at
 * its end is cancelled, so it cannot hold up the reads after it. */
async function limited<T>(read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const limit = new AbortController();
  const expired = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    expired.reject(new RemoteReadError(true));
    limit.abort();
  }, LOGIN_OPERATION_MS);
  try {
    return await Promise.race([expired.promise, read(limit.signal)]);
  } finally {
    clearTimeout(timer);
    limit.abort();
  }
}

/** Callers that arrive before a read starts share it. Nobody is given a read that had
 * started before they asked, as a connection may have been revoked since. `turn` says when
 * a read starts. */
function shareNext<T>(turn: (read: () => Promise<T>) => Promise<T>, read: () => Promise<T>) {
  let next: Promise<T> | undefined;
  return () =>
    (next ??= turn(() => {
      next = undefined;
      return read();
    }));
}

/**
 * What the ordinary login runtime needs from the managed vault: the settings store's
 * `catalog`, the page matcher `uris`, the value source `fields`, `usernames` for the
 * accounts compared with a page, `passkeys` for the passkey runtime, and `sso` for a sign-in
 * with an identity provider. The runtimes then
 * choose the account by the same rules and saved site defaults as with a local vault,
 * and stop when they do not name one. Every registered connection takes part, so one
 * that cannot be read stops the choice instead of leaving a false sole match.
 *
 * The host supplies authenticated connections. Nothing here decides how it
 * authenticates. Only the managed build creates this source.
 */
export function createRecludatLogin({
  hosts,
  launch,
  settings,
  regex = createRegexRunner(),
  nowMs = Date.now,
}: {
  hosts: readonly RecludatHost[];
  launch(): Promise<RecludatLaunch>;
  /** The stored settings, read without this source's catalog and without waiting for it. */
  settings(): Promise<LocalSettings>;
  regex?: RegexRunner;
  nowMs?: () => number;
}) {
  const set = createRecludatConnectionSet(hosts);
  const runner = serialRegexRunner(regex);
  // A read's time starts with its turn. Before, the reads of about eight tabs used it up while
  // they waited, and each that ran out dropped the catalog the others were made from.
  const inTurn = createTurns();
  /** The metadata the last `catalog` answer was made from. */
  const held = new Map<string, AdmittedCatalog>();
  /** When those reads began, for `heldCatalog`. */
  const heldSince = new Map<string, number>();
  /** The items that answer held back for a review, by connection. */
  const blocked = new Map<string, readonly string[]>();
  const reads = new Map(
    hosts.map(({ connectionId }) => [
      connectionId,
      // A login that has its values checks the metadata once more, and a one-time code among them
      // grows old meanwhile.
      shareNext<AdmittedCatalog>(
        (read) => inTurn(read, { first: true }),
        async () => {
          try {
            const began = nowMs();
            const source = await limited(async (signal) => {
              const { ready, connections } = await launch();
              if (!ready) throw new Error("unavailable");
              return set.metadata(connections, connectionId, signal);
            });
            held.set(connectionId, source);
            heldSince.set(connectionId, began);
            return source;
          } catch (error) {
            held.delete(connectionId);
            throw error;
          }
        },
      ),
    ]),
  );

  async function entry(
    snapshot: SettingsSnapshot,
    { connectionId, server, userId }: RecludatHost,
    read: () => Promise<AdmittedCatalog> = reads.get(connectionId)!,
  ): Promise<CatalogConnection> {
    // The account stays named, so a failed read counts against the choice of an account.
    const closed: CatalogConnection = {
      id: connectionId,
      label: connectionId,
      provider: "bitwarden",
      server,
      lockedUserId: userId,
      state: "unavailable",
      groups: [],
      items: [],
    };
    const use = accountPolicy(snapshot.settings, { provider: "bitwarden", server, userId });
    if (!use.ok || !use.policy?.enabled) return closed;
    try {
      const { catalog } = await read();
      const connection = catalog.connections[0]!;
      const review = reviewBlockedItems(snapshot, connection);
      blocked.set(connectionId, review.blocked);
      return {
        ...connection,
        quarantinedItemIds: review.blocked,
        ...(review.stale.length ? { staleItemIds: review.stale } : {}),
        state: review.blocked.length ? "review-required" : "ready",
      };
    } catch {
      return closed;
    }
  }

  const catalog = async (snapshot: SettingsSnapshot): Promise<VaultCatalog> => ({
    connections: await Promise.all(hosts.map((host) => entry(snapshot, host))),
  });

  /** `catalog` from the last answers, without asking the hosts again. `undefined` when one is
   * missing, older than `HELD_MS` or read before `since`, or the launch may read none. For
   * checks that release nothing themselves. */
  async function heldCatalog(
    snapshot: SettingsSnapshot,
    since = 0,
  ): Promise<VaultCatalog | undefined> {
    const { ready, connections } = await launch();
    if (!ready) return undefined;
    const known = await Promise.all(
      hosts.map((host) =>
        entry(snapshot, host, async () => {
          const { connectionId } = host;
          const source = held.get(connectionId);
          // A session drops its catalog after any failed answer, which may be a revocation.
          const live = set.reader(connections, connectionId)?.held();
          if (
            !source ||
            live?.snapshotId !== source.snapshot.snapshotId ||
            nowMs() - heldSince.get(connectionId)! >= HELD_MS ||
            heldSince.get(connectionId)! < since
          )
            throw new Error("unavailable");
          return source;
        }),
      ),
    );
    return known.some(({ state }) => state === "unavailable") ? undefined : { connections: known };
  }

  const uris: LiveUriMatcher = async (connectionId, targetUrl) => {
    const source = held.get(connectionId);
    if (!source) return undefined;
    const { logins, uriContext, snapshot } = source;
    const rules = new Map(logins.map((item) => [item.id, item.uris]));
    return matchLoginUris(snapshot, targetUrl, uriContext, rules, runner);
  };

  /** Checks every read against the live launch, settings and page. */
  function pageBackend<Page extends Omit<LoginFieldPage, "attemptId">>(
    scope: { page(): Page | undefined },
    read: readonly Pick<CatalogConnection, "id" | "quarantinedItemIds">[],
    attemptOf: (page: Page) => RecludatSetContext["attempt"],
  ) {
    const quarantined = new Map(
      read.map(({ id, quarantinedItemIds = [] }) => [id, quarantinedItemIds]),
    );
    return set.backend({
      regex: runner,
      nowMs,
      async current() {
        const [{ ready, connections }, live] = await Promise.all([launch(), settings()]);
        // Read the page last, so nothing awaited can outdate it.
        const page = scope.page();
        if (!page) throw new Error("unavailable");
        return {
          ready,
          incognito: page.incognito,
          attempt: attemptOf(page),
          tabId: page.document.tabId,
          frameId: page.document.frameId,
          documentId: page.document.documentId,
          topDocumentId: page.topDocumentId,
          url: page.url,
          topUrl: page.topUrl,
          destination: page.document.origin,
          settings: live,
          // A login or a page after it has its account already, a comparison of usernames
          // chooses none here, and the passkey runtime hands on a request of such a site
          // before it asks for one.
          askEveryTime: false,
          connections: connections.map((registered) => ({
            ...registered,
            quarantinedItemIds: [...(quarantined.get(registered.connectionId) ?? [])],
          })),
        };
      },
    });
  }

  // A read without the page it is for gets nothing. A running login's step, a fill of a page
  // after the login and a card's fill name theirs.
  async function readField(
    request: LoginFieldRequest,
    scope: LoginFieldScope | undefined,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    const { account, connection } = request;
    const { snapshotId } = connection;
    if (!scope || !snapshotId) throw new Error("unavailable");
    // An item without this value, or whose settings exclude it, has none to give. That is
    // an answer, as with the local vault, and not a read that failed.
    const own = { connections: [connection] };
    const { connectionId, itemId } = account;
    const use = getItemEligibility(await settings(), own, connectionId, itemId);
    if (!use.eligible) throw new Error("unavailable");
    const field = use.item.fields.find(({ id }) => id === request.fieldId);
    const target = use.item.fields.find(({ id }) => id === field?.linkedFieldId) ?? field;
    if (!field || !target || target.empty) return undefined;
    if (![field, target].every(({ id }) => use.fieldIds.includes(id))) return undefined;
    if (scope.detail)
      return pageBackend(scope, [connection], () => null).detailField(request, signal);
    const backend = pageBackend(scope, [connection], (page) => ({
      id: page.attemptId,
      connectionId,
      itemId,
      snapshotId,
    }));
    const value = await backend.loginField(request, { signal });
    if (value === undefined) throw new Error("unavailable");
    return value;
  }

  // Every failure is a `RemoteReadError`, also one of the settings. The runtime takes any
  // other error for the local vault's and goes on without comparing the username. `first` is
  // for a passkey request, which has a limited time for all of its reads.
  async function remote<T>(
    read: (signal: AbortSignal) => Promise<T>,
    cancel?: AbortSignal,
    first = false,
  ): Promise<T> {
    try {
      return await inTurn(
        () => limited((limit) => read(cancel ? AbortSignal.any([limit, cancel]) : limit)),
        { first, cancel },
      );
    } catch (error) {
      throw error instanceof RemoteReadError ? error : new RemoteReadError(false);
    }
  }
  /**
   * Reads for a page (`pageBackend`), and reads anew when that failed while the settings
   * changed, as any saved or synced change ends such a read. The new read starts over with the
   * current settings, so it gives nothing they no longer allow. Each one needs another change,
   * and all of them share the time of one.
   */
  async function underSettings<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
    for (;;) {
      // eslint-disable-next-line no-await-in-loop -- one read after the other
      const before = canonicalJson(await settings());
      try {
        // eslint-disable-next-line no-await-in-loop
        return await read();
      } catch (error) {
        // eslint-disable-next-line no-await-in-loop
        if (canonicalJson(await settings()) === before || signal.aborted) throw error;
      }
    }
  }
  const fields: LoginFieldSource = (request, scope) =>
    remote((signal) => underSettings(signal, () => readField(request, scope, signal)));
  const usernames: PageUsernameSource = (accounts, scope) =>
    remote((signal) => {
      const read = accounts.map(({ connection }) => connection);
      return underSettings(signal, () =>
        pageBackend(scope, read, () => null).pageUsernames(accounts, signal),
      );
    });

  /** The page of a passkey request, which is always a tab's top document, until it ends. */
  const requestScope = (page: PasskeyPageRequest, signal: AbortSignal) => ({
    page: () =>
      signal.aborted
        ? undefined
        : {
            document: { ...page.document, frameId: 0 },
            topDocumentId: page.document.documentId,
            url: page.url,
            topUrl: page.url,
            incognito: page.incognito,
          },
  });
  const passkeys = {
    remote: true,
    async find(connectionId, rpId) {
      const source = held.get(connectionId);
      return source && passkeyMatches(source, rpId);
    },
    async rpIds({ connectionId, itemId }) {
      const item = held.get(connectionId)?.logins.find(({ id }) => id === itemId);
      return item && [...new Set(item.credentials.map(({ rpId }) => rpId))];
    },
    usernames: (connection, itemIds, cancel, page) =>
      remote(
        async (signal) => {
          const asked = itemIds.map((itemId) => ({ connection, itemId }));
          const backend = pageBackend(requestScope(page, signal), [connection], () => null);
          const names = await backend.pageUsernames(asked, signal, page.rpId);
          return Object.fromEntries(itemIds.map((id, index) => [id, names[index] ?? null]));
        },
        cancel,
        true,
      ),
    /**
     * Recludat signs for the request itself, after the same choice. Its reply is used only
     * for the very data the passkey runtime asked to sign.
     */
    sign: (candidate, authenticatorData, clientDataHash, cancel, page) =>
      remote(
        async (signal) => {
          const { connectionId, itemId, snapshotId, credentialId } = candidate;
          const { documentId } = page.document;
          // Without a login the backend also holds the choice to the saved site default.
          const attempt = page.login ? { id: documentId, connectionId, itemId, snapshotId } : null;
          const read = hosts.map(({ connectionId: id }) => ({
            id,
            quarantinedItemIds: [...(blocked.get(id) ?? [])],
          }));
          const backend = pageBackend(requestScope(page, signal), read, () => attempt);
          const found = await backend.candidates(
            {
              kind: "assertion",
              // The backend and Recludat each check it as the page sent it.
              request: page.request as BridgedGetRequest,
              userActivation: page.userActivation,
              // The runtime admits such an RP ID only when its RP lists the page.
              relatedRpId: needsRelatedOrigins(page.document.origin, page.rpId)
                ? page.rpId
                : undefined,
            },
            signal,
            true,
          );
          const choice = found.kind === "ready" ? found.preferred : undefined;
          if (choice?.connectionId !== connectionId || choice.id !== itemId)
            throw new Error("unavailable");
          const reply = await backend.use(choice, signal);
          if (reply.kind !== "assertion" || reply.credentialId !== credentialId)
            throw new Error("unavailable");
          const clientData = fromBase64Url(reply.clientDataJSON);
          const signature = fromBase64Url(reply.signature);
          if (
            !clientData ||
            !signature ||
            reply.authenticatorData !== toBase64Url(authenticatorData) ||
            !equalBytes(await sha256(clientData), clientDataHash)
          )
            throw new Error("unavailable");
          return signature;
        },
        cancel,
        true,
      ),
  } satisfies PasskeyVault;

  const sso = createRecludatSso({
    async open({ id, snapshotId, userId }) {
      const { ready, connections } = await launch();
      const source = held.get(id);
      if (
        !ready ||
        source?.snapshot.snapshotId !== snapshotId ||
        source?.snapshot.userId !== userId
      )
        return undefined;
      const client = set.reader(connections, id);
      return source && client && { source, client };
    },
    read: remote,
  });

  return {
    metadata: { catalog } satisfies MetadataProvider,
    heldCatalog,
    uris,
    fields,
    usernames,
    passkeys,
    sso,
    /** Whether the last `catalog` answer was made from this snapshot of the connection. */
    snapshotCurrent: (connectionId: string, snapshotId: string) =>
      held.get(connectionId)?.snapshot.snapshotId === snapshotId,
    close() {
      held.clear();
      blocked.clear();
      set.close();
    },
  };
}
