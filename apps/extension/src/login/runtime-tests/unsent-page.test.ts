import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, recipe, startsOf, uriMatch, harness, shownHello } = createRuntimeTestHarness(fake);

/** ADR 0066 amendment of 2026-12-30: a sign-in form on a path without a recipe. */
describe("why a page without a recipe on its path was not sent", () => {
  const url = `${origin}/servlet/login`;
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = url;
    fake.state.observedPath = "/servlet/login";
  });
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  const start = (available: LoginGeneration["available"] = async () => true) => {
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      {},
      {
        allowedOrigins: [],
        uris: async () => ({ ok: true, data: uriMatch({ candidates: [] }) }),
        generation: { available, generate: vi.fn() } as unknown as LoginGeneration,
        report,
      },
    );
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.starts.mockResolvedValue(startsOf([recipe.steps[0]!]));
    const lines = () =>
      report.mock.calls.flatMap(([entry]) => (entry.type === "refused" ? [entry] : []));
    return { h, lines };
  };
  const line = (unsent: string) => ({
    type: "refused",
    tabId: 1,
    origin,
    reason: "not-started",
    detail: "no-recipe-on-path",
    unsent,
  });

  it("names the reason its announcement was skipped for, with its detail", async () => {
    const { h, lines } = start();
    await h.signIn();
    expect(lines()).toEqual([]);
    await shownHello(h);
    expect(lines()).toEqual([line("no-vault-match:no-item")]);
  });

  it("says that a page which may be sent offered nothing", async () => {
    const { h, lines } = start();
    await shownHello(h);
    expect(lines()).toEqual([line("nothing-offered")]);
  });

  it("names a hold of the page", async () => {
    const { h, lines } = start(async () => "not-connected");
    await shownHello(h);
    expect(lines()).toEqual([line("not-connected")]);
  });

  it("says when whether the page may be sent could not be read", async () => {
    const { h, lines } = start(() => Promise.reject(new Error("synthetic")));
    await shownHello(h);
    expect(lines()).toEqual([line("no-offer")]);
  });

  it.each<[string, (h: ReturnType<typeof start>["h"]) => void]>([
    ["recipes-unread", (h) => h.recipes.entries.mockRejectedValue(new Error("synthetic"))],
    [
      "path-start",
      (h) =>
        h.recipes.starts.mockResolvedValue([
          { ...startsOf([recipe.steps[0]!])[0]!, path: "/servlet/login" },
          ...startsOf([recipe.steps[0]!]),
        ]),
    ],
    ["recipes-unread", (h) => h.recipes.routes.mockRejectedValue(new Error("synthetic"))],
  ])("says %s of a page that is never offered, before an older reason", async (why, change) => {
    const { h, lines } = start();
    await h.signIn();
    change(h);
    await shownHello(h);
    expect(lines()).toEqual([line(why)]);
  });
});
