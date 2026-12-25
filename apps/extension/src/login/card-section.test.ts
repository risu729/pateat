import { createDefaultSettings, type LocalSettings, type VaultCatalog } from "@pateat/contracts";
import { describe, expect, it, vi } from "vitest";
import type { AccountDigits, FindAccountDigits } from "./card-account-digits";
import type { CardTabState } from "./card-form-state";
import { cardChoices } from "./card-choice";
import { createCardSections, orderCards } from "./card-section";
import type { CardVerifyView } from "./card-verify";

// ADR 0035 amendment of 2026-12-11: the popup's card section, made in the worker from the
// tab's card state. Synthetic pages, labels and test card numbers only.

const SHOP = "https://shop.example.test";
const NUMBERS: Record<string, string> = {
  "visa-1": "4111111111111111",
  "visa-2": "4012888888881881",
  "master-1": "5555555555554444",
};
const BRANDS: Record<string, string> = {
  "visa-1": "Visa",
  "visa-2": "Visa",
  "master-1": "Mastercard",
};

function catalog(
  items: { id: string; label: string; reprompt?: boolean; number?: boolean }[],
  lock?: "locked",
): VaultCatalog {
  return {
    connections: [
      {
        id: "personal",
        label: "Synthetic vault",
        provider: "dummy",
        server: "cloud-us",
        userId: "synthetic-account",
        snapshotId: "00000000-0000-4000-8000-000000000001",
        ...(lock ? { state: lock } : {}),
        groups: [],
        items: items.map((item) => ({
          id: item.id,
          label: item.label,
          allowedOrigins: [],
          groupIds: [],
          ...(item.reprompt ? { reprompt: true as const } : {}),
          fields: [
            {
              id: "card.number",
              label: "Number",
              name: null,
              kind: "text" as const,
              ...(item.number === false ? { empty: true as const } : {}),
            },
            { id: "card.brand", label: "Brand", name: null, kind: "text" as const },
          ],
        })),
      },
    ],
  };
}

const CARDS = [
  { id: "visa-1", label: "Visa personal" },
  { id: "master-1", label: "Mastercard" },
  { id: "visa-2", label: "Visa family" },
];

function state(overrides: Partial<CardTabState> = {}): CardTabState {
  return {
    version: 1,
    top: { documentId: "top-1", page: `${SHOP}/checkout` },
    trigger: "page",
    updatedAt: 1,
    pending: false,
    verifies: false,
    documents: [
      {
        document: "top",
        frameId: 0,
        documentId: "top-1",
        origin: SHOP,
        path: "/checkout",
        signature: "top",
        sends: 1,
        judgement: {
          outcome: "judged",
          source: "call",
          purpose: "payment",
          meaning: "00000000",
          details: [
            { candidate: "c1", field: "card-number", target: { by: "id", value: "number" } },
            { candidate: "c2", field: "card-code", target: { by: "id", value: "cvc" } },
          ],
        },
      },
    ],
    frames: [],
    complete: true,
    ...overrides,
  };
}

function setup(
  options: {
    catalog?: VaultCatalog;
    settings?: Partial<LocalSettings>;
    hints?: unknown;
    uses?: Map<string, number>;
    verify?: CardVerifyView;
    accountDigits?: FindAccountDigits;
  } = {},
) {
  const vaults = options.catalog ?? catalog(CARDS);
  const settings = { ...createDefaultSettings(vaults), ...options.settings };
  const reads: string[] = [];
  const hints = vi.fn(async () => options.hints ?? { ok: true, last4: [], brands: [] });
  const sections = createCardSections({
    settings: {
      handle: async () =>
        ({
          version: 1,
          ok: true,
          snapshot: { version: 1, revision: 1, settings },
          catalog: vaults,
        }) as never,
    },
    fields: async ({ account, fieldId }) => {
      reads.push(`${account.itemId} ${fieldId}`);
      return fieldId === "card.number" ? NUMBERS[account.itemId] : BRANDS[account.itemId];
    },
    uses: { all: async () => options.uses ?? new Map(), note: async () => undefined },
    hints,
    accountDigits: options.accountDigits ?? (async () => undefined),
    ...(options.verify ? { verify: async () => options.verify! } : {}),
  });
  return { section: sections.section, reads, hints };
}

describe("the card items the popup lists", () => {
  it("lists active card items with a number, the last filled on this device first", () => {
    const vaults = catalog([...CARDS, { id: "empty", label: "No number", number: false }]);
    const { cards } = cardChoices(createDefaultSettings(vaults), vaults);
    expect(cards.map((card) => card.itemId)).toEqual(["visa-1", "master-1", "visa-2"]);
    const ordered = orderCards(cards, new Map([[JSON.stringify(["personal", "visa-2"]), 5]]));
    expect(ordered.map((card) => card.name)).toEqual([
      "Visa family",
      "Mastercard",
      "Visa personal",
    ]);
  });

  it("notes a locked vault", () => {
    const vaults = catalog([], "locked");
    expect(cardChoices(createDefaultSettings(vaults), vaults)).toEqual({ cards: [], locked: true });
  });
});

describe("the popup's card section", () => {
  it("shows a complete form's site, destinations and cards, choosing none by itself", async () => {
    const run = setup();
    const section = await run.section(7, state(), true);
    expect(section).toEqual({
      documentId: "top-1",
      site: { host: "shop.example.test", registrable: "example.test" },
      pending: false,
      ready: true,
      destinations: [{ host: "shop.example.test", details: ["card-number", "card-code"] }],
      cards: [
        {
          connectionId: "personal",
          itemId: "master-1",
          name: "Mastercard",
          account: "Synthetic vault",
        },
        {
          connectionId: "personal",
          itemId: "visa-2",
          name: "Visa family",
          account: "Synthetic vault",
        },
        {
          connectionId: "personal",
          itemId: "visa-1",
          name: "Visa personal",
          account: "Synthetic vault",
        },
      ],
      reasons: [],
    });
  });

  it("counts the cards it leaves out by why, naming none", async () => {
    const run = setup({
      catalog: catalog([...CARDS, { id: "empty", label: "No number", number: false }]),
    });
    const section = await run.section(7, state(), true);
    expect(section?.cards).toHaveLength(3);
    expect(section?.left).toEqual({ "no-value": 1 });
  });

  it("chooses the one card the page's last four digits name", async () => {
    const run = setup({ hints: { ok: true, last4: ["1881"], brands: [] } });
    const section = await run.section(7, state(), true);
    expect(section?.preselect).toEqual({
      connectionId: "personal",
      itemId: "visa-2",
      by: "page-digits",
    });
    expect(run.hints).toHaveBeenCalledWith(7, expect.objectContaining({ documentId: "top-1" }), {
      by: "id",
      value: "number",
    });
    // The digits are no part of the section.
    expect(JSON.stringify(section)).not.toMatch(/1881|4111|5555/u);
  });

  it("chooses by the brand only when the page names one brand and one card has it", async () => {
    const master = await setup({ hints: { ok: true, last4: [], brands: ["Mastercard"] } }).section(
      7,
      state(),
      true,
    );
    expect(master?.preselect).toEqual({
      connectionId: "personal",
      itemId: "master-1",
      by: "page-digits",
    });
    const visa = await setup({ hints: { ok: true, last4: [], brands: ["Visa"] } }).section(
      7,
      state(),
      true,
    );
    expect(visa?.preselect).toBeUndefined();
  });

  it("reads no re-prompt card for the guess, and chooses the only card without reading", async () => {
    const vaults = catalog([
      { id: "visa-1", label: "Visa personal", reprompt: true },
      { id: "visa-2", label: "Visa family" },
    ]);
    const run = setup({ catalog: vaults, hints: { ok: true, last4: ["1111"], brands: [] } });
    const section = await run.section(7, state(), true);
    expect(section?.preselect).toBeUndefined();
    expect(run.reads.some((read) => read.startsWith("visa-1"))).toBe(false);
    expect(section?.cards.find((card) => card.itemId === "visa-1")?.reprompt).toBe(true);
    const one = setup({ catalog: catalog([CARDS[0]!]) });
    expect((await one.section(7, state(), true))?.preselect).toEqual({
      connectionId: "personal",
      itemId: "visa-1",
      by: "only",
    });
    expect(one.reads).toEqual([]);
  });

  describe("with default cards", () => {
    const ref = (itemId: string) => ({
      provider: "dummy",
      server: "cloud-us" as const,
      userId: "synthetic-account",
      itemId,
    });
    const siteDefault = (itemId: string) => ({
      cardSiteDefaults: [{ site: "example.test", ...ref(itemId) }],
    });

    it("chooses the site's default first and marks both defaults", async () => {
      const section = await setup({
        settings: { ...siteDefault("visa-1"), cardDefault: ref("master-1") },
      }).section(7, state(), true);
      expect(section?.preselect).toEqual({
        connectionId: "personal",
        itemId: "visa-1",
        by: "site-default",
      });
      expect(section?.defaults).toEqual({
        site: { connectionId: "personal", itemId: "visa-1" },
        all: { connectionId: "personal", itemId: "master-1" },
      });
      expect(section?.conflict).toBeUndefined();
    });

    it("keeps the site's default when the page's digits name the same card or none", async () => {
      const same = await setup({
        settings: siteDefault("visa-2"),
        hints: { ok: true, last4: ["1881"], brands: [] },
      }).section(7, state(), true);
      expect(same?.preselect).toMatchObject({ itemId: "visa-2", by: "site-default" });
      // A brand two cards share decides nothing, so the default stands.
      const brand = await setup({
        settings: siteDefault("visa-2"),
        hints: { ok: true, last4: [], brands: ["Visa"] },
      }).section(7, state(), true);
      expect(brand?.preselect).toMatchObject({ itemId: "visa-2", by: "site-default" });
    });

    it("chooses none when the site's default and the page's digits differ", async () => {
      const section = await setup({
        settings: { ...siteDefault("visa-1"), cardDefault: ref("visa-1") },
        hints: { ok: true, last4: ["4444"], brands: [] },
      }).section(7, state(), true);
      expect(section?.preselect).toBeUndefined();
      expect(section?.conflict).toBe(true);
      expect(section?.defaults?.site).toEqual({ connectionId: "personal", itemId: "visa-1" });
    });

    it("puts the page's digits before the default for all sites, which comes last", async () => {
      const digits = await setup({
        settings: { cardDefault: ref("visa-1") },
        hints: { ok: true, last4: ["4444"], brands: [] },
      }).section(7, state(), true);
      expect(digits?.preselect).toMatchObject({ itemId: "master-1", by: "page-digits" });
      expect(digits?.conflict).toBeUndefined();
      const all = await setup({ settings: { cardDefault: ref("visa-1") } }).section(
        7,
        state(),
        true,
      );
      expect(all?.preselect).toMatchObject({ itemId: "visa-1", by: "default" });
    });

    it("ignores a default whose card is gone, not allowed, of another site or locked", async () => {
      const gone = await setup({
        settings: { ...siteDefault("deleted"), cardDefault: ref("deleted") },
      }).section(7, state(), true);
      expect(gone?.preselect).toBeUndefined();
      expect(gone?.defaults).toBeUndefined();
      // The policy no longer allows the card's number.
      const vaults = catalog(CARDS);
      const settings = createDefaultSettings(vaults);
      const blocked = await setup({
        catalog: vaults,
        settings: {
          ...siteDefault("visa-1"),
          itemPolicies: [
            {
              ...ref("visa-1"),
              itemName: "Visa personal",
              selected: false,
              excluded: true,
              excludedFields: [],
            },
          ],
          accountPolicies: settings.accountPolicies,
        },
      }).section(7, state(), true);
      expect(blocked?.cards.map((card) => card.itemId)).not.toContain("visa-1");
      expect(blocked?.preselect).toBeUndefined();
      // Another site's default says nothing here.
      const other = await setup({
        settings: { cardSiteDefaults: [{ site: "other.test", ...ref("visa-1") }] },
      }).section(7, state(), true);
      expect(other?.preselect).toBeUndefined();
      // A locked vault lists no card, so its default chooses none.
      const locked = await setup({
        catalog: catalog(CARDS, "locked"),
        settings: siteDefault("visa-1"),
      }).section(7, state(), true);
      expect(locked?.preselect).toBeUndefined();
      expect(locked?.defaults).toBeUndefined();
    });

    it("marks the cards of an account connected twice as no default", async () => {
      const once = catalog(CARDS);
      const twice: VaultCatalog = {
        connections: [
          ...once.connections,
          { ...once.connections[0]!, id: "again", label: "Synthetic vault again" },
        ],
      };
      const section = await setup({ catalog: twice }).section(7, state(), true);
      expect(section?.cards.length).toBeGreaterThan(0);
      expect(section?.cards.every((card) => card.noDefault)).toBe(true);
      const single = await setup().section(7, state(), true);
      expect(single?.cards.some((card) => card.noDefault)).toBe(false);
    });

    it("chooses the only card over another site default, and nothing before the page is ready", async () => {
      const only = await setup({
        catalog: catalog([CARDS[0]!]),
        settings: { cardDefault: ref("visa-1") },
      }).section(7, state(), true);
      expect(only?.preselect).toMatchObject({ itemId: "visa-1", by: "only" });
      const pending = await setup({ settings: siteDefault("visa-1") }).section(
        7,
        state({ pending: true, complete: false }),
        true,
      );
      expect(pending?.preselect).toBeUndefined();
      expect(pending?.defaults?.site).toEqual({ connectionId: "personal", itemId: "visa-1" });
    });
  });

  it("says why nothing can be filled", async () => {
    const locked = await setup({ catalog: catalog([], "locked") }).section(7, state(), true);
    expect(locked).toMatchObject({ ready: false, reasons: [{ code: "vault-locked" }] });
    const none = await setup({ catalog: catalog([]) }).section(7, state(), true);
    expect(none?.reasons).toEqual([{ code: "no-card" }]);
    const limit = await setup().section(
      7,
      state({
        complete: false,
        documents: [
          {
            ...state().documents[0]!,
            judgement: { outcome: "unavailable", reason: "card-form-limit" },
          },
        ],
      }),
      true,
    );
    expect(limit?.reasons).toEqual([{ code: "daily-limit" }]);
    const blocked = await setup().section(
      7,
      state({ blocked: "not-connected", documents: [] }),
      true,
    );
    expect(blocked?.reasons).toEqual([{ code: "not-connected" }]);
  });

  it("names a frame it does not fill: an unclear one always, an unrelated one only beside no form", async () => {
    const frame = (reason: "unclear" | "unrelated") => ({
      id: "frame:1",
      frameId: 3,
      documentId: "ad-1",
      origin: "https://ads.example",
      judged: reason,
      role: reason,
      fillable: false,
      reason,
    });
    const run = setup();
    const unclear = await run.section(7, state({ frames: [frame("unclear")] }), true);
    expect(unclear).toMatchObject({
      ready: true,
      reasons: [{ code: "frame-not-filled", host: "ads.example" }],
    });
    const ad = await run.section(7, state({ frames: [frame("unrelated")] }), true);
    expect(ad?.reasons).toEqual([]);
    const lone = await run.section(
      7,
      state({ complete: false, frames: [frame("unrelated")] }),
      true,
    );
    expect(lone?.reasons).toEqual([{ code: "frame-not-filled", host: "ads.example" }]);
  });

  it("names one destination per host, its details in the popup's order, when a provider splits the card", async () => {
    const split = state();
    split.documents[0]!.judgement = {
      outcome: "judged",
      source: "call",
      purpose: "payment",
      meaning: "00000000",
      details: [{ candidate: "c1", field: "card-name", target: { by: "id", value: "name" } }],
    };
    // The provider's frames come in another order than the popup names their details in.
    const fields = ["card-code", "card-expiry", "card-number"] as const;
    fields.forEach((field, at) => {
      split.documents.push({
        ...split.documents[0]!,
        document: "frame",
        frameId: 3 + at,
        documentId: `pay-${at}`,
        origin: "https://js.pay.example",
        path: "/elements",
        frame: `frame:${at}`,
        signature: `pay-${at}`,
        judgement: {
          outcome: "judged",
          source: "call",
          purpose: "payment",
          meaning: "00000000",
          details: [{ candidate: "c1", field, target: { by: "id", value: field } }],
        },
      });
      split.frames.push({
        id: `frame:${at}`,
        frameId: 3 + at,
        documentId: `pay-${at}`,
        origin: "https://js.pay.example",
        judged: "payment-provider",
        role: "payment-provider",
        fillable: true,
      });
    });
    expect((await setup().section(7, split, true))?.destinations).toEqual([
      { host: "shop.example.test", details: ["card-name"] },
      { host: "js.pay.example", details: ["card-number", "card-expiry", "card-code"] },
    ]);
  });

  it("is not ready while a frame to fill is on an excluded site or one not allowed", async () => {
    const provider = state();
    provider.documents.push({
      ...provider.documents[0]!,
      document: "frame",
      frameId: 3,
      documentId: "pay-1",
      origin: "https://js.pay.example",
      path: "/elements",
      frame: "frame:1",
      signature: "pay",
    });
    provider.frames.push({
      id: "frame:1",
      frameId: 3,
      documentId: "pay-1",
      origin: "https://js.pay.example",
      judged: "payment-provider",
      role: "payment-provider",
      fillable: true,
    });
    expect(await setup().section(7, provider, true)).toMatchObject({ ready: true, reasons: [] });
    for (const settings of [
      { excludedSites: [{ hostname: "pay.example", includeSubdomains: true }] },
      {
        allowedSitesEnabled: true,
        allowedSites: [{ hostname: "shop.example.test", includeSubdomains: false }],
      },
    ])
      // oxlint-disable-next-line no-await-in-loop -- one settings at a time
      expect(await setup({ settings }).section(7, provider, true)).toMatchObject({
        ready: false,
        reasons: [{ code: "frame-site-excluded", host: "js.pay.example" }],
      });
    // Said first, so a page full of other frames never pushes it out of the list.
    for (let at = 0; at < 10; at += 1)
      provider.frames.push({
        id: `frame:ad-${at}`,
        frameId: 10 + at,
        documentId: `ad-${at}`,
        origin: `https://ad${at}.example`,
        judged: "unclear",
        role: "unclear",
        fillable: false,
        reason: "unclear",
      });
    const crowded = await setup({
      settings: { excludedSites: [{ hostname: "pay.example", includeSubdomains: true }] },
    }).section(7, provider, true);
    expect(crowded?.reasons).toHaveLength(8);
    expect(crowded?.reasons[0]).toEqual({ code: "frame-site-excluded", host: "js.pay.example" });
  });

  it("shows nothing on an excluded site, a non-payment page or one only the popup asked about", async () => {
    const excluded = setup({
      settings: { excludedSites: [{ hostname: "shop.example.test", includeSubdomains: false }] },
    });
    expect(await excluded.section(7, state(), true)).toBeUndefined();
    expect(
      await setup().section(7, state({ blocked: "nothing", documents: [] }), true),
    ).toBeUndefined();
    expect(await setup().section(7, undefined, true)).toBeUndefined();
    const checking = state({ pending: true, complete: false, documents: [] });
    expect(await setup().section(7, checking, false)).toBeUndefined();
    expect(await setup().section(7, checking, true)).toMatchObject({
      pending: true,
      ready: false,
      reasons: [{ code: "checking" }],
    });
    expect(
      await setup().section(
        7,
        state({ top: { documentId: "top-1", page: "http://shop.example.test/" } }),
        true,
      ),
    ).toBeUndefined();
  });
});

describe("the section of a card verification form (ADR 0035 amendment of 2026-12-25)", () => {
  const asks = state({
    verifies: true,
    complete: false,
    documents: [
      {
        ...state().documents[0]!,
        judgement: {
          outcome: "judged",
          source: "call",
          purpose: "verification",
          meaning: "00000000",
          details: [
            { candidate: "c1", field: "card-expiry", target: { by: "id", value: "exp" } },
            { candidate: "c2", field: "card-code", target: { by: "id", value: "cvc" } },
          ],
        },
      },
    ],
  });
  const kept = { connectionId: "personal", itemId: "visa-2" };

  it("lists the cards with the login a choice is kept for, reading no number", async () => {
    const run = setup({ verify: { login: "Synthetic login" } });
    expect(await run.section(7, asks, true)).toMatchObject({
      ready: true,
      verify: { login: "Synthetic login" },
      destinations: [{ host: "shop.example.test", details: ["card-expiry", "card-code"] }],
      cards: [{ itemId: "master-1" }, { itemId: "visa-2" }, { itemId: "visa-1" }],
      reasons: [],
    });
    expect(run.reads).toEqual([]);
    expect(run.hints).not.toHaveBeenCalled();
  });

  it("chooses the card kept for the login before a default card", async () => {
    const run = setup({
      verify: { login: "Synthetic login", linked: kept, filled: true },
      settings: {
        defaultCard: {
          provider: "dummy",
          server: "cloud-us",
          userId: "synthetic-account",
          itemId: "visa-1",
        },
      } as Partial<LocalSettings>,
    });
    expect(await run.section(7, asks, true)).toMatchObject({
      preselect: { ...kept, by: "linked" },
      verify: { login: "Synthetic login", linked: true, filled: true },
    });
  });

  it("tells what chose the card that was filled when the person had not", async () => {
    const run = setup({
      verify: { login: "Synthetic login", linked: kept, filled: true, picked: "ai" },
    });
    expect(await run.section(7, asks, true)).toMatchObject({
      preselect: { ...kept, by: "linked" },
      verify: { linked: true, filled: true, picked: "ai" },
    });
  });

  it("offers nothing where verification pages are off", async () => {
    const run = setup({
      verify: {},
      settings: {
        pagePermissionDefaults: { "sign-in": "auto", confirm: "off", "personal-details": "fill" },
      },
    });
    expect(await run.section(7, asks, true)).toBeUndefined();
    // A whole card form is none of them.
    expect(await run.section(7, state(), true)).toMatchObject({ ready: true });
  });

  describe("that asks for the paying bank account's last four digits", () => {
    const [document] = asks.documents;
    if (document?.judgement.outcome !== "judged") throw new Error("Not judged");
    const { judgement } = document;
    const account = {
      candidate: "c3",
      field: "account-last-4" as const,
      target: { by: "id" as const, value: "bank" },
    };
    const asksAccount: CardTabState = {
      ...asks,
      documents: [
        { ...document, judgement: { ...judgement, details: [...judgement.details, account] } },
      ],
    };
    const digits = (itemId?: string): FindAccountDigits =>
      vi.fn(
        async () =>
          ({
            ...(itemId ? { source: { connectionId: "personal", itemId } } : {}),
            miss: "no-item",
          }) as AccountDigits,
      );
    const others = ["card-expiry", "card-code"];
    const gave = { connectionId: "personal", itemId: "master-1" };

    it("names the detail, and no item before its field is read", async () => {
      const accountDigits = digits("visa-1");
      const run = setup({ verify: { login: "Synthetic login" }, accountDigits });
      expect(await run.section(7, asksAccount, true)).toMatchObject({
        destinations: [{ details: [...others, "account-last-4"] }],
        verify: { login: "Synthetic login" },
      });
      expect((await run.section(7, asksAccount, true))?.verify).not.toHaveProperty("account");
      expect(accountDigits).toHaveBeenCalled();
      expect(run.reads).toEqual([]);
    });

    it("says that they are left to the person when no item does", async () => {
      const run = setup({ verify: {}, accountDigits: digits() });
      const section = await run.section(7, asksAccount, true);
      expect(section?.verify).toEqual({ account: {} });
      expect(section?.destinations).toEqual([{ host: "shop.example.test", details: others }]);
    });

    it("names the item that gave the ones in the page, whichever would give them now", async () => {
      const filled = { linked: kept, filled: true as const };
      const run = setup({ verify: { ...filled, account: gave }, accountDigits: digits("visa-1") });
      expect(await run.section(7, asksAccount, true)).toMatchObject({
        destinations: [{ details: [...others, "account-last-4"] }],
        verify: { filled: true, account: { item: "Mastercard" } },
      });
      // None went in, though an item would give them now.
      const without = setup({ verify: filled, accountDigits: digits("visa-1") });
      const section = await without.section(7, asksAccount, true);
      expect(section?.verify).toEqual({ filled: true, linked: true, account: {} });
      expect(section?.destinations).toEqual([{ host: "shop.example.test", details: others }]);
    });

    it("offers the other two when the search for the item fails", async () => {
      const accountDigits: FindAccountDigits = async () => {
        throw new Error("Synthetic");
      };
      const section = await setup({ verify: {}, accountDigits }).section(7, asksAccount, true);
      expect(section).toMatchObject({ ready: true, destinations: [{ details: others }] });
      expect(section?.verify).toEqual({});
    });
  });
});
