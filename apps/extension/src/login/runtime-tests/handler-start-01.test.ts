import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handlerStartSteps,
  parseLoginRecipe,
  type LoginRecipe,
  type LoginStep,
} from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
import { RemoteReadError } from "../vault";
import { handlerReadiness, loginReadiness } from "../wire";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { REFUSED_PASSWORDS_KEY } = await import("../runtime/refused-passwords");
const {
  origin,
  connectionId,
  itemId,
  target,
  recipe,
  savedBinding,
  liveRevisionDate,
  harness,
  sender,
} = createRuntimeTestHarness(fake);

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
        handlers: handlerStartSteps(used).map(handlerReadiness),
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
          start: { path: "/signin", handler: "passkey" },
        },
        sender(from),
      );
    return { h, reports, handlers, handlerHello };
  }
  const refusals = (reports: LoginReport[]) =>
    reports.flatMap((entry) =>
      entry.type === "refused" ? [`${entry.reason} ${"detail" in entry ? entry.detail : ""}`] : [],
    );

  // The refused password (ADR 0085 amendment of 2026-12-25) is not what this login sends.
  it.each([false, true])(
    "presses the handler's button and signs in: password refused %s",
    async (refused) => {
      if (refused)
        fake.state.storage[REFUSED_PASSWORDS_KEY] = [
          { origin, connectionId, itemId, revisionDate: liveRevisionDate },
        ];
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
    },
    20_000,
  );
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
  it.each([true, false])(
    "ends without a press when a remote vault gives no username (expired: %s)",
    async (expired) => {
      shows(["Verify"]);
      const { h, handlerHello } = start([remembered()]);
      h.fields.mockRejectedValue(new RemoteReadError(expired));
      expect(await handlerHello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ outcome: "policy-changed" }]), {
        timeout: 10_000,
      });
      expect(executed()).toEqual([]);
    },
    20_000,
  );
  it("presses nothing uncompared when the vault changed while the username was read", async () => {
    shows(["Verify"]);
    const { h, handlerHello } = start([remembered()]);
    // A local vault gives nothing for a snapshot it replaced.
    h.fields.mockImplementation(async () => {
      h.snapshot.current = "60000000-0000-4000-8000-000000000002";
      return undefined;
    });
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ outcome: "policy-changed" }]), {
      timeout: 10_000,
    });
    expect(executed()).toEqual([]);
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
      ok: !(readiness as unknown as { handler?: string }).handler,
    });
    const { handlerHello, reports } = start([remembered()]);
    await handlerHello();
    expect(executes()).toEqual([]);
    expect(status() ?? []).toEqual([]);
    expect(refusals(reports)).toContain("not-started handler-missing");
  });
  it.each([
    ["beside a signed-in marker stays signed in", "marker", "next-page"],
    ["beside one in the login's last document stays signed in", "marker", undefined],
    ["while the recipes cannot be read stays signed in", "unread", "next-page"],
    ["alone counts as a logout", "alone", "next-page"],
  ])(
    "a handler after the tab's login %s",
    async (_name, page, documentId) => {
      shows(["Verify"]);
      const used = remembered();
      const { h, handlerHello, reports } = start([used]);
      h.recipes.routes.mockResolvedValue([used]);
      await handlerHello();
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
        timeout: 10_000,
      });
      const { id } = status()![0]!;
      const sent = executes().length;
      // A page that asks the signed-in person for the passkey once more.
      fake.state.observedPath = "/signin";
      shows(page === "marker" ? ["Verify", "authenticated"] : ["Verify"]);
      if (page === "unread") h.recipes.routes.mockRejectedValue(new Error("unread"));
      const answer = await handlerHello(documentId ? { documentId } : {});
      if (page !== "alone") {
        expect(answer).toMatchObject({ ok: false, reason: "logged-in" });
        expect(status()).toMatchObject([{ id, state: "authenticated" }]);
        expect(executes()).toHaveLength(sent);
        expect(refusals(reports).join()).not.toContain("handler-");
      } else {
        expect(answer).toEqual({ ok: true });
        await vi.waitFor(() => expect(executes()).toHaveLength(sent + 1));
        expect(status()![0]!["id"]).not.toBe(id);
      }
    },
    20_000,
  );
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
  it("offers only passkey and code handlers as a start", () => {
    const used = remembered([
      { kind: "authenticator", path: "/signin", target: { by: "text", value: "Use app" } },
      { kind: "totp", path: "/signin", field: target("code"), target: target("go") },
      { kind: "passkey", path: "/signin", target: verify },
      { kind: "sent-code", path: "/sent", field: target("mailed"), channel: "email" },
    ]);
    expect(handlerStartSteps(used).map(({ handler, kind }) => [handler, kind])).toEqual([
      [1, "totp"],
      [2, "passkey"],
      [3, "sent-code"],
    ]);
    const click = {
      kind: "click" as const,
      path: "/signin",
      target: verify,
      purpose: "advance" as const,
    };
    expect(handlerReadiness({ kind: "passkey", step: click })).toEqual({
      ...loginReadiness(click),
      handler: "passkey",
    });
    // A code handler waits for its field and names its button, which may wait for the code.
    expect(handlerStartSteps(used).map(handlerReadiness)).toMatchObject([
      { require: "writable", targets: [target("code")], button: target("go"), handler: "totp" },
      { require: "clickable", targets: [verify], handler: "passkey" },
      { require: "writable", targets: [target("mailed")], handler: "sent-code" },
    ]);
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
  it("asks instead of starting a third time within 10 minutes (relogin-limit)", async () => {
    shows(["Verify"]);
    const { handlerHello, reports } = start([remembered()]);
    // Each login ends before the next page shows.
    /* eslint-disable no-await-in-loop */
    for (const documentId of ["first", "after-logout"]) {
      shows(["Verify"]);
      fake.state.observedPath = "/signin";
      expect(await handlerHello({ documentId })).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
        timeout: 10_000,
      });
    }
    /* eslint-enable no-await-in-loop */
    shows(["Verify"]);
    fake.state.observedPath = "/signin";
    expect(await handlerHello({ documentId: "again" })).toMatchObject({
      ok: false,
      reason: "relogin-limit",
    });
    expect(executed()).toEqual(["click:Verify", "click:Verify"]);
    expect(refusals(reports)).toContain("relogin-limit ");
  }, 30_000);
  it("starts for an item with a passkey and no password, whose variant never runs", async () => {
    shows(["Verify"]);
    const { h, handlerHello, reports } = start([remembered()]);
    // The item's password field holds no value.
    const original = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const response = await original();
      if (response.ok) {
        const item = response.catalog.connections[0]!.items[0]!;
        item.fields = item.fields.map((field) =>
          field.id === "login.password" ? { ...field, empty: true } : field,
        ) as never;
      }
      return response;
    });
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 10_000,
    });
    expect(executed()).toEqual(["click:Verify"]);
    expect(status()![0]).not.toHaveProperty("stopAt");
    expect(reports).toContainEqual(expect.objectContaining({ type: "start", startHandler: 0 }));
    // The password is never read.
    expect(h.fields.mock.calls.map(([request]) => request.fieldId)).not.toContain("login.password");
  }, 20_000);
  it("starts at the handler for a discoverable passkey beside a first-page passkey button", async () => {
    shows(["Verify"]);
    const used = parseLoginRecipe({
      ...remembered(),
      passkey: { path: "/signin", target: target("passkey") },
    });
    const { handlerHello, reports } = start([used], {
      passkeys: vi.fn(async () => ({ passkey: true, discoverable: true })),
    });
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 10_000,
    });
    // The first page's button is not there: the login takes the password route's plan.
    expect(executed()).toEqual(["click:Verify"]);
    expect(status()![0]).toMatchObject({ route: "password", startHandler: 0 });
    expect(refusals(reports)).toEqual([]);
  }, 20_000);
  it("sends no account switch with the press, even on a recipe that has one", async () => {
    shows(["Verify"]);
    fake.state.executeReply = { ok: false, reason: "wrong-account" };
    const used = parseLoginRecipe({ ...remembered(), accountSwitch: target("switch") });
    const { handlerHello } = start([used]);
    fake.state.onExecute = undefined;
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(status()).toMatchObject([{ state: "blocked", outcome: "wrong-account" }]),
    );
    expect(executes()).toHaveLength(1);
    expect(executes()[0]).not.toHaveProperty("accountSwitch");
    expect(executes()[0]).not.toHaveProperty("otherSwitch");
    expect(fake.state.messages.filter((entry) => entry.type === "login.switch")).toEqual([]);
  }, 20_000);
  it("ends wrong-account again, pressing nothing, on the tab's next document", async () => {
    // A login stopped before it submitted holds no tab (ADR 0022), as at a first step: the
    // next page that shows the handler alone starts again and is compared again.
    shows(["Verify"]);
    fake.state.executeReply = { ok: false, reason: "wrong-account" };
    const { handlerHello } = start([remembered()]);
    fake.state.onExecute = undefined;
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(status()).toMatchObject([{ state: "blocked", outcome: "wrong-account" }]),
    );
    const first = status()![0]!["id"];
    expect(await handlerHello({ documentId: "next" })).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(status()).toMatchObject([
        { state: "blocked", outcome: "wrong-account", document: { documentId: "next" } },
      ]),
    );
    expect(status()![0]!["id"]).not.toBe(first);
    expect(executes()).toHaveLength(2);
    expect(executes().every((entry) => entry.account?.username === "me@example.com")).toBe(true);
    expect(fake.state.messages.filter((entry) => entry.type === "login.switch")).toEqual([]);
  }, 20_000);
  it("never starts while the tab holds a login of the origin it switched away from", async () => {
    // An account-switched record keeps the tab (ADR 0078): its page never starts this way.
    shows(["Verify"]);
    const used = remembered();
    const { handlerHello } = start([used]);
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
          outcome: "account-switched",
          mutationIntent: undefined,
          changedAt: Date.now() - 6 * 60_000,
        },
      ];
      fake.state.onExecute = undefined;
      const restarted = start([used]);
      const sent = executes().length;
      await restarted.handlerHello({ documentId: "next-page" });
      expect(executes()).toHaveLength(sent);
      expect(refusals(restarted.reports)).toContain("not-started handler-recorded");
      expect(status()).toMatchObject([{ id: record!["id"], outcome: "account-switched" }]);
    } finally {
      fake.browser.tabs.query = query;
    }
  }, 20_000);
  it("takes another layout whose handler shows when the first one's plan does not pass", async () => {
    // Two layouts of one generated recipe (ADR 0060); the first asks for a slot the item's
    // binding cannot fill, and puts its `passkey` handler second.
    shows(["Verify"]);
    const id = `gen-${"d".repeat(32)}`;
    const base = remembered(undefined, id);
    const first = parseLoginRecipe({
      ...base,
      layout: "1000",
      slots: ["username", "password", "pin"],
      steps: [
        {
          kind: "fill",
          path: "/signin",
          fields: [
            { slot: "username", target: target("email") },
            { slot: "password", target: target("password") },
            { slot: "pin", target: target("pin") },
          ],
        },
        base.steps[1],
      ],
      handlers: [
        { kind: "authenticator", path: "/signin", target: target("app") },
        { kind: "passkey", path: "/signin", target: verify },
      ],
    });
    const second = parseLoginRecipe({ ...base, layout: "2000" });
    const { handlerHello, reports } = start([first, second]);
    // Both layouts are one recipe, whose ID the tab's next page looks up.
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 10_000,
    });
    expect(executed()).toEqual(["click:Verify"]);
    expect(status()![0]).toMatchObject({ layout: "2000", startHandler: 0 });
    expect(reports).toContainEqual(expect.objectContaining({ type: "start", layouts: 2 }));
  }, 20_000);
  it("answers the page's passkey request only with the login's item while it runs", async () => {
    shows(["Verify"]);
    const { h, handlerHello } = start([remembered()]);
    fake.state.onExecute = () => new Promise(() => undefined);
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "submit-intent" }]));
    // The passkey bridge answers this tab's request of the origin with that item alone.
    expect(await h.login.loginAccount(1, origin)).toEqual({ connectionId, itemId });
    expect(await h.login.loginAccount(2, origin)).toBeUndefined();
    expect(await h.login.loginAccount(1, "https://other.example")).toBeUndefined();
  }, 20_000);
});
