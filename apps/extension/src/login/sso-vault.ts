import {
  connectionUse,
  getItemEligibility,
  onlyChoicesSince,
  type SettingsResponse,
  type VaultConnectionMetadata,
} from "@pateat/contracts";
import type { ConnectionRuntime } from "../connections/runtime";
import {
  SSO_CANDIDATE_LIMIT,
  type SsoCandidateInput,
  type SsoCandidates,
  type SsoMethod,
  type SsoMethodRef,
  type SsoMethods,
  type SsoSourceInput,
} from "../crypto/sso-wire";

type AccountRef = { connectionId: string; itemId: string };
type Snapshot = Extract<SettingsResponse, { ok: true }>;
/** Public metadata intentionally excludes the transient proof and URL-form field value. */
export type SafeSsoMethod = Omit<SsoMethod, "usernameProof" | "origin" | "fieldId">;
export type SsoSourceRef = {
  account: AccountRef;
  method: SsoMethodRef;
  sourceEvidence: string;
};
export type SsoIdpChoice = { account: AccountRef; origin: string };
export type SsoCandidate = { account: AccountRef; snapshotId: string; origins: string[] };
export type SsoDiscovery<T> = { ok: true; data: T } | { ok: false; reason: string; field?: string };
const sameAccount = (one: AccountRef, two: AccountRef) =>
  one.connectionId === two.connectionId && one.itemId.toLowerCase() === two.itemId.toLowerCase();
const refused = (reason: string, field?: string): SsoDiscovery<never> => ({
  ok: false,
  reason,
  ...(field ? { field } : {}),
});
type Connections = Pick<ConnectionRuntime, "registry" | "vaultFor" | "current" | "snapshotCurrent">;

type SsoRead<T> = Promise<{ ok: true; data: T } | { ok: false; error: { code: string } }>;
/** One open vault. The caller has checked that the settings allow each item it asks about. */
export type SsoVault = {
  methods(input: SsoSourceInput, signal?: AbortSignal): SsoRead<SsoMethods>;
  /** `origin` is the only one the answer is used for, or `undefined` to list them all. */
  candidates(
    input: SsoCandidateInput,
    origin: string | undefined,
    signal?: AbortSignal,
  ): SsoRead<SsoCandidates>;
};
export type SsoVaults = {
  /** `undefined` unless the vault is open and still at the snapshot of `connection`. */
  open(connection: VaultConnectionMetadata): Promise<SsoVault | undefined>;
  snapshotCurrent(connectionId: string, snapshotId: string): boolean;
  /**
   * The username of one of a running flow's two accounts, to compare with its page. The flow
   * has checked its scope and that the settings allow the field, and checks both again after
   * the read. Absent for a local vault, whose field source needs no page.
   */
  username?(connection: VaultConnectionMetadata, itemId: string): Promise<string | undefined>;
};

/** The local vaults. It checks the vault timeout without recording credential use. */
export function localSsoVaults(connections: Connections): SsoVaults {
  return {
    async open(connection) {
      if (connection.provider !== "bitwarden" || !connection.snapshotId) return undefined;
      // current(false) checks timeouts and durable state, but never unlocks or calls used().
      const current = await connections.current(connection.id, false).catch(() => undefined);
      if (!current || current.catalog.snapshotId !== connection.snapshotId) return undefined;
      const config = await connections.registry.get(connection.id);
      if (!config) return undefined;
      const manager = connections.vaultFor(config.profile).manager;
      const handle = manager.status().handle;
      if (
        !handle ||
        handle.snapshotId !== connection.snapshotId ||
        handle.userId !== connection.userId
      )
        return undefined;
      return {
        methods: (input, signal) => manager.ssoMethods(handle, input, signal),
        candidates: (input, _origin, signal) => manager.ssoCandidates(handle, input, signal),
      };
    },
    snapshotCurrent: (...args) => connections.snapshotCurrent(...args),
  };
}

export function createVaultSsoSource(
  vaults: SsoVaults,
  readSettings: () => Promise<SettingsResponse>,
) {
  async function snapshot(): Promise<Snapshot | undefined> {
    const value = await readSettings().catch(() => undefined);
    return value?.ok && !value.catalog.settingsSyncPending ? value : undefined;
  }
  function eligible(saved: Snapshot, account: AccountRef) {
    const connection = saved.catalog.connections.find((entry) => entry.id === account.connectionId);
    const found = getItemEligibility(
      saved.snapshot.settings,
      saved.catalog,
      account.connectionId,
      account.itemId,
    );
    if (!found.eligible) return { ok: false as const, reason: found.reason };
    if (found.item.inactive) return { ok: false as const, reason: "item-inactive" };
    if (
      !connection ||
      connection.quarantinedItemIds?.includes(account.itemId) ||
      !connection.snapshotId ||
      (connection.state !== undefined && !["ready", "review-required"].includes(connection.state))
    )
      return { ok: false as const, reason: "vault-unavailable" };
    return { ok: true as const, connection, fieldIds: found.fieldIds };
  }
  /**
   * `touched` vaults were read and must still be live on the same snapshot; every
   * `considered` connection, read or not, must be unchanged, so a sync that adds a
   * matching item to a vault with no candidates before is not missed. Discovery also
   * needs the same set of connections, so a newly added one is not missed either.
   */
  async function unchanged(
    saved: Snapshot,
    touched: VaultConnectionMetadata[],
    considered: VaultConnectionMetadata[] = touched,
    everyConnection = false,
  ) {
    for (const connection of touched) {
      // oxlint-disable-next-line no-await-in-loop -- check expiry without resetting the timeout
      if (!(await vaults.open(connection))) return false;
    }
    // This is the final awaited read. Eligibility cannot change unnoticed during the
    // timeout/durable checks above; the remaining snapshot fences are synchronous.
    const latest = await snapshot();
    const same = (connection: VaultConnectionMetadata) =>
      JSON.stringify(latest?.catalog.connections.find((entry) => entry.id === connection.id)) ===
      JSON.stringify(connection);
    // A choice written meanwhile changes nothing this reads.
    return (
      latest !== undefined &&
      onlyChoicesSince(latest.snapshot, saved.snapshot.revision) &&
      touched.every(
        (connection) =>
          connection.snapshotId !== undefined &&
          vaults.snapshotCurrent(connection.id, connection.snapshotId) &&
          same(connection),
      ) &&
      considered.every(same) &&
      (!everyConnection ||
        JSON.stringify(latest.catalog.connections.map((entry) => entry.id)) ===
          JSON.stringify(saved.catalog.connections.map((entry) => entry.id)))
    );
  }
  async function methods(
    saved: Snapshot,
    account: AccountRef,
    signal?: AbortSignal,
  ): Promise<SsoDiscovery<SsoMethods>> {
    const use = eligible(saved, account);
    if (!use.ok) return refused(use.reason);
    const vault = await vaults.open(use.connection);
    if (!vault) return refused("vault-unavailable");
    const result = await vault.methods(
      { itemId: account.itemId, allowedFieldIds: use.fieldIds },
      signal,
    );
    if (!result.ok) return refused(result.error.code);
    if (result.data.result.status === "refused")
      return refused(result.data.result.reason, result.data.result.field);
    if (!(await unchanged(saved, [use.connection]))) return refused("scope-changed");
    return { ok: true, data: result.data };
  }
  async function resolve(
    source: SsoSourceRef,
    selected?: SsoIdpChoice,
    signal?: AbortSignal,
  ): Promise<
    SsoDiscovery<{
      sourceEvidence: string;
      policyRevision: number;
      candidates: SsoCandidate[];
    }>
  > {
    // The site account never signs in through itself (ADR 0085).
    if (selected && sameAccount(selected.account, source.account)) return refused("source-item");
    const saved = await snapshot();
    if (!saved) return refused("settings-unavailable");
    const described = await methods(saved, source.account, signal);
    if (!described.ok) return described;
    if (described.data.sourceEvidence !== source.sourceEvidence) return refused("source-changed");
    const result = described.data.result;
    if (result.status !== "ready") return refused(result.reason, result.field);
    const method = result.methods.find((entry) => entry.method.number === source.method.number);
    if (!method) return refused("method-unavailable");
    const candidates: SsoCandidate[] = [];
    const touched: VaultConnectionMetadata[] = [];
    const considered: VaultConnectionMetadata[] = [];
    const sourceConnection = saved.catalog.connections.find(
      (entry) => entry.id === source.account.connectionId,
    );
    if (sourceConnection) touched.push(sourceConnection);
    for (const connection of saved.catalog.connections) {
      if (selected && selected.account.connectionId !== connection.id) continue;
      const use = connectionUse(saved.snapshot.settings, saved.catalog, connection.id);
      // Nor is one nobody is signed in to here (ADR 0023, amendment of 2026-12-24).
      if (use === "disabled" || connection.signedOut) continue;
      if (use !== "enabled") return refused(use);
      considered.push(connection);
      const inputs = [];
      for (const item of connection.items) {
        if (selected && selected.account.itemId !== item.id) continue;
        if (sameAccount({ connectionId: connection.id, itemId: item.id }, source.account)) continue;
        const candidate = eligible(saved, { connectionId: connection.id, itemId: item.id });
        if (!candidate.ok) {
          if (
            selected ||
            candidate.reason === "vault-unavailable" ||
            candidate.reason === "review-required"
          )
            return refused(candidate.reason);
          continue;
        }
        if (candidate.fieldIds.includes("login.username"))
          inputs.push({ itemId: item.id, allowedFieldIds: candidate.fieldIds });
      }
      if (!inputs.length) continue;
      // oxlint-disable-next-line no-await-in-loop -- each vault has a bounded native lane
      const vault = await vaults.open(connection);
      if (!vault) return refused("vault-unavailable");
      touched.push(connection);
      for (let start = 0; start < inputs.length; start += SSO_CANDIDATE_LIMIT) {
        if (signal?.aborted) return refused("cancelled");
        // oxlint-disable-next-line no-await-in-loop -- never run a second job on the same vault
        const matched = await vault.candidates(
          {
            usernameProof: method.usernameProof,
            candidates: inputs.slice(start, start + SSO_CANDIDATE_LIMIT),
          },
          selected?.origin ?? method.origin,
          signal,
        );
        if (!matched.ok) return refused(matched.error.code);
        for (const candidate of matched.data.candidates) {
          // An account that signs in through an IdP is not one: discovery passes over it,
          // and choosing it refuses.
          if (candidate.unavailable === "signs-in-with-sso" && !selected) continue;
          // A chosen origin among the item's own concrete URIs needs no other rule of it.
          if (
            candidate.unavailable &&
            !(
              selected &&
              candidate.unavailable === "uri-unavailable" &&
              candidate.origins.includes(selected.origin)
            )
          )
            return refused(candidate.unavailable);
          const origins = candidate.origins.filter(
            (origin) =>
              (method.origin === undefined || origin === method.origin) &&
              (selected === undefined || origin === selected.origin),
          );
          if (origins.length)
            candidates.push({
              account: { connectionId: connection.id, itemId: candidate.itemId },
              snapshotId: matched.data.snapshotId,
              origins,
            });
        }
      }
    }
    if (!(await unchanged(saved, touched, considered, !selected))) return refused("scope-changed");
    if (selected && (candidates.length !== 1 || candidates[0]?.origins.length !== 1))
      return refused("mapping-unresolved");
    return {
      ok: true,
      data: {
        sourceEvidence: described.data.sourceEvidence,
        policyRevision: saved.snapshot.revision,
        candidates,
      },
    };
  }
  return {
    ...(vaults.username ? { username: vaults.username } : {}),
    async describe(
      account: AccountRef,
      signal?: AbortSignal,
    ): Promise<
      SsoDiscovery<{ sourceEvidence: string; policyRevision: number; methods: SafeSsoMethod[] }>
    > {
      const saved = await snapshot();
      if (!saved) return refused("settings-unavailable");
      const described = await methods(saved, account, signal);
      if (!described.ok) return described;
      if (described.data.result.status !== "ready")
        return refused(described.data.result.reason, described.data.result.field);
      return {
        ok: true,
        data: {
          sourceEvidence: described.data.sourceEvidence,
          policyRevision: saved.snapshot.revision,
          methods: described.data.result.methods.map(
            ({ usernameProof: _proof, origin: _origin, fieldId: _fieldId, ...method }) => method,
          ),
        },
      };
    },
    candidates: (source: SsoSourceRef, signal?: AbortSignal) => resolve(source, undefined, signal),
    validate: (source: SsoSourceRef, selected: SsoIdpChoice, signal?: AbortSignal) =>
      resolve(source, selected, signal),
  };
}
export type VaultSsoSource = ReturnType<typeof createVaultSsoSource>;
