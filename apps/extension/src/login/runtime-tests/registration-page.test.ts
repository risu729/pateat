import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginChooserRecipe } from "@pateat/contracts";
import { createLoginBadge, memoryBadgeStorage } from "../badge";
import { manualOfferResponseSchema } from "../manual-wire";
import { createRecipeRepairs } from "../repair";
import type { LoginGeneration } from "../runtime/deps";
import type { GenerationOutcome, LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, connectionId, itemId, target, uriMatch, startsOf, sender, harness, realTime } =
  createRuntimeTestHarness(fake);
const popup = {
  id: "synthetic-extension",
  url: "chrome-extension://synthetic-extension/popup.html",
} as never;
const refusedAnswer: GenerationOutcome = { outcome: "failed", reason: "invalid-output" };

describe("a registration page the model makes no recipe of (ADR 0018, 2026-12-30)", () => {
  beforeEach(() => {
    realTime();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.onExecute = undefined;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["email", "password", "login"]);
    fake.state.unusable = new Set();
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.awaitReply = undefined;
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.signs = undefined;
    fake.state.extracted = {
      login: {
        ok: true,
        registrationPage: true,
        observation: {
          version: 1,
          origin,
          path: "/signin",
          language: "en",
          complete: true,
          candidates: [
            { id: "c1", role: "email", target: target("email"), label: "Email" },
            { id: "c2", role: "password", target: target("password"), label: "Password" },
            { id: "c3", role: "button", target: target("login"), label: "Next" },
          ],
        },
      },
    };
  });
  afterEach(() => {
    fake.state.awaitReply = undefined;
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  function setup() {
    const generation = {
      available: vi.fn<LoginGeneration["available"]>(async () => true),
      // Like the service, it says just before the request leaves the device.
      generate: vi.fn<LoginGeneration["generate"]>(async (_request, sent) => {
        sent?.();
        return refusedAnswer;
      }),
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
      judge: vi.fn<LoginGeneration["judge"]>(),
      slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
    };
    const badge = createLoginBadge({
      setBadge: vi.fn(async () => undefined),
      storage: memoryBadgeStorage(),
    });
    const reports: LoginReport[] = [];
    const h = harness(
      { siteDefaults: [], bindings: [] },
      {
        allowedOrigins: [],
        uris: async () => ({ ok: true as const, data: uriMatch() }),
        username: true,
        custom: [],
        generation,
        repairs: createRecipeRepairs({
          read: async () => fake.state.storage["repairs"],
          write: async (value) => {
            fake.state.storage["repairs"] = value;
          },
        }),
        badge,
        report: (entry) => {
          reports.push(entry);
          badge.observe(entry);
        },
      },
    );
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.starts.mockResolvedValue(startsOf([]));
    /** The report of the model's answer. */
    const answered = () =>
      vi.waitFor(() => {
        const found = reports.find(
          (entry) => entry.type === "generation" && entry.outcome === "failed",
        );
        if (!found) throw new Error("No answer reported");
        return found;
      });
    return { h, answered };
  }

  it("tells the popup, which asks for the tab's status", async () => {
    const { h, answered } = setup();
    expect(await h.hello({}, false)).toMatchObject({ generate: true });
    expect(await h.signIn()).toEqual({ ok: false, reason: "generating" });
    expect(await answered()).toMatchObject({ registrationPage: true });
    expect(
      await h.login.handle({ version: 1, type: "login.status.get", tabId: 1 }, popup),
    ).toMatchObject({
      ok: true,
      generation: { outcome: "failed", reason: "invalid-output", registrationPage: true },
    });
  });

  it("ends a one-time request with it", async () => {
    const { h, answered } = setup();
    const offer = async () =>
      v.parse(
        manualOfferResponseSchema,
        await h.login.handle({ version: 1, type: "login.manual.get", tabId: 1 }, popup),
      );
    await h.hello({}, false);
    const offered = await offer();
    if (!offered.ok || !offered.targets[0]) throw new Error("No offered page");
    fake.state.onReconnect = () => h.signIn();
    await h.login.handle(
      {
        version: 1,
        type: "login.manual.start",
        requestId: "manual-request",
        document: offered.targets[0].document,
        scope: offered.targets[0].scope,
        connectionId,
        itemId,
      },
      popup,
    );
    await answered();
    await vi.waitFor(async () =>
      expect(await offer()).toMatchObject({
        status: { requestId: "manual-request", state: "blocked", reason: "registration-page" },
      }),
    );
  });

  it("is not told of a recipe's page sent for repair", async () => {
    const { h, answered } = setup();
    const recipe = parseLoginRecipe({
      version: 1,
      id: "gen-synthetic",
      revision: 1,
      origin,
      pageKind: "sign-in",
      slots: ["username", "password"],
      steps: [
        {
          kind: "fill",
          path: "/signin",
          fields: [
            { slot: "username", target: target("user") },
            { slot: "password", target: target("secret") },
          ],
        },
        { kind: "click", path: "/signin", target: target("go"), purpose: "submit" },
      ],
      maxSubmissions: 1,
    });
    h.recipes.recipe.mockResolvedValue(recipe);
    h.recipes.starts.mockResolvedValue(startsOf([recipe.steps[0]!]));
    await h.login.handle(
      {
        version: 1,
        type: "login.document.ready",
        token: "synthetic-token",
        shown: {
          path: "/signin",
          miss: { missing: [target("user"), target("secret")], status: 200 },
        },
      },
      sender({ documentId: "load-1" }),
    );
    const answer = await answered();
    expect(answer).toMatchObject({ page: "repair", reason: "invalid-output" });
    expect(answer).not.toHaveProperty("registrationPage");
  });

  it("is not told of the first page of a chooser's `other` branch", async () => {
    const { h, answered } = setup();
    const other = { by: "text" as const, value: "Sign in with another profile" };
    const chooser: LoginChooserRecipe = {
      version: 1,
      id: "gen-synthetic-chooser",
      revision: 1,
      origin,
      chooser: { path: "/signin", other },
      layout: "1000",
    };
    h.recipes.chooser.mockResolvedValue(chooser);
    h.recipes.starts.mockResolvedValue([{ path: "/signin", steps: [], list: [other] }]);
    // The chooser's list never shows: the path shows its form instead.
    fake.state.awaitReply = (readiness) =>
      readiness.accounts === true ? { ok: false, reason: "timeout" } : { ok: true };
    expect(await h.hello({}, false)).toMatchObject({ generate: true });
    expect(await h.signIn()).toEqual({ ok: false, reason: "generating" });
    const answer = await answered();
    expect(answer).toMatchObject({ page: "other", reason: "invalid-output" });
    expect(answer).not.toHaveProperty("registrationPage");
  });
});
