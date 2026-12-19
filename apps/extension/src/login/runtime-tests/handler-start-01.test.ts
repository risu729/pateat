import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handlerStartSteps,
  parseLoginRecipe,
  type LoginRecipe,
  type LoginStep,
} from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
import { handlerReadiness, loginReadiness } from "../wire";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { target, recipe, savedBinding, harness, sender } = createRuntimeTestHarness(fake);

describe("a login that starts at a passkey handler its page shows alone (ADR 0049)", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
    fake.state.awaitReply = undefined;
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
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.disabled = new Set();
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.switchReply = { ok: true };
    fake.state.chosen = { ok: true, click: "entry" };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
  });
  const verify = { by: "text" as const, value: "Verify" };
  /** A sign-in page whose remembered account's passkey page shares its path. */
  const remembered = (
    handlers: unknown[] = [{ kind: "passkey", path: "/signin", target: verify }],
    id = "synthetic-remembered",
  ) =>
    parseLoginRecipe({
      ...recipe,
      id,
      slots: ["username", "password"],
      steps: [
        {
          kind: "fill",
          path: "/signin",
          fields: [
            { slot: "username", target: target("email") },
            { slot: "password", target: target("password") },
          ],
        },
        { kind: "click", path: "/signin", target: target("login"), purpose: "submit" },
      ],
      handlers,
    });
  const withPasskey = vi.fn(async () => ({ passkey: true, discoverable: false }));
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const executes = () =>
    fake.state.messages.filter((entry) => entry.type === "login.execute") as unknown as {
      operation: { step: LoginStep };
      account?: { username: string };
    }[];
  const executed = () =>
    executes().map(({ operation: { step } }) =>
      step.kind === "click" ? `click:${step.target.value}` : step.kind,
    );
  /** The page shows these targets; the Verify press signs in. */
  const shows = (shown: string[]) => {
    fake.state.present = new Set(shown);
    fake.state.awaitReply = (readiness) => ({
      ok: (readiness as unknown as { targets: { value: string }[] }).targets.every((entry) =>
        fake.state.present!.has(entry.value),
      ),
    });
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: LoginStep }).step;
      if (step.kind !== "click" || step.target.value !== "Verify") return;
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["authenticated"]);
    };
  };
  function start(
    recipes: LoginRecipe[],
    live: Parameters<typeof harness>[1] = {},
    reports: LoginReport[] = [],
  ) {
    const bindings = recipes.map((used) => ({
      ...savedBinding,
      recipeId: used.id,
      slots: [
        { slot: "username", field: "username" as const },
        { slot: "password", field: "password" as const },
      ],
    }));
    const h = harness(
      { bindings },
      {
        username: true,
        passkeys: withPasskey,
        report: (entry) => reports.push(entry),
        ...live,
      },
    );
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username" ? "me@example.com" : "synthetic-secret",
    );
    h.recipes.recipe.mockImplementation(async () =>
      recipes.length === 1 ? recipes[0] : undefined,
    );
    h.recipes.starts.mockResolvedValue(
      recipes.map((used) => ({
        path: "/signin",
        steps: [used.steps[0]!],
        handlers: handlerStartSteps(used).map(({ step }) => handlerReadiness(step)),
      })),
    );
    const handlers = vi.fn(async (_origin: string, path: string) =>
      recipes.filter((used) => handlerStartSteps(used).some(({ step }) => step.path === path)),
    );
    Object.assign(h.recipes, { handlers });
    /** The document reports that it shows only a handler's element (`start.handler`). */
    const handlerHello = (from: Record<string, unknown> = {}) =>
      h.login.handle(
        {
          version: 1,
          type: "login.document.ready",
          token: "synthetic-token",
          start: { path: "/signin", handler: true },
        },
        sender(from),
      );
    return { h, reports, handlers, handlerHello };
  }
  const refusals = (reports: LoginReport[]) =>
    reports.flatMap((entry) =>
      entry.type === "refused" ? [`${entry.reason} ${"detail" in entry ? entry.detail : ""}`] : [],
    );

  it("presses the handler's button with the account and signs in", async () => {
    shows(["Verify"]);
    const used = remembered();
    const { handlerHello, reports } = start([used]);
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 10_000,
    });
    // Only the handler's press ran; the variant's steps were never typed.
    expect(executed()).toEqual(["click:Verify"]);
    expect(withPasskey).toHaveBeenCalled();
    expect(status()![0]).toMatchObject({
      route: "password",
      handlers: [{ index: 0, start: 2 }],
      startStep: 2,
      stepCount: 3,
    });
    expect(reports).toContainEqual(
      expect.objectContaining({ type: "start", startHandler: 0, startStep: 2 }),
    );
  }, 20_000);
  it("sends the item's username with the press to compare", async () => {
    shows(["Verify"]);
    const seen: (string | undefined)[] = [];
    const { handlerHello } = start([remembered()]);
    const pressed = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      seen.push((message["account"] as { username: string } | undefined)?.username);
      await pressed(message, tabId);
    };
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 10_000,
    });
    expect(seen).toEqual(["me@example.com"]);
  }, 20_000);
  it("ends as wrong-account without a press when the page shows another account", async () => {
    shows(["Verify"]);
    fake.state.executeReply = { ok: false, reason: "wrong-account" };
    const { handlerHello } = start([remembered()]);
    // The content script pressed nothing, so the page still asks for the passkey.
    fake.state.onExecute = undefined;
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(status()).toMatchObject([
        { state: "blocked", outcome: "wrong-account", submissions: 0 },
      ]),
    );
    expect(executes()).toHaveLength(1);
    expect(executes()[0]!.account).toEqual({ username: "me@example.com" });
  }, 20_000);
  it("never releases the tab's stopped login that pressed the handler", async () => {
    shows(["Verify"]);
    const used = remembered();
    const { handlerHello } = start([used]);
    // The press never answers, so the login stays at its submission.
    fake.state.onExecute = () => new Promise(() => undefined);
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "submit-intent" }]));
    const [record] = status()!;
    const query = fake.browser.tabs.query;
    fake.browser.tabs.query = async () => [{ id: 1 }] as never;
    try {
      fake.state.storage["pateat.login-attempts.v5"] = [
        {
          ...record!,
          state: "blocked",
          outcome: "challenge",
          mutationIntent: undefined,
          submissions: 1,
          changedAt: Date.now() - 6 * 60_000,
        },
      ];
      fake.state.onExecute = undefined;
      const restarted = start([used]);
      const sent = executes().length;
      expect(await restarted.handlerHello({ documentId: "next-page" })).toMatchObject({
        ok: false,
        reason: "login-stopped",
      });
      expect(executes()).toHaveLength(sent);
      expect(status()).toMatchObject([{ id: record!["id"], state: "blocked" }]);
    } finally {
      fake.browser.tabs.query = query;
    }
  }, 20_000);
  it("starts nothing while the handler's readiness misses, as with a text input", async () => {
    // The content script's `text-input` miss answers the readiness as not ready.
    shows(["Verify"]);
    fake.state.awaitReply = (readiness) => ({
      ok: !(readiness as unknown as { handler?: true }).handler,
    });
    const { handlerHello, reports } = start([remembered()]);
    await handlerHello();
    expect(executes()).toEqual([]);
    expect(status() ?? []).toEqual([]);
    expect(refusals(reports)).toContain("not-started handler-missing");
  });
  it("starts nothing while a signed-in marker of the origin's recipes shows", async () => {
    shows(["Verify", "authenticated"]);
    const used = remembered();
    const { h, handlerHello, reports } = start([used]);
    h.recipes.routes.mockResolvedValue([used]);
    await handlerHello();
    expect(executes()).toEqual([]);
    expect(refusals(reports)).toContain("not-started handler-signed-in");
  });
  it("starts nothing when the item holds no passkey for the page", async () => {
    shows(["Verify"]);
    const { handlerHello, reports } = start([remembered()], {
      passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
    });
    await handlerHello();
    expect(executes()).toEqual([]);
    expect(status() ?? []).toEqual([]);
    expect(refusals(reports)).toContain("no-route handler-start:no-passkey");
  });
  it("starts nothing when two recipes' handlers show", async () => {
    shows(["Verify"]);
    const { handlerHello, reports } = start([
      remembered(),
      remembered(undefined, "synthetic-remembered-2"),
    ]);
    await handlerHello();
    expect(executes()).toEqual([]);
    expect(refusals(reports)).toContain("not-started handler-ambiguous");
  });
  it("starts nothing in a frame", async () => {
    shows(["Verify"]);
    const { handlerHello, reports } = start([remembered()]);
    // A frame of the site's page, which the tab's top document embeds.
    const top = "https://portal.example/home";
    fake.state.tabUrls[1] = top;
    await handlerHello({ frameId: 3, documentId: "frame-one", tab: { id: 1, url: top } });
    expect(executes()).toEqual([]);
    expect(status() ?? []).toEqual([]);
    expect(refusals(reports)).toContain("not-started handler-frame");
  });
  it("offers only passkey handlers as a start", () => {
    const used = remembered([
      { kind: "authenticator", path: "/signin", target: { by: "text", value: "Use app" } },
      { kind: "totp", path: "/signin", field: target("code"), target: target("go") },
      { kind: "passkey", path: "/signin", target: verify },
    ]);
    expect(handlerStartSteps(used).map(({ handler }) => handler)).toEqual([2]);
    const readiness = handlerReadiness({
      kind: "click",
      path: "/signin",
      target: verify,
      purpose: "advance",
    });
    expect(readiness).toEqual({
      ...loginReadiness({ kind: "click", path: "/signin", target: verify, purpose: "advance" }),
      handler: true,
    });
  });
  it("starts again at the handler once the finished login's page asks for the passkey anew", async () => {
    // A finished login whose handler page shows again counts as a logout (ADR 0062 A).
    shows(["Verify"]);
    const { handlerHello } = start([remembered()]);
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 10_000,
    });
    fake.state.observedPath = "/signin";
    shows(["Verify"]);
    expect(await handlerHello({ documentId: "after-logout" })).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toEqual(["click:Verify", "click:Verify"]), {
      timeout: 10_000,
    });
  }, 30_000);
});
