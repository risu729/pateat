import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginReport } from "../runtime/report";
import type { LiveUriMatcher } from "../../vault/site-candidates";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, connectionId, itemId, otherItemId, liveDefault, uriMatch, harness, setPause } =
  createRuntimeTestHarness(fake);

const goneId = "80000000-0000-4000-8000-00000000dead";
const popup = {
  id: "synthetic-extension",
  url: "chrome-extension://synthetic-extension/popup.html",
} as never;
const matches = (...ids: string[]) =>
  uriMatch({ candidates: ids.map((id) => ({ itemId: id, matches: [{ uriIndex: 0, match: 0 }] })) });

/** A page whose saved default names an item that is not in the open vault (#2345). */
function gone(
  ids: string[],
  live: NonNullable<Parameters<typeof harness>[1]> = {},
  lost: string = goneId,
) {
  const reports: LoginReport[] = [];
  const uris = vi.fn<LiveUriMatcher>(async () => ({ ok: true, data: matches(...ids) }));
  const h = harness(
    { siteDefaults: [liveDefault({ itemId: lost, itemName: "Gone item" })], bindings: [] },
    { allowedOrigins: [], uris, report: (entry) => reports.push(entry), ...live },
  );
  const get = () => h.login.handle({ version: 1, type: "login.choice.get", tabId: 1 }, popup);
  return { h, uris, reports, get };
}
const executes = () => fake.state.messages.filter((entry) => entry.type === "login.execute");
const attempts = () =>
  (fake.state.storage["pateat.login-attempts.v5"] ?? []) as {
    state: string;
    account: { itemId: string };
  }[];

describe("a saved default whose item is gone from the vault (ADR 0025, amended 2026-12-25)", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
    fake.state.replaced.length = 0;
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = undefined;
    fake.state.gone = new Set();
    fake.state.loaded = true;
    fake.state.openTabs = undefined;
    fake.state.onExecute = undefined;
    fake.state.executeReply = undefined;
    fake.state.awaited = { ok: true };
  });

  it("logs in with the one matching account and keeps the saved default", async () => {
    const { h, reports } = gone([itemId]);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(attempts()).toMatchObject([{ state: "authenticated", account: { itemId } }]),
    );
    await vi.waitFor(() =>
      expect(reports).toContainEqual({ type: "choice", tabId: 1, origin, outcome: "default-kept" }),
    );
    expect(reports).toContainEqual(
      expect.objectContaining({ type: "start", account: "match", itemId }),
    );
    // Another device's newer item looks the same from here, so only the person replaces it.
    expect(h.settings.settings.siteDefaults).toEqual([
      liveDefault({ itemId: goneId, itemName: "Gone item" }),
    ]);
  });

  it("asks in the popup among several, and the pick becomes the default", async () => {
    const { h, reports, get } = gone([itemId, otherItemId]);
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    expect(reports).toContainEqual(
      expect.objectContaining({
        type: "refused",
        reason: "account-ambiguous",
        detail: "default-item-gone",
      }),
    );
    expect(await get()).toMatchObject({
      ok: true,
      origin,
      candidates: [
        { connectionId, itemId },
        { connectionId, itemId: otherItemId },
      ],
    });
    fake.state.onReconnect = () => h.hello();
    expect(
      await h.login.handle(
        {
          version: 1,
          type: "login.choice.pick",
          tabId: 1,
          documentId: "synthetic-document",
          connectionId,
          itemId: otherItemId,
          makeDefault: true,
        },
        popup,
      ),
    ).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(h.settings.settings.siteDefaults).toMatchObject([{ origin, itemId: otherItemId }]),
    );
  });

  it.each([
    ["no item matches", []],
    ["several items match", [itemId, otherItemId]],
  ])("asks for a vault check when %s", async (_label, ids) => {
    const checkAfterMiss = vi.fn(async () => true);
    const vault = { refreshIfStale: vi.fn(), enter: async () => () => undefined, checkAfterMiss };
    const { h } = gone(ids, { vault });
    expect(await h.hello()).toEqual({
      ok: false,
      reason: ids.length ? "account-ambiguous" : "item-missing",
    });
    expect(checkAfterMiss).toHaveBeenCalledOnce();
    await vi.waitFor(() =>
      expect(fake.state.reconnects).toEqual([
        { tabId: 1, frameId: 0, documentId: "synthetic-document" },
      ]),
    );
    expect(executes()).toEqual([]);
  });

  it("treats an item in the trash as gone", async () => {
    const { h } = gone([otherItemId], { inactive: true }, itemId);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(attempts()).toMatchObject([{ account: { itemId: otherItemId } }]),
    );
  });

  it("uses no other account for an item this device cannot read", async () => {
    const { h, uris } = gone([itemId], { unreadable: [goneId] });
    expect(await h.hello()).toEqual({ ok: false, reason: "item-unreadable" });
    expect(uris).not.toHaveBeenCalled();
    expect(executes()).toEqual([]);
  });

  it("uses no other account before the first settings sync", async () => {
    const { h, uris } = gone([itemId], { settingsSyncPending: true });
    expect(await h.hello()).toEqual({ ok: false, reason: "vault-unavailable" });
    expect(uris).not.toHaveBeenCalled();
  });

  it("uses no other account in a managed browser", async () => {
    const { h } = gone([itemId], {
      agentAccounts: { named: async () => [], tell: async () => undefined },
    });
    expect(await h.hello()).toEqual({ ok: false, reason: "item-missing" });
    expect(executes()).toEqual([]);
  });

  it("lists only the accounts that are there on a paused site", async () => {
    fake.state.openTabs = [1];
    const { h, get } = gone([itemId]);
    await setPause(h, true);
    expect(await h.hello()).toMatchObject({ ok: false, reason: "paused" });
    expect(await get()).toMatchObject({
      ok: true,
      paused: true,
      candidates: [{ connectionId, itemId }],
    });
  });

  it("lists only the accounts that are there while the tab asks", async () => {
    fake.state.session["pateat.login-stopped-asks.v1"] = [{ tabId: 1, origin }];
    const { h, get } = gone([itemId, otherItemId]);
    expect(await h.hello()).toEqual({ ok: false, reason: "account-asked" });
    expect(await get()).toMatchObject({
      ok: true,
      candidates: [
        { connectionId, itemId },
        { connectionId, itemId: otherItemId },
      ],
    });
    expect(executes()).toEqual([]);
  });

  it("lists the others without filling one while the tab asks and the item is unreadable", async () => {
    fake.state.session["pateat.login-stopped-asks.v1"] = [{ tabId: 1, origin }];
    const { h, get } = gone([itemId], { unreadable: [goneId] });
    expect(await h.hello()).toEqual({ ok: false, reason: "account-asked" });
    expect(await get()).toMatchObject({ ok: true, candidates: [{ connectionId, itemId }] });
    expect(executes()).toEqual([]);
  });

  it.each([
    ["gone", "item-missing", []],
    ["unreadable", "item-unreadable", [goneId]],
  ])("says that the item is %s when the tab asks and nothing matches", async (_l, reason, ids) => {
    fake.state.session["pateat.login-stopped-asks.v1"] = [{ tabId: 1, origin }];
    const { h } = gone([], { unreadable: ids });
    expect(await h.hello()).toEqual({ ok: false, reason });
  });

  it("keeps the offered choice while the vault is locked", async () => {
    const { h, get } = gone([itemId, otherItemId]);
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    const handle = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const answer = await handle();
      if (!answer.ok) return answer;
      const {
        userId: lockedUserId,
        snapshotId: _snapshot,
        ...rest
      } = answer.catalog.connections[0]!;
      answer.catalog.connections[0] = { ...rest, lockedUserId, items: [], state: "locked" };
      return answer;
    });
    expect(await get()).toMatchObject({ ok: true });
    h.store.handle.mockImplementation(handle);
    expect(await get()).toMatchObject({ ok: true });
    // A default whose item is there decides the next login instead.
    h.settings.settings.siteDefaults = [liveDefault()];
    expect(await get()).toEqual({ ok: false, reason: "no-choice" });
  });

  it("uses the default again once a vault sync brings its item", async () => {
    const { h } = gone([itemId, otherItemId], {}, "80000000-0000-4000-8000-00000000beef");
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    const handle = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const answer = await handle();
      if (!answer.ok) return answer;
      const [connection] = answer.catalog.connections;
      connection!.items.push({
        ...connection!.items.find((entry) => entry.id === otherItemId)!,
        id: "80000000-0000-4000-8000-00000000beef",
        allowedOrigins: [origin],
      });
      return answer;
    });
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(attempts()).toMatchObject([
        { account: { itemId: "80000000-0000-4000-8000-00000000beef" } },
      ]),
    );
  });
});
