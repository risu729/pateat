import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import * as v from "valibot";
import { parseLoginRecipe } from "@pateat/contracts";
import { manualOfferResponseSchema } from "../manual-wire";
import { createRecipeRepairs } from "../repair";
import type { LoginReport } from "../runtime/report";
import type { LoginGeneration } from "../runtime/deps";

const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const {
  origin,
  connectionId,
  itemId,
  sender,
  target,
  startsOf,
  uriMatch,
  harness,
  realTime,
  setPause,
} = createRuntimeTestHarness(fake);
const popup = {
  id: "synthetic-extension",
  url: "chrome-extension://synthetic-extension/popup.html",
};

/**
 * A generated recipe's stale start page that shows only a passkey button, sent so the
 * service adds the button as a `passkey` handler (ADR 0049 amendment of 2026-12-20).
 */
describe("a start page's passkey button learned as a handler (ADR 0049 amendment of 2026-12-20)", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.extracted = {};
    fake.state.loaded = true;
  });

  const generated = parseLoginRecipe({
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
          { slot: "password", target: target("password") },
        ],
      },
      { kind: "click", path: "/signin", target: target("login"), purpose: "submit" },
    ],
    maxSubmissions: 1,
  });
  const page = (path: string, candidates: unknown[], more: Record<string, unknown> = {}) => ({
    ok: true,
    observation: { version: 1, origin, path, language: "en", complete: true, candidates, ...more },
  });
  // Rakuten's /session/upgrade, 2026-12-20: the remembered account's address, a heading
  // that names the passkey and a button that reads only "Continue".
  const continueButton = {
    id: "c1",
    role: "button",
    target: { by: "text", value: "Continue" },
    label: "Continue",
  };
  const passkeyPage = page("/signin", [continueButton], {
    headings: ['Continue with "Passkey"'],
  });
  const listPage = page("/signin", [continueButton], { accounts: ["[email]"] });

  function setup(live: Partial<Parameters<typeof harness>[1]> = {}) {
    const generate = vi.fn<LoginGeneration["generate"]>(async (_request, sent) => {
      sent?.();
      return { outcome: "abstained", reason: "ambiguous" } as const;
    });
    const service = {
      available: vi.fn<LoginGeneration["available"]>(async () => true),
      generate,
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(async () => ({
        outcome: "abstained" as const,
        reason: "ambiguous" as const,
      })),
      judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "unclear" }) as const),
      slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
    };
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      { siteDefaults: [], bindings: [] },
      {
        allowedOrigins: [],
        uris: async () => ({ ok: true as const, data: uriMatch() }),
        username: true,
        custom: [],
        generation: service,
        repairs: createRecipeRepairs({
          read: async () => fake.state.storage["repairs"],
          write: async (value) => {
            fake.state.storage["repairs"] = value;
          },
        }),
        report,
        ...live,
      },
    );
    h.recipes.recipe.mockResolvedValue(generated);
    h.recipes.starts.mockResolvedValue(startsOf([generated.steps[0]!]));
    const listHello = (documentId: string) =>
      h.login.handle(
        {
          version: 1,
          type: "login.document.ready",
          token: "synthetic-token",
          shown: {
            path: "/signin",
            miss: { missing: [target("user"), target("password")], status: 200 },
            accounts: true,
          },
        },
        sender({ documentId }),
      );
    /** A page that shows only a passkey sign-in, its read-only account field missed. */
    const passkeyHello = (documentId: string, from: object = {}) =>
      h.login.handle(
        {
          version: 1,
          type: "login.document.ready",
          token: "synthetic-token",
          shown: {
            path: "/signin",
            miss: { missing: [target("user"), target("password")], status: 200 },
            passkey: true,
          },
        },
        sender({ documentId, ...from }),
      );
    const repairLog = () =>
      report.mock.calls.map(([entry]) => entry).filter((entry) => entry.type === "repair");
    return { h, generate, listHello, passkeyHello, repairLog };
  }
  const passkeyItems = () => vi.fn(async () => [{ connectionId, itemId }]);

  it("sends a page whose heading names a passkey for its step button, before its list", async () => {
    const { generate, listHello, repairLog } = setup({ passkeyItems: passkeyItems() });
    fake.state.extracted = { "passkey-heading": passkeyPage, accounts: listPage };
    await listHello("passkey");
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        observation: passkeyPage.observation,
        slots: [],
        passkeyOnly: true,
        repair: { recipeId: generated.id, revision: 1 },
      }),
      expect.any(Function),
    );
    expect(repairLog()[0]).toMatchObject({ outcome: "due" });
    expect(
      fake.state.messages
        .filter((entry) => entry.type === "login.extract")
        .map((entry) => (entry as { page?: string }).page),
    ).not.toContain("accounts");
  });

  it("sends the list as before when no matching item holds a passkey", async () => {
    const { generate, listHello } = setup();
    fake.state.extracted = { "passkey-heading": passkeyPage, accounts: listPage };
    await listHello("no-passkey");
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    expect(generate.mock.calls[0]![0]).not.toHaveProperty("passkeyOnly");
  });

  it("leaves a button that names a passkey beside a list to the list (ADR 0079)", async () => {
    const { generate, listHello } = setup({ passkeyItems: passkeyItems() });
    fake.state.extracted = {
      "passkey-heading": page("/signin", [
        {
          id: "c1",
          role: "button",
          target: { by: "id", value: "passkey" },
          label: "Sign in with a passkey",
        },
      ]),
      accounts: listPage,
    };
    await listHello("beside");
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    expect(generate.mock.calls[0]![0]).not.toHaveProperty("passkeyOnly");
  });

  it("sends a page that shows only a passkey sign-in for its button (ADR 0049 amendment of 2026-12-25)", async () => {
    const { generate, passkeyHello } = setup({ passkeyItems: passkeyItems() });
    fake.state.extracted = { "passkey-heading": passkeyPage };
    await passkeyHello("alone");
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    expect(generate.mock.calls[0]![0]).toMatchObject({
      observation: passkeyPage.observation,
      passkeyOnly: true,
      repair: { recipeId: generated.id, revision: 1 },
    });
  });

  it("never sends such a page as a form, as when no matching item holds a passkey", async () => {
    const { generate, passkeyHello, repairLog } = setup();
    fake.state.extracted = { "passkey-heading": passkeyPage };
    await passkeyHello("no-passkey-item");
    await vi.waitFor(() =>
      expect(repairLog()).toEqual([
        expect.objectContaining({ outcome: "skipped", reason: "no-passkey" }),
      ]),
    );
    expect(generate).not.toHaveBeenCalled();
  });

  it("holds such a page back on a paused site", async () => {
    const { h, generate, passkeyHello, repairLog } = setup({ passkeyItems: passkeyItems() });
    fake.state.extracted = { "passkey-heading": passkeyPage };
    expect(await setPause(h, true)).toMatchObject({ ok: true });
    await passkeyHello("paused");
    await vi.waitFor(() =>
      expect(repairLog()).toMatchObject([{ outcome: "skipped", reason: "paused" }]),
    );
    expect(generate).not.toHaveBeenCalled();
  });

  it("sends no page in a frame, where no login starts at a handler", async () => {
    const { generate, passkeyHello, repairLog } = setup({ passkeyItems: passkeyItems() });
    fake.state.extracted = { "passkey-heading": passkeyPage };
    const top = "https://portal.example/account";
    fake.state.tabUrls = { 1: top };
    onTestFinished(() => void (fake.state.tabUrls = {}));
    await passkeyHello("framed", { frameId: 3, tab: { id: 1, url: top } });
    await vi.waitFor(() =>
      expect(repairLog()).toMatchObject([{ outcome: "skipped", reason: "frame" }]),
    );
    expect(generate).not.toHaveBeenCalled();
  });

  describe("whose button the recipe's own step clicks too (ADR 0049 amendment of 2026-12-26)", () => {
    const learned = parseLoginRecipe({
      ...generated,
      handlers: [{ kind: "passkey", path: "/signin", target: target("login") }],
    });
    /** The button shows on either page; only the document tells which one it is. */
    const showing = (passkey: boolean) => {
      const run = setup({ passkeyItems: passkeyItems() });
      run.h.recipes.recipe.mockResolvedValue(learned);
      fake.state.present = new Set(["login"]);
      fake.state.awaitReply = () => ({ ok: passkey });
      onTestFinished(() => {
        fake.state.present = undefined;
        fake.state.awaitReply = undefined;
      });
      return run;
    };

    it("is not sent again once the recipe has its handler", async () => {
      const { generate, passkeyHello, repairLog } = showing(true);
      fake.state.extracted = { "passkey-heading": passkeyPage };
      await passkeyHello("learned");
      await vi.waitFor(() =>
        expect(repairLog()).toMatchObject([{ outcome: "skipped", reason: "handler" }]),
      );
      expect(generate).not.toHaveBeenCalled();
    });

    it("keeps no list from its repair where only the button shows", async () => {
      const { generate, listHello } = showing(false);
      fake.state.extracted = { accounts: listPage };
      await listHello("list");
      await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
      expect(generate.mock.calls[0]![0]).not.toHaveProperty("passkeyOnly");
    });
  });

  describe("on Log in now", () => {
    async function pressed(live: Parameters<typeof setup>[0]) {
      realTime();
      const run = setup(live);
      fake.state.extracted = { "passkey-heading": passkeyPage };
      expect(await setPause(run.h, true)).toMatchObject({ ok: true });
      await run.passkeyHello("page");
      expect(run.generate).not.toHaveBeenCalled();
      const offer = async () =>
        v.parse(
          manualOfferResponseSchema,
          await run.h.login.handle({ version: 1, type: "login.manual.get", tabId: 1 }, popup),
        );
      const offered = await offer();
      if (!offered.ok || !offered.targets[0]) throw new Error("No offered page");
      const { document, scope } = offered.targets[0];
      fake.state.onReconnect = () => run.passkeyHello("page");
      await run.h.login.handle(
        {
          version: 1,
          type: "login.manual.start",
          requestId: "manual-request",
          document,
          scope,
          connectionId,
          itemId,
        },
        popup,
      );
      return { ...run, offer };
    }

    it("sends the page for its button and ends the request with the answer", async () => {
      const { generate, offer } = await pressed({ passkeyItems: passkeyItems() });
      await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
      expect(generate.mock.calls[0]![0]).toMatchObject({ passkeyOnly: true });
      await vi.waitFor(async () =>
        expect(await offer()).toMatchObject({ status: { state: "blocked", reason: "ambiguous" } }),
      );
    });

    it("ends the request at once when no matching item holds a passkey", async () => {
      const { generate, offer } = await pressed({});
      await vi.waitFor(async () =>
        expect(await offer()).toMatchObject({
          status: { state: "blocked", reason: "not-a-login-page" },
        }),
      );
      expect(generate).not.toHaveBeenCalled();
    });
  });
});
