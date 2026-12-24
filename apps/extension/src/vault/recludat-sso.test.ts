import { describe, expect, it, vi } from "vitest";
import { createDefaultSettings, type SettingsResponse } from "@pateat/contracts";
import { createVaultSsoSource, type SsoIdpChoice, type SsoSourceRef } from "../login/sso-vault";
import { excludeField, setAccountPolicy } from "./__fixtures__/policy";
import {
  account,
  connection,
  connectionId,
  itemId,
  login,
  server,
  userId,
} from "./__fixtures__/recludat";
import type { RecludatCatalog, RecludatClient, RecludatItem } from "./recludat";
import { createRecludatLogin } from "./recludat-login";
import type { RecludatHost } from "./recludat-session";

const idpId = "66666666-6666-4666-8666-666666666666";
const otherId = "77777777-7777-4777-8777-777777777777";
const keyGeneration = "33333333-3333-4333-8333-333333333333";
const idpOrigin = "https://idp.example.test";
const username = "Synthetic@example.test";
const generation = (index: number) => `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`;
const sso = (name = "SSO") => ({ name, type: 0 as const, linkedId: null, code: false });
const plain = (changes: Partial<RecludatItem>) =>
  login({ totp: false, reprompt: false, fields: [], credentials: [], ...changes });
/** The site's item: no password of its own, and one `SSO` field. */
const siteItem = (changes: Partial<RecludatItem> = {}) =>
  plain({ password: false, fields: [sso()], ...changes });
const idpItem = (changes: Partial<RecludatItem> = {}) =>
  plain({ id: idpId, name: "IdP", uris: [{ uri: `${idpOrigin}/login`, match: null }], ...changes });
const otherItem = (changes: Partial<RecludatItem> = {}) =>
  plain({
    id: otherId,
    name: "Other",
    uris: [{ uri: "https://other.example.test/", match: null }],
    ...changes,
  });
const method = "https://idp.example.test/start";
const choice: SsoIdpChoice = { account: { connectionId, itemId: idpId }, origin: idpOrigin };

/** One managed account. `values` holds what Recludat would answer, by item and slot. */
function fixture(
  first: RecludatItem[] = [siteItem(), idpItem(), otherItem()],
  answers: Record<string, string> = {},
) {
  let items = first;
  let index = 1;
  const values: Record<string, string> = {
    [`${itemId} custom.0`]: method,
    ...Object.fromEntries(first.map(({ id }) => [`${id} login.username`, username])),
    ...answers,
  };
  const value = (id: string, slot: string) => {
    const found = values[`${id} ${slot}`];
    if (found === undefined) throw new Error("synthetic refusal");
    return { kind: "text", value: found };
  };
  const field = vi.fn<RecludatClient["field"]>(async (_snapshot, id, slot) => value(id, slot));
  const usernames = vi.fn<RecludatClient["usernames"]>(async (_snapshot, ids) =>
    ids.map((id) => value(id, "login.username")),
  );
  const revision = () => ({
    keyGeneration,
    snapshotId: generation(index),
    content: index.toString(16).repeat(64),
  });
  const host: RecludatHost = {
    connectionId,
    server,
    userId,
    keyGeneration,
    scan: async (previous) =>
      previous?.snapshotId === generation(index)
        ? { kind: "unchanged", revision: revision() }
        : {
            kind: "catalog",
            revision: revision(),
            catalog: {
              connectionId,
              userId,
              keyGeneration,
              snapshotId: generation(index),
              items: structuredClone(items),
              uriContext: { defaultMatch: 0, equivalentDomains: [] },
            } satisfies RecludatCatalog,
          },
    selection: () => ({ field, usernames, assertion: async () => undefined }),
  };
  const settings = createDefaultSettings({ connections: [] });
  setAccountPolicy(settings, connection);
  const launch = {
    ready: true,
    connections: [{ connectionId, server, userId, keyGeneration }],
  };
  const managed = createRecludatLogin({
    hosts: [host],
    launch: async () => structuredClone(launch),
    settings: async () => structuredClone(settings),
    regex: { run: async () => new Map() },
  });
  const snapshot = { version: 1 as const, revision: 1, settings };
  const source = createVaultSsoSource(
    { ...managed.sso, snapshotCurrent: managed.snapshotCurrent },
    async (): Promise<SettingsResponse> => ({
      version: 1,
      ok: true,
      snapshot: structuredClone(snapshot),
      catalog: await managed.metadata.catalog(structuredClone(snapshot)),
    }),
  );
  return {
    source,
    managed,
    /** The connection as the settings store reads it now. */
    connection: async () => (await managed.metadata.catalog(snapshot)).connections[0]!,
    settings,
    launch,
    field,
    usernames,
    values,
    /** The usernames and fields asked for, in order. */
    asked: () => [
      ...usernames.mock.calls.flatMap(([, ids]) => ids.map((id) => `${id} login.username`)),
      ...field.mock.calls.map(([, id, slot]) => `${id} ${slot}`),
    ],
    change(changed = items) {
      items = changed;
      index += 1;
    },
    async described(): Promise<SsoSourceRef> {
      const found = await source.describe({ connectionId, itemId });
      if (!found.ok) throw new Error(found.reason);
      field.mockClear();
      usernames.mockClear();
      return {
        account: { connectionId, itemId },
        method: { number: 1 },
        sourceEvidence: found.data.sourceEvidence,
      };
    },
  };
}

describe("an SSO sign-in with the managed vault", () => {
  it("finds the IdP account that a URL names and reads no other username", async () => {
    const h = fixture();
    const described = await h.source.describe({ connectionId, itemId });
    expect(described).toMatchObject({
      ok: true,
      data: { methods: [{ method: { number: 1 }, automatic: true, form: "url" }] },
    });
    expect(JSON.stringify(described)).not.toMatch(/idp\.example|Synthetic@|usernameProof/u);
    const source = await h.described();
    expect(await h.source.candidates(source)).toMatchObject({
      ok: true,
      data: { candidates: [{ account: choice.account, origins: [idpOrigin] }] },
    });
    expect(await h.source.validate(source, choice)).toMatchObject({ ok: true });
    expect(h.asked().some((read) => read.startsWith(otherId))).toBe(false);
    expect(h.asked().some((read) => read.includes("password"))).toBe(false);
  });

  it("holds a labelled method to its saved IdP account and lists none itself", async () => {
    const h = fixture([siteItem({ password: true }), idpItem(), otherItem()], {
      [`${itemId} custom.0`]: `[Example] ${username.toLowerCase()}`,
    });
    const source = await h.described();
    expect(await h.source.candidates(source)).toMatchObject({ ok: true, data: { candidates: [] } });
    expect(h.usernames).not.toHaveBeenCalled();
    expect(await h.source.validate(source, choice)).toMatchObject({
      ok: true,
      data: { candidates: [{ account: choice.account }] },
    });
    expect(h.usernames.mock.calls.map(([, ids]) => ids)).toEqual([[idpId]]);
    h.values[`${idpId} login.username`] = "another@example.test";
    expect(await h.source.validate(source, choice)).toEqual({
      ok: false,
      reason: "mapping-unresolved",
    });
  });

  it("never asks for a field that the settings exclude", async () => {
    const evidence = `bitwarden-v1:sha256:${"b".repeat(64)}`;
    const revisionDate = "2026-12-24T00:00:00Z";
    const h = fixture([
      siteItem({ evidence, revisionDate }),
      idpItem({ evidence, revisionDate, fields: [sso("SSO 2")] }),
    ]);
    const source = await h.described();
    // Its text could be a URL, which makes the account one that is never the IdP's.
    excludeField(h.settings, connection, idpId, { custom: "SSO 2" });
    h.settings.customFieldReviews.push({ ...account, itemId: idpId, evidence, revisionDate });
    expect(await h.source.validate(source, choice)).toEqual({
      ok: false,
      reason: "field-unreadable",
    });
    expect(h.asked()).not.toContain(`${idpId} custom.0`);
    h.field.mockClear();
    excludeField(h.settings, connection, itemId, { custom: "SSO" });
    h.settings.customFieldReviews.push({ ...account, itemId, evidence, revisionDate });
    expect(await h.source.describe({ connectionId, itemId })).toMatchObject({
      ok: true,
      data: { methods: [] },
    });
    expect(h.field).not.toHaveBeenCalled();

    const own = fixture();
    excludeField(own.settings, connection, itemId, "login.username");
    expect(await own.source.describe({ connectionId, itemId })).toEqual({
      ok: false,
      reason: "username-missing",
      field: "SSO",
    });
    expect(own.usernames).not.toHaveBeenCalled();
  });

  it("passes over an account that signs in through an IdP itself", async () => {
    const h = fixture([siteItem(), idpItem({ fields: [sso("SSO 2")] })], {
      [`${idpId} custom.0`]: "https://third.example.test/",
    });
    const source = await h.described();
    expect(await h.source.candidates(source)).toMatchObject({ ok: true, data: { candidates: [] } });
    expect(await h.source.validate(source, choice)).toEqual({
      ok: false,
      reason: "signs-in-with-sso",
    });
  });

  it("refuses a candidate whose URI rule it cannot evaluate, once its username matches", async () => {
    const regex = otherItem({ uris: [{ uri: "^https://", match: 4 }] });
    const h = fixture([siteItem(), idpItem(), regex]);
    expect(await h.source.candidates(await h.described())).toEqual({
      ok: false,
      reason: "uri-unavailable",
    });
    h.values[`${otherId} login.username`] = "another@example.test";
    expect(await h.source.candidates(await h.described())).toMatchObject({ ok: true });
  });

  it("keeps a method across a sync and drops it once its item changes", async () => {
    const h = fixture();
    const source = await h.described();
    h.change();
    expect(await h.source.validate(source, choice)).toMatchObject({ ok: true });
    h.change([siteItem({ revisionDate: "2026-12-24T00:00:00Z" }), idpItem()]);
    expect(await h.source.validate(source, choice)).toEqual({
      ok: false,
      reason: "source-changed",
    });
  });

  it("answers nothing from a vault that changes, refuses or ends during a read", async () => {
    const changed = fixture();
    const source = await changed.described();
    changed.usernames.mockImplementationOnce(async () => {
      changed.change([siteItem(), idpItem({ inactive: true })]);
      return [{ kind: "text", value: username }];
    });
    expect(await changed.source.validate(source, choice)).toEqual({
      ok: false,
      reason: "scope-changed",
    });

    const refusing = fixture();
    refusing.field.mockRejectedValueOnce(new Error("synthetic outage"));
    expect(await refusing.source.describe({ connectionId, itemId })).toEqual({
      ok: false,
      reason: "vault-unavailable",
    });

    // Without the second check the item's own username would still be asked for.
    const ended = fixture();
    ended.field.mockImplementationOnce(async () => {
      ended.launch.ready = false;
      return { kind: "text", value: method };
    });
    expect(await ended.source.describe({ connectionId, itemId })).toMatchObject({ ok: false });
    expect(ended.asked()).toEqual([`${itemId} custom.0`]);
    expect(await ended.source.describe({ connectionId, itemId })).toMatchObject({ ok: false });
    expect(ended.asked()).toHaveLength(1);
  });

  it("reads one field at a time and stops at the first that fails", async () => {
    const h = fixture([siteItem({ fields: [sso(), sso("SSO 2"), sso("SSO 3")] }), idpItem()]);
    h.field.mockRejectedValueOnce(new Error("synthetic refusal"));
    h.field.mockImplementation(() => new Promise(() => {}));
    expect(await h.source.describe({ connectionId, itemId })).toEqual({
      ok: false,
      reason: "vault-unavailable",
    });
    expect(h.asked()).toEqual([`${itemId} custom.0`]);
  });

  it("takes an empty SSO field as no method", async () => {
    const h = fixture([siteItem(), idpItem({ fields: [sso("SSO 2")] })], {
      [`${idpId} custom.0`]: "",
    });
    const source = await h.described();
    expect(await h.source.validate(source, choice)).toMatchObject({ ok: true });
    h.values[`${itemId} custom.0`] = "";
    expect(await h.source.describe({ connectionId, itemId })).toEqual({
      ok: false,
      reason: "invalid-value",
      field: "SSO",
    });
  });

  it("leaves an account unknown that has too many SSO fields to read", async () => {
    const fields = Array.from({ length: 33 }, (_, index) => sso(`SSO ${index + 1}`));
    const h = fixture([siteItem(), idpItem({ fields })]);
    const source = await h.described();
    expect(await h.source.validate(source, choice)).toEqual({
      ok: false,
      reason: "field-unreadable",
    });
    expect(h.field.mock.calls.every(([, id]) => id === itemId)).toBe(true);
  });

  it("compares more accounts than one exchange answers", async () => {
    const many = Array.from({ length: 40 }, (_, index) =>
      idpItem({ id: `88888888-8888-4888-8888-${String(index).padStart(12, "0")}` }),
    );
    const names = many.map(({ id }, index) => [
      `${id} login.username`,
      `other${index}@example.test`,
    ]);
    const h = fixture([siteItem(), ...many, idpItem()], {
      ...Object.fromEntries(names),
      [`${idpId} login.username`]: username,
    });
    const source = await h.described();
    expect(await h.source.candidates(source)).toMatchObject({
      ok: true,
      data: { candidates: [{ account: choice.account }] },
    });
    expect(h.usernames.mock.calls.map(([, ids]) => ids.length)).toEqual([1, 32, 9]);
  });

  it("gives a running flow a username only from the vault it started with", async () => {
    const h = fixture([siteItem(), idpItem({ username: false }), otherItem()]);
    const started = await h.connection();
    expect(await h.managed.sso.username(started, itemId)).toBe(username);
    expect(await h.managed.sso.username(started, idpId)).toBeUndefined();
    h.usernames.mockClear();
    h.launch.ready = false;
    expect(await h.managed.sso.username(started, itemId)).toBeUndefined();
    h.launch.ready = true;
    h.change();
    await h.connection();
    expect(await h.managed.sso.username(started, itemId)).toBeUndefined();
    expect(h.usernames).not.toHaveBeenCalled();
  });
});
