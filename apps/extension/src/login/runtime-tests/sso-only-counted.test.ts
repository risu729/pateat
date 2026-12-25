import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultSettings,
  type SettingsResponse,
  type VaultConnectionMetadata,
} from "@pateat/contracts";
import { setAccountPolicy } from "../../vault/__fixtures__/policy";
import type { LiveUriMatcher } from "../../vault/site-candidates";
import type { LiveDocument } from "../runtime/types";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
const io = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
  getItems: vi.fn(),
  setItems: vi.fn(),
}));
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.mock("wxt/utils/storage", () => ({ storage: io }));
const { createRuntimeState } = await import("../runtime/state");
const { frameKey } = await import("../runtime/steps");
const { choose } = await import("../runtime/choice-save");
const { createLoginBadge, memoryBadgeStorage } = await import("../badge");
const origin = "https://rp.example.test";
const userId = "c0000000-0000-4000-8000-000000000001";
const snapshotId = "b0000000-0000-4000-8000-000000000001";
const own = "a0000000-0000-4000-8000-000000000001";
const ssoOnly = "a0000000-0000-4000-8000-000000000002";
const connection: VaultConnectionMetadata = {
  id: "vault",
  label: "Synthetic vault",
  provider: "bitwarden",
  server: "cloud-us",
  userId,
  snapshotId,
  state: "ready",
  groups: [],
  items: [
    {
      id: own,
      label: "Site password",
      allowedOrigins: [],
      groupIds: [],
      fields: [{ id: "login.password", label: "Password", name: null, kind: "hidden" }],
    },
    {
      id: ssoOnly,
      label: "Site through a provider",
      allowedOrigins: [],
      groupIds: [],
      fields: [{ id: "custom.0", label: "SSO", name: "SSO", kind: "text" }],
    },
  ],
};

/** Both items match the page and neither is the saved default. */
function harness(sso: boolean, signIn: "auto" | "fill" = "auto", named: string[] = []) {
  const catalog = { connections: [connection] };
  const settings = createDefaultSettings(catalog);
  setAccountPolicy(settings, connection);
  settings.pagePermissionDefaults = {
    "sign-in": signIn,
    confirm: "fill",
    "personal-details": "fill",
  };
  const saved: Extract<SettingsResponse, { ok: true }> = {
    version: 1,
    ok: true,
    snapshot: { version: 1, revision: 3, settings },
    catalog,
  };
  const uris = vi.fn<LiveUriMatcher>(async () => ({
    ok: true,
    data: {
      connectionId: connection.id,
      userId,
      snapshotId,
      targetOrigin: origin,
      candidates: [own, ssoOnly].map((itemId) => ({
        itemId,
        matches: [{ uriIndex: 0, match: 0 }],
      })),
      unavailableUris: [],
      unavailableItemIds: [],
    },
  }));
  const rt = createRuntimeState(
    { handle: vi.fn(async () => structuredClone(saved)), update: vi.fn() },
    {
      fields: vi.fn(async () => "Synthetic value"),
      uris,
      badge: createLoginBadge({ setBadge: vi.fn(), storage: memoryBadgeStorage() }),
      agentAccounts: { named: async () => named, tell: async () => undefined },
      ...(sso ? { sso: { describe: vi.fn(), candidates: vi.fn(), validate: vi.fn() } } : {}),
    },
  );
  rt.vars.sessionLoaded = Promise.resolve();
  const live = (frameId = 0): LiveDocument => ({
    document: { origin, tabId: 7, frameId, documentId: "document-" + frameId },
    token: "token",
    url: origin + "/signin",
    path: "/signin",
    seenAt: Date.now(),
    timing: { since: Date.now(), serviceMs: 0, networkMs: 0, personMs: 0 },
  });
  return { rt, saved, live };
}
beforeEach(() => {
  io.getItem.mockReset().mockResolvedValue(null);
  io.setItem.mockReset().mockResolvedValue(undefined);
  io.getItems.mockReset().mockResolvedValue([]);
  io.setItems.mockReset().mockResolvedValue(undefined);
});

// A paused site offers every match before this count (ADR 0062), so it has no case here.
describe("an SSO-only item among a page's accounts (ADR 0026)", () => {
  it("counts where the SSO route can log in by itself, so the tab asks", async () => {
    const h = harness(true);
    expect(await choose(h.rt, h.saved, h.live())).toMatchObject({
      reason: "account-ambiguous",
    });
  });
  it.each([
    ["SSO off", () => harness(false), {}],
    ["a fill-only sign-in page", () => harness(true, "fill"), {}],
    ["a confirmation page", () => harness(true), { confirm: true }],
    ["a frame", () => harness(true), { frameId: 3 }],
  ] as const)(
    "is not counted on %s, where only the site's own item can log in",
    async (_name, make, page: { confirm?: boolean; frameId?: number }) => {
      const h = make();
      expect(
        await choose(
          h.rt,
          h.saved,
          h.live(page.frameId),
          undefined,
          false,
          false,
          undefined,
          page.confirm === true,
        ),
      ).toMatchObject({ connectionId: connection.id, itemId: own, source: "match" });
    },
  );

  it("is used once an agent names it, though the page's method was chosen for another", async () => {
    const h = harness(true, "auto", [ssoOnly]);
    const live = h.live();
    const { id: connectionId } = connection;
    h.rt.sso.native.set(7, {
      document: live.document,
      account: { origin, connectionId, itemId: own },
      chosen: { connectionId, itemId: own, saved: false, source: "named" },
      route: "password",
    });
    const chosen = { connectionId, itemId: ssoOnly, saved: false, source: "named" };
    expect(await choose(h.rt, h.saved, live)).toEqual(chosen);
  });
});

describe("a choice while the page is asked for its account (ADR 0028, 2026-12-25)", () => {
  const place = { targets: [], beside: [{ by: "id" as const, value: "password" }] };
  const { id: connectionId } = connection;
  afterEach(() => {
    fake.state.siteAccount = { ok: false };
    fake.state.onSiteAccount = undefined;
  });
  function asked(during?: (h: ReturnType<typeof harness>, live: LiveDocument) => void) {
    const h = harness(true);
    const live = h.live();
    h.rt.documents.set(frameKey(live.document), live);
    fake.state.siteAccount = { ok: true, index: 1 };
    fake.state.onSiteAccount = async () => during?.(h, live);
    return { h, chosen: choose(h.rt, h.saved, live, undefined, false, false, place) };
  }

  it("takes the item the page names", async () => {
    const { h, chosen } = asked();
    expect(await chosen).toMatchObject({ itemId: ssoOnly, source: "site-value" });
    expect(h.rt.picked.get(7)).toMatchObject({ itemId: ssoOnly, site: true });
  });

  it("keeps the account the person picked meanwhile", async () => {
    const { h, chosen } = asked(({ rt }, { document }) =>
      rt.picked.set(7, {
        tabId: 7,
        origin,
        documentId: document.documentId,
        connectionId,
        itemId: own,
        makeDefault: false,
        waitedMs: 0,
      }),
    );
    expect(await chosen).toMatchObject({ itemId: own, source: "pick" });
    expect(h.rt.picked.get(7)).toMatchObject({ itemId: own });
  });

  it("keeps nothing for a document that announced again or went", async () => {
    const { h, chosen } = asked(({ rt }, live) =>
      rt.documents.set(frameKey(live.document), { ...live }),
    );
    expect(await chosen).toMatchObject({ reason: "account-ambiguous" });
    expect(h.rt.picked.get(7)).toBeUndefined();
  });
});
