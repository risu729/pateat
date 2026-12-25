import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveUriMatcher } from "../../vault/site-candidates";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { itemId, otherItemId, uriMatch, harness, startsOf } = createRuntimeTestHarness(fake);

const popup = {
  id: "synthetic-extension",
  url: "chrome-extension://synthetic-extension/popup.html",
} as never;
const candidates = [itemId, otherItemId].map((id) => ({
  itemId: id,
  matches: [{ uriIndex: 0, match: 0 as const }],
}));

/** Two items match the page, neither is the site's default, and SSO is on (ADR 0085). */
function setup(options: { ssoField: boolean; recipe: boolean }) {
  const h = harness(
    { siteDefaults: [], bindings: [] },
    {
      allowedOrigins: [],
      uris: vi.fn<LiveUriMatcher>(async () => ({ ok: true, data: uriMatch({ candidates }) })),
      username: true,
      otherUsername: true,
      custom: options.ssoField ? [{ name: "SSO", kind: "text" }] : [],
      sso: { describe: vi.fn(), candidates: vi.fn(), validate: vi.fn() },
    },
  );
  if (!options.recipe) {
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.starts.mockResolvedValue(startsOf([]));
  }
  const recipes = h.recipes as typeof h.recipes & Record<string, unknown>;
  recipes["sso"] = vi.fn(async () => []);
  return {
    ...h,
    choice: () => h.login.handle({ version: 1, type: "login.choice.get", tabId: 1 }, popup),
  };
}

afterEach(() => {
  for (const listener of fake.state.removed.splice(0)) listener(1);
});
beforeEach(() => {
  fake.state.storage = {};
  fake.state.session = {};
  fake.state.badges = {};
  fake.state.messages = [];
  fake.state.granted = true;
  fake.state.pageUrl = "https://login.example/signin";
  fake.state.tabUrls = {};
  fake.state.extracted = {};
});

// A pick among items without an SSO method started nothing on Agoda's page, which had no
// recipe, and the popup said it could not log in (#2337).
describe("the account choice before a page's SSO methods (ADR 0085)", () => {
  it("is not offered on a page without a recipe when no item has an SSO method", async () => {
    const h = setup({ ssoField: false, recipe: false });
    await h.hello({}, false);
    expect(await h.choice()).toEqual({ ok: false, reason: "no-choice" });
  });

  it("is offered there when an item has one, which signs in without a recipe", async () => {
    const h = setup({ ssoField: true, recipe: false });
    await h.hello({}, false);
    expect(await h.choice()).toMatchObject({
      ok: true,
      candidates: [{ itemId }, { itemId: otherItemId }],
    });
  });

  it("is not offered in a frame, where SSO never starts", async () => {
    const h = setup({ ssoField: true, recipe: false });
    const page = "https://login.example/account";
    fake.state.tabUrls[1] = page;
    await h.hello({ frameId: 3, documentId: "frame-one", tab: { id: 1, url: page } }, false);
    expect(await h.choice()).toEqual({ ok: false, reason: "no-choice" });
  });

  it("is offered on a page with a recipe, whose login the pick starts", async () => {
    const h = setup({ ssoField: false, recipe: true });
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    expect(await h.choice()).toMatchObject({
      ok: true,
      candidates: [{ itemId }, { itemId: otherItemId }],
    });
  });
});
