import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SettingsResponse } from "@pateat/contracts";
import { login as managedItem } from "../../vault/__fixtures__/recludat";
import type { RecludatItem } from "../../vault/recludat";
import { keyGeneration, registered } from "./managed-host";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
const { createRecludatLogin, HELD_MS } = await import("../../vault/recludat-login");
const { createRuntimeTestHarness } = await import("./harness");

const { harness, origin, connectionId, itemId, userId, liveAccountPolicy } =
  createRuntimeTestHarness(fake);
const loginItem = (changes: Partial<RecludatItem> = {}) =>
  managedItem({
    id: itemId,
    uris: [{ uri: `${origin}/`, match: null }],
    fields: [],
    credentials: [],
    ...changes,
  });

/** The one connection of Lustret's browser. Each request to it reads the whole vault anew. */
function fixture(items = [loginItem()]) {
  const vault = registered({ connectionId, userId }, items);
  const { server } = vault.host;
  const registration = { connectionId, server, userId, keyGeneration };
  const launch = { ready: true, connections: [registration] };
  const heldSettings = vi.fn(async (): Promise<SettingsResponse | undefined> => {
    const snapshot = structuredClone(h.settings);
    const catalog = await managed.heldCatalog(snapshot);
    return catalog && { version: 1, ok: true, snapshot, catalog };
  });
  const h = harness(
    { accountPolicies: [liveAccountPolicy()] },
    {
      uris: (...args) => managed.uris(...args),
      usernames: (...args) => managed.usernames(...args),
      heldSettings: () => heldSettings(),
    },
  );
  const managed = createRecludatLogin({
    hosts: [vault.host],
    launch: async () => structuredClone(launch),
    settings: async () => structuredClone(h.settings.settings),
    regex: { run: async () => new Map() },
  });
  h.store.handle.mockImplementation(async (): Promise<SettingsResponse> => ({
    version: 1,
    ok: true,
    snapshot: structuredClone(h.settings),
    catalog: await managed.metadata.catalog(structuredClone(h.settings)),
  }));
  h.fields.mockImplementation(managed.fields);
  /** Runs `event` right after the check before the wait for the step's elements. */
  const afterCheck = (event: () => void) => {
    const read = heldSettings.getMockImplementation()!;
    heldSettings.mockImplementationOnce(async () => {
      const held = await read();
      event();
      return held;
    });
  };
  return { ...h, vault, managed, launch, heldSettings, afterCheck };
}

const recorded = () =>
  (fake.state.storage["pateat.login-attempts.v5"] ?? []) as Record<string, unknown>[];
const sent = () => fake.state.messages.filter((message) => message.type === "login.execute");

describe("the reads of a managed vault in one login", () => {
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.present = undefined;
    fake.state.signs = undefined;
    fake.state.pageChanges = undefined;
  });
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  it("reads the vault once for each value and before and after each step", async () => {
    const h = fixture();
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));
    // The password, and the username that the page is compared with.
    expect(h.vault.field.mock.calls.map(([, , slot]) => slot)).toEqual([
      "login.password",
      "login.username",
    ]);
    // The start, and twice each for the fill and the press. Reading the page takes none.
    expect(h.vault.scan).toHaveBeenCalledTimes(5);
    expect(h.heldSettings).toHaveBeenCalledTimes(5);
  });

  /**
   * A login whose page shows a CAPTCHA after the press, once it has read the page often: the
   * page's reading changes all the time, so each of its waits for the CAPTCHA ends at once.
   */
  async function waiting() {
    fake.state.present = new Set(["password", "login"]);
    fake.state.signs = {
      password: true,
      code: false,
      captcha: true,
      captchaUnsolved: true,
      invalid: false,
      alert: false,
    };
    let changes = 0;
    fake.state.pageChanges = () => (changes += 1);
    const h = fixture();
    await h.hello();
    const states = () => fake.state.messages.filter(({ type }) => type === "login.state").length;
    await vi.waitFor(() => expect(states()).toBeGreaterThan(20));
    return { ...h, states };
  }

  it("reads the vault only every 30 seconds while it waits for its page", async () => {
    const h = await waiting();
    const scans = h.vault.scan.mock.calls.length;
    const states = h.states();
    // The clock of these tests jumps from one timer to the next.
    await new Promise((resolve) => setTimeout(resolve, 4 * HELD_MS));
    expect(h.states() - states).toBeGreaterThan(100);
    const reads = h.vault.scan.mock.calls.length - scans;
    expect(reads).toBeGreaterThanOrEqual(3);
    expect(reads).toBeLessThanOrEqual(5);
  });

  it("ends a wait within 30 seconds once its item was removed", async () => {
    const h = await waiting();
    const from = Date.now();
    h.vault.change([]);
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ outcome: "policy-changed" }]), {
      timeout: 2 * HELD_MS,
    });
    expect(Date.now() - from).toBeLessThan(HELD_MS + 2_000);
  });

  it.each([
    ["the time of one operation", 3_000],
    ["that time for a single check", 9_000],
  ])("signs in while eight other tabs read the vault for longer than %s", async (_what, takes) => {
    const h = fixture();
    // The client sends one request at a time, and each of them reads the whole vault.
    let last: Promise<unknown> = Promise.resolve();
    let running = 0;
    const request = <Args extends unknown[], T>(answer: (...args: Args) => Promise<T>) =>
      vi.fn(async (...args: Args) => {
        running += 1;
        expect(running).toBe(1);
        const turn = last.then(() => new Promise((resolve) => setTimeout(resolve, takes)));
        last = turn;
        await turn;
        running -= 1;
        return answer(...args);
      });
    h.vault.scan.mockImplementation(request(h.vault.scan.getMockImplementation()!));
    h.vault.field.mockImplementation(request(h.vault.field.getMockImplementation()!));
    h.vault.usernames.mockImplementation(request(h.vault.usernames.getMockImplementation()!));
    const catalog = () => h.managed.metadata.catalog(structuredClone(h.settings));
    const page = {
      document: { tabId: 2, frameId: 0, documentId: "other", origin },
      topDocumentId: "other",
      url: `${origin}/signin`,
      topUrl: `${origin}/signin`,
      incognito: false,
    };
    const tab = async () => {
      for (let round = 0; round < 3; round += 1) {
        // eslint-disable-next-line no-await-in-loop
        const [connection] = (await catalog()).connections;
        expect(connection).toMatchObject({ state: "ready" });
        // eslint-disable-next-line no-await-in-loop
        const names = await h.managed.usernames([{ connection: connection!, itemId }], {
          page: () => page,
        });
        expect(names).toEqual([`synthetic ${connectionId} ${itemId}`]);
      }
    };
    const others = Promise.all(Array.from({ length: 8 }, tab));
    await h.hello();
    await vi.waitFor(
      () => expect(recorded()).toMatchObject([{ state: "authenticated", retries: 0 }]),
      { timeout: 900_000 },
    );
    await others;
  });

  it("starts no read whose passkey request ended while it waited", async () => {
    const h = fixture();
    const catalog = h.managed.metadata.catalog(structuredClone(h.settings));
    const [connection] = (await catalog).connections;
    const page = {
      document: { tabId: 1, documentId: "document", origin },
      url: `${origin}/signin`,
      incognito: false,
      rpId: new URL(origin).hostname,
    } as Parameters<typeof h.managed.passkeys.usernames>[3];
    const running = h.managed.metadata.catalog(structuredClone(h.settings));
    const ended = new AbortController();
    const queued = h.managed.passkeys.usernames(connection!, [itemId], ended.signal, page);
    ended.abort();
    await expect(queued).rejects.toThrow("Unavailable remote value");
    await running;
    expect(h.vault.usernames).not.toHaveBeenCalled();
    expect((await h.managed.metadata.catalog(h.settings)).connections).toMatchObject([
      { state: "ready" },
    ]);
  });

  it("goes on with a vault that changed elsewhere before the step", async () => {
    const h = fixture();
    h.afterCheck(() => h.vault.change([loginItem(), loginItem({ id: userId, uris: [] })]));
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));
    expect(sent()).toHaveLength(2);
  });

  it.each([
    ["was deleted", []],
    ["no longer matches the page", [loginItem({ uris: [] })]],
  ])("types nothing once the item %s, though the held catalog has it", async (_how, items) => {
    const h = fixture();
    h.afterCheck(() => h.vault.change(items));
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ outcome: "policy-changed" }]));
    expect(h.vault.field).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
  });

  it("types no value of a vault that changed while it was read", async () => {
    const h = fixture();
    const answer = h.vault.field.getMockImplementation()!;
    h.vault.field.mockImplementationOnce(async (...args) => {
      h.vault.change([loginItem()]);
      return answer(...args);
    });
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ outcome: "policy-changed" }]));
    expect(sent()).toEqual([]);
  });

  it("holds nothing once the host refused a value, which may be a revocation", async () => {
    const h = fixture();
    h.vault.field.mockRejectedValueOnce(new Error("revoked"));
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ outcome: "policy-changed" }]));
    expect(await h.managed.heldCatalog(structuredClone(h.settings))).toBeUndefined();
    expect(sent()).toEqual([]);
  });

  it("holds nothing before a read, after a failed one or for a launch that is not ready", async () => {
    const h = fixture();
    const held = () => h.managed.heldCatalog(structuredClone(h.settings));
    const read = () => h.managed.metadata.catalog(structuredClone(h.settings));
    expect(await held()).toBeUndefined();
    const catalog = await read();
    expect(await held()).toEqual(catalog);
    h.launch.ready = false;
    expect(await held()).toBeUndefined();
    h.launch.ready = true;
    expect(await held()).toEqual(catalog);
    h.vault.scan.mockRejectedValueOnce(new Error("revoked"));
    await read();
    expect(await held()).toBeUndefined();
    h.vault.change([]);
    expect(await read()).toMatchObject({ connections: [{ items: [] }] });
    expect(await held()).toMatchObject({ connections: [{ items: [] }] });
  });
});
