import { describe, expect, it, vi } from "vitest";
import { i18n } from "../i18n";
import { cardKey, shortcutCard, type CardChoice } from "./card-choice";
import type { CardFillLine } from "./card-deliver";
import type { CardFillMarker } from "./card-fill";
import { CARD_FILL_WATCH_MS, type CardFillResponse, type CardSection } from "./card-fill-wire";
import { createCardNotices } from "./card-notice";
import {
  CARD_FILL_WATCHES_LIMIT,
  CARD_WATCH_ASK_MS,
  createCardFillWatches,
  createCardShortcut,
} from "./card-shortcut";

// ADR 0035 amendment of 2026-12-11: the keyboard shortcut fills the card the owner's order
// decides, with the last card used on this device last, and otherwise opens the popup.
// Synthetic accounts and items only.

const card = (itemId: string, extra: Partial<CardChoice> = {}): CardChoice => ({
  connectionId: "personal",
  itemId,
  name: `Card ${itemId}`,
  account: "personal",
  ...extra,
});
const [A, B, C] = [card("a"), card("b"), card("c")];
const FILL_ID = "00000000-0000-4000-8000-000000000001";

function section(extra: Partial<CardSection> = {}): CardSection {
  return {
    documentId: "top-doc",
    site: { host: "shop.example", registrable: "shop.example" },
    pending: false,
    ready: true,
    destinations: [
      { host: "shop.example", details: ["card-number", "card-code"] },
      { host: "js.pay.example", details: ["card-expiry"] },
    ],
    cards: [A, B, C],
    reasons: [],
    ...extra,
  };
}
const uses = (entries: [CardChoice, number][] = []) =>
  new Map(entries.map(([entry, at]) => [cardKey(entry), at]));

describe("the card the shortcut fills", () => {
  it("fills the card the popup chooses, by the owner's order", () => {
    for (const by of ["only", "site-default", "page-digits", "default"] as const)
      expect(
        shortcutCard(section({ preselect: { connectionId: "personal", itemId: "b", by } }), uses()),
      ).toEqual({ card: B, by });
  });

  it("fills the card last used on this device when no step of the order decides", () => {
    expect(
      shortcutCard(
        section(),
        uses([
          [A, 10],
          [C, 30],
          [B, 20],
        ]),
      ),
    ).toEqual({ card: C, by: "last-used" });
    // A preselected card wins over the last used one.
    expect(
      shortcutCard(
        section({ preselect: { connectionId: "personal", itemId: "a", by: "default" } }),
        uses([[C, 30]]),
      ),
    ).toEqual({ card: A, by: "default" });
    // A use of a card the section does not list (gone, locked, not allowed) counts for nothing.
    expect(shortcutCard(section({ cards: [A, B] }), uses([[C, 30]]))).toEqual({
      hold: "undecided",
    });
  });

  it("decides nothing when the page is not ready, or the site's default and the digits differ", () => {
    expect(shortcutCard(undefined, uses([[A, 1]]))).toEqual({ hold: "no-section" });
    expect(shortcutCard(section({ documentId: undefined }), uses([[A, 1]]))).toEqual({
      hold: "no-section",
    });
    expect(shortcutCard(section({ ready: false }), uses([[A, 1]]))).toEqual({
      hold: "not-ready",
    });
    expect(shortcutCard(section({ pending: true }), uses([[A, 1]]))).toEqual({
      hold: "not-ready",
    });
    // A card verification form's card is chosen for a login, in the popup (ADR 0035
    // amendment of 2026-12-25).
    expect(
      shortcutCard(
        section({ verify: {}, preselect: { connectionId: "personal", itemId: "a", by: "only" } }),
        uses([[A, 1]]),
      ),
    ).toEqual({ hold: "verification" });
    // A conflict is never resolved by the last used card.
    expect(shortcutCard(section({ conflict: true }), uses([[A, 1]]))).toEqual({
      hold: "conflict",
    });
    expect(shortcutCard(section(), uses())).toEqual({ hold: "undecided" });
  });
});

function sessionStore(initial?: unknown) {
  const held = { value: initial };
  return {
    held,
    store: {
      getValue: async () => held.value,
      setValue: async (value: unknown) => {
        held.value = structuredClone(value);
      },
    },
  };
}
const done = (tabId: number, extra: { top?: string; fillId?: string; at?: number } = {}) => ({
  tabId,
  top: extra.top ?? "top-doc",
  fillId: extra.fillId ?? FILL_ID,
  documents: [{ frameId: 0, documentId: extra.top ?? "top-doc" }],
  at: extra.at ?? 1000,
});

describe("each tab's last fill the shortcut asks about", () => {
  it("keeps the tab's last fill until its documents' watch must have ended", async () => {
    let clock = 1000;
    const { held, store } = sessionStore();
    const watches = createCardFillWatches(store, () => clock);
    await watches.note(done(1));
    expect(await watches.get(1)).toMatchObject({ top: "top-doc", fillId: FILL_ID });
    expect(await watches.get(2)).toBeUndefined();
    // Only IDs and a time: no card, value or host.
    expect(JSON.stringify(held.value)).not.toMatch(/card|shop/u);
    clock = 1000 + CARD_FILL_WATCH_MS - 1;
    expect(await watches.get(1)).toBeDefined();
    clock = 1000 + CARD_FILL_WATCH_MS;
    expect(await watches.get(1)).toBeUndefined();
  });

  it("drops a fill no longer watched, and a closed tab's", async () => {
    const { store } = sessionStore();
    const watches = createCardFillWatches(store, () => 1000);
    await watches.note(done(1));
    await watches.note(done(2));
    await watches.drop(1, "00000000-0000-4000-8000-000000000009");
    expect(await watches.get(1)).toBeDefined();
    await watches.drop(1, FILL_ID);
    expect(await watches.get(1)).toBeUndefined();
    await watches.drop(2);
    expect(await watches.get(2)).toBeUndefined();
  });

  it("keeps one fill per tab, the latest tabs within the limit, and ignores damage", async () => {
    const { held, store } = sessionStore([{ tabId: 1, junk: true }, "x"]);
    const watches = createCardFillWatches(store, () => 1000);
    expect(await watches.get(1)).toBeUndefined();
    for (let tabId = 0; tabId <= CARD_FILL_WATCHES_LIMIT; tabId += 1)
      // eslint-disable-next-line no-await-in-loop
      await watches.note(done(tabId));
    await watches.note(done(5, { top: "other-doc" }));
    expect(held.value).toHaveLength(CARD_FILL_WATCHES_LIMIT);
    expect(await watches.get(0)).toBeUndefined();
    expect(await watches.get(5)).toMatchObject({ top: "other-doc" });
  });
});

const filled: CardFillResponse = {
  ok: true,
  filled: [
    { host: "shop.example", details: ["card-number", "card-code"] },
    { host: "js.pay.example", details: ["card-expiry"] },
  ],
};
const PAGE = "https://shop.example:8443/checkout";

function shortcut(options: {
  section?: CardSection | undefined;
  uses?: Map<string, number>;
  fill?: CardFillResponse;
  watching?: (message: unknown) => unknown;
  popupFails?: boolean;
  /** Settles once the fill that holds the tab ends. */
  idle?: Promise<void>;
  /** The notices a stopped worker left, read once `restore` settles. */
  stored?: unknown;
  restore?: Promise<void>;
}) {
  const lines: CardFillLine[] = [];
  const badge: [number, string | undefined][] = [];
  const { store } = sessionStore();
  const watches = createCardFillWatches(store, () => 1000);
  const { store: noticeStore } = sessionStore(options.stored);
  const notices = createCardNotices({
    store: {
      ...noticeStore,
      getValue: async () => (await options.restore, noticeStore.getValue()),
    },
    badge: {
      card: (tabId, notice) => void badge.push([tabId, notice?.title(i18n.getFixedT("en"))]),
    },
  });
  // As the popup's Fill: the guard runs once the fill holds the tab.
  const fill = vi.fn(async (_request: unknown, marker: CardFillMarker) =>
    (await marker.unless?.())
      ? ({ ok: false, reason: "watching" } as const)
      : (options.fill ?? filled),
  );
  const ask = vi.fn(async (_target: unknown, message: unknown) =>
    options.watching ? options.watching(message) : undefined,
  );
  const openPopup = vi.fn(async () => {
    if (options.popupFails) throw new Error("no window");
  });
  const press = createCardShortcut({
    state: async () => {
      const shown = "section" in options ? options.section : section();
      return { ...(shown ? { section: shown } : {}), page: PAGE };
    },
    fill,
    // A fill that holds the tab runs on unless the test ends it.
    idle: () => options.idle ?? new Promise<void>(() => {}),
    uses: { all: async () => options.uses ?? new Map() },
    watches,
    ask,
    openPopup,
    notices,
    report: (line) => lines.push(line),
  });
  return { press, fill, ask, openPopup, lines, watches, notices, badge };
}

describe("a press of the shortcut", () => {
  it("fills the decided card as Fill does, and names it and where it went on the badge", async () => {
    const run = shortcut({
      section: section({
        preselect: { connectionId: "personal", itemId: "b", by: "site-default" },
      }),
    });
    expect(await run.press.press({ id: 7, windowId: 3 })).toEqual({ kind: "filled", card: "b" });
    expect(run.fill).toHaveBeenCalledWith(
      { tabId: 7, documentId: "top-doc", connectionId: "personal", itemId: "b" },
      { via: "shortcut", by: "site-default", unless: expect.any(Function) },
    );
    expect(run.openPopup).not.toHaveBeenCalled();
    expect(run.notices.get(7)).toMatchObject({
      page: PAGE,
      notice: { kind: "filled", card: "Card b", connectionId: "personal", filled: filled.filled },
    });
    expect(run.badge.at(-1)).toEqual([
      7,
      [
        "Pateat filled Card b: Card number, Security code → shop.example; Expiry date → js.pay.example",
        "Check the card details, then submit the form yourself.",
      ].join("\n"),
    ]);
  });

  it("fills the card last used on this device", async () => {
    const run = shortcut({ uses: uses([[C, 5]]) });
    expect(await run.press.press({ id: 7 })).toEqual({ kind: "filled", card: "c" });
    expect(run.fill).toHaveBeenCalledWith(expect.objectContaining({ itemId: "c" }), {
      via: "shortcut",
      by: "last-used",
      unless: expect.any(Function),
    });
  });

  it("opens the popup when the site's default and the page's digits differ", async () => {
    const run = shortcut({ section: section({ conflict: true }), uses: uses([[A, 5]]) });
    expect(await run.press.press({ id: 7, windowId: 3 })).toEqual({
      kind: "popup",
      reason: "conflict",
      opened: true,
    });
    expect(run.openPopup).toHaveBeenCalledWith(3);
    expect(run.fill).not.toHaveBeenCalled();
    expect(run.notices.get(7)).toBeUndefined();
    // The top page's own origin, its port kept.
    expect(run.lines).toEqual([
      {
        tabId: 7,
        origin: "https://shop.example:8443",
        outcome: "popup",
        reason: "conflict",
        via: "shortcut",
      },
    ]);
  });

  it("opens the popup when the page is not ready, nothing is decided, or no form is known", async () => {
    for (const [given, reason] of [
      [section({ ready: false, reasons: [{ code: "checking" }], pending: true }), "not-ready"],
      [section({ ready: false, reasons: [{ code: "site-paused" }] }), "not-ready"],
      [section({ ready: false, reasons: [{ code: "personal-details-off" }] }), "not-ready"],
      [section(), "undecided"],
      // An excluded, not allowed or plain-http site, or a page with no card form, has no section.
      [undefined, "no-section"],
    ] as const) {
      const run = shortcut({ section: given });
      // eslint-disable-next-line no-await-in-loop
      expect(await run.press.press({ id: 7 })).toEqual({ kind: "popup", reason, opened: true });
      expect(run.fill).not.toHaveBeenCalled();
    }
  });

  it("says how to choose on the badge when the popup cannot open", async () => {
    const run = shortcut({ section: section({ conflict: true }), popupFails: true });
    expect(await run.press.press({ id: 7 })).toEqual({
      kind: "popup",
      reason: "conflict",
      opened: false,
    });
    expect(run.notices.get(7)?.notice).toEqual({ kind: "choose" });
    expect(run.badge.at(-1)).toEqual([
      7,
      "Pateat could not open its popup. Click Pateat's icon to choose a card.",
    ]);
    expect(run.lines[0]).toMatchObject({ reason: "conflict:not-opened" });
    // Once the popup opens, the notice of the earlier press is done.
    run.openPopup.mockResolvedValueOnce(undefined);
    await run.press.press({ id: 7 });
    expect(run.notices.get(7)).toBeUndefined();
  });

  it("opens the popup at a second press while the earlier fill's values are in the page", async () => {
    const run = shortcut({
      uses: uses([[A, 5]]),
      watching: (message) => ({
        ok: true,
        watching: (message as { fillId?: string }).fillId === FILL_ID,
      }),
    });
    await run.watches.note(done(7));
    run.notices.show(7, PAGE, {
      kind: "filled",
      card: "Card a",
      connectionId: "personal",
      filled: filled.filled,
    });
    expect(await run.press.press({ id: 7 })).toEqual({
      kind: "popup",
      reason: "watching",
      opened: true,
    });
    expect(run.ask).toHaveBeenCalledWith(
      { tabId: 7, frameId: 0, documentId: "top-doc" },
      { version: 1, type: "card.fill.watching", fillId: FILL_ID },
    );
    // The fill is still watched, so it stays for the next press, and so does its notice.
    expect(await run.watches.get(7)).toBeDefined();
    expect(run.notices.get(7)?.notice.kind).toBe("filled");
  });

  it("keeps the filled card's notice when the popup cannot open for the card in the page", async () => {
    const run = shortcut({
      uses: uses([[A, 5]]),
      watching: () => ({ ok: true, watching: true }),
      popupFails: true,
    });
    await run.watches.note(done(7));
    const shown = run.notices.show(7, PAGE, {
      kind: "filled",
      card: "Card a",
      connectionId: "personal",
      filled: filled.filled,
    });
    expect(await run.press.press({ id: 7 })).toEqual({
      kind: "popup",
      reason: "watching",
      opened: false,
    });
    expect(run.notices.get(7)).toBe(shown);
    expect(run.lines.at(-1)).toMatchObject({ reason: "watching:not-opened" });
  });

  it("fills again once no document watches the earlier fill, and drops it", async () => {
    const run = shortcut({
      uses: uses([[A, 5]]),
      watching: () => ({ ok: true, watching: false }),
    });
    await run.watches.note(done(7));
    expect(await run.press.press({ id: 7 })).toMatchObject({ kind: "filled" });
    expect(await run.watches.get(7)).toBeUndefined();
  });

  it("does not ask about a fill of another top document, as before a reload", async () => {
    const run = shortcut({ uses: uses([[A, 5]]), watching: () => ({ ok: true, watching: true }) });
    await run.watches.note(done(7, { top: "old-doc" }));
    expect(await run.press.press({ id: 7 })).toMatchObject({ kind: "filled" });
    expect(run.ask).not.toHaveBeenCalled();
  });

  it("counts a document that does not answer as no longer watching", async () => {
    const run = shortcut({
      uses: uses([[A, 5]]),
      watching: () => Promise.reject(new Error("gone")),
    });
    await run.watches.note(done(7));
    expect(await run.press.press({ id: 7 })).toMatchObject({ kind: "filled" });
  });

  it("goes on once a document's answer is late past its bound, and drops the fill", async () => {
    vi.useFakeTimers();
    try {
      // A document that never answers `card.fill.watching`.
      const run = shortcut({ uses: uses([[A, 5]]), watching: () => new Promise(() => {}) });
      await run.watches.note(done(7));
      const pressed = run.press.press({ id: 7 });
      await vi.advanceTimersByTimeAsync(CARD_WATCH_ASK_MS - 1);
      expect(run.ask).toHaveBeenCalledTimes(1);
      let settled = false;
      void pressed.then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await pressed).toMatchObject({ kind: "filled" });
      expect(await run.watches.get(7)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says on the badge why a fill the checks stopped filled nothing, in its own words", async () => {
    for (const reason of ["busy", "site-paused", "no-master-password", "not-filled"] as const) {
      const run = shortcut({ uses: uses([[A, 5]]), fill: { ok: false, reason } });
      // eslint-disable-next-line no-await-in-loop
      expect(await run.press.press({ id: 7 })).toEqual({ kind: "failed", reason });
      expect(run.openPopup).not.toHaveBeenCalled();
      expect(run.notices.get(7)?.notice).toEqual({ kind: "failed", reason });
      const title = run.badge.at(-1)?.[1] ?? "";
      expect(title.startsWith("Pateat did not fill a card.\n")).toBe(true);
      // Never the popup's words for its own button.
      expect(title).not.toMatch(/Press Fill/u);
    }
    // The page changed, or the item is no card Pateat may use: the person chooses.
    for (const reason of ["page-changed", "not-ready", "not-a-card"] as const) {
      const run = shortcut({ uses: uses([[A, 5]]), fill: { ok: false, reason } });
      // eslint-disable-next-line no-await-in-loop
      expect(await run.press.press({ id: 7 })).toEqual({ kind: "popup", reason, opened: true });
      expect(run.notices.get(7)).toBeUndefined();
    }
  });

  it("ends a busy tab's notice once the fill that holds the tab ends", async () => {
    let ended!: () => void;
    const idle = new Promise<void>((resolve) => (ended = resolve));
    const run = shortcut({ uses: uses([[A, 5]]), fill: { ok: false, reason: "busy" }, idle });
    expect(await run.press.press({ id: 7 })).toEqual({ kind: "failed", reason: "busy" });
    expect(run.notices.get(7)?.notice).toEqual({ kind: "failed", reason: "busy" });
    ended();
    await idle;
    await Promise.resolve();
    expect(run.notices.get(7)).toBeUndefined();
    expect(run.badge.at(-1)).toEqual([7, undefined]);
  });

  it("keeps a newer notice when the busy tab's fill ends", async () => {
    let ended!: () => void;
    const idle = new Promise<void>((resolve) => (ended = resolve));
    const run = shortcut({ uses: uses([[A, 5]]), fill: { ok: false, reason: "busy" }, idle });
    await run.press.press({ id: 7 });
    run.notices.show(7, PAGE, { kind: "failed", reason: "site-paused" });
    ended();
    await idle;
    await Promise.resolve();
    expect(run.notices.get(7)?.notice).toEqual({ kind: "failed", reason: "site-paused" });
  });

  it("does nothing without a tab", async () => {
    const run = shortcut({});
    expect(await run.press.press({})).toEqual({ kind: "none" });
    expect(run.openPopup).not.toHaveBeenCalled();
  });
});

describe("the end of a press's notice", () => {
  const notice = {
    kind: "filled",
    card: "Card a",
    connectionId: "personal",
    filled: filled.filled,
  } as const;

  it("ends once the tab shows another page, or a page loads after a fill that filled nothing", async () => {
    const run = shortcut({});
    run.notices.show(7, PAGE, notice);
    // The same page with another query or fragment keeps it while the fill is watched.
    await run.watches.note(done(7));
    run.ask.mockResolvedValue({ ok: true, watching: true });
    await run.press.navigated(7, { url: `${PAGE}?step=2#pay`, loading: false });
    expect(run.notices.get(7)).toBeDefined();
    await run.press.navigated(7, { url: "https://shop.example:8443/thanks", loading: true });
    expect(run.notices.get(7)).toBeUndefined();
    run.notices.show(7, PAGE, { kind: "failed", reason: "site-paused" });
    await run.press.navigated(7, { loading: false });
    expect(run.notices.get(7)).toBeDefined();
    await run.press.navigated(7, { loading: true });
    expect(run.notices.get(7)).toBeUndefined();
  });

  it("ends a filled card's once no document watches the fill, as after a reload", async () => {
    const run = shortcut({});
    run.notices.show(7, PAGE, notice);
    await run.press.navigated(7, { loading: true });
    // No fill is recorded for the tab: nothing holds the card.
    expect(run.notices.get(7)).toBeUndefined();
    run.notices.show(7, PAGE, notice);
    await run.watches.note(done(7));
    run.ask.mockResolvedValue({ ok: true, watching: true });
    await run.press.navigated(7, { loading: true });
    expect(run.notices.get(7)).toBeDefined();
    run.ask.mockRejectedValue(new Error("no such document"));
    await run.press.navigated(7, { loading: false });
    expect(run.notices.get(7)).toBeUndefined();
    expect(await run.watches.get(7)).toBeUndefined();
  });

  it("ends a filled card's when the page took the values back", () => {
    const run = shortcut({});
    run.notices.show(7, PAGE, { kind: "failed", reason: "busy" });
    run.press.takenBack(7);
    expect(run.notices.get(7)).toBeDefined();
    run.notices.show(7, PAGE, notice);
    run.press.takenBack(7);
    expect(run.notices.get(7)).toBeUndefined();
  });

  it("keeps a newer notice shown while the documents were asked", async () => {
    const run = shortcut({});
    run.notices.show(7, PAGE, notice);
    await run.watches.note(done(7));
    let answer!: (value: unknown) => void;
    run.ask.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const navigated = run.press.navigated(7, { loading: true });
    await vi.waitFor(() => expect(run.ask).toHaveBeenCalled());
    const newer = run.notices.show(7, PAGE, { ...notice, card: "Card b" });
    answer({ ok: true, watching: false });
    await navigated;
    expect(run.notices.get(7)).toBe(newer);
  });

  it("ends a notice a stopped worker left, at an end that came before the restore read it", async () => {
    const stored = (tabId: number) => ({ tabId, page: PAGE, until: Date.now() + 60_000, notice });
    let release!: () => void;
    const restore = new Promise<void>((resolve) => (release = resolve));
    const run = shortcut({ stored: [stored(7), stored(8), stored(9)], restore });
    // The page took the values back, the tab moved, and another fill filled a tab.
    run.press.takenBack(7);
    const moved = run.press.navigated(8, {
      url: "https://shop.example:8443/thanks",
      loading: true,
    });
    run.notices.clear(9);
    release();
    await moved;
    await run.notices.restored;
    for (const tabId of [7, 8, 9]) {
      expect(run.notices.get(tabId)).toBeUndefined();
      expect(run.badge.filter(([shown]) => shown === tabId).at(-1)).toEqual([tabId, undefined]);
    }
    // The ends that came first are never drawn over; the move is judged once it is read.
    expect(run.badge.filter(([tabId, title]) => tabId !== 8 && title)).toEqual([]);
  });
});
