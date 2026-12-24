import { maxTargetUrlLength } from "@risu729/recludat-provider/metadata";
import {
  connectionUse,
  getItemEligibility,
  isSupportedSite,
  loginFieldFacts,
  parseSiteUrl,
  type LocalSettings,
  type VaultCatalog,
  type VaultItemMetadata,
} from "@pateat/contracts";
import type { UriCandidates } from "../crypto/wire";
import type { VaultResult } from "./record";

export type LiveUriMatcher = (
  connectionId: string,
  targetUrl: string,
  signal?: AbortSignal,
) => Promise<VaultResult<UriCandidates> | undefined>;
export type LiveSiteCandidate = {
  connectionId: string;
  itemId: string;
  snapshotId: string;
  matches: UriCandidates["candidates"][number]["matches"];
};
export type IncompleteSiteItem = {
  connectionId: string;
  itemId: string;
  /** URI rules that could not be evaluated, e.g. an unavailable default or oversized item. */
  reasons: string[];
};
export type LiveSiteCandidates =
  | {
      ok: true;
      origin: string;
      candidates: LiveSiteCandidate[];
      /** Eligible items with unevaluated rules; they may still belong to this page. */
      incompleteItems: IncompleteSiteItem[];
      /** Connections whose live snapshot could not answer; never treated as "no match". */
      unavailableConnections: { connectionId: string; reason: string }[];
      /**
       * Items that match the page, or whose rules could not all be evaluated, but that this
       * device may not use: excluded, outside the selected folders, collections or items,
       * waiting for a custom-field review, with every field excluded, or quarantined. Never a candidate; counted so a
       * caller that needs the page's only matching item can tell one is left out.
       */
      leftOutItems: number;
    }
  | { ok: false; reason: "invalid-url" | "url-too-long" };

/** A custom field that names an identity provider (ADR 0026): `SSO`, then `SSO 2`, `SSO 3`. */
const SSO_FIELD_NAME = /^SSO(?: (?:[2-9]|[1-9]\d+))?$/;

/**
 * Whether the item signs in only through an identity provider (ADR 0026): a Text or Hidden
 * `SSO` field this device may use, and no login password it may use (`loginFieldFacts`).
 * Its username is the provider's account. An item with a password as well keeps its own
 * password login (ADR 0026, amended 2026-11-07), and an excluded `SSO` field means no SSO.
 * Only field names and the catalog's `empty` flags are read, never a value.
 */
export function signsInOnlyThroughProvider(
  item: Pick<VaultItemMetadata, "fields">,
  usableFieldIds: readonly string[],
): boolean {
  if (loginFieldFacts(item, usableFieldIds).password) return false;
  const usable = new Set(usableFieldIds);
  return item.fields.some(
    (field) =>
      usable.has(field.id) &&
      (field.kind === "text" || field.kind === "hidden") &&
      field.name !== null &&
      SSO_FIELD_NAME.test(field.name),
  );
}

/** Provider URI matches for one page, narrowed by local settings before anything else.
 * Matches are candidate scope only: they never become `allowedOrigins`, site defaults,
 * or a field grant, and account/recipe/document checks still gate any release.
 * Callers must not pass a per-navigation signal: host cancellation retires the whole
 * session, so aborting a page query would lock the vault.
 */
export async function findLiveSiteCandidates(input: {
  settings: LocalSettings;
  catalog: VaultCatalog;
  url: string;
  match: LiveUriMatcher;
  signal?: AbortSignal;
}): Promise<LiveSiteCandidates> {
  const { settings, catalog, url } = input;
  // Longer than Chromium allows; a vault would refuse it as an invalid request.
  if (url.length > maxTargetUrlLength) return { ok: false, reason: "url-too-long" };
  const parsed = parseSiteUrl(url);
  if (!parsed) return { ok: false, reason: "invalid-url" };
  // A hostname Pateat does not run on never reaches vault matching. An exclusion rule
  // only pauses automatic login, so its pages still list their matches (ADR 0062).
  if (!isSupportedSite(url)) return { ok: false, reason: "invalid-url" };
  const candidates: LiveSiteCandidate[] = [];
  const incompleteItems: IncompleteSiteItem[] = [];
  const unavailableConnections: { connectionId: string; reason: string }[] = [];
  let leftOutItems = 0;
  for (const connection of catalog.connections) {
    // A paired device waits for its first settings sync before searching any vault.
    if (catalog.settingsSyncPending) {
      unavailableConnections.push({ connectionId: connection.id, reason: "settings-sync-pending" });
      continue;
    }
    const use = connectionUse(settings, catalog, connection.id);
    if (use === "disabled") continue;
    // Nobody is signed in to it here: its items are not looked for, and the other
    // connections' matches are used alone (owner, 2026-12-24, ADR 0023).
    if (connection.signedOut) continue;
    // Its synced exclusions may be meant for this account; it is not searched without them.
    if (use === "account-ambiguous") {
      unavailableConnections.push({ connectionId: connection.id, reason: use });
      continue;
    }
    if (
      !connection.snapshotId ||
      (connection.state !== "ready" && connection.state !== "review-required")
    ) {
      unavailableConnections.push({
        connectionId: connection.id,
        reason: connection.state ?? "snapshot-unavailable",
      });
      continue;
    }
    // A ready vault whose account is unknown cannot be checked against its synced policy.
    if (use === "vault-unavailable") {
      unavailableConnections.push({ connectionId: connection.id, reason: use });
      continue;
    }
    let result: VaultResult<UriCandidates> | undefined;
    try {
      // Sequential: each connection shares the bounded native host.
      // eslint-disable-next-line no-await-in-loop
      result = await input.match(connection.id, url, input.signal);
    } catch {
      result = undefined;
    }
    if (!result?.ok) {
      unavailableConnections.push({
        connectionId: connection.id,
        reason: result?.error.code ?? "unavailable",
      });
      continue;
    }
    // Settings and catalog describe one accepted snapshot; a different one needs reconciliation.
    if (
      result.data.connectionId !== connection.id ||
      result.data.snapshotId !== connection.snapshotId ||
      result.data.targetOrigin !== parsed.origin
    ) {
      unavailableConnections.push({ connectionId: connection.id, reason: "stale-snapshot" });
      continue;
    }
    const eligible = (itemId: string) =>
      !connection.quarantinedItemIds?.includes(itemId) &&
      getItemEligibility(settings, catalog, connection.id, itemId).eligible;
    const incomplete = new Map<string, Set<string>>();
    const leftOut = new Set<string>();
    const note = (itemId: string, reason: string) => {
      if (!eligible(itemId)) {
        leftOut.add(itemId);
        return;
      }
      incomplete.getOrInsertComputed(itemId, () => new Set<string>()).add(reason);
    };
    // Pateat matches only http and https URIs, so a non-web scheme or malformed URI never
    // matches a page and does not make the item incomplete. The pinned clients can match
    // some non-web URIs with a hostname, such as ftp://, under Domain or Host.
    for (const entry of result.data.unavailableUris)
      if (entry.reason !== "unsupported-uri-scheme" && entry.reason !== "invalid-uri")
        note(entry.itemId, entry.reason);
    for (const itemId of result.data.unavailableItemIds) note(itemId, "item-unavailable");
    for (const [itemId, reasons] of incomplete)
      incompleteItems.push({ connectionId: connection.id, itemId, reasons: [...reasons] });
    for (const entry of result.data.candidates) {
      if (!eligible(entry.itemId)) {
        leftOut.add(entry.itemId);
        continue;
      }
      candidates.push({
        connectionId: connection.id,
        itemId: entry.itemId,
        snapshotId: result.data.snapshotId,
        matches: entry.matches,
      });
    }
    leftOutItems += leftOut.size;
  }
  return {
    ok: true,
    origin: parsed.origin,
    candidates,
    incompleteItems,
    unavailableConnections,
    leftOutItems,
  };
}
