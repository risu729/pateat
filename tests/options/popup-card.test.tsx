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

// The popup's card section and its Fill (ADR 0035 amendment of 2026-12-11), with synthetic
// clients and labels; no card value ever reaches the popup.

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

test("a ready card form shows its site, where each detail goes, the cards and Fill", async () => {
  const cards = cardClient({ version: 1, ok: true, section: { ...ready, preselect: undefined } });
  await mount(cards);
  const section = cardSection();
  await expect.element(section).toBeVisible();
  // The state comes first, then the judgement.
  expect(cards.state).toHaveBeenCalledWith(7);
  await expect.poll(() => cards.ensure.mock.calls).toEqual([[7]]);
  expect(cards.state.mock.invocationCallOrder[0]).toBeLessThan(
    cards.ensure.mock.invocationCallOrder[0]!,
  );
  // It belongs to "This page", even with no status of the page to show.
  await expect.element(page.getByRole("heading", { name: "This page" })).toBeVisible();
  await expect.element(section.getByText("shop.example", { exact: true })).toBeVisible();
  await expect.element(section.getByText("Name on card → shop.example")).toBeVisible();
  await expect
    .element(section.getByText("Card number, Security code → pay.shop.example"))
    .toBeVisible();
  await expect.element(section.getByRole("radio", { name: "Visa, Personal" })).not.toBeChecked();
  await expect
    .element(section.getByRole("radio", { name: "Amex, Work · asks for the master password" }))
    .not.toBeChecked();
  // Two cards and nothing on the page that decides: the person chooses.
  await expect.element(section.getByRole("button", { name: "Fill" })).toBeDisabled();
  expect(cards.fill).not.toHaveBeenCalled();
  // The vault has no login for the site.
  await expect
    .element(section.getByText("The vault holds no account for this site."))
    .toBeVisible();
});

test("Fill fills only the chosen card, bound to the section's top document", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...ready,
      preselect: { connectionId: "demo-work", itemId: "amex", by: "page-digits" },
    },
  });
  await mount(cards, {
    accounts: [{ connectionId: "demo-personal", itemId: "primary", uri: true, passkey: false }],
  });
  const section = cardSection();
  await expect
    .element(section.getByRole("radio", { name: "Amex, Work · asks for the master password" }))
    .toBeChecked();
  expect(section.getByText("The vault holds no account for this site.").query()).toBeNull();
  await userEvent.click(section.getByText("Visa"));
  await userEvent.click(section.getByRole("button", { name: "Fill" }));
  await expect
    .element(page.getByText("Filled the card details. Check them, then submit the form yourself."))
    .toBeVisible();
  expect(cards.fill).toHaveBeenCalledExactlyOnceWith({
    tabId: 7,
    documentId: "top-doc",
    connectionId: "demo-personal",
    itemId: "visa",
  });
});

test("a refused Fill says why", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...ready,
      cards: [ready.cards[0]!],
      preselect: { connectionId: "demo-personal", itemId: "visa", by: "only" },
    },
  });
  cards.fill.mockResolvedValue({ ok: false, reason: "page-changed" });
  await mount(cards);
  // The worker chooses the only card.
  await expect.element(cardSection().getByRole("radio", { name: "Visa, Personal" })).toBeChecked();
  await userEvent.click(cardSection().getByRole("button", { name: "Fill" }));
  await expect
    .element(page.getByText("The page changed, so nothing was filled. Press Fill again."))
    .toBeVisible();
  cards.fill.mockResolvedValue({ ok: false, reason: "not-filled" });
  await userEvent.click(cardSection().getByRole("button", { name: "Fill" }));
  await expect
    .element(
      page.getByText(
        "Nothing was filled: an input was hidden, covered or did not take the card, the form changed, or it would send the card to another site.",
      ),
    )
    .toBeVisible();
  // Another Fill still runs in the tab.
  cards.fill.mockResolvedValue({ ok: false, reason: "busy" });
  await userEvent.click(cardSection().getByRole("button", { name: "Fill" }));
  await expect
    .element(
      page.getByText(
        "Pateat is still filling a card in this tab. Press Fill again once it is done.",
      ),
    )
    .toBeVisible();
});

test("a judgement that runs shows at once, then its result", async () => {
  const pending: CardSection = {
    ...ready,
    pending: true,
    ready: false,
    destinations: [],
    reasons: [{ code: "checking" }],
  };
  let release: (response: CardSectionResponse) => void = () => {};
  const cards = cardClient({ version: 1, ok: true, section: pending });
  cards.ensure.mockImplementation(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  await mount(cards);
  await expect.element(cardSection().getByText("Checking this page's card form…")).toBeVisible();
  expect(cardSection().getByRole("button", { name: "Fill" }).query()).toBeNull();
  await expect.poll(() => cards.ensure.mock.calls.length).toBe(1);
  // As in the worker, the state reads the judgement's result too once it ends.
  const judged: CardSectionResponse = {
    version: 1,
    ok: true,
    section: {
      ...ready,
      cards: [ready.cards[0]!],
      preselect: { connectionId: "demo-personal", itemId: "visa", by: "only" },
    },
  };
  cards.state.mockResolvedValue(judged);
  release(judged);
  await expect.element(cardSection().getByRole("button", { name: "Fill" })).toBeEnabled();
  expect(cardSection().getByText("Checking this page's card form…").query()).toBeNull();
});

test("the cards left out are counted by why, naming none", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: { ...ready, preselect: undefined, left: { "no-value": 2, more: 3 } },
  });
  await mount(cards);
  await expect
    .element(
      cardSection().getByText(
        "Cards not listed: 2 with no card number saved, 3 more after the first 100.",
      ),
    )
    .toBeVisible();
});

test("why nothing can be filled, in neutral words", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...ready,
      ready: false,
      cards: [],
      reasons: [
        { code: "frame-site-excluded", host: "js.pay.example" },
        { code: "vault-locked" },
        { code: "frame-not-filled", host: "ads.example" },
        { code: "personal-details-off", host: "pay.shop.example" },
        { code: "daily-limit" },
      ],
    },
  });
  await mount(cards);
  const section = cardSection();
  await expect
    .element(
      section.getByText("The vault that holds your cards is locked. Unlock it in the settings."),
    )
    .toBeVisible();
  await expect
    .element(section.getByText("Pateat does not fill the frame from ads.example on this page."))
    .toBeVisible();
  await expect
    .element(
      section.getByText(
        "js.pay.example is excluded or not among the allowed sites, so Pateat fills no card on this page.",
      ),
    )
    .toBeVisible();
  await expect
    .element(
      section.getByText(
        "Other personal-detail forms are off for pay.shop.example, so Pateat does not fill cards there.",
      ),
    )
    .toBeVisible();
  await expect
    .element(section.getByText("The card form checks for today or this month are used up."))
    .toBeVisible();
  expect(section.getByRole("button", { name: "Fill" }).query()).toBeNull();
});

test("an internationalized site shows readably, with its Punycode beside it", async () => {
  const site = new URL("https://お名前.jp/").hostname;
  const provider = new URL("https://決済.example/").hostname;
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...ready,
      site: { host: `shop.${site}`, registrable: site },
      destinations: [
        { host: `shop.${site}`, details: ["card-name"] },
        { host: `js.${provider}`, details: ["card-number"] },
      ],
    },
  });
  await mount(cards);
  const section = cardSection();
  await expect.element(section.getByText("お名前.jp", { exact: true })).toBeVisible();
  await expect.element(section.getByText(`Punycode: ${site}`, { exact: true })).toBeVisible();
  // Each destination's host decoded, with its Punycode beside it too.
  await expect.element(section.getByText("Name on card → shop.お名前.jp")).toBeVisible();
  await expect.element(section.getByText(`Punycode: shop.${site}`, { exact: true })).toBeVisible();
  await expect.element(section.getByText("Card number → js.決済.example")).toBeVisible();
  await expect
    .element(section.getByText(`Punycode: js.${provider}`, { exact: true }))
    .toBeVisible();
});

test("a site name that could pass for another shows in Punycode alone", async () => {
  // "аpple.com" with a Cyrillic "а", and "gıthub.com" with a dotless "ı".
  const lookalike = new URL("https://gıthub.com/").hostname;
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...ready,
      site: { host: "xn--pple-43d.com", registrable: "xn--pple-43d.com" },
      destinations: [{ host: lookalike, details: ["card-number"] }],
    },
  });
  await mount(cards);
  const section = cardSection();
  await expect.element(section.getByText("xn--pple-43d.com", { exact: true })).toBeVisible();
  await expect.element(section.getByText(`Card number → ${lookalike}`)).toBeVisible();
  expect(section.getByText("аpple.com").query()).toBeNull();
  expect(section.getByText(/gıthub/u).query()).toBeNull();
  expect(section.getByText(/^Punycode:/u).query()).toBeNull();
});

test("the section shows while the settings hide the page's status", async () => {
  const cards = cardClient({ version: 1, ok: true, section: ready });
  const { choices } = await mount(cards, {
    settings: { ...createDefaultSettings(), popupPageSection: false },
  });
  await expect.element(cardSection().getByRole("button", { name: "Fill" })).toBeVisible();
  expect(choices.status).not.toHaveBeenCalled();
});

// A card verification form (ADR 0035 amendment of 2026-12-25): its expiry date and security
// code go in by themselves once the person chose the card.
const asks: CardSection = {
  ...ready,
  destinations: [{ host: "shop.example", details: ["card-expiry", "card-code"] }],
  verify: { login: "Taro at Example" },
};
const nextTime =
  "Next time, Pateat fills these two by itself for Taro at Example. It never fills the card number or presses the button.";

test("a card verification form says what it asks for, and what a choice does", async () => {
  const cards = cardClient({ version: 1, ok: true, section: asks });
  cards.fill.mockResolvedValue({ ok: true, remembered: "saved", filled: asks.destinations });
  await mount(cards);
  const section = cardSection();
  await expect
    .element(section.getByText("This page asks for your card's expiry date and security code."))
    .toBeVisible();
  await expect.element(section.getByText(nextTime)).toBeVisible();
  // A default card has no part in it, and nothing is kept yet that could be stopped.
  expect(section.getByRole("button", { name: /default/u }).query()).toBeNull();
  expect(section.getByRole("button", { name: "Stop filling automatically" }).query()).toBeNull();
  await userEvent.click(section.getByRole("radio", { name: /^Visa/u }));
  await userEvent.click(section.getByRole("button", { name: "Fill", exact: true }));
  await expect
    .element(
      page.getByText(
        "Filled the expiry date and the security code. Check them, then press the page's button yourself.",
      ),
    )
    .toBeVisible();
});

// The same amendment: the last four digits of the bank account the card is paid from.
const LEFT =
  "The page also asks for your bank account's last 4 digits. Pateat cannot take them from your vault, so enter them yourself.";

test("a form that also asks for the paying bank account's digits names their item once filled", async () => {
  const destinations: CardSection["destinations"] = [
    { host: "shop.example", details: ["card-expiry", "card-code", "account-last-4"] },
  ];
  const cards = cardClient({
    version: 1,
    ok: true,
    section: { ...asks, destinations, verify: { login: "Taro at Example" } },
  });
  cards.fill.mockResolvedValue({
    ok: true,
    remembered: "saved",
    account: { item: "Midori Bank" },
    filled: destinations,
  });
  await mount(cards);
  const section = cardSection();
  await expect.element(section.getByText(/, Bank account's last 4 digits → /u)).toBeVisible();
  await expect
    .element(section.getByText(/^Next time, .* and the bank account's digits if your vault holds/u))
    .toBeVisible();
  // Whether the item holds a number is known only once its field was read.
  expect(section.getByText(/Midori/u).query()).toBeNull();
  expect(section.getByText(nextTime).query()).toBeNull();
  await userEvent.click(section.getByRole("radio", { name: /^Visa/u }));
  await userEvent.click(section.getByRole("button", { name: "Fill", exact: true }));
  await expect
    .element(
      page.getByText(
        "Filled the expiry date, the security code and the bank account's last 4 digits from Midori Bank. Check them, then press the page's button yourself.",
      ),
    )
    .toBeVisible();
});

test("a filled form names the item its bank account's digits came from", async () => {
  const [visa] = asks.cards;
  await mount(
    cardClient({
      version: 1,
      ok: true,
      section: {
        ...asks,
        preselect: { connectionId: visa!.connectionId, itemId: visa!.itemId, by: "linked" },
        verify: {
          login: "Taro at Example",
          linked: true,
          filled: true,
          account: { item: "Midori Bank" },
        },
      },
    }),
  );
  await expect
    .element(cardSection().getByText("Bank account's last 4 digits from Midori Bank"))
    .toBeVisible();
});

test("a form whose bank account's digits no item gives says to enter them", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: { ...asks, verify: { login: "Taro at Example", account: {} } },
  });
  cards.fill.mockResolvedValue({
    ok: true,
    remembered: "saved",
    account: {},
    filled: asks.destinations,
  });
  await mount(cards);
  const section = cardSection();
  await expect.element(section.getByText(LEFT)).toBeVisible();
  await expect.element(section.getByText(nextTime)).toBeVisible();
  await userEvent.click(section.getByRole("radio", { name: /^Visa/u }));
  await userEvent.click(section.getByRole("button", { name: "Fill", exact: true }));
  await expect
    .element(page.getByText(/^Filled the expiry date and the security code\./u))
    .toBeVisible();
});

test("a card that asks for the master password is not said to go in by itself", async () => {
  await mount(cardClient({ version: 1, ok: true, section: asks }));
  const section = cardSection();
  await userEvent.click(section.getByRole("radio", { name: /^Visa/u }));
  await expect.element(section.getByText(nextTime)).toBeVisible();
  await userEvent.click(section.getByRole("radio", { name: /asks for the master password/u }));
  await expect.element(section.getByText(nextTime)).not.toBeInTheDocument();
});

test("a fill whose card is not kept says why", async () => {
  const cards = cardClient({ version: 1, ok: true, section: { ...asks, verify: {} } });
  cards.fill.mockResolvedValue({ ok: true, remembered: "no-login", filled: asks.destinations });
  await mount(cards);
  const section = cardSection();
  await userEvent.click(section.getByRole("radio", { name: /^Visa/u }));
  expect(section.getByText(/^Next time/u).query()).toBeNull();
  await userEvent.click(section.getByRole("button", { name: "Fill", exact: true }));
  await expect
    .element(page.getByText(/it does not know which login this page belongs to\.$/u))
    .toBeVisible();
});

test("a kept card shows what went in, and can be stopped", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...asks,
      preselect: { connectionId: "demo-personal", itemId: "visa", by: "linked" },
      verify: { login: "Taro at Example", linked: true, filled: true },
    },
  });
  await mount(cards);
  const section = cardSection();
  await expect.element(section.getByText("Filled from Visa")).toBeVisible();
  await expect.element(section.getByRole("radio", { name: /^Visa/u })).toBeChecked();
  expect(section.getByText(nextTime).query()).toBeNull();
  await userEvent.click(section.getByRole("button", { name: "Stop filling automatically" }));
  expect(cards.unlink).toHaveBeenCalledExactlyOnceWith({ tabId: 7, documentId: "top-doc" });
  await expect
    .element(page.getByText("Pateat will ask you to choose the card here again."))
    .toBeVisible();
  expect(cards.fill).not.toHaveBeenCalled();
});

test.each([
  ["site-default", "Filled from Visa, your default for this site."],
  ["name", "Filled from Visa, chosen because its name matches this login."],
  ["ai", "Filled from Visa, chosen by AI from your cards' names."],
] as const)("a card chosen by %s says so, and how to use another", async (picked, text) => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...asks,
      preselect: { connectionId: "demo-personal", itemId: "visa", by: "linked" },
      verify: { login: "Taro at Example", linked: true, filled: true, picked },
    },
  });
  await mount(cards);
  const section = cardSection();
  await expect
    .element(section.getByText(`${text} To use another card here, choose it and press Fill.`))
    .toBeVisible();
  await expect
    .element(section.getByRole("button", { name: "Stop filling automatically" }))
    .toBeVisible();
});

test("a kept card with a re-prompt is only preselected", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...asks,
      preselect: { connectionId: "demo-work", itemId: "amex", by: "linked" },
      verify: { login: "Taro at Example", linked: true },
    },
  });
  await mount(cards);
  const section = cardSection();
  await expect.element(section.getByRole("radio", { name: /^Amex/u })).toBeChecked();
  expect(section.getByRole("button", { name: "Stop filling automatically" }).query()).toBeNull();
  await userEvent.click(section.getByRole("button", { name: "Stop choosing this card" }));
  expect(cards.unlink).toHaveBeenCalledExactlyOnceWith({ tabId: 7, documentId: "top-doc" });
});

test("another card and Fill take the place of the kept one", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...asks,
      preselect: { connectionId: "demo-work", itemId: "amex", by: "linked" },
      verify: { login: "Taro at Example", linked: true, filled: true },
    },
  });
  cards.fill.mockResolvedValue({ ok: true, remembered: "saved", filled: asks.destinations });
  await mount(cards);
  const section = cardSection();
  await userEvent.click(section.getByRole("radio", { name: /^Visa/u }));
  // What went in stays named while another card is only chosen.
  await expect.element(section.getByText("Filled from Amex")).toBeVisible();
  await userEvent.click(section.getByRole("button", { name: "Fill", exact: true }));
  expect(cards.fill).toHaveBeenCalledExactlyOnceWith({
    tabId: 7,
    documentId: "top-doc",
    connectionId: "demo-personal",
    itemId: "visa",
  });
  expect(cards.unlink).not.toHaveBeenCalled();
});

test.each([
  ["other-account", "this card is in another vault account than the login."],
  ["payment-page", "this page may take a payment."],
  ["not-saved", "your choice could not be saved now."],
] as const)("another card not kept (%s) says that the kept one stays", async (remembered, why) => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...asks,
      preselect: { connectionId: "demo-work", itemId: "amex", by: "linked" },
      verify: { login: "Taro at Example", linked: true },
    },
  });
  cards.fill.mockResolvedValue({ ok: true, remembered, filled: asks.destinations });
  await mount(cards);
  const section = cardSection();
  await userEvent.click(section.getByRole("radio", { name: /^Visa/u }));
  await userEvent.click(section.getByRole("button", { name: "Fill", exact: true }));
  await expect
    .element(page.getByText(`Pateat keeps Amex for next time: ${why}`, { exact: false }))
    .toBeVisible();
  expect(page.getByText(/ask again next time/u).query()).toBeNull();
});

test("a stop that could not be saved says the card may still be filled", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: {
      ...asks,
      preselect: { connectionId: "demo-personal", itemId: "visa", by: "linked" },
      verify: { login: "Taro at Example", linked: true },
    },
  });
  cards.unlink.mockResolvedValue({ ok: false, reason: "unavailable" });
  await mount(cards);
  // The card is kept, but nothing went into this page yet.
  await expect
    .element(
      cardSection().getByText("This page asks for your card's expiry date and security code."),
    )
    .toBeVisible();
  await userEvent.click(cardSection().getByRole("button", { name: "Stop filling automatically" }));
  await expect
    .element(
      page.getByText("Pateat could not save this. It may still fill the card here. Try again."),
    )
    .toBeVisible();
});

test("a site that asked again has the person check the card", async () => {
  const cards = cardClient({
    version: 1,
    ok: true,
    section: { ...asks, verify: { login: "Taro at Example", refused: true } },
  });
  await mount(cards);
  await expect
    .element(
      cardSection().getByText("The site asked again. Check the card in your vault, then fill."),
    )
    .toBeVisible();
});

test("no section without one from the worker", async () => {
  const cards = cardClient({ version: 1, ok: true });
  await mount(cards);
  await expect.poll(() => cards.ensure.mock.calls.length).toBe(1);
  expect(cardSection().query()).toBeNull();
});

test("Japanese names the details with its own separator", async () => {
  await i18n.changeLanguage("ja");
  const cards = cardClient({ version: 1, ok: true, section: ready });
  await mount(cards);
  const section = page.getByRole("region", { name: "カード情報" });
  await expect
    .element(section.getByText("カード番号・セキュリティコード → pay.shop.example"))
    .toBeVisible();
  await expect
    .element(section.getByText("このサイトのアカウントは保管庫にありません。"))
    .toBeVisible();
});
