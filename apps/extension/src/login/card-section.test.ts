import { createDefaultSettings, type LocalSettings, type VaultCatalog } from "@pateat/contracts";
import { describe, expect, it, vi } from "vitest";
import type { CardTabState } from "./card-form-state";
import { cardChoices, createCardSections, orderCards } from "./card-section";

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

  it("chooses the one card the page's last four digits name", async () => {
    const run = setup({ hints: { ok: true, last4: ["1881"], brands: [] } });
    const section = await run.section(7, state(), true);
    expect(section?.preselect).toEqual({ connectionId: "personal", itemId: "visa-2" });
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
    expect(master?.preselect).toEqual({ connectionId: "personal", itemId: "master-1" });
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
    });
    expect(one.reads).toEqual([]);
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
