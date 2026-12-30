import {
  localSettingsSchema,
  MAX_SETTINGS_DOCUMENT_BYTES,
  settingsDocumentBytes,
  syncSettingsStateSchema,
  pagePermissionDocument,
  type LocalSettings,
  type SavedLoginBinding,
  type SyncSettingsState,
  type SyncSettingsWrite,
} from "@pateat/contracts";
import * as v from "valibot";
import { hasProfile } from "./profile-store";

/**
 * Profile parts are explicit so shared bindings cannot accidentally become policy. Automatic
 * login in private windows (ADR 0062) says how the profile's browsers log in, as its site
 * rules do, so it is a profile part too; absent while off. So are what its devices send to
 * the service on their own (ADR 0055), the passkey flags they claim (ADR 0007), the vault
 * timeout (ADR 0075), the pages' language and theme, the spend limits of a device's own
 * key (ADR 0040) and the default cards (ADR 0035 amendment of 2026-12-11): settings are
 * synced by default (ADR 0024).
 */
export const profileDocument = (document: LocalSettings) => ({
  accountPolicies: document.accountPolicies,
  itemPolicies: document.itemPolicies,
  customFieldReviews: document.customFieldReviews,
  excludedSites: document.excludedSites,
  ...pagePermissionDocument(document),
  repromptSites: document.repromptSites,
  // Allowed sites that are empty and off are left out, which reads back the same (ADR 0077).
  ...(document.allowedSites?.length ? { allowedSites: document.allowedSites } : {}),
  ...(document.allowedSitesEnabled ? { allowedSitesEnabled: true } : {}),
  passkeyBrowserSites: document.passkeyBrowserSites,
  siteDefaults: document.siteDefaults,
  ...(document.loginInPrivateWindows ? { loginInPrivateWindows: true as const } : {}),
  // Absent while at their defaults (sending on; passkey flags both `always`; vault timeout
  // never with lock; language and theme following the browser; spend limits 5 and 100).
  ...(document.serviceReports ? { serviceReports: document.serviceReports } : {}),
  ...(document.passkeyPolicy ? { passkeyPolicy: document.passkeyPolicy } : {}),
  ...(document.vaultTimeout ? { vaultTimeout: document.vaultTimeout } : {}),
  ...(document.language ? { language: document.language } : {}),
  ...(document.theme ? { theme: document.theme } : {}),
  ...(document.modelSpendLimits ? { modelSpendLimits: document.modelSpendLimits } : {}),
  // Kept only while it hides the popup's page status; absent means shown.
  ...(document.popupPageSection === false && { popupPageSection: false }),
  // The default cards the person set (ADR 0035 amendment of 2026-12-11); absent while none.
  ...(document.cardSiteDefaults?.length ? { cardSiteDefaults: document.cardSiteDefaults } : {}),
  ...(document.cardDefault ? { cardDefault: document.cardDefault } : {}),
});

/**
 * The owner's parts, shared by every profile (ADR 0076): account bindings, the links to
 * the items that hold a login's personal details (ADR 0061), which name vault items and
 * fields per site as bindings do, the mappings from a site account's SSO method to its
 * identity provider's item and sign-in origin (ADR 0085), and the senders learned for a
 * site's codes and those whose sign-in links the person always opens (ADR 0092), which say
 * who sends a site's mail and SMS whatever profile a device uses. So are the fields whose value a
 * site refused (ADR 0061 amendment of 2026-12-30), which no device sends again.
 */
export const ownerDocument = (document: LocalSettings) => ({
  bindings: document.bindings,
  detailLinks: document.detailLinks,
  ssoMappings: document.ssoMappings,
  codeSenders: document.codeSenders,
  linkSenders: document.linkSenders,
  refusedDetailValues: document.refusedDetailValues,
});

/** The exact document read back and uploaded, including schema defaults. */
function composeSettings(
  shared: Partial<ReturnType<typeof ownerDocument>>,
  profile: Partial<ReturnType<typeof profileDocument>>,
): LocalSettings {
  return v.parse(localSettingsSchema, {
    connections: [],
    accountPolicies: [],
    itemPolicies: [],
    customFieldReviews: [],
    excludedSites: [],
    repromptSites: [],
    siteDefaults: [],
    ...profile,
    bindings: shared.bindings,
    ...(shared.detailLinks ? { detailLinks: shared.detailLinks } : {}),
    ...(shared.ssoMappings ? { ssoMappings: shared.ssoMappings } : {}),
    ...(shared.codeSenders ? { codeSenders: shared.codeSenders } : {}),
    ...(shared.linkSenders ? { linkSenders: shared.linkSenders } : {}),
    ...(shared.refusedDetailValues ? { refusedDetailValues: shared.refusedDetailValues } : {}),
  });
}

/** The owner's stored shared parts; before the first write there are no bindings. */
const storedShared = (document: string | null): Partial<ReturnType<typeof ownerDocument>> =>
  document ? JSON.parse(document) : { bindings: [] };

/**
 * UTF-8 bytes of the composed document, or undefined when stored parts no longer compose:
 * a stored document that fails to parse or no longer passes the schema.
 */
function composedBytes(
  shared: () => Partial<ReturnType<typeof ownerDocument>>,
  profile: () => Partial<ReturnType<typeof profileDocument>>,
): number | undefined {
  try {
    return settingsDocumentBytes(composeSettings(shared(), profile()));
  } catch {
    return undefined;
  }
}

/**
 * Reads the profile and the owner's shared parts at the owner's revision in one statement. A
 * profile with no document of its own yet answers `newProfile`, so the first device to
 * sync it keeps its own entries (ADR 0076). For a paired device, `written` is the
 * `writeId` of its own last stored write, read in the same statement.
 */
export async function readSettings(
  db: D1Database,
  ownerId: string,
  profileId: string,
  deviceId: string | null = null,
): Promise<SyncSettingsState> {
  const row = await db
    .prepare(`SELECT s.revision, s.document AS shared, p.document,
      (SELECT settings_write_id FROM devices WHERE id = ? AND owner_id = p.owner_id) AS written
    FROM profiles p LEFT JOIN settings s ON s.owner_id = p.owner_id
    WHERE p.owner_id = ? AND p.id = ? AND p.deleted_at IS NULL`)
    .bind(deviceId, ownerId, profileId)
    .first<{
      revision: number | null;
      shared: string | null;
      document: string | null;
      written: string | null;
    }>();
  if (!row) throw new Error("profile-not-found");
  const shared = storedShared(row.shared);
  const profile: Partial<ReturnType<typeof profileDocument>> = row.document
    ? JSON.parse(row.document)
    : {};
  return v.parse(syncSettingsStateSchema, {
    version: 1,
    profileId,
    revision: row.revision ?? 0,
    settings: row.revision ? composeSettings(shared, profile) : null,
    ...(row.revision && !row.document ? { newProfile: true } : {}),
    ...(row.written === null ? {} : { written: row.written }),
  });
}

/**
 * The slots of the owner's saved bindings for one recipe of one origin, every account's,
 * for naming a generated page's custom-field slots (ADR 0027, amended 2026-10-19): only
 * slot names and field references, never the item or account a binding names. Bindings
 * are shared by every profile.
 */
export async function recipeBindingSlots(
  db: D1Database,
  ownerId: string,
  origin: string,
  recipeId: string,
): Promise<Pick<SavedLoginBinding, "slots">[]> {
  const row = await db
    .prepare("SELECT document FROM settings WHERE owner_id = ?")
    .bind(ownerId)
    .first<{ document: string | null }>();
  const bindings: SavedLoginBinding[] = row?.document
    ? (JSON.parse(row.document).bindings ?? [])
    : [];
  return bindings.flatMap((binding) =>
    binding.origin === origin && binding.recipeId === recipeId ? [{ slots: binding.slots }] : [],
  );
}

/**
 * A refused write's answer: the current state of the profile the writer now syncs, or
 * nothing when that profile was deleted.
 */
async function conflict(
  db: D1Database,
  ownerId: string,
  profileId: string,
  writer: string | null,
): Promise<{ ok: false; current: SyncSettingsState | undefined }> {
  const currentProfile = writer
    ? await db
        .prepare("SELECT profile_id FROM devices WHERE owner_id = ? AND id = ?")
        .bind(ownerId, writer)
        .first<{ profile_id: string }>()
    : null;
  const target = currentProfile?.profile_id ?? profileId;
  return {
    ok: false,
    current: (await hasProfile(db, ownerId, target))
      ? await readSettings(db, ownerId, target, writer)
      : undefined,
  };
}

/**
 * One owner revision covers the owner's shared parts and every profile. D1 batches are
 * atomic.
 */
export async function writeSettings(
  db: D1Database,
  ownerId: string,
  profileId: string,
  write: SyncSettingsWrite,
  writer: string | null,
): Promise<
  | { ok: true; state: SyncSettingsState }
  | { ok: false; error: "settings_limit" }
  /** `current` is missing when the profile was deleted meanwhile. */
  | { ok: false; current: SyncSettingsState | undefined }
> {
  // One statement reads every live profile and the owner's shared parts at the same owner
  // revision. The CAS below refuses an intervening settings write, profile copy, deletion
  // or device reassignment. ensureProfile only adds an empty profile: its composition
  // cannot exceed this write's.
  const profiles = await db
    .prepare(`SELECT p.id, p.document, s.document AS shared, COALESCE(s.revision, 0) AS revision
      FROM profiles p LEFT JOIN settings s ON s.owner_id = p.owner_id
      WHERE p.owner_id = ? AND p.deleted_at IS NULL`)
    .bind(ownerId)
    .all<{ id: string; document: string | null; shared: string | null; revision: number }>();
  // Without the profile, or at another revision, the CAS would fail or, if a concurrent
  // write reached `expectedRevision` meanwhile, commit a composition never checked here.
  if (
    !profiles.results.some((profile) => profile.id === profileId) ||
    profiles.results.some((profile) => profile.revision !== write.expectedRevision)
  )
    return conflict(db, ownerId, profileId, writer);
  const shared = ownerDocument(write.settings);
  const written = profileDocument(write.settings);
  // A write may not grow any live profile's composition past the limit. One already over
  // it, as stored before the limit covered every profile, does not block writes that
  // leave it as large or make it smaller.
  const tooLarge = profiles.results.some((profile) => {
    const stored = () => (profile.document ? JSON.parse(profile.document) : {});
    const next = composedBytes(() => shared, profile.id === profileId ? () => written : stored);
    // Another profile whose stored document no longer composes cannot be read back
    // either; it is skipped rather than failing every write. Its own next write is
    // checked in full.
    if (next === undefined || next <= MAX_SETTINGS_DOCUMENT_BYTES) return false;
    // The written profile always stays within the limit, as the route schemas also ensure.
    if (profile.id === profileId) return true;
    // When the stored parts no longer compose, the write must stay within the limit.
    const current = composedBytes(() => storedShared(profile.shared), stored) ?? 0;
    return next > current;
  });
  if (tooLarge) return { ok: false, error: "settings_limit" };
  // Both statements use the exact same compare-and-swap predicate. The profile write
  // runs first; changes() gates the revision write so losing writers update neither, and
  // the revision write's changes() gates the writing device's record of it (`written`).
  const results = await db.batch([
    db
      .prepare(`UPDATE profiles SET document = ? WHERE owner_id = ? AND id = ? AND deleted_at IS NULL
      AND COALESCE((SELECT revision FROM settings WHERE owner_id = ?), 0) = ?
      AND (? IS NULL OR EXISTS (SELECT 1 FROM devices WHERE id = ? AND owner_id = ? AND profile_id = ?))`)
      .bind(
        JSON.stringify(written),
        ownerId,
        profileId,
        ownerId,
        write.expectedRevision,
        writer,
        writer,
        ownerId,
        profileId,
      ),
    db
      .prepare(`INSERT INTO settings (owner_id, revision, document, updated_at, updated_by_device_id)
      SELECT ?, ?, ?, ?, ? WHERE changes() = 1
      ON CONFLICT(owner_id) DO UPDATE SET revision = excluded.revision,
        document = excluded.document, updated_at = excluded.updated_at,
        updated_by_device_id = excluded.updated_by_device_id`)
      .bind(ownerId, write.expectedRevision + 1, JSON.stringify(shared), Date.now(), writer),
    db
      .prepare(
        "UPDATE devices SET settings_write_id = ? WHERE id = ? AND owner_id = ? AND changes() = 1",
      )
      .bind(write.writeId ?? null, writer, ownerId),
  ]);
  if (results[1]?.meta.changes !== 1) return conflict(db, ownerId, profileId, writer);
  return {
    ok: true,
    state: {
      version: 1,
      profileId,
      revision: write.expectedRevision + 1,
      settings: write.settings,
      ...(writer === null || write.writeId === undefined ? {} : { written: write.writeId }),
    },
  };
}
