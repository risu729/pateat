import { describe, expect, it } from "vitest";
import { CARD_USES_LIMIT, createCardUses } from "./card-uses";

function record(initial?: unknown) {
  const held = { value: initial };
  return {
    held,
    record: {
      read: async () => held.value,
      write: async (value: unknown) => {
        held.value = structuredClone(value);
      },
    } as never,
  };
}

describe("the device's last card fills", () => {
  it("keeps each item's latest fill, by connection and item", async () => {
    const { held, record: stored } = record();
    const uses = createCardUses(stored);
    void uses.note("personal", "card-1", 10);
    void uses.note("work", "card-1", 20);
    await uses.note("personal", "card-1", 30);
    expect(await uses.all()).toEqual(
      new Map([
        [JSON.stringify(["personal", "card-1"]), 30],
        [JSON.stringify(["work", "card-1"]), 20],
      ]),
    );
    // Only IDs and times: no card value or name.
    expect(held.value).toEqual([
      { connectionId: "personal", itemId: "card-1", at: 30 },
      { connectionId: "work", itemId: "card-1", at: 20 },
    ]);
  });

  it("drops damaged entries and keeps the latest within its limit", async () => {
    const { held, record: stored } = record([
      { connectionId: "personal", itemId: "card-1", at: 1 },
      { connectionId: "", itemId: "broken", at: 2 },
      "junk",
    ]);
    const uses = createCardUses(stored);
    expect([...(await uses.all()).keys()]).toEqual([JSON.stringify(["personal", "card-1"])]);
    for (let at = 0; at <= CARD_USES_LIMIT; at += 1)
      void uses.note("personal", `item-${at}`, at + 10);
    await uses.note("personal", "last", 10_000);
    expect((held.value as unknown[]).length).toBe(CARD_USES_LIMIT);
    expect((held.value as { itemId: string }[])[0]?.itemId).toBe("last");
  });

  it("reads nothing from storage it cannot read", async () => {
    const uses = createCardUses({
      read: async () => {
        throw new Error("unavailable");
      },
      write: async () => undefined,
    } as never);
    expect(await uses.all()).toEqual(new Map());
  });
});
