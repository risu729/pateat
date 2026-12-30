import { describe, expect, it, vi } from "vitest";
import {
  createDefaultSettings,
  type LocalSettings,
  type SettingsResponse,
  type VaultCatalog,
} from "@pateat/contracts";
import { excludeField, excludeItem, setAccountPolicy } from "../vault/__fixtures__/policy";
import { pageRequest as asked } from "./__fixtures__/page";
import {
  createPasskeySource,
  createVaultPasskeySource,
  type PasskeyFinder,
  type VaultPasskeyCandidate,
} from "./vault";

const connectionId = "live";
const userId = "33333333-3333-4333-8333-333333333333";
const snapshotId = "11111111-1111-4111-8111-111111111111";
const itemId = "44444444-4444-4444-8444-444444444444";
const origin = "https://github.com";
const rpId = "github.com";
const { signal } = new AbortController();
const data = new Uint8Array(new ArrayBuffer(37));
const hash = new Uint8Array(new ArrayBuffer(32));

type Connection = VaultCatalog["connections"][number];
/** The settings with the catalog of one account, after `change`. */
function saved(
  change: (settings: LocalSettings, connection: Connection) => unknown = () => undefined,
  revision = 3,
): Extract<SettingsResponse, { ok: true }> {
  const connection: Connection = {
    id: connectionId,
    label: "Live",
    provider: "bitwarden",
    server: "cloud-us",
    userId,
    snapshotId,
    state: "ready",
    quarantinedItemIds: [],
    groups: [],
    items: [
      {
        id: itemId,
        label: "Synthetic",
        allowedOrigins: [],
        groupIds: [],
        fields: [{ id: "login.password", label: "Password", name: null, kind: "hidden" }],
      },
    ],
  };
  const catalog = { connections: [connection] };
  const settings = setAccountPolicy(createDefaultSettings(catalog), connection);
  change(settings, connection);
  return { version: 1, ok: true, snapshot: { version: 1, revision, settings }, catalog };
}
const account = { connectionId, userId, snapshotId, itemId };
const credential = {
  ...account,
  credentialId: "cred",
  rpId,
  userHandle: "dXNlcg",
  discoverable: true,
  counter: 0,
  userName: "synthetic-user",
};
const found = {
  ok: true as const,
  data: { ...account, rpId, candidates: [credential], unavailableItemIds: [] },
};
const lookUp = async (source: {
  candidates(...args: [string, string, AbortSignal]): Promise<unknown>;
}) => {
  const { candidates } = (await source.candidates(origin, rpId, signal)) as {
    candidates: VaultPasskeyCandidate[];
  };
  expect(candidates).toHaveLength(1);
  return candidates[0]!;
};

describe("the checks around a signature", () => {
  it("read a local vault before and after it", async () => {
    const handle = vi.fn(async () => saved());
    const manager = {
      status: () => ({ handle: {} }),
      findPasskeys: async () => found,
      signPasskey: vi.fn(async () => {
        expect(handle).toHaveBeenCalledTimes(2);
        return { ok: true, data: { ...account, signature: "MAYCAQECAQE" } };
      }),
    };
    const source = createVaultPasskeySource({
      settings: { read: async () => saved().snapshot, handle },
      registry: { get: async () => ({ profile: {} }) },
      vaultFor: () => ({ manager }),
    } as unknown as Parameters<typeof createVaultPasskeySource>[0]);
    const candidate = await lookUp(source);
    expect(handle).toHaveBeenCalledTimes(1);
    expect(await source.sign(candidate, data, hash, signal, asked)).toBeInstanceOf(Uint8Array);
    expect(manager.signPasskey).toHaveBeenCalledOnce();
    expect(handle).toHaveBeenCalledTimes(3);
  });

  /** A managed vault: `answers.now` is what its held metadata gives with the settings. */
  function managed() {
    const answers = { now: saved() };
    const handle = vi.fn(async () => saved());
    const held = { handle: vi.fn(async () => answers.now) };
    const sign = vi.fn(async () => Uint8Array.of(1));
    const find: PasskeyFinder = async () => found;
    const store = { read: async () => saved().snapshot, handle };
    const source = createPasskeySource(store, { remote: true, find, sign }, held);
    return { answers, handle, held, sign, source };
  }

  it("use what is held of a managed vault, whose candidates come from a new read", async () => {
    const { source, handle, held, sign } = managed();
    const candidate = await lookUp(source);
    expect(handle).toHaveBeenCalledTimes(1);
    expect(held.handle).not.toHaveBeenCalled();
    sign.mockImplementationOnce(async () => {
      expect(held.handle).toHaveBeenCalledTimes(1);
      return Uint8Array.of(1);
    });
    expect(await source.sign(candidate, data, hash, signal, asked)).toEqual(Uint8Array.of(1));
    expect(held.handle).toHaveBeenCalledTimes(2);
    expect(handle).toHaveBeenCalledTimes(1);
  });

  // Each keeps the revision unless that is what changed, so its own check refuses it.
  it.each([
    [
      "the account was turned off",
      saved((settings, connection) => setAccountPolicy(settings, connection, false)),
    ],
    [
      "the item was excluded",
      saved((settings, connection) => excludeItem(settings, connection, itemId)),
    ],
    [
      "every field of the item was excluded",
      saved((settings, connection) => excludeField(settings, connection, itemId, "login.password")),
    ],
    [
      "the item was quarantined",
      saved((_settings, connection) => (connection.quarantinedItemIds = [itemId])),
    ],
    ["the settings have another revision", saved(undefined, 4)],
    [
      "the vault has another snapshot",
      saved((_settings, connection) => (connection.snapshotId = userId)),
    ],
  ])("give no signature when %s before or while it is made", async (_how, changed) => {
    const { answers, source, sign } = managed();
    const candidate = await lookUp(source);
    sign.mockImplementationOnce(async () => {
      answers.now = changed;
      return Uint8Array.of(1);
    });
    const signing = () => source.sign(candidate, data, hash, signal, asked);
    await expect(signing()).rejects.toThrow("passkey-unavailable");
    expect(sign).toHaveBeenCalledTimes(1);
    await expect(signing()).rejects.toThrow("passkey-stale");
    expect(sign).toHaveBeenCalledTimes(1);
  });
});
