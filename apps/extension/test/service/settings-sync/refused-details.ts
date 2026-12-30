import { type RefusedDetailValue } from "@pateat/contracts";
import { expect, it } from "vitest";
import { mergeSyncedSettings, syncedSettings } from "../../../src/service/settings-sync";
import type { SettingsSyncFixtures } from "../../../src/service/settings-sync.test";

type RefusedDetailsContext = Pick<
  SettingsSyncFixtures,
  "setup" | "settingsOf" | "state" | "baseOf" | "CONNECTION" | "never" | "localConnection"
>;

// Synthetic IDs only.

const refused = (field: number, minute = 0): RefusedDetailValue => ({
  origin: "https://login.example",
  provider: "bitwarden",
  server: "cloud-us",
  userId: "70000000-0000-4000-8000-000000000001",
  itemId: "80000000-0000-4000-8000-000000000001",
  detail: "secret-answer",
  source: { itemId: "80000000-0000-4000-8000-000000000001", field },
  refusedAt: new Date(Date.UTC(2026, 11, 30, 6, minute)).toISOString(),
});

/** Values a site refused, which no other device of the owner sends again. */
export function registerRefusedDetails({
  setup,
  settingsOf,
  state,
  baseOf,
  CONNECTION,
  never,
  localConnection,
}: RefusedDetailsContext) {
  it("uploads this device's refusal and downloads another device's (ADR 0061)", async () => {
    const first = setup({
      local: settingsOf({ connections: [localConnection], refusedDetailValues: [refused(1)] }),
    });
    expect(await first.sync.run(CONNECTION, never)).toBe("synced");
    expect(first.service().settings?.refusedDetailValues).toEqual([refused(1)]);

    const second = setup({
      local: settingsOf({ connections: [localConnection] }),
      service: state(5, settingsOf({ refusedDetailValues: [refused(1)] })),
      base: baseOf(4, settingsOf({})),
    });
    expect(await second.sync.run(CONNECTION, never)).toBe("synced");
    expect(second.local()?.settings.refusedDetailValues).toEqual([refused(1)]);
  });

  it("merges each refusal alone, and drops one the person lifted", () => {
    const base = syncedSettings(settingsOf({ refusedDetailValues: [refused(1), refused(2)] }));
    const local = syncedSettings(settingsOf({ refusedDetailValues: [refused(2), refused(3)] }));
    const service = syncedSettings(
      settingsOf({ refusedDetailValues: [refused(1), refused(2), refused(4, 5)] }),
    );
    const merged = mergeSyncedSettings({ service: base, local: base }, local, service);
    expect(new Set(merged.refusedDetailValues?.map((entry) => entry.source.field))).toEqual(
      new Set([2, 3, 4]),
    );
  });
}
