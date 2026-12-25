import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalSettings, SettingsResponse } from "@pateat/contracts";
import { login as managedItem } from "../../vault/__fixtures__/recludat";
import type { RecludatCatalog, RecludatClient, RecludatItem } from "../../vault/recludat";
import type { AgentAccounts, AgentNotice } from "../../vault/managed-accounts";
import type { RecludatHost } from "../../vault/recludat-session";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
import { parseLoginRecipe } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
const { createRecludatLogin } = await import("../../vault/recludat-login");
const { createRuntimeTestHarness } = await import("./harness");

const {
  harness,
  origin,
  connectionId,
  itemId,
  userId,
  savedBinding,
  liveAccountPolicy,
  liveDefault,
  liveItemPolicy,
  recipe,
  target,
} = createRuntimeTestHarness(fake);
const attempts = "pateat.login-attempts.v5";
const keyGeneration = "33333333-3333-4333-8333-333333333333";
const other = { connectionId: "other-connection", userId: "70000000-0000-4000-8000-000000000003" };
const snapshotOf = (index: number) => `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`;
const loginItem = (changes: Partial<RecludatItem> = {}) =>
  managedItem({
    id: itemId,
    uris: [{ uri: `${origin}/`, match: null }],
    fields: [],
    credentials: [],
    ...changes,
  });

/** One synthetic registered connection. `change` gives it a new data generation. */
function registered(account: { connectionId: string; userId: string }, first: RecludatItem[]) {
  let items = first;
  let index = 1;
  const revision = () => ({
    keyGeneration,
    snapshotId: snapshotOf(index),
    content: String(index).repeat(64),
  });
  const scan = vi.fn<RecludatHost["scan"]>(async (previous) =>
    previous?.snapshotId === snapshotOf(index)
      ? { kind: "unchanged", revision: revision() }
      : {
          kind: "catalog",
          revision: revision(),
          catalog: {
            ...account,
            keyGeneration,
            snapshotId: snapshotOf(index),
            items: structuredClone(items),
            uriContext: { defaultMatch: 0, equivalentDomains: [] },
          } satisfies RecludatCatalog,
        },
  );
  const field = vi.fn<RecludatClient["field"]>(async (_snapshot, _id, slot) => ({
    kind: "text",
    value: `synthetic ${account.connectionId} ${slot}`,
  }));
  const usernames = vi.fn<RecludatClient["usernames"]>(async (_snapshot, ids) =>
    ids.map((id) => ({ kind: "text", value: `synthetic ${account.connectionId} ${id}` })),
  );
  const host: RecludatHost = {
    ...account,
    server: "cloud-us",
    keyGeneration,
    scan,
    selection: () => ({ field, usernames, assertion: async () => undefined }),
  };
  return {
    host,
    scan,
    field,
    usernames,
    change(changed: RecludatItem[]) {
      items = changed;
      index += 1;
    },
  };
}

function fixture(
  overrides: Partial<LocalSettings> = {},
  [left, right]: [RecludatItem[], RecludatItem[]] = [[loginItem()], [loginItem()]],
  generation?: LoginGeneration,
  agentAccounts?: AgentAccounts,
) {
  const mine = registered({ connectionId, userId }, left);
  const theirs = registered(other, right);
  const launch = {
    ready: true,
    connections: [mine, theirs].map(({ host }) => ({
      connectionId: host.connectionId,
      server: host.server,
      userId: host.userId,
      keyGeneration,
    })),
  };
  const report = vi.fn<(report: LoginReport) => void>();
  const h = harness(
    {
      accountPolicies: [liveAccountPolicy(), liveAccountPolicy({ userId: other.userId })],
      ...overrides,
    },
    {
      report,
      uris: (...args) => managed.uris(...args),
      usernames: (...args) => managed.usernames(...args),
      ...(generation ? { generation } : {}),
      ...(agentAccounts ? { agentAccounts } : {}),
    },
  );
  const settings = vi.fn(async () => structuredClone(h.settings.settings));
  const managed = createRecludatLogin({
    hosts: [mine.host, theirs.host],
    launch: async () => structuredClone(launch),
    settings,
    regex: { run: async () => new Map() },
  });
  h.store.handle.mockImplementation(async (): Promise<SettingsResponse> => ({
    version: 1,
    ok: true,
    snapshot: structuredClone(h.settings),
    catalog: await managed.metadata.catalog(structuredClone(h.settings)),
  }));
  h.fields.mockImplementation(managed.fields);
  return { ...h, managed, mine, theirs, launch, report, readSettings: settings };
}

const wait = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
const recorded = () => (fake.state.storage[attempts] ?? []) as Record<string, unknown>[];
const typed = () =>
  fake.state.messages
    .filter((message) => message.type === "login.execute")
    .flatMap((message) => message.values?.map((entry) => entry.value) ?? []);
const password = `synthetic ${connectionId} login.password`;

function reset() {
  fake.state.storage = {};
  fake.state.session = {};
  fake.state.messages = [];
}
/** Closes the test's tab, so nothing left waiting answers a later test. */
function closeTab() {
  for (const listener of fake.state.removed.splice(0)) listener(1);
}

describe("a login with managed connections", () => {
  beforeEach(reset);
  afterEach(closeTab);

  it("fills from the saved account, though the other one has the same item", async () => {
    const h = fixture();
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));
    expect(recorded()).toMatchObject([{ account: { connectionId, itemId } }]);
    expect(typed()).toEqual([password]);
    expect(h.theirs.field).not.toHaveBeenCalled();
    expect(JSON.stringify([fake.state.storage, fake.state.session])).not.toContain(password);
  });

  it("follows a saved default on the other connection", async () => {
    const h = fixture({
      siteDefaults: [liveDefault({ userId: other.userId })],
      bindings: [{ ...savedBinding, userId: other.userId }],
    });
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));
    expect(typed()).toEqual([password.replace(connectionId, other.connectionId)]);
    expect(h.mine.field).not.toHaveBeenCalled();
  });

  it("starts no login when two accounts match and none is the default", async () => {
    const h = fixture({ siteDefaults: [] });
    await h.hello();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(recorded()).toEqual([]);
    expect(h.mine.field).not.toHaveBeenCalled();
    expect(h.theirs.field).not.toHaveBeenCalled();
  });

  it("uses a sole match only while every other connection can be read", async () => {
    const h = fixture({ siteDefaults: [] }, [[loginItem()], []]);
    h.theirs.scan.mockRejectedValue(new Error("synthetic outage"));
    await h.hello();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(recorded()).toEqual([]);
    expect(h.mine.field).not.toHaveBeenCalled();

    const well = fixture({ siteDefaults: [] }, [[loginItem()], []]);
    await well.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));
    expect(typed()).toEqual([password]);
  });

  it("drops a value when the connection not in use changes during its read", async () => {
    const h = fixture();
    h.mine.field.mockImplementationOnce(async () => {
      h.theirs.change([]);
      return { kind: "text", value: password };
    });
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ outcome: "policy-changed" }]));
    expect(h.mine.field).toHaveBeenCalledTimes(1);
    expect(typed()).toEqual([]);
  });

  it("ends a read after 15 seconds and never types its late value", async () => {
    const h = fixture();
    const late = Promise.withResolvers<unknown>();
    const signals: (AbortSignal | undefined)[] = [];
    h.mine.field.mockImplementationOnce(async (_snapshot, _id, _slot, _code, signal) => {
      signals.push(signal);
      return late.promise;
    });
    // The first read answers only while the next one runs.
    h.mine.field.mockImplementationOnce(async () => {
      late.resolve({ kind: "text", value: "synthetic late value" });
      await late.promise;
      return { kind: "text", value: password };
    });
    const started = Date.now();
    await h.hello();
    await vi.waitFor(
      () =>
        expect(h.report).toHaveBeenCalledWith(
          expect.objectContaining({
            state: "retryable",
            outcome: "timeout",
            cause: "operation-invalid",
          }),
        ),
      { timeout: 60_000 },
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(15_000);
    expect(signals[0]?.aborted).toBe(true);
    await vi.waitFor(() =>
      expect(recorded()).toMatchObject([{ state: "authenticated", retries: 1 }]),
    );
    expect(typed()).toEqual([password]);
  });

  it("gives no value once the page or the launch is gone", async () => {
    for (const end of ["page", "launch"] as const) {
      reset();
      const h = fixture();
      h.mine.field.mockImplementationOnce(async () => {
        if (end === "launch") h.launch.ready = false;
        else closeTab();
        return { kind: "text", value: password };
      });
      // eslint-disable-next-line no-await-in-loop
      await h.hello();
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() => expect(h.mine.field).toHaveBeenCalledTimes(1));
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(1_000);
      expect(typed()).toEqual([]);
    }
  });

  it.each([
    ["has no username", {}, loginItem({ username: false })],
    [
      "excludes its username",
      { itemPolicies: [liveItemPolicy(itemId, { excludedFields: ["login.username"] })] },
      loginItem(),
    ],
  ])("still types the password of an item that %s", async (_name, settings, item) => {
    const h = fixture(settings, [[item], []]);
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));
    expect(typed()).toEqual([password]);
    expect(h.mine.field.mock.calls.map(([, , slot]) => slot)).not.toContain("login.username");
  });

  it("signs in on the retry though the host reports the cancelled read late", async () => {
    const h = fixture();
    const scan = h.mine.scan.getMockImplementation()!;
    h.mine.field.mockImplementationOnce(
      (_snapshot, _id, _slot, _code, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            h.mine.scan.mockImplementation(async (...args) => {
              await wait(200);
              return scan(...args);
            });
            // While the first scan of the retry would run.
            setTimeout(() => reject(new Error("synthetic cancellation")), 150);
          });
        }),
    );
    await h.hello();
    await vi.waitFor(
      () => expect(recorded()).toMatchObject([{ state: "authenticated", retries: 1 }]),
      { timeout: 60_000 },
    );
    expect(typed()).toEqual([password]);
  });

  // The page may show another account, so the password must wait for the username.
  it.each([
    ["expires", { state: "authenticated", retries: 1 }, 1],
    ["fails", { outcome: "policy-changed" }, 0],
  ] as const)("types nothing uncompared when the username read %s", async (how, ended, fills) => {
    const h = fixture();
    const answer = h.mine.field.getMockImplementation()!;
    let refused = 0;
    h.mine.field.mockImplementation(async (...args) => {
      if (args[2] !== "login.username" || refused > 0) return answer(...args);
      refused += 1;
      expect(typed()).toEqual([]);
      if (how === "expires") return new Promise(() => {});
      throw new Error("synthetic outage");
    });
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([ended]), { timeout: 60_000 });
    expect(refused).toBe(1);
    expect(typed()).toEqual(Array.from({ length: fills }, () => password));
  });

  it.each([
    ["fail", async () => Promise.reject(new Error("synthetic storage failure")), "policy-changed"],
    ["never answer", () => new Promise<never>(() => {}), undefined],
  ])("types nothing uncompared when the settings %s", async (_how, broken, outcome) => {
    const h = fixture();
    let started = false;
    h.fields.mockImplementation(async (request, scope) => {
      if (request.fieldId === "login.username" && !started) {
        started = true;
        h.readSettings.mockImplementationOnce(broken);
      }
      return h.managed.fields(request, scope);
    });
    await h.hello();
    await vi.waitFor(
      () =>
        expect(recorded()).toMatchObject([
          outcome ? { outcome } : { state: "authenticated", retries: 1 },
        ]),
      { timeout: 60_000 },
    );
    expect(started).toBe(true);
    expect(typed()).toEqual(outcome ? [] : [password]);
  });

  it("answers no read outside a running login", async () => {
    const h = fixture();
    const { connections } = await h.managed.metadata.catalog(h.settings);
    const connection = connections[0]!;
    const request = { account: { origin, connectionId, itemId }, connection };
    await expect(h.managed.fields({ ...request, fieldId: "login.password" })).rejects.toThrow(
      "Unavailable remote value",
    );
    expect(h.mine.field).not.toHaveBeenCalled();
  });
});

describe("the account a page names among managed accounts", () => {
  beforeEach(reset);
  afterEach(() => {
    fake.state.siteAccount = { ok: false };
    closeTab();
  });
  const id = (index: number) => `80000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  const items = (count: number, from = 0) =>
    Array.from({ length: count }, (_, index) => loginItem({ id: id(from + index) }));
  const compared = () =>
    fake.state.messages.filter((message) => message.type === "login.site.account");
  function ambiguous(
    accounts: Parameters<typeof fixture>[1],
    overrides: Parameters<typeof fixture>[0] = {},
  ) {
    const h = fixture({ siteDefaults: [], bindings: [], ...overrides }, accounts);
    h.recipes.recipe.mockResolvedValue(
      parseLoginRecipe({
        ...recipe,
        slots: ["username", "password"],
        steps: [
          {
            kind: "fill",
            path: "/signin",
            fields: [
              { slot: "username", target: target("email") },
              { slot: "password", target: target("password") },
            ],
          },
          recipe.steps[1]!,
        ],
      }),
    );
    return h;
  }

  it("reads 32 usernames with one exchange per connection and signs in with the named one", async () => {
    const h = ambiguous([items(30), items(2, 30)]);
    fake.state.siteAccount = { ok: true, index: 31 };
    await h.hello();
    expect(compared()).toHaveLength(1);
    expect((compared()[0] as { usernames?: string[] }).usernames).toEqual([
      ...items(30).map((item) => `synthetic ${connectionId} ${item.id}`),
      ...items(2, 30).map((item) => `synthetic ${other.connectionId} ${item.id}`),
    ]);
    expect(h.mine.usernames).toHaveBeenCalledTimes(1);
    expect(h.theirs.usernames).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(recorded()).toMatchObject([
        { account: { connectionId: other.connectionId, itemId: id(31) }, state: "authenticated" },
      ]),
    );
    expect(h.mine.field).not.toHaveBeenCalled();
    const kept = JSON.stringify([fake.state.storage, fake.state.session]);
    expect(kept).not.toContain(`synthetic ${connectionId}`);
  });

  it.each([
    ["the read fails", async () => Promise.reject(new Error("synthetic outage"))],
    ["an answer is missing", async () => []],
    [
      "there are too many answers",
      async () => [1, 2].map((value) => ({ kind: "text", value: `synthetic ${value}` })),
    ],
    ["an answer is no text", async () => [{ kind: "boolean", checked: true }]],
    ["an answer is empty", async () => [{ kind: "text", value: "" }]],
  ])("compares nothing when %s", async (_name, answer) => {
    const h = ambiguous([items(1), items(1, 1)]);
    fake.state.siteAccount = { ok: true, index: 0 };
    h.theirs.usernames.mockImplementation(answer);
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    expect(compared()).toEqual([]);
    expect(recorded()).toEqual([]);
  });

  it.each([
    ["another connection changes", (h: ReturnType<typeof fixture>) => h.theirs.change(items(1, 1))],
    ["the launch ends", (h: ReturnType<typeof fixture>) => void (h.launch.ready = false)],
    ["the page goes", () => closeTab()],
    [
      "the settings turn an account off",
      (h: ReturnType<typeof fixture>) =>
        void (h.settings.settings.accountPolicies = [liveAccountPolicy()]),
    ],
  ])("compares nothing when %s during the read", async (_name, end) => {
    const h = ambiguous([items(2), items(1, 2)]);
    fake.state.siteAccount = { ok: true, index: 0 };
    const answer = h.mine.usernames.getMockImplementation()!;
    h.mine.usernames.mockImplementation(async (...args) => {
      end(h);
      return answer(...args);
    });
    await h.hello();
    expect(h.mine.usernames).toHaveBeenCalledTimes(1);
    expect(compared()).toEqual([]);
    expect(recorded()).toEqual([]);
  });

  it("gives another document of the same tab nothing", async () => {
    const h = ambiguous([items(2), []]);
    fake.state.siteAccount = { ok: true, index: 0 };
    const answer = h.mine.usernames.getMockImplementation()!;
    h.mine.usernames.mockImplementationOnce(async (...args) => {
      h.mine.usernames.mockRejectedValue(new Error("synthetic outage"));
      await h.hello({ documentId: "next-document" });
      return answer(...args);
    });
    await h.hello();
    expect(h.mine.usernames).toHaveBeenCalledTimes(2);
    expect(compared()).toEqual([]);
  });

  it("asks for no username the settings exclude", async () => {
    const h = ambiguous([items(2), []], {
      itemPolicies: [liveItemPolicy(id(1), { excludedFields: ["login.username"] })],
    });
    fake.state.siteAccount = { ok: true, index: 0 };
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    expect(h.mine.usernames).not.toHaveBeenCalled();
    expect(compared()).toEqual([]);
  });

  it("ends the read after 15 seconds", async () => {
    const h = ambiguous([items(2), []]);
    fake.state.siteAccount = { ok: true, index: 0 };
    const signals: (AbortSignal | undefined)[] = [];
    h.mine.usernames.mockImplementation((_snapshot, _ids, signal) => {
      signals.push(signal);
      return new Promise(() => {});
    });
    const started = Date.now();
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(15_000);
    expect(signals.map((signal) => signal?.aborted)).toEqual([true]);
    expect(compared()).toEqual([]);
  });

  it("keeps the metadata read after a cancelled one whose failure comes late", async () => {
    const h = ambiguous([items(2), []]);
    const scan = h.mine.scan.getMockImplementation()!;
    h.mine.usernames.mockImplementationOnce(
      (_snapshot, _ids, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            h.mine.scan.mockImplementation(async (...args) => {
              await wait(200);
              return scan(...args);
            });
            // While the next scan would run.
            setTimeout(() => reject(new Error("synthetic cancellation")), 150);
          });
        }),
    );
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    const { connections } = await h.managed.metadata.catalog(h.settings);
    expect(connections.map(({ state }) => state)).toEqual(["ready", "ready"]);
  });

  it("splits more than 32 usernames of one connection", async () => {
    const h = ambiguous([items(33), []]);
    const { connections } = await h.managed.metadata.catalog(h.settings);
    const page = {
      document: { tabId: 1, frameId: 0, documentId: "document", origin },
      topDocumentId: "document",
      url: `${origin}/signin`,
      topUrl: `${origin}/signin`,
      incognito: false,
    };
    const reads = items(33).map((item) => ({ connection: connections[0]!, itemId: item.id }));
    const answer = await h.managed.usernames(reads.toReversed(), { page: () => page });
    expect(answer).toEqual(
      reads.toReversed().map(({ itemId: of }) => `synthetic ${connectionId} ${of}`),
    );
    expect(h.mine.usernames.mock.calls.map(([, ids]) => ids.length)).toEqual([32, 1]);
    // An older snapshot, another account and an item that does not match get nothing.
    for (const connection of [
      { ...connections[0]!, snapshotId: snapshotOf(9) },
      { ...connections[0]!, userId: other.userId },
    ])
      // eslint-disable-next-line no-await-in-loop
      await expect(
        h.managed.usernames([{ connection, itemId: id(0) }], { page: () => page }),
      ).rejects.toThrow("Unavailable remote value");
    expect(
      await h.managed.usernames([{ connection: connections[0]!, itemId: id(99) }], {
        page: () => page,
      }),
    ).toEqual([undefined]);
    expect(h.mine.usernames).toHaveBeenCalledTimes(2);
  });
});

describe("the account an agent names", () => {
  beforeEach(reset);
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
  ) {
    const named = vi.fn(async () => accounts);
    const told: (AgentNotice | undefined)[] = [];
    const tell = vi.fn(async (_tab: number, notice: AgentNotice | undefined) => {
      told.push(notice);
    });
    const h = fixture({ siteDefaults: [], bindings: [], ...overrides }, [left, []], undefined, {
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
    expect(h.told[0]?.accounts).toHaveLength(20);
    expect(h.told[0]?.more).toBe(3);
  });

  it("names the accounts without usernames that the settings exclude or that fail", async () => {
    const h = agentFixture([], {
      itemPolicies: [liveItemPolicy(id(1), { excludedFields: ["login.username"] })],
    });
    h.mine.usernames.mockRejectedValue(new Error("synthetic outage"));
    await h.hello();
    await vi.waitFor(() => expect(h.told).toHaveLength(1));
    expect(h.mine.usernames.mock.calls[0]?.[1]).toEqual([id(2), id(3)]);
    expect(h.told[0]?.accounts.map(({ username }) => username)).toEqual([null, null, null]);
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
      expect(h.told).toEqual([{ site, state: "choose_account", accounts: [listed(1), listed(3)] }]),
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
      ...items(2),
      elsewhere,
    ]);
    await h.hello();
    await signedIn(id(1));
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

describe("a login with the local vault", () => {
  beforeEach(reset);
  afterEach(closeTab);

  it("still waits longer than 15 seconds for a value", async () => {
    const h = harness();
    h.fields.mockImplementationOnce(async () => {
      await wait(16_000);
      return password;
    });
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 60_000,
    });
    expect(typed()).toEqual([password]);
    expect(h.fields).toHaveBeenCalledTimes(1);
  });

  it("still types the password when the username cannot be read", async () => {
    const h = harness({}, { username: true });
    h.fields.mockImplementation(async ({ fieldId }) => {
      if (fieldId === "login.username") throw new Error("synthetic local failure");
      return password;
    });
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));
    expect(typed()).toEqual([password]);
    expect(h.fields.mock.calls.map(([{ fieldId }]) => fieldId)).toContain("login.username");
  });
});

describe("the managed catalog for the settings", () => {
  it("reads only accounts turned on and keeps the others named", async () => {
    const h = fixture({ accountPolicies: [liveAccountPolicy()] });
    const { connections } = await h.managed.metadata.catalog(h.settings);
    expect(connections).toMatchObject([
      { id: connectionId, state: "ready", userId, items: [{ id: itemId }] },
      { id: other.connectionId, state: "unavailable", lockedUserId: other.userId, items: [] },
    ]);
    expect(h.theirs.scan).not.toHaveBeenCalled();
  });

  it("shares a read among waiting callers without refusing the one that runs", async () => {
    const h = fixture();
    const first = h.managed.metadata.catalog(h.settings);
    await vi.waitFor(() => expect(h.mine.scan).toHaveBeenCalledTimes(1));
    const rest = [1, 2, 3].map(() => h.managed.metadata.catalog(h.settings));
    for (const { connections } of await Promise.all([first, ...rest]))
      expect(connections.map(({ state }) => state)).toEqual(["ready", "ready"]);
    expect(h.mine.scan).toHaveBeenCalledTimes(2);
  });

  it("drops the held metadata when the launch is not ready or a read fails", async () => {
    const h = fixture();
    const read = () => h.managed.metadata.catalog(h.settings);
    const matched = () => h.managed.uris(connectionId, `${origin}/signin`);
    await read();
    expect(await matched()).toMatchObject({ ok: true, data: { candidates: [{ itemId }] } });
    h.launch.ready = false;
    expect((await read()).connections[0]).toMatchObject({ state: "unavailable", items: [] });
    expect(h.mine.scan).toHaveBeenCalledTimes(1);
    expect(await matched()).toBeUndefined();
    h.launch.ready = true;
    await read();
    expect(await matched()).toMatchObject({ ok: true, data: { candidates: [{ itemId }] } });
    h.mine.scan.mockRejectedValueOnce(new Error("synthetic outage"));
    await read();
    expect(await matched()).toBeUndefined();
  });

  it.each([
    ["never answers", undefined],
    ["reports its cancellation late", 500],
  ])("closes a connection that %s for 15 seconds, then recovers", async (_name, delay) => {
    const h = fixture();
    const scan = h.theirs.scan.getMockImplementation()!;
    h.theirs.scan.mockImplementationOnce(
      (_previous, signal) =>
        new Promise((_resolve, reject) => {
          if (delay)
            signal?.addEventListener("abort", () =>
              setTimeout(() => reject(new Error("synthetic cancellation")), delay),
            );
        }),
    );
    // The next scan must not start before that report, or it would be discarded.
    h.theirs.scan.mockImplementation(async (...args) => {
      await wait(700);
      return scan(...args);
    });
    const states = async () =>
      (await h.managed.metadata.catalog(h.settings)).connections.map(({ state }) => state);
    expect(await states()).toEqual(["ready", "unavailable"]);
    expect(await h.managed.uris(other.connectionId, `${origin}/signin`)).toBeUndefined();
    expect(await states()).toEqual(["ready", "ready"]);
  });

  it("stays closed once the launch reports another enrollment", async () => {
    const h = fixture();
    const [registration] = h.launch.connections;
    h.launch.connections[0] = { ...registration!, keyGeneration: snapshotOf(9) };
    const states = async () =>
      (await h.managed.metadata.catalog(h.settings)).connections.map(({ state }) => state);
    expect(await states()).toEqual(["unavailable", "unavailable"]);
    h.launch.connections[0] = registration!;
    expect(await states()).toEqual(["unavailable", "unavailable"]);
  });
});

describe("a page of a new site sent from a managed browser", () => {
  beforeEach(reset);
  afterEach(closeTab);

  it.each([
    ["is sent with the usernames of every connection hidden", false],
    ["is not sent when a connection answers only once its items were looked for", true],
  ])("%s", async (_label, late) => {
    const generate = vi.fn<LoginGeneration["generate"]>(async () => ({ ok: false }) as never);
    const h = fixture({ siteDefaults: [], bindings: [] }, undefined, {
      available: async () => true,
      generate,
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
      judge: vi.fn<LoginGeneration["judge"]>(),
      slotFields: async () => undefined,
    });
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.starts.mockResolvedValue([]);
    const names = [connectionId, other.connectionId].map((id) => `synthetic ${id} ${itemId}`);
    fake.state.extracted = {
      login: {
        ok: true,
        observation: {
          version: 1,
          origin,
          path: "/signin",
          language: "en",
          complete: true,
          headings: names.map((name) => `Not ${name}?`),
          candidates: [
            { id: "c1", role: "email", target: target("user"), autocomplete: "username" },
            { id: "c2", role: "password", target: target("password") },
            { id: "c3", role: "button", target: target("login"), label: "Sign in" },
          ],
        },
      },
    };
    const scan = h.theirs.scan.getMockImplementation()!;
    h.theirs.scan.mockImplementation(async (...args) => {
      if (late && !fake.state.messages.some((sent) => sent.type === "login.extract"))
        throw new Error("synthetic outage");
      return scan(...args);
    });
    expect(await h.signIn()).toEqual({ ok: false, reason: "generating" });
    if (late) {
      await vi.waitFor(() =>
        expect(h.report).toHaveBeenCalledWith(
          expect.objectContaining({ type: "generation", reason: "username-unread" }),
        ),
      );
      expect(generate).not.toHaveBeenCalled();
      return;
    }
    await vi.waitFor(() => expect(generate).toHaveBeenCalledOnce());
    expect(generate.mock.calls[0]![0].observation.headings).toEqual([
      "Not [account]?",
      "Not [account]?",
    ]);
  });
});
