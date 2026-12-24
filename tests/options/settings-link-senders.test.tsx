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
  type LinkSender,
  type LocalSettings,
  type SettingsResponse,
} from "../../packages/contracts/src/index";

// The settings page's senders whose sign-in links always open (ADR 0092 amendment of
// 2026-12-24): added in the popup alone, removed here. Synthetic sites and senders only.

const chosen = (site: string, domain: string): LinkSender => ({
  site,
  domain,
  addedAt: "2026-12-24T15:00:00.000Z",
});
const code = {
  site: "bank.example",
  channel: "email" as const,
  sender: "mail.sender.example",
  learnedAt: "2026-12-24T15:00:00.000Z",
};

function client(parts: Partial<LocalSettings> = {}) {
  const response = (revision: number, settings: LocalSettings) =>
    ({
      version: 1,
      ok: true,
      snapshot: { version: 1, revision, settings: structuredClone(settings) },
      catalog: { connections: [] },
    }) satisfies Extract<SettingsResponse, { ok: true }>;
  return {
    findSiteAccounts: vi.fn<SettingsClient["findSiteAccounts"]>(),
    getSettings: vi
      .fn<SettingsClient["getSettings"]>()
      .mockResolvedValue(response(0, { ...createDefaultSettings(), ...parts })),
    saveSettings: vi
      .fn<SettingsClient["saveSettings"]>()
      .mockImplementation(async (request) =>
        response(request.expectedRevision + 1, request.settings),
      ),
  };
}

async function mount(settings: ReturnType<typeof client>, name = "Sign-in links") {
  await render(
    <QueryClientProvider client={createMetadataQueryClient()}>
      <SettingsApp client={settings} />
    </QueryClientProvider>,
  );
  const panel = page.getByRole("region", { name });
  await expect.element(panel).toBeVisible();
  return panel;
}

afterEach(async () => {
  await i18n.changeLanguage("en");
  await cleanup();
});

test("lists each site and whole sender domain, and removes one", async () => {
  const settings = client({
    linkSenders: [
      chosen("bank.example", "mail.sender.example"),
      chosen("shop.example", "mail.sender.example"),
    ],
    codeSenders: [code],
  });
  const panel = await mount(settings);
  await expect
    .element(panel.getByRole("heading", { name: "Senders whose links always open (2 of 100)" }))
    .toBeVisible();
  expect(
    [...document.querySelectorAll("#link-senders-list li")].map((row) => row.textContent),
  ).toEqual([
    expect.stringContaining("bank.exampleLinks from mail.sender.example"),
    expect.stringContaining("shop.exampleLinks from mail.sender.example"),
  ]);
  // The keyboard's press removes it, and focus stays in the list.
  const remove = panel.getByRole("button", {
    name: "Stop always opening links for bank.example from mail.sender.example",
  });
  (remove.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(remove).not.toBeInTheDocument();
  await expect
    .element(panel.getByRole("heading", { name: "Senders whose links always open (1 of 100)" }))
    .toHaveFocus();
  await expect.poll(() => settings.saveSettings.mock.calls.length).toBe(1);
  // The learned sender of codes of the same site and domain stays.
  expect(settings.saveSettings.mock.calls[0]?.[0].settings).toMatchObject({
    linkSenders: [chosen("shop.example", "mail.sender.example")],
    codeSenders: [code],
  });
});

test("the last one removed leaves no list in the settings", async () => {
  const settings = client({ linkSenders: [chosen("bank.example", "mail.sender.example")] });
  const panel = await mount(settings);
  await panel
    .getByRole("button", {
      name: "Stop always opening links for bank.example from mail.sender.example",
    })
    .click();
  await expect.element(panel.getByText(/^None\. Add one with/u)).toBeVisible();
  await expect.poll(() => settings.saveSettings.mock.calls.length).toBe(1);
  expect(settings.saveSettings.mock.calls[0]?.[0].settings.linkSenders).toBeUndefined();
});

test("says the same in Japanese, with the domains as they are", async () => {
  await i18n.changeLanguage("ja");
  const panel = await mount(
    client({ linkSenders: [chosen("bank.example", "mail.sender.example")] }),
    "ログイン用リンク",
  );
  await expect.element(panel.getByText("mail.sender.example から届くリンク")).toBeVisible();
  await expect
    .element(
      panel.getByRole("button", {
        name: "mail.sender.example から届く bank.example のリンクを「いつも開く」から外す",
      }),
    )
    .toBeVisible();
});
