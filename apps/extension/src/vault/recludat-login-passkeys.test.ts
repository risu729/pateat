import { describe, expect, it, vi } from "vitest";
import type { SettingsResponse, SettingsSnapshot } from "@pateat/contracts";
import { RemoteReadError } from "../login/remote-read";
import { pageRequest } from "../passkeys/__fixtures__/page";
import { createPasskeyRuntime, type PasskeyItem } from "../passkeys/runtime";
import { createPasskeySource } from "../passkeys/vault";
import { excludeField, excludeItem } from "./__fixtures__/policy";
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

const revision = { snapshotId, keyGeneration, content: "a".repeat(64) };
const second = login({
  id: secondId,
  name: "Second",
  credentials: [{ ...passkey, credentialId: "b64.AQID", userName: "other user" }],
});

/** The ordinary passkey runtime over a synthetic managed vault that holds `items`. */
function fixture(items: RecludatItem[] = [login()]) {
  const assertion = vi.fn<RecludatClient["assertion"]>(async () => signed());
  const usernames = vi.fn<RecludatClient["usernames"]>(async (_snapshot, ids) =>
    ids.map((id) => ({ kind: "text", value: `${id.slice(0, 4)}@example.test` })),
  );
  const host: RecludatHost = {
    connectionId,
    server,
    userId,
    keyGeneration,
    scan: async (previous) =>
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
              items,
              uriContext: { defaultMatch: 0, equivalentDomains: [] },
            },
          },
    selection: () => ({ field: async () => undefined, usernames, assertion }),
  };
  const { settings } = managedContext();
  const launch = {
    ready: true,
    connections: [{ connectionId, server, userId, keyGeneration }],
  };
  const vault = createRecludatLogin({
    hosts: [host],
    launch: async () => structuredClone(launch),
    settings: async () => structuredClone(settings),
    regex: { run: async () => new Map() },
  });
  const snapshot = (): SettingsSnapshot => structuredClone({ version: 1, revision: 1, settings });
  const source = createPasskeySource(
    {
      read: async () => snapshot(),
      handle: async (): Promise<SettingsResponse> => {
        const saved = snapshot();
        const catalog = await vault.metadata.catalog(saved);
        return { version: 1, ok: true, snapshot: saved, catalog };
      },
    },
    vault.passkeys,
  );
  const state: { login?: PasskeyItem; account?: string; verification?: "never" } = {};
  const runtime = createPasskeyRuntime(source, {
    extensionId: "extension",
    loginAccount: async () => state.login,
    // As in the managed build, which cannot sign for a related origin.
    relatedOrigins: { allows: () => Promise.reject(new Error("unavailable")) },
    policy: () => ({ presence: "activation", verification: state.verification ?? "always" }),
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
  return { assertion, usernames, settings, launch, state, source, get, save, signWith };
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
    const h = fixture([login(), second]);
    const { signal } = new AbortController();
    const { candidates } = (await h.source.candidates(origin, rpId, signal))!;
    const page = { ...pageRequest, document: { ...pageRequest.document, origin }, url };
    const names = () => h.source.loginUsernames!(candidates, signal, page);
    await expect(names()).resolves.toHaveLength(2);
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

  it("leaves conditional requests to the browser", async () => {
    const h = fixture();
    expect(await h.get({ mediation: "conditional" })).toEqual({
      kind: "delegate",
      reason: "unsupported-mediation",
    });
    expect(h.assertion).not.toHaveBeenCalled();
  });
});
