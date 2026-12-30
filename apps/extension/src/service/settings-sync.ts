import {
  deviceIdSchema,
  localSettingsSchema,
  MAX_SETTINGS_DOCUMENT_BYTES,
  profileIdSchema,
  serviceOriginSchema,
  settingsDocumentBytes,
  type LocalSettings,
  type SettingsChangeCause,
  type SettingsSnapshot,
  type SyncSettingsState,
  type VaultCatalog,
} from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import * as v from "valibot";
import type { ServiceConnection } from "./runtime";
import { equalSynced, mergeSyncedSettings, type SyncBase } from "./settings-sync/merge";
import { refreshDisplayNames, unnamed } from "./settings-sync/names";
import { applySynced, emptySynced, serviceDocument, syncedSettings } from "./settings-sync/synced";
import type { ServiceTiming, ServiceTransport, TransportFailure } from "./transport";

export { mergeSyncedSettings, type SyncBase } from "./settings-sync/merge";
export { refreshDisplayNames } from "./settings-sync/names";
export { exportedSettings, syncedSettings, type SyncedSettings } from "./settings-sync/synced";

/** Conflicting writes are retried this many times in one sync before giving up. */
export const MAX_SETTINGS_SYNC_ATTEMPTS = 3;

/**
 * A local write waits for a running login at most this long; a login left unfinished on
 * an open page must not hold synced settings back indefinitely.
 */
export const MAX_SETTINGS_DEFER_MS = 2 * 60 * 1000;

// The base of the next three-way merge. Normally both copies are the same; after an
// upload whose local write has not happened yet, `local` is still the local copy the
// merge started from, so the merged entries it lacks are not mistaken for local edits.
// The base is written before each write it describes, never only after: a write whose
// base is lost would make the next merge take an entry this device already uploaded or
// downloaded for an edit not yet sent, and put back what another device changed since.
const baseRevision = v.pipe(v.number(), v.integer(), v.minValue(0));

const baseSchema = v.strictObject({
  version: v.literal(1),
  origin: serviceOriginSchema,
  deviceId: deviceIdSchema,
  profileId: profileIdSchema,
  revision: baseRevision,
  /** The service document at `revision`, which has no connections. */
  settings: localSettingsSchema,
  /** The synced part of the local settings that `settings` already accounts for. */
  local: localSettingsSchema,
  /**
   * This sync's write of `settings` to the local settings: the local revision it takes,
   * and the profile whose entries it puts in place. Once the local change history shows
   * that write, the local copy holds `settings` and that profile's entries, also when the
   * base recorded after it was lost.
   */
  localWrite: v.optional(
    v.strictObject({
      revision: v.pipe(baseRevision, v.minValue(1)),
      profileId: profileIdSchema,
    }),
  ),
  /**
   * An upload, recorded before it is sent, as the base it makes once it commits. The
   * service's `written` (the `writeId` of this device's last stored write) tells the next
   * sync whether it did, also when its answer was lost.
   */
  pending: v.optional(
    v.strictObject({
      writeId: v.pipe(v.string(), v.uuid()),
      profileId: profileIdSchema,
      revision: v.pipe(baseRevision, v.minValue(1)),
      settings: localSettingsSchema,
      local: localSettingsSchema,
    }),
  ),
});

type SettingsBase = v.InferOutput<typeof baseSchema>;

export interface SettingsBaseStorage {
  read(): Promise<unknown>;
  write(base: SettingsBase): Promise<void>;
  clear(): Promise<void>;
}

/** When a local write first waited for a login, kept across service worker restarts. */
export interface SettingsHoldStorage {
  read(): Promise<unknown>;
  write(since: number): Promise<void>;
  clear(): Promise<void>;
}

const holdSchema = v.pipe(v.number(), v.integer(), v.minValue(0));

function memoryHold(): SettingsHoldStorage {
  let since: number | undefined;
  return {
    read: async () => since,
    write: async (next) => {
      since = next;
    },
    clear: async () => {
      since = undefined;
    },
  };
}

export type SettingsSyncOutcome =
  | "synced"
  | "rejected"
  /**
   * Local or service settings kept changing, or a login was in progress; the next sync
   * merges again.
   */
  | "busy"
  /** The merge exceeds the settings limits; it was not applied. */
  | "too-large"
  | "settings-limit"
  | "storage-unavailable"
  | TransportFailure;

/**
 * Local settings with an exported file's settings merged in as a first pairing merges a
 * service's (ADR 0040): every entry of both is kept, and the file's wins where both hold
 * one. Vault connections and the demo provider's policy stay as they are.
 */
export function importedSettings(settings: LocalSettings, file: LocalSettings): LocalSettings {
  const base = { service: emptySynced, local: emptySynced };
  return applySynced(
    settings,
    mergeSyncedSettings(base, syncedSettings(settings), syncedSettings(file)),
  );
}

export function createSettingsSync(options: {
  transport: Pick<ServiceTransport, "settings" | "saveSettings">;
  /** The local settings store; writes go through its revision check. */
  settings: {
    read(): Promise<SettingsSnapshot>;
    update(
      expectedRevision: number | undefined,
      cause: SettingsChangeCause,
      mutate: (snapshot: SettingsSnapshot) => SettingsSnapshot,
    ): Promise<SettingsSnapshot>;
  };
  storage: SettingsBaseStorage;
  /** Without it, the wait for a login is bounded only within one service worker. */
  hold?: SettingsHoldStorage;
  /** Called after synced changes are written to the local settings. */
  applied?: () => void;
  /** Whether a local settings write must wait, for example while a login runs. */
  deferred?: () => boolean | Promise<boolean>;
  /**
   * This device's vault catalog, which names synced entries for display; without one,
   * or when it fails, names are left as they are.
   */
  catalog?: () => Promise<VaultCatalog | undefined>;
  now?: () => number;
}) {
  const { transport, settings, storage } = options;
  const now = options.now ?? Date.now;
  const hold = options.hold ?? memoryHold();

  /** `unreadable` when storage failed: without the base, local edits look like nothing. */
  async function loadBase(
    connection: ServiceConnection,
  ): Promise<SettingsBase | "unreadable" | undefined> {
    let stored: unknown;
    try {
      stored = await storage.read();
    } catch {
      return "unreadable";
    }
    const parsed = v.safeParse(baseSchema, stored);
    return parsed.success &&
      parsed.output.origin === connection.origin &&
      parsed.output.deviceId === connection.deviceId
      ? parsed.output
      : undefined;
  }

  /**
   * One three-way merge of local and service settings for this paired device. `stale`
   * reports a disconnect meanwhile; nothing is written for a device that is gone. `timed`
   * is told how long each request took, for the sync's log entry (ADR 0019).
   */
  async function run(
    connection: ServiceConnection,
    stale: () => boolean,
    timed?: (timing: ServiceTiming | undefined) => void,
  ): Promise<SettingsSyncOutcome> {
    const { origin, credential, deviceId } = connection;
    // A wait that started for an earlier login does not shorten the wait for a later one.
    if (!(await options.deferred?.())) await release();
    const loaded = await loadBase(connection);
    // A missing base would let an existing profile replace this device's entries.
    if (loaded === "unreadable") return "storage-unavailable";
    const fetched = await transport.settings(origin, credential);
    timed?.(fetched.timing);
    if (fetched.kind === "rejected") return "rejected";
    if (fetched.kind === "failed") return fetched.error;
    if (fetched.kind !== "state") return "unexpected-response";
    let service: SyncSettingsState = fetched.state;
    // An upload recorded as pending is the base once the service stored it, and is
    // dropped otherwise. Every base written below starts from this one, so a committed
    // upload is not forgotten by a later write that fails.
    const stored = loaded && resolvePending(loaded, service.written);
    /** The base last recorded, which a pending upload's record starts from. */
    let recorded = stored;
    // Read only when an entry lacks a name: building the catalog restores the vaults.
    let catalog: Promise<VaultCatalog | undefined> | undefined;
    const serviceCopy = (state: SyncSettingsState) =>
      state.settings ? syncedSettings(state.settings) : emptySynced;
    // A matching profile base preserves local edits. A new pairing or a profile switch
    // adopts the profile's own parts below (ADR 0076); only a profile no device has
    // written yet (`newProfile`, or the owner's first settings) starts from local policy.
    // Bindings, detail links, SSO mappings and code senders belong to the owner, not a
    // profile, so they keep merging either way.
    const base0: SyncBase = { service: emptySynced, local: emptySynced };
    let base = base0;
    let ownerBase = base;
    if (
      stored &&
      (service.revision > stored.revision ||
        (service.revision === stored.revision &&
          equalSynced(serviceCopy(service), syncedSettings(stored.settings))))
    ) {
      ownerBase = {
        service: syncedSettings(stored.settings),
        local: syncedSettings(stored.local),
      };
      if (stored.profileId === service.profileId) base = ownerBase;
    }
    /** Whether `next` was written; nothing is written for a device that is gone. */
    async function save(next: SettingsBase): Promise<boolean> {
      if (stale()) return false;
      try {
        await storage.write(next);
        recorded = next;
        return true;
      } catch {
        return false;
      }
    }
    // While a profile switch is not yet applied locally, a base keeps the profile it
    // switches from, so the next sync still replaces the old profile's cache rather than
    // merging it as edits (ADR 0076). Without a stored base there is none to keep.
    const baseProfile = (): string | undefined =>
      switchingProfile ? stored?.profileId : service.profileId;
    /** Records `next` at the service's revision; false when it was not written. */
    async function record(
      next: SyncBase,
      localWrite?: NonNullable<SettingsBase["localWrite"]>,
    ): Promise<boolean> {
      const profileId = baseProfile();
      if (profileId === undefined) return false;
      return save({
        version: 1,
        origin,
        deviceId,
        profileId,
        revision: service.revision,
        settings: serviceDocument(next.service),
        local: serviceDocument(next.local),
        ...(localWrite === undefined ? {} : { localWrite }),
      });
    }
    // A profile switch must never reinterpret the previous profile cache as edits.
    const adopts = (state: SyncSettingsState) =>
      !state.newProfile &&
      (stored ? stored.profileId !== state.profileId : state.settings !== null);
    let switchingProfile = adopts(service);
    // Keep the old identity until the replacement is applied: a deferred or failed
    // local write must still recognize the switch on the next worker run.
    for (let attempt = 0; attempt < MAX_SETTINGS_SYNC_ATTEMPTS; attempt += 1) {
      let local: SettingsSnapshot;
      try {
        // oxlint-disable-next-line no-await-in-loop -- each attempt merges the latest copies
        local = await settings.read();
      } catch {
        return "storage-unavailable";
      }
      const localSynced = syncedSettings(local.settings);
      // The stored base's own local write landed before the base recorded after it was
      // lost: the local copy holds the base's service copy and that write's profile, and
      // only later local changes differ from it. A profile switch it made is applied.
      // Older than the kept change history, it counts as not written.
      const landed = stored?.localWrite;
      if (
        attempt === 0 &&
        ownerBase !== base0 &&
        landed !== undefined &&
        local.changes?.some(
          (change) => change.revision === landed.revision && change.cause === "service-sync",
        )
      ) {
        ownerBase = { service: ownerBase.service, local: ownerBase.service };
        switchingProfile = !service.newProfile && landed.profileId !== service.profileId;
        base = landed.profileId === service.profileId ? ownerBase : base0;
      }
      const serviceSynced = serviceCopy(service);
      const ownerParts = mergeSyncedSettings(ownerBase, localSynced, serviceSynced);
      const mergedEntries = {
        ...(switchingProfile
          ? serviceSynced
          : mergeSyncedSettings(base, localSynced, serviceSynced)),
        bindings: ownerParts.bindings,
        detailLinks: ownerParts.detailLinks,
        ssoMappings: ownerParts.ssoMappings,
        codeSenders: ownerParts.codeSenders,
        linkSenders: ownerParts.linkSenders,
        refusedDetailValues: ownerParts.refusedDetailValues,
      };
      // Named after the merge, so the names are uploaded and written like any change.
      if (unnamed(mergedEntries)) catalog ??= options.catalog?.().catch(() => undefined);
      // oxlint-disable-next-line no-await-in-loop -- read once, on the first attempt that needs it
      const names = await catalog;
      const merged = names ? refreshDisplayNames(mergedEntries, names) : mergedEntries;
      const upload = !equalSynced(merged, serviceSynced);
      if (
        !v.safeParse(localSettingsSchema, applySynced(local.settings, merged)).success ||
        (upload && settingsDocumentBytes(serviceDocument(merged)) > MAX_SETTINGS_DOCUMENT_BYTES)
      )
        return "too-large";
      if (stale()) return "busy";
      if (upload) {
        // Recorded before it is sent: an upload whose answer is lost may have committed.
        const pendingProfile = baseProfile();
        const writeId = newId();
        if (
          recorded &&
          pendingProfile !== undefined &&
          // oxlint-disable-next-line no-await-in-loop -- the upload waits for its record
          !(await save({
            ...recorded,
            pending: {
              writeId,
              profileId: pendingProfile,
              revision: service.revision + 1,
              settings: serviceDocument(merged),
              local: serviceDocument(localSynced),
            },
          }))
        )
          return stale() ? "busy" : "storage-unavailable";
        // oxlint-disable-next-line no-await-in-loop -- a conflict retries with its state
        const saved = await transport.saveSettings(origin, credential, {
          version: 1,
          expectedRevision: service.revision,
          settings: serviceDocument(merged),
          writeId,
        });
        timed?.(saved.timing);
        if (saved.kind === "limited") return "settings-limit";
        if (saved.kind === "rejected") return "rejected";
        if (saved.kind === "failed") return saved.error;
        if (saved.kind === "conflict") {
          if (service.profileId !== saved.current.profileId) {
            // The device moved meanwhile: the old profile's base says nothing about the
            // new one, whose entries are adopted or, if it has none yet, filled locally.
            switchingProfile ||= adopts(saved.current);
            base = { service: emptySynced, local: emptySynced };
          }
          service = saved.current;
          continue;
        }
        service = saved.state;
        // The service holds the merge; local settings still hold `localSynced`.
        base = { service: merged, local: localSynced };
        ownerBase = base;
        // Best effort: the pending upload recorded above already makes this base.
        // oxlint-disable-next-line no-await-in-loop -- recorded before the local write
        await record(base);
      }
      if (stale()) return "busy";
      if (!equalSynced(merged, localSynced)) {
        // A policy write now would stop a login in progress; a later sync applies it.
        // oxlint-disable-next-line no-await-in-loop -- decides this attempt's write
        if (await holdForLogin(stale)) return "busy";
        if (stale()) return "busy";
        // Recorded before the local write, which takes the next local revision: whether
        // or not it lands, the next merge then sees which side changed since.
        base = { service: merged, local: localSynced };
        ownerBase = base;
        if (
          baseProfile() !== undefined &&
          // oxlint-disable-next-line no-await-in-loop -- the local write waits for its record
          !(await record(base, { revision: local.revision + 1, profileId: service.profileId }))
        )
          return stale() ? "busy" : "storage-unavailable";
        try {
          // oxlint-disable-next-line no-await-in-loop -- the write must follow the merge
          await settings.update(local.revision, "service-sync", (snapshot) => ({
            ...snapshot,
            settings: v.parse(localSettingsSchema, applySynced(snapshot.settings, merged)),
          }));
        } catch (error) {
          // Settings changed locally while merging; merge again with that change.
          if (error instanceof Error && error.message === "revision-conflict") continue;
          return "storage-unavailable";
        }
        options.applied?.();
      }
      // Both sides now hold the merge, so a profile switch is applied.
      switchingProfile = false;
      // oxlint-disable-next-line no-await-in-loop -- both sides now hold the merge
      await Promise.all([record({ service: merged, local: merged }), release()]);
      return "synced";
    }
    return "busy";
  }

  /** Waits for a running login, but not longer than the limit since the first wait. */
  async function holdForLogin(stale: () => boolean): Promise<boolean> {
    if (!(await options.deferred?.())) return false;
    const at = now();
    let since: number | undefined;
    try {
      const parsed = v.safeParse(holdSchema, await hold.read());
      // A start in the future, for example after a clock change, starts the wait again.
      if (parsed.success && parsed.output <= at) since = parsed.output;
    } catch {
      // Unreadable: the write goes ahead rather than waiting without a bound.
      return false;
    }
    if (since === undefined) {
      // A disconnect meanwhile cleared the hold; it does not carry over to a new pairing.
      if (stale()) return true;
      since = at;
      try {
        await hold.write(since);
      } catch {
        return false;
      }
    }
    return at - since < MAX_SETTINGS_DEFER_MS;
  }

  async function release() {
    await hold.clear().catch(() => undefined);
  }

  async function clear() {
    await Promise.all([storage.clear().catch(() => undefined), release()]);
  }

  return { run, clear };
}

/**
 * `stored` with its pending upload settled: the base that upload makes when `written`,
 * the write ID of this device's last write the service stored, is the upload's, and the
 * base before it otherwise.
 */
function resolvePending(stored: SettingsBase, written: string | undefined): SettingsBase {
  const { pending, localWrite, ...rest } = stored;
  if (!pending) return stored;
  if (written !== pending.writeId)
    return { ...rest, ...(localWrite === undefined ? {} : { localWrite }) };
  const { writeId: _, ...made } = pending;
  return { ...rest, ...made };
}
