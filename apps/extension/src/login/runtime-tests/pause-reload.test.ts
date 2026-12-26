// A timed pause across the extension's reload and a browser start, through the runtime and
// its own storage (ADR 0062 amendment of 2026-12-26).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLoginBadge, memoryBadgeStorage, setActionBadge } from "../badge";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, harness, setPause } = createRuntimeTestHarness(fake);

describe("a timed pause that outlives its worker", () => {
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.messages = [];
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.tabUrls = {};
    fake.state.openTabs = undefined;
  });
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
    fake.state.replaced.length = 0;
    fake.state.startup.length = 0;
  });
  const start = () =>
    harness(
      {},
      { badge: createLoginBadge({ setBadge: setActionBadge, storage: memoryBadgeStorage() }) },
    );

  it("survives the extension's reload, which clears the session storage", async () => {
    const first = start();
    await setPause(first, true);
    fake.state.session = {};
    const reloaded = start();
    expect(await reloaded.hello()).toEqual({ ok: false, reason: "paused" });
    expect(fake.state.session["pateat.login-pauses.v1"]).toMatchObject([
      { site: "login.example", length: expect.any(String) },
    ]);
  });
  it("ends when the browser starts, also for a tab refused before Chrome says so", async () => {
    const first = start();
    await setPause(first, true);
    fake.state.session = {};
    fake.state.startup.length = 0;
    fake.state.openTabs = [1, 2];
    fake.state.tabUrls[2] = fake.state.pageUrl;
    const started = start();
    expect(await started.hello()).toEqual({ ok: false, reason: "paused" });
    await vi.waitFor(() => expect(fake.state.badges[2]?.text).toBe("II"));
    fake.state.reconnects = [];
    for (const listener of fake.state.startup) listener();
    await vi.waitFor(() =>
      expect(fake.state.reconnects).toMatchObject([{ tabId: 1 }, { tabId: 2 }]),
    );
    // The choice offered because of the pause is gone with it.
    expect(fake.state.badges[1]?.text).toBe("");
    await vi.waitFor(() => expect(fake.state.badges[2]?.text).toBe(""));
    expect(await started.hello({ documentId: "announced-again" })).toEqual({ ok: true });
  });

  it("has a frame of the site in another site's page announce again too", async () => {
    await setPause(start(), true);
    fake.state.session = {};
    fake.state.startup.length = 0;
    const top = "https://portal.example/account";
    fake.state.openTabs = [2];
    fake.state.tabUrls[2] = top;
    const frame = { frameId: 3, documentId: "frame", tab: { id: 2, url: top, incognito: false } };
    const started = start();
    expect(await started.hello(frame)).toMatchObject({ ok: false });
    for (const listener of fake.state.startup) listener();
    await vi.waitFor(() => expect(fake.state.reconnects).toMatchObject([{ tabId: 2 }]));
  });
});
