import { describe, expect, it } from "vitest";
import { createPageMoney } from "./page-money";

// The last pages of a tab with a login, and whether they may move money (ADR 0035 amendment of
// 2026-12-30).
const memory = () => {
  let value: unknown;
  return {
    getValue: async () => structuredClone(value),
    setValue: async (next: unknown) => {
      value = structuredClone(next);
    },
  };
};
const menu = { documentId: "menu", path: "/menu" };
const info = { documentId: "info", path: "/info" };
const transfer = { documentId: "transfer", path: "/transfer" };

async function visit(
  store: ReturnType<typeof createPageMoney>,
  page: { documentId: string; path: string },
  money?: boolean,
) {
  await store.announced(1, page);
  if (money !== undefined) await store.reported(1, { ...page, money });
}

describe("the pages of a tab that may move money", () => {
  it("knows neither page to move money after a menu page", async () => {
    const store = createPageMoney(memory());
    await visit(store, menu, false);
    await visit(store, info, false);
    expect(await store.around(1, info)).toBe("none");
    // The page's own report may still be on its way.
    await visit(store, { documentId: "next", path: "/next" });
    expect(await store.around(1, { documentId: "next", path: "/next" })).toBe("none");
  });
  it("names the page itself, also once it no longer shows what it did", async () => {
    const store = createPageMoney(memory());
    await visit(store, menu, false);
    await visit(store, info, true);
    await store.reported(1, { ...info, money: false });
    expect(await store.around(1, info)).toBe("here");
  });
  it("names the page before, but not one further back", async () => {
    const store = createPageMoney(memory());
    await visit(store, transfer, true);
    await visit(store, info, false);
    expect(await store.around(1, info)).toBe("before");
    await visit(store, menu, false);
    expect(await store.around(1, menu)).toBe("none");
  });
  it("does not know a page before that never said, or that it never saw", async () => {
    const store = createPageMoney(memory());
    await visit(store, info, false);
    expect(await store.around(1, info)).toBe("unknown");
    expect(await store.around(2, info)).toBe("unknown");
    await visit(store, menu);
    await visit(store, transfer, false);
    expect(await store.around(1, transfer)).toBe("unknown");
  });
  it("tells the paths of one document apart", async () => {
    const store = createPageMoney(memory());
    const at = (path: string) => ({ documentId: "app", path });
    await visit(store, at("/"));
    // The document moved in place before it was first read: that is one page.
    await store.reported(1, { ...at("/menu"), money: false });
    expect(await store.around(1, at("/menu"))).toBe("unknown");
    await store.reported(1, { ...at("/transfer"), money: true });
    // The next path is asked for before its own report came.
    expect(await store.around(1, at("/info"))).toBe("before");
    await store.reported(1, { ...at("/info"), money: false });
    expect(await store.around(1, at("/info"))).toBe("before");
    await store.reported(1, { ...at("/details"), money: false });
    expect(await store.around(1, at("/details"))).toBe("none");
  });
  it("takes a late report for the page that sent it, and a page shown again for the last one", async () => {
    const store = createPageMoney(memory());
    await visit(store, transfer);
    await visit(store, info, false);
    await store.reported(1, { ...transfer, money: true });
    expect(await store.around(1, info)).toBe("before");
    await visit(store, menu, false);
    await store.reported(1, { ...transfer, money: true, back: true });
    await visit(store, { documentId: "last", path: "/info" }, false);
    expect(await store.around(1, { documentId: "last", path: "/info" })).toBe("before");
  });
  it("outlives the worker, follows a replaced tab and forgets a closed one", async () => {
    const session = memory();
    const first = createPageMoney(session);
    await visit(first, menu, false);
    await visit(first, info, false);
    const second = createPageMoney(session);
    expect(await second.around(1, info)).toBe("none");
    await second.replaced(9, 1);
    expect(await second.around(9, info)).toBe("none");
    expect(await second.around(1, info)).toBe("unknown");
    await second.removed(9);
    expect(await createPageMoney(session).around(9, info)).toBe("unknown");
  });
});
