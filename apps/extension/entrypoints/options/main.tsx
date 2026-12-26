import { followLanguagePreference, followLanguageMetadata } from "../../src/i18n";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { browser } from "wxt/browser";
import { SettingsApp } from "../../src/options/settings-app";
import { createMetadataQueryClient, createSettingsClient } from "../../src/options/client";
import { createConnectionClient } from "../../src/options/connection-client";
import { createDeviceModelClient } from "../../src/options/device-model";
import { createServiceClient } from "../../src/options/service-client";
import { createTransferClient } from "../../src/options/transfer";
import {
  requestWindowsPermission,
  windowsPermitted,
  WITHDRAW_WINDOWS,
} from "../../src/login/windows-permission";
import { sendMessage } from "../../src/messaging/protocol";
import { followThemePreference } from "../../src/theme";
import { followProfileTheme } from "../../src/theme-profile";
// oxlint-disable-next-line import/no-unassigned-import -- Bundle the options page stylesheet.
import "./style.css";

// The theme is set before the first render from this origin's copy, then follows the synced
// profile setting.
followThemePreference();
followProfileTheme();
// The stored language is read before the first render, so no English text flashes.
await followLanguagePreference();
followLanguageMetadata("Pateat settings");

const root = document.getElementById("root");
if (!root) throw new Error("Missing options root");
const connectionClient = createConnectionClient({
  connect: (name) => browser.runtime.connect({ name }),
  requestPermission: (origins) => browser.permissions.request({ origins }),
});

createRoot(root).render(
  <QueryClientProvider client={createMetadataQueryClient()}>
    <SettingsApp
      client={createSettingsClient((message) => sendMessage("settings", message))}
      connectionClient={connectionClient}
      vaultTimeout
      deviceModelClient={createDeviceModelClient()}
      loginWindowsClient={{
        permitted: windowsPermitted,
        request: requestWindowsPermission,
        withdraw: async () => (await sendMessage("login", { type: WITHDRAW_WINDOWS })) === true,
      }}
      transferClient={createTransferClient((message) => sendMessage("settings", message))}
      serviceClient={createServiceClient({
        send: (message) => sendMessage("service", message),
        openTab: (url) => browser.tabs.create({ url }),
        // Chrome match patterns do not carry ports; site access is granted per host.
        requestSiteAccess: (origin) =>
          browser.permissions.request({ origins: [`https://${new URL(origin).hostname}/*`] }),
      })}
    />
  </QueryClientProvider>,
);
