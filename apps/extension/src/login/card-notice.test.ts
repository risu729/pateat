import { describe, expect, it, vi } from "vitest";
import { i18n } from "../i18n";
import type { BadgeCardNotice } from "./badge";
import { CARD_FILL_WATCH_MS } from "./card-fill-wire";
import {
  CARD_NOTICES_LIMIT,
  cardNoticeTitle,
  createCardNotices,
  type CardNotice,
} from "./card-notice";

// The card shortcut's notice on the toolbar icon's badge and tooltip (owner, 2026-12-11
// 15:45 UTC; ADR 0035). Synthetic cards and hosts only.

const PAGE = "https://shop.example/checkout";
const FILLED: CardNotice = {
  kind: "filled",
  card: "Visa",
  connectionId: "personal",
  filled: [
    { host: "shop.example", details: ["card-number", "card-code"] },
    { host: "xn--eckwd4c7c.jp", details: ["card-expiry"] },
  ],
};

function memory(initial?: unknown) {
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

function setup(initial?: unknown, start = 1000) {
  let clock = start;
  const { held, store } = memory(initial);
  const drawn = new Map<number, BadgeCardNotice | undefined>();
  const calls: number[] = [];
  const wakes: (number | undefined)[] = [];
  const notices = createCardNotices({
    store,
    badge: {
      card: (tabId, notice) => {
        calls.push(tabId);
        drawn.set(tabId, notice);
      },
    },
    wake: async (when) => void wakes.push(when),
    now: () => clock,
  });
  const settle = async () => {
    await notices.restored;
    // Lets the chained writes land: a timer runs after every promise already settled.
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return {
    notices,
    held,
    drawn,
    calls,
    wakes,
    settle,
    tick: (ms: number) => (clock += ms),
  };
}

describe("the notice's tooltip", () => {
  it("names the card and where each detail went, in English and Japanese", () => {
    expect(cardNoticeTitle(FILLED, i18n.getFixedT("en"))).toBe(
      [
        "Pateat filled Visa: Card number, Security code → shop.example; Expiry date → ドメイン.jp",
        "Check the card details, then submit the form yourself.",
      ].join("\n"),
    );
    expect(cardNoticeTitle(FILLED, i18n.getFixedT("ja"))).toBe(
      [
        "Pateat が Visa を入力しました：カード番号・セキュリティコード → shop.example／有効期限 → ドメイン.jp",
        "カード情報を確認してから、フォームを送信してください。",
      ].join("\n"),
    );
  });

  it("says why nothing was filled, a busy tab in the shortcut's own words, or how to choose", () => {
    const en = i18n.getFixedT("en");
    expect(cardNoticeTitle({ kind: "failed", reason: "site-paused" }, en)).toBe(
      "Pateat did not fill a card.\nPateat is paused on this site, so nothing was filled.",
    );
    expect(cardNoticeTitle({ kind: "failed", reason: "busy" }, en)).toBe(
      "Pateat did not fill a card.\nPateat is still filling a card in this tab. Press the shortcut again once it is done.",
    );
    expect(cardNoticeTitle({ kind: "choose" }, i18n.getFixedT("ja"))).toBe(
      "Pateat のポップアップを開けませんでした。Pateat のアイコンをクリックしてカードを選んでください。",
    );
  });
});

describe("each tab's notice", () => {
  it("draws on the badge until the watch's bound, and wakes the worker for it", async () => {
    const run = setup();
    run.notices.show(7, PAGE, FILLED);
    expect(run.drawn.get(7)).toMatchObject({ mark: "filled", until: 1000 + CARD_FILL_WATCH_MS });
    expect(run.drawn.get(7)?.title(i18n.getFixedT("en"))).toMatch(/^Pateat filled Visa: /u);
    await run.settle();
    expect(run.wakes.at(-1)).toBe(1000 + CARD_FILL_WATCH_MS);
    expect(run.held.value).toEqual([
      { tabId: 7, page: PAGE, until: 1000 + CARD_FILL_WATCH_MS, notice: FILLED },
    ]);
    run.tick(CARD_FILL_WATCH_MS);
    expect(run.notices.get(7)).toBeUndefined();
    run.notices.due();
    expect(run.drawn.get(7)).toBeUndefined();
    await run.settle();
    expect(run.held.value).toEqual([]);
    expect(run.wakes.at(-1)).toBeUndefined();
  });

  it("ends a notice of one kind only when asked so, and goes with a closed tab", async () => {
    const run = setup();
    run.notices.show(7, PAGE, { kind: "failed", reason: "busy" });
    run.notices.clear(7, (notice) => notice.kind === "filled");
    expect(run.notices.get(7)).toBeDefined();
    run.notices.clear(7);
    expect(run.drawn.get(7)).toBeUndefined();
    run.notices.show(8, PAGE, FILLED);
    const calls = run.calls.length;
    run.notices.removed(8);
    // The badge forgot the closed tab itself.
    expect(run.calls).toHaveLength(calls);
    expect(run.notices.get(8)).toBeUndefined();
  });

  it("moves with a replaced tab, and keeps the latest tabs within the limit", async () => {
    const run = setup();
    run.notices.show(7, PAGE, FILLED);
    run.notices.replaced(9, 7);
    expect(run.notices.get(7)).toBeUndefined();
    expect(run.notices.get(9)).toMatchObject({ tabId: 9, notice: FILLED });
    for (let tabId = 100; tabId < 100 + CARD_NOTICES_LIMIT; tabId += 1)
      run.notices.show(tabId, PAGE, { kind: "choose" });
    expect(run.notices.get(9)).toBeUndefined();
    expect(run.drawn.get(9)).toBeUndefined();
    expect(run.notices.get(100)).toBeDefined();
  });

  it("draws again after a restart the notices still due, and clears those that ended", async () => {
    const due = { tabId: 7, page: PAGE, until: 5000, notice: FILLED };
    const ended = { tabId: 8, page: PAGE, until: 2000, notice: { kind: "choose" } };
    const run = setup([due, ended, { tabId: 9, junk: true }, "x"], 3000);
    await run.settle();
    expect(run.drawn.get(7)).toMatchObject({ mark: "filled", until: 5000 });
    expect(run.drawn.has(8)).toBe(true);
    expect(run.drawn.get(8)).toBeUndefined();
    expect(run.notices.get(8)).toBeUndefined();
  });

  it("keeps a press's notice made while the restore still reads", async () => {
    const { store } = memory([{ tabId: 7, page: PAGE, until: 5000, notice: FILLED }]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const drawn = vi.fn();
    const notices = createCardNotices({
      store: { ...store, getValue: () => gate.then(() => store.getValue()) },
      badge: { card: drawn },
      now: () => 1000,
    });
    notices.show(7, PAGE, { kind: "choose" });
    release();
    await notices.restored;
    expect(notices.get(7)?.notice).toEqual({ kind: "choose" });
    expect(drawn).toHaveBeenCalledTimes(1);
  });

  it("cuts a page or card name longer than it keeps, so a restart draws it again", async () => {
    const { store } = memory();
    const long = `${PAGE}/${"a".repeat(9000)}`;
    const first = createCardNotices({ store, badge: { card: () => undefined }, now: () => 1000 });
    const shown = first.show(7, long, { ...FILLED, card: "V".repeat(1200) });
    expect(shown.page).toHaveLength(8192);
    expect(shown.notice).toMatchObject({ card: "V".repeat(1000) });
    await first.restored;
    await new Promise((resolve) => setTimeout(resolve, 0));
    const again = createCardNotices({ store, badge: { card: () => undefined }, now: () => 2000 });
    await again.restored;
    expect(again.get(7)).toEqual(shown);
  });

  it("clears the badge of a damaged entry that still names its tab, and a busy tab's", async () => {
    const busy = { tabId: 8, page: PAGE, until: 5000, notice: { kind: "failed", reason: "busy" } };
    const run = setup([{ tabId: 7, page: "", until: 5000, notice: FILLED }, busy], 3000);
    await run.settle();
    // Both were drawn, as cleared: the worker that drew them is gone.
    expect([...run.drawn]).toEqual([
      [7, undefined],
      [8, undefined],
    ]);
    // No fill outlives the worker, so the tab is no longer busy.
    expect(run.notices.get(8)).toBeUndefined();
    expect(run.held.value).toEqual([]);
  });

  it("lets an end, a move or a close that came before the restore win over it", async () => {
    const stored = [7, 8, 9, 10, 11].map((tabId) => ({
      tabId,
      page: PAGE,
      until: 5000,
      notice: FILLED,
    }));
    const { held, store } = memory(stored);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const drawn = new Map<number, BadgeCardNotice | undefined>();
    const notices = createCardNotices({
      store: { ...store, getValue: () => gate.then(() => store.getValue()) },
      badge: { card: (tabId, notice) => void drawn.set(tabId, notice) },
      now: () => 1000,
    });
    // An end of the notice, and an end of another kind only.
    notices.clear(7);
    notices.clear(8, (notice) => notice.kind === "failed");
    // Chrome replaced the tab, and closed another.
    notices.replaced(20, 9);
    notices.removed(10);
    release();
    await notices.restored;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(notices.get(7)).toBeUndefined();
    expect(drawn.has(7)).toBe(true);
    expect(drawn.get(7)).toBeUndefined();
    expect(notices.get(8)?.notice).toEqual(FILLED);
    expect(notices.get(9)).toBeUndefined();
    expect(notices.get(20)).toMatchObject({ tabId: 20, notice: FILLED });
    expect(drawn.get(20)).toMatchObject({ mark: "filled" });
    expect(notices.get(10)).toBeUndefined();
    expect(drawn.has(10)).toBe(false);
    expect(notices.get(11)).toBeDefined();
    // The store keeps only what is still shown, so a later restart draws nothing ended.
    const kept = (held.value as { tabId: number }[]).map((entry) => entry.tabId);
    expect(kept.toSorted((a, b) => a - b)).toEqual([8, 11, 20]);
  });

  it("ends a filled card's notice once its vault locks, and every one when unreadable", async () => {
    const run = setup();
    run.notices.show(7, PAGE, FILLED);
    run.notices.show(8, PAGE, { ...FILLED, connectionId: "work" });
    run.notices.show(9, PAGE, { kind: "failed", reason: "site-paused" });
    await run.notices.vaultsChanged(async () => new Set(["personal", "work"]));
    expect(run.notices.get(7)).toBeDefined();
    await run.notices.vaultsChanged(async () => new Set(["personal"]));
    expect(run.notices.get(8)).toBeUndefined();
    expect(run.drawn.get(8)).toBeUndefined();
    expect(run.notices.get(7)).toBeDefined();
    await run.notices.vaultsChanged(() => Promise.reject(new Error("unreadable")));
    expect(run.notices.get(7)).toBeUndefined();
    // A notice that names no card stays.
    expect(run.notices.get(9)).toBeDefined();
    await run.settle();
    expect(JSON.stringify(run.held.value)).not.toMatch(/Visa/u);
  });

  it("ends a stored filled card's notice of a vault that locked while the worker was stopped", async () => {
    const run = setup([{ tabId: 7, page: PAGE, until: 5000, notice: FILLED }], 3000);
    await run.notices.vaultsChanged(async () => new Set());
    expect(run.notices.get(7)).toBeUndefined();
    expect(run.drawn.get(7)).toBeUndefined();
  });
});
