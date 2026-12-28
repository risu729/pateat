// **Fill** from the popup (ADR 0035, amended 2026-11-17) after the worker restarted: the
// worker keeps the documents it admitted in memory only, so a verification page that
// announced before the restart is unknown to the popup's first offer afterwards.
import { describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LocalSettings, type LoginRecipe } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { pickFixture } = await import("./confirmation-pick-fixture");
const {
  harness,
  recipe,
  origin,
  otherItemId,
  confirmations,
  executes,
  cached,
  configure,
  settled,
  both,
  offers,
  press,
  clicks,
} = pickFixture(fake);
type H = ReturnType<typeof harness>;
const host = new URL(origin).hostname;
/** Only the first of the two items matches the page. */
const oneItem: typeof both = async (connection, url) => {
  const found = await both(connection, url);
  return { ...found, data: { ...found.data, candidates: found.data.candidates.slice(0, 1) } };
};

// The verification page's URL carries the page the site returns to afterwards.
const query = `?continue=${encodeURIComponent(`${origin}/my/security`)}`;

interface Page {
  /** The page's URL; `/confirm` with the return query by default. */
  url?: string;
  /** Its path as observed, which the recipe starts on. */
  path?: string;
  confirm?: LoginRecipe;
  /** The sender's tab, as for a private window. */
  tab?: { id: number; incognito: boolean };
  /** The items that match the page; two by default. */
  uris?: typeof both;
  /** How the page answers the restarted worker's reconnect; it announces by default. */
  answer?: (announce: () => Promise<unknown>) => Promise<unknown>;
}

/** A verification page announced in tab 1, then a worker that restarted since. */
async function restarted(settings: Partial<LocalSettings> = {}, page: Page = {}) {
  const url = page.url ?? `${origin}/confirm${query}`;
  const from = { documentId: "confirmation-document", url, ...(page.tab ? { tab: page.tab } : {}) };
  const set = (h: H) => {
    configure(h, page.confirm);
    fake.state.pageUrl = url;
    fake.state.tabStatus = "complete";
    fake.state.observedPath = page.path ?? "/confirm";
    return h;
  };
  const before = set(harness(settings, { uris: both }));
  await before.hello(from, false);
  fake.state.openTabs = [1];
  fake.state.reconnects = [];
  fake.state.messages = [];
  let after: H | undefined;
  const announce = () => after!.hello(from, false);
  fake.state.onReconnect = () => (page.answer ? page.answer(announce) : announce());
  after = set(harness(settings, { uris: page.uris ?? both }));
  return after;
}
const offered = {
  ok: true,
  targets: [
    expect.objectContaining({
      document: expect.objectContaining({ documentId: "confirmation-document" }),
      fill: true,
    }),
  ],
};
const waiting = { ok: true, targets: [], reason: "page-pending" };
const unknown = { ok: true, targets: [], reason: "no-document" };
/** The press fills once with the picked account and presses nothing. */
async function fills(h: H) {
  expect(await press(h, otherItemId)).toMatchObject({ ok: true });
  await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
  await settled(h);
  expect(clicks()).toEqual([]);
}

describe("the popup's Fill after a worker restart", () => {
  // Without a saved default the restarted worker does not ask the tab to announce, and the
  // offer asks its page; with one, the offer waits for the announcement the worker asked for.
  it.each<[string, Partial<LocalSettings>, { tabId: number; frameId?: number }]>([
    ["without a saved default for the site", { siteDefaults: [] }, { tabId: 1, frameId: 0 }],
    ["with a saved default for the site", {}, { tabId: 1 }],
  ])("offers it on a page that announced before %s", async (_name, settings, asked) => {
    const h = await restarted(settings);
    expect(await offers(h)).toMatchObject(offered);
    expect(fake.state.reconnects).toEqual([asked]);
    // The offer itself runs nothing on the page.
    expect(executes()).toEqual([]);
    await fills(h);
  });

  it("offers it on an unclear page and on a path with a redacted segment", async () => {
    const unclear = await restarted({ siteDefaults: [] }, { confirm: cached("unclear") });
    expect(await offers(unclear)).toMatchObject(offered);
    const tenant = "3f2b6c1e-8d4a-4b7e-9c0f-1a2b3c4d5e6f";
    const confirm = parseLoginRecipe({
      ...cached(),
      steps: cached().steps.map((step) => ({ ...step, path: "/[id]/confirm" })),
    });
    const h = await restarted(
      { siteDefaults: [] },
      { url: `${origin}/${tenant}/confirm${query}`, path: "/[id]/confirm", confirm },
    );
    expect(await offers(h)).toMatchObject(offered);
    expect(fake.state.reconnects).toEqual([{ tabId: 1, frameId: 0 }]);
  });

  it.each(["excluded", "private"] as const)("offers it on a page of a %s site", async (kind) => {
    const settings: Partial<LocalSettings> =
      kind === "excluded"
        ? {
            siteDefaults: [],
            excludedSites: [{ hostname: "login.example", includeSubdomains: false }],
          }
        : ({ siteDefaults: [], loginInPrivateWindows: undefined } as Partial<LocalSettings>);
    if (kind === "private") fake.state.incognito = new Set([1]);
    const h = await restarted(
      settings,
      kind === "private" ? { tab: { id: 1, incognito: true } } : {},
    );
    expect(await offers(h)).toMatchObject(offered);
    await fills(h);
  });

  it("sends one reconnect while another is in flight", async () => {
    // The page answers the restarted worker's own reconnect only once released.
    const release = Promise.withResolvers<void>();
    const h = await restarted(
      {},
      { answer: async (announce) => (await release.promise, announce()) },
    );
    const first = offers(h);
    await vi.waitFor(() => expect(fake.state.reconnects).toHaveLength(1));
    release.resolve();
    expect(await first).toMatchObject(offered);
    // Two offers at once without a saved default ask the page once.
    const next = await restarted({ siteDefaults: [] });
    const [one, two] = await Promise.all([offers(next), offers(next)]);
    expect(one).toMatchObject(offered);
    expect(two).toMatchObject(offered);
    expect(fake.state.reconnects).toEqual([{ tabId: 1, frameId: 0 }]);
  });

  const noScript = () =>
    Promise.reject(new Error("Could not establish connection. Receiving end does not exist."));

  // As one opened before the extension was reloaded or updated.
  it.each<[string, Partial<LocalSettings>]>([
    ["without", { siteDefaults: [] }],
    ["with", {}],
  ])("asks to reload a page without a content script, %s a site default", async (_, settings) => {
    const h = await restarted(settings, { answer: noScript });
    expect(await offers(h)).toMatchObject({ ok: true, targets: [], reason: "document-gone" });
  });

  // As when a redirect unloads the page that was asked, whose new page announces itself.
  it("waits for the next page when the asked one goes away before it answers", async () => {
    const h = await restarted(
      { siteDefaults: [] },
      {
        answer: () =>
          Promise.reject(new Error("The message channel closed before a response was received.")),
      },
    );
    expect(await offers(h)).toMatchObject(waiting);
  });

  it("says that Chrome gives no access to the site", async () => {
    const h = await restarted({ siteDefaults: [] }, { answer: noScript });
    fake.state.granted = false;
    expect(await offers(h)).toMatchObject({ ok: true, targets: [], reason: "no-site-access" });
    fake.state.granted = true;
  });

  // The restarted worker asks every frame of a site with a saved default, and a frame of the
  // same site may answer first. The top page's answer changes the frame's fingerprint, so
  // nothing is offered for a choice that the answer would undo.
  it("waits for the top page before it offers a frame that answered", async () => {
    const release = Promise.withResolvers<void>();
    let sent = 0;
    const h: H = await restarted(
      {},
      {
        answer: async (announce) => {
          sent += 1;
          if (sent === 1) return h.hello(frame, false);
          await release.promise;
          return announce();
        },
      },
    );
    const frame = {
      documentId: "framed",
      frameId: 3,
      url: `${origin}/confirm`,
      tab: { id: 1, incognito: false, url: `${origin}/confirm${query}` },
    };
    expect(await offers(h)).toEqual(waiting);
    // The frame's answer to the first request does not count as the top page's.
    expect(fake.state.reconnects).toEqual([{ tabId: 1 }, { tabId: 1, frameId: 0 }]);
    release.resolve();
    const next = await offers(h);
    expect(next.ok && next.targets.map(({ document }) => document.frameId)).toEqual([0, 3]);
    expect(next).not.toHaveProperty("reason");
  });

  // A reload, which a page without a content script needs, would end the frame's login.
  it("says first that a login runs in a frame of a page it does not know", async () => {
    const h = await restarted({}, { answer: noScript });
    h.recipes.routes.mockResolvedValue([parseLoginRecipe(recipe)]);
    h.recipes.recipe.mockResolvedValue(parseLoginRecipe(recipe));
    fake.state.onExecute = () => new Promise<never>(() => {});
    const tab = { id: 1, incognito: false, url: `${origin}/confirm${query}` };
    void h.hello({ documentId: "framed", frameId: 3, url: `${origin}/signin`, tab });
    await vi.waitFor(() => expect(executes()).toHaveLength(1));
    expect(await offers(h)).toMatchObject({ targets: [], reason: "login-running" });
    fake.state.onExecute = undefined;
  });

  it.each(["loading", "elsewhere"] as const)(
    "waits for a page without a content script yet (%s)",
    async (kind) => {
      const h = await restarted(
        { siteDefaults: [] },
        {
          answer: () => {
            if (kind === "loading") fake.state.tabStatus = "loading";
            else fake.state.pageUrl = `${origin}/elsewhere`;
            return noScript();
          },
        },
      );
      expect(await offers(h)).toMatchObject(waiting);
    },
  );

  // As one whose scripts keep it busy, or whose admission a vault update holds up.
  it.each<[string, Partial<LocalSettings>]>([
    ["without", { siteDefaults: [] }],
    ["with", {}],
  ])("offers it once a slow page answers, %s a site default", async (_, settings) => {
    const release = Promise.withResolvers<void>();
    const h = await restarted(settings, {
      answer: async (announce) => (await release.promise, announce()),
    });
    expect(await offers(h)).toMatchObject(waiting);
    // The page has still one request to answer.
    expect(await offers(h)).toMatchObject(waiting);
    expect(fake.state.reconnects).toHaveLength(1);
    release.resolve();
    expect(await offers(h)).toMatchObject(offered);
    expect(fake.state.reconnects).toHaveLength(1);
  });

  it("says no form was found on a page that answers without announcing", async () => {
    const h = await restarted({ siteDefaults: [] }, { answer: async () => ({ ok: false }) });
    expect(await offers(h)).toMatchObject(unknown);
  });

  // A page where the site is not paused is asked too, where `sign-in` is `fill` as where it
  // is `auto`, so a login or account choice the restarted worker lost is offered again
  // (ADR 0085 amendment of 2026-11-18, `sso-broker-first-visit.test.ts`).
  it.each([
    ["a page whose path has no verification recipe", { confirm: "fill" }, true],
    ["a verification page where confirm is off", { confirm: "off" }, false],
  ] as const)("asks %s, where sign-in is fill", async (_, permissions, withRecipe) => {
    const h = await restarted({
      siteDefaults: [],
      pagePermissionDefaults: { "sign-in": "fill", "personal-details": "fill", ...permissions },
    });
    if (withRecipe) {
      h.recipes.routes.mockResolvedValue([parseLoginRecipe(recipe)]);
      h.recipes.recipe.mockResolvedValue(parseLoginRecipe(recipe));
    }
    expect(await offers(h)).toMatchObject({ ok: true, targets: [expect.anything()] });
    expect(fake.state.reconnects).toEqual([{ tabId: 1, frameId: 0 }]);
  });

  // **Log in now** works on a paused site too (ADR 0088, amended 2026-12-28).
  it.each<[string, Partial<LocalSettings>, boolean]>([
    ["is paused", { excludedSites: [{ hostname: host, includeSubdomains: false }] }, false],
    ["is not an allowed site", { allowedSites: [], allowedSitesEnabled: true }, false],
    ["is not paused", {}, true],
  ])(
    "asks a page whose site %s, and a login starts by itself only on one not paused",
    async (_, paused, starts) => {
      // One account and a ready first step: enough for a login by itself.
      const h: H = await restarted(
        {
          siteDefaults: [],
          pagePermissionDefaults: { "sign-in": "auto", confirm: "off", "personal-details": "fill" },
          ...paused,
        },
        {
          url: `${origin}/signin`,
          path: "/signin",
          uris: oneItem,
          answer: () => h.hello({ documentId: "confirmation-document", url: `${origin}/signin` }),
        },
      );
      h.recipes.routes.mockResolvedValue([parseLoginRecipe(recipe)]);
      h.recipes.recipe.mockResolvedValue(parseLoginRecipe(recipe));
      const offer = await offers(h);
      expect(fake.state.reconnects).toEqual([{ tabId: 1, frameId: 0 }]);
      if (starts) return void (await vi.waitFor(() => expect(executes()).not.toEqual([])));
      expect(offer).toMatchObject({ ok: true, targets: [expect.anything()] });
      await settled(h);
      expect(executes()).toEqual([]);
    },
  );
});
