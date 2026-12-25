import type { VaultCatalog } from "@pateat/contracts";
import { unsearchedCode } from "./steps";

/**
 * Refuses a login whose chosen item the catalog does not hold, as when a saved default names
 * one deleted since (`item-missing`) or one this device cannot read (`item-unreadable`,
 * #2345), unless its vault or the first settings sync (ADR 0023) keeps every item back.
 */
export function withoutItem(
  catalog: VaultCatalog,
  connection: VaultCatalog["connections"][number] | undefined,
  itemId: string,
) {
  if (connection?.userId && !catalog.settingsSyncPending)
    return {
      ok: false as const,
      reason: connection.unreadableItemIds?.includes(itemId.toLowerCase())
        ? ("item-unreadable" as const)
        : ("item-missing" as const),
    };
  return {
    ok: false as const,
    reason: "vault-unavailable" as const,
    detail: catalog.settingsSyncPending
      ? "settings-sync-pending"
      : unsearchedCode(connection?.state ?? "vault-unavailable"),
  };
}
