import * as v from "valibot";
import { mergeSigns, moneySignsSchema, noMoneySigns, type MoneySigns } from "../page/money-signs";
import type { SessionValue } from "../storage";
import { path } from "./wire/primitives";

// Whether the last pages of a tab where a login ran may move money, as their documents report
// (`moneySigns`): a passkey asked again after the login is not answered on such a page, nor
// on the page after one (ADR 0035 amendment of 2026-12-30). Kept in session storage, as the
// worker often stops while the person reads a page. Only a document's ID, its path as observed
// (ADR 0039), the signs, whether something was pressed and whether that was a link are kept, for
// the last pages of the latest tabs, and the same of the page the tab's login signed in on.

export const PAGE_MONEY_KEY = "session:pateat.page-money.v1";
const MAX_TABS = 64;
/** The page shown and the one before it, and one more for a page the person goes back from. */
const MAX_PAGES = 3;

const documentId = v.pipe(v.string(), v.minLength(1), v.maxLength(200));
/** What the pages before one leave to it. */
const beforeSchema = v.picklist(["before", "unknown", "none"]);
const pageSchema = v.strictObject({
  documentId,
  path,
  /** Absent until the document says. */
  signs: v.optional(moneySignsSchema),
  /** The person, or their agent, pressed something on it. */
  pressed: v.optional(v.literal(true)),
  /** What was pressed on it last is a link that leads to another page (amendment of 2027-01-02). */
  followed: v.optional(v.literal(true)),
  /** The tab's login did its last step on it: the pages after it are not the login's own. */
  acted: v.optional(v.literal(true)),
  /** What came before the oldest page kept, once an older one was dropped. */
  after: v.optional(beforeSchema),
});
/**
 * The page a login last did a step on, with what the pages it did steps on say of money: a
 * sign-in moves none, so such words name the site.
 */
const signInSchema = v.strictObject({
  login: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
  documentId,
  path,
  signs: moneySignsSchema,
  /** It sent a credential: the tab may be signed in, and show other pages. */
  sent: v.optional(v.literal(true)),
  /** Something was pressed on a page after it that is no longer kept. */
  pressedSince: v.optional(v.literal(true)),
});
const tabSchema = v.strictObject({
  tabId: v.pipe(v.number(), v.integer(), v.minValue(0)),
  pages: v.pipe(v.array(pageSchema), v.maxLength(MAX_PAGES)),
  signIn: v.optional(signInSchema),
});
const storedSchema = v.pipe(v.array(tabSchema), v.maxLength(MAX_TABS));
type Page = v.InferOutput<typeof pageSchema>;
type PageId = Pick<Page, "documentId" | "path">;
type SignIn = v.InferOutput<typeof signInSchema>;
type Tab = { pages: Page[]; signIn?: SignIn | undefined };
type Before = v.InferOutput<typeof beforeSchema>;

/**
 * What is known of a page and the one its tab showed before it: this page may move money, or
 * did since it shows its path (`here`); the page before it may (`before`); that one is not
 * known (`unknown`), as one that was left before it was read; or neither may (`none`).
 */
export type MoneyAround = "here" | Before;
export type PageMoney = ReturnType<typeof createPageMoney>;

/** Whether `page` is `shown`, whose first report may name another path than it loaded with. */
const same = (page: Page, shown: PageId) =>
  page.documentId === shown.documentId && (page.path === shown.path || page.signs === undefined);
const isSignIn = (signIn: SignIn | undefined, page: PageId): boolean =>
  signIn?.documentId === page.documentId && signIn.path === page.path;

/**
 * Whether a page asks for an amount or names a transfer, an order or the like. A part of a
 * title that the sign-in page's title has too names the site, also as a heading. The sign-in
 * page itself, as one that signs in in place, counts for what it did not say before.
 */
function moves(page: PageId, signs: MoneySigns, signIn: SignIn | undefined): boolean {
  const own = signIn && isSignIn(signIn, page) ? signIn.signs : noMoneySigns;
  return (
    (signs.amount === "asked" && own.amount !== "asked") ||
    namesMove(page, [...signs.titles, ...signs.words], signIn)
  );
}

/** Whether one of a page's `words` names more than the site, as {@link moves} reads it. */
function namesMove(page: PageId, words: readonly string[], signIn: SignIn | undefined): boolean {
  const site = signIn?.signs.titles ?? [];
  const own = signIn && isSignIn(signIn, page) ? signIn.signs : noMoneySigns;
  return words.some((word) => ![...site, ...own.words, ...own.offers].includes(word));
}

/**
 * What the pages up to `index` leave to the next one. A page left without a press, as one that
 * says it works on a transfer and goes on by itself, leaves what came before it. So does one
 * whose headings name a transfer or the like while it has nothing to send or press (`offers`):
 * it may be a home page that names what the site offers, or a step of a transfer that began
 * on the page before. With `linked`, neither a page whose link was followed nor one before
 * it counts.
 */
function leaves({ pages, signIn }: Tab, index: number, linked = false): Before {
  let offered = false;
  let unread = false;
  // A page not known before a pressed one says nothing of what that one is.
  const unknown = () => (offered ? "none" : "unknown");
  for (let at = index; at >= 0; at--) {
    const page = pages[at]!;
    if (linked && page.followed) return unread ? "unknown" : "none";
    if (page.signs) {
      if (moves(page, page.signs, signIn)) return "before";
      const offers = namesMove(page, page.signs.offers, signIn);
      // The login began a new visit.
      if (isSignIn(signIn, page) && !offers) return unread ? unknown() : "none";
      if (page.pressed) {
        if (!offers) return unread ? unknown() : "none";
        // What was not read after it stays not known.
        offered ||= !unread;
      }
    } else unread = true;
    if (at === 0) {
      // Every page since the tab's login is reported, so none came before the first.
      const after = page.after ?? "none";
      if (after === "before") return after;
      return unread || after === "unknown" ? unknown() : "none";
    }
  }
  return "unknown";
}

/** Whether something was pressed on a page before `end` that came after the login's last step. */
function pressedSince({ pages, signIn }: Tab, end: number): boolean {
  const acted = pages.findLastIndex((page) => page.acted);
  return signIn?.pressedSince === true || pages.slice(acted + 1, end).some((page) => page.pressed);
}

/** Only the last pages; the oldest, and the login's page, keep what the dropped ones leave. */
function trimmed(tab: Tab): Tab {
  const dropped = tab.pages.length - MAX_PAGES;
  if (dropped <= 0) return tab;
  const [oldest, ...rest] = tab.pages.slice(dropped);
  return {
    pages: [{ ...oldest!, after: leaves(tab, dropped - 1) }, ...rest],
    signIn: tab.signIn && {
      ...tab.signIn,
      ...(pressedSince(tab, dropped) ? { pressedSince: true } : {}),
    },
  };
}

export function createPageMoney(session: SessionValue) {
  // In the order they last changed, so the oldest tab goes first.
  const tabs = new Map<number, Tab>();
  // Every change and reading runs after the ones before it.
  let queue: Promise<unknown> = session.getValue().then(
    (value) => {
      const parsed = v.safeParse(storedSchema, value ?? []);
      if (parsed.success) for (const { tabId, ...tab } of parsed.output) tabs.set(tabId, tab);
      return undefined;
    },
    () => undefined,
  );
  const inTurn = <T>(work: () => T | Promise<T>): Promise<T> => {
    const run = queue.then(work);
    queue = run.catch(() => undefined);
    return run;
  };
  /** Changes a tab; `undefined` leaves it as it is. A failed write loses the change. */
  const change = (tabId: number, next: (tab: Tab) => Tab | undefined) =>
    inTurn(async () => {
      const tab = next(tabs.get(tabId) ?? { pages: [] });
      if (!tab) return;
      tabs.delete(tabId);
      if (tab.pages.length) tabs.set(tabId, trimmed(tab));
      for (const oldest of tabs.keys()) {
        if (tabs.size <= MAX_TABS) break;
        tabs.delete(oldest);
      }
      await session
        .setValue([...tabs].map(([id, entry]) => ({ tabId: id, ...entry })))
        .catch(() => undefined);
    });
  const changePages = (tabId: number, next: (pages: Page[]) => Page[] | undefined) =>
    change(tabId, (tab) => {
      const pages = next(tab.pages);
      return pages && { ...tab, pages };
    });
  return {
    /** The tab's top document announced itself: a new one is its page, not known yet. */
    announced: (tabId: number, { documentId: id, path: at }: PageId): Promise<void> =>
      changePages(tabId, (pages) =>
        pages.some((page) => page.documentId === id)
          ? undefined
          : [...pages, { documentId: id, path: at }],
      ),
    /** A document said what its page shows; what it said of the path before still counts. */
    reported: (
      tabId: number,
      {
        documentId: id,
        path: at,
        signs,
        pressed,
        back,
      }: PageId & { signs: MoneySigns; pressed?: true | undefined; back?: true | undefined },
    ): Promise<void> =>
      changePages(tabId, (pages) => {
        const page: Page = { documentId: id, path: at, signs, ...(pressed ? { pressed } : {}) };
        const last = pages.length - 1;
        // A document reports in order: what it says is of its last page or of a newer one, as
        // when it goes back to a path in place. Once the tab shows another document, that is
        // a late report, and belongs before that document.
        const index = pages.findLastIndex((entry) => entry.documentId === id);
        const known = pages[index];
        // The browser shows a document again: it comes after the tab's other pages.
        if (!known || (back && index < last)) return [...pages, page];
        if (!same(known, page)) return pages.toSpliced(index + 1, 0, page);
        return pages.with(index, {
          ...known,
          ...page,
          signs: known.signs ? mergeSigns(known.signs, signs) : signs,
        });
      }),
    /**
     * The login `login` does a step on the page the tab shows, which is its own then; `sent`
     * once a credential goes out. Without what the first such page shows, none is told from it.
     */
    loginActed: (tabId: number, login: string, sent: boolean): Promise<void> =>
      change(tabId, (tab) => {
        const page = tab.pages.at(-1);
        const before = tab.signIn?.login === login ? tab.signIn : undefined;
        if (!page || !(page.signs ?? before)) return undefined;
        const signIn: SignIn = {
          login,
          documentId: page.documentId,
          path: page.path,
          signs: mergeSigns(before?.signs ?? noMoneySigns, page.signs ?? noMoneySigns),
          ...(sent || before?.sent ? { sent: true } : {}),
        };
        const pages: Page[] = tab.pages.map(({ acted: _acted, ...entry }) => entry);
        return { pages: pages.with(-1, { ...pages.at(-1)!, acted: true }), signIn };
      }),
    /** Whether what was pressed on the page just now is a link that leads to another page. */
    followed: (tabId: number, page: PageId, followed: boolean): Promise<void> =>
      changePages(tabId, (pages) => {
        const at = pages.findLastIndex((entry) => same(entry, page));
        const { followed: before, ...rest } = pages[at] ?? {};
        if (at < 0 || followed === (before === true)) return undefined;
        return pages.with(at, { ...(rest as Page), ...(followed ? { followed } : {}) });
      }),
    /**
     * What is known of the page a tab shows, with what it says itself, and the one before.
     * With `linked`, a page does not count as the one before once a link on it was followed: a
     * transfer that goes on leads to its next page by a button, a form or by itself.
     */
    around: (
      tabId: number,
      shown: PageId,
      said: MoneySigns = noMoneySigns,
      linked = false,
    ): Promise<MoneyAround> =>
      inTurn(() => {
        const tab = tabs.get(tabId) ?? { pages: [] };
        const last = tab.pages.at(-1);
        const here = last && same(last, shown) ? last : undefined;
        const signs = mergeSigns(said, here?.signs ?? noMoneySigns);
        if (
          signs.amount !== "none" ||
          moves(shown, signs, tab.signIn) ||
          namesMove(shown, signs.offers, tab.signIn)
        )
          return "here";
        const before = tab.pages.length - (here ? 2 : 1);
        return before < 0 ? (here?.after ?? "unknown") : leaves(tab, before, linked);
      }),
    /**
     * Whether the person, or their agent, left the pages of `login`, which sent a credential,
     * for the page the tab shows, and it may move money: something was pressed on a page
     * between the login's last step and this one, which asks for an amount or has a heading or
     * button that names a transfer, an order or the like, as no page the login did a step on
     * did. Without such a press the site itself led here, as to its own second factor. A title
     * alone, or an amount beside the form as in an advert, does not count.
     */
    leftLogin: (tabId: number, login: string, shown: PageId, said: MoneySigns): Promise<boolean> =>
      inTurn(() => {
        const tab = tabs.get(tabId) ?? { pages: [] };
        const { pages, signIn } = tab;
        if (signIn?.login !== login || !signIn.sent || isSignIn(signIn, shown)) return false;
        const last = pages.at(-1);
        const here = last && same(last, shown) ? last : undefined;
        if (!pressedSince(tab, pages.length - (here ? 1 : 0))) return false;
        const signs = mergeSigns(said, here?.signs ?? noMoneySigns);
        const site = [...signIn.signs.titles, ...signIn.signs.words, ...signIn.signs.offers];
        return (
          (signs.amount === "asked" && signIn.signs.amount !== "asked") ||
          [...signs.words, ...signs.offers].some((word) => !site.includes(word))
        );
      }),
    /** The tab closed, or no login of it is known any more. */
    removed: (tabId: number): Promise<void> =>
      change(tabId, ({ pages }) => (pages.length ? { pages: [] } : undefined)),
    /** Chrome gave the tab a new ID, whose page then loads anew. */
    replaced: async (added: number, removed: number): Promise<void> => {
      const tab = await inTurn(() => tabs.get(removed));
      if (!tab) return;
      await change(added, () => tab);
      await change(removed, () => ({ pages: [] }));
    },
  };
}
