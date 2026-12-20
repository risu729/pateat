import { describe, expect, it, vi } from "vitest";
import { createDefaultSettings, itemAsksForMasterPassword } from "@pateat/contracts";
import type { LoginFieldRequest, LoginFieldSource } from "../login/vault";
import { createPasskeyAssertion } from "../passkeys/assertion";
import { toBase64Url } from "../passkeys/encoding";
import { INITIAL_PASSKEY_POLICY } from "../passkeys/policy";
import { signAssertion } from "../passkeys/signature";
import { excludeField, excludeItem, itemPolicy, setAccountPolicy } from "./__fixtures__/policy";
import {
  createRecludatBackend,
  type RecludatCatalog,
  type RecludatClient,
  type RecludatContext,
  type RecludatItem,
} from "./recludat";

const connectionId = "synthetic";
const userId = "11111111-1111-4111-8111-111111111111";
const snapshotId = "22222222-2222-4222-8222-222222222222";
const keyGeneration = "33333333-3333-4333-8333-333333333333";
const itemId = "44444444-4444-4444-8444-444444444444";
const secondId = "55555555-5555-4555-8555-555555555555";
const anotherId = "66666666-6666-4666-8666-666666666666";
const folder = "77777777-7777-4777-8777-777777777777";
const stamp = { connectionId, userId, snapshotId, keyGeneration };
const server = "cloud-us";
const account = { provider: "bitwarden" as const, server, userId };
const connection = { ...account, label: "Synthetic account" };
const rpId = "synthetic.example.test";
const origin = "https://" + rpId;
const url = origin + "/login";
const now = 1_672_531_200_000;
const unavailable = { kind: "unavailable" };
const empty = { kind: "ready", choices: [] };
const text = { kind: "text", value: "synthetic field value" };
const otp = { kind: "otp", value: "194506", period: 30, validUntilMs: now + 30_000 };
const field = (slot: string, code = false) => ({ kind: "field" as const, slot, code });
const password = field("login.password");
const custom = (index: number) => `custom.${snapshotId}.${index}`;
const challenge = toBase64Url(new Uint8Array(32).fill(7));
const request = { rpId, challenge, allowCredentials: [], userVerification: "required" };
const assertion = { kind: "assertion" as const, request, userActivation: false };
const credentialId = "EjRWeBI0QjSCNBI0VniavA";
const userHandle = "c3ludGhldGljLXVzZXI";
const passkey = {
  credentialId: "12345678-1234-4234-8234-123456789abc",
  keyType: "public-key",
  keyAlgorithm: "ECDSA",
  keyCurve: "P-256",
  rpId,
  userHandle: userHandle + "=",
  userName: "synthetic user",
  counter: "0",
  discoverable: "true",
};

function login(changes: Partial<RecludatItem> = {}): RecludatItem {
  return {
    id: itemId,
    name: "First",
    type: 1,
    folder: null,
    collections: [],
    inactive: false,
    reprompt: true,
    username: true,
    password: true,
    totp: true,
    uris: [{ uri: url, match: null }],
    fields: [
      { name: "PIN", type: 1, linkedId: null, code: false },
      { name: "Code", type: 0, linkedId: null, code: true },
      { name: "Keep", type: 2, linkedId: null, code: false },
      { name: "Linked", type: 3, linkedId: 101, code: false },
    ],
    credentials: [passkey],
    ...changes,
  };
}

function fixture(items: RecludatItem[] = [login()]) {
  const settings = setAccountPolicy(createDefaultSettings({ connections: [] }), connection);
  settings.repromptSites.push({ hostname: rpId, includeSubdomains: false });
  const context: RecludatContext = {
    url,
    topUrl: url,
    destination: origin,
    incognito: false,
    attempt: null,
    tabId: 7,
    frameId: 0,
    documentId: "document-a",
    topDocumentId: "document-a",
    settings,
    quarantinedItemIds: [],
    ready: true,
  };
  const catalog: RecludatCatalog = {
    ...stamp,
    items,
    uriContext: { defaultMatch: 0, equivalentDomains: [] },
  };
  const client = {
    catalog: vi.fn<RecludatClient["catalog"]>(async () => structuredClone(catalog)),
    field: vi.fn<RecludatClient["field"]>(async () => structuredClone(text)),
    assertion: vi.fn<RecludatClient["assertion"]>(async () => {
      throw new Error("Unexpected assertion");
    }),
  };
  const current = vi.fn(async () => structuredClone(context));
  const start = () =>
    createRecludatBackend({ client, current, connectionId, userId, server, nowMs: () => now });
  const backend = start();
  async function choose(operation: Parameters<typeof backend.candidates>[0] = password) {
    const result = await backend.candidates(operation);
    if (result.kind !== "ready" || !result.preferred)
      throw new Error("No preferred synthetic choice");
    return result.preferred;
  }
  return { client, context, current, catalog, settings, backend, start, choose };
}

describe("managed Pateat selection with the complete connected vault", () => {
  it("sends no field requests on enumeration and keeps privileged metadata off choices", async () => {
    const { backend, client, settings } = fixture([
      login(),
      login({ id: secondId, name: "Second" }),
      login({ id: anotherId, uris: [{ uri: "https://another.test/", match: 0 }] }),
    ]);
    const result = await backend.candidates(password);
    expect(result).toEqual({
      kind: "ready",
      choices: [
        { id: itemId, label: "First" },
        { id: secondId, label: "Second" },
      ],
    });
    expect(client.field).not.toHaveBeenCalled();
    expect(client.assertion).not.toHaveBeenCalled();
    settings.siteDefaults.push({ ...account, origin, itemId: secondId });
    const preferred = await backend.candidates(password);
    if (preferred.kind !== "ready") throw new Error("Missing choices");
    expect(preferred.preferred).toBe(preferred.choices[1]);
    expect(await backend.use(preferred.preferred!)).toEqual(text);
    expect(client.field.mock.calls[0]?.slice(0, 4)).toEqual([
      stamp,
      secondId,
      "login.password",
      false,
    ]);
  });

  it("applies group and item selection, item exclusions and local quarantine", async () => {
    const { backend, choose, context, settings } = fixture([
      login({ folder }),
      login({ id: secondId, name: "Second", collections: [folder] }),
      login({ id: anotherId, name: "Third" }),
    ]);
    setAccountPolicy(settings, connection, true, {
      mode: "selected",
      groups: [{ id: folder, name: "Group" }],
    });
    expect(await backend.candidates(password)).toEqual({
      kind: "ready",
      choices: [
        { id: itemId, label: "First" },
        { id: secondId, label: "Second" },
      ],
    });
    excludeItem(settings, connection, secondId);
    expect((await choose()).id).toBe(itemId);
    context.quarantinedItemIds.push(itemId);
    expect(await backend.candidates(password)).toEqual(empty);
    itemPolicy(settings, connection, anotherId).selected = true;
    expect((await choose()).id).toBe(anotherId);
    setAccountPolicy(settings, connection, false);
    expect(await backend.candidates(password)).toEqual(empty);
  });

  it.each([itemId, secondId])(
    "keeps %s in the chooser despite a missing or excluded password",
    async (id) => {
      const { backend, client, settings } = fixture([
        login(),
        login({ id: secondId, name: "Second", password: false }),
      ]);
      excludeField(settings, connection, itemId, "login.password");
      const result = await backend.candidates(password);
      if (result.kind !== "ready") throw new Error("Missing candidates");
      expect(result.choices).toHaveLength(2);
      expect(result.preferred).toBeUndefined();
      expect(await backend.use(result.choices.find((choice) => choice.id === id)!)).toEqual(
        unavailable,
      );
      expect(client.field).not.toHaveBeenCalled();
    },
  );

  it("does not silently replace an unresolved site default with the only match", async () => {
    const { backend, settings } = fixture();
    settings.siteDefaults.push({ ...account, origin, userId: anotherId, itemId });
    expect(await backend.candidates(password)).toEqual({
      kind: "ready",
      choices: [{ id: itemId, label: "First" }],
    });
  });

  it("accepts a complete mixed vault but never offers an inactive or non-login item", async () => {
    const { backend } = fixture([
      login({ inactive: true }),
      login({ id: secondId, type: 2 }),
      login({ id: anotherId, type: 3 }),
    ]);
    expect(await backend.candidates(password)).toEqual(empty);
    expect(await backend.candidates(assertion)).toEqual(empty);
  });

  it("uses the snapshot's equivalent domains and honors exact and never matches", async () => {
    const alternative = "https://other.equivalent.test/sign-in";
    const { backend, catalog, choose } = fixture([
      login({ uris: [{ uri: alternative, match: null }] }),
      login({ id: secondId, uris: [{ uri: url + "/other", match: 3 }] }),
      login({ id: anotherId, uris: [{ uri: url, match: 5 }] }),
    ]);
    expect(await backend.candidates(password)).toEqual(empty);
    catalog.uriContext = {
      defaultMatch: 0,
      equivalentDomains: [["example.test", "equivalent.test"]],
    };
    expect((await choose()).id).toBe(itemId);
  });

  it("never matches a saved HTTPS login on plain HTTP", async () => {
    const { backend, context } = fixture();
    Object.assign(context, {
      url: "http://" + rpId,
      topUrl: "http://" + rpId,
      destination: "http://" + rpId,
    });
    expect(await backend.candidates(password)).toEqual(empty);
  });

  it("keeps an incomplete match distinct from an empty or a single result", async () => {
    const { client, current } = fixture([
      login(),
      login({ id: secondId, uris: [{ uri: "^https://.*$", match: 4 }] }),
    ]);
    const regex = { run: async () => new Map<string, boolean>() };
    const backend = createRecludatBackend({ client, current, connectionId, userId, server, regex });
    expect(await backend.candidates(password)).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
  });

  it("uses the host's bounded Regex runner for a saved pattern", async () => {
    const pattern = "^https://synthetic[.]example[.]test/login$";
    const { client, current } = fixture([login({ uris: [{ uri: pattern, match: 4 }] })]);
    const run = vi.fn(async () => new Map([[pattern, true]]));
    const backend = createRecludatBackend({
      client,
      current,
      connectionId,
      userId,
      server,
      regex: { run },
    });
    run.mockRejectedValueOnce(new Error("Synthetic worker failure"));
    expect(await backend.candidates(password)).toEqual(unavailable);
    const result = await backend.candidates(password);
    expect(result).toMatchObject({ kind: "ready", choices: [{ id: itemId }] });
    expect(run).toHaveBeenCalledWith([pattern], url);
  });

  it("requires the same item on both pages of a frame", async () => {
    const { backend, context, choose } = fixture();
    Object.assign(context, { frameId: 3, documentId: "subframe", topUrl: "https://other.test/" });
    expect(await backend.candidates(password)).toEqual(empty);
    context.topUrl = "https://example.test/";
    expect((await choose()).id).toBe(itemId);
  });
});

describe("remote field resolution", () => {
  it("keeps local re-prompt metadata and uses the enrolled key without a remote prompt", async () => {
    const { backend, client, choose, settings } = fixture();
    expect(itemAsksForMasterPassword(settings, { reprompt: true }, url)).toBe(true);
    const choice = await choose();
    expect(await backend.use(choice)).toEqual(text);
    expect(client.field).toHaveBeenCalledTimes(1);
    expect(client.field.mock.calls[0]?.slice(0, 4)).toEqual([
      stamp,
      itemId,
      "login.password",
      false,
    ]);
  });

  it.each([
    ["login.username", "login.username", false, text],
    ["login.totp-code", "login.totp-code", true, otp],
    [custom(0), "custom.0", false, text],
    [custom(1), "custom.1", true, otp],
    [custom(2), "custom.2", false, { kind: "boolean", checked: false }],
    [custom(3), "login.password", false, text],
  ] as const)("resolves %s against the selected snapshot", async (slot, wire, code, response) => {
    const { backend, client, choose } = fixture();
    client.field.mockResolvedValueOnce(response);
    const choice = await choose(field(slot, code));
    expect(await backend.use(choice)).toEqual(response);
    expect(client.field.mock.calls[0]?.slice(0, 4)).toEqual([stamp, itemId, wire, code]);
  });

  it("applies an exclusion on the linked field's target before redeeming it", async () => {
    const { backend, client, settings, choose } = fixture();
    excludeField(settings, connection, itemId, "login.password");
    expect(await backend.use(await choose(field(custom(3))))).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
  });

  it("resolves a linked username and refuses an ordinal from a different snapshot", async () => {
    const { backend, client, choose } = fixture([
      login({ fields: [{ name: "Alias", type: 3, linkedId: 100, code: false }] }),
    ]);
    expect(await backend.use(await choose(field(custom(0))))).toEqual(text);
    expect(client.field.mock.calls[0]?.slice(0, 4)).toEqual([
      stamp,
      itemId,
      "login.username",
      false,
    ]);
    expect(await backend.use(await choose(field(`custom.${anotherId}.0`)))).toEqual(unavailable);
    expect(client.field).toHaveBeenCalledTimes(1);
  });

  it("checks the named custom field against the current reviewed evidence", async () => {
    const evidence = "bitwarden-v1:sha256:" + "a".repeat(64);
    const revisionDate = "2026-10-11T07:10:03.1234567Z";
    const { backend, catalog, client, choose, settings } = fixture([
      login({ evidence, revisionDate }),
    ]);
    excludeField(settings, connection, itemId, { custom: "PIN", position: 1, count: 1 });
    settings.customFieldReviews.push({ ...account, itemId, evidence, revisionDate });
    expect(await backend.use(await choose(field(custom(0))))).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
    expect(await backend.use(await choose())).toEqual(text);
    const passwordChoice = await choose();
    catalog.items[0]!.evidence = "bitwarden-v1:sha256:" + "b".repeat(64);
    expect(await backend.use(passwordChoice)).toEqual(unavailable);
    catalog.snapshotId = anotherId;
    expect(await backend.candidates(password)).toEqual(empty);
    expect(client.field).toHaveBeenCalledTimes(1);
  });

  it.each([
    field("login.totp-code"),
    field(custom(1)),
    field(custom(0), true),
    field("login.password", true),
  ])("keeps codes and unmodified text separate for $slot", async (operation) => {
    const { backend, client, choose } = fixture();
    expect(await backend.use(await choose(operation))).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
  });

  it.each([
    ["a seed as text", text],
    ["an expired code", { ...otp, validUntilMs: now }],
    ["a code beyond its current period", { ...otp, validUntilMs: now + 60_000 }],
    ["an unexpected property", { ...otp, notes: "synthetic detail" }],
  ])("rejects %s from the code operation", async (_description, reply) => {
    const { backend, client, choose } = fixture();
    client.field.mockResolvedValueOnce(reply);
    expect(await backend.use(await choose(field("login.totp-code", true)))).toEqual(unavailable);
  });

  it("keeps unrequested metadata out of field results", async () => {
    const { backend, client, choose } = fixture();
    client.field.mockResolvedValueOnce({ ...text, token: "synthetic detail" });
    expect(await backend.use(await choose())).toEqual(unavailable);
  });
});

function fillRequest(): LoginFieldRequest {
  return {
    account: { origin, connectionId, itemId },
    connection: {
      ...connection,
      id: connectionId,
      snapshotId,
      state: "ready",
      groups: [],
      items: [],
    },
    fieldId: "login.password",
  };
}

describe("the managed login executor's field source", () => {
  it("resolves the chosen account once and sends only the matching text to the fill", async () => {
    const { backend, client } = fixture([login(), login({ id: secondId, name: "Second" })]);
    const source: LoginFieldSource = backend.loginField;
    const input = fillRequest();
    input.account.itemId = secondId;
    expect(await source(input)).toBe(text.value);
    expect(client.field).toHaveBeenCalledTimes(1);
    expect(client.field.mock.calls[0]?.slice(0, 4)).toEqual([
      stamp,
      secondId,
      "login.password",
      false,
    ]);
  });

  it.each([
    ["login.totp-code", "login.totp-code"],
    [custom(1), "custom.1"],
  ])("fills %s only with a current code", async (fieldId, wire) => {
    const { backend, client } = fixture();
    client.field.mockResolvedValueOnce(otp);
    const input = { ...fillRequest(), fieldId, code: true as const };
    expect(await backend.loginField(input)).toBe(otp.value);
    expect(client.field.mock.calls[0]?.slice(0, 4)).toEqual([stamp, itemId, wire, true]);
    client.field.mockResolvedValueOnce({ ...otp, validUntilMs: now });
    expect(await backend.loginField(input)).toBeUndefined();
    client.field.mockResolvedValueOnce(text);
    expect(await backend.loginField(input)).toBeUndefined();
  });

  it("keeps a boolean value and a custom seed out of a text fill", async () => {
    const { backend, client } = fixture();
    expect(await backend.loginField({ ...fillRequest(), fieldId: custom(2) })).toBeUndefined();
    expect(await backend.loginField({ ...fillRequest(), fieldId: custom(1) })).toBeUndefined();
    expect(client.field).not.toHaveBeenCalled();
  });

  it.each([
    ["origin", { origin: "https://another.test" }],
    ["connection ID", { connectionId: "other" }],
    ["item", { itemId: anotherId }],
  ])("refuses a different %s in the login account", async (_description, changes) => {
    const { backend, client } = fixture();
    const input = fillRequest();
    Object.assign(input.account, changes);
    expect(await backend.loginField(input)).toBeUndefined();
    expect(client.field).not.toHaveBeenCalled();
  });

  it.each([
    ["provider", { provider: "dummy" }],
    ["server", { server: "cloud-eu" }],
    ["user", { userId: anotherId }],
    ["connection", { id: "other" }],
    ["snapshot", { snapshotId: anotherId }],
    ["locked vault", { state: "locked" }],
    ["quarantined item", { quarantinedItemIds: [itemId] }],
  ])("refuses an inconsistent authorizing catalog for %s", async (_description, changes) => {
    const { backend, client } = fixture();
    const input = fillRequest();
    Object.assign(input.connection, changes);
    expect(await backend.loginField(input)).toBeUndefined();
    expect(client.field).not.toHaveBeenCalled();
  });

  it("withholds the fill if a fresh catalog retires the authorized snapshot", async () => {
    const { backend, client, catalog } = fixture();
    client.catalog
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce({ ...catalog, snapshotId: anotherId });
    expect(await backend.loginField(fillRequest())).toBeUndefined();
    expect(client.field).not.toHaveBeenCalled();
  });

  it("does not offer a fallback field after the current page becomes unavailable", async () => {
    const { backend, current, client } = fixture();
    current.mockRejectedValueOnce(new Error("Synthetic host error"));
    expect(await backend.loginField(fillRequest())).toBeUndefined();
    expect(client.field).not.toHaveBeenCalled();
  });
});

describe("managed session and snapshot authority", () => {
  it.each([
    ["locked or pending", { ready: false }],
    ["unknown attempt", { attempt: undefined }],
    ["unknown private browsing state", { incognito: undefined }],
    ["conflicting top document", { topDocumentId: "different" }],
    ["conflicting top URL", { topUrl: "https://other.test/" }],
    ["unmatched destination", { destination: "https://other.test" }],
    ["invalid frame", { frameId: -1 }],
  ] as const)("rejects a %s context", async (_description, changes) => {
    const { context, backend, client } = fixture();
    Object.assign(context, changes);
    expect(await backend.candidates(password)).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
  });

  it("applies both site exclusions and the allowed sites switch", async () => {
    const { settings, backend, client } = fixture();
    settings.excludedSites.push({ hostname: "example.test", includeSubdomains: true });
    expect(await backend.candidates(password)).toEqual(unavailable);
    settings.excludedSites = [];
    settings.allowedSitesEnabled = true;
    settings.allowedSites = [];
    expect(await backend.candidates(password)).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
  });

  it("rejects another server with the same user ID", async () => {
    const { settings, backend, client } = fixture();
    settings.accountPolicies[0]!.server = "cloud-eu";
    expect(await backend.candidates(password)).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
  });

  it.each([
    ["different connection", { connectionId: "other" }],
    ["different user", { userId: anotherId }],
    ["duplicate item", { items: [login(), login()] }],
    ["unexpected values", { userKey: "synthetic detail" }],
    ["partial metadata", { items: [login(), { id: secondId }] }],
    ["a type the sync mapper cannot admit", { items: [{ ...login(), type: 5 }] }],
    ["unknown property on item", { items: [{ ...login(), notes: "synthetic detail" }] }],
    [
      "a boolean code field",
      { items: [login({ fields: [{ name: "Keep", type: 2, linkedId: null, code: true }] })] },
    ],
  ])("rejects a catalog with %s", async (_description, change) => {
    const { backend, catalog, client } = fixture();
    Object.assign(catalog, change);
    expect(await backend.candidates(password)).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
  });

  it("does not fall back to any account or surface the error text on service failure", async () => {
    const { backend, client, choose } = fixture();
    const failure = new Error("synthetic sensitive provider detail");
    client.catalog.mockRejectedValueOnce(failure);
    expect(await backend.candidates(password)).toEqual(unavailable);
    const choice = await choose();
    client.field.mockRejectedValueOnce(failure);
    expect(await backend.use(choice)).toEqual(unavailable);
    expect(await backend.use(choice)).toEqual(unavailable);
    expect(client.field).toHaveBeenCalledTimes(1);
  });

  it("rejects cloned, replayed and pre-restart choices before a field call", async () => {
    const { backend, start, client, choose } = fixture();
    const choice = await choose();
    expect(await backend.use(structuredClone(choice))).toEqual(unavailable);
    expect(await start().use(choice)).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
    expect(await Promise.all([backend.use(choice), backend.use(choice)])).toEqual([
      text,
      unavailable,
    ]);
    expect(client.field).toHaveBeenCalledTimes(1);
  });

  it("cannot resurrect a stale search if it finishes after a newer one", async () => {
    const { backend, client, catalog, choose } = fixture();
    const requested = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<RecludatCatalog>();
    client.catalog.mockImplementationOnce(() => {
      requested.resolve();
      return pending.promise;
    });
    const first = backend.candidates(password);
    await requested.promise;
    const latest = await choose(field("login.username"));
    pending.resolve(catalog);
    expect(await first).toEqual(unavailable);
    expect(await backend.use(latest)).toEqual(text);
    expect(client.field.mock.calls[0]?.slice(0, 4)).toEqual([
      stamp,
      itemId,
      "login.username",
      false,
    ]);
  });

  it("never starts a catalog read if a newer lookup supersedes the context read", async () => {
    const { backend, client } = fixture();
    const first = backend.candidates(password);
    const latest = backend.candidates(field("login.username"));
    expect(await first).toEqual(unavailable);
    expect(await latest).toMatchObject({ kind: "ready" });
    expect(client.catalog).toHaveBeenCalledTimes(1);
  });

  it("remembers when a selected search was cancelled, even if use has a new signal", async () => {
    const { backend, client } = fixture();
    const search = new AbortController();
    const listing = await backend.candidates(password, search.signal);
    if (listing.kind !== "ready" || !listing.preferred) throw new Error("Missing choice");
    search.abort();
    expect(await backend.use(listing.preferred, new AbortController().signal)).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
  });

  it.each([
    ["tab", { tabId: 71 }],
    ["frame", { frameId: 7, documentId: "different" }],
    ["document", { documentId: "next", topDocumentId: "next" }],
    ["page", { url: url + "?step=2", topUrl: url + "?step=2" }],
    ["quarantine", { quarantinedItemIds: [itemId] }],
    ["lock", { ready: false }],
  ])("invalidates the selected choice on a change of %s", async (_description, change) => {
    const { backend, context, client, choose } = fixture();
    const choice = await choose();
    Object.assign(context, change);
    expect(await backend.use(choice)).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
  });

  it.each(["keyGeneration", "snapshotId"] as const)("requires the original %s", async (key) => {
    const { backend, catalog, client, choose } = fixture();
    const choice = await choose();
    Object.assign(catalog, { [key]: anotherId });
    expect(await backend.use(choice)).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
  });

  it("cannot reuse a selection after settings withdraw the field", async () => {
    const { backend, client, settings, choose } = fixture();
    const choice = await choose();
    excludeField(settings, connection, itemId, "login.password");
    expect(await backend.use(choice)).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
  });

  it("discards an otherwise valid reply if the trusted host locks during the call", async () => {
    const { backend, client, context, choose } = fixture();
    const choice = await choose();
    client.field.mockImplementationOnce(async () => {
      context.ready = false;
      return text;
    });
    expect(await backend.use(choice)).toEqual(unavailable);
    expect(client.field).toHaveBeenCalledTimes(1);
  });

  it("discards an in-flight reply when the operation is cancelled", async () => {
    const { backend, client, choose } = fixture();
    const abort = new AbortController();
    const choice = await choose();
    client.field.mockImplementationOnce(async () => {
      abort.abort();
      return text;
    });
    expect(await backend.use(choice, abort.signal)).toEqual(unavailable);
    expect(client.field).toHaveBeenCalledTimes(1);
    expect(client.field.mock.calls[0]?.[4]).toBe(abort.signal);
  });
});

// The remote client double signs with a throwaway WebCrypto key. Pateat checks
// what the reply is bound to. The site's verifier holds the public key.
async function signed(
  input: { origin?: string; rpId?: string; challenge?: Uint8Array<ArrayBuffer> } = {},
) {
  const key = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const domain = input.rpId ?? rpId;
  const result = await createPasskeyAssertion(
    {
      origin: input.origin ?? origin,
      rpId: domain,
      challenge: input.challenge ?? new Uint8Array(32).fill(7),
      allowCredentialIds: [],
      userVerified: true,
    },
    { credentialId, rpId: domain, userHandle, counter: 0, discoverable: true },
    (auth, hash) => signAssertion(key.privateKey, auth, hash),
  );
  return { kind: "assertion", ...result };
}

describe("managed passkey assertions", () => {
  it("finds the credential by RP without a saved URI, activation or new password prompt", async () => {
    const { backend, client, choose } = fixture([login({ uris: [] })]);
    expect(await backend.candidates(password)).toEqual(empty);
    const choice = await choose(assertion);
    expect(choice).toEqual({ id: itemId, label: "First" });
    const response = await signed();
    client.assertion.mockResolvedValueOnce(response);
    expect(await backend.use(choice)).toEqual(response);
    expect(client.assertion.mock.calls[0]?.slice(0, 3)).toEqual([
      stamp,
      itemId,
      { origin, request, userActivation: false, policy: INITIAL_PASSKEY_POLICY, credentialId },
    ]);
    expect(client.field).not.toHaveBeenCalled();
  });

  it("respects a credential allow list even for a discoverable passkey", async () => {
    const { backend, client } = fixture();
    const allowCredentials = [{ type: "public-key", id: "AQID" }];
    expect(
      await backend.candidates({ ...assertion, request: { ...request, allowCredentials } }),
    ).toEqual(empty);
    expect(client.assertion).not.toHaveBeenCalled();
  });

  it("ignores other RPs but never signs the remaining account after an incomplete RP search", async () => {
    const { backend, client, settings, choose } = fixture([
      login(),
      login({ id: secondId, credentials: [{ ...passkey, rpId: "other.test" }] }),
      login({ id: anotherId, credentials: [{ ...passkey, keyAlgorithm: "unsupported" }] }),
    ]);
    expect(await backend.candidates(assertion)).toEqual(unavailable);
    excludeItem(settings, connection, anotherId);
    expect((await choose(assertion)).id).toBe(itemId);
    expect(client.assertion).not.toHaveBeenCalled();
  });

  it("requires a choice for two passkeys unless a site default identifies one", async () => {
    const { backend, client, settings, choose } = fixture([
      login(),
      login({
        id: secondId,
        name: "Second",
        credentials: [{ ...passkey, credentialId: anotherId }],
      }),
    ]);
    expect(await backend.candidates(assertion)).toEqual({
      kind: "ready",
      choices: [
        { id: itemId, label: "First" },
        { id: secondId, label: "Second" },
      ],
    });
    settings.siteDefaults.push({ ...account, origin, itemId: secondId });
    expect((await choose(assertion)).id).toBe(secondId);
    expect(client.assertion).not.toHaveBeenCalled();
  });

  it.each([
    ["wrong RP", { rpId: "other.test" }],
    ["short challenge", { challenge: "AQID" }],
    ["signing bytes", { clientDataHash: "AQID" }],
    [
      "external-only credential",
      { allowCredentials: [{ type: "public-key", id: credentialId, transports: ["usb"] }] },
    ],
  ])("refuses a request with %s", async (_description, changes) => {
    const { backend, client } = fixture();
    expect(await backend.candidates({ ...assertion, request: { ...request, ...changes } })).toEqual(
      unavailable,
    );
    expect(client.assertion).not.toHaveBeenCalled();
  });

  it("honors the browser-only setting, the gesture policy and the top-document boundary", async () => {
    const { backend, context, settings, client } = fixture();
    settings.passkeyBrowserSites.push({ hostname: rpId });
    expect(await backend.candidates(assertion)).toEqual(unavailable);
    settings.passkeyBrowserSites = [];
    settings.passkeyPolicy = { presence: "activation", verification: "always" };
    expect(await backend.candidates(assertion)).toEqual(unavailable);
    settings.passkeyPolicy = { presence: "always", verification: "never" };
    expect(await backend.candidates(assertion)).toEqual(unavailable);
    settings.passkeyPolicy = { ...INITIAL_PASSKEY_POLICY };
    Object.assign(context, { frameId: 3, documentId: "child" });
    expect(await backend.candidates(assertion)).toEqual(unavailable);
    expect(client.assertion).not.toHaveBeenCalled();
  });

  // As in the local runtime, select from all matches before checking which can sign.
  const counted = login({
    id: secondId,
    name: "Counted",
    credentials: [{ ...passkey, credentialId: "b64.AQID", counter: "1" }],
  });

  it("signs with a usable default even when a competing credential has a counter", async () => {
    const { backend, settings, client } = fixture([counted, login()]);
    settings.siteDefaults.push({ ...account, origin, itemId });
    const result = await backend.candidates(assertion);
    const preferred = { id: itemId, label: "First" };
    expect(result).toEqual({ kind: "ready", choices: [preferred], preferred });
    if (result.kind !== "ready" || !result.preferred) throw new Error("Missing site default");
    const reply = await signed();
    client.assertion.mockResolvedValueOnce(reply);
    expect(await backend.use(result.preferred)).toEqual(reply);
    expect(client.assertion.mock.calls[0]?.[1]).toBe(itemId);
  });

  it.each([
    ["only a counted credential", [counted], false],
    ["a counted default", [login(), counted], true],
    ["one usable credential after filtering", [login(), counted], false],
  ] as const)("never signs automatically with %s", async (_label, items, preferCounted) => {
    const { backend, settings, client } = fixture([...items]);
    if (preferCounted) settings.siteDefaults.push({ ...account, origin, itemId: secondId });
    expect(await backend.candidates(assertion)).toEqual(unavailable);
    expect(client.assertion).not.toHaveBeenCalled();
  });

  it("still offers a choice when two usable credentials remain", async () => {
    const third = login({
      id: anotherId,
      name: "Third",
      credentials: [{ ...passkey, credentialId: "b64.BAUG" }],
    });
    const { backend, client } = fixture([login(), counted, third]);
    expect(await backend.candidates(assertion)).toEqual({
      kind: "ready",
      choices: [
        { id: itemId, label: "First" },
        { id: anotherId, label: "Third" },
      ],
    });
    expect(client.assertion).not.toHaveBeenCalled();
  });

  it("rechecks the document before returning the assertion", async () => {
    const { backend, client, context, choose } = fixture();
    const choice = await choose(assertion);
    client.assertion.mockImplementationOnce(async () => {
      Object.assign(context, { documentId: "new", topDocumentId: "new" });
      return signed();
    });
    expect(await backend.use(choice)).toEqual(unavailable);
    expect(client.assertion).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["origin", { origin: "https://another.test" }],
    ["RP", { rpId: "another.test" }],
    ["challenge", { challenge: new Uint8Array(32).fill(9) }],
  ] as const)(
    "discards a syntactically valid assertion for another %s",
    async (_description, change) => {
      const { backend, client, choose } = fixture();
      const choice = await choose(assertion);
      client.assertion.mockResolvedValueOnce(await signed(change));
      expect(await backend.use(choice)).toEqual(unavailable);
    },
  );

  it.each([
    ["credential ID", { credentialId: "AQID" }],
    ["user handle", { userHandle: null }],
    ["signature", { signature: "AQID" }],
    ["unexpected field", { notes: "synthetic detail" }],
  ])("refuses a reply with a mismatched or invalid %s", async (_description, change) => {
    const { backend, client, choose } = fixture();
    const choice = await choose(assertion);
    client.assertion.mockResolvedValueOnce({ ...(await signed()), ...change });
    expect(await backend.use(choice)).toEqual(unavailable);
  });
});

describe("a running login keeps its own item for fields and passkeys", () => {
  const attempt = { id: "login-1", connectionId, itemId, snapshotId };
  const otherCredential = { ...passkey, credentialId: "b64.AQID" };

  function running(first = login()) {
    const h = fixture([
      first,
      login({ id: secondId, name: "Second", credentials: [otherCredential] }),
    ]);
    h.context.attempt = { ...attempt };
    h.settings.siteDefaults.push({ ...account, origin, itemId: secondId });
    return h;
  }
  it("uses the running login even when another account is the saved site default", async () => {
    const { backend, client } = running();
    const expected = { id: itemId, label: "First" };
    expect(await backend.candidates(password)).toEqual({
      kind: "ready",
      choices: [expected],
      preferred: expected,
    });
    const result = await backend.candidates(assertion);
    expect(result).toEqual({ kind: "ready", choices: [expected], preferred: expected });
    if (result.kind !== "ready" || !result.preferred) throw new Error("Missing running choice");
    const reply = await signed();
    client.assertion.mockResolvedValueOnce(reply);
    expect(await backend.use(result.preferred)).toEqual(reply);
    expect(client.assertion.mock.calls[0]?.[1]).toBe(itemId);
  });
  it("does not use the sole other passkey when the running account has none", async () => {
    const { backend, client } = running(login({ credentials: [] }));
    expect(await backend.candidates(assertion)).toEqual(empty);
    expect(client.assertion).not.toHaveBeenCalled();
  });
  it("does not switch accounts when only the other passkey is on the allow list", async () => {
    const { backend, client } = running();
    const allowCredentials = [{ type: "public-key", id: "AQID" }];
    expect(
      await backend.candidates({ ...assertion, request: { ...request, allowCredentials } }),
    ).toEqual(empty);
    expect(client.assertion).not.toHaveBeenCalled();
  });
  it("keeps the default out when the running item is excluded or missing", async () => {
    const { backend, settings, context } = running();
    excludeItem(settings, connection, itemId);
    expect(await backend.candidates(assertion)).toEqual(empty);
    context.attempt = { ...attempt, itemId: anotherId };
    expect(await backend.candidates(password)).toEqual(empty);
    expect(await backend.candidates(assertion)).toEqual(empty);
  });
  it("does not answer on behalf of a login in another connection", async () => {
    const { context, backend } = running();
    context.attempt = { ...attempt, connectionId: "other" };
    expect(await backend.candidates(password)).toEqual(unavailable);
    expect(await backend.candidates(assertion)).toEqual(unavailable);
  });
  it("withholds candidates and values after the attempt's snapshot is retired", async () => {
    const { context, backend, client } = running();
    context.attempt = { ...attempt, snapshotId: anotherId };
    expect(await backend.candidates(password)).toEqual(unavailable);
    expect(await backend.candidates(assertion)).toEqual(unavailable);
    expect(await backend.loginField(fillRequest())).toBeUndefined();
    expect(client.field).not.toHaveBeenCalled();
    expect(client.assertion).not.toHaveBeenCalled();
  });
  it("keeps a field bound to the running item across repeated fills", async () => {
    const { backend, client, context } = running();
    const input = fillRequest();
    expect(await backend.loginField(input)).toBe(text.value);
    context.attempt = { ...attempt, itemId: secondId };
    expect(await backend.loginField(input)).toBeUndefined();
    expect(client.field).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["attempt", { attempt: { ...attempt, id: "login-2" } }],
    ["account", { attempt: { ...attempt, itemId: secondId } }],
    ["end of login", { attempt: null }],
    ["incognito mode", { incognito: true }],
  ])("retires a passkey selection after a change of %s", async (_label, change) => {
    const { backend, client, context, choose } = running();
    const choice = await choose(assertion);
    Object.assign(context, change);
    expect(await backend.use(choice)).toEqual(unavailable);
    expect(client.assertion).not.toHaveBeenCalled();
  });
  it("requires activation and a regular tab for Immediate UI", async () => {
    const { backend, client, context, choose } = running();
    const immediate = { ...assertion, request: { ...request, uiMode: "immediate" as const } };
    expect(await backend.candidates(immediate)).toEqual(unavailable);
    immediate.userActivation = true;
    expect((await choose(immediate)).id).toBe(itemId);
    context.incognito = true;
    expect(await backend.candidates(immediate)).toEqual(unavailable);
    expect(client.assertion).not.toHaveBeenCalled();
  });
  it("keeps notes in eligibility without ever resolving them for a fill", async () => {
    const { backend, client, settings, choose } = running(login({ fields: [] }));
    for (const slot of ["login.username", "login.password", "login.totp-code"])
      excludeField(settings, connection, itemId, slot);
    expect((await choose(assertion)).id).toBe(itemId);
    expect(await backend.use(await choose(field("notes")))).toEqual(unavailable);
    expect(client.field).not.toHaveBeenCalled();
    excludeField(settings, connection, itemId, "notes");
    expect(await backend.candidates(assertion)).toEqual(empty);
  });
  it("does not promote a competing account when only notes remain eligible", async () => {
    const { backend, settings } = fixture([
      login({ fields: [] }),
      login({ id: secondId, name: "Second" }),
    ]);
    for (const slot of ["login.username", "login.password", "login.totp-code"])
      excludeField(settings, connection, itemId, slot);
    expect(await backend.candidates(password)).toEqual({
      kind: "ready",
      choices: [
        { id: itemId, label: "First" },
        { id: secondId, label: "Second" },
      ],
    });
  });
});
