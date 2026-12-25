import { expect, it } from "vitest";
import { DUMMY_VAULT_CATALOG, siteDefaultLost } from "./settings";

const personal = { provider: "dummy", server: "cloud-us", userId: "demo-personal-account" };

it("tells a default's deleted item from one that is there or cannot be judged (#2345)", () => {
  type Connection = (typeof DUMMY_VAULT_CATALOG)["connections"][number];
  const saved = { ...personal, origin: "https://bank.example", itemId: "Deleted" };
  const lost = (change: Partial<Connection>, itemId = saved.itemId, pending = false) => {
    const catalog = structuredClone(DUMMY_VAULT_CATALOG);
    const index = catalog.connections.findIndex((entry) => entry.userId === personal.userId);
    catalog.connections[index] = {
      ...catalog.connections[index]!,
      snapshotId: "60000000-0000-4000-8000-000000000001",
      state: "ready",
      ...change,
    };
    if (pending) catalog.settingsSyncPending = true;
    return siteDefaultLost({ ...saved, itemId }, catalog);
  };
  expect(lost({})).toBe("gone");
  expect(lost({ state: "review-required" })).toBe("gone");
  expect(lost({}, "primary")).toBeUndefined();
  const { items } = DUMMY_VAULT_CATALOG.connections.find(
    (entry) => entry.userId === personal.userId,
  )!;
  expect(
    lost({ items: items.map((item) => ({ ...item, inactive: true as const })) }, "primary"),
  ).toBe("gone");
  expect(lost({ unreadableItemIds: ["deleted"] })).toBe("unreadable");
  expect(lost({ unreadableItemIds: ["another"] })).toBe("gone");
  // The vault cannot tell yet, or it is not this account's.
  expect(lost({}, saved.itemId, true)).toBeUndefined();
  for (const change of [
    { state: "locked" },
    { state: "unavailable" },
    { snapshotId: undefined },
    { userId: "account-2" },
    { server: "https://vault.example" },
  ] as Partial<Connection>[])
    expect(lost(change)).toBeUndefined();
});
