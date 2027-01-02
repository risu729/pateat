import { describe, expect, it } from "vitest";
import { mergeSigns, noMoneySigns, wordDigest, type MoneySigns } from "../page/money-signs";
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
const offering = (...offers: string[]): MoneySigns => ({ ...none, offers: offers.map(wordDigest) });
const amount = (kind: "shown" | "asked"): MoneySigns => ({ ...none, amount: kind });
const order = says("振込");
const savings = offering("らくらく積立");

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
  it("does not count a page before whose link was followed, where links are asked for", async () => {
    const store = createPageMoney(memory());
    const linked = (at: Id) => store.around(1, at, none, true);
    await visit(store, transfer!, order);
    await visit(store, info!, none, false);
    expect(await linked(info!)).toBe("before");
    await store.followed(1, transfer!, true);
    expect(await linked(info!)).toBe("none");
    expect(await store.around(1, info!)).toBe("before");
    expect(await store.around(1, info!, order, true)).toBe("here");
    // A page that forwards from there passes it on, one not read is not known.
    await visit(store, menu!, none, false);
    expect(await linked(menu!)).toBe("none");
    const unread = createPageMoney(memory());
    await visit(unread, transfer!, order);
    await unread.followed(1, transfer!, true);
    await visit(unread, menu!);
    await visit(unread, info!, none, false);
    expect(await unread.around(1, info!, none, true)).toBe("unknown");
    // Once the page itself is dropped, after two that only forward, what it says counts again.
    await visit(store, next!, none, false);
    expect(await linked(next!)).toBe("before");
  });
  it("counts the page before again once something else was pressed on it", async () => {
    const store = createPageMoney(memory());
    await visit(store, transfer!, order);
    await store.followed(1, transfer!, true);
    await store.followed(1, transfer!, false);
    await visit(store, info!, none, false);
    expect(await store.around(1, info!, none, true)).toBe("before");
    // A page the tab does not show is not marked.
    await store.followed(2, menu!, true);
    expect(await store.around(2, menu!, none, true)).toBe("unknown");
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

// As the home page of #2561, whose headings name the services: it may be such a page, or a step
// of a transfer that began on the page before.
describe("a page whose headings only name what the site offers", () => {
  const home = page("home");
  /** The tab shows pages that say what is given, one after another, and then one that asks. */
  async function after(...signs: (MoneySigns | undefined)[]) {
    const session = memory();
    const store = createPageMoney(session);
    for (const [at, said] of signs.entries())
      // oxlint-disable-next-line no-await-in-loop -- one page after another
      await visit(store, page(`page-${at}`), said);
    await visit(store, info!, none, false);
    const told = await store.around(1, info!);
    // The worker may restart on the page, and reads the same again.
    expect(await createPageMoney(session).around(1, info!)).toBe(told);
    return told;
  }

  it("does not count as the page before", async () => {
    expect(await after(none, savings)).toBe("none");
    expect(await after(none, { ...savings, amount: "asked" })).toBe("before");
    expect(await after(none, { ...savings, titles: order.words })).toBe("before");
    expect(await after(none, { ...savings, words: order.words })).toBe("before");
  });
  it("counts where it asks itself, also once it no longer shows them", async () => {
    const store = createPageMoney(memory());
    await visit(store, menu!, none);
    expect(await store.around(1, home, savings)).toBe("here");
    await visit(store, home, savings);
    await store.reported(1, { ...home, signs: none });
    expect(await store.around(1, home)).toBe("here");
  });
  it("leaves a transfer before it, pressed or not, until a page without any is pressed", async () => {
    expect(await after(order, savings)).toBe("before");
    expect(await after(amount("asked"), savings)).toBe("before");
    expect(await after(order, none, savings)).toBe("none");
    expect(await after(order, savings, none)).toBe("none");
    const store = createPageMoney(memory());
    await visit(store, transfer!, order);
    await visit(store, home, savings, false);
    await visit(store, info!, none);
    expect(await store.around(1, info!)).toBe("before");
  });
  it("keeps a transfer before it once that page is dropped", async () => {
    expect(await after(order, savings, savings, savings)).toBe("before");
    expect(await after(none, order, savings, savings, savings, savings)).toBe("before");
    expect(await after(none, savings, savings, savings, savings)).toBe("none");
  });
  it("leaves a transfer before it also where a page between them was not read", async () => {
    expect(await after(order, undefined, savings)).toBe("before");
    // Also once those pages are dropped.
    expect(await after(order, undefined, savings, savings)).toBe("before");
    expect(await after(order, undefined, undefined, savings, savings)).toBe("before");
    expect(await after(order, none, undefined, savings)).toBe("none");
    expect(await after(order, none, undefined)).toBe("unknown");
  });
  it("is known itself where the page before it is not", async () => {
    expect(await after(undefined, savings)).toBe("none");
    // Also once that page is dropped.
    expect(await after(undefined, savings, savings, savings)).toBe("none");
    expect(await after(undefined, none)).toBe("none");
    // One left without a press says nothing of its own.
    const store = createPageMoney(memory());
    await visit(store, menu!);
    await visit(store, home, savings, false);
    await visit(store, info!, none);
    expect(await store.around(1, info!)).toBe("unknown");
  });
  it("counts as a page that moves money once it shows a form with them", async () => {
    const store = createPageMoney(memory());
    await visit(store, home, savings);
    await store.reported(1, { ...home, signs: says("らくらく積立") });
    await visit(store, info!, none);
    expect(await store.around(1, info!)).toBe("before");
  });
  it.each([
    ["a form", { ...none, controls: true }],
    ["an amount", amount("shown")],
  ])("counts as a page that moves money once it had %s without them", async (_name, earlier) => {
    const store = createPageMoney(memory());
    await visit(store, home, earlier, false);
    await visit(store, home, savings);
    await visit(store, info!, none);
    expect(await store.around(1, info!)).toBe("before");
  });
  it("has its words merged as one that moves money, in either order", () => {
    const [savingsWord, fundWord] = [wordDigest("らくらく積立"), wordDigest("投資信託の購入")];
    const both = offering("らくらく積立", "投資信託の購入");
    const merged = { ...none, words: [savingsWord], offers: [fundWord] };
    expect(mergeSigns(both, says("らくらく積立"))).toEqual(merged);
    expect(mergeSigns(says("らくらく積立"), both)).toEqual(merged);
    expect(mergeSigns(savings, both)).toEqual({ ...none, offers: [savingsWord, fundWord] });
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
  it("names the site where it only names what the site offers", async () => {
    const store = await signedIn(savings);
    // The page itself, as one that signs in in place, for what it did not say before. What came
    // before it is not known.
    expect(await store.around(1, signIn, savings)).toBe("unknown");
    expect(await store.around(1, signIn, says("らくらく積立"))).toBe("unknown");
    expect(await store.around(1, signIn, offering("投資信託の購入"))).toBe("here");
    // Another page's heading may name that page's work, as one of `words` may.
    expect(await store.around(1, menu!, savings)).toBe("here");
    // The title of the sign-in page names the site on every page.
    const named = await signedIn(titled("〇〇ネット取引"));
    expect(await named.around(1, menu!, offering("〇〇ネット取引"))).toBe("none");
  });
  it("leaves a transfer before it where it then only says that one is done", async () => {
    const store = await signedIn();
    await visit(store, transfer!, order);
    await store.reported(1, { ...signIn, signs: offering("振込完了"), pressed: true });
    await visit(store, info!, none, false);
    expect(await store.around(1, info!)).toBe("before");
  });
  it("starts the visit, so nothing of it is carried to the next page", async () => {
    const store = await signedIn({ ...brand, amount: "asked" });
    expect(await store.around(1, menu!)).toBe("none");
    // It is still a page like another for what it shows once signed in in place.
    await store.reported(1, { ...signIn, signs: order });
    expect(await store.around(1, menu!)).toBe("before");
  });
  /** The tab signed in on a page that says `signs`, and its menu page was pressed. */
  async function pressedMenu(signs: MoneySigns) {
    const store = await signedIn(signs);
    await visit(store, menu!, none);
    return store;
  }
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
  it("tells a page opened with a press by its offers too, but not by the sign-in page's", async () => {
    const store = await signedIn(savings);
    // The site itself led there.
    expect(await left(store, transfer!, offering("投資信託の購入"))).toBe(false);
    await visit(store, menu!, none);
    expect(await left(store, transfer!, offering("投資信託の購入"))).toBe(true);
    expect(await left(store, transfer!, savings)).toBe(false);
    expect(await left(store, transfer!, says("らくらく積立"))).toBe(false);
    expect(await left(await pressedMenu(says("らくらく積立")), transfer!, savings)).toBe(false);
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
