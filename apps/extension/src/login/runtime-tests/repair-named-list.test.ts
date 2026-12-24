import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import * as v from "valibot";
import { parseLoginRecipe } from "@pateat/contracts";
import { manualOfferResponseSchema } from "../manual-wire";
import { createRecipeRepairs } from "../repair";
import type { LoginReport } from "../runtime/report";
import type { LoginGeneration } from "../runtime/deps";

const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const {
  origin,
  connectionId,
  itemId,
  sender,
  target,
  startsOf,
  uriMatch,
  harness,
  setPause,
  realTime,
} = createRuntimeTestHarness(fake);
const popup = {
  id: "synthetic-extension",
  url: "chrome-extension://synthetic-extension/popup.html",
};

/**
 * A generated recipe's start page that shows a remembered account's name beside "Log in"
 * and "Use another account" in place of its form, as muse.ai's after a sign-out (#2048).
 */
describe("a start page that shows an account by name (ADR 0028 amendment of 2026-12-24)", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.observed = ["missing"];
    fake.state.observedPath = "/signin";
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.loaded = true;
    fake.state.extracted = {
      accounts: {
        ok: true,
        observation: {
          version: 1,
          origin,
          path: "/signin",
          language: "en",
          complete: true,
          candidates: [
            { id: "c1", role: "button", target: { by: "text", value: "Log in" }, label: "Log in" },
            { id: "c2", role: "button", target: other, label: other.value },
          ],
          accounts: ["[account]"],
          accountEntries: 0,
        },
      },
    };
  });

  const other = { by: "text" as const, value: "Use another account" };
  const names = ["Taro Yamada", "Log into the site"];
  const generated = parseLoginRecipe({
    version: 1,
    id: "gen-synthetic",
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["username", "password"],
    steps: [
      {
        kind: "fill",
        path: "/signin",
        fields: [
          { slot: "username", target: target("user") },
          { slot: "password", target: target("password") },
        ],
      },
      { kind: "click", path: "/signin", target: target("login"), purpose: "submit" },
    ],
    maxSubmissions: 1,
  });

  /** Keeps both tabs open for a second runtime, which drops the records of closed ones. */
  function keepTabs() {
    const query = fake.browser.tabs.query;
    fake.browser.tabs.query = async () => [{ id: 1 }, { id: 2 }] as never;
    onTestFinished(() => {
      fake.browser.tabs.query = query;
    });
  }

  function setup(recipe = generated) {
    const generate = vi.fn<LoginGeneration["generate"]>(async (_request, sent) => {
      sent?.();
      return { outcome: "abstained", reason: "ambiguous" } as const;
    });
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      { siteDefaults: [], bindings: [] },
      {
        allowedOrigins: [],
        uris: async () => ({ ok: true as const, data: uriMatch() }),
        username: true,
        custom: [],
        generation: {
          available: vi.fn<LoginGeneration["available"]>(async () => true),
          generate,
          generateEntry: vi.fn<LoginGeneration["generateEntry"]>(async () => ({
            outcome: "abstained" as const,
            reason: "ambiguous" as const,
          })),
          judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "unclear" }) as const),
          slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
        },
        repairs: createRecipeRepairs({
          read: async () => fake.state.storage["repairs"],
          write: async (value) => {
            fake.state.storage["repairs"] = value;
          },
        }),
        report,
      },
    );
    h.recipes.recipe.mockResolvedValue(recipe);
    h.recipes.starts.mockResolvedValue(startsOf([generated.steps[0]!]));
    const card = (documentId: string, shown: Record<string, unknown> = { names }) =>
      h.login.handle(
        {
          version: 1,
          type: "login.document.ready",
          token: "synthetic-token",
          shown: {
            path: "/signin",
            miss: { missing: [target("user"), target("password")], status: 200 },
            accounts: true,
            ...shown,
          },
        },
        sender({ documentId }),
      );
    const repairLog = () =>
      report.mock.calls.map(([entry]) => entry).filter((entry) => entry.type === "repair");
    return { h, generate, card, repairLog };
  }

  /** The popup's **Log in now** on the page; `again` is what the page then announces. */
  function manual(h: ReturnType<typeof setup>["h"], again: () => Promise<unknown>) {
    const offer = async () =>
      v.parse(
        manualOfferResponseSchema,
        await h.login.handle({ version: 1, type: "login.manual.get", tabId: 1 }, popup),
      );
    const start = async () => {
      const offered = await offer();
      if (!offered.ok || !offered.targets[0]) throw new Error("No offered page");
      // The page announces again and, after its step wait, reports what it shows again.
      fake.state.onReconnect = again;
      return h.login.handle(
        {
          version: 1,
          type: "login.manual.start",
          requestId: "manual-request",
          document: offered.targets[0].document,
          scope: offered.targets[0].scope,
          connectionId,
          itemId,
        },
        popup,
      );
    };
    return { offer, start };
  }

  it("is sent once as a list for repair, with every shown name to hide", async () => {
    const { generate, card, repairLog } = setup();
    await card("card");
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    const [request] = generate.mock.calls[0]!;
    expect(request).toMatchObject({
      observation: { accounts: ["[account]"] },
      slots: [],
      repair: { recipeId: generated.id, revision: 1 },
    });
    expect(JSON.stringify(request)).not.toContain("Taro");
    expect(
      fake.state.messages.filter((entry) => entry.type === "login.extract").at(-1),
    ).toMatchObject({ page: "accounts", names });
    // The answer spends the recipe's repair of the day.
    await vi.waitFor(() =>
      expect(fake.state.storage["repairs"]).toMatchObject({
        recipes: [{ recipeId: generated.id, held: expect.any(Number) }],
      }),
    );
    await card("reloaded");
    await vi.waitFor(() => expect(repairLog()).toHaveLength(2));
    expect(repairLog().map((entry) => "reason" in entry && entry.reason)).toEqual([false, "held"]);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("is not sent where a signed-in marker the recipe learned shows", async () => {
    const { generate, card, repairLog } = setup({
      ...generated,
      revision: 2,
      completion: [{ target: target("sign-out") }],
    });
    fake.state.observed = ["unique"];
    await card("signed-in");
    await vi.waitFor(() => expect(repairLog()).toHaveLength(1));
    expect(repairLog()[0]).toMatchObject({ outcome: "skipped", reason: "signed-in" });
    expect(generate).not.toHaveBeenCalled();
  });

  it("is not sent on a paused site (ADR 0062)", async () => {
    const { h, generate, card, repairLog } = setup();
    expect(await setPause(h, true)).toMatchObject({ ok: true });
    await card("paused");
    await vi.waitFor(() => expect(repairLog()).toHaveLength(1));
    expect(repairLog()[0]).toMatchObject({ outcome: "skipped", reason: "paused" });
    expect(generate).not.toHaveBeenCalled();
  });

  it("is not sent within an hour of another tab's login, unlike a list by email", async () => {
    fake.state.tabUrls[2] = fake.state.pageUrl;
    fake.state.observed = ["unique", "missing"];
    const login = harness();
    expect(await login.hello({ tab: { id: 2 }, documentId: "tab-2" })).toEqual({ ok: true });
    const records = () =>
      fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[];
    await vi.waitFor(() =>
      expect(records()).toMatchObject([{ state: "authenticated", document: { tabId: 2 } }]),
    );
    keepTabs();
    fake.state.observed = ["missing"];
    const { generate, card, repairLog } = setup();
    await card("named");
    await vi.waitFor(() => expect(repairLog()).toHaveLength(1));
    expect(repairLog()[0]).toMatchObject({ outcome: "skipped", reason: "signed-in-elsewhere" });
    expect(generate).not.toHaveBeenCalled();
    await card("by-email", {});
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
  });

  it("is sent as the list on Log in now, also on a paused site, and the request ends with the answer", async () => {
    realTime();
    const { h, generate, card } = setup();
    expect(await setPause(h, true)).toMatchObject({ ok: true });
    const answer = Promise.withResolvers<Awaited<ReturnType<LoginGeneration["generate"]>>>();
    generate.mockImplementation(async (_request, sent) => {
      sent?.();
      return await answer.promise;
    });
    await card("card");
    expect(generate).not.toHaveBeenCalled();
    const { offer, start } = manual(h, () => card("card"));
    expect(await start()).toMatchObject({ ok: true, state: "generating" });
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    const [request] = generate.mock.calls[0]!;
    expect(request).toMatchObject({
      observation: { accounts: ["[account]"] },
      slots: [],
      repair: { recipeId: generated.id, revision: 1 },
    });
    expect(JSON.stringify(request)).not.toContain("Taro");
    expect(
      fake.state.messages.filter((entry) => entry.type === "login.extract").at(-1),
    ).toMatchObject({ page: "accounts", names });
    answer.resolve({ outcome: "abstained", reason: "ambiguous" });
    await vi.waitFor(async () =>
      expect(await offer()).toMatchObject({
        status: { requestId: "manual-request", state: "blocked", reason: "ambiguous" },
      }),
    );
    // Nothing on the card is pressed without a stored list.
    expect(fake.state.messages.filter((entry) => entry.type === "login.execute")).toEqual([]);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("is not sent on Log in now where a signed-in marker the recipe learned shows", async () => {
    realTime();
    const { h, generate, card } = setup({
      ...generated,
      revision: 2,
      completion: [{ target: target("sign-out") }],
    });
    fake.state.observed = ["unique"];
    await card("card");
    const { offer, start } = manual(h, () => card("card"));
    await start();
    await vi.waitFor(async () =>
      expect(await offer()).toMatchObject({
        status: { requestId: "manual-request", state: "blocked", reason: "not-a-login-page" },
      }),
    );
    expect(generate).not.toHaveBeenCalled();
  });

  it("is sent as a list on Log in now also when it lists accounts by email", async () => {
    realTime();
    const { h, generate, card } = setup();
    expect(await setPause(h, true)).toMatchObject({ ok: true });
    // Reported by email only once asked, as the page's own report would send it already.
    await card("card");
    const { start } = manual(h, () => card("card", {}));
    await start();
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    expect(
      fake.state.messages.filter((entry) => entry.type === "login.extract").at(-1),
    ).toMatchObject({ page: "accounts" });
  });

  describe("in the tab that signed in", () => {
    /** Signs in at the form in tab 1, then shows pages after it with the record kept. */
    async function signedIn(recipe = generated) {
      fake.state.observed = ["unique", "missing"];
      const login = harness();
      expect(await login.hello({ documentId: "form" })).toEqual({ ok: true });
      const records = () =>
        fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[];
      await vi.waitFor(() => expect(records()).toMatchObject([{ state: "authenticated" }]));
      keepTabs();
      fake.state.observed = ["missing"];
      return { ...setup(recipe), records };
    }

    it("is sent once, and the login's record stays", async () => {
      const { generate, card, repairLog, records } = await signedIn();
      expect(await card("card")).toMatchObject({ ok: false, reason: "logged-in" });
      await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
      expect(generate.mock.calls[0]![0]).toMatchObject({
        observation: { accounts: ["[account]"] },
        repair: { recipeId: generated.id, revision: 1 },
      });
      await vi.waitFor(() =>
        expect(fake.state.storage["repairs"]).toMatchObject({
          recipes: [{ held: expect.any(Number) }],
        }),
      );
      expect(records()).toMatchObject([{ state: "authenticated" }]);
      expect(await card("reloaded")).toMatchObject({ ok: false, reason: "logged-in" });
      await vi.waitFor(() => expect(repairLog()).toHaveLength(2));
      expect(repairLog().at(-1)).toMatchObject({ outcome: "skipped", reason: "held" });
      expect(generate).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["on a paused site", "paused", generated],
      [
        "where a learned signed-in marker shows",
        "signed-in",
        { ...generated, revision: 2, completion: [{ target: target("sign-out") }] },
      ],
    ])("is not sent %s", async (_, reason, recipe) => {
      const { h, generate, card, repairLog } = await signedIn(recipe);
      if (reason === "paused") expect(await setPause(h, true)).toMatchObject({ ok: true });
      else fake.state.observed = ["unique"];
      expect(await card("card")).toMatchObject({ ok: false, reason: "logged-in" });
      await vi.waitFor(() => expect(repairLog()).toHaveLength(1));
      expect(repairLog()[0]).toMatchObject({ outcome: "skipped", reason });
      expect(generate).not.toHaveBeenCalled();
    });

    it("is sent from the document the login ended in too, after a sign-out in place", async () => {
      const { generate, card } = await signedIn();
      expect(await card("form")).toMatchObject({ ok: false, reason: "logged-in" });
      await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    });

    it("is not sent as a list by email there", async () => {
      const { generate, card, repairLog } = await signedIn();
      expect(await card("card", {})).toMatchObject({ ok: false, reason: "logged-in" });
      expect(repairLog()).toEqual([]);
      expect(generate).not.toHaveBeenCalled();
    });
  });
});
