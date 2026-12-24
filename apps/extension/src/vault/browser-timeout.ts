import { browser } from "wxt/browser";
import { settingChanged } from "../profile-setting";
import { SETTINGS_STORAGE_KEY } from "../settings";
import { sessionValue } from "../storage";
import {
  createVaultTimeout,
  IDLE_DETECTION_SECONDS,
  VAULT_ACTIVITY_KEY,
  VAULT_TIMEOUT_ALARM,
} from "./timeout";

/**
 * The vault timeout (ADR 0075) in the service worker, with Chrome's alarm, idle detection
 * and storage events. Called while the worker starts, so its listeners are there for the
 * event that woke it. The worker's alarm listener runs the check of `VAULT_TIMEOUT_ALARM`.
 */
export function createBrowserVaultTimeout(
  options: Pick<
    Parameters<typeof createVaultTimeout>[0],
    "setting" | "timeOut" | "keepKeys" | "report"
  >,
) {
  const vaultTimeout = createVaultTimeout({
    ...options,
    activity: sessionValue(VAULT_ACTIVITY_KEY),
    schedule: async (when) => {
      if (when === undefined) await browser.alarms.clear(VAULT_TIMEOUT_ALARM);
      else await browser.alarms.create(VAULT_TIMEOUT_ALARM, { when });
    },
  });
  // Each worker start checks first, so a restart locks before anything uses a vault, then
  // moves any key a changed setting left in the wrong place.
  void vaultTimeout
    .check()
    .catch(() => undefined)
    .then(() => vaultTimeout.apply())
    .catch(() => undefined);
  browser.storage.onChanged.addListener((changes, area) => {
    const snapshot = changes[SETTINGS_STORAGE_KEY];
    if (
      area === "local" &&
      snapshot &&
      settingChanged("vaultTimeout", snapshot.newValue, snapshot.oldValue)
    )
      void vaultTimeout.changed().catch(() => undefined);
  });
  // "On system idle" and "On system lock", as the official extension detects them.
  browser.idle.setDetectionInterval(IDLE_DETECTION_SECONDS);
  browser.idle.onStateChanged.addListener((state) => {
    void vaultTimeout.idle(state).catch(() => undefined);
  });
  return vaultTimeout;
}
