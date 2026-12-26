import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalSettings } from "@pateat/contracts";
import { createLoginBadge, memoryBadgeStorage, setActionBadge } from "../badge";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { harness } = createRuntimeTestHarness(fake);

/**
 * Settings saved while a login runs (ADR 0027, amended 2026-12-26): only those that pause
 * its page (ADR 0062) or turn it to filling only stop it.
 */
describe("running logins and saved pausing settings", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2, 3, 4]) listener(tabId);
    fake.state.replaced.length = 0;
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.onExecute = undefined;
    fake.state.tabUrls = {};
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = undefined;
    fake.state.unusable = new Set();
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    fake.state.loaded = true;
    fake.state.incognito = new Set();
    fake.state.openTabs = undefined;
  });
  const executes = () => fake.state.messages.filter((entry) => entry.type === "login.execute");
  const ruled = (rules: LocalSettings["excludedSites"]) =>
    harness(
      { excludedSites: rules },
      { badge: createLoginBadge({ setBadge: setActionBadge, storage: memoryBadgeStorage() }) },
    );
  it("stops a running login once a rule saved elsewhere excludes its site, and only then", async () => {
    // Other settings changes leave a running login to its own check (ADR 0027, amended
    // 2026-12-26); a new exclusion stops it as a pause does (ADR 0062).
    const h = ruled([]);
    fake.state.openTabs = [1];
    let saved = 0;
    fake.state.onAwait = () => {
      saved += 1;
      if (saved === 1) {
        // An unrelated save while the login runs: it goes on.
        h.settings.revision += 1;
        h.login.settingsChanged("saved");
        return;
      }
      if (saved !== 2) return;
      h.settings.settings.excludedSites = [{ hostname: "login.example", includeSubdomains: true }];
      h.settings.revision += 1;
      h.login.settingsChanged("saved");
    };
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(fake.state.storage["pateat.login-attempts.v5"] ?? []).toEqual([]),
    );
    // The login went on past the unrelated save to its next wait.
    expect(saved).toBeGreaterThanOrEqual(2);
    await vi.waitFor(() => expect(fake.state.reconnects).toContainEqual({ tabId: 1 }));
    expect(await h.hello({ documentId: "again" })).toEqual({ ok: false, reason: "paused" });
  });
  it("stops a login at its next step once a saved rule excludes its site, before any notice", async () => {
    // The step's own check reads the rule; the save's notice may come later (ADR 0062).
    const h = ruled([]);
    fake.state.openTabs = [1];
    let waits = 0;
    fake.state.onAwait = () => {
      waits += 1;
      if (waits !== 2) return;
      h.settings.settings.excludedSites = [{ hostname: "login.example", includeSubdomains: true }];
      h.settings.revision += 1;
    };
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(fake.state.storage["pateat.login-attempts.v5"] ?? []).toEqual([]),
    );
    expect(executes()).toEqual([]);
    expect(h.fields).not.toHaveBeenCalled();
  });
  it("stops a login at its next step once the settings turn its page to filling only", async () => {
    const h = ruled([]);
    fake.state.onAwait = () => {
      fake.state.onAwait = undefined;
      h.settings.settings.pagePermissionDefaults = {
        "sign-in": "fill",
        confirm: "fill",
        "personal-details": "fill",
      };
      h.settings.revision += 1;
    };
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(fake.state.storage["pateat.login-attempts.v5"]).toMatchObject([
        { state: "blocked", outcome: "policy-changed" },
      ]),
    );
    expect(executes()).toEqual([]);
    expect(h.fields).not.toHaveBeenCalled();
  });
});
