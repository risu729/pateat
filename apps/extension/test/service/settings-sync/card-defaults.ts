import { MAX_CARD_SITE_DEFAULTS, type CardSiteDefault } from "@pateat/contracts";
import { expect, it } from "vitest";
import {
  exportedSettings,
  importedSettings,
  mergeSyncedSettings,
  syncedSettings,
} from "../../../src/service/settings-sync";
import type { SettingsSyncFixtures } from "../../../src/service/settings-sync.test";

export type CardDefaultsContext = Pick<
  SettingsSyncFixtures,
  "setup" | "settingsOf" | "state" | "baseOf" | "CONNECTION" | "never" | "localConnection"
>;

// Synthetic sites and card item IDs only.

const USER = "00000000-0000-4000-8000-000000000001";
const card = (itemId: string) => ({
  provider: "bitwarden",
  server: "cloud-us" as const,
  userId: USER,
  itemId,
});
const siteCard = (site: string, itemId = "card-1"): CardSiteDefault => ({
  site,
  ...card(itemId),
});

/** Default cards (ADR 0035 amendment of 2026-12-11): profile parts, merged per site. */
export function registerCardDefaults({
  setup,
  settingsOf,
  state,
  baseOf,
  CONNECTION,
  never,
  localConnection,
}: CardDefaultsContext) {
  it("uploads this device's default cards and downloads another device's", async () => {
    const local = settingsOf({
      connections: [localConnection],
      cardSiteDefaults: [siteCard("shop.example")],
      cardDefault: card("card-1"),
    });
    const first = setup({ local });
    expect(await first.sync.run(CONNECTION, never)).toBe("synced");
    expect(first.service().settings).toMatchObject({
      cardSiteDefaults: [siteCard("shop.example")],
      cardDefault: card("card-1"),
    });

    const agreed = settingsOf({ cardSiteDefaults: [siteCard("shop.example")] });
    const second = setup({
      local: { ...agreed, connections: [localConnection] },
      service: state(
        5,
        settingsOf({
          cardSiteDefaults: [siteCard("shop.example"), siteCard("travel.example", "card-2")],
          cardDefault: card("card-2"),
        }),
      ),
      base: baseOf(4, agreed),
    });
    expect(await second.sync.run(CONNECTION, never)).toBe("synced");
    expect(second.local()?.settings).toMatchObject({
      cardSiteDefaults: [siteCard("shop.example"), siteCard("travel.example", "card-2")],
      cardDefault: card("card-2"),
    });
    expect(second.transport.saveSettings).not.toHaveBeenCalled();
  });

  it("merges per site, the service's change winning, and the default for all as one value", () => {
    const base = syncedSettings(
      settingsOf({
        cardSiteDefaults: [siteCard("a.example"), siteCard("b.example"), siteCard("c.example")],
        cardDefault: card("card-1"),
      }),
    );
    // This device changed a's card and removed c; the service changed a's card too,
    // removed b, added d and cleared the default for all sites.
    const local = syncedSettings(
      settingsOf({
        cardSiteDefaults: [siteCard("a.example", "card-2"), siteCard("b.example")],
        cardDefault: card("card-1"),
      }),
    );
    const service = syncedSettings(
      settingsOf({
        cardSiteDefaults: [
          siteCard("a.example", "card-3"),
          siteCard("c.example"),
          siteCard("d.example"),
        ],
      }),
    );
    const merged = mergeSyncedSettings({ service: base, local: base }, local, service);
    expect(merged.cardSiteDefaults).toEqual([
      siteCard("a.example", "card-3"),
      siteCard("d.example"),
    ]);
    expect(merged.cardDefault).toBeUndefined();
    // A local change of the default for all sites wins when the service kept it.
    const changed = syncedSettings(settingsOf({ cardDefault: card("card-9") }));
    const kept = syncedSettings(settingsOf({ cardDefault: card("card-1") }));
    expect(mergeSyncedSettings({ service: kept, local: kept }, changed, kept).cardDefault).toEqual(
      card("card-9"),
    );
  });

  it("keeps the service's site defaults first when a merge passes the limit", () => {
    const empty = syncedSettings(settingsOf());
    const sites = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => siteCard(`${prefix}${index}.example`));
    const service = syncedSettings(
      settingsOf({ cardSiteDefaults: sites("service", MAX_CARD_SITE_DEFAULTS - 1) }),
    );
    const local = syncedSettings(settingsOf({ cardSiteDefaults: sites("local", 3) }));
    const merged = mergeSyncedSettings({ service: empty, local: empty }, local, service);
    expect(merged.cardSiteDefaults).toHaveLength(MAX_CARD_SITE_DEFAULTS);
    expect(merged.cardSiteDefaults.filter((entry) => entry.site.startsWith("service"))).toEqual(
      service.cardSiteDefaults,
    );
    expect(merged.cardSiteDefaults.at(-1)).toEqual(siteCard("local0.example"));
  });

  it("leaves the lists out of a document while none is set, and carries them in a file", () => {
    expect(exportedSettings(settingsOf())).not.toHaveProperty("cardSiteDefaults");
    expect(exportedSettings(settingsOf())).not.toHaveProperty("cardDefault");
    const file = exportedSettings(
      settingsOf({ cardSiteDefaults: [siteCard("shop.example")], cardDefault: card("card-1") }),
    );
    const imported = importedSettings(
      settingsOf({ cardSiteDefaults: [siteCard("other.example", "card-2")] }),
      file,
    );
    expect(imported.cardSiteDefaults).toEqual([
      siteCard("shop.example"),
      siteCard("other.example", "card-2"),
    ]);
    expect(imported.cardDefault).toEqual(card("card-1"));
  });
}
