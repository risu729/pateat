import * as v from "valibot";
import { shortcutCard, type CardShortcutHold } from "./card-choice";
import type { CardFillLine } from "./card-deliver";
import type { CardFillDone, CardFillHeld, CardFillMarker } from "./card-fill";
import {
  CARD_FILL_WATCH_MS,
  cardFillWatchingAnswerSchema,
  type CardFillFailure,
  type CardFillRequest,
  type CardFillResponse,
  type CardSection,
} from "./card-fill-wire";
import { cardStatePage } from "./card-form-state";
import type { CardNotices } from "./card-notice";
import type { CardUses } from "./card-uses";

// The keyboard shortcut that fills a card (ADR 0035 amendment of 2026-12-11, "fill it
// directly if there is one card"): a command like the official extension's
// `autofill_card`, with no default key. It reads the popup's section for the active tab
// and fills the card the owner's order decides, with the popup's **Fill** and every check
// it makes, then names the card and where it went on the toolbar icon's badge and tooltip
// (owner, 2026-12-11 15:45 UTC); otherwise it opens the popup. A press while an earlier
// fill's values are still in the page opens the popup too, so the page never gets a
// second card.

/** The manifest's command (`commands`), with no suggested key. */
export const CARD_SHORTCUT_COMMAND = "fill_card";

/** The fills whose documents may still hold their values, per tab, in `storage.session`. */
export const CARD_FILL_WATCHES_KEY = "session:pateat.card-fill-watches.v1";
/** Tabs whose last fill is kept at most; the one filled longest ago goes first. */
export const CARD_FILL_WATCHES_LIMIT = 100;
/**
 * How long a document is asked, at most, whether it still watches a fill: a bound on its
 * answer, never a wait for the page (ADR 0082).
 */
export const CARD_WATCH_ASK_MS = 1000;

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(128));
const watchSchema = v.strictObject({
  tabId: v.pipe(v.number(), v.integer(), v.minValue(0)),
  top: id,
  fillId: v.pipe(v.string(), v.uuid()),
  documents: v.pipe(
    v.array(
      v.strictObject({ frameId: v.pipe(v.number(), v.integer(), v.minValue(0)), documentId: id }),
    ),
    v.minLength(1),
    v.maxLength(17),
  ),
  /** The latest its documents' watch can end (ms since the epoch). */
  until: v.pipe(v.number(), v.integer(), v.minValue(0)),
});
type CardFillWatch = v.InferOutput<typeof watchSchema>;

/**
 * Each tab's last card fill whose documents may still hold its values: the popup's
 * **Fill** or the shortcut's, kept until its documents' watch must have ended
 * ({@link CARD_FILL_WATCH_MS} after the fill ended, when they watched it already), the tab
 * closes, or a press finds no document still watching it. A damaged value holds none.
 */
export function createCardFillWatches(
  store: { getValue(): Promise<unknown>; setValue(value: unknown): Promise<void> },
  now: () => number = Date.now,
) {
  let writes: Promise<unknown> = Promise.resolve();
  const readStored = async (): Promise<CardFillWatch[]> => {
    const value: unknown = await store.getValue().catch(() => undefined);
    const at = now();
    return Array.isArray(value)
      ? value.flatMap((entry) => {
          const parsed = v.safeParse(watchSchema, entry);
          return parsed.success && parsed.output.until > at ? [parsed.output] : [];
        })
      : [];
  };
  const change = (edit: (entries: CardFillWatch[]) => CardFillWatch[]): Promise<void> => {
    const write = writes.then(async () => {
      const entries = edit(await readStored());
      return store.setValue(entries);
    });
    writes = write.catch(() => undefined);
    return write;
  };
  return {
    /** The tab's last fill while its documents may still watch it. */
    async get(tabId: number): Promise<CardFillWatch | undefined> {
      await writes;
      return (await readStored()).find((entry) => entry.tabId === tabId);
    },
    /** A fill filled every document it named: they watch its values now. */
    note(done: CardFillDone): Promise<void> {
      if (!done.documents.length) return Promise.resolve();
      const entry: CardFillWatch = {
        tabId: done.tabId,
        top: done.top,
        fillId: done.fillId,
        documents: done.documents,
        until: done.at + CARD_FILL_WATCH_MS,
      };
      return change((entries) =>
        [entry, ...entries.filter((other) => other.tabId !== done.tabId)].slice(
          0,
          CARD_FILL_WATCHES_LIMIT,
        ),
      );
    },
    /** The tab's fill `fillId` is no longer watched, or the tab closed (no `fillId`). */
    drop(tabId: number, fillId?: string): Promise<void> {
      return change((entries) =>
        entries.filter(
          (entry) => entry.tabId !== tabId || (fillId !== undefined && entry.fillId !== fillId),
        ),
      );
    },
  };
}
export type CardFillWatches = ReturnType<typeof createCardFillWatches>;

/** What a press of the shortcut did, for tests and the caller. */
export type CardShortcutOutcome =
  | { kind: "filled"; card: string }
  | { kind: "failed"; reason: CardFillFailure }
  | { kind: "popup"; reason: CardShortcutHold | "watching" | CardFillFailure; opened: boolean }
  | { kind: "none" };

/**
 * The fill failures after which the popup opens, as before a fill: the page is not ready,
 * or the person chooses another card.
 */
const popupFailures: ReadonlySet<CardFillFailure> = new Set([
  "page-changed",
  "not-ready",
  "not-a-card",
]);

/**
 * The keyboard shortcut's press in the active tab. `state` reads the popup's section as
 * the tab's card state is now, judging nothing, and the top page it is for; `fill` is the
 * popup's **Fill**; `idle` settles once the fill that holds the tab, if any, ends; `ask`
 * sends a document a message; `openPopup` opens the popup in the tab's window and throws
 * when it cannot; `notices` shows what the press did on the toolbar icon's badge and in
 * its tooltip.
 */
export function createCardShortcut(options: {
  state(tabId: number): Promise<{ section?: CardSection; page?: string }>;
  fill(request: CardFillRequest, marker: CardFillMarker): Promise<CardFillResponse | CardFillHeld>;
  idle(tabId: number): Promise<void>;
  uses: Pick<CardUses, "all">;
  watches: CardFillWatches;
  ask(
    target: { tabId: number; frameId: number; documentId: string },
    message: unknown,
  ): Promise<unknown>;
  openPopup(windowId: number | undefined): Promise<void>;
  notices: Pick<CardNotices, "restored" | "get" | "show" | "clear">;
  report(line: CardFillLine): void;
}) {
  const { notices } = options;
  /**
   * Whether a document of the tab's last fill, for this top document when `top` is given,
   * still holds and watches its values (`card.fill.watching`), each asked at most
   * {@link CARD_WATCH_ASK_MS}. A fill no document watches any more is dropped.
   */
  async function watched(tabId: number, top?: string): Promise<boolean> {
    const entry = await options.watches.get(tabId).catch(() => undefined);
    if (!entry || (top !== undefined && entry.top !== top)) return false;
    const answers = await Promise.all(
      entry.documents.map(async (document) => {
        let bound: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<undefined>((resolve) => {
          bound = setTimeout(resolve, CARD_WATCH_ASK_MS, undefined);
        });
        try {
          return await Promise.race([
            options
              .ask(
                { tabId, ...document },
                { version: 1, type: "card.fill.watching", fillId: entry.fillId },
              )
              .catch(() => undefined),
            late,
          ]);
        } finally {
          clearTimeout(bound);
        }
      }),
    );
    const watching = answers.some((answer) => {
      const parsed = v.safeParse(cardFillWatchingAnswerSchema, answer);
      return parsed.success && parsed.output.watching;
    });
    if (!watching) await options.watches.drop(tabId, entry.fillId).catch(() => undefined);
    return watching;
  }

  /** Opens the popup for the person to choose, or says how on the badge when it cannot. */
  async function popup(
    tab: { id: number; windowId?: number | undefined },
    reason: CardShortcutHold | "watching" | CardFillFailure,
    page: string | undefined,
  ): Promise<CardShortcutOutcome> {
    let opened = true;
    try {
      await options.openPopup(tab.windowId);
      // The popup tells what the page holds now; a notice of an earlier press is done,
      // unless its card is still in the page.
      if (reason !== "watching") notices.clear(tab.id);
    } catch {
      opened = false;
      // The card still in the page keeps its notice: the popup would have said so too.
      await notices.restored;
      const kept = reason === "watching" && notices.get(tab.id)?.notice.kind === "filled";
      if (page && !kept) notices.show(tab.id, page, { kind: "choose" });
    }
    options.report({
      tabId: tab.id,
      origin: page && URL.parse(page)?.origin,
      outcome: "popup",
      reason: opened ? reason : `${reason}:not-opened`,
      via: "shortcut",
    });
    return { kind: "popup", reason, opened };
  }

  return {
    /** A press of the shortcut in `tab`, the active tab of the focused window. */
    async press(tab: {
      id?: number | undefined;
      windowId?: number | undefined;
      url?: string | undefined;
    }): Promise<CardShortcutOutcome> {
      const tabId = tab.id;
      if (tabId === undefined || tabId < 0) return { kind: "none" };
      const target = { id: tabId, windowId: tab.windowId };
      const state = await options.state(tabId).catch(() => undefined);
      const section = state?.section;
      // The page the badge's notice is for: the state's, else the tab's own.
      const shown = state?.page ?? cardStatePage(tab.url);
      const uses = await options.uses.all().catch(() => new Map<string, number>());
      const choice = shortcutCard(section, uses);
      if ("hold" in choice || !section?.documentId) {
        return popup(target, "hold" in choice ? choice.hold : "no-section", shown);
      }
      const { card, by } = choice;
      const result = await options.fill(
        {
          tabId,
          documentId: section.documentId,
          connectionId: card.connectionId,
          itemId: card.itemId,
        },
        {
          via: "shortcut",
          by,
          // Asked once the fill holds the tab: a second press while the earlier fill's
          // values are in the page never fills another card.
          unless: () => watched(tabId, section.documentId),
        },
      );
      if (result.ok) {
        if (shown)
          notices.show(tabId, shown, {
            kind: "filled",
            card: card.name,
            connectionId: card.connectionId,
            filled: result.filled,
          });
        return { kind: "filled", card: card.itemId };
      }
      if (result.reason === "watching" || popupFailures.has(result.reason))
        return popup(target, result.reason, shown);
      if (shown) {
        const entry = notices.show(tabId, shown, { kind: "failed", reason: result.reason });
        // A busy tab is busy only while the fill that holds it runs.
        if (result.reason === "busy")
          void options
            .idle(tabId)
            .then(() => notices.clear(tabId, (notice) => notice === entry.notice));
      }
      return { kind: "failed", reason: result.reason };
    },
    /**
     * The tab moved or loaded (`tabs.onUpdated`): a notice ends once the tab shows another
     * page (`url`), and a notice of a press that filled nothing once a page starts loading
     * (`loading`). A notice of a filled card ends once no document still watches the fill.
     */
    async navigated(tabId: number, change: { url?: string | undefined; loading: boolean }) {
      // A notice a stopped worker left is judged too, so the restore never draws it again.
      await notices.restored;
      const entry = notices.get(tabId);
      if (!entry) return;
      if (change.url !== undefined && cardStatePage(change.url) !== entry.page)
        return notices.clear(tabId);
      if (entry.notice.kind !== "filled") {
        if (change.loading) notices.clear(tabId);
        return;
      }
      // Only the notice asked about: a press while the documents answered has its own.
      if (!(await watched(tabId))) notices.clear(tabId, (notice) => notice === entry.notice);
    },
    /** A document of the tab took a fill's values back (`card.fill.changed`). */
    takenBack(tabId: number): void {
      notices.clear(tabId, (notice) => notice.kind === "filled");
    },
  };
}
export type CardShortcut = ReturnType<typeof createCardShortcut>;
