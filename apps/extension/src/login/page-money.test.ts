import { describe, expect, it } from "vitest";
import { noMoneySigns, wordDigest, type MoneySigns } from "../page/money-signs";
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
const none = noMoneySigns;
const says = (...words: string[]): MoneySigns => ({ ...none, words: words.map(wordDigest) });
const titled = (...titles: string[]): MoneySigns => ({ ...none, titles: titles.map(wordDigest) });
const amount = (kind: "shown" | "asked"): MoneySigns => ({ ...none, amount: kind });
const order = says("振込");

const page = (documentId: string, path = `/${documentId}`) => ({ documentId, path });
const [menu, info, transfer, next] = ["menu", "info", "transfer", "next"].map((id) => page(id));
type Store = ReturnType<typeof createPageMoney>;
type Id = ReturnType<typeof page>;

/** The tab shows a page, which says what it shows unless it left before, and is pressed. */
async function visit(store: Store, at: Id, signs?: MoneySigns, pressed = true) {
  await store.announced(1, at);
  if (signs) await store.reported(1, { ...at, signs, ...(pressed ? { pressed } : {}) });
}

describe("the pages of a tab that may move money", () => {
  it("knows neither page to move money after a menu page", async () => {
    const store = createPageMoney(memory());
    await visit(store, menu!, none);
    await visit(store, info!, none);
    expect(await store.around(1, info!)).toBe("none");
    // The page's own report may still be on its way; what it says with the request counts.
    await visit(store, next!);
    expect(await store.around(1, next!)).toBe("none");
    expect(await store.around(1, next!, order)).toBe("here");
  });
  it("names the page itself, also once it no longer shows what it did", async () => {
    const store = createPageMoney(memory());
    await visit(store, menu!, none);
    await visit(store, info!, order);
    await store.reported(1, { ...info!, signs: none });
    expect(await store.around(1, info!)).toBe("here");
  });
  it("names the page before, but not one further back that was pressed", async () => {
    const store = createPageMoney(memory());
    await visit(store, transfer!, order);
    await visit(store, info!, none);
    expect(await store.around(1, info!)).toBe("before");
    await visit(store, menu!, none);
    expect(await store.around(1, menu!)).toBe("none");
  });
  it("counts an amount that is only shown on the page itself, not on the one before", async () => {
    const store = createPageMoney(memory());
    await visit(store, menu!, amount("shown"));
    expect(await store.around(1, menu!)).toBe("here");
    await visit(store, info!, none);
    expect(await store.around(1, info!)).toBe("none");
    await visit(store, next!, amount("asked"));
    await visit(store, transfer!, none);
    expect(await store.around(1, transfer!)).toBe("before");
  });
  it("carries a transfer over the pages left without a press, however many", async () => {
    const store = createPageMoney(memory());
    await visit(store, menu!, none);
    await visit(store, transfer!, order);
    for (const at of ["working", "still-working", "almost"]) {
      // oxlint-disable-next-line no-await-in-loop -- one page after another
      await visit(store, page(at), none, false);
    }
    await visit(store, info!, none, false);
    expect(await store.around(1, info!)).toBe("before");
    await store.reported(1, { ...info!, signs: none, pressed: true });
    await visit(store, next!, none);
    expect(await store.around(1, next!)).toBe("none");
  });
  it("does not know a page before that never said, or that it never saw", async () => {
    const store = createPageMoney(memory());
    await visit(store, info!, none);
    expect(await store.around(1, info!)).toBe("unknown");
    expect(await store.around(2, info!)).toBe("unknown");
    await visit(store, menu!);
    await visit(store, transfer!, none, false);
    expect(await store.around(1, transfer!)).toBe("unknown");
    // Nor does the page after one that only followed it.
    await visit(store, next!, none);
    expect(await store.around(1, next!)).toBe("unknown");
  });
  it("tells the paths of one document apart", async () => {
    const store = createPageMoney(memory());
    const at = (path: string) => page("app", path);
    const report = (path: string, signs: MoneySigns) =>
      store.reported(1, { ...at(path), signs, pressed: true });
    await visit(store, at("/"));
    // The document moved in place before it was first read: that is one page.
    await report("/menu", none);
    expect(await store.around(1, at("/menu"))).toBe("unknown");
    await report("/transfer", order);
    // The next path is asked for before its own report came.
    expect(await store.around(1, at("/info"))).toBe("before");
    await report("/info", none);
    expect(await store.around(1, at("/info"))).toBe("before");
    await report("/details", none);
    expect(await store.around(1, at("/details"))).toBe("none");
  });
  it("counts a path the document goes back to in place as its newest page", async () => {
    const store = createPageMoney(memory());
    const at = (path: string) => page("app", path);
    for (const [path, signs] of [
      ["/transfer", order],
      ["/menu", none],
      ["/transfer", order],
    ] as const)
      // oxlint-disable-next-line no-await-in-loop -- one page after another
      await store.reported(1, { ...at(path), signs, pressed: true });
    expect(await store.around(1, at("/details"))).toBe("before");
    await store.reported(1, { ...at("/details"), signs: none });
    expect(await store.around(1, at("/details"))).toBe("before");
  });
  it("takes a late report for the page that sent it, and a page shown again for the last one", async () => {
    const store = createPageMoney(memory());
    await visit(store, transfer!);
    await visit(store, info!, none);
    await store.reported(1, { ...transfer!, signs: order });
    expect(await store.around(1, info!)).toBe("before");
    // Also of a path it moved to in place right before it left.
    await visit(store, menu!, none);
    await visit(store, next!, none);
    await store.reported(1, { ...page("menu", "/transfer"), signs: order });
    expect(await store.around(1, next!)).toBe("before");
    await store.reported(1, { ...page("menu", "/transfer"), signs: order, back: true });
    await visit(store, page("last"), none);
    expect(await store.around(1, page("last"))).toBe("before");
  });
  it("outlives the worker, follows a replaced tab and forgets a closed one", async () => {
    const session = memory();
    const first = createPageMoney(session);
    await visit(first, menu!, none);
    await first.loginActed(1, "login", true);
    await visit(first, info!, none);
    const second = createPageMoney(session);
    expect(await second.around(1, info!)).toBe("none");
    expect(await second.leftLogin(1, "login", next!, order)).toBe(true);
    await second.replaced(9, 1);
    expect(await second.around(9, info!)).toBe("none");
    expect(await second.around(1, info!)).toBe("unknown");
    await second.removed(9);
    expect(await createPageMoney(session).around(9, info!)).toBe("unknown");
  });
});

describe("what the login's own page says of money", () => {
  const signIn = page("sign-in");
  const brand: MoneySigns = { ...titled("〇〇ネット取引"), words: [wordDigest("取引をはじめる")] };
  async function signedIn(signs: MoneySigns | undefined = brand) {
    const store = createPageMoney(memory());
    await visit(store, signIn, signs, false);
    await store.loginActed(1, "login", true);
    return store;
  }

  it("names the site in the title and in a heading of the pages after it", async () => {
    const store = await signedIn();
    await visit(store, menu!, titled("〇〇ネット取引"));
    const shown = { ...titled("〇〇ネット取引"), words: [wordDigest("〇〇ネット取引")] };
    await visit(store, info!, shown);
    expect(await store.around(1, info!)).toBe("none");
    await visit(store, transfer!, titled("〇〇ネット取引", "振込"));
    expect(await store.around(1, transfer!)).toBe("here");
    // A heading of the sign-in page, as of a bank's home page, may name another page's work.
    await visit(store, next!, says("取引をはじめる"));
    expect(await store.around(1, next!)).toBe("here");
  });
  it("starts the visit, so nothing of it is carried to the next page", async () => {
    const store = await signedIn({ ...brand, amount: "asked" });
    expect(await store.around(1, menu!)).toBe("none");
    // It is still a page like another for what it shows once signed in in place.
    await store.reported(1, { ...signIn, signs: order });
    expect(await store.around(1, menu!)).toBe("before");
  });
  const left = (store: Store, at: Id, signs = order, login = "login") =>
    store.leftLogin(1, login, at, signs);
  it("takes a page the site itself led to for its second factor, whatever it shows", async () => {
    const store = await signedIn();
    const words = says("安全なお取引のために", "取引パスワードで認証する");
    const factor = page("factor");
    for (const signs of [none, brand, words, amount("asked")])
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      expect(await left(store, factor, signs)).toBe(false);
    // Also once it reported that itself, was pressed, or a page only forwarded to it.
    await visit(store, page("working"), none, false);
    await visit(store, factor, words);
    expect(await left(store, factor, words)).toBe(false);
    expect(await left(store, signIn)).toBe(false);
  });
  it("tells a page opened with a press on one after the login", async () => {
    const store = await signedIn();
    await visit(store, menu!, none);
    expect(await left(store, transfer!)).toBe(true);
    expect(await left(store, page("menu", "/transfer"))).toBe(true);
    expect(await left(store, transfer!, amount("asked"))).toBe(true);
    // Neither a title nor an advert's amount tells it from a second factor's page.
    for (const signs of [none, brand, titled("ネット取引 認証"), amount("shown")])
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      expect(await left(store, transfer!, signs)).toBe(false);
    expect(await left(store, transfer!, order, "another-login")).toBe(false);
    // The page the press was on is the asking one itself.
    expect(await left(store, menu!)).toBe(false);
    // Also by what the page reported before it asked.
    await visit(store, transfer!, order, false);
    expect(await left(store, transfer!, none)).toBe(true);
  });
  it("still knows the press after pages that only forwarded, however many", async () => {
    const store = await signedIn();
    await visit(store, menu!, none);
    for (const at of ["one", "two", "three", "four"]) {
      // oxlint-disable-next-line no-await-in-loop -- one page after another
      await visit(store, page(at), none, false);
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await left(store, transfer!)).toBe(true);
    }
    // A later step of the login makes its page the login's own again.
    await store.loginActed(1, "login", true);
    expect(await left(store, transfer!)).toBe(false);
  });
  it("does not count a press on the login's own pages or on those before it", async () => {
    const store = createPageMoney(memory());
    await visit(store, menu!, none);
    await visit(store, signIn, brand);
    await store.loginActed(1, "login", true);
    expect(await left(store, transfer!)).toBe(false);
    // Nor once the site shows its sign-in page again before the factor.
    await visit(store, page("sign-in-again", signIn.path), brand, false);
    expect(await left(store, transfer!)).toBe(false);
  });
  it("ignores an asked amount that the sign-in page had too", async () => {
    const store = await signedIn({ ...brand, amount: "asked" });
    await visit(store, menu!, none);
    expect(await left(store, transfer!, amount("asked"))).toBe(false);
    expect(await left(store, transfer!)).toBe(true);
  });
  it("knows what each page the login did a step on says", async () => {
    const store = await signedIn();
    const code = page("code");
    await visit(store, code, says("取引を続ける"), false);
    await store.loginActed(1, "login", true);
    expect(await left(store, code)).toBe(false);
    await visit(store, menu!, none);
    expect(await left(store, transfer!, says("取引をはじめる", "取引を続ける"))).toBe(false);
    expect(await left(store, transfer!)).toBe(true);
  });
  it("tells no page before the login sent a credential", async () => {
    const store = createPageMoney(memory());
    await visit(store, signIn, brand, false);
    await store.loginActed(1, "login", false);
    // As a page that asks for the passkey right after the username.
    await visit(store, page("chooser"), none);
    expect(await left(store, page("password"))).toBe(false);
    await store.loginActed(1, "login", true);
    await visit(store, menu!, none);
    expect(await left(store, transfer!)).toBe(true);
  });
  it("tells no page from a login whose page did not say what it shows", async () => {
    const store = createPageMoney(memory());
    await visit(store, signIn);
    await store.loginActed(1, "login", true);
    await visit(store, menu!, none);
    expect(await left(store, transfer!)).toBe(false);
  });
});
