import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LocalSettings } from "@pateat/contracts";
import type { AgentChoice, AgentNotice } from "../../vault/managed-accounts";
import type { LoginGeneration } from "../runtime/deps";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
const { createRecludatLogin } = await import("../../vault/recludat-login");
const { createRuntimeTestHarness } = await import("./harness");
const { createManagedFixture } = await import("./managed-fixture");

const tools = createRuntimeTestHarness(fake);
const { origin, connectionId, liveDefault, liveItemPolicy, recipe, target: byId } = tools;
const { fixture, loginItem, recorded, typed, reset, closeTab } = createManagedFixture(
  fake,
  tools,
  createRecludatLogin,
);
const password = `synthetic ${connectionId} login.password`;

describe("the account an agent names", () => {
  beforeEach(() => {
    reset();
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.extracted = {};
  });
  afterEach(closeTab);
  const id = (index: number) => `80000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  const items = (count: number, from = 1) =>
    Array.from({ length: count }, (_, index) => loginItem({ id: id(from + index) }));
  const listed = (index: number) => ({
    id: id(index),
    name: "First",
    username: `synthetic ${connectionId} ${id(index)}`,
  });
  const site = new URL(origin).hostname;

  function agentFixture(
    accounts: readonly string[],
    overrides: Partial<LocalSettings> = {},
    left = items(3),
    generation?: LoginGeneration,
  ) {
    const named = vi.fn(async () => accounts);
    const told: (AgentNotice | undefined)[] = [];
    const tell = vi.fn(async (_tab: number, notice: AgentNotice | undefined) => {
      told.push(notice);
    });
    const h = fixture({ siteDefaults: [], bindings: [], ...overrides }, [left, []], generation, {
      named,
      tell,
    });
    return { ...h, named, told, tell };
  }
  const signedIn = (item: string) =>
    vi.waitFor(() =>
      expect(recorded()).toMatchObject([{ account: { itemId: item }, state: "authenticated" }]),
    );

  it("tells the agent which accounts match, once per page", async () => {
    fake.state.siteAccount = { ok: false, spent: true };
    const h = agentFixture([]);
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    const notice = { site, state: "choose_account", accounts: [listed(1), listed(2), listed(3)] };
    await vi.waitFor(() => expect(h.told).toEqual([notice]));
    expect(h.tell).toHaveBeenCalledWith(1, notice, []);
    await h.hello();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.told).toHaveLength(1);
    // Once for the account the page may show beside its password, once for the notice.
    expect(h.mine.usernames).toHaveBeenCalledTimes(2);
    // Nothing of the vault is kept with the choice.
    expect(JSON.stringify([fake.state.storage, fake.state.session])).not.toContain("synthetic 5");
    closeTab();
    await vi.waitFor(() => expect(h.told).toEqual([notice, undefined]));
  });

  it("lists 20 accounts and says how many are left out", async () => {
    const h = agentFixture([], {}, items(23));
    await h.hello();
    await vi.waitFor(() => expect(h.told).toHaveLength(1));
    const { accounts, more } = h.told[0] as AgentChoice;
    expect(accounts).toHaveLength(20);
    expect(more).toBe(3);
  });

  it("names the accounts without usernames that the settings exclude or that fail", async () => {
    const h = agentFixture([], {
      itemPolicies: [liveItemPolicy(id(1), { excludedFields: ["login.username"] })],
    });
    h.mine.usernames.mockRejectedValue(new Error("synthetic outage"));
    await h.hello();
    await vi.waitFor(() => expect(h.told).toHaveLength(1));
    expect(h.mine.usernames.mock.calls[0]?.[1]).toEqual([id(2), id(3)]);
    const { accounts } = h.told[0] as AgentChoice;
    expect(accounts.map(({ username }) => username)).toEqual([null, null, null]);
  });

  it("signs in with the named account and saves neither a default nor a binding", async () => {
    const h = agentFixture([id(2)]);
    await h.hello();
    await signedIn(id(2));
    expect(h.settings.settings.siteDefaults).toEqual([]);
    expect(h.settings.settings.bindings).toEqual([]);
    expect(h.report).toHaveBeenCalledWith(expect.objectContaining({ account: "named" }));
  });

  it("uses the named account instead of the saved default", async () => {
    const h = agentFixture([id(2)], { siteDefaults: [liveDefault({ itemId: id(1) })] });
    await h.hello();
    await signedIn(id(2));
    expect(h.settings.settings.siteDefaults).toMatchObject([{ itemId: id(1) }]);
  });

  it("signs in on the same page once the agent has named one", async () => {
    const h = agentFixture([]);
    await h.hello();
    await vi.waitFor(() => expect(h.told).toHaveLength(1));
    h.named.mockResolvedValue([id(3)]);
    await h.hello();
    await signedIn(id(3));
    expect(h.told.at(-1)).toBeUndefined();
  });

  it("asks among the named accounts that match", async () => {
    const h = agentFixture([id(1), id(3)], { siteDefaults: [liveDefault({ itemId: id(1) })] });
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    await vi.waitFor(() =>
      expect(h.told).toEqual([
        { site, state: "choose_account", accounts: [{ ...listed(1), default: true }, listed(3)] },
      ]),
    );
    expect(recorded()).toEqual([]);
  });

  it.each([
    ["does not exist", id(99), {}],
    ["is excluded", id(2), { itemPolicies: [liveItemPolicy(id(2), { excluded: true })] }],
  ])("signs in with no other account when the named one %s", async (_name, item, overrides) => {
    const h = agentFixture([item], {
      siteDefaults: [liveDefault({ itemId: id(1) })],
      ...overrides,
    });
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    await vi.waitFor(() => expect(h.told).toMatchObject([{ state: "unknown_account" }]));
    expect(recorded()).toEqual([]);
    expect(h.mine.field).not.toHaveBeenCalled();
  });

  it("keeps the default where the named account belongs to another site", async () => {
    const elsewhere = loginItem({
      id: id(9),
      uris: [{ uri: "https://other.example/", match: null }],
    });
    const h = agentFixture([id(9)], { siteDefaults: [liveDefault({ itemId: id(1) })] }, [
      ...items(1),
      elsewhere,
    ]);
    await h.hello();
    await signedIn(id(1));
  });

  it("stops at several accounts though one is the default, which it lists first", async () => {
    const h = agentFixture([], { siteDefaults: [liveDefault({ itemId: id(22) })] }, items(23));
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    await vi.waitFor(() => expect(h.told).toHaveLength(1));
    const { state, accounts, more } = h.told[0] as AgentChoice;
    expect([state, more]).toEqual(["choose_account", 3]);
    expect(accounts.slice(0, 2)).toEqual([{ ...listed(22), default: true }, listed(1)]);
    expect(accounts.filter((account) => account.default)).toHaveLength(1);
    expect(recorded()).toEqual([]);
    expect(h.mine.field).not.toHaveBeenCalled();
    // The agent takes the default itself.
    h.named.mockResolvedValue([id(22)]);
    await h.hello();
    await signedIn(id(22));
  });

  it("uses the default while the other accounts cannot be listed", async () => {
    const h = agentFixture([], { siteDefaults: [liveDefault({ itemId: id(1) })] }, [
      ...items(2),
      loginItem({ id: id(3), uris: [{ uri: "[", match: 4 }] }),
    ]);
    await h.hello();
    await vi.waitFor(() =>
      expect(h.report).toHaveBeenCalledWith(
        expect.objectContaining({ type: "start", account: "default" }),
      ),
    );
    expect(h.told[0]).toEqual({ site, state: "running" });
  });

  it("offers the others once the item of the default is gone", async () => {
    const h = agentFixture([], { siteDefaults: [liveDefault({ itemId: id(9) })] });
    await h.hello();
    const accounts = [listed(1), listed(2), listed(3)];
    await vi.waitFor(() => expect(h.told).toEqual([{ site, state: "choose_account", accounts }]));
    closeTab();
    reset();
    const one = agentFixture([], { siteDefaults: [liveDefault({ itemId: id(9) })] }, items(1));
    await one.hello();
    await vi.waitFor(() =>
      expect(one.told).toEqual([{ site, state: "not_started", reason: "item-missing" }]),
    );
  });

  it("keeps the default's login on the page after the site switched to another account", async () => {
    // The other account came after the login began.
    const h = agentFixture([], { siteDefaults: [liveDefault({ itemId: id(1) })] }, items(1));
    fake.state.executeReply = { ok: false, reason: "wrong-account", switchable: true };
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ outcome: "account-switched" }]));
    fake.state.executeReply = undefined;
    h.mine.change(items(3));
    await h.hello({ documentId: "switched" });
    await signedIn(id(1));
  });

  it("says that a login runs until it signed in, and nothing after", async () => {
    const h = agentFixture([id(2)]);
    await h.hello();
    await signedIn(id(2));
    await vi.waitFor(() => expect(h.told).toEqual([{ site, state: "running" }, undefined]));
  });

  it("says why a login failed until the tab leaves the page or closes", async () => {
    for (const leave of [
      closeTab,
      () => {
        for (const listener of fake.state.updated) listener(1, { url: `${origin}/home` });
      },
    ]) {
      reset();
      const h = agentFixture([id(2)]);
      fake.state.executeReply = { ok: false, reason: "value-mismatch" };
      // eslint-disable-next-line no-await-in-loop
      await h.hello();
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() => expect(h.told.at(-1)).toMatchObject({ site, state: "failed" }));
      expect(h.told).toHaveLength(2);
      leave();
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() => expect(h.told).toHaveLength(3));
      expect(h.told.at(-1)).toBeUndefined();
      closeTab();
    }
    fake.state.executeReply = undefined;
  });

  it("withdraws what a page said once another one is shown on its path", async () => {
    const h = agentFixture([], {}, []);
    await h.hello();
    await vi.waitFor(() => expect(h.told).toMatchObject([{ state: "not_started" }]));
    h.mine.change(items(1));
    fake.state.onExecute = () => new Promise(() => {});
    await h.hello({ documentId: "reloaded" });
    await vi.waitFor(() =>
      expect(h.told.slice(1)).toEqual([undefined, { site, state: "running" }]),
    );
    fake.state.onExecute = undefined;
  });

  it("withdraws what an earlier worker told of the open tabs", async () => {
    fake.state.openTabs = [1];
    const h = agentFixture([]);
    await vi.waitFor(() => expect(h.tell).toHaveBeenCalledExactlyOnceWith(1, undefined));
    fake.state.openTabs = undefined;
  });

  it("still says why a login failed after a worker restart, until the page is left", async () => {
    fake.state.executeReply = { ok: false, reason: "value-mismatch" };
    const before = agentFixture([id(2)]);
    await before.hello();
    await vi.waitFor(() => expect(before.told.at(-1)).toMatchObject({ state: "failed" }));
    const failed = before.told.at(-1);
    await vi.waitFor(() =>
      expect(fake.state.session["pateat.login-agent-progress.v1"]).toMatchObject([
        { tabId: 1, state: "failed" },
      ]),
    );
    fake.state.executeReply = undefined;
    fake.state.openTabs = [1];
    const after = agentFixture([id(2)]);
    await vi.waitFor(() => expect(after.told).toEqual([failed]));
    await after.hello();
    await vi.advanceTimersByTimeAsync(100);
    expect(after.told).toEqual([failed]);
    for (const listener of fake.state.updated) listener(1, { url: `${origin}/home` });
    await vi.waitFor(() => expect(after.told.at(-1)).toBeUndefined());
    await vi.waitFor(() =>
      expect(fake.state.session["pateat.login-agent-progress.v1"]).toEqual([]),
    );
    fake.state.openTabs = undefined;
  });

  describe("a page of a login that asks for a detail Pateat cannot fill", () => {
    const reason = "detail-unlinked:birth-date.phone-last-4";
    const needs = { site, state: "running", reason };
    const { completion: _unlearned, ...unlearned } = recipe;
    const asks = parseLoginRecipe({
      ...unlearned,
      completion: [{ target: byId("logout") }],
      handlers: [
        {
          kind: "detail",
          path: "/signin",
          fields: [
            { detail: "birth-date", format: "yyyymm", target: byId("birth") },
            { detail: "phone-last-4", target: byId("phone") },
          ],
          target: byId("confirm"),
        },
      ],
    });
    const memo = { name: "電話", type: 0, linkedId: null, code: false } as const;
    function detailFixture() {
      const h = agentFixture([id(1)], {}, [loginItem({ id: id(1), fields: [memo] })]);
      const read = h.mine.field.getMockImplementation()!;
      h.mine.field.mockImplementation(async (snapshot, item, slot, ...rest) =>
        slot === "custom.0"
          ? { kind: "text", value: "Changed on 2024-05-10, reference 4321" }
          : read(snapshot, item, slot, ...rest),
      );
      h.recipes.recipe.mockResolvedValue(asks);
      return h;
    }
    async function stopped() {
      const h = detailFixture();
      await h.hello();
      await vi.waitFor(() =>
        expect(recorded()).toMatchObject([{ state: "watching", outcome: "challenge" }]),
      );
      return h;
    }
    beforeEach(() => {
      fake.state.observedPath = "/signin";
      fake.state.present = new Set(["password", "login"]);
      fake.state.onExecute = async (message) => {
        const { step } = message["operation"] as { step: { kind: string } };
        if (step.kind === "click") fake.state.present = new Set(["birth", "phone", "confirm"]);
      };
    });
    afterEach(() => {
      fake.state.onExecute = undefined;
      fake.state.present = undefined;
      fake.state.openTabs = undefined;
    });

    it("is told at once with the detail's name, never as a challenge", async () => {
      const h = await stopped();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(h.told).toEqual([{ site, state: "running" }, needs]);
      expect(typed()).not.toContain("4321");
      expect(JSON.stringify(h.told)).not.toContain("2024");
    });

    it("is withdrawn with its page, while the login goes on", async () => {
      const h = await stopped();
      await vi.waitFor(() => expect(h.told.at(-1)).toEqual(needs));
      fake.state.present = new Set(["next"]);
      await h.hello({ documentId: "next" }, false);
      await vi.waitFor(() => expect(h.told.at(-1)).not.toEqual(needs));
      expect(h.told.at(-1)).toMatchObject({ site, state: "running" });
    });

    it("is withdrawn when the page moves to another path by itself", async () => {
      const h = await stopped();
      await vi.waitFor(() => expect(h.told.at(-1)).toEqual(needs));
      for (const listener of fake.state.updated) listener(1, { url: `${origin}/home` });
      await vi.waitFor(() => expect(h.told.at(-1)).toEqual({ site, state: "running" }));
    });

    it("is still told after a worker restart", async () => {
      await stopped();
      await vi.waitFor(() =>
        expect(fake.state.session["pateat.login-agent-progress.v1"]).toMatchObject([
          { tabId: 1, state: "running", reason },
        ]),
      );
      fake.state.openTabs = [1];
      const after = detailFixture();
      await vi.waitFor(() => expect(after.told).toEqual([needs]));
      await after.hello({}, false);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(after.told).toEqual([needs]);
    });
  });

  it("says that a login failed whose switch to the named account could not be clicked", async () => {
    const h = agentFixture([id(2)]);
    fake.state.executeReply = { ok: false, reason: "wrong-account", switchable: true };
    fake.state.switchReply = { ok: false };
    await h.hello();
    await vi.waitFor(() =>
      expect(h.told.at(-1)).toEqual({ site, state: "failed", reason: "wrong-account" }),
    );
    fake.state.executeReply = undefined;
    fake.state.switchReply = { ok: true };
  });

  /** Pages without a recipe, for which the model is `available`. */
  function modelFixture(available: LoginGeneration["available"], racing = false) {
    type Outcome = Awaited<ReturnType<LoginGeneration["generate"]>>;
    const answers: ((outcome: Outcome) => void)[] = [];
    const h = agentFixture([id(1)], {}, items(1), {
      available,
      generate: async (_page, sent) => {
        // Another tab's page was sent since this one was offered.
        if (racing && answers.length)
          return { outcome: "skipped", reason: "sending", retry: true } as const;
        sent?.();
        return new Promise((resolve) => {
          answers.push(resolve);
        });
      },
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
      judge: vi.fn<LoginGeneration["judge"]>(),
      slotFields: async () => undefined,
    });
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.starts.mockResolvedValue([]);
    const says = (message: Record<string, unknown>, from: Record<string, unknown>) =>
      h.login.handle(
        { version: 1, type: "login.document.ready", token: "synthetic-token", ...message },
        tools.sender(from),
      );
    const show = (path: string, from: Record<string, unknown> = { documentId: path }) => {
      const target = (value: string) => ({ by: "id", value });
      fake.state.pageUrl = `${origin}${path}`;
      fake.state.extracted = {
        login: {
          ok: true,
          observation: {
            version: 1,
            origin,
            path,
            language: "en",
            complete: true,
            headings: ["Sign in"],
            candidates: [
              { id: "c1", role: "email", target: target("user"), autocomplete: "username" },
              { id: "c2", role: "password", target: target("password") },
              { id: "c3", role: "button", target: target("login"), label: "Sign in" },
            ],
          },
        },
      };
      return says({ signIn: { path } }, from);
    };
    return { ...h, answers, says, show };
  }

  it("says that a sign-in page was sent to the model before, but not of other pages", async () => {
    const h = modelFixture(async () => "sent");
    await h.hello({ documentId: "home" }, false);
    await vi.advanceTimersByTimeAsync(100);
    expect(h.told.filter(Boolean)).toEqual([]);
    await h.show("/signin");
    const reason = "generation-sent";
    await vi.waitFor(() => expect(h.told.at(-1)).toEqual({ site, state: "not_started", reason }));
  });

  it("takes no answer of the model about the page before", async () => {
    const h = modelFixture(async () => true);
    await h.show("/one");
    await vi.waitFor(() => expect(h.answers).toHaveLength(1));
    await h.show("/two");
    await vi.waitFor(() => expect(h.answers).toHaveLength(2));
    const refused = { outcome: "abstained", reason: "insufficient-evidence" } as const;
    h.answers[0]!(refused);
    await vi.advanceTimersByTimeAsync(100);
    expect(h.told.at(-1)).toEqual({ site, state: "running" });
    h.answers[1]!(refused);
    const reason = "generation-abstained:insufficient-evidence";
    await vi.waitFor(() => expect(h.told.at(-1)).toEqual({ site, state: "not_started", reason }));
  });

  // A Slack workspace's password page, loaded again while the model was asked about it, in
  // Lustret (2026-12-29): the site has a recipe on another path.
  describe("a page loaded again while the model is asked about it", () => {
    const again = { documentId: "again" };
    const shown = { shown: { path: "/signin" } };
    /** The new document announces itself bare, as no form is asked for while one is sent. */
    const loadedAgain = async (elsewhere = true) => {
      const h = modelFixture(async () => (h.answers.length ? "sending" : true));
      if (elsewhere) h.recipes.starts.mockResolvedValue([{ path: "/", steps: [], list: [] }]);
      await h.show("/signin", { documentId: "first" });
      await vi.waitFor(() => expect(h.answers).toHaveLength(1));
      await h.says({}, again);
      await vi.advanceTimersByTimeAsync(100);
      return h;
    };
    const refused = { outcome: "abstained", reason: "insufficient-evidence" } as const;
    const abstained = {
      site,
      state: "not_started",
      reason: "generation-abstained:insufficient-evidence",
    };

    it.each([true, false])(
      "still waits for the answer, and hears it (recipe on another path: %s)",
      async (elsewhere) => {
        const h = await loadedAgain(elsewhere);
        expect(h.told.at(-1)).toEqual({ site, state: "running" });
        // After its step wait the page says that its form shows, and no recipe is there.
        await h.says(shown, again);
        await vi.advanceTimersByTimeAsync(100);
        expect(h.told.at(-1)).toEqual({ site, state: "running" });
        expect(h.told.filter((notice) => notice?.state === "not_started")).toEqual([]);
        h.answers[0]!(refused);
        await vi.waitFor(() => expect(h.told.at(-1)).toEqual(abstained));
      },
    );

    it("keeps the answer when the page says afterwards that no recipe is there", async () => {
      const h = await loadedAgain();
      h.answers[0]!(refused);
      await vi.waitFor(() => expect(h.told.at(-1)).toEqual(abstained));
      await h.says(shown, again);
      await vi.advanceTimersByTimeAsync(100);
      expect(h.told.at(-1)).toEqual(abstained);
    });

    it("leaves the rest to the page once a recipe came", async () => {
      const h = await loadedAgain();
      fake.state.reconnects = [];
      h.answers[0]!({ outcome: "recipe" } as never);
      await vi.waitFor(() => expect(h.told.at(-1)).toBeUndefined());
      expect(fake.state.reconnects).toEqual([
        expect.objectContaining({ tabId: 1, documentId: "again" }),
      ]);
    });

    it("tells nothing of the answer once the tab shows another page", async () => {
      const h = await loadedAgain();
      await h.show("/other");
      await vi.advanceTimersByTimeAsync(100);
      const before = h.told.length;
      h.answers[0]!(refused);
      await vi.advanceTimersByTimeAsync(100);
      expect(h.told).toHaveLength(before);
    });

    it("waits also when another tab's page was sent since it was offered", async () => {
      const available = vi.fn<LoginGeneration["available"]>(async () => "sending");
      available.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
      const h = modelFixture(available, true);
      const last = (tab: number) => h.tell.mock.calls.findLast(([to]) => to === tab)?.[1];
      await h.show("/signin", { documentId: "first" });
      await vi.waitFor(() => expect(h.answers).toHaveLength(1));
      await h.show("/signin", { tab: { id: 2 }, documentId: "second" });
      await vi.waitFor(() => expect(last(2)).toEqual({ site, state: "running" }));
      // The skipped request ends no wait for the one that was sent.
      await h.says({}, { tab: { id: 3 }, documentId: "third" });
      await vi.waitFor(() => expect(last(3)).toEqual({ site, state: "running" }));
      h.answers[0]!(refused);
      await vi.waitFor(() => expect([1, 2, 3].map(last)).toEqual(Array(3).fill(abstained)));
    });

    it("waits for no answer that this worker did not ask for", async () => {
      const h = modelFixture(async () => "sending");
      await h.show("/signin");
      const reason = "generation-sending";
      await vi.waitFor(() => expect(h.told.at(-1)).toEqual({ site, state: "not_started", reason }));
    });
  });

  it("fills no default into a tab that asks where several accounts match", async () => {
    fake.state.session["pateat.login-stopped-asks.v1"] = [{ tabId: 1, origin }];
    const h = agentFixture([], { siteDefaults: [liveDefault({ itemId: id(1) })] });
    await h.hello();
    await vi.waitFor(() => expect(h.told).toEqual([{ site, state: "stopped", accounts: [] }]));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(typed()).toEqual([]);
  });

  it("says that no account of the vault is for the site", async () => {
    const h = agentFixture([], {}, [
      loginItem({ id: id(9), uris: [{ uri: "https://other.example/", match: null }] }),
    ]);
    await h.hello();
    const reason = "default-not-set:no-uri-match";
    await vi.waitFor(() => expect(h.told).toEqual([{ site, state: "not_started", reason }]));
  });

  it("starts no login while the host does not say which accounts are named", async () => {
    const h = agentFixture([], { siteDefaults: [liveDefault({ itemId: id(1) })] });
    h.named.mockRejectedValue(new Error("unavailable"));
    expect(await h.hello()).toEqual({ ok: false, reason: "vault-unavailable" });
    expect(recorded()).toEqual([]);
  });

  it("says why a paused site and a stopped login wait, without any account", async () => {
    const paused = agentFixture([id(2)], {
      excludedSites: [{ hostname: site, includeSubdomains: false }],
    });
    await paused.hello();
    await vi.waitFor(() => expect(paused.told).toEqual([{ site, state: "paused", accounts: [] }]));
    closeTab();
    for (const [key, state] of [
      ["pateat.login-stopped-asks.v1", "stopped"],
      ["pateat.login-rejected-asks.v1", "rejected"],
    ] as const) {
      reset();
      fake.state.session[key] = [{ tabId: 1, origin }];
      const h = agentFixture([id(2)]);
      // eslint-disable-next-line no-await-in-loop
      await h.hello();
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() => expect(h.told).toEqual([{ site, state, accounts: [] }]));
      expect(h.mine.field).not.toHaveBeenCalled();
      closeTab();
    }
  });

  it.each([
    ["another site", "https://elsewhere.example/"],
    ["another page of the site", `${origin}/home`],
  ])("withdraws the choice once the tab shows %s", async (_name, leaves) => {
    const h = agentFixture([]);
    await h.hello();
    await vi.waitFor(() => expect(h.told).toHaveLength(1));
    const navigate = (url: string) => {
      for (const listener of fake.state.updated) listener(1, { url });
    };
    navigate(`${origin}/signin?again`);
    await vi.advanceTimersByTimeAsync(100);
    expect(h.told).toHaveLength(1);
    // Also a page that never reports, as the one a single-page app shows after a sign-in.
    navigate(leaves);
    await vi.waitFor(() => expect(h.told).toEqual([expect.anything(), undefined]));
  });

  it("uses the account named last for the tab's next login", async () => {
    const h = agentFixture([id(2)]);
    await h.hello();
    await signedIn(id(2));
    h.named.mockResolvedValue([id(3)]);
    await h.hello({ documentId: "signed-out" });
    await signedIn(id(3));
  });

  it("fills a page that is only filled", async () => {
    const h = agentFixture([id(2)], {
      siteDefaults: [liveDefault({ itemId: id(1) })],
      pagePermissionDefaults: { "sign-in": "fill", confirm: "fill", "personal-details": "fill" },
    });
    await h.hello();
    await vi.waitFor(() => expect(typed()).toEqual([password]));
    expect(new Set(h.mine.field.mock.calls.map(([, item]) => item))).toEqual(new Set([id(2)]));
    expect(recorded()).toMatchObject([{ account: { itemId: id(2) }, signInFill: true }]);
  });

  it("stops after two sign-ins in ten minutes like any other login", async () => {
    const h = agentFixture([id(2)]);
    for (const documentId of ["one", "two"]) {
      // eslint-disable-next-line no-await-in-loop
      await h.hello({ documentId });
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() =>
        expect(recorded()).toMatchObject([{ document: { documentId }, state: "authenticated" }]),
      );
    }
    expect(await h.hello({ documentId: "three" })).toEqual({ ok: false, reason: "relogin-limit" });
    await vi.waitFor(() => expect(h.told.at(-1)).toEqual({ site, state: "stopped", accounts: [] }));
  });

  it("tells the agent again when the host missed it", async () => {
    const h = agentFixture([]);
    h.tell.mockRejectedValueOnce(new Error("unavailable"));
    await h.hello();
    await vi.waitFor(() => expect(h.tell).toHaveBeenCalledTimes(1));
    await h.hello();
    await vi.waitFor(() => expect(h.told).toHaveLength(1));
    // The page may never report again, so its names are read again without it.
    closeTab();
    const next = agentFixture([]);
    next.named.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("unavailable"));
    await next.hello();
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() => expect(next.told).toHaveLength(1));
  });

  it("keeps the named account on the page after the site switched to another account", async () => {
    const h = agentFixture([id(2)], { siteDefaults: [liveDefault({ itemId: id(1) })] });
    fake.state.executeReply = { ok: false, reason: "wrong-account", switchable: true };
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ outcome: "account-switched" }]));
    fake.state.executeReply = undefined;
    h.named.mockResolvedValue([id(3)]);
    await h.hello({ documentId: "switched" });
    await signedIn(id(2));
    expect(recorded()).toMatchObject([{ accountSwitched: true, accountNamed: true }]);
  });

  it("keeps a running login's account whatever is named meanwhile", async () => {
    const h = agentFixture([id(2)]);
    const field = h.mine.field.getMockImplementation()!;
    h.mine.field.mockImplementation(async (...args) => {
      h.named.mockRejectedValue(new Error("unavailable"));
      return field(...args);
    });
    await h.hello();
    await signedIn(id(2));
    expect(new Set(h.mine.field.mock.calls.map(([, item]) => item))).toEqual(new Set([id(2)]));
  });
});
