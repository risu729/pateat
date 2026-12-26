import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import {
  createMetadataQueryClient,
  type SettingsClient,
} from "../../apps/extension/src/options/client";
import type { ChoiceClient } from "../../apps/extension/src/login/choice-wire";
import type { DetailClient } from "../../apps/extension/src/login/detail-wire";
import type {
  CardClient,
  CardSection,
  CardSectionResponse,
} from "../../apps/extension/src/login/card-fill-wire";
import { i18n } from "../../apps/extension/src/i18n";
import { SiteApp, type PopupHost } from "../../apps/extension/src/popup/site-app";
import {
  createDefaultSettings,
  DUMMY_VAULT_CATALOG,
  type LocalSettings,
  type SettingsResponse,
} from "../../packages/contracts/src/index";

// The popup's default cards (ADR 0035 amendment of 2026-12-11): the marks of the site's
// and all sites' defaults, and the controls that set or clear each. Synthetic clients and
// labels only.

const origin = "https://shop.example";
const saved = (settings: LocalSettings) =>
  ({
    version: 1,
    ok: true,
    snapshot: { version: 1, revision: 0, settings: structuredClone(settings) },
    catalog: structuredClone(DUMMY_VAULT_CATALOG),
  }) satisfies Extract<SettingsResponse, { ok: true }>;

const ready: CardSection = {
  documentId: "top-doc",
  site: { host: "shop.example", registrable: "shop.example" },
  pending: false,
  ready: true,
  destinations: [
    { host: "shop.example", details: ["card-name"] },
    { host: "pay.shop.example", details: ["card-number", "card-code"] },
  ],
  cards: [
    { connectionId: "demo-personal", itemId: "visa", name: "Visa", account: "Personal" },
    {
      connectionId: "demo-work",
      itemId: "amex",
      name: "Amex",
      account: "Work",
      reprompt: true,
    },
  ],
  reasons: [],
};

function cardClient(
  state: CardSectionResponse,
  ensure: CardSectionResponse = state,
): CardClient & { [K in keyof CardClient]: ReturnType<typeof vi.fn<CardClient[K]>> } {
  return {
    state: vi.fn<CardClient["state"]>().mockResolvedValue(state),
    ensure: vi.fn<CardClient["ensure"]>().mockResolvedValue(ensure),
    fill: vi.fn<CardClient["fill"]>().mockResolvedValue({
      ok: true,
      filled: [{ host: "pay.shop.example", details: ["card-number"] }],
    }),
    setDefault: vi.fn<CardClient["setDefault"]>().mockResolvedValue({ ok: true }),
    unlink: vi.fn<CardClient["unlink"]>().mockResolvedValue({ ok: true }),
  };
}

async function mount(
  cards: CardClient,
  {
    settings = createDefaultSettings(),
    accounts = [],
  }: {
    settings?: LocalSettings;
    accounts?: { connectionId: string; itemId: string; uri: boolean; passkey: boolean }[];
  } = {},
) {
  const client = {
    getSettings: vi.fn<SettingsClient["getSettings"]>(async () => saved(settings)),
    saveSettings: vi.fn<SettingsClient["saveSettings"]>(),
    findSiteAccounts: vi.fn<SettingsClient["findSiteAccounts"]>(async () => ({
      version: 1,
      ok: true,
      origin,
      accounts,
      complete: true,
    })),
  };
  const choices = {
    get: vi.fn<ChoiceClient["get"]>().mockResolvedValue({ ok: false, reason: "no-choice" }),
    pick: vi.fn<ChoiceClient["pick"]>().mockResolvedValue({ ok: true }),
    status: vi.fn<ChoiceClient["status"]>().mockResolvedValue({ ok: false, reason: "no-page" }),
    switchTo: vi.fn<ChoiceClient["switchTo"]>().mockResolvedValue({ ok: true }),
    pause: vi.fn<ChoiceClient["pause"]>().mockResolvedValue({ ok: true }),
    pauseState: vi.fn<ChoiceClient["pauseState"]>().mockResolvedValue({ ok: true }),
    reprompt: vi.fn<ChoiceClient["reprompt"]>(),
    defaultChosen: vi.fn<ChoiceClient["defaultChosen"]>().mockResolvedValue({ ok: true }),
    stopCodeWait: vi.fn<ChoiceClient["stopCodeWait"]>().mockResolvedValue({ ok: true }),
    openLinkOffer: vi.fn<ChoiceClient["openLinkOffer"]>().mockResolvedValue({ ok: true }),
    fillCode: vi.fn<ChoiceClient["fillCode"]>().mockResolvedValue({ ok: true, state: "filled" }),
  };
  const details = {
    get: vi.fn<DetailClient["get"]>().mockResolvedValue({ ok: true, origin, links: [] }),
    fill: vi.fn<DetailClient["fill"]>(),
    remove: vi.fn<DetailClient["remove"]>(),
  };
  const host = {
    currentTab: vi
      .fn<PopupHost["currentTab"]>()
      .mockResolvedValue({ id: 7, url: `${origin}/checkout`, incognito: false }),
    openSettings: vi.fn<PopupHost["openSettings"]>(),
    openDiagnostics: vi.fn<PopupHost["openDiagnostics"]>(),
    close: vi.fn<PopupHost["close"]>(),
    windowsPermitted: vi.fn<PopupHost["windowsPermitted"]>(async () => false),
    watchSettings: vi.fn<PopupHost["watchSettings"]>(() => () => undefined),
  };
  await render(
    <QueryClientProvider client={createMetadataQueryClient()}>
      <SiteApp client={client} choices={choices} details={details} cards={cards} host={host} />
    </QueryClientProvider>,
  );
  return { choices };
}

const cardSection = () => page.getByRole("region", { name: "Card details" });

afterEach(async () => {
  await i18n.changeLanguage("en");
  await cleanup();
});

const visa = { connectionId: "demo-personal", itemId: "visa" };
const amex = { connectionId: "demo-work", itemId: "amex" };

test("marks the site's default and the default for all sites, and clears the site's", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...ready,
      preselect: { ...visa, by: "site-default" },
      defaults: { site: visa, all: amex },
    },
  });
  await mount(cards);
  const section = cardSection();
  await expect
    .element(section.getByRole("radio", { name: "Visa, Personal · Default for this site" }))
    .toBeChecked();
  await expect
    .element(
      section.getByRole("radio", {
        name: "Amex, Work · asks for the master password · Default for all sites",
      }),
    )
    .not.toBeChecked();
  // The chosen card is the site's default: the control clears it.
  await userEvent.click(
    section.getByRole("button", { name: "Stop using as default for this site" }),
  );
  await expect.element(page.getByText("shop.example no longer has a default card.")).toBeVisible();
  expect(cards.setDefault).toHaveBeenCalledExactlyOnceWith({
    tabId: 7,
    documentId: "top-doc",
    scope: "site",
    card: null,
  });
  // The section is read again to show the change.
  await expect.poll(() => cards.state.mock.calls.length).toBeGreaterThan(1);
});

test("makes the picked card the site's default, and says why it was not saved", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: { ...ready, defaults: { site: visa } },
  });
  await mount(cards);
  const section = cardSection();
  // Nothing is chosen, so there is nothing to make the default yet.
  await expect.element(section.getByRole("button", { name: "Fill" })).toBeDisabled();
  expect(section.getByRole("button", { name: "Use as default for this site" }).query()).toBeNull();
  await userEvent.click(section.getByText("Amex"));
  await userEvent.click(section.getByRole("button", { name: "Use as default for this site" }));
  await expect
    .element(page.getByText("Amex is now the default card for shop.example."))
    .toBeVisible();
  expect(cards.setDefault).toHaveBeenCalledExactlyOnceWith({
    tabId: 7,
    documentId: "top-doc",
    scope: "site",
    card: amex,
  });
  cards.setDefault.mockResolvedValue({ ok: false, reason: "full" });
  await userEvent.click(section.getByRole("button", { name: "Use as default for this site" }));
  await expect
    .element(
      page.getByText(
        "Too many sites have a default card. Remove some in the settings, then try again.",
      ),
    )
    .toBeVisible();
  cards.setDefault.mockRejectedValue(new Error("synthetic"));
  await userEvent.click(section.getByRole("button", { name: "Use as default for this site" }));
  await expect
    .element(
      page.getByText("The default card may not have been saved. Reopen this popup to see it."),
    )
    .toBeVisible();
  expect(cards.fill).not.toHaveBeenCalled();
});

test("makes the picked card the default for all sites, and clears it", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: { ...ready, preselect: { ...amex, by: "default" }, defaults: { all: amex } },
  });
  await mount(cards);
  const section = cardSection();
  // The chosen card is the default for all sites: its control clears it, the site's sets.
  await expect
    .element(section.getByRole("button", { name: "Use as default for this site" }))
    .toBeVisible();
  await userEvent.click(
    section.getByRole("button", { name: "Stop using as default for all sites" }),
  );
  await expect.element(page.getByText("No card is the default for all sites now.")).toBeVisible();
  expect(cards.setDefault).toHaveBeenLastCalledWith({
    tabId: 7,
    documentId: "top-doc",
    scope: "all",
    card: null,
  });
  await userEvent.click(section.getByText("Visa"));
  await userEvent.click(section.getByRole("button", { name: "Use as default for all sites" }));
  await expect.element(page.getByText("Visa is now the default card for all sites.")).toBeVisible();
  expect(cards.setDefault).toHaveBeenLastCalledWith({
    tabId: 7,
    documentId: "top-doc",
    scope: "all",
    card: visa,
  });
  cards.setDefault.mockResolvedValue({ ok: false, reason: "page-changed" });
  await userEvent.click(section.getByRole("button", { name: "Use as default for all sites" }));
  await expect
    .element(page.getByText("The page changed, so the default card was not saved. Try again."))
    .toBeVisible();
  expect(cards.fill).not.toHaveBeenCalled();
});

test("offers no default for a card whose account is connected twice", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...ready,
      cards: [{ ...ready.cards[0]!, noDefault: true }, ready.cards[1]!],
      preselect: { ...visa, by: "page-digits" },
    },
  });
  await mount(cards);
  const section = cardSection();
  await expect.element(section.getByRole("button", { name: "Fill" })).toBeEnabled();
  expect(section.getByRole("button", { name: "Use as default for this site" }).query()).toBeNull();
  expect(section.getByRole("button", { name: "Use as default for all sites" }).query()).toBeNull();
  // Another card can still be one.
  await userEvent.click(section.getByText("Amex"));
  await expect
    .element(section.getByRole("button", { name: "Use as default for all sites" }))
    .toBeVisible();
  await expect
    .element(section.getByRole("button", { name: "Use as default for this site" }))
    .toBeVisible();
});

test("says why nothing is chosen when the site's default and the page's digits differ", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: { ...ready, conflict: true, defaults: { site: visa } },
  });
  await mount(cards);
  const section = cardSection();
  await expect
    .element(
      section.getByText(
        "The page shows the last digits of another card than this site's default. Choose the card to fill.",
      ),
    )
    .toBeVisible();
  await expect
    .element(section.getByRole("radio", { name: "Visa, Personal · Default for this site" }))
    .not.toBeChecked();
  await expect.element(section.getByRole("button", { name: "Fill" })).toBeDisabled();
});

test("offers no site default on a page without a site of its own, and speaks Japanese", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...ready,
      site: { host: "192.0.2.1" },
      preselect: { ...visa, by: "page-digits" },
    },
  });
  await mount(cards);
  await expect.element(cardSection().getByRole("button", { name: "Fill" })).toBeEnabled();
  expect(
    cardSection().getByRole("button", { name: "Use as default for this site" }).query(),
  ).toBeNull();
  // The default for all sites needs no site of the page's own.
  await expect
    .element(cardSection().getByRole("button", { name: "Use as default for all sites" }))
    .toBeVisible();
  await cleanup();
  await i18n.changeLanguage("ja");
  await mount(
    cardClient({
      version: 1,
      ok: true,
      section: { ...ready, preselect: { ...visa, by: "default" }, defaults: { all: visa } },
    }),
  );
  const section = page.getByRole("region", { name: "カード情報" });
  await expect
    .element(section.getByRole("radio", { name: "Visa、Personal・すべてのサイトの既定" }))
    .toBeChecked();
  await expect
    .element(section.getByRole("button", { name: "このサイトの既定にする" }))
    .toBeVisible();
  await expect
    .element(section.getByRole("button", { name: "すべてのサイトの既定をやめる" }))
    .toBeVisible();
});
