import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
type JudgeAnswer = Awaited<ReturnType<LoginGeneration["judge"]>>;
const { origin, target, recipe, harness, startsOf } = createRuntimeTestHarness(fake);

/** ADR 0036 amendment of 2026-12-25; the pages follow login.ibm.com's of 2026-11-12. */
describe("a passkey before the password and before a code", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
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
    fake.state.present = new Set(["password", "login"]);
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
    fake.state.cardHints = undefined;
    fake.state.question = undefined;
  });
  const { completion: _unlearned, ...unlearned } = recipe;
  const home = [{ target: target("logout") }];
  const observation = (path: string, candidates: unknown[]) => ({
    ok: true,
    observation: { version: 1, origin, path, language: "en", complete: true, candidates },
  });
  const homePage = observation("/home", [
    { id: "c1", role: "button", target: target("logout"), label: "Sign out" },
  ]);
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const executed = () =>
    fake.state.messages
      .filter((entry) => entry.type === "login.execute")
      .map(
        (entry) =>
          (
            entry as unknown as {
              operation: { step: { kind: string; target?: { value: string } } };
            }
          ).operation.step,
      );
  const clicks = (value: string) =>
    executed().filter((step) => step.kind === "click" && step.target?.value === value).length;
  const onClick = (
    pages: Record<string, { path: string; present: string[]; extracted?: unknown } | "hang">,
  ) => {
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: { kind: string; target?: { value: string } } })
        .step;
      if (step.kind !== "click" || !step.target) return;
      const next = pages[step.target.value];
      if (next === "hang") return new Promise<void>(() => undefined);
      if (!next) return;
      fake.state.observedPath = next.path;
      fake.state.present = new Set(next.present);
      if (next.extracted) fake.state.extracted = { "signed-in": next.extracted };
    };
  };
  const toHome = { path: "/home", present: ["logout"], extracted: homePage };
  const app = { by: "text" as const, value: "Authenticator App" };
  const key = { by: "text" as const, value: "Windows Security" };
  const button = (id: string, by: typeof app) => ({
    id,
    role: "button",
    target: by,
    label: by.value,
  });
  const factors = parseLoginRecipe({
    ...unlearned,
    completion: home,
    handlers: [{ kind: "authenticator", path: "/two-factor", target: app }],
  });
  const learned = parseLoginRecipe({
    ...factors,
    revision: factors.revision + 1,
    handlers: [...factors.handlers!, { kind: "passkey", path: "/two-factor", target: key }],
  });
  const toFactors = {
    path: "/two-factor",
    present: [app.value, key.value],
    extracted: observation("/two-factor", [button("c1", app), button("c2", key)]),
  };
  const service = (answer: JudgeAnswer) => ({
    available: vi.fn<LoginGeneration["available"]>(async () => true),
    generate: vi.fn<LoginGeneration["generate"]>(),
    generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
    judge: vi.fn<LoginGeneration["judge"]>(async () => answer),
    slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
  });
  const holds = (passkey: boolean, discoverable = false) => ({
    passkeys: vi.fn(async () => ({ passkey, discoverable })),
  });
  const asked = (generation: ReturnType<typeof service>) =>
    generation.judge.mock.calls.filter((call) => call[7] === true).length;
  const until = async (check: () => boolean) => {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > 60_000) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  };

  it("learns the passkey button beside the authenticator app's, and presses it", async () => {
    vi.useFakeTimers();
    onClick({ login: toFactors, [key.value]: toHome });
    const generation = service({ verdict: "challenge", recipe: learned });
    const h = harness({}, { ...holds(true), generation });
    h.recipes.recipe.mockResolvedValue(factors);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => clicks(key.value) === 1);
    expect(asked(generation)).toBe(1);
    expect(clicks(app.value)).toBe(0);
    expect(status()![0]).toMatchObject({ stopJudged: true, handlers: [{ index: 1, start: 2 }] });
    // The password was typed already, so nothing after the handler needs a stop.
    expect(status()![0]).not.toHaveProperty("stopAt");
  });

  it("presses one the recipe knows without asking", async () => {
    vi.useFakeTimers();
    onClick({ login: toFactors, [key.value]: toHome });
    const generation = service({ verdict: "unclear" });
    const h = harness({}, { ...holds(true), generation });
    h.recipes.recipe.mockResolvedValue(learned);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => clicks(key.value) === 1);
    expect(asked(generation)).toBe(0);
    expect(clicks(app.value)).toBe(0);
  });

  it("asks nothing for an item without a passkey", async () => {
    vi.useFakeTimers();
    onClick({ login: toFactors });
    const generation = service({ verdict: "challenge", recipe: learned });
    const h = harness({}, { ...holds(false), generation });
    h.recipes.recipe.mockResolvedValue(factors);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => status()?.[0]?.["state"] === "watching");
    expect(asked(generation)).toBe(0);
    expect(clicks(key.value)).toBe(0);
  });

  it("leaves a passkey that failed to the person, without the authenticator app", async () => {
    vi.useFakeTimers();
    // The site draws its page again after the passkey failed.
    onClick({ login: toFactors, [key.value]: toFactors });
    const h = harness({}, { ...holds(true), generation: service({ verdict: "unclear" }) });
    h.recipes.recipe.mockResolvedValue(learned);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => clicks(key.value) === 1);
    await vi.advanceTimersByTimeAsync(10_000);
    fake.state.pageUrl = "https://login.example/two-factor";
    await h.hello({ documentId: "reloaded" }, false);
    await until(() => status()?.[0]?.["state"] === "watching");
    expect(clicks(key.value)).toBe(1);
    expect(clicks(app.value)).toBe(0);
  });

  describe("beside a button that goes on to the password", () => {
    const choose = { by: "text" as const, value: "Password" };
    const choice = (path: string, passkey: boolean, password = path) =>
      parseLoginRecipe({
        ...unlearned,
        revision: unlearned.revision + (passkey ? 1 : 0),
        steps: [
          { kind: "click", path: "/signin", target: target("next"), purpose: "advance" },
          {
            kind: "fill",
            path: password,
            fields: [{ slot: "password", target: target("password") }],
          },
          { kind: "click", path: password, target: target("login"), purpose: "submit" },
        ],
        completion: home,
        maxSubmissions: 2,
        handlers: [
          { kind: "password", path, target: choose },
          ...(passkey ? [{ kind: "passkey", path, target: key }] : []),
        ],
      });
    const run = async (path: string, known: boolean, password?: string) => {
      vi.useFakeTimers();
      fake.state.present = new Set(["next"]);
      onClick({
        next: {
          path,
          present: [choose.value, key.value],
          extracted: observation(path, [button("c1", choose), button("c2", key)]),
        },
        [choose.value]: { path: password ?? path, present: ["password", "login"] },
        [key.value]: toHome,
        login: toHome,
      });
      const generation = service({ verdict: "challenge", recipe: choice(path, true, password) });
      const h = harness({}, { ...holds(true), generation });
      h.recipes.recipe.mockResolvedValue(choice(path, known, password));
      h.recipes.starts.mockResolvedValue(startsOf([choice(path, known, password).steps[0]!]));
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks(key.value) + clicks(choose.value) > 0);
      return generation;
    };

    it.each([
      ["learns one the recipe lacks", "/how", false, "/password", 1],
      ["presses a known one", "/how", true, "/password", 0],
      ["presses one on the path the password is typed on", "/signin", true, "/signin", 0],
    ] as const)("%s, and types no password", async (_name, path, known, password, calls) => {
      const generation = await run(path, known, password);
      expect(clicks(key.value)).toBe(1);
      expect(clicks(choose.value)).toBe(0);
      expect(asked(generation)).toBe(calls);
      // The login stops after the handler, so the password is never typed.
      expect(status()![0]).toMatchObject({ stopAt: 2 });
    });
  });

  describe("on the start page, whose recipe has no passkey button", () => {
    const start = { by: "text" as const, value: "Sign in with a passkey" };
    const withStart = parseLoginRecipe({
      ...unlearned,
      revision: unlearned.revision + 1,
      handlers: [{ kind: "passkey", path: "/signin", target: start }],
    });
    const shows = () => {
      fake.state.present = new Set(["password", "login", start.value]);
      fake.state.extracted = {
        "signed-in": observation("/signin", [
          { id: "c1", role: "password", target: target("password"), label: "Password" },
          { id: "c2", role: "button", target: target("login"), label: "Sign in" },
          button("c3", start),
        ]),
      };
      onClick({ [start.value]: toHome, login: toHome });
    };

    it("learns it and presses it before anything is typed", async () => {
      vi.useFakeTimers();
      shows();
      const generation = service({ verdict: "challenge", recipe: withStart });
      const h = harness({}, { ...holds(true, true), generation });
      h.recipes.recipe.mockResolvedValue(unlearned as typeof recipe);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks(start.value) === 1);
      expect(asked(generation)).toBe(1);
      expect(executed().map((step) => step.kind)).toEqual(["click"]);
      expect(status()![0]).toMatchObject({ stopAt: 1, handlers: [{ index: 0, start: 0 }] });
    });

    it.each([
      ["the passkey is not discoverable and the account not sent", { discoverable: false }],
      ["the button cannot be pressed yet", { discoverable: true, disabled: true }],
    ] as const)("types the password when %s", async (_name, given) => {
      vi.useFakeTimers();
      shows();
      if ("disabled" in given) fake.state.disabled = new Set([start.value]);
      const generation = service({ verdict: "unclear" });
      const h = harness({}, { ...holds(true, given.discoverable), generation });
      h.recipes.recipe.mockResolvedValue(withStart);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      expect(clicks(start.value)).toBe(0);
      expect(asked(generation)).toBe(0);
    });
  });
});
