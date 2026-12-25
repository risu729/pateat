import type { LocalVaultMetadata } from "@risu729/recludat-provider";
import type { VaultCatalog, VaultServer } from "@pateat/contracts";

/** The settings catalog's entry for an open vault's metadata projection. */
export function catalogEntry(
  connectionId: string,
  connectionLabel: string,
  server: VaultServer,
  projected: LocalVaultMetadata,
  unreadableItemIds: readonly string[] = [],
): VaultCatalog["connections"][number] {
  return {
    id: connectionId,
    label: connectionLabel,
    provider: "bitwarden",
    server,
    userId: projected.userId,
    snapshotId: projected.snapshotId,
    ...(unreadableItemIds.length ? { unreadableItemIds: unreadableItemIds.slice(0, 10_000) } : {}),
    groups: projected.groups,
    items: projected.items.map((item) => ({
      id: item.id,
      label: item.label,
      allowedOrigins: [],
      ...(item.inactive ? { inactive: true as const } : {}),
      groupIds: item.groupIds,
      ...(item.reprompt ? { reprompt: true as const } : {}),
      fields: item.fields.map(({ id, label, name, kind, linkedFieldId, empty, totpSeed }) => ({
        id,
        label,
        name,
        kind,
        ...(linkedFieldId ? { linkedFieldId } : {}),
        ...(empty ? { empty } : {}),
        ...(totpSeed ? { totpSeed } : {}),
      })),
    })),
  };
}
