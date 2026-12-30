import * as v from "valibot";
import type { SessionValue } from "../storage";
import { path } from "./wire/primitives";

// Whether the last pages of a tab where a login ran may move money, as their documents report
// (`pageMovesMoney`): a passkey asked again after the login is not answered on such a page, nor
// on the page after one (ADR 0035 amendment of 2026-12-30). Kept in session storage, as the
// worker often stops while the person reads a page. Only a document's ID, its path as observed
// (ADR 0039) and the flag are kept, for the last pages of the latest tabs.

export const PAGE_MONEY_KEY = "session:pateat.page-money.v1";
const MAX_TABS = 64;
/** The page shown and the one before it, and one more for a page the person goes back from. */
const MAX_PAGES = 3;

const pageSchema = v.strictObject({
  documentId: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
  path,
  /** Absent until the document says. */
  money: v.optional(v.boolean()),
});
const storedSchema = v.pipe(
  v.array(
    v.strictObject({
      tabId: v.pipe(v.number(), v.integer(), v.minValue(0)),
      pages: v.pipe(v.array(pageSchema), v.maxLength(MAX_PAGES)),
    }),
  ),
  v.maxLength(MAX_TABS),
);
type Page = v.InferOutput<typeof pageSchema>;
type PageId = Pick<Page, "documentId" | "path">;

/**
 * What is known of a page and the one its tab showed before it: this page moves money, or did
 * since it shows its path (`here`); the page before it does (`before`); that one is not known
 * (`unknown`), as one that was left before it was read; or neither does (`none`).
 */
export type MoneyAround = "here" | "before" | "unknown" | "none";
export type PageMoney = ReturnType<typeof createPageMoney>;

export function createPageMoney(session: SessionValue) {
  // In the order they last changed, so the oldest tab goes first.
  const tabs = new Map<number, Page[]>();
  // Every change and reading runs after the ones before it.
  let queue: Promise<unknown> = session.getValue().then(
    (value) => {
      const parsed = v.safeParse(storedSchema, value ?? []);
      if (parsed.success) for (const entry of parsed.output) tabs.set(entry.tabId, entry.pages);
      return undefined;
    },
    () => undefined,
  );
  const inTurn = <T>(work: () => T | Promise<T>): Promise<T> => {
    const run = queue.then(work);
    queue = run.catch(() => undefined);
    return run;
  };
  /** Changes a tab's pages; `undefined` leaves them as they are. A failed write loses them. */
  const change = (tabId: number, next: (pages: readonly Page[]) => Page[] | undefined) =>
    inTurn(async () => {
      const pages = next(tabs.get(tabId) ?? []);
      if (!pages) return;
      tabs.delete(tabId);
      if (pages.length) tabs.set(tabId, pages.slice(-MAX_PAGES));
      for (const oldest of tabs.keys()) {
        if (tabs.size <= MAX_TABS) break;
        tabs.delete(oldest);
      }
      await session
        .setValue([...tabs].map(([id, entries]) => ({ tabId: id, pages: entries })))
        .catch(() => undefined);
    });
  /** Whether `page` is `shown`, whose first report may name another path than it loaded with. */
  const same = (page: Page, shown: PageId) =>
    page.documentId === shown.documentId && (page.path === shown.path || page.money === undefined);
  return {
    /** The tab's top document announced itself: a new one is its page, not known yet. */
    announced: (tabId: number, { documentId, path: at }: PageId): Promise<void> =>
      change(tabId, (pages) =>
        pages.some((page) => page.documentId === documentId)
          ? undefined
          : [...pages, { documentId, path: at }],
      ),
    /** A document said whether its page moves money; one that did keeps that for its path. */
    reported: (
      tabId: number,
      { documentId, path: at, money, back }: PageId & { money: boolean; back?: true | undefined },
    ): Promise<void> =>
      change(tabId, (pages) => {
        const index = pages.findLastIndex((page) => same(page, { documentId, path: at }));
        const known = pages[index];
        const page = { documentId, path: at, money: money || known?.money === true };
        // The browser shows a document again: it comes after the tab's other pages.
        if (!known || (back && index < pages.length - 1)) return [...pages, page];
        return pages.with(index, page);
      }),
    /** What is known of the page a tab shows and the one before it. */
    around: (tabId: number, shown: PageId): Promise<MoneyAround> =>
      inTurn(() => {
        const pages = tabs.get(tabId) ?? [];
        const last = pages.at(-1);
        const here = last && same(last, shown) ? last : undefined;
        if (here?.money) return "here";
        const before = here ? pages.at(-2) : last;
        return before?.money === undefined ? "unknown" : before.money ? "before" : "none";
      }),
    /** The tab closed, or no login of it is known any more. */
    removed: (tabId: number): Promise<void> =>
      change(tabId, (pages) => (pages.length ? [] : undefined)),
    /** Chrome gave the tab a new ID, whose page then loads anew. */
    replaced: async (added: number, removed: number): Promise<void> => {
      const pages = await inTurn(() => tabs.get(removed));
      if (!pages) return;
      await change(added, () => pages);
      await change(removed, () => []);
    },
  };
}
