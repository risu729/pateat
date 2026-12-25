import {
  createDefaultSettings,
  createSettingsStore,
  MAX_CARD_SITE_DEFAULTS,
  type SettingsSnapshot,
  type VaultCatalog,
} from "@pateat/contracts";
import { describe, expect, it, vi } from "vitest";
import { createCardDefaults } from "./card-defaults";
import type { CardTabState } from "./card-form-state";

// ADR 0035 amendment of 2026-12-11: the popup's default card of a site and for all sites,
// written by the worker. Synthetic accounts, items and pages only.

const USER = "synthetic-account";
const vaults: VaultCatalog = {
  connections: [
    {
      id: "personal",
      label: "Synthetic vault",
      provider: "dummy",
      server: "cloud-us",
      userId: USER,
      groups: [],
      items: ["visa", "login"].map((id) => ({
        id,
        label: id,
        allowedOrigins: [],
        groupIds: [],
        fields:
          id === "visa"
            ? [{ id: "card.number", label: "Number", name: null, kind: "text" as const }]
            : [{ id: "password", label: "Password", name: null, kind: "hidden" as const }],
      })),
    },
  ],
};
const reference = (itemId: string) => ({
  provider: "dummy",
  server: "cloud-us",
  userId: USER,
  itemId,
});

function state(page: string): CardTabState {
  return {
    version: 1,
    top: { documentId: "top-1", page },
    trigger: "popup",
    updatedAt: 1,
    pending: false,
    verifies: false,
    documents: [],
    frames: [],
    complete: true,
  };
}

function setup(options: { page?: string | undefined; settings?: object } = {}) {
  let stored: SettingsSnapshot = {
    version: 1,
    revision: 3,
    settings: { ...createDefaultSettings(vaults), ...options.settings },
  };
  const store = createSettingsStore(
    {
      read: async () => structuredClone(stored),
      write: async (snapshot) => {
        stored = structuredClone(snapshot) as SettingsSnapshot;
      },
    },
    vaults,
  );
  const saved = vi.fn();
  const page = "page" in options ? options.page : "https://checkout.shop.example/pay";
  const defaults = createCardDefaults({
    state: async (_tabId, documentId) =>
      page !== undefined && documentId === "top-1" ? state(page) : undefined,
    settings: store,
    saved,
  });
  const ask = (
    card: { connectionId: string; itemId: string } | null,
    documentId = "top-1",
    scope: "site" | "all" = "site",
  ) => defaults.handle({ version: 1, type: "card.default", tabId: 7, documentId, scope, card });
  return { ask, handle: defaults.handle, saved, stored: () => stored };
}

const visa = { connectionId: "personal", itemId: "visa" };

describe("the popup's default card of a site", () => {
  it("stores the card's account and item ID for the top page's registrable domain", async () => {
    const run = setup();
    expect(await run.ask(visa)).toEqual({ ok: true });
    expect(run.stored().settings.cardSiteDefaults).toEqual([
      { site: "shop.example", ...reference("visa") },
    ]);
    expect(run.stored().changes).toEqual([{ revision: 4, cause: "card-default" }]);
    expect(run.saved).toHaveBeenCalledWith("card-default");
    // Set again, nothing is written.
    expect(await run.ask(visa)).toEqual({ ok: true });
    expect(run.stored().revision).toBe(4);
    expect(run.saved).toHaveBeenCalledTimes(1);
    // Cleared, the list goes.
    expect(await run.ask(null)).toEqual({ ok: true });
    expect(run.stored().settings).not.toHaveProperty("cardSiteDefaults");
    expect(run.stored().revision).toBe(5);
  });

  it("stores and clears the default card for all sites, on any page of the section", async () => {
    // An https page without a registrable domain still takes the default for all sites.
    const run = setup({ page: "https://github.io/pay" });
    expect(await run.ask(visa)).toEqual({ ok: false, reason: "page-changed" });
    expect(await run.ask(visa, "top-1", "all")).toEqual({ ok: true });
    expect(run.stored().settings.cardDefault).toEqual(reference("visa"));
    expect(run.stored().settings).not.toHaveProperty("cardSiteDefaults");
    expect(run.stored().changes).toEqual([{ revision: 4, cause: "card-default" }]);
    expect(run.saved).toHaveBeenCalledWith("card-default");
    // Set again, nothing is written.
    expect(await run.ask(visa, "top-1", "all")).toEqual({ ok: true });
    expect(run.stored().revision).toBe(4);
    expect(await run.ask({ connectionId: "personal", itemId: "login" }, "top-1", "all")).toEqual({
      ok: false,
      reason: "not-a-card",
    });
    expect(await run.ask(visa, "top-2", "all")).toEqual({ ok: false, reason: "page-changed" });
    expect(await run.ask(null, "top-1", "all")).toEqual({ ok: true });
    expect(run.stored().settings).not.toHaveProperty("cardDefault");
    expect(run.stored().revision).toBe(5);
    expect(run.saved).toHaveBeenCalledTimes(2);
  });

  it("keeps a site's default and the one for all sites apart", async () => {
    const run = setup({
      settings: { cardSiteDefaults: [{ site: "shop.example", ...reference("visa") }] },
    });
    expect(await run.ask(null, "top-1", "all")).toEqual({ ok: true });
    expect(run.stored().revision).toBe(3);
    expect(await run.ask(visa, "top-1", "all")).toEqual({ ok: true });
    expect(await run.ask(null)).toEqual({ ok: true });
    expect(run.stored().settings).not.toHaveProperty("cardSiteDefaults");
    expect(run.stored().settings.cardDefault).toEqual(reference("visa"));
  });

  it("answers nothing for a request without a valid scope", async () => {
    const run = setup();
    const answers = await Promise.all(
      [{}, { scope: "page" }, { scope: "ALL" }, { scope: null }].map((scope) =>
        run.handle({
          version: 1,
          type: "card.default",
          tabId: 7,
          documentId: "top-1",
          card: visa,
          ...scope,
        }),
      ),
    );
    expect(answers).toEqual([undefined, undefined, undefined, undefined]);
    expect(run.stored().revision).toBe(3);
    expect(run.saved).not.toHaveBeenCalled();
  });

  it("refuses an item that is no card Pateat may use", async () => {
    const run = setup();
    expect(await run.ask({ connectionId: "personal", itemId: "login" })).toEqual({
      ok: false,
      reason: "not-a-card",
    });
    expect(await run.ask({ connectionId: "other", itemId: "visa" })).toEqual({
      ok: false,
      reason: "not-a-card",
    });
    expect(run.stored().revision).toBe(3);
    expect(run.saved).not.toHaveBeenCalled();
  });

  it("refuses a page that changed or has no site", async () => {
    expect(await setup({ page: undefined }).ask(visa)).toEqual({
      ok: false,
      reason: "page-changed",
    });
    expect(await setup().ask(visa, "top-2")).toEqual({ ok: false, reason: "page-changed" });
    expect(await setup({ page: "http://shop.example/pay" }).ask(visa)).toEqual({
      ok: false,
      reason: "page-changed",
    });
  });

  it("refuses the default for all sites from a page that is not https", async () => {
    const runs = ["http://shop.example/pay", "http://192.0.2.1/pay", "file:///pay.html"].map(
      (page) => setup({ page }),
    );
    const answers = await Promise.all(
      runs.flatMap((run) => [run.ask(visa, "top-1", "all"), run.ask(null, "top-1", "all")]),
    );
    expect(answers).toEqual(Array(6).fill({ ok: false, reason: "page-changed" }));
    for (const run of runs) {
      expect(run.stored().revision).toBe(3);
      expect(run.saved).not.toHaveBeenCalled();
    }
  });

  it("refuses a new site once the list is full, but changes a listed one", async () => {
    const full = Array.from({ length: MAX_CARD_SITE_DEFAULTS }, (_, index) => ({
      site: index ? `site${index}.example` : "shop.example",
      ...reference("visa"),
      itemId: index ? "visa" : "old",
    }));
    const listed = setup({ settings: { cardSiteDefaults: full } });
    expect(await listed.ask(visa)).toEqual({ ok: true });
    expect(listed.stored().settings.cardSiteDefaults).toHaveLength(MAX_CARD_SITE_DEFAULTS);
    const other = setup({
      page: "https://new.example/pay",
      settings: { cardSiteDefaults: full },
    });
    expect(await other.ask(visa)).toEqual({ ok: false, reason: "full" });
    expect(other.stored().revision).toBe(3);
  });

  it("says the settings were not saved when the store fails", async () => {
    const saved = vi.fn();
    const defaults = createCardDefaults({
      state: async () => state("https://shop.example/pay"),
      settings: { update: vi.fn().mockRejectedValue(new Error("storage-unavailable")) },
      saved,
    });
    expect(
      await defaults.handle({
        version: 1,
        type: "card.default",
        tabId: 7,
        documentId: "top-1",
        scope: "site",
        card: null,
      }),
    ).toEqual({ ok: false, reason: "unavailable" });
    expect(saved).not.toHaveBeenCalled();
  });

  it("answers nothing for another request", async () => {
    const run = setup();
    const defaults = createCardDefaults({
      state: async () => undefined,
      settings: { update: vi.fn() },
      saved: run.saved,
    });
    expect(await defaults.handle({ version: 1, type: "card.state", tabId: 7 })).toBeUndefined();
  });
});
