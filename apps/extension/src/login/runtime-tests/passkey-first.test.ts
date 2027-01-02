import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { laterStartSteps, parseLoginRecipe } from "@pateat/contracts";
import type { ConditionalDecision } from "../../passkeys/runtime";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
import { laterReadiness } from "../wire";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
type JudgeAnswer = Awaited<ReturnType<LoginGeneration["judge"]>>;
const { origin, connectionId, itemId, target, recipe, harness, startsOf } =
  createRuntimeTestHarness(fake);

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
  const until = async (check: () => boolean, maxMs = 60_000) => {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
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

    it("learns one that cannot be pressed yet, and types the password", async () => {
      vi.useFakeTimers();
      shows();
      fake.state.disabled = new Set([start.value]);
      const generation = service({ verdict: "challenge", recipe: withStart });
      const h = harness({}, { ...holds(true, true), generation });
      h.recipes.recipe.mockResolvedValue(unlearned as typeof recipe);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      expect(executed().map((step) => step.kind)).toEqual(["fill", "click"]);
      expect(clicks(start.value)).toBe(0);
      expect(asked(generation)).toBe(1);
      expect(status()![0]).toMatchObject({ stopJudged: true, handlers: [] });
      expect(status()![0]).not.toHaveProperty("stopAt");
    });

    it("learns one that the identifier enables, and presses it before the password", async () => {
      vi.useFakeTimers();
      const steps = [
        { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("email") }] },
        { kind: "click", path: "/signin", target: target("next"), purpose: "advance" },
        {
          kind: "fill",
          path: "/password",
          fields: [{ slot: "password", target: target("password") }],
        },
        { kind: "click", path: "/password", target: target("login"), purpose: "submit" },
      ];
      const split = { slots: ["username", "password"], steps, maxSubmissions: 2 };
      shows();
      fake.state.present = new Set(["email", "next", start.value]);
      fake.state.disabled = new Set([start.value]);
      const press = fake.state.onExecute!;
      fake.state.onExecute = async (message, tabId) => {
        const { kind } = (message["operation"] as { step: { kind: string } }).step;
        if (kind === "fill") fake.state.disabled = new Set();
        await press(message, tabId);
      };
      const generation = service({
        verdict: "challenge",
        recipe: parseLoginRecipe({ ...withStart, ...split }),
      });
      const h = harness({}, { username: true, ...holds(true, true), generation });
      h.recipes.recipe.mockResolvedValue(parseLoginRecipe({ ...unlearned, ...split }));
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks(start.value) + clicks("next") > 0);
      expect(executed().map((step) => step.kind)).toEqual(["fill", "click"]);
      expect(clicks(start.value)).toBe(1);
      expect(asked(generation)).toBe(1);
      expect(status()![0]).toMatchObject({ stopAt: 2, pressedInstead: true });
    });
  });

  // ADR 0036 amendment of 2026-12-30: the pages follow Yu ID's of issue #2557.
  describe("before the identifier of an item without a password", () => {
    const start = { by: "text" as const, value: "Sign in with a passkey" };
    const identifierFirst = parseLoginRecipe({
      ...unlearned,
      slots: ["username", "password"],
      steps: [
        { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("email") }] },
        { kind: "click", path: "/signin", target: target("next"), purpose: "advance" },
        {
          kind: "fill",
          path: "/password",
          fields: [{ slot: "password", target: target("password") }],
        },
        { kind: "click", path: "/password", target: target("login"), purpose: "submit" },
      ],
      completion: home,
      maxSubmissions: 2,
    });
    const known = parseLoginRecipe({
      ...identifierFirst,
      revision: identifierFirst.revision + 1,
      handlers: [{ kind: "passkey", path: "/signin", target: start }],
    });
    const email = { id: "c1", role: "email", target: target("email"), label: "ID" };
    const password = { id: "c1", role: "password", target: target("password"), label: "Password" };
    /** The page's button shows on these paths; pressing it signs in. */
    const run = async (
      recipeOf: typeof known,
      answer: JudgeAnswer,
      { on, discoverable = true }: { on: string[]; discoverable?: boolean },
      prepare?: (h: ReturnType<typeof harness>, generation: ReturnType<typeof service>) => void,
      live: Parameters<typeof harness>[1] = {},
    ) => {
      vi.useFakeTimers();
      const shown = (path: string) => (on.includes(path) ? [button("c3", start)] : []);
      fake.state.present = new Set(["email", "next", ...shown("/signin").map((b) => b.label)]);
      fake.state.extracted = { "signed-in": observation("/signin", [email, ...shown("/signin")]) };
      onClick({
        next: {
          path: "/password",
          present: ["password", "login", ...shown("/password").map((b) => b.label)],
          extracted: observation("/password", [password, ...shown("/password")]),
        },
        [start.value]: toHome,
      });
      const generation = service(answer);
      const h = harness(
        {},
        { username: true, password: "empty", ...holds(true, discoverable), generation, ...live },
      );
      h.recipes.recipe.mockResolvedValue(recipeOf);
      prepare?.(h, generation);
      expect(await h.hello()).toEqual({ ok: true });
      return generation;
    };
    const ended = () =>
      until(() => ["watching", "authenticated"].includes(status()?.[0]?.["state"] as string));

    it.each([
      ["presses a button the recipe knows", known, 0],
      ["learns one and presses it", identifierFirst, 1],
    ] as const)("%s, and types nothing", async (_name, recipeOf, calls) => {
      const generation = await run(
        recipeOf,
        { verdict: "challenge", recipe: known },
        { on: ["/signin"] },
      );
      await ended();
      expect(executed().map((step) => step.kind)).toEqual(["click"]);
      expect(clicks(start.value)).toBe(1);
      expect(asked(generation)).toBe(calls);
      expect(status()![0]).toMatchObject({
        state: "authenticated",
        stopAt: 1,
        pressedInstead: true,
        handlers: [{ index: 0, start: 0 }],
      });
    });

    it.each([
      ["no page shows a button", [], 1, { stopJudged: true }],
      ["only the password page shows one", ["/password"], 1, { stopJudged: true }],
      [
        "neither page teaches the one it shows",
        ["/signin", "/password"],
        2,
        { judgedBeforeStop: true, stopJudged: true },
      ],
    ] as const)(
      "types the identifier and judges the stop's page once when %s",
      async (_name, on, calls, record) => {
        const generation = await run(identifierFirst, { verdict: "unclear" }, { on: [...on] });
        await ended();
        expect(executed().map((step) => step.kind)).toEqual(["fill", "click"]);
        expect(asked(generation)).toBe(calls);
        expect(status()![0]).toMatchObject({ outcome: "challenge", stopAt: 2, ...record });
        expect("judgedBeforeStop" in status()![0]!).toBe("judgedBeforeStop" in record);
      },
    );

    it("types the identifier first for a passkey that is not discoverable", async () => {
      const generation = await run(
        known,
        { verdict: "unclear" },
        { on: ["/signin"], discoverable: false },
      );
      await ended();
      expect(executed().map((step) => step.kind)).toEqual(["fill", "click"]);
      expect(asked(generation)).toBe(1);
    });

    it("presses a button that is disabled until the identifier is typed", async () => {
      fake.state.disabled = new Set([start.value]);
      const go = run(known, { verdict: "unclear" }, { on: ["/signin"] });
      const press = fake.state.onExecute;
      fake.state.onExecute = async (message, tabId) => {
        const { kind } = (message["operation"] as { step: { kind: string } }).step;
        if (kind === "fill") fake.state.disabled = new Set();
        await press?.(message, tabId);
      };
      await go;
      await ended();
      expect(executed().map((step) => step.kind)).toEqual(["fill", "click"]);
      expect(clicks(start.value)).toBe(1);
      expect(status()![0]).toMatchObject({ state: "authenticated", stopAt: 2 });
    });

    it("learns a button that is disabled until the identifier is typed, and presses it then", async () => {
      fake.state.disabled = new Set([start.value]);
      fake.state.awaitReply = (readiness) => {
        const { targets, require } = readiness as unknown as {
          targets: { value: string }[];
          require: string;
        };
        return require === "clickable" &&
          targets.some(({ value }) => fake.state.disabled.has(value))
          ? { ok: false, reason: "timeout", miss: "not-clickable" }
          : undefined;
      };
      onTestFinished(() => void (fake.state.awaitReply = undefined));
      const go = run(identifierFirst, { verdict: "challenge", recipe: known }, { on: ["/signin"] });
      const press = fake.state.onExecute;
      fake.state.onExecute = async (message, tabId) => {
        const { kind } = (message["operation"] as { step: { kind: string } }).step;
        if (kind === "fill") fake.state.disabled = new Set();
        await press?.(message, tabId);
      };
      await go;
      await until(() =>
        ["watching", "authenticated", "blocked"].includes(status()?.[0]?.["state"] as string),
      );
      expect(status()![0]).toMatchObject({ state: "authenticated", stopAt: 2 });
      expect(executed().map((step) => step.kind)).toEqual(["fill", "click"]);
      expect(clicks(start.value)).toBe(1);
    });

    it("goes on with the identifier when the button stays disabled", async () => {
      fake.state.disabled = new Set([start.value]);
      const generation = await run(known, { verdict: "unclear" }, { on: ["/signin"] });
      await ended();
      expect(executed().map((step) => step.kind)).toEqual(["fill", "click"]);
      expect(clicks(start.value)).toBe(0);
      expect(asked(generation)).toBe(1);
      expect(status()![0]).toMatchObject({ outcome: "challenge", stopAt: 2, stopJudged: true });
      expect(status()![0]).not.toHaveProperty("pressedInstead");
    });

    it("presses it at a later step the login starts at", async () => {
      const entered = (recipeOf: typeof known) =>
        parseLoginRecipe({
          ...recipeOf,
          steps: [
            { kind: "click", path: "/welcome", target: target("begin"), purpose: "advance" },
            ...recipeOf.steps,
          ],
          maxSubmissions: 3,
        });
      const used = entered(known);
      const generation = await run(used, { verdict: "unclear" }, { on: ["/signin"] }, (h) => {
        h.recipes.recipe.mockResolvedValue(undefined);
        h.recipes.starts.mockResolvedValue([
          {
            path: "/welcome",
            steps: [used.steps[0]!],
            later: laterStartSteps(used).map(laterReadiness),
          },
        ]);
        Object.assign(h.recipes, { later: vi.fn(async () => [used]) });
      });
      await ended();
      expect(executed().map((step) => step.kind)).toEqual(["click"]);
      expect(clicks(start.value)).toBe(1);
      expect(asked(generation)).toBe(0);
      expect(status()![0]).toMatchObject({
        state: "authenticated",
        stopAt: 2,
        pressedInstead: true,
        handlers: [{ index: 0, start: 1 }],
      });
    });

    describe("after the press", () => {
      const { completion: _marker, ...markerless } = known;
      let harnessed: ReturnType<typeof harness>;
      /** Pateat answers the passkey request of the press; the page then does `then`. */
      const answered = async (
        then: () => void,
        recipeOf = known,
        report: (entry: LoginReport) => void = () => undefined,
      ) => {
        let h!: ReturnType<typeof harness>;
        const go = run(
          recipeOf,
          { verdict: "signed-in" },
          { on: ["/signin"] },
          (made) => (h = harnessed = made),
          { report },
        );
        fake.state.onExecute = async () => {
          h.login.passkeyRequested(1, origin);
          await vi.advanceTimersByTimeAsync(1);
          h.login.passkeyAnswered(1, origin, "login.example", { connectionId, itemId });
          then();
        };
        await go;
      };

      it("reads the page after the passkey's answer as after any credential", async () => {
        await answered(() => {
          fake.state.observedPath = "/home";
          fake.state.present = new Set(["logout"]);
          fake.state.extracted = { "signed-in": homePage };
        }, parseLoginRecipe(markerless));
        await ended();
        expect(status()![0]).toMatchObject({ state: "authenticated", pressedInstead: true });
      });

      it("waits for the site on a start page that stays after the answer, typing nothing", async () => {
        // The button goes, so only the identifier's form is left.
        await answered(() => void fake.state.present!.delete(start.value));
        await until(() => status()?.[0]?.["outcome"] === "unknown-submit");
        await vi.advanceTimersByTimeAsync(10_000);
        expect(executed().map((step) => step.kind)).toEqual(["click"]);
        expect(status()![0]).toMatchObject({ outcome: "unknown-submit", stopAt: 1 });
      });

      describe("when the button still shows after the answer", () => {
        const waited = () => (answeredAt ? Date.now() - answeredAt : 0);
        let answeredAt = 0;
        const plain = {
          password: false,
          code: false,
          captcha: false,
          invalid: false,
          alert: false,
        };
        const reports: LoginReport[] = [];
        const stays = (then: () => void = () => undefined) => {
          reports.length = 0;
          answeredAt = 0;
          return answered(
            () => {
              answeredAt = Date.now();
              fake.state.signs = plain;
              then();
            },
            known,
            (entry) => reports.push(entry),
          );
        };

        it("leaves the page to the person fifteen seconds after it", async () => {
          await stays();
          await until(() => status()?.[0]?.["state"] === "watching");
          expect(waited()).toBeGreaterThanOrEqual(15_000);
          expect(waited()).toBeLessThan(17_000);
          expect(executed().map((step) => step.kind)).toEqual(["click"]);
          expect(status()![0]).toMatchObject({
            outcome: "challenge",
            passkeyRefused: true,
            stopAt: 1,
          });
          expect(reports.findLast((entry) => entry.type === "attempt")).toMatchObject({
            reason: "sign-in-shown",
          });
        });

        it.each([
          ["is disabled, as while the site checks it", () => fake.state.disabled.add(start.value)],
          ["is beside a dialog that opened", () => void (fake.state.modal = true)],
          [
            "is beside an unsolved CAPTCHA",
            () => void (fake.state.signs = { ...plain, captcha: true, captchaUnsolved: true }),
          ],
          ["is on a page still loading", () => void (fake.state.loaded = false)],
        ])("goes on waiting while it %s", async (_name, then) => {
          onTestFinished(() => {
            fake.state.loaded = true;
            fake.state.modal = false;
          });
          await stays(then);
          await until(() => waited() >= 50_000);
          expect(status()![0]).toMatchObject({ state: "awaiting-result" });
          expect(clicks(start.value)).toBe(1);
        });

        it.each([
          [
            "prompted for a passkey again",
            () => harnessed.login.passkeyAsked(1, origin, true, "synthetic-document"),
          ],
          ["opened a tab", () => fake.browser.tabs.onCreated.emit({ id: 2, openerTabId: 1 })],
        ])("goes on waiting once the page %s", async (_name, then) => {
          await stays();
          await until(() => waited() >= 5000);
          then();
          await until(() => waited() >= 50_000);
          expect(status()![0]).toMatchObject({ state: "awaiting-result" });
        });

        it("presses nothing on the page loaded again after it", async () => {
          await stays();
          await until(() => status()?.[0]?.["state"] === "watching");
          fake.state.onExecute = undefined;
          void harnessed.hello({ documentId: "reloaded" });
          await until(() => waited() >= 40_000);
          expect(clicks(start.value)).toBe(1);
          expect(clicks("next")).toBe(0);
        });

        it("presses nothing on the page loaded again after the two minutes either", async () => {
          await stays(() => fake.state.disabled.add(start.value));
          await until(() => status()?.[0]?.["state"] === "watching", 130_000);
          expect(waited()).toBeGreaterThanOrEqual(100_000);
          expect(status()![0]).toMatchObject({ outcome: "challenge", passkeyRefused: true });
          fake.state.onExecute = undefined;
          fake.state.disabled.delete(start.value);
          const endedAt = waited();
          void harnessed.hello({ documentId: "reloaded" });
          await until(() => waited() >= endedAt + 20_000);
          expect(clicks(start.value)).toBe(1);
          expect(clicks("next")).toBe(0);
        });

        it("presses nothing once the site answered with its start page again", async () => {
          await stays();
          await until(() => waited() >= 3000);
          fake.state.onExecute = undefined;
          void harnessed.hello({ documentId: "refused" });
          await until(() => status()?.[0]?.["state"] === "watching");
          expect(status()![0]).toMatchObject({ outcome: "challenge", passkeyRefused: true });
          void harnessed.hello({ documentId: "reloaded" });
          await until(() => waited() >= 40_000);
          expect(clicks(start.value)).toBe(1);
          expect(clicks("next")).toBe(0);
        });

        it("still ends after a request for the form's autofill alone", async () => {
          await stays();
          await until(() => waited() >= 5000);
          harnessed.login.passkeyAsked(1, origin, false, "synthetic-document");
          await until(() => status()?.[0]?.["state"] === "watching");
          expect(waited()).toBeLessThan(17_000);
        });

        it("signs in where the site takes longer than that, its button disabled", async () => {
          await stays(() => fake.state.disabled.add(start.value));
          await until(() => waited() >= 30_000);
          fake.state.observedPath = "/home";
          fake.state.present = new Set(["logout"]);
          fake.state.extracted = { "signed-in": homePage };
          await until(() => status()?.[0]?.["state"] === "authenticated");
          expect(clicks(start.value)).toBe(1);
        });
      });

      it("types nothing on a new start page that shows without an answer", async () => {
        let h!: ReturnType<typeof harness>;
        const go = run(known, { verdict: "unclear" }, { on: ["/signin"] }, (made) => (h = made));
        fake.state.onExecute = undefined;
        await go;
        await until(() => clicks(start.value) === 1);
        await vi.advanceTimersByTimeAsync(2000);
        fake.state.present!.delete(start.value);
        void h.hello({ documentId: "reloaded" }, false);
        await until(() => status()?.[0]?.["state"] === "watching");
        expect(executed().map((step) => step.kind)).toEqual(["click"]);
        expect(status()![0]).toMatchObject({ outcome: "challenge", stopAt: 1 });
      });

      describe("that leads to a code page and back to the start page", () => {
        const code = parseLoginRecipe({
          ...known,
          handlers: [
            ...known.handlers!,
            { kind: "totp", path: "/code", field: target("code"), target: target("verify") },
          ],
        });
        const back = async (reports: LoginReport[], conditional = false) => {
          let request: Promise<ConditionalDecision> | undefined;
          let h!: ReturnType<typeof harness>;
          const holdsCode = (made: typeof h) => {
            h = made;
            const original = h.store.handle.getMockImplementation()!;
            h.store.handle.mockImplementation(async () => {
              const response = await original();
              if (response.ok)
                response.catalog.connections[0]!.items[0]!.fields.push({
                  id: "login.totp-code",
                  label: "Verification code",
                  name: null,
                  kind: "otp",
                });
              return response;
            });
          };
          const go = run(code, { verdict: "unclear" }, { on: ["/signin"] }, holdsCode, {
            report: (entry) => reports.push(entry),
          });
          onClick({
            [start.value]: { path: "/code", present: ["code", "verify"] },
            verify: { path: "/signin", present: ["email", "next"] },
          });
          const press = fake.state.onExecute!;
          fake.state.onExecute = async (message, tabId) => {
            await press(message, tabId);
            const { step } = message["operation"] as { step: { target?: { value: string } } };
            if (conditional && step.target?.value === "verify")
              request = h.login.conditionalRequest({
                tabId: 1,
                origin,
                documentId: "synthetic-document",
                signal: new AbortController().signal,
              });
          };
          await go;
          return () => request;
        };
        const last = (reports: LoginReport[]) =>
          reports.findLast((entry) => entry.type === "attempt" && entry.reason !== undefined);

        it("ends at its stop, naming the button and not the missing password", async () => {
          const reports: LoginReport[] = [];
          await back(reports);
          await ended();
          expect(executed().map((step) => step.kind)).toEqual(["click", "fill", "click"]);
          expect(status()![0]).toMatchObject({ outcome: "challenge", stepIndex: 3, stopAt: 3 });
          expect(last(reports)).toMatchObject({ state: "watching", reason: "passkey-button" });
        });

        it("names it too when the form stays after the page's own request is answered", async () => {
          const reports: LoginReport[] = [];
          const request = await back(reports, true);
          await until(() => request() !== undefined);
          let decided: ConditionalDecision | undefined;
          void request()!.then((value) => (decided = value));
          await until(() => decided !== undefined);
          expect(decided).toMatchObject({ kind: "answer", item: { connectionId, itemId } });
          (decided as Extract<ConditionalDecision, { kind: "answer" }>).answered(true);
          await ended();
          expect(executed().map((step) => step.kind)).toEqual(["click", "fill", "click"]);
          expect(status()![0]).toMatchObject({ outcome: "challenge", stepIndex: 3, stopAt: 3 });
          expect(last(reports)).toMatchObject({ state: "watching", reason: "passkey-button" });
        });
      });

      it("does not say the password is missing when the page after it is unclear", async () => {
        const reports: LoginReport[] = [];
        const go = run(
          parseLoginRecipe(markerless),
          { verdict: "unclear" },
          { on: ["/signin"] },
          undefined,
          { report: (entry) => reports.push(entry) },
        );
        await go;
        await ended();
        const judged = reports.filter((entry) => entry.type === "judge").at(-1);
        expect(judged).toMatchObject({ verdict: "unclear" });
        expect(judged).not.toHaveProperty("notCompleted");
      });
    });

    describe("when the worker restarts", () => {
      /** Another worker over the same storage, whose tab shows the given page. */
      const restart = async (documentId: string, recipeOf = known) => {
        const query = fake.browser.tabs.query;
        fake.browser.tabs.query = async () => [{ id: 1 }] as never;
        onTestFinished(() => void (fake.browser.tabs.query = query));
        const generation = service({ verdict: "unclear" });
        const h = harness(
          {},
          { username: true, password: "empty", ...holds(true, true), generation },
        );
        h.recipes.recipe.mockResolvedValue(recipeOf);
        fake.state.messages = [];
        void h.hello({ documentId }, false);
        return { h, generation };
      };
      /** The press leaves the login waiting for the passkey's answer. */
      const pressed = async () => {
        const go = run(known, { verdict: "unclear" }, { on: ["/signin"] });
        fake.state.onExecute = undefined;
        await go;
        await until(() => clicks(start.value) === 1);
        await vi.advanceTimersByTimeAsync(2000);
        expect(status()![0]).toMatchObject({ pressedInstead: true, stopAt: 1 });
        expect(["watching", "authenticated"]).not.toContain(status()![0]!["state"]);
      };

      const showHome = () => {
        fake.state.observedPath = "/home";
        fake.state.pageUrl = `${origin}/home`;
        fake.state.present = new Set(["logout"]);
        fake.state.extracted = { "signed-in": homePage };
      };

      it("signs in on the page after the press", async () => {
        await pressed();
        showHome();
        await restart("home");
        await ended();
        expect(status()![0]).toMatchObject({ state: "authenticated", pressedInstead: true });
        expect(executed()).toEqual([]);
      });

      it.each([
        ["the same document", "synthetic-document"],
        ["a new document of the start page", "reloaded"],
      ])("leaves %s to the person, pressing and typing nothing more", async (_name, documentId) => {
        await pressed();
        const { h, generation } = await restart(documentId);
        await ended();
        expect(status()![0]).toMatchObject({
          state: "watching",
          outcome: "challenge",
          pressedInstead: true,
        });
        expect(asked(generation)).toBe(0);
        // The passkey answered there still signs the watched login in on the next page.
        showHome();
        void h.hello({ documentId: "home" }, false);
        await until(() => status()?.[0]?.["state"] === "authenticated");
        expect(executed()).toEqual([]);
      });

      it("asks about the start page no second time, and still judges the stop's", async () => {
        await run(
          identifierFirst,
          { verdict: "unclear" },
          { on: ["/signin", "/password"] },
          (_h, first) => void first.judge.mockReturnValue(new Promise(() => undefined)),
        );
        await until(() => status()?.[0]?.["judgedBeforeStop"] === true);
        expect(executed()).toEqual([]);
        const { generation } = await restart("reloaded", identifierFirst);
        await ended();
        expect(executed().map((step) => step.kind)).toEqual(["fill", "click"]);
        expect(asked(generation)).toBe(1);
        expect(status()![0]).toMatchObject({ judgedBeforeStop: true, stopJudged: true });
      });
    });
  });
});
