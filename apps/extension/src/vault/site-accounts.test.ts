import { describe, expect, it, vi } from "vitest";
import {
  createDefaultSettings,
  DUMMY_VAULT_CATALOG,
  type LocalSettings,
  type SettingsResponse,
  type VaultCatalog,
} from "@pateat/contracts";
import type { UriCandidates } from "../crypto/wire";
import type { LoginUsernameSource } from "../login/vault";
import type { PasskeyFinder } from "../passkeys/vault";
import { vaultFailure } from "./record";
import { excludeField, excludeItem, setAccountPolicy } from "./__fixtures__/policy";
import { createSiteAccountsHandler, findSiteAccounts, rpIdsFor } from "./site-accounts";
import type { LiveUriMatcher } from "./site-candidates";

const snapshotId = "11111111-1111-4111-8111-111111111111";
const userId = "33333333-3333-4333-8333-333333333333";
const uriItem = "44444444-4444-4444-8444-444444444444";
const passkeyItem = "55555555-5555-4555-8555-555555555555";
const otherItem = "66666666-6666-4666-8666-666666666666";
const excludedItem = "77777777-7777-4777-8777-777777777777";
const origin = "https://my.bank.example";
const item = (id: string) => ({
  id,
  label: "Same name",
  allowedOrigins: [],
  groupIds: [],
  fields: [
    { id: "login.username", label: "Username", name: null, kind: "text" as const },
    { id: "login.password", label: "Password", name: null, kind: "hidden" as const },
  ],
});

function saved(state: "ready" | "unavailable" = "ready"): Extract<SettingsResponse, { ok: true }> {
  const catalog: VaultCatalog = {
    connections: [
      ...structuredClone(DUMMY_VAULT_CATALOG.connections),
      {
        id: "live",
        label: "Live",
        provider: "bitwarden",
        server: "cloud-us",
        userId,
        ...(state === "ready" ? { snapshotId } : {}),
        state,
        groups: [],
        items: [uriItem, passkeyItem, otherItem, excludedItem].map(item),
      },
    ],
  };
  const settings = createDefaultSettings(catalog);
  return { version: 1, ok: true, snapshot: { version: 1, revision: 3, settings }, catalog };
}
/** Saved settings with the live vault enabled, as the draft enables it. */
function enabled(): Extract<SettingsResponse, { ok: true }> {
  const value = saved();
  value.snapshot.settings = draft(value);
  return value;
}
/** The settings page's draft: real connections start disabled until the owner enables one. */
function draft(value = saved()): LocalSettings {
  const settings = structuredClone(value.snapshot.settings);
  const live = value.catalog.connections.find((entry) => entry.id === "live")!;
  setAccountPolicy(settings, live);
  return excludeItem(settings, live, excludedItem);
}

const uris = (overrides: Partial<UriCandidates> = {}): UriCandidates => ({
  connectionId: "live",
  userId,
  snapshotId,
  targetOrigin: origin,
  candidates: [uriItem, excludedItem].map((itemId) => ({
    itemId,
    matches: [{ uriIndex: 0, match: 0 }],
  })),
  unavailableUris: [],
  unavailableItemIds: [],
  ...overrides,
});
const passkey = (itemId: string, rpId: string) => ({
  connectionId: "live",
  userId,
  snapshotId,
  itemId,
  credentialId: "AQID",
  rpId,
  userHandle: "AQID",
  discoverable: true,
  counter: 0,
  userName: null,
});
const passkeys =
  (holders: Record<string, string[]> = {}): PasskeyFinder =>
  async (connectionId, rpId) => ({
    ok: true,
    data: {
      connectionId,
      userId,
      snapshotId,
      rpId,
      candidates: (holders[rpId] ?? []).map((itemId) => passkey(itemId, rpId)),
      unavailableItemIds: [],
    },
  });

describe("findSiteAccounts", () => {
  it("lists eligible URI matches and passkey holders for the origin, nothing else", async () => {
    const matchUris = vi.fn<LiveUriMatcher>().mockResolvedValue({ ok: true, data: uris() });
    const findPasskeys = vi.fn(passkeys({ "bank.example": [passkeyItem, uriItem, excludedItem] }));
    const result = await findSiteAccounts({
      saved: saved(),
      settings: draft(),
      origin,
      matchUris,
      findPasskeys,
    });
    expect(result).toEqual({
      version: 1,
      ok: true,
      origin,
      accounts: [
        { connectionId: "live", itemId: uriItem, uri: true, passkey: true },
        { connectionId: "live", itemId: passkeyItem, uri: false, passkey: true },
      ],
      complete: true,
    });
    // Only the live vault is asked; the bundled demo vaults answer from static origins.
    expect(matchUris.mock.calls).toEqual([["live", `${origin}/`, undefined]]);
    expect(findPasskeys.mock.calls).toEqual([
      ["live", "my.bank.example"],
      ["live", "bank.example"],
    ]);
  });

  it.each([
    ["http://localhost:8080", ["localhost"]],
    ["http://127.0.0.1:8080", []],
    ["http://router.example", []],
  ])("on %s searches passkeys for %j only, as Bitwarden (ADR 0050)", async (page, rpIds) => {
    const matchUris = vi
      .fn<LiveUriMatcher>()
      .mockResolvedValue({ ok: true, data: uris({ targetOrigin: page, candidates: [] }) });
    const findPasskeys = vi.fn(passkeys({ localhost: [passkeyItem] }));
    const result = await findSiteAccounts({
      saved: saved(),
      settings: draft(),
      origin: page,
      matchUris,
      findPasskeys,
    });
    expect(findPasskeys.mock.calls).toEqual(rpIds.map((rpId) => ["live", rpId]));
    expect(result).toMatchObject({
      ok: true,
      accounts: rpIds.length
        ? [{ connectionId: "live", itemId: passkeyItem, uri: false, passkey: true }]
        : [],
    });
  });
  it("reads the login username of matched live items only", async () => {
    const readUsernames = vi.fn<LoginUsernameSource>(async (_connection, itemIds) =>
      Object.fromEntries(
        itemIds.map((itemId) => [itemId, itemId === uriItem ? "alice@example.test" : null]),
      ),
    );
    const result = await findSiteAccounts({
      saved: enabled(),
      settings: draft(),
      origin: "https://bank.example",
      matchUris: async () => ({
        ok: true,
        data: uris({ targetOrigin: "https://bank.example", candidates: [] }),
      }),
      findPasskeys: passkeys({ "bank.example": [uriItem, passkeyItem] }),
      readUsernames,
    });
    expect(result).toMatchObject({
      ok: true,
      accounts: expect.arrayContaining([
        {
          connectionId: "live",
          itemId: uriItem,
          uri: false,
          passkey: true,
          username: "alice@example.test",
        },
        { connectionId: "live", itemId: passkeyItem, uri: false, passkey: true },
      ]),
    });
    // The demo vaults' static matches and unmatched live items are never asked for, and the
    // matched ones are asked for together.
    expect(
      readUsernames.mock.calls.map(([connection, itemIds]) => [connection.id, itemIds]),
    ).toEqual([["live", [uriItem, passkeyItem]]]);
  });

  it("reads the login usernames of named items that do not match, under the same rules", async () => {
    const readUsernames = vi.fn<LoginUsernameSource>(async (_connection, itemIds) =>
      Object.fromEntries(itemIds.map((itemId) => [itemId, `${itemId.slice(0, 1)}@example.test`])),
    );
    const result = await findSiteAccounts({
      saved: enabled(),
      settings: draft(),
      origin: "https://bank.example",
      // The saved default's item, a matched item, an excluded item and a demo item.
      named: [
        { connectionId: "live", itemId: otherItem },
        { connectionId: "live", itemId: uriItem },
        { connectionId: "live", itemId: excludedItem },
        { connectionId: "demo-personal", itemId: "primary" },
      ],
      matchUris: async () => ({
        ok: true,
        data: uris({ targetOrigin: "https://bank.example", candidates: [] }),
      }),
      findPasskeys: passkeys({ "bank.example": [uriItem] }),
      readUsernames,
    });
    expect(result).toMatchObject({
      ok: true,
      accounts: expect.arrayContaining([
        {
          connectionId: "live",
          itemId: uriItem,
          uri: false,
          passkey: true,
          username: "4@example.test",
        },
      ]),
      // A named item that matched is listed once, under the matches.
      named: [{ connectionId: "live", itemId: otherItem, username: "6@example.test" }],
    });
    // An excluded item and the demo vaults are never asked for.
    expect(
      readUsernames.mock.calls.map(([connection, itemIds]) => [connection.id, itemIds]),
    ).toEqual([["live", [uriItem, otherItem]]]);
  });

  it("does not name an item the draft no longer uses", async () => {
    const readUsernames = vi.fn<LoginUsernameSource>(async () => ({}));
    const value = enabled();
    const live = value.catalog.connections.find((entry) => entry.id === "live")!;
    const result = await findSiteAccounts({
      saved: value,
      // Saved as usable, but excluded in the unsaved draft.
      settings: excludeItem(draft(), live, otherItem),
      origin: "https://bank.example",
      named: [{ connectionId: "live", itemId: otherItem }],
      matchUris: async () => ({
        ok: true,
        data: uris({ targetOrigin: "https://bank.example", candidates: [] }),
      }),
      findPasskeys: passkeys(),
      readUsernames,
    });
    expect(result).not.toHaveProperty("named");
    expect(readUsernames).not.toHaveBeenCalled();
  });

  it("does not name an item whose username the draft excludes", async () => {
    const value = enabled();
    const live = value.catalog.connections.find((entry) => entry.id === "live")!;
    const readUsernames = vi.fn<LoginUsernameSource>(async () => ({}));
    const result = await findSiteAccounts({
      saved: value,
      settings: excludeField(draft(), live, otherItem, "login.username"),
      origin: "https://bank.example",
      named: [{ connectionId: "live", itemId: otherItem }],
      matchUris: async () => ({
        ok: true,
        data: uris({ targetOrigin: "https://bank.example", candidates: [] }),
      }),
      findPasskeys: passkeys(),
      readUsernames,
    });
    expect(result).not.toHaveProperty("named");
    expect(readUsernames).not.toHaveBeenCalled();
  });

  it("answers without named usernames when none was read", async () => {
    const result = await findSiteAccounts({
      saved: saved(),
      settings: draft(),
      origin: "https://bank.example",
      named: [{ connectionId: "live", itemId: otherItem }],
      matchUris: async () => ({
        ok: true,
        data: uris({ targetOrigin: "https://bank.example", candidates: [] }),
      }),
      findPasskeys: passkeys(),
      readUsernames: async () => ({}),
    });
    expect(result).not.toHaveProperty("named");
  });

  it("lists the matches without usernames when reading them fails", async () => {
    const result = await findSiteAccounts({
      saved: enabled(),
      settings: draft(),
      origin,
      matchUris: async () => ({ ok: true, data: uris() }),
      findPasskeys: passkeys(),
      readUsernames: async () => {
        throw new Error("Synthetic read failure");
      },
    });
    expect(result).toMatchObject({ ok: true, accounts: [{ itemId: uriItem }] });
    expect(result.ok && result.accounts[0]).not.toHaveProperty("username");
  });

  it("does not read a username the draft excludes", async () => {
    const value = saved();
    const settings = excludeField(
      draft(value),
      value.catalog.connections.find((entry) => entry.id === "live")!,
      uriItem,
      "login.username",
    );
    const readUsernames = vi.fn<LoginUsernameSource>(async (_connection, itemIds) =>
      Object.fromEntries(itemIds.map((itemId) => [itemId, "alice@example.test"])),
    );
    const result = await findSiteAccounts({
      saved: enabled(),
      settings,
      origin,
      matchUris: async () => ({ ok: true, data: uris() }),
      findPasskeys: passkeys(),
      readUsernames,
    });
    expect(result).toMatchObject({ ok: true, accounts: [{ itemId: uriItem }] });
    expect(result.ok && result.accounts[0]).not.toHaveProperty("username");
    expect(readUsernames).not.toHaveBeenCalled();
  });

  it("does not read a username the saved settings exclude or a quarantined item", async () => {
    const value = enabled();
    const live = value.catalog.connections.find((entry) => entry.id === "live")!;
    value.snapshot.settings = excludeField(
      value.snapshot.settings,
      live,
      uriItem,
      "login.username",
    );
    live.quarantinedItemIds = [passkeyItem];
    const readUsernames = vi.fn<LoginUsernameSource>(async (_connection, itemIds) =>
      Object.fromEntries(itemIds.map((itemId) => [itemId, "alice@example.test"])),
    );
    const result = await findSiteAccounts({
      saved: value,
      settings: draft(),
      origin: "https://bank.example",
      matchUris: async () => ({
        ok: true,
        data: uris({ targetOrigin: "https://bank.example", candidates: [] }),
      }),
      findPasskeys: passkeys({ "bank.example": [uriItem, passkeyItem] }),
      readUsernames,
    });
    expect(result.ok && result.accounts.some((account) => "username" in account)).toBe(false);
    expect(readUsernames).not.toHaveBeenCalled();
  });

  it("does not read a username for a vault only the draft enables", async () => {
    const readUsernames = vi.fn<LoginUsernameSource>(async () => ({}));
    const result = await findSiteAccounts({
      saved: saved(),
      settings: draft(),
      origin: "https://bank.example",
      matchUris: async () => ({
        ok: true,
        data: uris({ targetOrigin: "https://bank.example", candidates: [] }),
      }),
      findPasskeys: passkeys({ "bank.example": [uriItem] }),
      readUsernames,
    });
    expect(result).toMatchObject({ ok: true });
    expect(readUsernames).not.toHaveBeenCalled();
  });

  it("searches what the draft enables, not only the saved settings", async () => {
    const value = saved();
    const matchUris = vi.fn<LiveUriMatcher>().mockResolvedValue({ ok: true, data: uris() });
    const disabled = await findSiteAccounts({
      saved: value,
      settings: value.snapshot.settings,
      origin,
      matchUris,
      findPasskeys: passkeys(),
    });
    expect(disabled).toMatchObject({ ok: true, accounts: [], complete: true });
    expect(matchUris).not.toHaveBeenCalled();
    expect(
      await findSiteAccounts({
        saved: value,
        settings: draft(value),
        origin,
        matchUris,
        findPasskeys: passkeys(),
      }),
    ).toMatchObject({ ok: true, accounts: [{ itemId: uriItem }] });
  });

  it("lists bundled demo items by their static origins", async () => {
    const result = await findSiteAccounts({
      saved: saved(),
      settings: draft(),
      origin: "https://mail.example",
      matchUris: async () => ({
        ok: true,
        data: uris({ targetOrigin: "https://mail.example", candidates: [] }),
      }),
      findPasskeys: passkeys(),
    });
    expect(result).toEqual({
      version: 1,
      ok: true,
      origin: "https://mail.example",
      accounts: [{ connectionId: "demo-personal", itemId: "secondary", uri: true, passkey: false }],
      complete: true,
    });
  });

  it("reports an unsearched vault or an unevaluated item as incomplete", async () => {
    const locked = await findSiteAccounts({
      saved: saved("unavailable"),
      settings: draft(saved("unavailable")),
      origin,
      matchUris: async () => vaultFailure("crypto-locked"),
      findPasskeys: passkeys(),
    });
    expect(locked).toEqual({ version: 1, ok: true, origin, accounts: [], complete: false });
    const unevaluated = await findSiteAccounts({
      saved: saved(),
      settings: draft(),
      origin,
      matchUris: async () => ({
        ok: true,
        data: uris({
          candidates: [],
          unavailableUris: [{ itemId: otherItem, uriIndex: 0, reason: "unsupported-uri-match" }],
        }),
      }),
      findPasskeys: passkeys(),
    });
    expect(unevaluated).toMatchObject({ ok: true, accounts: [], complete: false });
  });

  it("lists the accounts of a site a rule pauses, as a pick still logs in (ADR 0062)", async () => {
    const settings = draft();
    settings.excludedSites.push({ hostname: "bank.example", includeSubdomains: true });
    const paused = await findSiteAccounts({
      saved: saved(),
      settings,
      origin,
      matchUris: vi.fn<LiveUriMatcher>().mockResolvedValue({ ok: true, data: uris() }),
      findPasskeys: passkeys({ "bank.example": [passkeyItem] }),
    });
    const open = await findSiteAccounts({
      saved: saved(),
      settings: draft(),
      origin,
      matchUris: vi.fn<LiveUriMatcher>().mockResolvedValue({ ok: true, data: uris() }),
      findPasskeys: passkeys({ "bank.example": [passkeyItem] }),
    });
    expect(paused).toEqual(open);
    expect(paused).toMatchObject({ ok: true });
  });
});

describe("createSiteAccountsHandler", () => {
  it("rejects malformed requests and answers for the draft", async () => {
    const handle = createSiteAccountsHandler({
      settings: { handle: async () => saved(), read: async () => saved().snapshot },
      matchUris: async () => ({ ok: true, data: uris() }),
      findPasskeys: passkeys(),
    });
    expect(
      await handle({
        version: 1,
        type: "settings.site-accounts",
        origin: `${origin}/path`,
        settings: draft(),
      }),
    ).toEqual({ version: 1, ok: false, reason: "invalid-request" });
    expect(
      await handle({ version: 1, type: "settings.site-accounts", origin, settings: draft() }),
    ).toMatchObject({ ok: true, accounts: [{ itemId: uriItem }] });
  });
});

describe("createSiteAccountsHandler settings changes", () => {
  const request = () => ({
    version: 1,
    type: "settings.site-accounts",
    origin: "https://bank.example",
    settings: draft(),
  });
  const matchUris: LiveUriMatcher = async () => ({
    ok: true,
    data: uris({ targetOrigin: "https://bank.example", candidates: [] }),
  });

  /** Settings whose revision `revisions()` decides at each `settings.get` and `read`. */
  const settingsAt = (revisions: () => number | undefined) => ({
    handle: vi.fn(async () => {
      const value = enabled();
      value.snapshot.revision = revisions() ?? 3;
      return value;
    }),
    read: vi.fn(async () => {
      const revision = revisions();
      if (revision === undefined) throw new Error("Synthetic storage failure");
      return { ...saved().snapshot, revision };
    }),
  });
  const named = vi.fn<LoginUsernameSource>(async (_connection, itemIds) =>
    Object.fromEntries(
      itemIds.map((itemId) => [
        itemId,
        itemId === uriItem ? "alice@example.test" : "bob@example.test",
      ]),
    ),
  );

  it("searches again when the settings changed during the search", async () => {
    // A login saves its default during the first search.
    const steps = [3, 4, 4, 4];
    const settings = settingsAt(() => steps.shift());
    const readUsernames = vi.fn(named);
    const handle = createSiteAccountsHandler({
      settings,
      matchUris,
      findPasskeys: passkeys({ "bank.example": [uriItem, passkeyItem] }),
      readUsernames,
    });
    expect(await handle(request())).toMatchObject({
      ok: true,
      accounts: expect.arrayContaining([
        expect.objectContaining({ itemId: uriItem, username: "alice@example.test" }),
        expect.objectContaining({ itemId: passkeyItem, username: "bob@example.test" }),
      ]),
    });
    expect(readUsernames).toHaveBeenCalledTimes(2);
    expect(settings.handle).toHaveBeenCalledTimes(2);
  });

  it("drops the usernames after three searches while the settings keep changing", async () => {
    let revision = 3;
    const settings = settingsAt(() => revision++);
    const handle = createSiteAccountsHandler({
      settings,
      matchUris,
      findPasskeys: passkeys({ "bank.example": [uriItem] }),
      readUsernames: named,
    });
    const answer = await handle(request());
    expect(answer).toMatchObject({
      ok: true,
      accounts: expect.arrayContaining([expect.objectContaining({ itemId: uriItem })]),
    });
    expect(answer.ok && answer.accounts.some((account) => "username" in account)).toBe(false);
    // Three searches, each with its read before and its check after.
    expect(revision).toBe(9);
  });

  it("drops the named usernames too while the settings keep changing", async () => {
    let revision = 3;
    const handle = createSiteAccountsHandler({
      settings: settingsAt(() => revision++),
      matchUris,
      findPasskeys: passkeys(),
      readUsernames: named,
    });
    const answer = await handle({
      ...request(),
      named: [{ connectionId: "live", itemId: otherItem }],
    });
    expect(answer).toMatchObject({ ok: true });
    expect(answer).not.toHaveProperty("named");
    expect(revision).toBe(9);
  });

  it("names the requested items when the settings stay the same", async () => {
    const handle = createSiteAccountsHandler({
      settings: settingsAt(() => 3),
      matchUris,
      findPasskeys: passkeys(),
      readUsernames: named,
    });
    expect(
      await handle({ ...request(), named: [{ connectionId: "live", itemId: otherItem }] }),
    ).toMatchObject({
      ok: true,
      named: [{ connectionId: "live", itemId: otherItem, username: "bob@example.test" }],
    });
  });

  it("does not compare the settings when no username was read", async () => {
    const settings = settingsAt(() => 3);
    const handle = createSiteAccountsHandler({
      settings,
      matchUris,
      findPasskeys: passkeys({ "bank.example": [uriItem] }),
      readUsernames: async (_connection, itemIds) =>
        Object.fromEntries(itemIds.map((itemId) => [itemId, null])),
    });
    expect(await handle(request())).toMatchObject({ ok: true });
    expect(settings.read).not.toHaveBeenCalled();
  });

  it("drops the usernames when the settings can no longer be read to compare", async () => {
    const steps = [3];
    const settings = settingsAt(() => steps.shift());
    const handle = createSiteAccountsHandler({
      settings,
      matchUris,
      findPasskeys: passkeys({ "bank.example": [uriItem] }),
      readUsernames: named,
    });
    const answer = await handle(request());
    expect(answer).toMatchObject({
      ok: true,
      accounts: expect.arrayContaining([expect.objectContaining({ itemId: uriItem })]),
    });
    expect(answer.ok && answer.accounts.some((account) => "username" in account)).toBe(false);
    expect(settings.handle).toHaveBeenCalledOnce();
  });
});

describe("createSiteAccountsHandler queue", () => {
  it("answers concurrent lookups one after another", async () => {
    let running = 0;
    let overlapped = false;
    const handle = createSiteAccountsHandler({
      settings: { handle: async () => saved(), read: async () => saved().snapshot },
      matchUris: async () => {
        running += 1;
        if (running > 1) overlapped = true;
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
        return { ok: true, data: uris() };
      },
      findPasskeys: passkeys(),
    });
    const request = { version: 1, type: "settings.site-accounts", origin, settings: draft() };
    const answers = await Promise.all([handle(request), handle({}), handle(request)]);
    expect(overlapped).toBe(false);
    expect(answers.map((entry) => entry.ok)).toEqual([true, false, true]);
  });

  /**
   * A handler whose searches log their first and last step. A search for a `held` host waits
   * in its URI match until released, so others can be asked for while it runs.
   */
  function queued(...held: string[]) {
    const log: string[] = [];
    const gates = new Map(
      held.map((host) => [
        host,
        { started: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() },
      ]),
    );
    const readSettings = vi.fn(async (): Promise<SettingsResponse> => saved());
    const report = vi.fn();
    const handle = createSiteAccountsHandler({
      report,
      settings: { handle: readSettings, read: async () => saved().snapshot },
      matchUris: async (_connectionId, url) => {
        const { hostname, origin: targetOrigin } = new URL(url);
        log.push(`start ${hostname}`);
        const gate = gates.get(hostname);
        gate?.started.resolve();
        await gate?.release.promise;
        return { ok: true, data: uris({ targetOrigin, candidates: [] }) };
      },
      findPasskeys: async (connectionId, rpId) => {
        const found = await passkeys()(connectionId, rpId);
        log.push(`end ${rpId}`);
        return found;
      },
    });
    return {
      log,
      readSettings,
      report,
      ask: (host: string, from: "popup" | "page") =>
        handle(
          {
            version: 1,
            type: "settings.site-accounts",
            origin: `https://${host}`,
            settings: draft(),
          },
          from,
        ),
      started: (host: string) => gates.get(host)!.started.promise,
      release: (host: string) => gates.get(host)!.release.resolve(),
    };
  }
  const inOrder = (...hosts: string[]) => hosts.flatMap((host) => [`start ${host}`, `end ${host}`]);

  it("runs the popup's searches before the settings page's waiting ones, newest first", async () => {
    const queue = queued("page-1.example");
    const running = queue.ask("page-1.example", "page");
    await queue.started("page-1.example");
    const asked = [
      queue.ask("page-2.example", "page"),
      queue.ask("page-3.example", "page"),
      queue.ask("popup-1.example", "popup"),
      queue.ask("page-4.example", "page"),
      queue.ask("popup-2.example", "popup"),
    ];
    queue.release("page-1.example");
    // Every search is answered for its own site, the overtaken ones too.
    expect(await Promise.all([running, ...asked])).toMatchObject(
      ["page-1", "page-2", "page-3", "popup-1", "page-4", "popup-2"].map((name) => ({
        ok: true,
        origin: `https://${name}.example`,
      })),
    );
    // The running search ends first, and each ends before the next starts.
    expect(queue.log).toEqual(
      inOrder(
        "page-1.example",
        "popup-2.example",
        "popup-1.example",
        "page-2.example",
        "page-3.example",
        "page-4.example",
      ),
    );
  });

  it("goes on after a search that rejects, whose caller sees the rejection", async () => {
    const queue = queued("page-1.example");
    const running = queue.ask("page-1.example", "page");
    await queue.started("page-1.example");
    // The next search to run is the popup's.
    queue.readSettings.mockRejectedValueOnce(new Error("Synthetic storage failure"));
    const waiting = queue.ask("page-2.example", "page");
    const rejected = expect(queue.ask("popup-1.example", "popup")).rejects.toThrow(
      "Synthetic storage failure",
    );
    queue.release("page-1.example");
    await rejected;
    expect(await Promise.all([running, waiting])).toMatchObject([{ ok: true }, { ok: true }]);
    expect(queue.log).toEqual(inOrder("page-1.example", "page-2.example"));
  });

  it("reports how the popup's searches went and how long they waited, never the page's", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    try {
      const queue = queued("page-1.example", "popup-1.example");
      const running = queue.ask("page-1.example", "page");
      await queue.started("page-1.example");
      const asked = queue.ask("popup-1.example", "popup");
      vi.advanceTimersByTime(12_000);
      queue.release("page-1.example");
      await queue.started("popup-1.example");
      vi.advanceTimersByTime(300);
      queue.release("popup-1.example");
      await Promise.all([running, asked]);
      queue.readSettings.mockRejectedValueOnce(new Error("Synthetic storage failure"));
      await expect(queue.ask("popup-2.example", "popup")).rejects.toThrow();
      // Its line names no site and no account.
      expect(queue.report.mock.calls).toEqual([
        [{ outcome: "listed", waitMs: 12_000, searchMs: 300 }],
        [{ outcome: "failed", waitMs: 0, searchMs: 0 }],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts again after it ran empty, also when its last search rejected", async () => {
    const queue = queued("popup-2.example");
    expect(await queue.ask("page-1.example", "page")).toMatchObject({ ok: true });
    expect(await queue.ask("popup-1.example", "popup")).toMatchObject({ ok: true });
    queue.readSettings.mockRejectedValueOnce(new Error("Synthetic storage failure"));
    await expect(queue.ask("page-2.example", "page")).rejects.toThrow("Synthetic storage failure");
    // The restarted queue keeps its order too.
    const running = queue.ask("popup-2.example", "popup");
    await queue.started("popup-2.example");
    const asked = [queue.ask("page-3.example", "page"), queue.ask("popup-3.example", "popup")];
    queue.release("popup-2.example");
    expect(await Promise.all([running, ...asked])).toMatchObject([
      { ok: true },
      { ok: true },
      { ok: true },
    ]);
    expect(queue.log).toEqual(
      inOrder(
        "page-1.example",
        "popup-1.example",
        "popup-2.example",
        "popup-3.example",
        "page-3.example",
      ),
    );
  });
});

describe("rpIdsFor", () => {
  it("lists the host and its registrable parent domains only", () => {
    expect(rpIdsFor("https://my.jcb.co.jp")).toEqual(["my.jcb.co.jp", "jcb.co.jp"]);
    expect(rpIdsFor("https://example.com")).toEqual(["example.com"]);
    expect(rpIdsFor("https://user.github.io")).toEqual(["user.github.io"]);
    // WebAuthn refuses IP addresses and plain HTTP outside localhost.
    expect(rpIdsFor("https://127.0.0.1")).toEqual([]);
    expect(rpIdsFor("http://bank.example")).toEqual([]);
    expect(rpIdsFor("http://localhost:8080")).toEqual(["localhost"]);
  });
});
