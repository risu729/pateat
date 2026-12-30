import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { parseLoginRecipe, type LoginChooserRecipe } from "@pateat/contracts";
import type { LiveUriMatcher } from "../../vault/site-candidates";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, uriMatch, harness } = createRuntimeTestHarness(fake);

describe("a chooser's passkey button beside its list (ADR 0079)", () => {
  afterEach(() => {
    vi.useRealTimers();
    fake.state.signIn = false;
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });
  beforeEach(() => {
    vi.useFakeTimers();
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
    fake.state.present = new Set([button.value]);
    fake.state.unusable = new Set();
    fake.state.signIn = false;
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.awaitReply = undefined;
    fake.state.executeReply = undefined;
    fake.state.switchReply = { ok: true };
    fake.state.chosen = { ok: true, click: "entry" };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
  });
  const button = { by: "text" as const, value: "Sign in with a passkey" };
  const other = { by: "text" as const, value: "Sign in with another profile" };
  const home = [{ target: target("logout") }];
  const homePage = {
    ok: true,
    observation: {
      version: 1,
      origin,
      path: "/home",
      language: "en",
      complete: true,
      candidates: [{ id: "c1", role: "button", target: target("logout"), label: "Sign out" }],
    },
  };
  const chooser: LoginChooserRecipe = {
    version: 1,
    id: "gen-synthetic-chooser",
    revision: 1,
    origin,
    layout: "1000",
    chooser: {
      path: "/signin",
      other,
      passkey: parseLoginRecipe({
        version: 1,
        id: "gen-synthetic-chooser",
        revision: 1,
        origin,
        layout: "1000",
        pageKind: "sign-in",
        slots: [],
        passkeyOnly: true,
        passkey: { path: "/signin", target: button },
        steps: [{ kind: "click", path: "/signin", target: button, purpose: "submit" }],
        completion: home,
        maxSubmissions: 1,
      }),
    },
  };
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const clicks = () =>
    fake.state.messages.filter((entry) => entry.type === "login.execute") as unknown as {
      list?: Record<string, unknown>;
      operation: { step: { kind: string; target?: { value: string } } };
    }[];
  async function until(check: () => boolean, maxMs = 200_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  const uris = vi.fn<LiveUriMatcher>(async () => ({ ok: true as const, data: uriMatch() }));
  const generation = () => ({
    available: vi.fn<LoginGeneration["available"]>(async () => "sent"),
    generate: vi.fn<LoginGeneration["generate"]>(async () => ({
      outcome: "abstained",
      reason: "ambiguous",
    })),
    generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
    judge: vi.fn<LoginGeneration["judge"]>(async (...args) => {
      args[4]?.();
      return { verdict: "signed-in" };
    }),
    slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
  });
  const onList = (
    held: boolean | { passkey: boolean; discoverable: boolean },
    reports?: LoginReport[],
    password?: "empty",
  ) => {
    const facts = typeof held === "boolean" ? { passkey: held, discoverable: held } : held;
    const service = generation();
    const h = harness(
      { siteDefaults: [], bindings: [] },
      {
        allowedOrigins: [],
        uris,
        username: true,
        custom: [],
        generation: service,
        passkeys: vi.fn(async () => facts),
        ...(password ? { password } : {}),
        ...(reports ? { report: (value: LoginReport) => reports.push(value) } : {}),
      },
    );
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.chooser.mockResolvedValue(chooser);
    h.recipes.starts.mockResolvedValue([{ path: "/signin", steps: [], list: [other] }]);
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: { kind: string; target?: { value: string } } })
        .step;
      if (step.kind !== "click" || step.target?.value !== button.value) return;
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["logout"]);
      fake.state.extracted = { "signed-in": homePage };
    };
    return { ...h, generation: service };
  };
  it("presses the button for an account whose item holds a discoverable passkey", async () => {
    const reports: LoginReport[] = [];
    const h = onList(true, reports);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => status()?.[0]?.["state"] === "authenticated");
    expect(clicks().map((entry) => entry.operation.step.target?.value)).toEqual([button.value]);
    // The list's entry is never clicked, so no list rides on the click.
    expect(clicks()[0]).not.toHaveProperty("list");
    expect(h.fields).not.toHaveBeenCalled();
    expect(status()![0]).toMatchObject({
      recipeId: chooser.id,
      route: "passkey",
      chooser: { click: "passkey" },
    });
    expect(reports.find((entry) => entry.type === "start")).toMatchObject({ click: "passkey" });
  });
  it("clicks the list's entry while the button does not show", async () => {
    const h = onList(true);
    fake.state.present = new Set();
    fake.state.awaitReply = (readiness) =>
      JSON.stringify(readiness).includes(button.value)
        ? { ok: false, reason: "timeout" }
        : undefined;
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => clicks().length > 0);
    expect(clicks()[0]!.operation.step.target?.value).toBe("[account]");
    expect(status()![0]).toMatchObject({ chooser: { click: "entry" } });
  });
  it("clicks the list's entry for an account whose item has no passkey", async () => {
    const h = onList(false);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => clicks().length > 0);
    expect(clicks()[0]!.operation.step.target?.value).toBe("[account]");
    expect(clicks()[0]!.list).toMatchObject({ click: "entry" });
    expect(status()![0]).toMatchObject({ chooser: { click: "entry" } });
    expect(status()![0]).not.toMatchObject({ route: "passkey" });
  });

  it("stops the click on the list when the vault changed after its usernames were read", async () => {
    const reports: LoginReport[] = [];
    const h = onList(false, reports);
    const read = h.fields.getMockImplementation()!;
    const matched = uris.getMockImplementation()!;
    onTestFinished(() => void uris.mockImplementation(matched));
    uris.mockImplementation(async () => ({
      ok: true as const,
      data: uriMatch({ snapshotId: h.snapshot.current }),
    }));
    h.fields.mockImplementation(async (request) => {
      const value = await read(request);
      // The sync ends once the usernames are read for the click.
      if (status()?.[0]?.["state"] === "submit-intent")
        h.snapshot.current = "60000000-0000-4000-8000-000000000002";
      return value;
    });
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => status()?.[0]?.["state"] === "blocked");
    expect(clicks()).toEqual([]);
    expect(reports).toContainEqual(
      expect.objectContaining({ type: "attempt", cause: "vault-replaced" }),
    );
  });

  // Wise's form behind "Log in to another account" (2026-12-25), on the list's own path.
  describe("on the form after another account, which shows a passkey button", () => {
    const form = (known: boolean, revision: number) =>
      parseLoginRecipe({
        version: 1,
        id: chooser.id,
        revision,
        origin,
        layout: "1000",
        pageKind: "sign-in",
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
        completion: home,
        maxSubmissions: 1,
        ...(known ? { handlers: [{ kind: "passkey", path: "/signin", target: button }] } : {}),
      });
    const listed = (revision: number, afterOther?: ReturnType<typeof form>) =>
      ({
        ...chooser,
        revision,
        chooser: { path: "/signin", other, ...(afterOther ? { afterOther } : {}) },
      }) satisfies LoginChooserRecipe;
    const steps = () =>
      clicks().map((entry) => entry.operation.step.target?.value ?? entry.operation.step.kind);
    const onOther = (then: () => void) => {
      fake.state.onExecute = async (message) => {
        const { step } = message["operation"] as { step: { target?: { value: string } } };
        if (step.target?.value === other.value) then();
        if (step.target?.value !== button.value) return;
        fake.state.signIn = false;
        fake.state.observedPath = "/home";
        fake.state.present = new Set(["logout"]);
        fake.state.extracted = { "signed-in": homePage };
      };
    };
    const showForm = () => {
      fake.state.present = new Set(["email", "password", "login", button.value]);
      const page = {
        ok: true,
        observation: {
          ...homePage.observation,
          path: "/signin",
          candidates: [
            { id: "c1", role: "text", target: target("email"), label: "Email" },
            { id: "c2", role: "password", target: target("password"), label: "Password" },
            { id: "c3", role: "button", target: target("login"), label: "Log in" },
            { id: "c4", role: "button", target: button, label: button.value },
          ],
        },
      };
      fake.state.signIn = true;
      fake.state.extracted = { login: page, "signed-in": page };
    };
    it.each([
      ["the recipe has the form without the button", listed(1, form(false, 1)), 0, 1],
      ["the form is generated in this login", listed(1), 1, 1],
      ["the recipe knows the button", listed(1, form(true, 1)), 0, 0],
    ] as const)("presses it before the password when %s", async (_name, stored, made, judged) => {
      const h = onList(true);
      fake.state.present = new Set();
      fake.state.chosen = { ok: true, click: "other" };
      h.recipes.chooser.mockResolvedValue(stored);
      const service = h.generation;
      service.generate.mockResolvedValue({ outcome: "recipe", recipe: listed(2, form(false, 2)) });
      service.judge.mockImplementation(async (_id, revision) => ({
        verdict: "challenge",
        recipe: listed(revision + 1, form(true, revision + 1)),
      }));
      onOther(showForm);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => steps().length > 1);
      expect(steps()).toEqual([other.value, button.value]);
      expect(service.generate).toHaveBeenCalledTimes(made);
      const sent = service.judge.mock.calls.filter((call) => call[7] === true);
      expect(sent.map((call) => call[5])).toEqual(judged ? ["1000:other"] : []);
      expect(status()![0]).toMatchObject({
        chooser: { click: "other" },
        stopAt: 2,
        handlers: [{ index: 0, start: 1 }],
      });
    });

    it("types the password for a passkey the page cannot name, whose account was not sent", async () => {
      const h = onList({ passkey: true, discoverable: false });
      fake.state.present = new Set();
      fake.state.chosen = { ok: true, click: "other" };
      h.recipes.chooser.mockResolvedValue(listed(1, form(true, 1)));
      // The form draws its button first, once the list is gone.
      fake.state.awaitReply = (readiness) =>
        readiness.accounts ? { ok: !steps().length } : { ok: fake.state.present!.has("email") };
      onOther(() => {
        fake.state.present = new Set([button.value]);
      });
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => steps().length > 0);
      await vi.advanceTimersByTimeAsync(3000);
      expect(steps()).toEqual([other.value]);
      showForm();
      await until(() => steps().includes("login"));
      expect(steps()).toEqual([other.value, "fill", "login"]);
      expect(h.generation.judge.mock.calls.filter((call) => call[7] === true)).toEqual([]);
    });
    it("leaves the same button beside the list alone until the form shows", async () => {
      const h = onList({ passkey: true, discoverable: true });
      fake.state.present = new Set();
      fake.state.chosen = { ok: true, click: "other" };
      h.recipes.chooser.mockResolvedValue(listed(1, form(true, 1)));
      // The list and its button stay for a while after the click.
      fake.state.awaitReply = (readiness) =>
        fake.state.present!.has("email") || readiness.accounts
          ? { ok: true }
          : { ok: false, reason: "timeout" };
      onOther(() => {
        fake.state.present = new Set([button.value]);
      });
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => steps().length > 0);
      await vi.advanceTimersByTimeAsync(3000);
      expect(steps()).toEqual([other.value]);
      showForm();
      await until(() => steps().length > 1);
      expect(steps()).toEqual([other.value, button.value]);
      expect(status()![0]).toMatchObject({ stopAt: 2, handlers: [{ index: 0, start: 1 }] });
    });

    // ADR 0036 amendment of 2026-12-30: the form asks for the identifier alone first.
    describe("for an item without a password", () => {
      const first = (known: boolean, revision: number) =>
        parseLoginRecipe({
          ...form(known, revision),
          steps: [
            {
              kind: "fill",
              path: "/signin",
              fields: [{ slot: "username", target: target("email") }],
            },
            { kind: "click", path: "/signin", target: target("next"), purpose: "advance" },
            {
              kind: "fill",
              path: "/password",
              fields: [{ slot: "password", target: target("password") }],
            },
            { kind: "click", path: "/password", target: target("login"), purpose: "submit" },
          ],
          maxSubmissions: 2,
        });
      const open = async (known: boolean, discoverable: boolean) => {
        const h = onList({ passkey: true, discoverable }, undefined, "empty");
        fake.state.present = new Set();
        fake.state.chosen = { ok: true, click: "other" };
        h.recipes.chooser.mockResolvedValue(listed(1, first(known, 1)));
        h.generation.judge.mockImplementation(async (_id, revision) => ({
          verdict: "challenge",
          recipe: listed(revision + 1, first(true, revision + 1)),
        }));
        onOther(() => {
          showForm();
          fake.state.present = new Set(["email", "next", button.value]);
        });
        const press = fake.state.onExecute!;
        fake.state.onExecute = async (message, tabId) => {
          const { step } = message["operation"] as { step: { target?: { value: string } } };
          if (step.target?.value === "next") {
            fake.state.observedPath = "/password";
            fake.state.present = new Set(["password", "login"]);
          }
          await press(message, tabId);
        };
        expect(await h.hello()).toEqual({ ok: true });
        await until(() =>
          ["authenticated", "watching", "blocked"].includes(status()?.[0]?.["state"] as string),
        );
        return h.generation.judge.mock.calls.filter((call) => call[7] === true).length;
      };

      it.each([
        ["the recipe knows", true, 0],
        ["it learns", false, 1],
      ] as const)("presses a button %s before the identifier", async (_name, known, judged) => {
        expect(await open(known, true)).toBe(judged);
        expect(steps()).toEqual([other.value, button.value]);
        expect(status()![0]).toMatchObject({
          state: "authenticated",
          chooser: { click: "other" },
          stopAt: 2,
          pressedInstead: true,
          handlers: [{ index: 0, start: 1 }],
        });
      });

      it("sends the account first for a passkey the page cannot name", async () => {
        await open(true, false);
        expect(steps()).toEqual([other.value, "fill", "next"]);
        expect(status()![0]).toMatchObject({ state: "watching", outcome: "challenge", stopAt: 3 });
      });
    });
  });
});
