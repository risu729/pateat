import {
  savedLoginBindingSchema,
  siteDefaultConnection,
  siteDefaultSchema,
  type VaultCatalog,
} from "@pateat/contracts";
import * as v from "valibot";
import type { Binding, SiteDefault, SyncedSettings } from "./synced";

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
export const unnamed = (synced: SyncedSettings) =>
  [...synced.siteDefaults, ...synced.bindings].some(
    (entry) => entry.accountName === undefined || entry.itemName === undefined,
  );
