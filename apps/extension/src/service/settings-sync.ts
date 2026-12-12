import {
  cardSiteDefaultsWithin,
  codeSenderKey,
  detailLinkKey,
  detailQuestionKey,
  deviceIdSchema,
  getPagePermissionDefaults,
  localSettingsSchema,
  MAX_SETTINGS_DOCUMENT_BYTES,
  newestCodeSenders,
  pagePermissionDocument,
  popupPageSectionShown,
  profileIdSchema,
  savedLoginBindingSchema,
  serviceOriginSchema,
  settingsDocumentBytes,
  siteDefaultConnection,
  siteDefaultSchema,
  ssoMappingKey,
  type CardItemReference,
  type CardSiteDefault,
  type LearnedCodeEntry,
  type LocalSettings,
  type PagePermissionDefaults,
  type PagePermissionKind,
  type SettingsChangeCause,
  type SettingsSnapshot,
  type SitePagePermission,
  type SsoMapping,
  type SyncSettingsState,
  type VaultCatalog,
} from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import * as v from "valibot";
import type { ServiceConnection } from "./runtime";
import type { ServiceTiming, ServiceTransport, TransportFailure } from "./transport";

/** Conflicting writes are retried this many times in one sync before giving up. */
export const MAX_SETTINGS_SYNC_ATTEMPTS = 3;
/**
 * A local write waits for a running login at most this long; a login left unfinished on
 * an open page must not hold synced settings back indefinitely.
 */
export const MAX_SETTINGS_DEFER_MS = 2 * 60 * 1000;

type SiteDefault = LocalSettings["siteDefaults"][number];
type SiteRule = LocalSettings["excludedSites"][number];
type PasskeyBrowserSite = LocalSettings["passkeyBrowserSites"][number];
type Binding = LocalSettings["bindings"][number];
type AccountPolicy = LocalSettings["accountPolicies"][number];
type ItemPolicy = LocalSettings["itemPolicies"][number];
type CustomFieldReview = LocalSettings["customFieldReviews"][number];
type DetailLink = NonNullable<LocalSettings["detailLinks"]>[number];

/**
 * The part of the settings that means the same on every device (ADR 0013): site
 * exclusions, defaults and bindings, each provider account's vault policy and
 * custom-field reviews (ADR 0023), the links to the vault fields that hold a login's
 * personal details (ADR 0061), the identity provider account and origin each SSO method
 * uses (ADR 0085), the senders learned for a site's codes (ADR 0092) and the default cards
 * (ADR 0035 amendment of 2026-12-11). Bindings, detail
 * links, SSO mappings and code senders belong to the owner; the rest to a profile (ADR
 * 0076). Vault connections stay on this device, and so does the
 * policy of the unsynced demo provider.
 */
export type SyncedSettings = {
  accountPolicies: AccountPolicy[];
  itemPolicies: ItemPolicy[];
  customFieldReviews: CustomFieldReview[];
  excludedSites: SiteRule[];
  passkeyBrowserSites: PasskeyBrowserSite[];
  repromptSites: SiteRule[];
  /** Kept while the list is off; absent in the settings is the same as empty (ADR 0077). */
  allowedSites: SiteRule[];
  allowedSitesEnabled: boolean;
  siteDefaults: SiteDefault[];
  /** Page permissions are profile policy; absent at the defaults or with no overrides. */
  pagePermissionDefaults?: PagePermissionDefaults;
  sitePagePermissions?: SitePagePermission[];
  /**
   * Automatic login in private windows, absent while off (ADR 0062). Like the sites' rules
   * it says how this profile's browsers log in, so it is synced (ADR 0024).
   */
  loginInPrivateWindows?: true;
  /** What the profile's devices send on their own (ADR 0055); absent while sending. */
  serviceReports?: NonNullable<LocalSettings["serviceReports"]>;
  /** The passkey flags claimed (ADR 0007); absent while both are `always`. */
  passkeyPolicy?: NonNullable<LocalSettings["passkeyPolicy"]>;
  /** When the vaults lock or log out (ADR 0075); absent at the default. */
  vaultTimeout?: NonNullable<LocalSettings["vaultTimeout"]>;
  /** The pages' language (ADR 0043) and theme; absent while they follow the browser. */
  language?: NonNullable<LocalSettings["language"]>;
  theme?: NonNullable<LocalSettings["theme"]>;
  /** The spend limits of a device's own key (ADR 0040); absent at the defaults. */
  modelSpendLimits?: NonNullable<LocalSettings["modelSpendLimits"]>;
  /** The default cards the person set (ADR 0035 amendment of 2026-12-11). */
  cardSiteDefaults: CardSiteDefault[];
  cardDefault?: CardItemReference;
  bindings: Binding[];
  detailLinks: DetailLink[];
  /** Owner's mappings from a site's SSO method to its IdP item and origin (ADR 0085). */
  ssoMappings: SsoMapping[];
  /** Owner's senders learned for a site's codes (ADR 0092). */
  codeSenders: LearnedCodeEntry[];
  popupPageSection: boolean;
};

const LOCAL_PROVIDER = "dummy";
const shared = <T extends { provider: string }>(entries: T[]) =>
  entries.filter((entry) => entry.provider !== LOCAL_PROVIDER);
const localOnly = <T extends { provider: string }>(entries: T[]) =>
  entries.filter((entry) => entry.provider === LOCAL_PROVIDER);

export function syncedSettings(settings: LocalSettings): SyncedSettings {
  return {
    accountPolicies: shared(settings.accountPolicies),
    itemPolicies: shared(settings.itemPolicies),
    customFieldReviews: shared(settings.customFieldReviews),
    excludedSites: settings.excludedSites,
    ...pagePermissionDocument(settings),
    passkeyBrowserSites: settings.passkeyBrowserSites,
    repromptSites: settings.repromptSites,
    allowedSites: settings.allowedSites ?? [],
    allowedSitesEnabled: settings.allowedSitesEnabled ?? false,
    siteDefaults: settings.siteDefaults,
    ...(settings.loginInPrivateWindows ? { loginInPrivateWindows: true } : {}),
    ...(settings.serviceReports ? { serviceReports: settings.serviceReports } : {}),
    ...(settings.passkeyPolicy ? { passkeyPolicy: settings.passkeyPolicy } : {}),
    ...(settings.vaultTimeout ? { vaultTimeout: settings.vaultTimeout } : {}),
    ...(settings.language ? { language: settings.language } : {}),
    ...(settings.theme ? { theme: settings.theme } : {}),
    ...(settings.modelSpendLimits ? { modelSpendLimits: settings.modelSpendLimits } : {}),
    cardSiteDefaults: settings.cardSiteDefaults ?? [],
    ...(settings.cardDefault ? { cardDefault: settings.cardDefault } : {}),
    bindings: settings.bindings,
    detailLinks: settings.detailLinks ?? [],
    ssoMappings: settings.ssoMappings ?? [],
    codeSenders: settings.codeSenders ?? [],
    popupPageSection: popupPageSectionShown(settings),
  };
}

const emptySynced: SyncedSettings = {
  accountPolicies: [],
  itemPolicies: [],
  customFieldReviews: [],
  excludedSites: [],
  passkeyBrowserSites: [],
  repromptSites: [],
  allowedSites: [],
  allowedSitesEnabled: false,
  siteDefaults: [],
  cardSiteDefaults: [],
  bindings: [],
  detailLinks: [],
  ssoMappings: [],
  codeSenders: [],
  popupPageSection: true,
};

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

const siteKey = (entry: SiteRule | PasskeyBrowserSite) => entry.hostname;
const defaultKey = (entry: SiteDefault) => entry.origin;
const cardSiteKey = (entry: CardSiteDefault) => entry.site;
const bindingKey = (entry: Binding) =>
  JSON.stringify([
    entry.recipeId,
    entry.origin,
    entry.provider,
    entry.server,
    entry.userId,
    entry.itemId,
  ]);
const accountKey = (entry: AccountPolicy) =>
  JSON.stringify([entry.provider, entry.server, entry.userId]);
const itemKey = (entry: ItemPolicy | CustomFieldReview) =>
  JSON.stringify([entry.provider, entry.server, entry.userId, entry.itemId]);
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** What each side last agreed to: the service's copy and the local copy it accounts for. */
export type SyncBase = { service: SyncedSettings; local: SyncedSettings };

/**
 * One value merged as an entry is: the service's copy wins when it changed since the
 * base, else a local change, else the service's copy.
 */
function mergeValue<T>(base: { service: T; local: T }, local: T, service: T): T {
  return same(service, base.service) && !same(local, base.local) ? local : service;
}

/**
 * Per entry, the service's copy wins when it changed since the base, because the service
 * is the source of truth (ADR 0013); otherwise a local change wins; otherwise the
 * service's copy stands, which also applies a merge not yet written locally. Removing
 * an entry is a change.
 */
function mergeEntries<T>(
  base: { service: T[]; local: T[] },
  local: T[],
  service: T[],
  key: (entry: T) => string,
): T[] {
  const index = (entries: T[]) => new Map(entries.map((entry) => [key(entry), entry]));
  const [bs, bl, l, s] = [index(base.service), index(base.local), index(local), index(service)];
  const merged: T[] = [];
  for (const id of new Set([...s.keys(), ...l.keys(), ...bs.keys(), ...bl.keys()])) {
    const entry =
      same(s.get(id), bs.get(id)) && !same(l.get(id), bl.get(id)) ? l.get(id) : s.get(id);
    if (entry !== undefined) merged.push(entry);
  }
  return merged;
}

/**
 * Detail links merge per link like bindings. Two answers of one login item may also not
 * store the same question; when a local link takes a question the service's copy already
 * gives another field, the service's link stands, and that local link falls back to the
 * service's copy of it, or is left out when the service has none.
 */
function mergeDetailLinks(
  base: { service: DetailLink[]; local: DetailLink[] },
  local: DetailLink[],
  service: DetailLink[],
): DetailLink[] {
  const merged = mergeEntries(base, local, service, detailLinkKey);
  const serviceLinks = new Map(service.map((link) => [detailLinkKey(link), link]));
  const fromService = (link: DetailLink) => same(link, serviceLinks.get(detailLinkKey(link)));
  const claimed = new Set<string>();
  /** Claims the link's question; false when another link already holds it. */
  const claim = (link: DetailLink) => {
    const question = detailQuestionKey(link);
    if (question === undefined) return true;
    if (claimed.has(question)) return false;
    claimed.add(question);
    return true;
  };
  // The service's links are valid together, so they claim their questions first.
  for (const link of merged.filter(fromService)) claim(link);
  const settled = new Map<DetailLink, DetailLink | undefined>();
  for (const link of merged.filter((entry) => !fromService(entry))) {
    if (claim(link)) continue;
    const fallback = serviceLinks.get(detailLinkKey(link));
    settled.set(link, fallback && claim(fallback) ? fallback : undefined);
  }
  return merged.flatMap((link) => {
    if (!settled.has(link)) return [link];
    const fallback = settled.get(link);
    return fallback ? [fallback] : [];
  });
}

/**
 * An item's policy and its custom-field review merged as one entry: a review changes
 * both, and taking one from each side could pair a review with custom-field exclusions it
 * did not choose, making a field the reviewer excluded usable (ADR 0023).
 */
type ItemEntry = { key: string; policy?: ItemPolicy; review?: CustomFieldReview };

function itemEntries(policies: ItemPolicy[], reviews: CustomFieldReview[]): ItemEntry[] {
  const entries = new Map<string, ItemEntry>();
  for (const policy of policies) entries.set(itemKey(policy), { key: itemKey(policy), policy });
  for (const review of reviews) {
    const key = itemKey(review);
    entries.set(key, { key, ...entries.get(key), review });
  }
  return [...entries.values()];
}

/** A merged value that is absent stays out of the settings, as its default. */
const present = <K extends string, T>(key: K, value: T | undefined) =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: T };

export function mergeSyncedSettings(
  base: SyncBase,
  local: SyncedSettings,
  service: SyncedSettings,
): SyncedSettings {
  const part = <K extends keyof SyncedSettings>(name: K) => ({
    service: base.service[name],
    local: base.local[name],
  });
  const items = mergeEntries(
    {
      service: itemEntries(base.service.itemPolicies, base.service.customFieldReviews),
      local: itemEntries(base.local.itemPolicies, base.local.customFieldReviews),
    },
    itemEntries(local.itemPolicies, local.customFieldReviews),
    itemEntries(service.itemPolicies, service.customFieldReviews),
    (entry) => entry.key,
  );
  const defaultParts = {
    service: getPagePermissionDefaults(base.service),
    local: getPagePermissionDefaults(base.local),
  };
  const localDefaults = getPagePermissionDefaults(local);
  const serviceDefaults = getPagePermissionDefaults(service);
  const defaultFor = <K extends PagePermissionKind>(kind: K) =>
    mergeValue(
      { service: defaultParts.service[kind], local: defaultParts.local[kind] },
      localDefaults[kind],
      serviceDefaults[kind],
    );
  const pagePermissions = pagePermissionDocument({
    pagePermissionDefaults: {
      "sign-in": defaultFor("sign-in"),
      confirm: defaultFor("confirm"),
      "personal-details": defaultFor("personal-details"),
    },
    sitePagePermissions: mergeEntries(
      {
        service: base.service.sitePagePermissions ?? [],
        local: base.local.sitePagePermissions ?? [],
      },
      local.sitePagePermissions ?? [],
      service.sitePagePermissions ?? [],
      siteKey,
    ),
  });
  return {
    ...pagePermissions,
    accountPolicies: mergeEntries(
      part("accountPolicies"),
      local.accountPolicies,
      service.accountPolicies,
      accountKey,
    ),
    itemPolicies: items.flatMap((entry) => (entry.policy ? [entry.policy] : [])),
    customFieldReviews: items.flatMap((entry) => (entry.review ? [entry.review] : [])),
    excludedSites: mergeEntries(
      part("excludedSites"),
      local.excludedSites,
      service.excludedSites,
      siteKey,
    ),
    passkeyBrowserSites: mergeEntries(
      part("passkeyBrowserSites"),
      local.passkeyBrowserSites,
      service.passkeyBrowserSites,
      siteKey,
    ),
    repromptSites: mergeEntries(
      part("repromptSites"),
      local.repromptSites,
      service.repromptSites,
      siteKey,
    ),
    allowedSites: mergeEntries(
      part("allowedSites"),
      local.allowedSites,
      service.allowedSites,
      siteKey,
    ),
    allowedSitesEnabled: mergeValue(
      part("allowedSitesEnabled"),
      local.allowedSitesEnabled,
      service.allowedSitesEnabled,
    ),
    siteDefaults: mergeEntries(
      part("siteDefaults"),
      local.siteDefaults,
      service.siteDefaults,
      defaultKey,
    ),
    ...(mergeValue(
      part("loginInPrivateWindows"),
      local.loginInPrivateWindows,
      service.loginInPrivateWindows,
    )
      ? { loginInPrivateWindows: true }
      : {}),
    ...present(
      "serviceReports",
      mergeValue(part("serviceReports"), local.serviceReports, service.serviceReports),
    ),
    ...present(
      "passkeyPolicy",
      mergeValue(part("passkeyPolicy"), local.passkeyPolicy, service.passkeyPolicy),
    ),
    ...present(
      "vaultTimeout",
      mergeValue(part("vaultTimeout"), local.vaultTimeout, service.vaultTimeout),
    ),
    ...present("language", mergeValue(part("language"), local.language, service.language)),
    ...present("theme", mergeValue(part("theme"), local.theme, service.theme)),
    ...present(
      "modelSpendLimits",
      mergeValue(part("modelSpendLimits"), local.modelSpendLimits, service.modelSpendLimits),
    ),
    // Two devices that each set defaults near the list's limit never refuse the merge:
    // past it, the service's entries are kept first (`cardSiteDefaultsWithin`).
    cardSiteDefaults: cardSiteDefaultsWithin(
      mergeEntries(
        part("cardSiteDefaults"),
        local.cardSiteDefaults,
        service.cardSiteDefaults,
        cardSiteKey,
      ),
      service.cardSiteDefaults,
    ),
    ...present(
      "cardDefault",
      mergeValue(part("cardDefault"), local.cardDefault, service.cardDefault),
    ),
    bindings: mergeEntries(part("bindings"), local.bindings, service.bindings, bindingKey),
    detailLinks: mergeDetailLinks(part("detailLinks"), local.detailLinks, service.detailLinks),
    ssoMappings: mergeEntries(
      part("ssoMappings"),
      local.ssoMappings,
      service.ssoMappings,
      ssoMappingKey,
    ),
    // Learned senders merge per entry, and past the list's limit the oldest learned go
    // (ADR 0092), so two devices that each learned some never refuse the merge.
    codeSenders: newestCodeSenders(
      mergeEntries(part("codeSenders"), local.codeSenders, service.codeSenders, codeSenderKey),
    ),
    popupPageSection: mergeValue(
      part("popupPageSection"),
      local.popupPageSection,
      service.popupPageSection,
    ),
  };
}

/**
 * Display names from this device's catalog: an entry whose provider account is connected
 * here exactly once gains that connection's label as its account name and the item's
 * label as its item name, each only when the entry has none. Another device may label the
 * same account differently, or still hold an older item label until its vault syncs, so a
 * name already set is kept; overwriting it would make two devices rewrite each other on
 * every sync. Entries of an account that is not connected here, connected twice, locked
 * or unavailable keep their names. Login usernames are never copied. Unchanged entries keep
 * their identity, so an unchanged sync writes nothing.
 */
export function refreshDisplayNames(synced: SyncedSettings, catalog: VaultCatalog): SyncedSettings {
  function refresh<T extends SiteDefault | Binding>(entry: T, schema: v.GenericSchema<T>): T {
    const mapped = siteDefaultConnection(entry, catalog);
    const connection =
      mapped.ok && catalog.connections.find((item) => item.id === mapped.connectionId);
    if (!connection || connection.state === "locked" || connection.state === "unavailable")
      return entry;
    const accountName = entry.accountName ?? connection.label;
    const itemName =
      entry.itemName ?? connection.items.find((item) => item.id === entry.itemId)?.label;
    if (accountName === entry.accountName && itemName === entry.itemName) return entry;
    // Parsing keeps the schema's key order, which the merge compares.
    const next = v.safeParse(schema, {
      ...entry,
      accountName,
      ...(itemName === undefined ? {} : { itemName }),
    });
    return next.success ? next.output : entry;
  }
  return {
    ...synced,
    siteDefaults: synced.siteDefaults.map((entry) => refresh(entry, siteDefaultSchema)),
    bindings: synced.bindings.map((entry) => refresh(entry, savedLoginBindingSchema)),
  };
}

/** Whether a site default or binding still lacks a display name. */
const unnamed = (synced: SyncedSettings) =>
  [...synced.siteDefaults, ...synced.bindings].some(
    (entry) => entry.accountName === undefined || entry.itemName === undefined,
  );

/** Order-insensitive comparison, so a reordered copy is not a change. */
function equalSynced(left: SyncedSettings, right: SyncedSettings): boolean {
  const sorted = <T>(entries: T[], key: (entry: T) => string) =>
    entries.map((entry) => [key(entry), entry] as const).sort(([a], [b]) => (a < b ? -1 : 1));
  return (
    same(sorted(left.accountPolicies, accountKey), sorted(right.accountPolicies, accountKey)) &&
    same(sorted(left.itemPolicies, itemKey), sorted(right.itemPolicies, itemKey)) &&
    same(sorted(left.customFieldReviews, itemKey), sorted(right.customFieldReviews, itemKey)) &&
    same(sorted(left.excludedSites, siteKey), sorted(right.excludedSites, siteKey)) &&
    same(getPagePermissionDefaults(left), getPagePermissionDefaults(right)) &&
    same(
      sorted(left.sitePagePermissions ?? [], siteKey),
      sorted(right.sitePagePermissions ?? [], siteKey),
    ) &&
    same(sorted(left.passkeyBrowserSites, siteKey), sorted(right.passkeyBrowserSites, siteKey)) &&
    same(sorted(left.repromptSites, siteKey), sorted(right.repromptSites, siteKey)) &&
    same(sorted(left.allowedSites, siteKey), sorted(right.allowedSites, siteKey)) &&
    left.allowedSitesEnabled === right.allowedSitesEnabled &&
    same(sorted(left.siteDefaults, defaultKey), sorted(right.siteDefaults, defaultKey)) &&
    left.loginInPrivateWindows === right.loginInPrivateWindows &&
    same(left.serviceReports, right.serviceReports) &&
    same(left.passkeyPolicy, right.passkeyPolicy) &&
    same(left.vaultTimeout, right.vaultTimeout) &&
    left.language === right.language &&
    left.theme === right.theme &&
    same(left.modelSpendLimits, right.modelSpendLimits) &&
    same(sorted(left.cardSiteDefaults, cardSiteKey), sorted(right.cardSiteDefaults, cardSiteKey)) &&
    same(left.cardDefault, right.cardDefault) &&
    same(sorted(left.bindings, bindingKey), sorted(right.bindings, bindingKey)) &&
    same(sorted(left.detailLinks, detailLinkKey), sorted(right.detailLinks, detailLinkKey)) &&
    same(sorted(left.ssoMappings, ssoMappingKey), sorted(right.ssoMappings, ssoMappingKey)) &&
    same(sorted(left.codeSenders, codeSenderKey), sorted(right.codeSenders, codeSenderKey)) &&
    left.popupPageSection === right.popupPageSection
  );
}

/**
 * Local settings with the synced part replaced; the demo provider's policy stays. The
 * popup's choice is kept only while it hides the page's status, as in the documents, and
 * a setting turned off is the absent field, so the local copy's field goes as well.
 */
function applySynced(settings: LocalSettings, merged: SyncedSettings): LocalSettings {
  const { popupPageSection, ssoMappings, codeSenders, cardSiteDefaults, ...lists } = merged;
  const {
    popupPageSection: _replaced,
    ssoMappings: _mappings,
    codeSenders: _senders,
    cardSiteDefaults: _cardSites,
    cardDefault: _card,
    pagePermissionDefaults: _pageDefaults,
    sitePagePermissions: _pageSites,
    loginInPrivateWindows: _off,
    serviceReports: _reports,
    passkeyPolicy: _policy,
    vaultTimeout: _timeout,
    language: _language,
    theme: _theme,
    modelSpendLimits: _limits,
    ...rest
  } = settings;
  return {
    ...rest,
    ...lists,
    accountPolicies: [...merged.accountPolicies, ...localOnly(settings.accountPolicies)],
    itemPolicies: [...merged.itemPolicies, ...localOnly(settings.itemPolicies)],
    customFieldReviews: [...merged.customFieldReviews, ...localOnly(settings.customFieldReviews)],
    ...(ssoMappings.length ? { ssoMappings } : {}),
    ...(codeSenders.length ? { codeSenders } : {}),
    ...(cardSiteDefaults.length ? { cardSiteDefaults } : {}),
    ...(popupPageSection ? {} : { popupPageSection: false }),
  };
}

/** The service holds only the synced part; it never stores device-local connections. */
const serviceDocument = ({
  popupPageSection,
  ssoMappings,
  codeSenders,
  cardSiteDefaults,
  ...lists
}: SyncedSettings): LocalSettings => ({
  connections: [],
  ...lists,
  // Left out while empty: an optional list that is absent holds none.
  ...(ssoMappings.length ? { ssoMappings } : {}),
  ...(codeSenders.length ? { codeSenders } : {}),
  ...(cardSiteDefaults.length ? { cardSiteDefaults } : {}),
  ...(popupPageSection ? {} : { popupPageSection: false }),
});

/** The synced part of the local settings as an exported file holds it (ADR 0040). */
export function exportedSettings(settings: LocalSettings): LocalSettings {
  return serviceDocument(syncedSettings(settings));
}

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
