import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { i18n } from "../../apps/extension/src/i18n";
import {
  createMetadataQueryClient,
  type SettingsClient,
} from "../../apps/extension/src/options/client";
import {
  LoginWindows,
  type LoginWindowsClient,
} from "../../apps/extension/src/options/login-windows";
import { SettingsApp } from "../../apps/extension/src/options/settings-app";
import { PageStatusSection } from "../../apps/extension/src/popup/page-status";
import {
  createDefaultSettings,
  DUMMY_VAULT_CATALOG,
  type SettingsResponse,
} from "../../packages/contracts/src/index";

afterEach(async () => {
  await cleanup();
  window.location.hash = "";
  await i18n.changeLanguage("en");
});

/** Chrome's permission, as the settings page reads and changes it. */
function permission(granted = false) {
  const state = { granted, gives: true, takes: true };
  return {
    state,
    permitted: vi.fn<LoginWindowsClient["permitted"]>(async () => state.granted),
    request: vi.fn<LoginWindowsClient["request"]>(async () => {
      if (state.gives) state.granted = true;
      return state.gives;
    }),
    withdraw: vi.fn<LoginWindowsClient["withdraw"]>(async () => {
      if (state.takes) state.granted = false;
      return state.takes;
    }),
  };
}

const button = (name: string) => page.getByRole("button", { name });
const panel = (client: LoginWindowsClient) =>
  render(
    <QueryClientProvider client={createMetadataQueryClient()}>
      <LoginWindows client={client} />
    </QueryClientProvider>,
  );

test("the settings ask for the windows permission in the click and take it back", async () => {
  const client = permission();
  await panel(client);
  await expect.element(page.getByText(/^Off: Chrome may block such a window\./u)).toBeVisible();
  // What Chrome's own question says is broader than what Pateat does.
  await expect
    .element(page.getByText(/^Chrome's question names more than Pateat uses/u))
    .toBeVisible();
  expect(client.request).not.toHaveBeenCalled();
  const allow = button("Allow windows during login").element() as HTMLButtonElement;
  allow.click();
  // Chrome refuses a question asked after the click's own task.
  expect(client.request).toHaveBeenCalledOnce();
  await expect.element(page.getByText(/it lets that site alone open windows/u)).toBeVisible();
  await button("Stop allowing windows").click();
  await expect.element(button("Allow windows during login")).toBeVisible();
  expect(client.withdraw).toHaveBeenCalledOnce();
  expect(client.request).toHaveBeenCalledOnce();
});

test("the settings say when Chrome's permission did not change", async () => {
  const client = permission();
  client.state.gives = false;
  await panel(client);
  await button("Allow windows during login").click();
  const refused = page.getByText("Chrome did not give the permission, so nothing changed.");
  await expect.element(refused).toBeVisible();
  await expect.element(page.getByText(/^Off: Chrome may block such a window\./u)).toBeVisible();
  client.state.gives = true;
  await button("Allow windows during login").click();
  await expect.element(button("Stop allowing windows")).toBeVisible();
  await expect.element(refused).not.toBeInTheDocument();
  client.withdraw.mockRejectedValueOnce(new Error("synthetic"));
  await button("Stop allowing windows").click();
  await expect
    .element(page.getByText("Pateat could not give the permission back. Try again."))
    .toBeVisible();
  await expect.element(button("Stop allowing windows")).toBeVisible();
});

test("the settings show the windows section where the page can ask, and open at it", async () => {
  const snapshot: Extract<SettingsResponse, { ok: true }> = {
    version: 1,
    ok: true,
    snapshot: { version: 1, revision: 0, settings: createDefaultSettings() },
    catalog: structuredClone(DUMMY_VAULT_CATALOG),
  };
  const client = {
    getSettings: vi.fn<SettingsClient["getSettings"]>().mockResolvedValue(snapshot),
    saveSettings: vi.fn<SettingsClient["saveSettings"]>(),
    findSiteAccounts: vi.fn<SettingsClient["findSiteAccounts"]>(),
  };
  window.location.hash = "#login-windows";
  await render(
    <QueryClientProvider client={createMetadataQueryClient()}>
      <SettingsApp client={client} loginWindowsClient={permission()} />
    </QueryClientProvider>,
  );
  await expect.element(button("Allow windows during login")).toHaveFocus();
  await expect
    .element(page.getByRole("link", { name: "Windows opened at login" }))
    .toBeInTheDocument();
  await cleanup();
  await render(
    <QueryClientProvider client={createMetadataQueryClient()}>
      <SettingsApp client={client} />
    </QueryClientProvider>,
  );
  await expect.element(page.getByRole("link", { name: "Private windows" })).toBeInTheDocument();
  await expect
    .element(page.getByRole("link", { name: "Windows opened at login" }))
    .not.toBeInTheDocument();
});

const LINK = "Or let Pateat allow windows during its logins, in settings";
/** The popup's status of a tab whose login may wait for a window Chrome blocked. */
async function status(granted: boolean, passkeyFormShown = true) {
  const host = {
    windowsPermitted: vi.fn(async () => granted),
    openSettings: vi.fn<(section?: string) => void>(),
  };
  await render(
    <QueryClientProvider client={createMetadataQueryClient()}>
      <PageStatusSection
        status={{
          ok: true,
          origin: "https://member.example",
          recipe: "page",
          login: {
            state: "awaiting-result",
            ...(passkeyFormShown ? { passkeyFormShown: true as const } : {}),
          },
        }}
        windowPermission={host}
      />
    </QueryClientProvider>,
  );
  return host;
}

test("the popup's hint of a blocked window leads to the setting that allows it", async () => {
  const host = await status(false);
  // The person's own way in Chrome stays the first advice.
  await expect.element(page.getByText(/allow pop-ups/u)).toBeVisible();
  await page.getByRole("link", { name: LINK }).click();
  expect(host.openSettings).toHaveBeenCalledExactlyOnceWith("login-windows");
});

test("the popup offers no setting that is on already, or without the hint", async () => {
  const granted = await status(true);
  await expect.element(page.getByText(/allow pop-ups/u)).toBeVisible();
  await vi.waitFor(() => expect(granted.windowsPermitted).toHaveBeenCalled());
  await expect.element(page.getByRole("link", { name: LINK })).not.toBeInTheDocument();
  await cleanup();
  const without = await status(false, false);
  await expect.element(page.getByRole("link", { name: LINK })).not.toBeInTheDocument();
  expect(without.windowsPermitted).not.toHaveBeenCalled();
});

test("the setting and the popup's link are translated", async () => {
  await i18n.changeLanguage("ja");
  await panel(permission());
  await expect.element(button("ログイン中のウィンドウを許可")).toBeVisible();
  await status(false);
  await expect
    .element(
      page.getByRole("link", { name: "または、設定でログイン中のウィンドウを Pateat に許可する" }),
    )
    .toBeVisible();
});
