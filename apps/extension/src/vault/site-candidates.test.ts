import { describe, expect, it, vi } from "vitest";
import { matchBitwardenLoginUris, maxTargetUrlLength } from "@risu729/recludat-provider";
import {
  createDefaultSettings,
  DUMMY_VAULT_CATALOG,
  resolveSiteAccount,
  type LocalSettings,
  type VaultCatalog,
} from "@pateat/contracts";
import type { UriCandidates } from "../crypto/wire";
import { excludeItem, setAccountPolicy } from "./__fixtures__/policy";
import { vaultFailure } from "./record";
import {
  findLiveSiteCandidates,
  signsInOnlyThroughProvider,
  type LiveUriMatcher,
} from "./site-candidates";

const snapshotId = "11111111-1111-4111-8111-111111111111";
const otherSnapshotId = "22222222-2222-4222-8222-222222222222";
const userId = "33333333-3333-4333-8333-333333333333";
const loginId = "44444444-4444-4444-8444-444444444444";
const quarantinedId = "55555555-5555-4555-8555-555555555555";
const excludedId = "66666666-6666-4666-8666-666666666666";
const url = "https://auth.example.com/login";
const item = (id: string) => ({
  id,
  label: `Synthetic ${id.slice(0, 4)}`,
  allowedOrigins: [],
  groupIds: [],
  fields: [{ id: "login.password", label: "Password", name: null, kind: "hidden" as const }],
});
function catalog(state: VaultCatalog["connections"][number]["state"] = "ready"): VaultCatalog {
  return {
    connections: [
      {
        id: "live",
        label: "Live",
        provider: "bitwarden",
        server: "cloud-us",
        userId,
        snapshotId,
        state,
        quarantinedItemIds: [quarantinedId],
        groups: [],
        items: [item(loginId), item(quarantinedId), item(excludedId)],
      },
    ],
  };
}
function settings(value = catalog()): LocalSettings {
  const created = createDefaultSettings(value);
  // Real connections start disabled; these tests model an explicit owner grant.
  setAccountPolicy(created, value.connections[0]!);
  return excludeItem(created, value.connections[0]!, excludedId);
}
const candidates = (overrides: Partial<UriCandidates> = {}): UriCandidates => ({
  connectionId: "live",
  userId,
  snapshotId,
  targetOrigin: "https://auth.example.com",
  candidates: [loginId, quarantinedId, excludedId].map((itemId) => ({
    itemId,
    matches: [{ uriIndex: 0, match: 0 }],
  })),
  unavailableUris: [],
  unavailableItemIds: [],
  ...overrides,
});
const matcher = (result: Awaited<ReturnType<LiveUriMatcher>>) =>
  vi.fn<LiveUriMatcher>(async () => result);

describe("live provider URI candidates", () => {
  it("returns eligible live matches without granting an allowed origin", async () => {
    const match = matcher({ ok: true, data: candidates() });
    const value = catalog();
    const local = settings(value);
    expect(await findLiveSiteCandidates({ settings: local, catalog: value, url, match })).toEqual({
      ok: true,
      origin: "https://auth.example.com",
      candidates: [
        { connectionId: "live", itemId: loginId, snapshotId, matches: [{ uriIndex: 0, match: 0 }] },
      ],
      incompleteItems: [],
      unavailableConnections: [],
      // The quarantined and the excluded item match too, but this device may not use them.
      leftOutItems: 2,
    });
    expect(match).toHaveBeenCalledWith("live", url, undefined);
    expect(value.connections[0]!.items[0]!.allowedOrigins).toEqual([]);
    local.siteDefaults.push({
      origin: "https://auth.example.com",
      provider: "bitwarden",
      server: "cloud-us",
      userId,
      itemId: loginId,
    });
    expect(resolveSiteAccount(local, value, url)).toEqual({
      ok: false,
      reason: "item-origin-mismatch",
    });
  });

  it("lists a site a rule pauses, and never queries the vault for an invalid URL", async () => {
    const match = matcher({ ok: true, data: candidates() });
    const value = catalog();
    const local = settings(value);
    local.excludedSites.push({ hostname: "example.com", includeSubdomains: true });
    // The rule pauses automatic login only; a pick still needs the matches (ADR 0062).
    expect(
      await findLiveSiteCandidates({ settings: local, catalog: value, url, match }),
    ).toMatchObject({ ok: true });
    match.mockClear();
    expect(
      await findLiveSiteCandidates({
        settings: local,
        catalog: value,
        url: "https://my_host.example.com/",
        match,
      }),
    ).toEqual({ ok: false, reason: "invalid-url" });
    expect(
      await findLiveSiteCandidates({
        settings: settings(value),
        catalog: value,
        url: "https://user@auth.example.com/",
        match,
      }),
    ).toEqual({ ok: false, reason: "invalid-url" });
    expect(match).not.toHaveBeenCalled();
  });

  // Bitwarden clients match a page URL at any length; the crypto host accepts a
  // `match-uris` target up to Chromium's own URL limit.
  const sized = (length: number) => `${url}?q=${"a".repeat(length - url.length - 3)}`;
  /** Answers as the host does: a target over its limit fails request validation. */
  const hostLimited = () =>
    vi.fn<LiveUriMatcher>(async (_connectionId, targetUrl) =>
      targetUrl.length > maxTargetUrlLength
        ? vaultFailure("invalid-request")
        : { ok: true, data: candidates() },
    );

  it("queries the vault for a page URL longer than a saved URI may be", async () => {
    const value = catalog();
    const match = hostLimited();
    const long = sized(8200);
    expect(long).toHaveLength(8200);
    expect(
      await findLiveSiteCandidates({
        settings: settings(value),
        catalog: value,
        url: long,
        match,
      }),
    ).toMatchObject({
      ok: true,
      candidates: [{ connectionId: "live", itemId: loginId }],
      unavailableConnections: [],
    });
    expect(match).toHaveBeenCalledWith("live", long, undefined);
  });

  it("still queries the vault for a page URL of exactly Chromium's limit", async () => {
    const value = catalog();
    const match = hostLimited();
    const longest = sized(maxTargetUrlLength);
    expect(longest).toHaveLength(maxTargetUrlLength);
    expect(
      await findLiveSiteCandidates({
        settings: settings(value),
        catalog: value,
        url: longest,
        match,
      }),
    ).toMatchObject({ ok: true, unavailableConnections: [] });
    expect(match).toHaveBeenCalledWith("live", longest, undefined);
  });

  it("refuses a page URL longer than Chromium allows without querying the vault", async () => {
    const value = catalog();
    const match = hostLimited();
    const result = await findLiveSiteCandidates({
      settings: settings(value),
      catalog: value,
      url: sized(maxTargetUrlLength + 1),
      match,
    });
    expect(result).toEqual({ ok: false, reason: "url-too-long" });
    expect(match).not.toHaveBeenCalled();
  });

  it("skips disabled connections and reports locked ones without querying", async () => {
    const match = matcher({ ok: true, data: candidates() });
    const value = catalog();
    const local = settings(value);
    setAccountPolicy(local, value.connections[0]!, false);
    expect(await findLiveSiteCandidates({ settings: local, catalog: value, url, match })).toEqual({
      ok: true,
      origin: "https://auth.example.com",
      candidates: [],
      incompleteItems: [],
      unavailableConnections: [],
      leftOutItems: 0,
    });
    const locked = catalog("locked");
    expect(
      await findLiveSiteCandidates({ settings: settings(locked), catalog: locked, url, match }),
    ).toMatchObject({ ok: true, candidates: [], unavailableConnections: [{ reason: "locked" }] });
    expect(match).not.toHaveBeenCalled();
  });

  // The owner on 2026-12-24: a connection nobody is signed in to, as a test Vaultwarden
  // left signed out, no longer holds back another connection's login (ADR 0023).
  it("skips a signed-out connection instead of reporting it unavailable", async () => {
    const match = matcher({ ok: true, data: candidates() });
    const locked = catalog("unavailable");
    const signedOut = {
      ...locked,
      connections: locked.connections.map((entry) => ({ ...entry, signedOut: true as const })),
    };
    expect(
      await findLiveSiteCandidates({
        settings: settings(signedOut),
        catalog: signedOut,
        url,
        match,
      }),
    ).toMatchObject({ ok: true, candidates: [], unavailableConnections: [] });
    expect(match).not.toHaveBeenCalled();
    // Beside a ready connection, as on the owner's device, that one's matches are used.
    const ready = catalog();
    const both: VaultCatalog = {
      connections: [
        ...ready.connections,
        {
          id: "test-vault",
          label: "Test",
          provider: "bitwarden",
          server: "cloud-us",
          groups: [],
          items: [],
          state: "unavailable",
          signedOut: true,
        },
      ],
    };
    expect(
      await findLiveSiteCandidates({ settings: settings(both), catalog: both, url, match }),
    ).toMatchObject({
      ok: true,
      candidates: [{ connectionId: "live", itemId: loginId }],
      unavailableConnections: [],
    });
    expect(match).toHaveBeenCalledOnce();
  });

  it.each([
    ["dropped context", vaultFailure("uri-context-unavailable"), "uri-context-unavailable"],
    ["stale handle", vaultFailure("stale-vault-handle"), "stale-vault-handle"],
    ["missing session", undefined, "unavailable"],
    [
      "other snapshot",
      { ok: true, data: candidates({ snapshotId: otherSnapshotId }) },
      "stale-snapshot",
    ],
    [
      "other origin",
      { ok: true, data: candidates({ targetOrigin: "https://example.net" }) },
      "stale-snapshot",
    ],
    [
      "other connection",
      { ok: true, data: candidates({ connectionId: "other" }) },
      "stale-snapshot",
    ],
  ] as const)("reports %s as unavailable rather than no match", async (_label, result, reason) => {
    const value = catalog();
    expect(
      await findLiveSiteCandidates({
        settings: settings(value),
        catalog: value,
        url,
        match: matcher(result as Awaited<ReturnType<LiveUriMatcher>>),
      }),
    ).toEqual({
      ok: true,
      origin: "https://auth.example.com",
      candidates: [],
      incompleteItems: [],
      unavailableConnections: [{ connectionId: "live", reason }],
      leftOutItems: 0,
    });
  });

  it("reports eligible items with unevaluated rules instead of treating them as no match", async () => {
    const value = catalog();
    const match = matcher({
      ok: true,
      data: candidates({
        candidates: [],
        unavailableUris: [
          { itemId: loginId, uriIndex: 0, reason: "default-match-unavailable" },
          { itemId: loginId, uriIndex: 1, reason: "default-match-unavailable" },
          { itemId: excludedId, uriIndex: 0, reason: "equivalent-domains-unavailable" },
          { itemId: loginId, uriIndex: 2, reason: "unsupported-uri-scheme" },
          { itemId: loginId, uriIndex: 3, reason: "invalid-uri" },
          { itemId: loginId, uriIndex: 4, reason: "unsupported-uri-match" },
        ],
        unavailableItemIds: [quarantinedId],
      }),
    });
    expect(
      await findLiveSiteCandidates({ settings: settings(value), catalog: value, url, match }),
    ).toEqual({
      ok: true,
      origin: "https://auth.example.com",
      candidates: [],
      incompleteItems: [
        {
          connectionId: "live",
          itemId: loginId,
          reasons: ["default-match-unavailable", "unsupported-uri-match"],
        },
      ],
      unavailableConnections: [],
      // The excluded and the quarantined item may match as well.
      leftOutItems: 2,
    });
  });

  it("contains a throwing matcher to its own connection", async () => {
    const value = catalog();
    const match = vi.fn<LiveUriMatcher>(async () => {
      throw new Error("synthetic-host-loss");
    });
    const result = await findLiveSiteCandidates({
      settings: settings(value),
      catalog: value,
      url,
      match,
    });
    expect(result).toMatchObject({ ok: true, unavailableConnections: [{ reason: "unavailable" }] });
    expect(JSON.stringify(result)).not.toContain("synthetic-host-loss");
  });

  it("reads only usable Text or Hidden fields named SSO or SSO 2, SSO 3 and on", () => {
    const fields = (name: string | null, kind: "text" | "hidden" | "boolean" = "text") => ({
      fields: [
        {
          id: "login.password",
          label: "Password",
          name: null,
          kind: "hidden" as const,
          empty: true as const,
        },
        { id: "custom.0", label: name ?? "Custom field 1", name, kind },
      ],
    });
    const all = ["login.password", "custom.0"];
    for (const name of ["SSO", "SSO 2", "SSO 10"])
      expect(signsInOnlyThroughProvider(fields(name), all), name).toBe(true);
    expect(signsInOnlyThroughProvider(fields("SSO", "hidden"), all)).toBe(true);
    for (const name of ["sso", "SSO 1", "SSO 0", "SSO2", " SSO", "SSO URL", null])
      expect(signsInOnlyThroughProvider(fields(name), all), String(name)).toBe(false);
    expect(signsInOnlyThroughProvider(fields("SSO", "boolean"), all)).toBe(false);
    // An excluded SSO field means no SSO; an excluded password leaves only the SSO field.
    expect(signsInOnlyThroughProvider(fields("SSO"), ["login.password"])).toBe(false);
    const withPassword = {
      fields: [
        { id: "login.password", label: "Password", name: null, kind: "hidden" as const },
        fields("SSO").fields[1]!,
      ],
    };
    expect(signsInOnlyThroughProvider(withPassword, all)).toBe(false);
    expect(signsInOnlyThroughProvider(withPassword, ["custom.0"])).toBe(true);
    // An allowed Linked field that reads the password counts as the password.
    const linked = {
      fields: [
        ...withPassword.fields,
        {
          id: "custom.1",
          label: "Linked",
          name: "Linked",
          kind: "linked" as const,
          linkedFieldId: "login.password",
        },
      ],
    };
    expect(signsInOnlyThroughProvider(linked, ["custom.0", "custom.1"])).toBe(false);
    // A card or identity item has no login password at all.
    expect(signsInOnlyThroughProvider({ fields: [fields("SSO").fields[1]!] }, ["custom.0"])).toBe(
      true,
    );
  });
});

describe("URI candidate matching is separate from the existing destination grant", () => {
  it.each([
    { uri: "https://bank.example", match: 2, target: "https://bank.example.evil.test/login" },
    { uri: "https://bank.example", match: 0, target: "http://bank.example/login" },
    { uri: "https://bank.example", match: 0, target: "https://bank.example:8443/login" },
  ])(
    "a permissive provider match cannot change the allowed origin case %#",
    ({ uri, match, target: targetUrl }) => {
      expect(matchBitwardenLoginUris([{ uri, match }], targetUrl)).toMatchObject({
        ok: true,
        data: { matched: true },
      });
      const policy = createDefaultSettings();
      // Even an explicit site selection cannot expand this item's allowed origin.
      policy.siteDefaults.push({
        origin: new URL(targetUrl).origin,
        provider: "dummy",
        server: "cloud-us",
        userId: "demo-personal-account",
        itemId: "primary",
      });
      expect(resolveSiteAccount(policy, DUMMY_VAULT_CATALOG, targetUrl)).toEqual({
        ok: false,
        reason: "item-origin-mismatch",
      });
    },
  );
});
