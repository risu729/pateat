import type { TFunction } from "i18next";
import * as v from "valibot";
import type { BadgeCardNotice } from "./badge";
import { cardDestinationText } from "./card-destination";
import { CARD_PAGE_MAX } from "./card-form-state";
import {
  CARD_FILL_WATCH_MS,
  cardFillFailureSchema,
  cardFillFailureText,
  cardFilledSchema,
  type CardFillFailure,
} from "./card-fill-wire";

// What the card keyboard shortcut's last press did, shown on the toolbar icon's badge and
// in its tooltip for the tab (owner, 2026-12-11 15:45 UTC; ADR 0035): the card it filled
// and where each detail went, why it filled nothing, or that the popup it would have opened
// did not open. No notification, so the extension asks for no `notifications` permission.

/** Each tab's notice, in `storage.session` so a restarted worker draws it again. */
export const CARD_NOTICES_KEY = "session:pateat.card-notices.v1";
/** Tabs whose notice is kept at most; the oldest goes first. */
export const CARD_NOTICES_LIMIT = 100;
/** The alarm that wakes a stopped worker to end the next notice due (ADR 0082: a bound). */
export const CARD_NOTICE_ALARM = "pateat.card-notice";
/** The longest card name a notice keeps; a longer one is cut when shown. */
const CARD_NAME_MAX = 1000;

export const cardNoticeSchema = v.variant("kind", [
  /**
   * A card filled: its name, the connection whose vault holds it (the notice ends once that
   * vault locks), and the details each document got.
   */
  v.strictObject({
    kind: v.literal("filled"),
    card: v.pipe(v.string(), v.maxLength(CARD_NAME_MAX)),
    connectionId: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
    filled: cardFilledSchema,
  }),
  /** A fill that filled nothing. */
  v.strictObject({ kind: v.literal("failed"), reason: cardFillFailureSchema }),
  /** The popup should have opened for the person to choose, and could not. */
  v.strictObject({ kind: v.literal("choose") }),
]);
export type CardNotice = v.InferOutput<typeof cardNoticeSchema>;

const tabIdSchema = v.pipe(v.number(), v.integer(), v.minValue(0));
const entrySchema = v.strictObject({
  tabId: tabIdSchema,
  /** The top page (origin and path) the press was for. */
  page: v.pipe(v.string(), v.minLength(1), v.maxLength(CARD_PAGE_MAX)),
  /** When the notice ends at the latest (ms since the epoch). */
  until: v.pipe(v.number(), v.integer(), v.minValue(0)),
  notice: cardNoticeSchema,
});
export type CardNoticeEntry = v.InferOutput<typeof entrySchema>;
/** Any stored entry's tab, read on its own when the rest is damaged. */
const namedSchema = v.object({ tabId: tabIdSchema });

/** Why a shortcut fill filled nothing, in the shortcut's words where the popup's differ. */
export function shortcutFailureText(reason: CardFillFailure, t: TFunction): string {
  return reason === "busy"
    ? t("Pateat is still filling a card in this tab. Press the shortcut again once it is done.")
    : cardFillFailureText(reason, t);
}

/** The tooltip of a tab's notice: what the press did, then what to do. */
export function cardNoticeTitle(notice: CardNotice, t: TFunction): string {
  if (notice.kind === "filled")
    return [
      t("Pateat filled {{card}}: {{destinations}}", {
        card: notice.card,
        destinations: notice.filled
          .map((destination) => cardDestinationText(destination, t))
          .join(t("cardDestinationSeparator")),
      }),
      t("Check the card details, then submit the form yourself."),
    ].join("\n");
  if (notice.kind === "failed")
    return [t("Pateat did not fill a card."), shortcutFailureText(notice.reason, t)].join("\n");
  return t("Pateat could not open its popup. Click Pateat's icon to choose a card.");
}

const MARKS = { filled: "filled", failed: "failed", choose: "choose" } as const;

/** Which notices an end is for. */
type Ends = (notice: CardNotice) => boolean;
const every: Ends = () => true;

/**
 * Each tab's notice of the shortcut's last press, drawn on the badge (`badge.card`) until
 * the card runtime ends it, or {@link CARD_FILL_WATCH_MS} after the press at the latest:
 * the longest the filled form is watched. The worker is woken for that bound (`wake`, an
 * alarm) when it stopped meanwhile; a restarted worker draws the notices still due, and
 * redraws a tab whose notice ended while it was stopped. An end, a move or a close that
 * comes before the restore read the stored notices wins over them. A damaged value holds
 * none.
 */
export function createCardNotices(options: {
  store: { getValue(): Promise<unknown>; setValue(value: unknown): Promise<void> };
  badge: { card(tabId: number, notice: BadgeCardNotice | undefined): void };
  /** Wakes the worker at `when`, or at no time when no notice is left. */
  wake?(when: number | undefined): Promise<void>;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  const entries = new Map<number, CardNoticeEntry>();
  // Tabs whose notice changed since the worker started, which the restore leaves alone.
  const touched = new Set<number>();
  // Until the restore read: the ends asked for tabs that held no notice here yet, and the
  // tabs Chrome replaced (old ID to new), which the restore applies to the stored notices.
  let settled = false;
  const ended = new Map<number, Ends[]>();
  const moved = new Map<number, number>();
  const drawn = (entry: CardNoticeEntry): BadgeCardNotice => ({
    mark: MARKS[entry.notice.kind],
    until: entry.until,
    title: (t) => cardNoticeTitle(entry.notice, t),
  });
  /** Draws the notices a stopped worker left, and clears those that ended meanwhile. */
  async function restore(): Promise<void> {
    const value: unknown = await options.store.getValue().catch(() => undefined);
    settled = true;
    const at = now();
    let dropped = false;
    for (const stored of Array.isArray(value) ? value : []) {
      const parsed = v.safeParse(entrySchema, stored);
      if (!parsed.success) {
        dropped = true;
        // A damaged entry that still names its tab may have left its mark on the badge.
        const named = v.safeParse(namedSchema, stored);
        if (named.success && !touched.has(named.output.tabId))
          options.badge.card(named.output.tabId, undefined);
        continue;
      }
      const from = parsed.output.tabId;
      const tabId = moved.get(from) ?? from;
      if (touched.has(from) || touched.has(tabId) || entries.has(tabId)) {
        dropped = true;
        continue;
      }
      const entry = { ...parsed.output, tabId };
      const { notice } = entry;
      const ends = [from, tabId].some((id) => ended.get(id)?.some((end) => end(notice)));
      // No fill outlives the worker, so a busy tab's notice is done.
      const busy = notice.kind === "failed" && notice.reason === "busy";
      if (entry.until > at && !ends && !busy) {
        entries.set(tabId, entry);
        options.badge.card(tabId, drawn(entry));
        if (tabId !== from) dropped = true;
      } else {
        dropped = true;
        // A notice that ended while the worker was stopped may still be on the badge.
        options.badge.card(tabId, undefined);
      }
    }
    ended.clear();
    moved.clear();
    // Keeps no notice that ended, so a later restart draws none of them.
    if (dropped) save();
  }
  /** Keeps the notices, and wakes the worker for the next one to end. */
  async function write(): Promise<void> {
    const kept = [...entries.values()];
    await options.store.setValue(kept);
    const next = Math.min(...kept.map((entry) => entry.until));
    await options.wake?.(Number.isFinite(next) ? next : undefined);
  }
  // Read once, before any write, so the event that woke the worker saves over nothing.
  const restored = restore();
  let saved: Promise<unknown> = restored;
  function save(): void {
    saved = saved.then(write).catch(() => undefined);
  }
  function set(tabId: number, entry: CardNoticeEntry | undefined): void {
    touched.add(tabId);
    const had = entries.delete(tabId);
    if (entry) {
      entries.set(tabId, entry);
      for (const [oldest] of entries) {
        if (entries.size <= CARD_NOTICES_LIMIT) break;
        entries.delete(oldest);
        options.badge.card(oldest, undefined);
      }
    } else if (!had) return;
    options.badge.card(tabId, entry && drawn(entry));
    save();
  }

  return {
    /** Settles once the notices a stopped worker left are read. */
    restored,
    /** The tab's notice while it is due; one a stopped worker left only once `restored`. */
    get(tabId: number): CardNoticeEntry | undefined {
      const entry = entries.get(tabId);
      return entry && entry.until > now() ? entry : undefined;
    },
    /**
     * A press in the tab did this, on the top page `page`; it replaces the tab's notice.
     * A page or card name longer than a notice keeps is cut.
     */
    show(tabId: number, page: string, notice: CardNotice): CardNoticeEntry {
      const entry: CardNoticeEntry = {
        tabId,
        page: page.slice(0, CARD_PAGE_MAX),
        until: now() + CARD_FILL_WATCH_MS,
        notice:
          notice.kind === "filled"
            ? { ...notice, card: notice.card.slice(0, CARD_NAME_MAX) }
            : notice,
      };
      set(tabId, entry);
      return entry;
    },
    /**
     * Ends the tab's notice, or only one `only` answers true for. Before the restore read,
     * an end for a tab with no notice here ends the one a stopped worker left, if it is such.
     */
    clear(tabId: number, only: Ends = every): void {
      const entry = entries.get(tabId);
      if (entry) {
        if (only(entry.notice)) set(tabId, undefined);
      } else if (!settled && !touched.has(tabId))
        ended.set(tabId, [...(ended.get(tabId) ?? []), only]);
    },
    /** The worker woke for a notice's bound: those due end. */
    due(): void {
      const at = now();
      for (const [tabId, entry] of entries) if (entry.until <= at) set(tabId, undefined);
      // Sets the next alarm, also when none ended (an early or a repeated alarm).
      save();
    },
    /**
     * A vault may have locked: each notice of a card filled from a connection `open` does
     * not name ends, so a card item's name never stays in a tooltip once its vault locks.
     * An unreadable answer ends every such notice.
     */
    async vaultsChanged(open: () => Promise<ReadonlySet<string>>): Promise<void> {
      await restored;
      const opened = await open().catch(() => new Set<string>());
      for (const [tabId, entry] of entries)
        if (entry.notice.kind === "filled" && !opened.has(entry.notice.connectionId))
          set(tabId, undefined);
    },
    /** The tab closed: the badge went with it. */
    removed(tabId: number): void {
      touched.add(tabId);
      if (entries.delete(tabId)) save();
    },
    /** Chrome gave a tab a new ID (`tabs.onReplaced`); its notice moves with it. */
    replaced(added: number, removed: number): void {
      if (added === removed) return;
      const entry = entries.get(removed);
      if (!entry) {
        if (!settled && !touched.has(removed)) moved.set(removed, added);
        return;
      }
      entries.delete(removed);
      touched.add(removed);
      set(added, { ...entry, tabId: added });
    },
  };
}
export type CardNotices = ReturnType<typeof createCardNotices>;
