import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../i18n";
import { createLoginBadge, memoryBadgeStorage, type BadgeDetails } from "./badge";
import { CODE_WAIT_TEXT, LINK_OFFER_TEXT } from "./badge-code-wait";
import type { LoginReport } from "./runtime/report";

vi.mock("wxt/browser", () => ({ browser: {} }));

// The badge of a tab whose login waits for a code sent to the person (ADR 0092, delivery
// 7), and where it stands among the badge's other states.
const tabId = 7;
const origin = "https://login.example";
const WAITING = { text: CODE_WAIT_TEXT, color: "#0369a1", textColor: "#ffffff" };

function harness(storage = memoryBadgeStorage()) {
  const calls: BadgeDetails[] = [];
  const badge = createLoginBadge({
    setBadge: async (details) => {
      calls.push(details);
    },
    storage,
    now: () => Date.now(),
    t: i18n.getFixedT("en"),
  });
  const view = (id = tabId) =>
    calls
      .filter((call) => call.tabId === id)
      .reduce<Omit<BadgeDetails, "tabId">>((all, { tabId: _tab, ...fields }) => {
        const next = { ...all };
        for (const [key, value] of Object.entries(fields))
          if (value !== undefined) Object.assign(next, { [key]: value });
        return next;
      }, {});
  const flush = () => vi.advanceTimersByTimeAsync(0);
  return { badge, view, flush, storage };
}
const failed: LoginReport = {
  type: "attempt",
  tabId,
  origin,
  recipeId: "recipe",
  recipeRevision: 1,
  route: "password",
  state: "blocked",
  outcome: "timeout",
  stepIndex: 0,
  stepCount: 2,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-11T06:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a code wait on the badge", () => {
  it("shows an envelope titled with the channel and the wait's end", async () => {
    const h = harness();
    h.badge.codeWait(tabId, { channel: "email", expires: Date.now() + 10 * 60_000 });
    await h.flush();
    expect(h.view()).toMatchObject(WAITING);
    expect(h.view().title).toMatch(
      /^Pateat: waiting for the code sent by email, until \d\d:\d\d\. Click to stop waiting\.$/u,
    );
    h.badge.codeWait(tabId, { channel: "any", expires: Date.now() + 10 * 60_000 });
    await h.flush();
    expect(h.view().title).toContain("sent by email or SMS");
    h.badge.codeWait(tabId, undefined);
    await h.flush();
    expect(h.view()).toMatchObject({ text: "", title: "Pateat" });
  });

  it("names a sign-in link, or a code or link, by the wait's kind (ADR 0092, delivery 8)", async () => {
    const h = harness();
    h.badge.codeWait(tabId, { channel: "email", kind: "link", expires: Date.now() + 10 * 60_000 });
    await h.flush();
    expect(h.view()).toMatchObject(WAITING);
    expect(h.view().title).toMatch(
      /^Pateat: waiting for the sign-in link sent by email, until \d\d:\d\d\. Click to stop waiting\.$/u,
    );
    h.badge.codeWait(tabId, { channel: "any", kind: "any", expires: Date.now() + 10 * 60_000 });
    await h.flush();
    expect(h.view().title).toContain("waiting for the code or sign-in link sent to you");
  });

  it("asks about a link from another domain, naming its sender (ADR 0092, 2026-12-24)", async () => {
    const h = harness();
    const wait = {
      channel: "email",
      kind: "link",
      expires: Date.now() + 10 * 60_000,
    } as const;
    h.badge.codeWait(tabId, wait);
    h.badge.codeWait(tabId, {
      ...wait,
      offer: { host: "app.login.example", sender: "mail.sender.example" },
    });
    await h.flush();
    // The amber of what waits for the person, as an account choice.
    expect(h.view()).toEqual({
      text: LINK_OFFER_TEXT,
      color: "#8a5a00",
      textColor: "#ffffff",
      title:
        "Pateat: a sign-in link for app.login.example arrived from mail.sender.example. Click to choose whether to open it.",
    });
    // Withdrawn, the wait shows as before.
    h.badge.codeWait(tabId, wait);
    await h.flush();
    expect(h.view()).toMatchObject(WAITING);
  });

  it("asks about a code of a page that may move money once it came (ADR 0035, 2026-12-25)", async () => {
    const h = harness();
    const wait = { channel: "any", expires: Date.now() + 10 * 60_000 } as const;
    h.badge.codeWait(tabId, { ...wait, fill: {} });
    await h.flush();
    expect(h.view()).toMatchObject(WAITING);
    h.badge.codeWait(tabId, { ...wait, fill: { arrived: true } });
    await h.flush();
    expect(h.view()).toMatchObject({
      text: LINK_OFFER_TEXT,
      color: "#8a5a00",
      title:
        "Pateat: a code arrived for a page that may move money. Click to choose whether to fill it in.",
    });
  });

  it("stands below a waiting choice and a spin, and over a pause and a result", async () => {
    const h = harness();
    h.badge.observe(failed);
    h.badge.paused(tabId, { rule: true });
    h.badge.codeWait(tabId, { channel: "sms", expires: Date.now() + 10 * 60_000 });
    await h.flush();
    expect(h.view()).toMatchObject(WAITING);
    const stop = h.badge.spin(tabId);
    await h.flush();
    expect(h.view().color).toBe("#4f46e5");
    stop();
    h.badge.choice(tabId, { count: 2 });
    await h.flush();
    expect(h.view()).toMatchObject({ text: "2", color: "#8a5a00" });
    h.badge.choice(tabId, undefined);
    await h.flush();
    expect(h.view()).toMatchObject(WAITING);
    // Once the wait ends, the pause shows again, then the failure under it.
    h.badge.codeWait(tabId, undefined);
    await h.flush();
    expect(h.view()).toMatchObject({ text: "II" });
    h.badge.paused(tabId, undefined);
    await h.flush();
    expect(h.view()).toMatchObject({ text: "!", color: "#b91c1c" });
  });

  it("goes by itself at the wait's end", async () => {
    const h = harness();
    h.badge.codeWait(tabId, { channel: "email", expires: Date.now() + 60_000 });
    await h.flush();
    expect(h.view()).toMatchObject(WAITING);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.view()).toMatchObject({ text: "" });
  });

  it("moves with a replaced tab and goes with a closed one", async () => {
    const h = harness();
    h.badge.codeWait(tabId, { channel: "email", expires: Date.now() + 60_000 });
    h.badge.replaced(8, tabId);
    await h.flush();
    expect(h.view(8)).toMatchObject(WAITING);
    h.badge.removed(8);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.view(8)).toMatchObject(WAITING);
  });

  it("is drawn again, without the wait, by a restarted worker", async () => {
    const storage = memoryBadgeStorage();
    const first = harness(storage);
    first.badge.codeWait(tabId, { channel: "email", expires: Date.now() + 60_000 });
    await first.flush();
    expect(await storage.getValue()).toMatchObject({ busy: [tabId] });
    // The restarted worker holds no wait, so the envelope Chrome kept is cleared.
    const second = harness(storage);
    await second.badge.restore();
    await second.flush();
    expect(second.view()).toMatchObject({ text: "", title: "Pateat" });
  });
});
