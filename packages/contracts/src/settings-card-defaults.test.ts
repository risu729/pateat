import { describe, expect, it } from "vitest";
import * as v from "valibot";
import {
  cardDefaultSite,
  cardSiteDefaultsWithin,
  createDefaultSettings,
  localSettingsSchema,
  MAX_CARD_SITE_DEFAULTS,
  settingsDocumentBytes,
  withCardDefault,
  type CardSiteDefault,
  type LocalSettings,
} from "./index";

// ADR 0035 amendment of 2026-12-11: the person's default cards. Synthetic accounts and
// items only.

const card = (itemId: string) => ({
  provider: "bitwarden",
  server: "cloud-us" as const,
  userId: "00000000-0000-4000-8000-000000000001",
  itemId,
});
const siteCard = (site: string, itemId = "card-1"): CardSiteDefault => ({ site, ...card(itemId) });
const settings = (parts: Partial<LocalSettings> = {}): LocalSettings => ({
  ...createDefaultSettings({ connections: [] }),
  ...parts,
});
const sites = (count: number, prefix = "site") =>
  Array.from({ length: count }, (_, index) => siteCard(`${prefix}${index}.example`));

describe("the default cards in the settings", () => {
  it("keeps each site's card by its registrable domain, and one for all sites", () => {
    const value = settings({
      cardSiteDefaults: [siteCard("oracle.com"), siteCard("example.github.io", "card-2")],
      cardDefault: card("card-3"),
    });
    expect(v.parse(localSettingsSchema, value)).toEqual(value);
    // Absent while none is set.
    expect(v.parse(localSettingsSchema, settings())).not.toHaveProperty("cardSiteDefaults");
  });

  it("refuses a host that is not a site, a duplicate site, a card's name and a full list", () => {
    const refused = (parts: Partial<LocalSettings>) =>
      v.safeParse(localSettingsSchema, settings(parts)).success;
    expect(refused({ cardSiteDefaults: [siteCard("www.oracle.com")] })).toBe(false);
    expect(refused({ cardSiteDefaults: [siteCard("com")] })).toBe(false);
    expect(refused({ cardSiteDefaults: [siteCard("https://oracle.com")] })).toBe(false);
    expect(refused({ cardSiteDefaults: [siteCard("oracle.com"), siteCard("oracle.com")] })).toBe(
      false,
    );
    expect(
      refused({
        cardSiteDefaults: [{ ...siteCard("oracle.com"), itemName: "Visa" } as CardSiteDefault],
      }),
    ).toBe(false);
    expect(refused({ cardDefault: { ...card("card-1"), itemName: "Visa" } as never })).toBe(false);
    expect(refused({ cardSiteDefaults: sites(MAX_CARD_SITE_DEFAULTS) })).toBe(true);
    expect(refused({ cardSiteDefaults: sites(MAX_CARD_SITE_DEFAULTS + 1) })).toBe(false);
  });

  it("fits a full list well inside the settings document's limit", () => {
    expect(
      settingsDocumentBytes(settings({ cardSiteDefaults: sites(MAX_CARD_SITE_DEFAULTS) })),
    ).toBeLessThan(40 * 1024);
  });

  it("names the top page's registrable domain as the site", () => {
    expect(cardDefaultSite("https://cloud.oracle.com")).toBe("oracle.com");
    expect(cardDefaultSite("https://shop.example.co.jp")).toBe("example.co.jp");
    expect(cardDefaultSite("https://127.0.0.1:8443")).toBe("127.0.0.1");
    expect(cardDefaultSite("https://co.jp")).toBeUndefined();
  });
});

describe("setting and clearing a default card", () => {
  it("sets, replaces and clears a site's card, leaving an empty list out", () => {
    const set = withCardDefault(settings(), "shop.example", card("card-1"));
    expect(set).not.toBe("full");
    expect((set as LocalSettings).cardSiteDefaults).toEqual([siteCard("shop.example")]);
    const replaced = withCardDefault(set as LocalSettings, "shop.example", card("card-2"));
    expect((replaced as LocalSettings).cardSiteDefaults).toEqual([
      siteCard("shop.example", "card-2"),
    ]);
    const cleared = withCardDefault(replaced as LocalSettings, "shop.example", undefined);
    expect(cleared).not.toHaveProperty("cardSiteDefaults");
  });

  it("answers the same settings when nothing changes", () => {
    const value = settings({ cardSiteDefaults: [siteCard("shop.example")] });
    expect(withCardDefault(value, "shop.example", card("card-1"))).toBe(value);
    expect(withCardDefault(value, "other.example", undefined)).toBe(value);
    expect(withCardDefault(value, "all", undefined)).toBe(value);
  });

  it("sets and clears the default for all sites", () => {
    const set = withCardDefault(settings(), "all", { ...card("card-1"), extra: 1 } as never);
    expect((set as LocalSettings).cardDefault).toEqual(card("card-1"));
    expect(withCardDefault(set as LocalSettings, "all", card("card-1"))).toBe(set);
    expect(withCardDefault(set as LocalSettings, "all", undefined)).not.toHaveProperty(
      "cardDefault",
    );
  });

  it("refuses a new site past the limit, never dropping another site's card", () => {
    const full = settings({ cardSiteDefaults: sites(MAX_CARD_SITE_DEFAULTS) });
    expect(withCardDefault(full, "new.example", card("card-1"))).toBe("full");
    const changed = withCardDefault(full, "site0.example", card("card-2"));
    expect((changed as LocalSettings).cardSiteDefaults).toHaveLength(MAX_CARD_SITE_DEFAULTS);
    expect(withCardDefault(full, "site0.example", undefined)).not.toBe("full");
  });

  it("cuts a merge past the limit, keeping the service's entries first", () => {
    const service = sites(MAX_CARD_SITE_DEFAULTS - 1, "service");
    const local = sites(2, "local");
    const merged = cardSiteDefaultsWithin([...local, ...service], service);
    expect(merged).toHaveLength(MAX_CARD_SITE_DEFAULTS);
    expect(merged[0]).toEqual(local[0]);
    expect(merged).not.toContainEqual(local[1]);
    const small = [siteCard("a.example")];
    expect(cardSiteDefaultsWithin(small, [])).toEqual(small);
  });
});
