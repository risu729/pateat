import { MAX_CODE_SENDERS, type CodeSender } from "@pateat/contracts";
import { expect, it } from "vitest";
import { mergeSyncedSettings, syncedSettings } from "../../../src/service/settings-sync";
import type { SettingsSyncFixtures } from "../../../src/service/settings-sync.test";

export type CodeSendersContext = Pick<
  SettingsSyncFixtures,
  | "setup"
  | "settingsOf"
  | "state"
  | "baseOf"
  | "CONNECTION"
  | "never"
  | "localConnection"
  | "site"
  | "OTHER_PROFILE"
>;

// Synthetic sites and senders only.

const at = (minute: number) => new Date(Date.UTC(2026, 11, 11, 6, minute)).toISOString();
const email = (sender: string, minute = 0, site = "claude.ai"): CodeSender => ({
  site,
  channel: "email",
  sender,
  learnedAt: at(minute),
});
const sms = (sender: string, minute = 0): CodeSender => ({
  site: "bank.example",
  channel: "sms",
  sender,
  learnedAt: at(minute),
});

/** Learned code senders (ADR 0092): owner parts that name a site, a channel and a sender. */
export function registerCodeSenders({
  setup,
  settingsOf,
  state,
  baseOf,
  CONNECTION,
  never,
  localConnection,
  site,
  OTHER_PROFILE,
}: CodeSendersContext) {
  it("uploads this device's learned senders and downloads another device's", async () => {
    const local = settingsOf({ connections: [localConnection], codeSenders: [sms("SMBC")] });
    const first = setup({ local });
    expect(await first.sync.run(CONNECTION, never)).toBe("synced");
    expect(first.service().settings?.codeSenders).toEqual([sms("SMBC")]);

    const agreed = settingsOf({ codeSenders: [sms("SMBC")] });
    const second = setup({
      local: { ...agreed, connections: [localConnection] },
      service: state(5, settingsOf({ codeSenders: [sms("SMBC"), email("anthropic.com")] })),
      base: baseOf(4, agreed),
    });
    expect(await second.sync.run(CONNECTION, never)).toBe("synced");
    expect(second.local()?.settings.codeSenders).toEqual([sms("SMBC"), email("anthropic.com")]);
    expect(second.transport.saveSettings).not.toHaveBeenCalled();
  });

  it("merges per sender: the service's change wins, and each side's other edits stay", () => {
    const base = syncedSettings(
      settingsOf({ codeSenders: [sms("A"), sms("B"), sms("C"), sms("D")] }),
    );
    // This device learned A again and removed C; the service learned A again later,
    // removed B and learned E.
    const local = syncedSettings(settingsOf({ codeSenders: [sms("A", 5), sms("B"), sms("D")] }));
    const service = syncedSettings(
      settingsOf({ codeSenders: [sms("A", 9), sms("C"), sms("D"), sms("E")] }),
    );
    expect(mergeSyncedSettings({ service: base, local: base }, local, service).codeSenders).toEqual(
      [sms("A", 9), sms("D"), sms("E")],
    );
  });

  it("keeps one entry for a sender both sides learned, whatever its letter case", () => {
    const empty = syncedSettings(settingsOf());
    const local = syncedSettings(settingsOf({ codeSenders: [sms("smbc", 3)] }));
    const service = syncedSettings(settingsOf({ codeSenders: [sms("SMBC", 1)] }));
    expect(
      mergeSyncedSettings({ service: empty, local: empty }, local, service).codeSenders,
    ).toEqual([sms("SMBC", 1)]);
  });

  it(`drops the oldest learned past ${MAX_CODE_SENDERS} when both sides learned some`, async () => {
    // Each side holds 200 of its own; together they pass the limit, and the merge keeps
    // the 300 learned last rather than refusing the sync.
    const sideOf = (prefix: string, offset: number) =>
      Array.from({ length: 200 }, (_, index) =>
        email(`${prefix}${index}.example`, 0, "claude.ai"),
      ).map((entry, index) => ({
        ...entry,
        learnedAt: new Date(Date.UTC(2026, 11, 11, 0, 0, offset + index * 2)).toISOString(),
      }));
    const mine = sideOf("local", 0);
    const theirs = sideOf("service", 1);
    const h = setup({
      local: settingsOf({ connections: [localConnection], codeSenders: mine }),
      service: state(3, settingsOf({ codeSenders: theirs })),
      base: baseOf(3, settingsOf()),
    });
    expect(await h.sync.run(CONNECTION, never)).toBe("synced");
    const merged = h.local()?.settings.codeSenders ?? [];
    expect(merged).toHaveLength(MAX_CODE_SENDERS);
    // The 100 oldest of the 400, alternating between the sides, went.
    const gone = [...mine.slice(0, 50), ...theirs.slice(0, 50)];
    for (const entry of gone) expect(merged).not.toContainEqual(entry);
    expect(merged).toEqual(expect.arrayContaining([...mine.slice(50), ...theirs.slice(50)]));
    expect(h.service().settings?.codeSenders).toEqual(merged);
  });

  it("keeps this device's learned senders when it adopts another profile", async () => {
    // Learned senders belong to the owner, not to a profile (ADR 0076): a profile's site
    // settings replace this device's, while both sides' senders merge.
    const local = settingsOf({
      excludedSites: [site("local-only.example")],
      codeSenders: [sms("SMBC")],
    });
    const remote = settingsOf({
      excludedSites: [site("intranet.example")],
      codeSenders: [email("anthropic.com")],
    });
    const h = setup({ local, service: state(3, remote) });
    expect(await h.sync.run(CONNECTION, never)).toBe("synced");
    const merged = settingsOf({
      excludedSites: [site("intranet.example")],
      codeSenders: [email("anthropic.com"), sms("SMBC")],
    });
    expect(h.service()).toEqual(state(4, merged));
    expect(h.local()?.settings).toEqual(merged);
  });

  it("does not bring back a sender removed while this device moved to a new profile", async () => {
    const agreed = settingsOf({ codeSenders: [sms("SMBC"), email("anthropic.com")] });
    const h = setup({
      local: agreed,
      service: {
        ...state(6, settingsOf({ codeSenders: [email("anthropic.com")] })),
        profileId: OTHER_PROFILE,
        newProfile: true,
      },
      base: baseOf(4, agreed),
    });
    expect(await h.sync.run(CONNECTION, never)).toBe("synced");
    expect(h.local()?.settings.codeSenders).toEqual([email("anthropic.com")]);
    expect(h.service().settings?.codeSenders).toEqual([email("anthropic.com")]);
  });
}
