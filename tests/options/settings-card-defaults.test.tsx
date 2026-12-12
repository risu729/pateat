import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import {
  createMetadataQueryClient,
  type SettingsClient,
} from "../../apps/extension/src/options/client";
import { i18n } from "../../apps/extension/src/i18n";
import { SettingsApp } from "../../apps/extension/src/options/settings-app";
import {
  createDefaultSettings,
  type LocalSettings,
  type SettingsResponse,
  type VaultCatalog,
} from "../../packages/contracts/src/index";

// The settings page's default cards (ADR 0035 amendment of 2026-12-11): the one for all
// sites, chosen here, and each site's, set in the popup and removed here. Synthetic vaults,
// labels and sites only.

const cardItem = (id: string, label: string) => ({
  id,
  label,
  allowedOrigins: [],
  groupIds: [],
  fields: [{ id: "card.number", label: "Number", name: null, kind: "text" as const }],
});
const catalog: VaultCatalog = {
  connections: [
    {
      id: "demo-personal",
      label: "Demo personal vault",
      provider: "dummy",
      server: "cloud-us",
      userId: "demo-personal-account",
      groups: [],
      items: [cardItem("visa", "Demo Visa"), cardItem("amex", "Demo Amex")],
    },
  ],
};
const ref = (itemId: string) => ({
  provider: "dummy",
  server: "cloud-us" as const,
  userId: "demo-personal-account",
  itemId,
});

function client(parts: Partial<LocalSettings> = {}, vaults: VaultCatalog = catalog) {
  const response = (revision: number, settings: LocalSettings) =>
    ({
      version: 1,
      ok: true,
      snapshot: { version: 1, revision, settings: structuredClone(settings) },
      catalog: structuredClone(vaults),
    }) satisfies Extract<SettingsResponse, { ok: true }>;
  return {
    findSiteAccounts: vi.fn<SettingsClient["findSiteAccounts"]>(),
    getSettings: vi
      .fn<SettingsClient["getSettings"]>()
      .mockResolvedValue(response(0, { ...createDefaultSettings(vaults), ...parts })),
    saveSettings: vi
      .fn<SettingsClient["saveSettings"]>()
      .mockImplementation(async (request) =>
        response(request.expectedRevision + 1, request.settings),
      ),
  };
}

async function mount(settings: ReturnType<typeof client>) {
  await render(
    <QueryClientProvider client={createMetadataQueryClient()}>
      <SettingsApp client={settings} />
    </QueryClientProvider>,
  );
  // The panel shows once the saved settings are loaded.
  const panel = page.getByRole("region", { name: i18n.language === "ja" ? "カード" : "Cards" });
  await expect.element(panel).toBeVisible();
  return panel;
}

afterEach(async () => {
  await i18n.changeLanguage("en");
  await cleanup();
});

test("chooses and clears the default card for all sites", async () => {
  const settings = client();
  const panel = await mount(settings);
  const select = panel.getByRole("combobox", { name: "Default card for all sites" });
  await expect.element(select).toHaveValue("");
  await expect
    .element(panel.getByText("No site has a default card.", { exact: false }))
    .toBeVisible();
  await userEvent.selectOptions(select, "Demo Amex (Demo personal vault)");
  await expect.poll(() => settings.saveSettings.mock.calls.length).toBe(1);
  expect(settings.saveSettings.mock.calls[0]![0].settings.cardDefault).toEqual(ref("amex"));
  await userEvent.selectOptions(select, "None");
  await expect.poll(() => settings.saveSettings.mock.calls.length).toBe(2);
  expect(settings.saveSettings.mock.calls[1]![0].settings.cardDefault).toBeUndefined();
});

test("lists each site's default card, one this device cannot use too, and removes one", async () => {
  const settings = client({
    cardSiteDefaults: [
      { site: "shop.example", ...ref("visa") },
      { site: "travel.example", ...ref("gone") },
    ],
    cardDefault: ref("gone"),
  });
  const panel = await mount(settings);
  await expect
    .element(panel.getByRole("heading", { name: "Default cards of sites (2 of 200)" }))
    .toBeVisible();
  const row = (site: string) => panel.getByRole("listitem").filter({ hasText: site });
  await expect
    .element(row("shop.example").getByText("Demo Visa (Demo personal vault)"))
    .toBeVisible();
  await expect
    .element(row("travel.example").getByText("A card that Pateat cannot use on this device"))
    .toBeVisible();
  // A default for all sites that names no card here stays shown as it is stored.
  await expect
    .element(panel.getByRole("combobox", { name: "Default card for all sites" }))
    .toHaveValue("unavailable");
  await userEvent.click(
    panel.getByRole("button", { name: "Remove the default card of travel.example" }),
  );
  await expect.poll(() => settings.saveSettings.mock.calls.length).toBe(1);
  expect(settings.saveSettings.mock.calls[0]![0].settings.cardSiteDefaults).toEqual([
    { site: "shop.example", ...ref("visa") },
  ]);
  await expect
    .element(panel.getByRole("heading", { name: "Default cards of sites (1 of 200)" }))
    .toBeVisible();
});

test("offers no card of an account connected twice for all sites", async () => {
  const personal = catalog.connections[0]!;
  const panel = await mount(
    client(
      {},
      {
        connections: [
          personal,
          { ...personal, id: "demo-personal-again", label: "Demo personal again" },
          {
            ...personal,
            id: "demo-work",
            label: "Demo work vault",
            userId: "demo-work-account",
            items: [cardItem("jcb", "Demo JCB")],
          },
        ],
      },
    ),
  );
  const select = panel.getByRole("combobox", { name: "Default card for all sites" });
  await expect.element(select).toBeVisible();
  // Its reference would name both connections' items, so it can be no default.
  expect(
    [...select.element().querySelectorAll("option")].map((option) => option.textContent),
  ).toEqual(["None", "Demo JCB (Demo work vault)"]);
});

test("speaks Japanese", async () => {
  await i18n.changeLanguage("ja");
  const panel = await mount(
    client({ cardSiteDefaults: [{ site: "shop.example", ...ref("visa") }] }),
  );
  await expect
    .element(panel.getByRole("combobox", { name: "すべてのサイトの既定のカード" }))
    .toBeVisible();
  await expect
    .element(panel.getByRole("button", { name: "shop.example の既定のカードを削除" }))
    .toBeVisible();
});
