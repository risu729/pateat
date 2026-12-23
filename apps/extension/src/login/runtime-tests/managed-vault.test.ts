import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalSettings, SettingsResponse } from "@pateat/contracts";
import { login as managedItem } from "../../vault/__fixtures__/recludat";
import type { RecludatCatalog, RecludatClient, RecludatItem } from "../../vault/recludat";
import type { RecludatHost } from "../../vault/recludat-session";
import type { LoginReport } from "../runtime/report";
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
} = createRuntimeTestHarness(fake);
const attempts = "pateat.login-attempts.v5";
const keyGeneration = "33333333-3333-4333-8333-333333333333";
const other = { connectionId: "other-connection", userId: "70000000-0000-4000-8000-000000000003" };
const generation = (index: number) => `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`;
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
    snapshotId: generation(index),
    content: String(index).repeat(64),
  });
  const scan = vi.fn<RecludatHost["scan"]>(async (previous) =>
    previous?.snapshotId === generation(index)
      ? { kind: "unchanged", revision: revision() }
      : {
          kind: "catalog",
          revision: revision(),
          catalog: {
            ...account,
            keyGeneration,
            snapshotId: generation(index),
            items: structuredClone(items),
            uriContext: { defaultMatch: 0, equivalentDomains: [] },
          } satisfies RecludatCatalog,
        },
  );
  const field = vi.fn<RecludatClient["field"]>(async (_snapshot, _id, slot) => ({
    kind: "text",
    value: `synthetic ${account.connectionId} ${slot}`,
  }));
  const host: RecludatHost = {
    ...account,
    server: "cloud-us",
    keyGeneration,
    scan,
    selection: () => ({ field, assertion: async () => undefined }),
  };
  return {
    host,
    scan,
    field,
    change(changed: RecludatItem[]) {
      items = changed;
      index += 1;
    },
  };
}

function fixture(
  overrides: Partial<LocalSettings> = {},
  [left, right]: [RecludatItem[], RecludatItem[]] = [[loginItem()], [loginItem()]],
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
    { report, uris: (...args) => managed.uris(...args) },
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
    h.launch.connections[0] = { ...registration!, keyGeneration: generation(9) };
    const states = async () =>
      (await h.managed.metadata.catalog(h.settings)).connections.map(({ state }) => state);
    expect(await states()).toEqual(["unavailable", "unavailable"]);
    h.launch.connections[0] = registration!;
    expect(await states()).toEqual(["unavailable", "unavailable"]);
  });
});
