import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultSettings, type SettingsSnapshot } from "@pateat/contracts";
import {
  connection,
  itemId,
  keyGeneration,
  login,
  origin,
  rpId,
  snapshotId,
  url,
} from "./__fixtures__/recludat";
import { setAccountPolicy } from "./__fixtures__/policy";
import { createManagedVault, heldSettings } from "./managed";
import type { RecludatHost } from "./recludat-session";

vi.mock("wxt/browser", () => ({ browser: {} }));
const connectionId = "primary";
const { server, userId } = connection;
const revision = { snapshotId, keyGeneration, content: "a".repeat(64) };
const scan = vi.fn<RecludatHost["scan"]>(async (previous) =>
  previous
    ? { kind: "unchanged", revision }
    : {
        kind: "catalog",
        revision,
        catalog: {
          connectionId,
          userId,
          snapshotId,
          keyGeneration,
          items: [login()],
          uriContext: { defaultMatch: 0, equivalentDomains: [] },
        },
      },
);
const host: RecludatHost = {
  connectionId,
  server,
  userId,
  keyGeneration,
  scan,
  selection: () => {
    throw new Error("synthetic");
  },
};

const settings = createDefaultSettings({ connections: [] });
setAccountPolicy(settings, connection);
const snapshot = { revision: 1, settings } as unknown as SettingsSnapshot;

function vault(connect: () => Promise<RecludatHost>, ready = true) {
  const state = { ready };
  const managed = createManagedVault({
    ready: async () => state.ready,
    settings: async () => structuredClone(settings),
    connect,
    regex: { run: async () => new Map() },
  });
  return { state, managed };
}

describe("the vault of a managed browser", () => {
  afterEach(() => {
    scan.mockClear();
  });

  it("asks the host once and serves its account", async () => {
    const connect = vi.fn(async () => host);
    const { managed } = vault(connect);
    expect(connect).not.toHaveBeenCalled();
    const { connections } = await managed.catalog(snapshot);
    expect(connections).toMatchObject([{ id: connectionId, state: "ready", userId, snapshotId }]);
    expect(await managed.uris(connectionId, url)).toMatchObject({
      ok: true,
      data: { candidates: [{ itemId }] },
    });
    expect(managed.snapshotCurrent(connectionId, snapshotId)).toBe(true);
    expect(managed.snapshotCurrent(connectionId, itemId)).toBe(false);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("repeats the last answer without asking the host", async () => {
    const connect = vi.fn(async () => host);
    const { managed, state } = vault(connect);
    expect(await managed.heldCatalog(snapshot)).toBeUndefined();
    expect(connect).not.toHaveBeenCalled();
    const read = await managed.catalog(snapshot);
    expect(await managed.heldCatalog(snapshot)).toEqual(read);
    expect(scan).toHaveBeenCalledTimes(1);
    state.ready = false;
    expect(await managed.heldCatalog(snapshot)).toBeUndefined();
  });

  it("reads nothing before the settings of this browser start", async () => {
    const { managed, state } = vault(async () => host, false);
    const states = async () =>
      (await managed.catalog(snapshot)).connections.map((entry) => entry.state);
    expect(await states()).toEqual(["unavailable"]);
    expect(scan).not.toHaveBeenCalled();
    state.ready = true;
    expect(await states()).toEqual(["ready"]);
  });

  it("offers no account without a host and asks it again on the next use", async () => {
    const connect = vi.fn(async () => host).mockRejectedValue(new Error("synthetic"));
    const { managed } = vault(connect);
    expect(await managed.catalog(snapshot)).toEqual({ connections: [] });
    expect(await managed.uris(connectionId, url)).toBeUndefined();
    expect(managed.snapshotCurrent(connectionId, snapshotId)).toBe(false);
    await expect(managed.fields({} as never)).rejects.toThrow(/./u);
    await expect(managed.usernames([], {} as never)).rejects.toThrow(/./u);
    connect.mockResolvedValue(host);
    expect((await managed.catalog(snapshot)).connections).toHaveLength(1);
    expect(connect).toHaveBeenCalledTimes(5);
  });

  it("answers a read of the settings from the held metadata while there is any", async () => {
    const { state, managed } = vault(async () => host);
    const answer = { version: 1, ok: false, code: "storage-unavailable" };
    const handle = vi.fn(async (_value: unknown) => answer as never);
    const held = heldSettings({ read: async () => snapshot, handle }, managed);
    const get = { version: 1, type: "settings.get" };
    // Nothing was read yet.
    expect(await held.handle(get)).toBe(answer);
    const catalog = await managed.catalog(snapshot);
    scan.mockClear();
    expect(await held.handle(get)).toEqual({ version: 1, ok: true, snapshot, catalog });
    expect(scan).not.toHaveBeenCalled();
    expect(handle).toHaveBeenCalledOnce();
    // A change is the store's, and so is a read once the launch may read nothing.
    expect(await held.handle({ version: 1, type: "settings.save" })).toBe(answer);
    state.ready = false;
    expect(await held.handle(get)).toBe(answer);
    expect(handle).toHaveBeenCalledTimes(3);
  });

  it("answers from no read that began before the time the caller names", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { managed } = vault(async () => host);
      const handle = vi.fn(async () => ({}) as never);
      const held = heldSettings({ read: async () => snapshot, handle }, managed);
      const began = Date.now();
      // The read ends a second after it began, and its beginning counts.
      scan.mockImplementationOnce(async (...args) => {
        vi.advanceTimersByTime(1_000);
        return scan.getMockImplementation()!(...args);
      });
      const catalog = await managed.catalog(snapshot);
      expect(Date.now()).toBe(began + 1_000);
      const answer = { version: 1, ok: true, snapshot, catalog };
      for (const since of [undefined, began - 1, began]) {
        // eslint-disable-next-line no-await-in-loop
        expect(await managed.heldCatalog(snapshot, since)).toEqual(catalog);
        // eslint-disable-next-line no-await-in-loop
        expect(await held.get(since)).toEqual(answer);
      }
      for (const since of [began + 1, began + 1_000, began + 2_000]) {
        // eslint-disable-next-line no-await-in-loop
        expect(await managed.heldCatalog(snapshot, since)).toBeUndefined();
        // eslint-disable-next-line no-await-in-loop
        expect(await held.get(since)).toBeUndefined();
      }
      // A new read answers again.
      vi.advanceTimersByTime(1_000);
      await managed.catalog(snapshot);
      expect(await held.get(began + 2_000)).toEqual(answer);
      expect(handle).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("looks up an item's passkeys without asking the host, once it read the vault", async () => {
    const { managed } = vault(async () => host);
    const handle = vi.fn(async () => ({
      version: 1 as const,
      ok: true as const,
      snapshot,
      catalog: await managed.catalog(snapshot),
    }));
    const { passkeys } = heldSettings({ read: async () => snapshot, handle }, managed);
    const signal = new AbortController().signal;
    const find = () => passkeys.candidates(origin, rpId, signal, { connectionId, itemId });
    // Nothing was read yet.
    expect(await find()).toMatchObject({ candidates: [{ itemId }], complete: true });
    expect(handle).toHaveBeenCalledOnce();
    scan.mockClear();
    expect(await find()).toMatchObject({ candidates: [{ itemId }], complete: true });
    expect(handle).toHaveBeenCalledOnce();
    expect(scan).not.toHaveBeenCalled();
  });
});
