import { env } from "cloudflare:workers";
import {
  createDefaultSettings,
  devicePairResultSchema,
  syncSettingsStateSchema,
  type LocalSettings,
} from "@pateat/contracts";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
  claims,
  deviceApi,
  installAccessKeys,
  OBSOLETE_PAIR_AUDIENCE,
  ORIGIN,
  owner,
  request,
  signAccess,
  type Owner,
} from "./access-helpers";

// Synthetic Access identities and vault references only. Every test pairs a new owner.
installAccessKeys();

const EXTENSION_ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const USER = "00000000-0000-4000-8000-000000000001";

function manage(by: Owner, path: string, body?: unknown, method = "POST") {
  return request(`/manage/api${path}`, {
    access: by.token,
    ...(body === undefined
      ? {}
      : {
          method,
          headers: { "Content-Type": "application/json", Origin: ORIGIN },
          body: JSON.stringify(body),
        }),
  });
}

function pair(
  by: Owner,
  profileId?: string,
  { label = "Synthetic browser", newProfile }: { label?: string; newProfile?: string } = {},
) {
  return request("/pair", {
    access: by.token,
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: EXTENSION_ORIGIN },
    body: JSON.stringify({
      version: 1,
      label,
      ...(profileId ? { profileId } : {}),
      ...(newProfile ? { newProfile } : {}),
    }),
  });
}

async function setup() {
  const by = await owner();
  const paired = await pair(by);
  expect(paired.status).toBe(201);
  const device = v.parse(devicePairResultSchema, await paired.json());
  const settings = v.parse(
    syncSettingsStateSchema,
    await (await deviceApi(device.credential)).json(),
  );
  return { by, device, settings };
}

async function copy(by: Owner, copyFrom: string) {
  const response = await manage(by, "/profiles", { version: 1, name: "Agent browser", copyFrom });
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string; name: string };
}

async function save(credential: string, expectedRevision: number, settings: LocalSettings) {
  return deviceApi(credential, "/v1/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: 1, expectedRevision, settings }),
  });
}

describe("settings profile isolation", () => {
  it("asks an existing owner's pairing to choose a profile even when there is one", async () => {
    const { by, settings } = await setup();
    const asked = await pair(by);
    expect(asked.status).toBe(409);
    expect(await asked.json()).toEqual({
      error: "profile_required",
      profiles: [{ id: settings.profileId, name: "Default" }],
    });
  });

  it("creates a new profile while pairing, which the device's first sync fills", async () => {
    const { by, device, settings } = await setup();
    const card = {
      provider: "bitwarden",
      server: "cloud-us" as const,
      userId: "owner-user",
      itemId: "card-1",
    };
    const shared = {
      ...createDefaultSettings(),
      connections: [],
      excludedSites: [{ hostname: "default-only.example", includeSubdomains: false }],
      repromptSites: [{ hostname: "default-bank.example", includeSubdomains: true }],
      loginInPrivateWindows: true as const,
      serviceReports: { send: false, since: 1_000 },
      passkeyPolicy: { presence: "activation" as const, verification: "never" as const },
      vaultTimeout: { timeout: 15, action: "log-out" as const },
      language: "ja" as const,
      theme: "dark" as const,
      modelSpendLimits: { dailyUsd: 1, monthlyUsd: 20 },
      passkeyBrowserSites: [{ hostname: "default-passkeys.example" }],
      cardSiteDefaults: [{ site: "shop.example", ...card }],
      cardDefault: card,
    };
    expect((await save(device.credential, settings.revision, shared)).status).toBe(200);
    const created = await pair(by, undefined, { label: "Agent", newProfile: "Agent browser" });
    expect(created.status).toBe(201);
    const agent = v.parse(devicePairResultSchema, await created.json());
    const state = v.parse(
      syncSettingsStateSchema,
      await (await deviceApi(agent.credential)).json(),
    );
    // Its own parts are empty and marked new; the shared bindings are the owner's.
    expect(state).toMatchObject({
      revision: 1,
      newProfile: true,
      settings: {
        excludedSites: [],
        repromptSites: [],
        passkeyBrowserSites: [],
        siteDefaults: [],
        bindings: [],
      },
    });
    expect(state.profileId).not.toBe(settings.profileId);
    expect(state.settings).not.toHaveProperty("loginInPrivateWindows");
    expect(state.settings).not.toHaveProperty("serviceReports");
    expect(state.settings).not.toHaveProperty("passkeyPolicy");
    for (const key of [
      "vaultTimeout",
      "language",
      "theme",
      "modelSpendLimits",
      "cardSiteDefaults",
      "cardDefault",
    ])
      expect(state.settings).not.toHaveProperty(key);
    const {
      loginInPrivateWindows: _on,
      serviceReports: _reports,
      passkeyPolicy: _policy,
      vaultTimeout: _timeout,
      language: _language,
      theme: _theme,
      modelSpendLimits: _limits,
      cardSiteDefaults: _cardSites,
      cardDefault: _card,
      ...off
    } = shared;
    const filled = await save(agent.credential, state.revision, {
      ...off,
      excludedSites: [{ hostname: "agent-only.example", includeSubdomains: false }],
      repromptSites: [{ hostname: "agent-bank.example", includeSubdomains: false }],
      passkeyBrowserSites: [{ hostname: "agent-passkeys.example" }],
    });
    expect(filled.status).toBe(200);
    const after = v.parse(
      syncSettingsStateSchema,
      await (await deviceApi(agent.credential)).json(),
    );
    expect(after.newProfile).toBeUndefined();
    expect(after.settings?.excludedSites).toEqual([
      { hostname: "agent-only.example", includeSubdomains: false },
    ]);
    expect(after.settings?.repromptSites).toEqual([
      { hostname: "agent-bank.example", includeSubdomains: false },
    ]);
    // So are the sites whose passkey requests go to the browser (ADR 0007).
    expect(after.settings?.passkeyBrowserSites).toEqual([{ hostname: "agent-passkeys.example" }]);
    // The Default profile keeps its own sites that ask for the master password.
    const original = v.parse(
      syncSettingsStateSchema,
      await (await deviceApi(device.credential)).json(),
    );
    expect(original.settings?.repromptSites).toEqual([
      { hostname: "default-bank.example", includeSubdomains: true },
    ]);
    // So is automatic login in private windows (ADR 0062), a profile part as well.
    expect(original.settings?.loginInPrivateWindows).toBe(true);
    expect(after.settings).not.toHaveProperty("loginInPrivateWindows");
    // So are the reports switch (ADR 0055) and the passkey flags (ADR 0007).
    expect(original.settings?.serviceReports).toEqual({ send: false, since: 1_000 });
    expect(original.settings?.passkeyPolicy).toEqual({
      presence: "activation",
      verification: "never",
    });
    expect(after.settings).not.toHaveProperty("serviceReports");
    expect(after.settings).not.toHaveProperty("passkeyPolicy");
    // So are the vault timeout, language, theme and spend limits (2026-11-02).
    expect(original.settings).toMatchObject({
      vaultTimeout: shared.vaultTimeout,
      language: "ja",
      theme: "dark",
      modelSpendLimits: shared.modelSpendLimits,
    });
    for (const key of ["vaultTimeout", "language", "theme", "modelSpendLimits"])
      expect(after.settings).not.toHaveProperty(key);
    // So are the default cards (ADR 0035 amendment of 2026-12-11).
    expect(original.settings).toMatchObject({
      cardSiteDefaults: [{ site: "shop.example", ...card }],
      cardDefault: card,
    });
    expect(after.settings).not.toHaveProperty("cardSiteDefaults");
    expect(after.settings).not.toHaveProperty("cardDefault");
    expect(original.settings?.passkeyBrowserSites).toEqual([
      { hostname: "default-passkeys.example" },
    ]);
    // Names are unique per owner, ignoring case.
    const taken = await pair(by, undefined, { newProfile: "agent BROWSER" });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({
      error: "profile_name_taken",
      profiles: expect.arrayContaining([
        { id: settings.profileId, name: "Default" },
        { id: state.profileId, name: "Agent browser" },
      ]),
    });
    const gone = await pair(by, "00000000-0000-4000-8000-0000000000ff");
    expect(gone.status).toBe(404);
    expect(await gone.json()).toMatchObject({
      error: "profile_not_found",
      profiles: expect.any(Array),
    });
  });

  it("renames a profile and refuses a name another profile has", async () => {
    const { by, settings } = await setup();
    const copied = await copy(by, settings.profileId);
    const renamed = await manage(
      by,
      `/profiles/${copied.id}`,
      { version: 1, name: "Grok Bot" },
      "PATCH",
    );
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toEqual({ id: copied.id, name: "Grok Bot" });
    const taken = await manage(
      by,
      `/profiles/${copied.id}`,
      { version: 1, name: "default" },
      "PATCH",
    );
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ error: "profile_name_taken" });
    // Its own name, in another case, is not taken.
    expect(
      (await manage(by, `/profiles/${copied.id}`, { version: 1, name: "GROK BOT" }, "PATCH"))
        .status,
    ).toBe(200);
  });

  it("deletes a profile only when no device uses it and it is not the last", async () => {
    const { by, device, settings } = await setup();
    const remove = (id: string) =>
      request(`/manage/api/profiles/${id}`, {
        access: by.token,
        method: "DELETE",
        headers: { Origin: ORIGIN },
      });
    const last = await remove(settings.profileId);
    expect(last.status).toBe(409);
    expect(await last.json()).toEqual({ error: "profile_in_use", devices: ["Synthetic browser"] });
    // The copy takes these entries, which deleting it must remove from the service.
    const entries = {
      ...createDefaultSettings(),
      connections: [],
      excludedSites: [{ hostname: "copied-only.example", includeSubdomains: false }],
      repromptSites: [{ hostname: "copied-bank.example", includeSubdomains: true }],
      passkeyBrowserSites: [{ hostname: "copied-passkeys.example" }],
    };
    expect((await save(device.credential, settings.revision, entries)).status).toBe(200);
    const copied = await copy(by, settings.profileId);
    const stored = () =>
      env.DB.prepare("SELECT document FROM profiles WHERE id = ?")
        .bind(copied.id)
        .first<{ document: string | null }>();
    expect((await stored())?.document).toContain("copied-only.example");
    const agent = v.parse(
      devicePairResultSchema,
      await (await pair(by, copied.id, { label: "Agent" })).json(),
    );
    const inUse = await remove(copied.id);
    expect(inUse.status).toBe(409);
    expect(await inUse.json()).toEqual({ error: "profile_in_use", devices: ["Agent"] });
    // A revoked device does not keep the profile.
    expect((await deviceApi(agent.credential, "/v1/device", { method: "DELETE" })).status).toBe(
      204,
    );
    expect((await remove(copied.id)).status).toBe(204);
    // The row stays for revoked devices to name, without its entries.
    expect(await stored()).toEqual({ document: null });
    expect(await (await manage(by, "/profiles")).json()).toEqual({
      version: 1,
      profiles: [{ id: settings.profileId, name: "Default" }],
    });
    // Deleted profiles can no longer be read, written, copied, assigned or paired.
    const gone = await Promise.all([
      manage(by, `/profiles/${copied.id}/settings`),
      manage(by, "/profiles", { version: 1, name: "Copy of gone", copyFrom: copied.id }),
      manage(by, `/devices/${device.deviceId}/profile`, { version: 1, profileId: copied.id }),
      pair(by, copied.id),
      remove(copied.id),
    ]);
    expect(gone.map((response) => response.status)).toEqual([404, 404, 404, 404, 404]);
    // The owner's only profile stays, once no device uses it.
    expect((await deviceApi(device.credential, "/v1/device", { method: "DELETE" })).status).toBe(
      204,
    );
    const only = await remove(settings.profileId);
    expect(only.status).toBe(409);
    expect(await only.json()).toEqual({ error: "last_profile" });
  });

  it("requires an explicit profile for pairing when multiple profiles exist", async () => {
    const { by, device, settings } = await setup();
    const copied = await copy(by, settings.profileId);
    const listed = await manage(by, "/profiles");
    expect(await listed.json()).toMatchObject({
      version: 1,
      profiles: expect.arrayContaining([
        expect.objectContaining({ id: settings.profileId }),
        { id: copied.id, name: "Agent browser" },
      ]),
    });
    const rejected = await pair(by);
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toMatchObject({ error: "profile_required" });
    const accepted = await pair(by, copied.id);
    expect(accepted.status).toBe(201);
    const second = v.parse(devicePairResultSchema, await accepted.json());
    expect(await (await deviceApi(second.credential)).json()).toMatchObject({
      profileId: copied.id,
    });
    expect(await (await deviceApi(device.credential)).json()).toMatchObject({
      profileId: settings.profileId,
    });
  });

  it("does not expose, copy, edit, assign or pair another owner's profile", async () => {
    const alice = await setup();
    const bob = await setup();
    const foreign = alice.settings.profileId;
    const listed = await manage(bob.by, "/profiles");
    expect(JSON.stringify(await listed.json())).not.toContain(foreign);
    const responses = await Promise.all([
      manage(bob.by, `/profiles/${foreign}/settings`),
      manage(bob.by, "/profiles", { version: 1, name: "Foreign copy", copyFrom: foreign }),
      manage(
        bob.by,
        `/profiles/${foreign}/settings`,
        {
          version: 1,
          expectedRevision: 0,
          settings: { ...createDefaultSettings(), connections: [] },
        },
        "PUT",
      ),
      manage(bob.by, `/devices/${bob.device.deviceId}/profile`, { version: 1, profileId: foreign }),
      pair(bob.by, foreign),
    ]);
    const bodies = await Promise.all(responses.map((response) => response.clone().text()));
    expect(
      responses.map((response) => response.status),
      JSON.stringify(bodies),
    ).toEqual([404, 404, 404, 404, 404]);
    expect(await (await deviceApi(bob.device.credential)).json()).toEqual(bob.settings);
    expect(await (await deviceApi(alice.device.credential)).json()).toEqual(alice.settings);
  });

  it("rejects a stale device write after reassignment and keeps the new profile unchanged", async () => {
    const { by, device, settings } = await setup();
    const oldSettings = {
      ...createDefaultSettings(),
      connections: [],
      excludedSites: [{ hostname: "old-profile.example", includeSubdomains: true }],
    };
    const written = await save(device.credential, settings.revision, oldSettings);
    expect(written.status).toBe(200);
    const beforeSwitch = v.parse(syncSettingsStateSchema, await written.json());
    const copied = await copy(by, settings.profileId);
    const reassigned = await manage(by, `/devices/${device.deviceId}/profile`, {
      version: 1,
      profileId: copied.id,
    });
    expect(reassigned.status).toBe(204);
    const afterSwitch = v.parse(
      syncSettingsStateSchema,
      await (await deviceApi(device.credential)).json(),
    );
    expect(afterSwitch.profileId).toBe(copied.id);
    expect(afterSwitch.revision).toBeGreaterThan(beforeSwitch.revision);
    const stale = await save(device.credential, beforeSwitch.revision, {
      ...oldSettings,
      excludedSites: [{ hostname: "stale-local-change.example", includeSubdomains: false }],
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "settings_conflict", current: afterSwitch });
    expect(await (await deviceApi(device.credential)).json()).toEqual(afterSwitch);
  });

  it("copies profile policy independently while sharing later binding changes", async () => {
    const { by, device, settings } = await setup();
    const initial = {
      ...createDefaultSettings(),
      connections: [],
      excludedSites: [{ hostname: "copied.example", includeSubdomains: false }],
    };
    expect((await save(device.credential, settings.revision, initial)).status).toBe(200);
    const copied = await copy(by, settings.profileId);
    const secondPair = await pair(by, copied.id);
    const second = v.parse(devicePairResultSchema, await secondPair.json());
    const current = v.parse(
      syncSettingsStateSchema,
      await (await deviceApi(device.credential)).json(),
    );
    const binding = {
      recipeId: "synthetic-login",
      origin: "https://bank.example",
      provider: "bitwarden",
      server: "cloud-us",
      userId: USER,
      itemId: "synthetic-item",
      itemName: "Synthetic account",
      slots: [{ slot: "password", field: "password" as const }],
    };
    expect(
      (
        await save(device.credential, current.revision, {
          ...initial,
          excludedSites: [{ hostname: "original-only.example", includeSubdomains: false }],
          bindings: [binding],
        })
      ).status,
    ).toBe(200);
    expect(await (await deviceApi(second.credential)).json()).toMatchObject({
      profileId: copied.id,
      settings: { excludedSites: initial.excludedSites, bindings: [binding] },
    });
  });

  it("keeps allowed sites and their switch per profile (ADR 0077)", async () => {
    const { by, device, settings } = await setup();
    const copied = await copy(by, settings.profileId);
    const agentPair = await pair(by, copied.id, { label: "Agent" });
    const agent = v.parse(devicePairResultSchema, await agentPair.json());
    const agentState = v.parse(
      syncSettingsStateSchema,
      await (await deviceApi(agent.credential)).json(),
    );
    const allowed = [{ hostname: "bank.example", includeSubdomains: true }];
    expect(
      (
        await save(agent.credential, agentState.revision, {
          ...createDefaultSettings(),
          connections: [],
          allowedSites: allowed,
          allowedSitesEnabled: true,
        })
      ).status,
    ).toBe(200);
    expect(await (await deviceApi(agent.credential)).json()).toMatchObject({
      settings: { allowedSites: allowed, allowedSitesEnabled: true },
    });
    // The other profile still has none, and they are off there.
    const other = v.parse(
      syncSettingsStateSchema,
      await (await deviceApi(device.credential)).json(),
    );
    expect(other.settings?.allowedSites ?? []).toEqual([]);
    expect(other.settings?.allowedSitesEnabled ?? false).toBe(false);
    // Turned off, the list is kept.
    const current = v.parse(
      syncSettingsStateSchema,
      await (await deviceApi(agent.credential)).json(),
    );
    expect(
      (
        await save(agent.credential, current.revision, {
          ...createDefaultSettings(),
          connections: [],
          allowedSites: allowed,
          allowedSitesEnabled: false,
        })
      ).status,
    ).toBe(200);
    const off = v.parse(syncSettingsStateSchema, await (await deviceApi(agent.credential)).json());
    expect(off.settings?.allowedSites).toEqual(allowed);
    expect(off.settings?.allowedSitesEnabled ?? false).toBe(false);
  });
});

describe("extension profile editor authorization", () => {
  function editor(by: Owner, path: string, init: RequestInit = {}) {
    return request(`/extension/profiles${path}`, {
      access: by.token,
      ...init,
      headers: { Origin: EXTENSION_ORIGIN, ...init.headers },
    });
  }
  it("requires Access and an allowed extension rather than a paired device token", async () => {
    const { by, device, settings } = await setup();
    const path = `/${settings.profileId}/settings`;
    expect((await editor(by, path)).status).toBe(200);
    expect(
      (
        await deviceApi(device.credential, `/extension/profiles${path}`, {
          headers: { Origin: EXTENSION_ORIGIN },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await editor(by, path, {
          headers: { Origin: "chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" },
        })
      ).status,
    ).toBe(403);
    expect(
      (await editor(by, path, { headers: { Origin: "https://attacker.example" } })).status,
    ).toBe(403);
    // Assertions from the removed pairing application never authorize the editor.
    const viaPair = {
      subject: by.subject,
      token: await signAccess(claims(by.subject, { aud: [OBSOLETE_PAIR_AUDIENCE] })),
    };
    expect((await editor(viaPair, path)).status).toBe(403);
    const write = await editor(viaPair, path, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        version: 1,
        expectedRevision: settings.revision,
        settings: { ...createDefaultSettings(), connections: [] },
      }),
    });
    expect(write.status).toBe(403);
    expect(await write.json()).toEqual({ error: "forbidden" });
    expect(await (await deviceApi(device.credential)).json()).toEqual(settings);
  });
  it("reads as Chrome sends an extension's GET, without Origin, but writes only with it", async () => {
    const { by, settings } = await setup();
    const path = `/${settings.profileId}/settings`;
    // What Chrome sends from the options page to a host it has access to (#1124).
    const extensionGet = { "Sec-Fetch-Site": "none", "Sec-Fetch-Mode": "cors" };
    const bare = (target: string, init: RequestInit = {}) =>
      request(`/extension/profiles${target}`, { access: by.token, ...init });
    expect((await bare("", { headers: extensionGet })).status).toBe(200);
    expect((await bare(path, { headers: extensionGet })).status).toBe(200);
    // A page's GET is marked as one, and a request without Fetch Metadata is refused.
    const refused = await Promise.all(
      ["same-origin", "same-site", "cross-site"].map((site) =>
        bare(path, { headers: { "Sec-Fetch-Site": site } }),
      ),
    );
    for (const response of refused) {
      expect(response.status).toBe(403);
      // oxlint-disable-next-line no-await-in-loop
      expect(await response.json()).toEqual({ error: "extension_not_allowed" });
    }
    expect((await bare(path)).status).toBe(403);
    // A typed address or bookmark is marked `none` too, but as a navigation.
    expect(
      (await bare(path, { headers: { "Sec-Fetch-Site": "none", "Sec-Fetch-Mode": "navigate" } }))
        .status,
    ).toBe(403);
    // A listed extension's Origin still wins over Fetch Metadata, and another one loses.
    expect((await editor(by, path, { headers: { "Sec-Fetch-Site": "cross-site" } })).status).toBe(
      200,
    );
    expect(
      (
        await bare(path, {
          headers: {
            ...extensionGet,
            Origin: "chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          },
        })
      ).status,
    ).toBe(403);
    const write = await bare(path, {
      method: "PUT",
      headers: { ...extensionGet, "Content-Type": "application/json" },
      body: JSON.stringify({
        version: 1,
        expectedRevision: settings.revision,
        settings: { ...createDefaultSettings(), connections: [] },
      }),
    });
    expect(write.status).toBe(403);
    expect(await write.json()).toEqual({ error: "extension_not_allowed" });
  });
  it("never reads or overwrites a foreign owner's profile through the editor", async () => {
    const alice = await setup();
    const bob = await setup();
    const path = `/${alice.settings.profileId}/settings`;
    expect((await editor(bob.by, path)).status).toBe(404);
    const write = await editor(bob.by, path, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        version: 1,
        expectedRevision: 0,
        settings: { ...createDefaultSettings(), connections: [] },
      }),
    });
    expect(write.status).toBe(404);
    expect(await (await deviceApi(alice.device.credential)).json()).toEqual(alice.settings);
  });
});

describe("page permissions through profile APIs and D1", () => {
  const defaults = { "sign-in": "fill", confirm: "off", "personal-details": "fill" } as const;
  const rules = [
    { hostname: "bank.example", includeSubdomains: true, permissions: { confirm: "off" as const } },
  ];
  const read = async (credential: string) =>
    v.parse(syncSettingsStateSchema, await (await deviceApi(credential)).json());
  const document = async (id: string) => {
    const stored = await env.DB.prepare("SELECT document FROM profiles WHERE id = ?")
      .bind(id)
      .first<{ document: string }>();
    return JSON.parse(stored!.document) as Record<string, unknown>;
  };
  const editor = (by: Owner, id: string, revision: number, settings: LocalSettings) =>
    request(`/extension/profiles/${id}/settings`, {
      access: by.token,
      method: "PUT",
      headers: { Origin: EXTENSION_ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({ version: 1, expectedRevision: revision, settings }),
    });

  it("stores, copies and edits per-profile policy while preserving shared bindings and device separation", async () => {
    const { by, device, settings } = await setup();
    const binding = {
      recipeId: "synthetic-login",
      origin: "https://bank.example",
      provider: "bitwarden",
      server: "cloud-us",
      userId: USER,
      itemId: "synthetic-item",
      itemName: "Synthetic account",
      slots: [{ slot: "password", field: "password" as const }],
    };
    const sharedLink = {
      origin: "https://bank.example",
      provider: "bitwarden",
      server: "cloud-us",
      userId: USER,
      itemId: "synthetic-item",
      detail: "birth-date" as const,
      source: { itemId: "synthetic-identity", field: { custom: "Birth date" } },
    };
    const initial = {
      ...createDefaultSettings(),
      connections: [],
      pagePermissionDefaults: defaults,
      sitePagePermissions: rules,
      bindings: [binding],
      detailLinks: [sharedLink],
    };
    const saved = await save(device.credential, settings.revision, initial);
    expect(saved.status).toBe(200);
    expect((await read(device.credential)).settings).toMatchObject({
      pagePermissionDefaults: defaults,
      sitePagePermissions: rules,
      bindings: [binding],
      detailLinks: [sharedLink],
    });
    expect(await document(settings.profileId)).toMatchObject({
      pagePermissionDefaults: defaults,
      sitePagePermissions: rules,
    });
    expect(await document(settings.profileId)).not.toHaveProperty("bindings");
    const ownerRead = await manage(by, `/profiles/${settings.profileId}/settings`);
    expect(ownerRead.status).toBe(200);
    expect(await ownerRead.json()).toMatchObject({
      settings: {
        pagePermissionDefaults: defaults,
        sitePagePermissions: rules,
        bindings: [binding],
        detailLinks: [sharedLink],
      },
    });
    const extensionRead = await request(`/extension/profiles/${settings.profileId}/settings`, {
      access: by.token,
      headers: { Origin: EXTENSION_ORIGIN },
    });
    expect(extensionRead.status).toBe(200);
    expect(await extensionRead.json()).toMatchObject({
      settings: {
        pagePermissionDefaults: defaults,
        sitePagePermissions: rules,
        bindings: [binding],
        detailLinks: [sharedLink],
      },
    });
    const copied = await copy(by, settings.profileId);
    expect(await document(copied.id)).toMatchObject({
      pagePermissionDefaults: defaults,
      sitePagePermissions: rules,
    });
    const agent = v.parse(
      devicePairResultSchema,
      await (await pair(by, copied.id, { label: "Agent" })).json(),
    );
    const current = await read(agent.credential);
    const changed = {
      ...initial,
      pagePermissionDefaults: {
        "sign-in": "auto",
        confirm: "fill",
        "personal-details": "off",
      } as const,
      sitePagePermissions: [
        {
          hostname: "agent.example",
          includeSubdomains: false,
          permissions: { "sign-in": "fill" as const },
        },
      ],
    };
    const response = await editor(by, copied.id, current.revision, changed);
    expect(response.status).toBe(200);
    expect((await read(agent.credential)).settings).toMatchObject({
      pagePermissionDefaults: changed.pagePermissionDefaults,
      sitePagePermissions: changed.sitePagePermissions,
      bindings: [binding],
      detailLinks: [sharedLink],
    });
    expect((await read(device.credential)).settings).toMatchObject({
      pagePermissionDefaults: defaults,
      sitePagePermissions: rules,
      bindings: [binding],
      detailLinks: [sharedLink],
    });
    const originalBefore = await read(device.credential);
    const stale = await save(device.credential, current.revision, {
      ...initial,
      sitePagePermissions: [],
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "settings_conflict", current: originalBefore });
    expect(await read(device.credential)).toEqual(originalBefore);
    const newPair = await pair(by, undefined, { newProfile: "Empty profile" });
    expect(newPair.status).toBe(201);
    const emptyDevice = v.parse(devicePairResultSchema, await newPair.json());
    const empty = await read(emptyDevice.credential);
    expect(empty.newProfile).toBe(true);
    expect(empty.settings).not.toHaveProperty("pagePermissionDefaults");
    expect(empty.settings).not.toHaveProperty("sitePagePermissions");
    expect(empty.settings?.bindings).toEqual([binding]);
    expect(empty.settings?.detailLinks).toEqual([sharedLink]);
  });

  it("canonicalizes explicit defaults and clears omitted policy through owner and extension writes", async () => {
    const { by, device, settings } = await setup();
    const initial = {
      ...createDefaultSettings(),
      connections: [],
      pagePermissionDefaults: defaults,
      sitePagePermissions: rules,
    };
    expect((await save(device.credential, settings.revision, initial)).status).toBe(200);
    const current = await read(device.credential);
    const reset = await manage(
      by,
      `/profiles/${settings.profileId}/settings`,
      {
        version: 1,
        expectedRevision: current.revision,
        settings: {
          ...createDefaultSettings(),
          connections: [],
          pagePermissionDefaults: {
            "sign-in": "auto",
            confirm: "fill",
            "personal-details": "fill",
          },
          sitePagePermissions: [],
        },
      },
      "PUT",
    );
    expect(reset.status).toBe(200);
    const after = await read(device.credential);
    expect(after.settings).not.toHaveProperty("pagePermissionDefaults");
    expect(after.settings).not.toHaveProperty("sitePagePermissions");
    expect(await document(settings.profileId)).not.toHaveProperty("pagePermissionDefaults");
    expect(await document(settings.profileId)).not.toHaveProperty("sitePagePermissions");
    expect((await editor(by, settings.profileId, after.revision, initial)).status).toBe(200);
    const restored = await read(device.credential);
    expect(restored.settings).toMatchObject({
      pagePermissionDefaults: defaults,
      sitePagePermissions: rules,
    });
    expect(
      (
        await editor(by, settings.profileId, restored.revision, {
          ...createDefaultSettings(),
          connections: [],
        })
      ).status,
    ).toBe(200);
    const omitted = await read(device.credential);
    expect(omitted.settings).not.toHaveProperty("pagePermissionDefaults");
    expect(omitted.settings).not.toHaveProperty("sitePagePermissions");
  });

  it("refuses malformed policy and foreign profile writes without changing either owner's D1 state", async () => {
    const alice = await setup();
    const bob = await setup();
    const initial = {
      ...createDefaultSettings(),
      connections: [],
      pagePermissionDefaults: defaults,
      sitePagePermissions: rules,
    };
    expect((await save(alice.device.credential, alice.settings.revision, initial)).status).toBe(
      200,
    );
    const before = await read(alice.device.credential);
    const invalid = await deviceApi(alice.device.credential, "/v1/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        version: 1,
        expectedRevision: before.revision,
        settings: { ...initial, pagePermissionDefaults: { "sign-in": "fill" } },
      }),
    });
    expect(invalid.status).toBe(400);
    expect((await editor(bob.by, alice.settings.profileId, before.revision, initial)).status).toBe(
      404,
    );
    const forbidden = await deviceApi(
      bob.device.credential,
      `/extension/profiles/${alice.settings.profileId}/settings`,
      {
        method: "PUT",
        headers: { Origin: EXTENSION_ORIGIN, "Content-Type": "application/json" },
        body: JSON.stringify({ version: 1, expectedRevision: before.revision, settings: initial }),
      },
    );
    expect(forbidden.status).toBe(401);
    expect(await read(alice.device.credential)).toEqual(before);
    expect(await read(bob.device.credential)).toEqual(bob.settings);
    expect(await document(alice.settings.profileId)).toMatchObject({
      pagePermissionDefaults: defaults,
      sitePagePermissions: rules,
    });
  });
});
