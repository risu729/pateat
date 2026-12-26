import { describe, expect, it, vi } from "vitest";
import type { SettingsResponse, SettingsSnapshot } from "@pateat/contracts";
import { RemoteReadError } from "../login/remote-read";
import { pageRequest } from "../passkeys/__fixtures__/page";
import {
  createPasskeyRuntime,
  type ConditionalDecision,
  type PasskeyItem,
} from "../passkeys/runtime";
import { createPasskeySource } from "../passkeys/vault";
import { excludeField, excludeItem } from "./__fixtures__/policy";
import { agentPasskeySource } from "./agent-passkeys";
import { MANAGED_PASSKEY_MS } from "./managed";
import type { AgentAccounts } from "./managed-accounts";
import {
  account,
  connection,
  connectionId,
  credentialId,
  itemId,
  keyGeneration,
  login,
  managedContext,
  origin,
  passkey,
  request,
  rpId,
  secondId,
  server,
  signed,
  snapshotId,
  url,
  userId,
} from "./__fixtures__/recludat";
import type { RecludatClient, RecludatItem } from "./recludat";
import { createRecludatLogin } from "./recludat-login";
import type { RecludatHost } from "./recludat-session";

vi.mock("wxt/browser", () => ({ browser: {} }));
const revision = { snapshotId, keyGeneration, content: "a".repeat(64) };
const second = login({
  id: secondId,
  name: "Second",
  credentials: [{ ...passkey, credentialId: "b64.AQID", userName: "other user" }],
});

/** The ordinary passkey runtime over a synthetic managed vault that holds `items`. */
function fixture(items: RecludatItem[] = [login()]) {
  const assertion = vi.fn<RecludatClient["assertion"]>(async () => {
    await answers();
    return signed();
  });
  const usernames = vi.fn<RecludatClient["usernames"]>(async (_snapshot, ids) =>
    ids.map((id) => ({ kind: "text", value: `${id.slice(0, 4)}@example.test` })),
  );
  /** Whether each next read of the vault fails. */
  const failures: boolean[] = [];
  let scans = 0;
  /** How long the host takes for each request, one after the other. */
  const host = { ms: 0 };
  let turn = Promise.resolve();
  const answers = () => {
    if (host.ms) turn = turn.then(() => new Promise((resolve) => setTimeout(resolve, host.ms)));
    return turn;
  };
  const recludat: RecludatHost = {
    connectionId,
    server,
    userId,
    keyGeneration,
    scan: async (previous) => {
      scans += 1;
      await answers();
      if (failures.shift()) throw new Error("synthetic");
      return previous
        ? { kind: "unchanged", revision }
        : {
            kind: "catalog",
            revision,
            catalog: {
              connectionId,
              userId,
              snapshotId,
              keyGeneration,
              items,
              uriContext: { defaultMatch: 0, equivalentDomains: [] },
            },
          };
    },
    selection: () => ({ field: async () => undefined, usernames, assertion }),
  };
  const { settings } = managedContext();
  const launch = {
    ready: true,
    connections: [{ connectionId, server, userId, keyGeneration }],
  };
  const vault = createRecludatLogin({
    hosts: [recludat],
    launch: async () => structuredClone(launch),
    settings: async () => structuredClone(settings),
    regex: { run: async () => new Map() },
  });
  const snapshot = (): SettingsSnapshot => structuredClone({ version: 1, revision: 1, settings });
  const handle = async (): Promise<SettingsResponse> => {
    const saved = snapshot();
    const catalog = await vault.metadata.catalog(saved);
    return { version: 1, ok: true, snapshot: saved, catalog };
  };
  const named = vi.fn<AgentAccounts["named"]>(async () => []);
  // As in the managed build, where an agent may have named accounts.
  const source = agentPasskeySource({
    source: createPasskeySource({ read: async () => snapshot(), handle }, vault.passkeys),
    agent: { named, tell: async () => undefined },
    settings: handle,
    uris: vault.uris,
  });
  const state: {
    login?: PasskeyItem;
    moved?: PasskeyItem & { origin: string; sameSite: boolean };
    account?: string;
    verification?: "never";
    /** The origins each RP lists (ADR 0084). */
    listed?: Record<string, string[]>;
    /** What the login runtime says to each next conditional request (ADR 0034). */
    decisions: ConditionalDecision[];
  } = { decisions: [] };
  const runtime = createPasskeyRuntime(source, {
    extensionId: "extension",
    loginAccount: async () => state.login,
    movedLogin: () => state.moved,
    relatedOrigins: { allows: async (from, rp) => state.listed?.[rp]?.includes(from) === true },
    conditional: async () => state.decisions.shift() ?? { kind: "delegate", reason: "no-login" },
    policy: () => ({ presence: "activation", verification: state.verification ?? "always" }),
    timeoutMs: () => MANAGED_PASSKEY_MS,
  });
  const get = (changed: object = {}) =>
    runtime.handle(
      {
        version: 1,
        type: "passkey.get",
        operationId: crypto.randomUUID(),
        request: { ...request, ...changed },
        userActivation: true,
        focused: true,
        ...(state.account ? { account: state.account } : {}),
      },
      {
        id: "extension",
        tab: { id: 7 },
        frameId: 0,
        documentId: "document-a",
        documentLifecycle: "active",
        origin,
        url,
      },
    );
  const save = (id: string) => {
    settings.siteDefaults = [{ origin, ...account, itemId: id }];
  };
  /** Signs with one candidate, whatever the runtime would choose. */
  const signWith = async (id: string, signal = new AbortController().signal) => {
    const found = await source.candidates(origin, rpId, signal);
    const candidate = found!.candidates.find((entry) => entry.itemId === id)!;
    const page = {
      ...pageRequest,
      document: { tabId: 7, documentId: "document-a", origin },
      url,
      request,
    };
    const bytes = new Uint8Array(new ArrayBuffer(37));
    return source.sign(candidate, bytes, new Uint8Array(new ArrayBuffer(32)), signal, page);
  };
  return {
    assertion,
    usernames,
    failures,
    scans: () => scans,
    host,
    read: handle,
    settings,
    launch,
    state,
    named,
    source,
    get,
    save,
    signWith,
  };
}
const unsigned = { kind: "delegate", reason: "assertion-failed" };

describe("passkeys of the managed vault", () => {
  it("answers with the one passkey and hands Recludat the page's own request", async () => {
    const h = fixture();
    expect(await h.get()).toMatchObject({ kind: "assertion", assertion: { credentialId } });
    expect(h.assertion.mock.calls).toEqual([
      [
        expect.objectContaining({ snapshotId, keyGeneration }),
        itemId,
        expect.objectContaining({ origin, request, userActivation: true, credentialId }),
        expect.any(AbortSignal),
      ],
    ]);
    expect(await h.source.rpIds!({ connectionId, itemId })).toEqual([passkey.rpId]);
  });

  it("reads the vault only for the settings around a signature, and by asking for it", async () => {
    const h = fixture();
    expect(await h.get()).toMatchObject({ kind: "assertion" });
    expect(h.assertion).toHaveBeenCalledTimes(1);
    // The candidates, then the settings before and after the one request to sign.
    expect(h.scans()).toBe(3);
  });

  it("signs in time while another login keeps reading a slow vault", async () => {
    const realTimeout = globalThis.setTimeout;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    // The signature's own hashing takes real time, which the clock here must leave it.
    const pass = async (ms: number) => {
      for (let passed = 0; passed < ms; passed += 2_000) {
        // oxlint-disable-next-line no-await-in-loop -- one step of the clock after the other
        await vi.advanceTimersByTimeAsync(2_000);
        // oxlint-disable-next-line no-await-in-loop -- as above
        await new Promise((resolve) => realTimeout(resolve, 50));
      }
    };
    try {
      const h = fixture();
      await h.read();
      h.host.ms = 2_000;
      const tab = { busy: true };
      const reading = (async () => {
        // oxlint-disable-next-line no-await-in-loop -- as a login that watches its page
        while (tab.busy) await h.read();
      })();
      const answer = h.get();
      let settled = false;
      void answer.then(() => (settled = true));
      // The managed build gives a request 30 seconds.
      await pass(MANAGED_PASSKEY_MS);
      expect(settled).toBe(true);
      expect(await answer).toMatchObject({ kind: "assertion" });
      tab.busy = false;
      await pass(6_000);
      await reading;
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks nobody to choose among several, but follows a login or the site's default", async () => {
    const h = fixture([login(), second]);
    expect(await h.get()).toEqual({ kind: "delegate", reason: "ambiguous-credential" });
    expect(h.assertion).not.toHaveBeenCalled();
    h.state.login = { connectionId, itemId };
    expect(await h.get()).toMatchObject({ kind: "assertion" });
    delete h.state.login;
    h.save(itemId);
    expect(await h.get()).toMatchObject({ kind: "assertion" });
    expect(h.assertion.mock.calls.map(([, id]) => id)).toEqual([itemId, itemId]);
  });

  it("does not sign with another account than the saved one", async () => {
    const h = fixture([login(), login({ id: secondId, credentials: [] })]);
    h.save(secondId);
    expect(await h.get()).toEqual(unsigned);
    expect(h.assertion).not.toHaveBeenCalled();
  });

  it("holds the default to the account the page shows", async () => {
    const h = fixture([login(), second]);
    h.save(itemId);
    h.state.account = `${secondId.slice(0, 4)}@example.test`;
    expect(await h.get()).toEqual({ kind: "delegate", reason: "page-account" });
    // Without the usernames it stays open which account that is.
    h.usernames.mockRejectedValueOnce(new Error("synthetic"));
    expect(await h.get()).toEqual(unsigned);
    expect(h.assertion).not.toHaveBeenCalled();
    h.state.account = `${itemId.slice(0, 4)}@example.test`;
    expect(await h.get()).toMatchObject({ kind: "assertion" });
  });

  it("compares the account of an item whose saved URI is of another site", async () => {
    const h = fixture([login(), { ...second, uris: [{ uri: "https://other.test", match: null }] }]);
    h.save(itemId);
    h.state.account = `${secondId.slice(0, 4)}@example.test`;
    expect(await h.get()).toEqual({ kind: "delegate", reason: "page-account" });
    expect(h.assertion).not.toHaveBeenCalled();
  });

  it("gives no usernames once the settings or a candidate changed", async () => {
    const plainId = "66666666-6666-4666-8666-666666666666";
    const h = fixture([login(), second, login({ id: plainId, credentials: [] })]);
    const { signal } = new AbortController();
    const { candidates } = (await h.source.candidates(origin, rpId, signal))!;
    const page = { ...pageRequest, document: { ...pageRequest.document, origin }, url };
    const names = () => h.source.loginUsernames!(candidates, signal, page);
    await expect(names()).resolves.toHaveLength(2);
    // An item that has lost its passkey since is no longer compared.
    const lost = candidates.map((entry) => ({ ...entry, itemId: plainId }));
    await expect(h.source.loginUsernames!(lost, signal, page)).rejects.toThrow(RemoteReadError);
    excludeItem(h.settings, connection, secondId);
    await expect(names()).rejects.toThrow(RemoteReadError);
    h.settings.itemPolicies = [];
    h.launch.ready = false;
    await expect(names()).rejects.toThrow(RemoteReadError);
    expect(h.usernames).toHaveBeenCalledTimes(1);
  });

  it("does not sign with the default for a login whose passkey is of another RP ID", async () => {
    const other = { ...passkey, rpId: "other.test" };
    const h = fixture([login(), login({ id: secondId, credentials: [other] })]);
    h.save(itemId);
    h.state.login = { connectionId, itemId: secondId };
    expect(await h.get()).toMatchObject({ kind: "delegate" });
    expect(h.assertion).not.toHaveBeenCalled();
  });

  it("signs for a login that moved from a site the RP lists, not with the default", async () => {
    const h = fixture([login(), second]);
    h.save(itemId);
    const from = "https://other.test";
    h.state.moved = { connectionId, itemId: secondId, origin: from, sameSite: false };
    h.state.listed = { [rpId]: [from] };
    // Without the vault it stays open whether the login's item has such a passkey.
    h.failures.push(true);
    expect(await h.get()).toEqual(unsigned);
    expect(h.failures).toEqual([]);
    expect(h.assertion).not.toHaveBeenCalled();
    h.assertion.mockImplementationOnce(async (_snapshot, _item, input) => ({
      ...(await signed()),
      credentialId: input.credentialId,
    }));
    expect(await h.get()).toMatchObject({
      kind: "assertion",
      assertion: { credentialId: "AQID" },
    });
    expect(h.assertion.mock.calls.map(([, id]) => id)).toEqual([secondId]);
  });

  it("treats a login that moved from a site the RP does not list as none", async () => {
    const h = fixture([login(), second]);
    h.state.moved = {
      connectionId,
      itemId: secondId,
      origin: "https://other.test",
      sameSite: false,
    };
    expect(await h.get()).toEqual({ kind: "delegate", reason: "ambiguous-credential" });
    // As in ordinary Chrome, the page's own default then answers.
    h.save(itemId);
    expect(await h.get()).toMatchObject({ kind: "assertion", assertion: { credentialId } });
    expect(h.assertion.mock.calls.map(([, id]) => id)).toEqual([itemId]);
  });

  it("holds a moved login to the page's account even if a later read fails", async () => {
    const h = fixture([login(), second]);
    h.state.moved = { connectionId, itemId, origin: "https://example.test", sameSite: true };
    h.state.account = `${secondId.slice(0, 4)}@example.test`;
    expect(await h.get()).toEqual({ kind: "delegate", reason: "page-account" });
    h.failures.push(false, true);
    expect(await h.get()).toEqual({ kind: "delegate", reason: "vault-incomplete" });
    expect(h.failures).toEqual([]);
    expect(h.assertion).not.toHaveBeenCalled();
  });

  it("signs with the passkey the page names, whatever the default is", async () => {
    const h = fixture([login(), second]);
    h.save(secondId);
    const allowCredentials = [{ type: "public-key", id: credentialId }];
    expect(await h.get({ allowCredentials })).toMatchObject({ kind: "assertion" });
    expect(h.assertion.mock.calls.map(([, id]) => id)).toEqual([itemId]);
  });

  it("leaves out an item held back for a review", async () => {
    const h = fixture([login(), second]);
    excludeField(h.settings, connection, secondId, { custom: "Gone" });
    h.save(itemId);
    expect(await h.get()).toMatchObject({ kind: "assertion" });
    h.save(secondId);
    expect(await h.get()).toMatchObject({ kind: "delegate" });
    expect(h.assertion).toHaveBeenCalledTimes(1);
    h.settings.siteDefaults = [];
    expect(await h.get()).toMatchObject({ kind: "assertion" });
    expect(h.assertion.mock.calls.map(([, id]) => id)).toEqual([itemId, itemId]);
  });

  it("signs only with the passkey that was chosen, and stops with the request", async () => {
    const h = fixture([login(), second]);
    h.save(itemId);
    await expect(h.signWith(secondId)).rejects.toThrow(RemoteReadError);
    expect(h.assertion).not.toHaveBeenCalled();
    const controller = new AbortController();
    h.assertion.mockImplementationOnce(async (_snapshot, _item, _input, signal) => {
      controller.abort();
      expect(signal!.aborted).toBe(true);
      return signed();
    });
    await expect(h.signWith(itemId, controller.signal)).rejects.toThrow(RemoteReadError);
    expect(h.assertion).toHaveBeenCalledTimes(1);
  });

  it("uses no reply that claims another verification than the settings", async () => {
    const h = fixture();
    h.state.verification = "never";
    expect(await h.get({ userVerification: "discouraged" })).toEqual(unsigned);
    expect(h.assertion).toHaveBeenCalledTimes(1);
  });

  it("uses no reply for another request and none after the launch or item changed", async () => {
    const h = fixture();
    h.assertion.mockImplementationOnce(() => signed({ challenge: new Uint8Array(32).fill(8) }));
    expect(await h.get()).toEqual(unsigned);
    h.assertion.mockImplementationOnce(async () => {
      excludeItem(h.settings, connection, itemId);
      return signed();
    });
    expect(await h.get()).toEqual(unsigned);
    h.settings.itemPolicies = [];
    h.launch.ready = false;
    expect(await h.get()).toMatchObject({ kind: "delegate" });
    expect(h.assertion).toHaveBeenCalledTimes(2);
  });

  it("answers a conditional request with the item of its page's login", async () => {
    const h = fixture([login(), second]);
    h.save(secondId);
    const mediation = "conditional";
    // Without a login the page's request is handed on, whatever the default is.
    expect(await h.get({ mediation })).toEqual({ kind: "delegate", reason: "no-login" });
    expect(h.assertion).not.toHaveBeenCalled();
    const answered = vi.fn<(signed: boolean) => void>();
    h.state.decisions.push({ kind: "answer", item: { connectionId, itemId }, answered });
    expect(await h.get({ mediation })).toMatchObject({
      kind: "assertion",
      assertion: { credentialId },
    });
    expect(h.assertion.mock.calls.map(([, id, input]) => [id, input.request])).toEqual([
      [itemId, { ...request, mediation }],
    ]);
    // The login hears of a signature it did not get, to go on with its password.
    h.assertion.mockResolvedValueOnce({ kind: "unavailable" });
    h.state.decisions.push({ kind: "answer", item: { connectionId, itemId }, answered });
    expect(await h.get({ mediation })).toEqual({ kind: "delegate", reason: "no-login" });
    expect(answered.mock.calls).toEqual([[true], [false]]);
  });

  it("answers a conditional request without a login only with the passkey it names", async () => {
    const h = fixture([login(), second]);
    h.save(secondId);
    const mediation = "conditional";
    const allowCredentials = [{ type: "public-key", id: credentialId }];
    h.state.decisions.push({ kind: "named" }, { kind: "named" });
    expect(await h.get({ mediation, allowCredentials })).toMatchObject({ kind: "assertion" });
    expect(await h.get({ mediation })).toEqual({
      kind: "delegate",
      reason: "ambiguous-credential",
    });
    expect(h.assertion.mock.calls.map(([, id]) => id)).toEqual([itemId]);
  });

  it("signs for another site's RP ID once that RP lists the page", async () => {
    const other = "other.test";
    const h = fixture([login({ credentials: [{ ...passkey, rpId: other }] })]);
    const mismatch = { kind: "delegate", reason: "rp-id-mismatch" };
    expect(await h.get({ rpId: other })).toEqual(mismatch);
    h.state.listed = { [other]: ["https://elsewhere.test"] };
    expect(await h.get({ rpId: other })).toEqual(mismatch);
    expect(h.assertion).not.toHaveBeenCalled();
    h.state.listed = { [other]: [origin] };
    h.assertion.mockImplementationOnce(() => signed({ rpId: other }));
    expect(await h.get({ rpId: other })).toMatchObject({ kind: "assertion" });
    expect(h.assertion.mock.calls[0]![2]).toMatchObject({ origin, relatedRpId: other });
    // The address that the page shows is compared for such an RP ID as for its own.
    h.save(itemId);
    h.state.account = `${secondId.slice(0, 4)}@example.test`;
    h.assertion.mockImplementationOnce(() => signed({ rpId: other }));
    expect(await h.get({ rpId: other })).toMatchObject({ kind: "assertion" });
    expect(h.usernames).toHaveBeenCalledTimes(1);
    // The page's own RP ID needs no list, so Recludat is told of none.
    const own = fixture();
    expect(await own.get()).toMatchObject({ kind: "assertion" });
    expect(own.assertion.mock.calls[0]![2]).not.toHaveProperty("relatedRpId");
  });
});

describe("passkeys once an agent has named accounts", () => {
  const plain = login({ id: secondId, credentials: [] });
  const elsewhere = [{ uri: "https://other.test", match: null }];

  it("signs with the named account, not the saved default", async () => {
    const h = fixture([login(), second]);
    h.save(secondId);
    h.named.mockResolvedValue([itemId]);
    expect(await h.get()).toMatchObject({ kind: "assertion" });
    expect(h.assertion.mock.calls.map(([, id]) => id)).toEqual([itemId]);
  });

  it("uses the named account for a related RP ID and an autofill request too", async () => {
    const other = "other.test";
    const items = [login(), second].map((item) => ({
      ...item,
      credentials: item.credentials.map((entry) => ({ ...entry, rpId: other })),
    }));
    const h = fixture(items);
    h.save(secondId);
    h.state.listed = { [other]: [origin] };
    h.named.mockResolvedValue([itemId]);
    h.assertion.mockImplementation(() => signed({ rpId: other }));
    expect(await h.get({ rpId: other })).toMatchObject({ kind: "assertion" });
    // A page that names the other account's passkey gets no signature for either.
    h.state.decisions.push({ kind: "named" });
    const allowCredentials = [{ type: "public-key", id: "AQID" }];
    expect(await h.get({ rpId: other, mediation: "conditional", allowCredentials })).toEqual({
      kind: "delegate",
      reason: "no-credential",
    });
    expect(h.assertion.mock.calls.map(([, id]) => id)).toEqual([itemId]);
  });

  it("leaves a login its own account and asks the host nothing for it", async () => {
    const h = fixture([login(), second]);
    h.state.login = { connectionId, itemId };
    h.named.mockResolvedValue([secondId]);
    expect(await h.get()).toMatchObject({ kind: "assertion" });
    expect(h.named).not.toHaveBeenCalled();
  });

  it("lets a login that moved from another site look at every account", async () => {
    const h = fixture([login(), second]);
    h.state.moved = { connectionId, itemId, origin: "https://example.test", sameSite: true };
    h.state.account = `${secondId.slice(0, 4)}@example.test`;
    h.named.mockRejectedValue(new Error("unavailable"));
    expect(await h.get()).toEqual({ kind: "delegate", reason: "page-account" });
    expect(h.named).not.toHaveBeenCalled();
  });

  it.each([
    ["holds no passkey", [login(), plain], [secondId]],
    ["does not exist", [login(), second], ["99999999-9999-4999-8999-999999999999"]],
    ["is one of two that match", [login(), second], [itemId, secondId]],
  ])("signs with no other account when the named one %s", async (_name, items, named) => {
    const h = fixture(items);
    h.save(itemId);
    h.named.mockResolvedValue(named);
    expect(await h.get()).toMatchObject({ kind: "delegate" });
    expect(h.assertion).not.toHaveBeenCalled();
  });

  it("follows the default where the named account belongs to another site", async () => {
    const h = fixture([login(), { ...plain, uris: elsewhere }]);
    h.save(itemId);
    h.named.mockResolvedValue([secondId]);
    expect(await h.get()).toMatchObject({ kind: "assertion" });
    expect(h.assertion.mock.calls.map(([, id]) => id)).toEqual([itemId]);
  });

  it("matches a named account with the page's address, as a login does", async () => {
    const h = fixture([login(), { ...plain, uris: [{ uri: url, match: 3 }] }]);
    h.save(itemId);
    h.named.mockResolvedValue([secondId]);
    expect(await h.get()).toMatchObject({ kind: "delegate" });
    expect(h.assertion).not.toHaveBeenCalled();
  });

  it("signs nothing while the host does not say which accounts are named", async () => {
    const h = fixture();
    h.named.mockRejectedValue(new Error("unavailable"));
    expect(await h.get()).toMatchObject({ kind: "delegate" });
    h.named.mockReset();
    // Nor when it stops answering before the signature.
    h.named.mockResolvedValueOnce([]).mockRejectedValue(new Error("unavailable"));
    expect(await h.get()).toMatchObject({ kind: "delegate" });
    expect(h.assertion).not.toHaveBeenCalled();
  });
});
