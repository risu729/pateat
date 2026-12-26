import {
  siteDefaultConnection,
  siteDefaultLost,
  type LocalSettings,
  type SettingsResponse,
  type SiteDefault,
} from "@pateat/contracts";
import type { Runtime } from "./state";

/** The log detail of a choice among several accounts while the default's item is gone. */
export const DEFAULT_ITEM_GONE = "default-item-gone";

/** The refusal of a login whose saved default's item cannot be used, and nothing else is. */
export const LOST_REASON = { gone: "item-missing", unreadable: "item-unreadable" } as const;

/** A page origin's saved default, and why it is no account to use when it is not. */
export type SavedDefault = {
  /** The default a login of the origin uses. */
  usable?: SiteDefault;
  /**
   * Its open vault no longer holds its item (`gone`), so the origin's account is chosen as
   * without a default (ADR 0025, amendment of 2026-12-25), and the saved one stays until a
   * pick in the popup replaces it; or this device cannot read the item (`unreadable`), so
   * only a pick logs in.
   */
  lost?: "gone" | "unreadable";
};

/**
 * Reads a saved default for a login. In a managed browser (ADR 0093) it always stays the
 * account, so a login of a lost one is refused rather than run with another account.
 */
export function savedDefault(
  rt: Runtime,
  catalog: Extract<SettingsResponse, { ok: true }>["catalog"],
  saved: LocalSettings["siteDefaults"][number] | undefined,
): SavedDefault {
  if (!saved) return {};
  const lost = rt.options.agentAccounts ? undefined : siteDefaultLost(saved, catalog);
  return lost ? { lost } : { usable: saved };
}

/**
 * Whether the origin has a saved default that decides its next login, so a choice the popup
 * offers ends. One whose item is gone decides nothing, and while its vault cannot tell, as
 * when it is locked, the offered choice stays.
 */
export function defaultDecides(
  rt: Runtime,
  { snapshot, catalog }: Extract<SettingsResponse, { ok: true }>,
  origin: string,
): boolean {
  // In a managed browser the agent may not have known of the other accounts (ADR 0093).
  if (rt.options.agentAccounts) return false;
  const saved = snapshot.settings.siteDefaults.find((entry) => entry.origin === origin);
  if (!saved || catalog.settingsSyncPending) return false;
  if (savedDefault(rt, catalog, saved).lost === "gone") return false;
  const mapped = siteDefaultConnection(saved, catalog);
  if (!mapped.ok) return mapped.reason !== "vault-unavailable";
  const state = catalog.connections.find((entry) => entry.id === mapped.connectionId)?.state;
  return state !== "locked" && state !== "unavailable";
}
