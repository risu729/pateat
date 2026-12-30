import { fromBase64Url, toBase64Url } from "@risu729/recludat-provider/webauthn";
import {
  connectionUse,
  getItemEligibility,
  isFieldExcluded,
  isSupportedSite,
  onlyChoicesSince,
  itemAsksForMasterPassword,
  siteDefaultConnection,
  type SettingsResponse,
  type SettingsChangeCause,
  type SettingsSnapshot,
  type VaultCatalog,
  type LocalSettings,
} from "@pateat/contracts";
import type { ConnectionRuntime } from "../connections/runtime";
import { RemoteReadError, type LoginUsernameSource } from "../login/vault";
import type { PasskeyMatches } from "../crypto/passkey";
import type { VaultResult } from "../vault/record";
import { needsRelatedOrigins, type RelatedOrigins } from "./related-origins";
import { rpIdsFor } from "./rp-id";
import type { PasskeyItem, PasskeyPageRequest, PasskeySource } from "./runtime";
import type { PasskeyCandidate, PasskeyCandidates } from "./select";

/** A stored vault passkey, bound to the snapshot and settings revision it was found in. */
export interface VaultPasskeyCandidate extends PasskeyCandidate {
  readonly connectionId: string;
  readonly userId: string;
  readonly snapshotId: string;
  readonly itemId: string;
  readonly settingsRevision: number;
}

type Settings = Extract<SettingsResponse, { ok: true }>;
export type PasskeyFinder = (
  connectionId: string,
  rpId: string,
) => Promise<VaultResult<PasskeyMatches> | undefined>;

/**
 * Passkeys an item's settings allow. An item with no fields at all, such as a passkey-only login,
 * is not refused for lacking fields; an item whose fields the owner excluded still is.
 */
export function passkeyEligible(
  settings: LocalSettings,
  catalog: VaultCatalog,
  connectionId: string,
  itemId: string,
) {
  const eligibility = getItemEligibility(settings, catalog, connectionId, itemId);
  if (eligibility.eligible) return true;
  // Reported only after the connection, item, exclusion and selection checks pass.
  if (eligibility.reason !== "fields-excluded") return false;
  const item = catalog.connections
    .find((entry) => entry.id === connectionId)
    ?.items.find((entry) => entry.id === itemId);
  return item?.fields.length === 0;
}

/**
 * ADR 0007 item selection input: every eligible stored passkey with this RP ID across enabled
 * connections, marked `preferred` when it is the origin's site default. Hostnames Pateat does not run on get
 * none; an exclusion rule only pauses automatic login (ADR 0062).
 * With `only`, just that item's passkeys, none preferred, complete when its connection answered
 * and the item was searched (ADR 0027). Callers must not pass a per-request signal to the finder:
 * host cancellation retires the whole session.
 */
export async function findVaultPasskeys(input: {
  saved: Settings;
  origin: string;
  rpId: string;
  find: PasskeyFinder;
  only?: PasskeyItem;
}): Promise<PasskeyCandidates<VaultPasskeyCandidate> | undefined> {
  const { settings, revision } = input.saved.snapshot;
  const { catalog } = input.saved;
  const { only } = input;
  // An exclusion rule pauses automatic login only; the person's own request still asks
  // in the chooser window (ADR 0062).
  if (!isSupportedSite(input.origin)) return undefined;
  const siteDefault = only
    ? undefined
    : settings.siteDefaults.find((entry) => entry.origin === input.origin);
  // A default naming a provider account resolves to its one local connection, as for logins.
  const preferredConnection = siteDefault ? siteDefaultConnection(siteDefault, catalog) : undefined;
  const preferred =
    siteDefault && preferredConnection?.ok
      ? { connectionId: preferredConnection.connectionId, itemId: siteDefault.itemId }
      : undefined;
  const candidates: VaultPasskeyCandidate[] = [];
  let complete = true;
  let defaultState: PasskeyCandidates["siteDefault"] = !siteDefault
    ? "unset"
    : preferred
      ? "not-searched"
      : "unresolved";
  // The item's own connection must answer; an unanswered one leaves the search incomplete.
  let answered = !only;
  for (const connection of catalog.connections) {
    if (only && connection.id !== only.connectionId) continue;
    // A paired device waits for its first settings sync before searching any vault.
    if (catalog.settingsSyncPending) {
      complete = false;
      continue;
    }
    const use = connectionUse(settings, catalog, connection.id);
    // Nor is one nobody is signed in to here (ADR 0023, amendment of 2026-12-24).
    if (use === "disabled" || connection.signedOut) continue;
    // Its synced exclusions may be meant for this account, or its account is unknown.
    if (use === "account-ambiguous" || use === "vault-unavailable") {
      complete = false;
      continue;
    }
    if (
      !connection.snapshotId ||
      (connection.state !== "ready" && connection.state !== "review-required")
    ) {
      complete = false;
      continue;
    }
    let result: VaultResult<PasskeyMatches> | undefined;
    try {
      // Sequential: each connection shares the bounded native host.
      // eslint-disable-next-line no-await-in-loop
      result = await input.find(connection.id, input.rpId);
    } catch {
      result = undefined;
    }
    // Settings and catalog describe one accepted snapshot; a different one needs reconciliation.
    if (
      !result?.ok ||
      result.data.connectionId !== connection.id ||
      (connection.userId !== undefined && result.data.userId !== connection.userId) ||
      result.data.snapshotId !== connection.snapshotId ||
      result.data.rpId !== input.rpId
    ) {
      complete = false;
      continue;
    }
    const eligible = (itemId: string) =>
      !connection.quarantinedItemIds?.includes(itemId) &&
      passkeyEligible(settings, catalog, connection.id, itemId);
    answered = true;
    if (
      result.data.unavailableItemIds.some(
        (itemId) => (!only || itemId === only.itemId) && eligible(itemId),
      )
    )
      complete = false;
    if (preferred?.connectionId === connection.id && eligible(preferred.itemId))
      defaultState = "searched";
    for (const entry of result.data.candidates) {
      if (!eligible(entry.itemId) || (only && entry.itemId !== only.itemId)) continue;
      const item = connection.items.find((candidate) => candidate.id === entry.itemId);
      candidates.push({
        connectionId: connection.id,
        userId: entry.userId,
        snapshotId: entry.snapshotId,
        itemId: entry.itemId,
        settingsRevision: revision,
        credentialId: entry.credentialId,
        rpId: entry.rpId,
        userHandle: entry.userHandle,
        discoverable: entry.discoverable,
        counter: entry.counter,
        preferred: preferred?.connectionId === connection.id && preferred.itemId === entry.itemId,
        ...(itemAsksForMasterPassword(settings, item, input.origin) ? { reprompt: true } : {}),
        display: {
          ...(item?.label ? { item: item.label } : {}),
          ...(entry.userName ? { userName: entry.userName } : {}),
          account: connection.label,
        },
      });
    }
  }
  return only
    ? { candidates, complete: complete && answered }
    : { candidates, complete, siteDefault: defaultState };
}

/**
 * The passkey facts of a login's item (ADR 0027): any usable passkey (a zero counter) for an
 * RP ID the origin may use, and whether one of them is discoverable. A search that could not
 * finish counts as no passkey for its RP ID, and is told by `incomplete`, so the `sent`
 * route, which only an item without any passkey takes, is not taken on it (ADR 0092,
 * delivery 8). With `related`, an RP ID of the item's own
 * passkeys that belongs to another site counts too when that RP lists the origin (WebAuthn
 * related origins, ADR 0084), as on `https://chatgpt.com` for a passkey of `openai.com`; it
 * is looked up only when the origin's own RP IDs gave no discoverable passkey.
 */
export async function itemPasskeyFacts(
  source: Pick<PasskeySource, "candidates" | "rpIds">,
  account: { origin: string } & PasskeyItem,
  related?: RelatedOrigins,
): Promise<{ passkey: boolean; discoverable: boolean; incomplete?: true }> {
  const facts: { passkey: boolean; discoverable: boolean; incomplete?: true } = {
    passkey: false,
    discoverable: false,
  };
  const item = { connectionId: account.connectionId, itemId: account.itemId };
  const search = async (rpId: string) => {
    // Never aborted: the vault source does not cancel host queries.
    const found = await source.candidates(account.origin, rpId, new AbortController().signal, item);
    if (!found?.complete) {
      facts.incomplete = true;
      return;
    }
    for (const candidate of found.candidates) {
      if (candidate.counter !== 0) continue;
      facts.passkey = true;
      if (candidate.discoverable && candidate.userHandle !== null) facts.discoverable = true;
    }
  };
  const own = rpIdsFor(account.origin);
  // Sequential: each query shares the bounded native host.
  // eslint-disable-next-line no-await-in-loop
  for (const rpId of own) await search(rpId);
  if (facts.discoverable || !related || !source.rpIds) return facts;
  const stored = await source.rpIds(item).catch(() => undefined);
  if (!stored) facts.incomplete = true;
  for (const rpId of stored ?? []) {
    if (own.includes(rpId) || !needsRelatedOrigins(account.origin, rpId)) continue;
    // eslint-disable-next-line no-await-in-loop
    const allowed = await related.allows(account.origin, rpId).catch(() => undefined);
    if (allowed === undefined) facts.incomplete = true;
    // eslint-disable-next-line no-await-in-loop
    else if (allowed) await search(rpId);
  }
  return facts;
}

/**
 * The items that hold a discoverable, usable passkey (a zero counter) for an RP ID the
 * origin may use, by the criterion of `itemPasskeyFacts`, from one search per RP ID across
 * every enabled connection (ADR 0034). An item a search could not reach, as in a locked
 * vault, counts as holding none. No secret value is read.
 */
export async function originPasskeyItems(
  source: Pick<PasskeySource<VaultPasskeyCandidate>, "candidates">,
  origin: string,
): Promise<PasskeyItem[]> {
  const items: PasskeyItem[] = [];
  for (const rpId of rpIdsFor(origin)) {
    // Sequential: each query shares the bounded native host. Never aborted: the vault source
    // does not cancel host queries.
    // eslint-disable-next-line no-await-in-loop
    const found = await source.candidates(origin, rpId, new AbortController().signal);
    // Passkeys found count even when another connection or item could not be searched; those
    // it could not count as holding none.
    if (!found) continue;
    for (const candidate of found.candidates) {
      if (candidate.counter !== 0 || !candidate.discoverable || candidate.userHandle === null)
        continue;
      if (
        !items.some(
          (item) =>
            item.connectionId === candidate.connectionId && item.itemId === candidate.itemId,
        )
      )
        items.push({ connectionId: candidate.connectionId, itemId: candidate.itemId });
    }
  }
  return items;
}

/** The unlocked vault of one registered connection, if it has a live handle. */
function vaultManagerFor(connections: Pick<ConnectionRuntime, "registry" | "vaultFor">) {
  return async (connectionId: string) => {
    const configuration = await connections.registry.get(connectionId);
    if (!configuration) return undefined;
    const { manager } = connections.vaultFor(configuration.profile);
    const handle = manager.status().handle;
    return handle ? { manager, handle } : undefined;
  };
}

/** Stored passkeys for one RP ID in one connection's unlocked vault; never unlocks it. */
export function createVaultPasskeyFinder(
  connections: Pick<ConnectionRuntime, "registry" | "vaultFor">,
): PasskeyFinder {
  const managerFor = vaultManagerFor(connections);
  return async (connectionId, rpId) => {
    const vault = await managerFor(connectionId);
    return vault?.manager.findPasskeys(vault.handle, rpId);
  };
}

/** Where passkeys are found and signed: this device's open vaults, or a managed browser's. */
export interface PasskeyVault extends Pick<
  PasskeySource<VaultPasskeyCandidate>,
  "rpIds" | "verifyMasterPassword" | "sign"
> {
  find: PasskeyFinder;
  /** Its reads can fail: then nothing is known, where a local vault has no value to give. */
  remote?: true;
  /** The login usernames of items of one connection, for a page's shown address. */
  usernames?(
    ...request: [...Parameters<LoginUsernameSource>, AbortSignal, PasskeyPageRequest]
  ): ReturnType<LoginUsernameSource>;
}

/** This device's vaults. Signing happens in the crypto Worker. */
function localPasskeyVault(
  connections: Pick<ConnectionRuntime, "registry" | "vaultFor">,
  usernames?: LoginUsernameSource,
): PasskeyVault {
  const managerFor = vaultManagerFor(connections);
  return {
    find: createVaultPasskeyFinder(connections),
    ...(usernames ? { usernames: (connection, ids) => usernames(connection, ids) } : {}),
    async rpIds(item) {
      const vault = await managerFor(item.connectionId);
      const listed = await vault?.manager.passkeyRpIds(vault.handle, item.itemId);
      return listed?.ok && listed.data.connectionId === item.connectionId
        ? listed.data.rpIds
        : undefined;
    },
    async verifyMasterPassword(candidate, password) {
      const vault = await managerFor(candidate.connectionId);
      // The account the candidate was found in must still be the open one.
      if (
        !vault ||
        vault.handle.snapshotId !== candidate.snapshotId ||
        vault.handle.userId !== candidate.userId
      )
        throw new Error("passkey-unavailable");
      const checked = await vault.manager.verifyMasterPassword(vault.handle, password);
      if (!checked.ok) throw new Error("passkey-unavailable");
      return checked.data.matches;
    },
    async sign(candidate, authenticatorData, clientDataHash) {
      const vault = await managerFor(candidate.connectionId);
      if (!vault) throw new Error("passkey-unavailable");
      const signed = await vault.manager.signPasskey(vault.handle, {
        itemId: candidate.itemId,
        credentialId: candidate.credentialId,
        rpId: candidate.rpId,
        authenticatorData: toBase64Url(authenticatorData),
        clientDataHash: toBase64Url(clientDataHash),
      });
      if (
        !signed.ok ||
        signed.data.connectionId !== candidate.connectionId ||
        signed.data.userId !== candidate.userId ||
        signed.data.snapshotId !== candidate.snapshotId ||
        signed.data.itemId !== candidate.itemId
      )
        throw new Error("passkey-unavailable");
      const signature = fromBase64Url(signed.data.signature);
      if (!signature) throw new Error("passkey-unavailable");
      return signature;
    },
  };
}

/** The passkeys of this device's vaults; `usernames` reads their items' login usernames. */
export function createVaultPasskeySource(
  connections: Pick<ConnectionRuntime, "settings" | "registry" | "vaultFor">,
  usernames?: LoginUsernameSource,
): PasskeySource<VaultPasskeyCandidate> {
  return createPasskeySource(connections.settings, localPasskeyVault(connections, usernames));
}

/**
 * Vault-backed passkey source. It signs only while the settings revision, snapshot and item
 * eligibility that produced the candidate still hold. It also reads the login usernames of
 * candidates' items that a page's shown address is compared with, where the vault gives
 * them (ADR 0028 amendment of 2026-11-17).
 */
export function createPasskeySource(
  settings: Pick<ConnectionRuntime["settings"], "read" | "handle">,
  vault: PasskeyVault,
  /**
   * The settings as they are now with the vault metadata a managed browser holds. A signature
   * or username of such a vault is asked for by its snapshot, and refused once the vault has
   * changed, so the checks around it need no read of their own (ADR 0093 amendment of
   * 2026-12-30).
   */
  held: Pick<ConnectionRuntime["settings"], "handle"> = settings,
): PasskeySource<VaultPasskeyCandidate> {
  const read = async (store: Pick<ConnectionRuntime["settings"], "handle"> = settings) => {
    const saved = await store.handle({ version: 1, type: "settings.get" });
    return saved.ok ? saved : undefined;
  };
  const current = (saved: Settings | undefined, candidate: VaultPasskeyCandidate) => {
    const connection = saved?.catalog.connections.find(
      (entry) => entry.id === candidate.connectionId,
    );
    return (
      saved !== undefined &&
      onlyChoicesSince(saved.snapshot, candidate.settingsRevision) &&
      connection?.snapshotId === candidate.snapshotId &&
      !connection.quarantinedItemIds?.includes(candidate.itemId) &&
      passkeyEligible(
        saved.snapshot.settings,
        saved.catalog,
        candidate.connectionId,
        candidate.itemId,
      )
    );
  };
  return {
    async candidates(origin, rpId, _signal, only) {
      // Every HTTPS page can ask. Reading the catalog restores each registered vault, so an
      // unsupported hostname, or settings with no enabled connection, stop at the metadata
      // read.
      const metadata = await settings.read().catch(() => undefined);
      if (!metadata || !isSupportedSite(origin)) return undefined;
      if (!metadata.settings.accountPolicies.some((entry) => entry.enabled))
        return { candidates: [], complete: true };
      const saved = await read();
      if (!saved) return undefined;
      return findVaultPasskeys({
        saved,
        origin,
        rpId,
        find: vault.find,
        ...(only ? { only } : {}),
      });
    },
    async loginUsernames(candidates, signal, page) {
      const names: (string | undefined)[] = candidates.map(() => undefined);
      if (!vault.usernames) return names;
      const saved = await read(held);
      if (vault.remote && !candidates.every((candidate) => current(saved, candidate)))
        throw new RemoteReadError(false);
      if (!saved) return names;
      const live = saved.snapshot.settings;
      const { catalog } = saved;
      // Read as a fill would be (ADR 0080): under the settings the candidate was found in,
      // for an eligible item whose login username is an allowed field.
      const wanted = new Map<string, number[]>();
      for (const [index, candidate] of candidates.entries()) {
        const eligibility = getItemEligibility(
          live,
          catalog,
          candidate.connectionId,
          candidate.itemId,
        );
        if (
          !current(saved, candidate) ||
          !eligibility.eligible ||
          !eligibility.fieldIds.includes("login.username") ||
          isFieldExcluded(live, catalog, candidate.connectionId, candidate.itemId, "login.username")
        )
          continue;
        wanted.getOrInsertComputed(candidate.connectionId, () => []).push(index);
      }
      for (const [connectionId, indexes] of wanted) {
        const connection = catalog.connections.find((entry) => entry.id === connectionId);
        if (!connection) continue;
        const itemIds = [...new Set(indexes.map((index) => candidates[index]!.itemId))];
        // oxlint-disable-next-line no-await-in-loop -- a vault's Worker takes one job at a time
        const usernames = await vault
          .usernames(connection, itemIds, signal, page)
          .catch((error: unknown) => {
            if (error instanceof RemoteReadError) throw error;
            return undefined;
          });
        for (const index of indexes) {
          const name = usernames?.[candidates[index]!.itemId];
          if (name) names[index] = name;
        }
      }
      return names;
    },
    ...(vault.rpIds ? { rpIds: vault.rpIds } : {}),
    ...(vault.verifyMasterPassword ? { verifyMasterPassword: vault.verifyMasterPassword } : {}),
    async sign(candidate, authenticatorData, clientDataHash, signal, page) {
      if (!current(await read(held), candidate)) throw new Error("passkey-stale");
      const signature = await vault.sign(
        candidate,
        authenticatorData,
        clientDataHash,
        signal,
        page,
      );
      if (!current(await read(held), candidate)) throw new Error("passkey-unavailable");
      return signature;
    },
  };
}

/**
 * Saves a passkey chosen in the chooser window as the origin's site default (ADR 0021), replacing
 * any default the origin had. Nothing is saved once the settings, snapshot or item eligibility
 * that produced the candidate have changed, or when the default would not lead back to the
 * candidate's connection.
 */
export async function rememberVaultPasskey(input: {
  settings: {
    handle(request: { version: 1; type: "settings.get" }): Promise<SettingsResponse>;
    update(
      expectedRevision: number | undefined,
      cause: SettingsChangeCause,
      mutate: (snapshot: SettingsSnapshot) => SettingsSnapshot,
    ): Promise<SettingsSnapshot>;
  };
  origin: string;
  candidate: VaultPasskeyCandidate;
}): Promise<boolean> {
  const { origin, candidate } = input;
  const saved = await input.settings.handle({ version: 1, type: "settings.get" });
  if (!saved.ok || !onlyChoicesSince(saved.snapshot, candidate.settingsRevision)) return false;
  const { settings } = saved.snapshot;
  const connection = saved.catalog.connections.find((entry) => entry.id === candidate.connectionId);
  if (
    !connection?.userId ||
    connection.snapshotId !== candidate.snapshotId ||
    connection.quarantinedItemIds?.includes(candidate.itemId) ||
    !isSupportedSite(origin) ||
    !passkeyEligible(settings, saved.catalog, candidate.connectionId, candidate.itemId)
  )
    return false;
  const item = connection.items.find((entry) => entry.id === candidate.itemId);
  const entry = {
    origin,
    provider: connection.provider,
    server: connection.server,
    userId: connection.userId,
    itemId: candidate.itemId,
    ...(item ? { itemName: item.label.slice(0, 200) } : {}),
    accountName: connection.label.slice(0, 200),
  };
  // A default names the account, so it must lead back to the chosen connection.
  const mapped = siteDefaultConnection(entry, saved.catalog);
  if (!mapped.ok || mapped.connectionId !== candidate.connectionId) return false;
  const current = settings.siteDefaults.find((site) => site.origin === origin);
  if (
    current?.provider === entry.provider &&
    current.server === entry.server &&
    current.userId === entry.userId &&
    current.itemId === entry.itemId
  )
    return true;
  const others = settings.siteDefaults.filter((site) => site.origin !== origin);
  // The settings schema bounds the list; a full list keeps its entries.
  if (others.length >= 1000) return false;
  await input.settings.update(saved.snapshot.revision, "account-choice", (snapshot) => ({
    ...snapshot,
    settings: {
      ...snapshot.settings,
      siteDefaults: [
        ...snapshot.settings.siteDefaults.filter((site) => site.origin !== origin),
        entry,
      ],
    },
  }));
  return true;
}
