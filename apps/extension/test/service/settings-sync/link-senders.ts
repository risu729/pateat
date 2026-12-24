import { MAX_LINK_SENDERS, type LinkSender } from "@pateat/contracts";
import { expect, it } from "vitest";
import { mergeSyncedSettings, syncedSettings } from "../../../src/service/settings-sync";
import type { SettingsSyncFixtures } from "../../../src/service/settings-sync.test";

type LinkSendersContext = Pick<
  SettingsSyncFixtures,
  | "setup"
  | "settingsOf"
  | "state"
  | "baseOf"
  | "CONNECTION"
  | "never"
  | "localConnection"
  | "OTHER_PROFILE"
>;

// Synthetic sites and senders only.

const chosen = (domain: string, minute = 0, site = "login.example"): LinkSender => ({
  site,
  domain,
  addedAt: new Date(Date.UTC(2026, 11, 24, 15, minute)).toISOString(),
});

/** The domains whose links always open: an owner part, apart from the learned senders. */
export function registerLinkSenders({
  setup,
  settingsOf,
  state,
  baseOf,
  CONNECTION,
  never,
  localConnection,
  OTHER_PROFILE,
}: LinkSendersContext) {
  const code = {
    site: "login.example",
    channel: "email" as const,
    sender: "a.example",
    learnedAt: "2026-12-24T15:00:00.000Z",
  };

  it("uploads this device's choice and downloads another device's, apart from code senders", async () => {
    const local = settingsOf({
      connections: [localConnection],
      linkSenders: [chosen("a.example")],
    });
    const first = setup({ local });
    expect(await first.sync.run(CONNECTION, never)).toBe("synced");
    expect(first.service().settings?.linkSenders).toEqual([chosen("a.example")]);
    expect(first.service().settings?.codeSenders).toBeUndefined();

    const second = setup({
      local: settingsOf({ connections: [localConnection], codeSenders: [code] }),
      service: state(5, settingsOf({ linkSenders: [chosen("a.example")], codeSenders: [code] })),
      base: baseOf(4, settingsOf({ codeSenders: [code] })),
    });
    expect(await second.sync.run(CONNECTION, never)).toBe("synced");
    expect(second.local()?.settings.linkSenders).toEqual([chosen("a.example")]);
    expect(second.local()?.settings.codeSenders).toEqual([code]);
  });

  it("uploads a removal, and takes another device's", async () => {
    const both = settingsOf({ linkSenders: [chosen("a.example"), chosen("b.example")] });
    const one = settingsOf({ linkSenders: [chosen("b.example")] });
    const removing = setup({
      local: { ...one, connections: [localConnection] },
      service: state(5, both),
      base: baseOf(5, both),
    });
    expect(await removing.sync.run(CONNECTION, never)).toBe("synced");
    expect(removing.service().settings?.linkSenders).toEqual([chosen("b.example")]);
    const told = setup({
      local: { ...both, connections: [localConnection] },
      service: state(6, settingsOf({})),
      base: baseOf(5, both),
    });
    expect(await told.sync.run(CONNECTION, never)).toBe("synced");
    expect(told.local()?.settings.linkSenders).toBeUndefined();
  });

  it("merges each choice alone, the service's copy first", () => {
    const base = syncedSettings(
      settingsOf({ linkSenders: [chosen("a.example"), chosen("b.example"), chosen("c.example")] }),
    );
    // Here b was removed; there a was chosen again and c removed.
    const local = syncedSettings(
      settingsOf({ linkSenders: [chosen("a.example", 3), chosen("c.example")] }),
    );
    const service = syncedSettings(
      settingsOf({ linkSenders: [chosen("a.example", 9), chosen("b.example")] }),
    );
    expect(mergeSyncedSettings({ service: base, local: base }, local, service).linkSenders).toEqual(
      [chosen("a.example", 9)],
    );
  });

  it("keeps the newest choices when two devices together pass the limit", () => {
    const list = (name: string, from: number) =>
      Array.from({ length: MAX_LINK_SENDERS }, (_, index) =>
        chosen(`${name}${index}.example`, from + index),
      );
    const empty = syncedSettings(settingsOf({}));
    const merged = mergeSyncedSettings(
      { service: empty, local: empty },
      syncedSettings(settingsOf({ linkSenders: list("old", 0) })),
      syncedSettings(settingsOf({ linkSenders: list("new", 1000) })),
    ).linkSenders;
    expect(merged).toHaveLength(MAX_LINK_SENDERS);
    expect(merged.every((entry) => entry.domain.startsWith("new"))).toBe(true);
  });

  it("belong to the owner: another profile's copy keeps this device's", async () => {
    const agreed = settingsOf({ linkSenders: [chosen("a.example")] });
    const h = setup({
      local: { ...agreed, connections: [localConnection] },
      service: { ...state(6, agreed), profileId: OTHER_PROFILE },
      base: baseOf(5, agreed),
    });
    expect(await h.sync.run(CONNECTION, never)).toBe("synced");
    expect(h.local()?.settings.linkSenders).toEqual([chosen("a.example")]);
  });
}
