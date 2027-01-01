import * as v from "valibot";
import type { PressKind } from "../page/identity-signs";
import type { SessionValue } from "../storage";
import { path } from "./wire/primitives";

// How the page a tab shows was reached, since the login in it or, without one, on the site of a
// matching vault item (amendment of 2027-01-01): a page that only confirms who the person is gets
// its button pressed only when a link or an address led there, with no other form sent and no
// button of a page's content pressed since (ADR 0035 amendment of 2026-12-31). Beside the record of
// money (`page-money.ts`), kept in the same way: in session storage, for the latest tabs, only a
// document's ID, its path as observed (ADR 0039) and these states, never a text, a link or an
// address.

export const PAGE_REACH_KEY = "session:pateat.page-reach.v1";
const MAX_TABS = 64;

/**
 * How a page was reached: by links or addresses alone (`link`); after a button was pressed or a
 * form sent, with no link followed since (`acted`); by a link that leads to a withdrawal, a
 * deletion, a payment or an order (`ending`); or in a way not known, as by the browser's Back or
 * from a page that said nothing (`unknown`).
 */
const reachSchema = v.picklist(["link", "acted", "ending", "unknown"]);
export type Reach = v.InferOutput<typeof reachSchema>;
const pageSchema = v.strictObject({
  documentId: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
  path,
  reach: reachSchema,
  /** How the next page is reached, once something was pressed that may lead to it. */
  next: v.optional(reachSchema),
  /** How the page before it was reached, which a reload shows again. */
  before: v.optional(reachSchema),
  /** The document says what is pressed on it. */
  read: v.optional(v.literal(true)),
  /** The tab's login did its last step on it: the form it sent there is the login's own. */
  login: v.optional(v.literal(true)),
  /**
   * The path of the page whose passkey button Pateat pressed last, until a link is followed: a
   * site that refused the passkey may ask for the login, and then lead there once more.
   */
  asked: v.optional(path),
  /** The tab has no login of Pateat on the page's site (amendment of 2027-01-01). */
  apart: v.optional(v.literal(true)),
});
const storedSchema = v.pipe(
  v.array(
    v.strictObject({
      tabId: v.pipe(v.number(), v.integer(), v.minValue(0)),
      page: pageSchema,
    }),
  ),
  v.maxLength(MAX_TABS),
);
type Page = v.InferOutput<typeof pageSchema>;
type PageId = Pick<Page, "documentId" | "path">;
/** What a document says was pressed (`pressKind`), or that it sent a form. */
export type ReachPress = PressKind | "form";
export type PageReach = ReturnType<typeof createPageReach>;

/** The page after something was pressed on it. */
function pressed(page: Page, press: ReachPress): Page {
  // Nothing on a page that an end led to, or shows, takes that back but a link that leads away.
  if (page.reach === "ending" && ["button", "form", "other"].includes(press))
    return { ...page, next: "ending" };
  switch (press) {
    case "link": {
      const { asked: _asked, ...rest } = page;
      return { ...rest, next: "link" };
    }
    case "ending":
      // It may show the question in place, as a button does.
      return { ...page, reach: "ending", next: "ending" };
    // It leads on with what led here.
    case "onward":
      return { ...page, next: page.next ?? page.reach };
    case "button":
    case "form":
      return { ...page, reach: "acted", next: "acted" };
    case "other":
      return {
        ...page,
        next: page.next === "acted" || page.next === "ending" ? page.next : "unknown",
      };
  }
}

/** What the tab's next page keeps of `page`: {@link pageSchema} `asked`. */
const askedOf = ({ asked }: Page): Pick<Page, "asked"> => (asked === undefined ? {} : { asked });

export function createPageReach(session: SessionValue) {
  // In the order they last changed, so the oldest tab goes first.
  const tabs = new Map<number, Page>();
  // Every change and reading runs after the ones before it.
  let queue: Promise<unknown> = session.getValue().then(
    (value) => {
      const parsed = v.safeParse(storedSchema, value ?? []);
      if (parsed.success) for (const { tabId, page } of parsed.output) tabs.set(tabId, page);
      return undefined;
    },
    () => undefined,
  );
  const inTurn = <T>(work: () => T | Promise<T>): Promise<T> => {
    const run = queue.then(work);
    queue = run.catch(() => undefined);
    return run;
  };
  /**
   * Changes a tab's page: `undefined` leaves it as it is and `null` forgets it. A change that
   * cannot be written is forgotten with the page, so that a restarted worker never reads an
   * older state for it.
   */
  const change = (tabId: number, next: (page: Page | undefined) => Page | null | undefined) =>
    inTurn(async () => {
      const page = next(tabs.get(tabId));
      if (page === undefined || (page === null && !tabs.has(tabId))) return;
      tabs.delete(tabId);
      if (page) tabs.set(tabId, page);
      // A tab without a login never takes the place of one with a login.
      while (tabs.size > MAX_TABS) {
        const [oldest] = [...tabs].find(([, entry]) => entry.apart) ?? [...tabs][0]!;
        tabs.delete(oldest);
      }
      await session
        .setValue([...tabs].map(([id, entry]) => ({ tabId: id, page: entry })))
        .catch(() => tabs.delete(tabId));
    });
  return {
    /**
     * The tab's top document announced itself: a new one is its page from now on. `apart` of a
     * tab without a login on its site: `near` when the page before it was of the same site, as
     * far as the worker knows. It begins no record, as its page may not be one to follow
     * (`began`), and what a link of another site leads to is not known.
     */
    announced: (
      tabId: number,
      { documentId, path: at }: PageId,
      apart?: { near: boolean },
    ): Promise<void> =>
      change(tabId, (last) => {
        if (last?.documentId === documentId || (!last && apart)) return undefined;
        // What was pressed on a page that said nothing is not known. Nor, after a login, is what
        // was on a page beside it.
        const known = last?.read === true && (apart ? apart.near : !last.apart);
        return {
          documentId,
          path: at,
          reach: known ? (last.next ?? last.reach) : "unknown",
          before: known ? last.reach : "unknown",
          ...(last && askedOf(last)),
          ...(apart ? { apart: true as const } : {}),
        };
      }),
    /** A tab without a login shows a page to follow: it is the first one when none is kept. */
    began: (tabId: number, { documentId, path: at }: PageId): Promise<void> =>
      change(tabId, (last) =>
        last
          ? undefined
          : { documentId, path: at, reach: "unknown", before: "unknown", apart: true },
      ),
    /** The page that a tab without a login went on to is none to follow. */
    ended: (tabId: number, documentId: string): Promise<void> =>
      change(tabId, (last) =>
        last?.apart && last.documentId === documentId && !last.read ? null : undefined,
      ),
    /**
     * The document says how the browser came to show it, before it says what is pressed. `apart`
     * as for `announced`.
     */
    shown: (
      tabId: number,
      { documentId, path: at }: PageId,
      how: "navigate" | "reload" | "back",
      apart = false,
    ): Promise<void> =>
      change(tabId, (page) => {
        if (!page && apart) return undefined;
        // The browser shows an earlier document again; how it was reached then is not kept.
        // Nor is anything known of the tab's first page, as before a login of it.
        if (!page || how === "back")
          return {
            documentId,
            path: at,
            reach: "unknown",
            read: true,
            ...(page && askedOf(page)),
            ...(apart ? { apart: true as const } : {}),
          };
        if (page.documentId !== documentId || page.read) return undefined;
        return {
          ...page,
          path: at,
          read: true,
          ...(how === "reload" && !page.login ? { reach: page.before ?? "unknown" } : {}),
        };
      }),
    /** The document shows another path in place; `back` through the browser's history. */
    moved: (tabId: number, { documentId, path: at }: PageId, back: boolean): Promise<void> =>
      change(tabId, (page) => {
        if (page?.documentId !== documentId || page.path === at) return undefined;
        const { next, login: _login, ...rest } = page;
        return { ...rest, path: at, reach: back ? "unknown" : (next ?? page.reach) };
      }),
    /**
     * Something was pressed on the document or it sent a form, which during a login (`during`)
     * may be the form of the login's own last step.
     */
    pressed: (
      tabId: number,
      { documentId }: Pick<PageId, "documentId">,
      press: ReachPress,
      during = false,
    ): Promise<void> =>
      change(tabId, (page) => {
        if (!page) return undefined;
        // It came too late to say how the page after it was reached.
        if (page.documentId !== documentId) return { ...page, reach: "unknown", next: "unknown" };
        if (press === "form" && page.login && during) return undefined;
        return pressed(page, press);
      }),
    /**
     * The tab's login did a step on the page it shows, `top` when the tab's top document is
     * known: what comes after it starts anew, but where a link to an end or an order asked for
     * the login again.
     */
    loginActed: (tabId: number, top?: PageId): Promise<void> =>
      change(tabId, (last) => {
        const page: Page | undefined =
          last ?? (top && { documentId: top.documentId, path: top.path, reach: "link" });
        if (!page) return undefined;
        const { next: _next, apart: _apart, ...rest } = page;
        return { ...rest, reach: rest.reach === "ending" ? "ending" : "link", login: true };
      }),
    /**
     * Pateat pressed a button on the page the tab shows after a login, on `asked` one that asks
     * for the passkey.
     */
    acted: (tabId: number, asked?: string): Promise<void> =>
      change(
        tabId,
        (page) => page && { ...pressed(page, "button"), ...(asked === undefined ? {} : { asked }) },
      ),
    /** How the page the tab shows was reached. */
    of: (tabId: number, { documentId, path: at }: PageId): Promise<Reach> =>
      inTurn(() => {
        const page = tabs.get(tabId);
        if (!page?.read || page.documentId !== documentId || page.path !== at) return "unknown";
        return page.asked === at && page.reach === "link" ? "acted" : page.reach;
      }),
    /** The tab closed. */
    removed: (tabId: number): Promise<void> => change(tabId, () => null),
    /** Chrome gave the tab a new ID, whose page then loads anew. */
    replaced: async (added: number, removed: number): Promise<void> => {
      const page = await inTurn(() => tabs.get(removed));
      if (!page) return;
      await change(added, () => page);
      await change(removed, () => null);
    },
  };
}
