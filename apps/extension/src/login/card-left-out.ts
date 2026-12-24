import {
  connectionAccount,
  customFieldReviewState,
  getItemEligibility,
  type LocalSettings,
  type LoginDetail,
  type VaultCatalog,
  type VaultConnectionMetadata,
} from "@pateat/contracts";
import {
  builtinSources,
  detailFieldIds,
  isCard,
  isCardDetail,
  MAX_DETAIL_CANDIDATES,
  readable,
} from "./details";
import type { LeftOutCards, LeftOutReason } from "./detail-wire";

/**
 * The cards the popup's list for `detail` leaves out, counted by why (ADR 0061 amendment of
 * 2026-12-24), from the device's catalog only: no value is read. `listed` is how many
 * candidates the list had before it was cut to `MAX_DETAIL_CANDIDATES`. A card in the
 * trash, archived or quarantined is the person's own choice and is not counted, nor is one
 * of an account this device does not use, or whose account cannot be told. Only card
 * details count; another detail gives `{}`.
 */
/** Reasons that refuse every item of a connection, not one card. */
const vaultWide = new Set<string>([
  "connection-missing",
  "connection-disabled",
  "vault-unavailable",
  "account-ambiguous",
]);

export function leftOutCards(
  settings: LocalSettings,
  catalog: VaultCatalog,
  connection: VaultConnectionMetadata,
  detail: LoginDetail,
  listed: number,
): LeftOutCards {
  const left: { -readonly [K in LeftOutReason]?: number } = {};
  if (!isCardDetail(detail)) return left;
  const add = (reason: LeftOutReason, count = 1) => {
    left[reason] = (left[reason] ?? 0) + count;
  };
  const source = builtinSources[detail][0];
  if (source === undefined) return left;
  const fieldIds = detailFieldIds(detail, source);
  const resolved = connectionAccount(settings, catalog, connection.id);
  // The same account connected twice lists its cards from the login item's connection.
  const sameAccount = (id: string) => {
    const other = connectionAccount(settings, catalog, id);
    return (
      resolved.ok &&
      other.ok &&
      other.account.provider === resolved.account.provider &&
      other.account.server === resolved.account.server &&
      other.account.userId === resolved.account.userId
    );
  };
  for (const other of catalog.connections) {
    if (other.id === connection.id || sameAccount(other.id)) continue;
    for (const item of other.items) {
      if (item.inactive || other.quarantinedItemIds?.includes(item.id) || !isCard(item)) continue;
      // Counted only when its own account's settings would list it.
      const eligibility = getItemEligibility(settings, catalog, other.id, item.id);
      if (eligibility.eligible && readable(detail, source, item, eligibility.fieldIds))
        add("other-account");
    }
  }
  for (const item of connection.items) {
    if (item.inactive || connection.quarantinedItemIds?.includes(item.id) || !isCard(item))
      continue;
    const fields = fieldIds.map((id) => item.fields.find((entry) => entry.id === id));
    if (fields.some((field) => field === undefined)) continue;
    const eligibility = getItemEligibility(settings, catalog, connection.id, item.id);
    // A vault whose settings cannot be told leaves out every card for no card's reason.
    if (!eligibility.eligible && vaultWide.has(eligibility.reason)) continue;
    if (fields.some((field) => field?.empty === true)) {
      add("no-value");
      continue;
    }
    if (eligibility.eligible) {
      // A card listed, or one whose field for the detail is excluded.
      if (!fieldIds.every((id) => eligibility.fieldIds.includes(id))) add("not-used");
      continue;
    }
    if (
      eligibility.reason === "item-not-selected" ||
      eligibility.reason === "item-excluded" ||
      eligibility.reason === "fields-excluded"
    )
      add("not-used");
    else if (eligibility.reason === "review-required" && resolved.ok)
      add(
        customFieldReviewState(settings, resolved.account, item) === "vault-stale"
          ? "vault-stale"
          : "review",
      );
  }
  if (listed > MAX_DETAIL_CANDIDATES) add("more", listed - MAX_DETAIL_CANDIDATES);
  return left;
}
