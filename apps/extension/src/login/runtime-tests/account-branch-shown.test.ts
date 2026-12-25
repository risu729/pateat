import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseLoginRecipe,
  type LoginChooserRecipe,
  type LoginHandler,
  type LoginStep,
} from "@pateat/contracts";
import type { LoginPauses } from "../pause";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const {
  origin,
  connectionId,
  itemId,
  otherItemId,
  target,
  uriMatch,
  harness,
  liveDefault,
  liveItemPolicy,
} = createRuntimeTestHarness(fake);

const id = "gen-synthetic-chooser";
const other = { by: "text" as const, value: "Use another account" };
const press = (value: string, purpose: "advance" | "submit"): LoginStep => ({
  kind: "click",
  path: "/signin",
  target: target(value),
  purpose,
});
const fill = (slot: string, value: string): LoginStep => ({
  kind: "fill",
  path: "/signin",
  fields: [{ slot, target: target(value) }],
  effect: "prepare",
});
const branch = (slot: string, ...steps: LoginStep[]) =>
  parseLoginRecipe({
    version: 1,
    id,
    revision: 1,
    origin,
    layout: "1000",
    pageKind: "sign-in",
    slots: [slot],
    steps,
    maxSubmissions: 1,
  });
const afterAccount = branch("password", fill("password", "password"), press("login", "submit"));
const afterOther = branch("username", fill("username", "email"), press("next", "advance"));
/** As Microsoft's list of accounts: its button, and the page after each of its clicks. */
const listed: LoginChooserRecipe = {
  version: 1,
  id,
  revision: 1,
  origin,
  layout: "1000",
  chooser: { path: "/signin", other, afterAccount, afterOther },
};

describe("the page after a list's account shown without the list (ADR 0028)", () => {
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.chosen = { ok: true, click: "entry" };
    fake.state.siteAccount = { ok: true, index: 1 };
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fake.state.siteAccount = { ok: false };
    fake.state.awaitReply = undefined;
    fake.state.present = undefined;
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  const sent = (type: string) => fake.state.messages.filter((entry) => entry.type === type);
  const attempts = () => fake.state.storage["pateat.login-attempts.v5"];
  const executed = () =>
    sent("login.execute").map((entry) => {
      const { step } = (entry as unknown as { operation: { step: LoginStep } }).operation;
      if (step.kind === "fill") return step.fields.map((field) => field.target.value).join();
      return step.kind === "click" ? step.target.value : step.kind;
    });
  /** Shows `elements`, and the list where `list` is set. */
  const shows = (elements: string[], list = false) => {
    const shown = new Set(elements);
    fake.state.present = shown;
    fake.state.awaitReply = (readiness) => {
      const { targets, accounts } = readiness as unknown as {
        targets: { value: string }[];
        accounts?: true;
      };
      return { ok: accounts ? list : targets.every(({ value }) => shown.has(value)) };
    };
  };
  function page(
    settings: Parameters<typeof harness>[0] = {},
    items = [itemId, otherItemId],
    live: Parameters<typeof harness>[1] = {},
  ) {
    const reports: LoginReport[] = [];
    const h = harness(
      { siteDefaults: [], bindings: [], ...settings },
      {
        allowedOrigins: [],
        username: true,
        otherUsername: true,
        report: (entry) => reports.push(entry),
        uris: async () => ({
          ok: true,
          data: uriMatch({
            candidates: items.map((item) => ({
              itemId: item,
              matches: [{ uriIndex: 0, match: 0 as const }],
            })),
          }),
        }),
        ...live,
      },
    );
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.chooser.mockResolvedValue(listed);
    h.recipes.starts.mockResolvedValue([
      {
        path: "/signin",
        steps: [afterOther.steps[0]!],
        alone: [afterAccount.steps[0]!],
        list: [other],
      },
    ]);
    return { h, start: () => reports.find((entry) => entry.type === "start") };
  }

  it("logs in with the account the page names, without a click on the list", async () => {
    shows(["password", "login"]);
    const { h, start } = page();
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toEqual(["password", "login"]));
    expect(sent("login.site.account")).toEqual([
      expect.objectContaining({ targets: [], beside: [target("password")] }),
    ]);
    expect(sent("login.choose")).toEqual([]);
    expect(attempts()).toMatchObject([
      { account: { itemId: otherItemId }, chooser: { click: "account-shown" }, layout: "1000" },
    ]);
    expect(start()).toMatchObject({ click: "account-shown", account: "site-value" });
  });

  it("asks where several accounts match and the page names none", async () => {
    fake.state.siteAccount = { ok: false, spent: true };
    shows(["password", "login"]);
    expect(await page().h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    expect(attempts()).toBeUndefined();
  });

  it.each([
    ["the saved default", { siteDefaults: [liveDefault()] }, [itemId, otherItemId]],
    ["the only account", {}, [itemId]],
  ])("logs in with %s", async (_name, settings, items) => {
    shows(["password", "login"]);
    expect(await page(settings, items).h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toEqual(["password", "login"]));
    expect(attempts()).toMatchObject([
      { account: { itemId }, chooser: { click: "account-shown" } },
    ]);
  });

  it("clicks on the list while it shows", async () => {
    shows(["password", "login"], true);
    await page({}, [itemId]).h.hello();
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ chooser: { click: "entry" } }]));
  });

  it("starts on the other branch where the page asks for the account", async () => {
    shows(["email", "next", "password"]);
    await page({}, [itemId]).h.hello();
    await vi.waitFor(() =>
      expect(attempts()).toMatchObject([{ chooser: { click: "other-shown" } }]),
    );
  });

  it.each([
    ["at once for an item with a passkey", false, "key"],
    ["not before the click on a list that shows", true, "[account]"],
  ])("presses the passkey button %s", async (_name, list, first) => {
    const button: LoginHandler = { kind: "passkey", path: "/signin", target: target("key") };
    const passkeys = async () => ({ passkey: true, discoverable: true });
    shows(["password", "login", "key"], list);
    const { h } = page({}, [itemId], { passkeys });
    h.recipes.chooser.mockResolvedValue({
      ...listed,
      chooser: { ...listed.chooser, afterAccount: { ...afterAccount, handlers: [button] } },
    });
    await h.hello();
    await vi.waitFor(() => expect(executed()[0]).toBe(first));
  });

  it.each([
    ["starts at the later step of a form on the same path", [], { startStep: 2 }],
    ["starts nothing where that form's page is signed in", ["avatar"], undefined],
  ])("%s", async (_name, markers, started) => {
    const form = parseLoginRecipe({
      ...afterAccount,
      layout: "2000",
      slots: ["username", "password"],
      steps: [...afterOther.steps, ...afterAccount.steps],
      maxSubmissions: 2,
      completion: [{ target: target("avatar") }],
    });
    shows(["password", "login", ...markers]);
    const { h, start } = page({}, [itemId]);
    h.recipes.recipe.mockResolvedValue(form);
    Object.assign(h.recipes, { later: async () => [form] });
    await h.hello();
    if (!started) {
      expect(start()).toBeUndefined();
      return;
    }
    await vi.waitFor(() => expect(start()).toMatchObject(started));
    expect(start()).not.toHaveProperty("click");
  });

  describe("a list of one account, with several matching items (2026-12-25)", () => {
    it("clicks the row of the item it lists", async () => {
      shows([], true);
      const { h, start } = page();
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(start()).toBeDefined());
      expect(sent("login.site.account")).toEqual([
        expect.objectContaining({ list: true, targets: [] }),
      ]);
      expect(start()).toMatchObject({ click: "entry", account: "site-value", itemId: otherItemId });
      expect(h.settings.settings.siteDefaults).toEqual([]);
    });

    it("asks where the list shows another account by the time of the click", async () => {
      const miss = { username: "email", entries: 1, beside: 0, other: "one" };
      fake.state.chosen = { ok: true, click: "none", miss: { ...miss, continue: "none" } } as never;
      shows([], true);
      const { h } = page();
      expect(await h.hello()).toEqual({ ok: false, reason: "stale-document" });
      expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
      expect(attempts()).toBeUndefined();
    });

    it.each([
      ["gone", "stale-document", {}],
      ["of an item that cannot log in", "account-ambiguous", { otherPassword: "empty" as const }],
    ])(
      "asks also where a login picked for another site goes on, the row %s",
      async (_name, first, live) => {
        shows(["password", "login"]);
        await page({}, [itemId]).h.hello();
        await vi.waitFor(() => expect(executed()).toEqual(["password", "login"]));
        const [record] = attempts() as unknown as [
          { id: string; account: object; document: object },
        ];
        const shop = "https://shop.example";
        fake.state.storage["pateat.login-attempts.v5"] = [
          {
            ...record,
            state: "blocked",
            outcome: "policy-changed",
            mutationIntent: undefined,
            watch: undefined,
            operationId: undefined,
            operationKind: undefined,
            operationEffect: undefined,
            account: { ...record.account, origin: shop },
            document: { ...record.document, origin: shop },
          },
        ];
        const pick = { tabId: 1, origin: shop, documentId: "shop", connectionId, itemId };
        fake.state.session["pateat.login-picks.v1"] = [
          { ...pick, attemptId: record.id, makeDefault: false, waitedMs: 0 },
        ];
        vi.spyOn(fake.browser.tabs, "query").mockResolvedValue([{ id: 1 }] as never);
        fake.state.messages = [];
        fake.state.chosen = { ok: true, click: "other" };
        shows([], true);
        const { h } = page({}, [itemId, otherItemId], live);
        const answers = [
          await h.hello({ documentId: "list" }),
          await h.hello({ documentId: "list" }),
        ];
        expect(sent("login.site.account")).toHaveLength(1);
        expect(answers).toEqual([
          { ok: false, reason: first },
          { ok: false, reason: "account-ambiguous" },
        ]);
        expect(executed()).toEqual([]);
        const popup = "chrome-extension://synthetic-extension/popup.html";
        expect(
          await h.login.handle({ version: 1, type: "login.choice.get", tabId: 1 }, {
            id: "synthetic-extension",
            url: popup,
          } as never),
        ).toMatchObject({ ok: true, candidates: [{ itemId }, { itemId: otherItemId }] });
      },
    );

    it("asks where that item cannot log in", async () => {
      shows([], true);
      const { h } = page({}, [itemId, otherItemId], { otherPassword: "empty" });
      expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
      expect(sent("login.choose")).toEqual([]);
      expect(attempts()).toBeUndefined();
    });

    it("asks where the person excluded that item's password", async () => {
      shows([], true);
      const { h } = page({
        itemPolicies: [liveItemPolicy(otherItemId, { excludedFields: ["login.password"] })],
      });
      expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
      expect(attempts()).toBeUndefined();
    });

    it("asks where that item's username can no longer be read for the click", async () => {
      shows([], true);
      const usernames = vi.fn(async (reads: readonly unknown[]) =>
        usernames.mock.calls.length > 1 ? undefined : reads.map(() => "a@example.com"),
      );
      const { h } = page({}, [itemId, otherItemId], { usernames: usernames as never });
      expect(await h.hello()).toEqual({ ok: false, reason: "stale-document" });
      expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
      expect(attempts()).toBeUndefined();
    });

    it("forgets the account where the list is gone by the time of the click", async () => {
      fake.state.chosen = { ok: false } as never;
      shows([], true);
      const { h } = page();
      expect(await h.hello()).toEqual({ ok: false, reason: "stale-document" });
      // The person pressed the button for another account, whose page shows in place.
      shows(["email", "next"]);
      expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
      expect(executed()).toEqual([]);
    });

    it("asks where its row leads to no page that takes the item's passkey", async () => {
      fake.state.siteAccount = { ok: true, index: 0 };
      shows([], true);
      const { h } = page({}, [itemId, otherItemId], {
        password: "empty",
        passkeys: async () => ({ passkey: true, discoverable: false }),
      });
      const handle = h.store.handle.getMockImplementation()!;
      h.store.handle.mockImplementation(async () => {
        const response = await handle();
        const code = { id: "login.totp-code", label: "TOTP", name: null, kind: "hidden" as const };
        if (response.ok)
          response.catalog.connections[0]!.items[0]!.fields.push({ ...code, empty: true });
        return response;
      });
      // The item holds no code that page asks for before the password.
      const coded = parseLoginRecipe({
        ...afterAccount,
        slots: ["password", "totp"],
        steps: [fill("totp", "code"), ...afterAccount.steps],
      });
      h.recipes.chooser.mockResolvedValue({
        ...listed,
        chooser: { ...listed.chooser, afterAccount: coded },
      });
      expect(await h.hello()).toEqual({ ok: false, reason: "stale-document" });
      expect(sent("login.choose")).toHaveLength(1);
      expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
      expect(attempts()).toBeUndefined();
    });

    it("clicks its button that goes on with the account", async () => {
      fake.state.chosen = { ok: true, click: "continue" };
      shows([], true);
      const { h, start } = page();
      h.recipes.chooser.mockResolvedValue({
        ...listed,
        chooser: { ...listed.chooser, continue: { by: "text", value: "Continue" } },
      });
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() =>
        expect(start()).toMatchObject({ click: "continue", account: "site-value" }),
      );
    });

    it("presses the passkey button beside the list for an item that can use it", async () => {
      shows(["key"], true);
      const { h, start } = page({}, [itemId, otherItemId], {
        passkeys: async () => ({ passkey: true, discoverable: true }),
      });
      const passkey = parseLoginRecipe({
        version: 1,
        id,
        revision: 1,
        origin,
        layout: "1000",
        pageKind: "sign-in",
        slots: [],
        passkeyOnly: true,
        passkey: { path: "/signin", target: target("key") },
        steps: [press("key", "submit")],
        completion: [{ target: target("avatar") }],
        maxSubmissions: 1,
      });
      h.recipes.chooser.mockResolvedValue({ ...listed, chooser: { ...listed.chooser, passkey } });
      await h.hello();
      await vi.waitFor(() => expect(executed()).toEqual(["key"]));
      expect(start()).toMatchObject({ click: "passkey", account: "site-value" });
    });

    it("presses the button for another account for an account the person picks", async () => {
      fake.state.siteAccount = { ok: false, spent: true };
      fake.state.chosen = { ok: true, click: "other" };
      shows([], true);
      const { h, start } = page();
      expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
      fake.state.onReconnect = () => h.hello();
      const picked = {
        version: 1,
        type: "login.choice.pick",
        tabId: 1,
        documentId: "synthetic-document",
        connectionId,
        itemId: otherItemId,
        makeDefault: false,
      };
      await h.login.handle(picked, {
        id: "synthetic-extension",
        url: "chrome-extension://synthetic-extension/popup.html",
      } as never);
      fake.state.onReconnect = undefined;
      await vi.waitFor(() => expect(start()).toMatchObject({ click: "other", account: "pick" }));
    });

    it("asks where the list names none", async () => {
      fake.state.siteAccount = { ok: false, spent: true };
      shows([], true);
      expect(await page().h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
      expect(attempts()).toBeUndefined();
    });

    it("never clicks the button for another account, but asks", async () => {
      // The row went between the comparison and the click.
      fake.state.chosen = { ok: true, click: "other" };
      shows([], true);
      const { h } = page();
      expect(await h.hello()).toEqual({ ok: false, reason: "stale-document" });
      expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
      expect(attempts()).toBeUndefined();
      expect(executed()).toEqual([]);
    });

    it.each([
      ["with a saved default", { siteDefaults: [liveDefault()] }, [itemId, otherItemId], {}],
      ["with one matching item", {}, [itemId], {}],
      ["in a frame", {}, [itemId, otherItemId], { frameId: 3 }],
    ])("compares nothing %s", async (_name, settings, items, sender) => {
      shows([], true);
      await page(settings, items).h.hello(sender);
      expect(sent("login.site.account")).toEqual([]);
    });

    it("compares nothing on a paused site", async () => {
      shows([], true);
      const pauses = { until: async () => Date.now() + 60_000 } as unknown as LoginPauses;
      const { h } = page({}, [itemId, otherItemId], { pauses });
      expect(await h.hello()).toEqual({ ok: false, reason: "paused" });
      expect(sent("login.site.account")).toEqual([]);
    });

    it("compares nothing in a tab that asks", async () => {
      fake.state.session["pateat.login-rejected-asks.v1"] = [{ tabId: 1, origin }];
      shows([], true);
      expect(await page().h.hello()).toEqual({ ok: false, reason: "account-asked" });
      expect(sent("login.site.account")).toEqual([]);
    });
  });

  it("types nothing after the person's own click on a list that lacks the account", async () => {
    const miss = {
      username: "email",
      entries: 1,
      masked: 0,
      sameDomain: 1,
      fits: 0,
      beside: 0,
      other: "none",
      continue: "none",
    };
    fake.state.chosen = { ok: true, click: "none", miss };
    shows([], true);
    const { h } = page({ siteDefaults: [liveDefault()] });
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(attempts()).toMatchObject([{ state: "blocked", outcome: "account-not-listed" }]),
    );
    shows(["password", "login"]);
    expect(await h.hello()).toEqual({ ok: false, reason: "duplicate-document" });
    expect(executed()).toEqual([]);
  });
});
