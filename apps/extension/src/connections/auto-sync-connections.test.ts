import { createDefaultSettings } from "@pateat/contracts";
import { describe, expect, it } from "vitest";
import { autoSyncedConnections } from "./auto-sync";

describe("autoSyncedConnections", () => {
  it("checks only enabled accounts, leaving unknown and ambiguous ones out", async () => {
    const owner = { provider: "bitwarden", server: "https://vault.example", userId: "owner" };
    const other = { ...owner, userId: "other" };
    const policy = (who: typeof owner, enabled: boolean) => ({
      ...who,
      accountName: "Vault",
      enabled,
      selection: { mode: "all" as const },
    });
    const settings = {
      ...createDefaultSettings({ connections: [] }),
      accountPolicies: [policy(owner, true), policy(other, false)],
    };
    const accounts: Record<string, typeof owner | undefined> = {
      enabled: owner,
      disabled: other,
      unknown: undefined,
    };
    const ids = await autoSyncedConnections({
      configurations: async () =>
        [...Object.keys(accounts), "failing"].map((connectionId) => ({
          profile: { connectionId },
        })),
      account: async (id) => {
        if (id === "failing") throw new Error("unreadable");
        return accounts[id];
      },
      settings: async () => settings,
    });
    expect(ids).toEqual(["enabled"]);
    // An account whose user ID also has entries for another server is not checked.
    const ambiguous = await autoSyncedConnections({
      configurations: async () => [{ profile: { connectionId: "enabled" } }],
      account: async () => owner,
      settings: async () => ({
        ...settings,
        accountPolicies: [
          ...settings.accountPolicies,
          policy({ ...owner, server: "https://b.example" }, true),
        ],
      }),
    });
    expect(ambiguous).toEqual([]);
  });
});
