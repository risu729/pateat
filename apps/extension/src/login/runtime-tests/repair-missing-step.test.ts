import { describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginStep } from "@pateat/contracts";
import type { LoginPauses } from "../pause";
import type { LoginGeneration } from "../runtime/deps";
import { RemoteReadError, type PageUsernameSource } from "../vault";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { missingStepFixture } = await import("./repair-missing-step-fixture");
const {
  origin,
  connectionId,
  itemId,
  otherItemId,
  target,
  savedBinding,
  uriMatch,
  setPause,
  id,
  bare,
  button,
  idSteps,
  passwordSteps,
  layoutOf,
  japanese,
  page,
  idPage,
  passwordPage,
  status,
  executed,
  waits,
  start,
  repairs,
  sentNothing,
  site,
  ended,
  personStep,
  english,
  harness,
} = missingStepFixture(fake);
type Harness = ReturnType<typeof harness>;

describe("a page whose first step matches and whose later element is missing (ADR 0041, #2333)", () => {
  it("repairs a start page in another language and goes on with its button", async () => {
    fake.state.extracted = idPage;
    site();
    const layouts = [japanese];
    // The service's answers: a layout of the English start page, then that layout continued.
    const answer = (revision: number, steps: LoginStep[]) => {
      const next = layoutOf("2000", revision, steps);
      layouts.splice(0, layouts.length, { ...japanese, revision }, next);
      return { outcome: "recipe" as const, recipe: next };
    };
    const { h, reports, generation } = start(layouts, async (request) =>
      request.repair
        ? answer(4, idSteps("Continue"))
        : answer(5, [...idSteps("Continue"), ...passwordSteps("Sign in")]),
    );
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 10_000,
    });
    // The input is filled once, and the English button is pressed in the same login.
    expect(executed()).toEqual(["fill:email", "click:Continue", "fill:password", "click:Sign in"]);
    expect(generation.generate).toHaveBeenCalledTimes(2);
    expect(generation.generate.mock.calls[0]![0]).toMatchObject({
      observation: idPage.login.observation,
      repair: { recipeId: id, revision: 3 },
    });
    expect(generation.generate.mock.calls[0]![0].repair).toEqual({ recipeId: id, revision: 3 });
    expect(generation.generate.mock.calls[1]![0]).toMatchObject({
      base: { recipeId: id, revision: 4 },
      branch: "2000",
    });
    expect(repairs(reports)).toEqual(["due:"]);
    expect(reports).toContainEqual(
      expect.objectContaining({
        type: "attempt",
        branch: "2000",
        layoutFrom: "1000",
        stepIndex: 1,
      }),
    );
    // The running login goes on by itself: its page is not asked to announce again.
    expect(fake.state.reconnects).toEqual([]);
  }, 20_000);

  it("ends as before, after one request, when the model abstains", async () => {
    fake.state.extracted = idPage;
    const { h, reports, generation } = start([japanese]);
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(executed()).toEqual(["fill:email"]);
    expect(generation.generate).toHaveBeenCalledOnce();
    // Each of the three tries looks again; the document is sent once.
    expect(repairs(reports)).toEqual(["due:", "skipped:repeat", "skipped:repeat"]);
    expect(reports).toContainEqual(
      expect.objectContaining({ type: "attempt", outcome: "retry-limit", unsubmitted: true }),
    );
    expect(fake.state.storage["repairs"]).toMatchObject({
      recipes: [{ recipeId: id, revision: 3, held: expect.any(Number) }],
    });
  });

  it("does not ask the login's page to announce again when the settings changed", async () => {
    fake.state.extracted = idPage;
    const usernames = vi.fn<PageUsernameSource>(async () => {
      // Read to hide them from the page, while something unrelated is saved.
      h.settings.settings.excludedSites = [{ hostname: "other.example", includeSubdomains: false }];
      throw new RemoteReadError(false);
    });
    const { h, reports, generation } = start([japanese], undefined, {}, { usernames });
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(usernames).toHaveBeenCalled();
    expect(reports).toContainEqual(expect.objectContaining({ reason: "username-unread" }));
    expect(generation.generate).not.toHaveBeenCalled();
    expect(fake.state.reconnects).toEqual([]);
  });

  it("ends as before when the answer types into another element", async () => {
    // Its steps before the button are not the login's own, so it waits for the next login.
    fake.state.extracted = idPage;
    const layouts = [japanese];
    const other = layoutOf("2000", 4, [
      {
        kind: "fill",
        path: "/signin/id",
        fields: [{ slot: "username", target: target("mail") }],
        effect: "prepare",
      },
      idSteps("Continue")[1]!,
    ]);
    const { h, generation } = start(layouts, async () => {
      layouts.push(other);
      return { outcome: "recipe", recipe: other };
    });
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(executed()).toEqual(["fill:email"]);
    expect(generation.generate).toHaveBeenCalledOnce();
  });

  it("sends a later page's missing button from that page's first step and presses the new one", async () => {
    // The start page is in the recipe's language, the password page is not.
    fake.state.present = new Set(["email", "続ける"]);
    site();
    const run = fake.state.onExecute!;
    const layouts = [japanese];
    const { h, generation } = start(layouts, async () => {
      const next = layoutOf("2000", 4, [...idSteps("続ける"), ...passwordSteps("Sign in")]);
      layouts.splice(0, layouts.length, { ...japanese, revision: 4 }, next);
      return { outcome: "recipe", recipe: next };
    });
    // The password page loads as the login's next document.
    fake.state.onExecute = async (message, tabId) => {
      await run(message, tabId);
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind !== "click" || step.purpose !== "advance") return;
      fake.state.gone.add("synthetic-document");
      setTimeout(() => void h.hello({ documentId: "password-page" }, false), 0);
    };
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 10_000,
    });
    expect(executed()).toEqual(["fill:email", "click:続ける", "fill:password", "click:Sign in"]);
    expect(generation.generate).toHaveBeenCalledOnce();
    expect(generation.generate.mock.calls[0]![0]).toMatchObject({
      observation: passwordPage.login.observation,
      repair: { recipeId: id, revision: 3, layout: "1000", step: 2 },
    });
  }, 20_000);

  it.each<[string, string[], string, () => void]>([
    [
      "a button that shows but is disabled",
      [],
      "not-clickable",
      () => {
        fake.state.present = new Set(["email", "続ける"]);
        fake.state.disabled = new Set(["続ける"]);
      },
    ],
    [
      "an unsolved CAPTCHA",
      ["skipped:captcha", "skipped:captcha", "skipped:captcha"],
      "missing",
      () => {
        fake.state.signs = {
          password: false,
          code: false,
          captcha: true,
          captchaUnsolved: true,
          invalid: false,
          alert: false,
        };
      },
    ],
    [
      "a page that no longer shows the input the login filled",
      ["skipped:fields-gone", "skipped:fields-gone", "skipped:fields-gone"],
      "missing",
      () => {
        fake.state.onExecute = async () => {
          fake.state.present = new Set(["password", "Sign in"]);
        };
      },
    ],
  ])("sends nothing for %s", async (_, logged, miss, arrange) => {
    fake.state.extracted = idPage;
    const { h, reports, generation } = start([japanese]);
    arrange();
    waits(miss);
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(executed()).toEqual(["fill:email"]);
    expect(generation.generate).not.toHaveBeenCalled();
    expect(repairs(reports)).toEqual(logged);
  });

  it.each<[string, string, (h: Harness) => unknown]>([
    ["the person pressed and the page is still sending", "person-step", personStep],
    [
      "the page shows its password form",
      "fields-changed",
      () => (fake.state.present = new Set(["password", "Continue"])),
    ],
    ["the person edited the input", "fields-changed", () => fake.state.edited.add("email")],
    [
      "the page moved to another path in place",
      "fields-changed",
      () => (fake.state.observedPath = "/signin/other"),
    ],
  ])("does not press the new button when meanwhile %s", async (_, reason, meanwhile) => {
    fake.state.extracted = idPage;
    const layouts = [japanese];
    const { h, reports, generation } = start(
      layouts,
      english(layouts, () => meanwhile(h)),
    );
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(executed()).toEqual(["fill:email"]);
    expect(generation.generate).toHaveBeenCalledOnce();
    // The later tries find the layout in the cache and leave its button too.
    expect(repairs(reports)).toEqual([
      "due:",
      `skipped:${reason}`,
      "skipped:repeat",
      "skipped:repeat",
    ]);
    expect(reports).toContainEqual(
      expect.objectContaining({ type: "attempt", outcome: "retry-limit", unsubmitted: true }),
    );
  });

  it("does not press the new button on a later try either once the person pressed", async () => {
    fake.state.extracted = idPage;
    const layouts = [japanese];
    const { h, reports } = start(
      layouts,
      english(layouts, async () => {
        await personStep(h);
        // The page hides its button while it sends, then shows it again.
        fake.state.present = new Set(["email"]);
      }),
    );
    const reply = fake.state.awaitReply!;
    let tries = 0;
    fake.state.awaitReply = (readiness) => {
      if (JSON.stringify(readiness).includes("続ける") && ++tries === 2)
        fake.state.present = new Set(["email", "Continue"]);
      return reply(readiness);
    };
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(tries).toBe(3);
    expect(executed()).toEqual(["fill:email"]);
    expect(repairs(reports)).toContain("skipped:person-step");
  });

  it("does not press the new button when the input is edited after the switch to it", async () => {
    fake.state.extracted = idPage;
    const layouts = [japanese];
    const { h, reports } = start(
      layouts,
      english(layouts, () => undefined),
    );
    const reply = fake.state.awaitReply!;
    let looks = 0;
    fake.state.awaitReply = (readiness) => {
      // The switch looks for the button first; the step then waits for it.
      if (JSON.stringify(readiness).includes("Continue") && ++looks === 2)
        fake.state.edited.add("email");
      return reply(readiness);
    };
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(executed()).toEqual(["fill:email"]);
    expect(reports).toContainEqual(
      expect.objectContaining({ type: "attempt", branch: "2000", cause: "page-changed" }),
    );
    expect(repairs(reports)).toEqual(["due:", "skipped:fields-changed"]);
  });

  it("sends nothing while the page may be sending the person's own press", async () => {
    fake.state.extracted = idPage;
    const { h, reports, generation } = start([japanese]);
    fake.state.onAwait = () => void personStep(h);
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(generation.generate).not.toHaveBeenCalled();
    expect(repairs(reports)).toEqual([
      "skipped:person-step",
      "skipped:person-step",
      "skipped:person-step",
    ]);
  });

  it.each([
    ["another item alone matches the page", "no-vault-match", {}],
    ["the login's item could not be checked", "scope-incomplete", { unavailableItemIds: [itemId] }],
  ])("sends nothing when %s, as its username would not be hidden", async (_, reason, rest) => {
    fake.state.extracted = idPage;
    let moved = false;
    const { h, reports, generation } = start(
      [japanese],
      undefined,
      {},
      {
        allowedOrigins: [],
        uris: async () => ({
          ok: true as const,
          data: uriMatch(
            moved
              ? {
                  candidates: [{ itemId: otherItemId, matches: [{ uriIndex: 0, match: 0 }] }],
                  ...rest,
                }
              : {},
          ),
        }),
      },
    );
    fake.state.onExecute = async () => void (moved = true);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(repairs(reports)).toContain(`skipped:${reason}`));
    expect(generation.generate).not.toHaveBeenCalled();
  });

  const popup = {
    id: "synthetic-extension",
    url: "chrome-extension://synthetic-extension/popup.html",
  } as never;
  it("sends nothing on a paused site, for a login of a picked account", async () => {
    fake.state.extracted = idPage;
    const { h, reports, generation } = start([japanese]);
    await setPause(h, true);
    expect(await h.hello()).toEqual({ ok: false, reason: "paused" });
    fake.state.onReconnect = () => h.hello();
    expect(
      await h.login.handle(
        {
          version: 1,
          type: "login.choice.pick",
          tabId: 1,
          documentId: "synthetic-document",
          connectionId,
          itemId,
          makeDefault: false,
        },
        popup,
      ),
    ).toEqual({ ok: true });
    fake.state.reconnects = [];
    await ended();
    expect(executed()).toEqual(["fill:email"]);
    expect(generation.generate).not.toHaveBeenCalled();
    expect(repairs(reports)).toEqual(["skipped:paused", "skipped:paused", "skipped:paused"]);
    // The document's one repair is not spent, and the login's page is left alone.
    expect(fake.state.storage["repairs"]).toBeUndefined();
    expect(fake.state.reconnects).toEqual([]);
  });

  it("leaves the login's page alone when a pause starts while it is described", async () => {
    fake.state.extracted = idPage;
    const paused = () => fake.state.messages.some((entry) => entry.type === "login.extract");
    const pauses = {
      until: async () => (paused() ? Date.now() + 60_000 : undefined),
      pause: async () => 0,
      resume: async () => false,
    } as unknown as LoginPauses;
    const { h, generation } = start([japanese], undefined, {}, { pauses });
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(paused()).toBe(true);
    expect(generation.generate).not.toHaveBeenCalled();
    expect(fake.state.reconnects).toEqual([]);
  });

  it("sends nothing after a submit moved the page to another path in place", async () => {
    // The start page's form, still shown, is not the page whose input is missing.
    fake.state.present = new Set(["email", "続ける"]);
    fake.state.extracted = idPage;
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind !== "click") return;
      fake.state.observedPath = "/signin/pwd";
      fake.state.pageUrl = `${origin}/signin/pwd`;
      fake.state.present!.add("password");
    };
    const [fill, click] = idSteps("続ける");
    const { h, reports, generation } = start([
      layoutOf("1000", 3, [
        fill!,
        { ...click!, purpose: "submit" } as LoginStep,
        ...passwordSteps("ログイン"),
      ]),
    ]);
    // The input shows as the submit is confirmed, and is gone once its own step waits.
    const reply = fake.state.awaitReply!;
    fake.state.awaitReply = (readiness) => {
      if (status()?.[0]?.["stepIndex"] === 2) fake.state.present!.delete("password");
      return reply(readiness);
    };
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(status()![0]).toMatchObject({ stepIndex: 2 });
    expect(executed()).toEqual(["fill:email", "click:続ける"]);
    sentNothing({ generation, reports });
  });

  it("leaves a page's own first step to the login's other repairs", async () => {
    fake.state.present = new Set(["email", "続ける"]);
    fake.state.extracted = idPage;
    const { h, reports, generation } = start([japanese]);
    let first = true;
    const reply = fake.state.awaitReply!;
    // The input goes after the login started and before its step.
    fake.state.awaitReply = (readiness) => {
      if (first) fake.state.present = new Set(["Continue"]);
      first = false;
      return reply(readiness);
    };
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(executed()).toEqual([]);
    sentNothing({ generation, reports });
  });

  /** A login whose steps all run on the start page's path, in one document. */
  const onePath = (more: LoginStep[], rest: Record<string, unknown> = {}) =>
    parseLoginRecipe({
      ...bare,
      id,
      revision: 3,
      layout: "1000",
      slots: ["username", "password"],
      steps: [...idSteps("続ける"), ...more],
      maxSubmissions: 4,
      completion: [{ target: target("authenticated") }],
      ...rest,
    });
  const samePath = passwordSteps("ログイン").map((step) => ({ ...step, path: "/signin/id" }));
  /** What the page shows after each click, by the button's words. */
  const shows = (after: Record<string, string[]>) => {
    fake.state.present = new Set(["email", "続ける"]);
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind === "click" && after[step.target.value])
        fake.state.present = new Set(after[step.target.value]);
    };
  };

  it("sends a later page of one path from the step after its advance", async () => {
    fake.state.extracted = idPage;
    shows({ 続ける: ["password", "Sign in"] });
    const { h, generation } = start([onePath(samePath)]);
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(executed()).toEqual(["fill:email", "click:続ける", "fill:password"]);
    expect(generation.generate.mock.calls.map(([request]) => request.repair)).toEqual([
      { recipeId: id, revision: 3, layout: "1000", step: 2 },
    ]);
  });

  /** Loads what a click shows as the login's next document. */
  const nextDocument = (h: Harness, clicked: string, documentId: string) => {
    const run = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      await run(message, tabId);
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind !== "click" || step.target.value !== clicked) return;
      fake.state.gone.add("synthetic-document");
      setTimeout(() => void h.hello({ documentId }, false), 0);
    };
  };

  it("sends no page after a submit, which the service continues no layout from", async () => {
    const path = "/signin/confirm";
    shows({ 続ける: ["password", "ログイン"], ログイン: ["again", "Verify"] });
    const { h, reports, generation } = start([
      onePath([
        ...samePath,
        {
          kind: "fill",
          path,
          fields: [{ slot: "username", target: target("again") }],
          effect: "prepare",
        },
        { kind: "click", path, target: button("確認"), purpose: "submit" },
      ]),
    ]);
    const run = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      await run(message, tabId);
      if (!fake.state.present!.has("again")) return;
      fake.state.observedPath = path;
      fake.state.pageUrl = `${origin}${path}`;
      fake.state.extracted = page(path, idPage.login.observation.candidates);
    };
    nextDocument(h, "ログイン", "confirm-page");
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(executed().slice(2)).toEqual(["fill:password", "click:ログイン", "fill:again"]);
    sentNothing({ generation, reports });
  });

  const variant = {
    slots: ["branch", "password"],
    steps: [
      {
        kind: "fill",
        path: "/signin/id",
        fields: [{ slot: "branch", target: target("branch") }],
        effect: "prepare",
      },
      ...idSteps("続ける").slice(1),
      ...samePath,
    ],
  };
  it.each([
    ["a later page", ["email", "続ける"], 0],
    ["the start page", ["email", "Continue"], 1],
  ])("of a recipe with other variants, sends only the start page: %s", async (_, first, sent) => {
    fake.state.extracted = idPage;
    shows({ 続ける: ["password", "Sign in"] });
    fake.state.present = new Set(first);
    const { h, generation } = start([onePath(samePath, { alternatives: [variant] })]);
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(generation.generate).toHaveBeenCalledTimes(sent);
  });

  it("sends nothing for a login on another variant, whose steps are not the layout's", async () => {
    fake.state.extracted = idPage;
    fake.state.present = new Set(["branch", "Continue"]);
    const { h, reports, generation } = start(
      [onePath(samePath, { alternatives: [variant] })],
      undefined,
      {
        bindings: [
          {
            ...savedBinding,
            recipeId: id,
            slots: [
              { slot: "branch", field: { custom: "Branch" } },
              { slot: "password", field: "password" },
            ],
          },
        ],
      },
      { custom: [{ name: "Branch", kind: "text" }] },
    );
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(status()![0]).toMatchObject({ variant: 1, stepIndex: 1 });
    expect(executed()).toEqual(["fill:branch"]);
    sentNothing({ generation, reports });
  });

  it("sends nothing for a passkey button that is missing once the account is typed", async () => {
    fake.state.extracted = idPage;
    fake.state.present = new Set(["email", "Passkey"]);
    fake.state.disabled = new Set(["Passkey"]);
    fake.state.onExecute = async () => {
      fake.state.present = new Set(["email"]);
      waits();
    };
    const { h, reports, generation } = start(
      [onePath(samePath, { passkey: { path: "/signin/id", target: button("Passkey") } })],
      undefined,
      {},
      { passkeys: async () => ({ passkey: true, discoverable: true }) },
    );
    waits("not-clickable");
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(status()![0]).toMatchObject({ route: "passkey", identifierFirst: 1, stepIndex: 1 });
    expect(executed()).toEqual(["fill:email"]);
    sentNothing({ generation, reports });
  });

  it("sends nothing for a login that stops before its item's missing password", async () => {
    fake.state.extracted = idPage;
    const { h, reports, generation } = start(
      [japanese],
      undefined,
      {},
      {
        password: "empty",
        passkeys: async () => ({ passkey: true, discoverable: false }),
      },
    );
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(status()![0]).toMatchObject({ stopAt: 2 });
    expect(executed()).toEqual(["fill:email"]);
    sentNothing({ generation, reports });
  });

  it("sends nothing after an entered handler, whose steps are not the layout's", async () => {
    fake.state.extracted = idPage;
    shows({ 続ける: ["Use password"], "Use password": ["Enter password"] });
    const { h, reports, generation } = start([
      onePath(samePath, {
        handlers: [{ kind: "password", path: "/signin/id", target: button("Use password") }],
      }),
    ]);
    // The page shows the password input until its step, then not.
    const run = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      await run(message, tabId);
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind !== "click" || step.target.value !== "Use password") return;
      fake.state.present = new Set(["password"]);
    };
    const reply = fake.state.awaitReply!;
    fake.state.awaitReply = (readiness) => {
      if (JSON.stringify(readiness).includes('"password"')) fake.state.present!.delete("password");
      return reply(readiness);
    };
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(status()![0]).toMatchObject({ handlers: [{ index: 0, start: 2 }], stepIndex: 3 });
    sentNothing({ generation, reports });
  });

  it("presses nothing in a document replaced during the call, whose login keeps the time", async () => {
    fake.state.extracted = idPage;
    const layouts = [japanese];
    const { h, reports, generation } = start(
      layouts,
      english(layouts, async () => {
        fake.state.gone.add("synthetic-document");
        fake.state.present = new Set();
        fake.state.observedPath = "/elsewhere";
        void h.hello({ documentId: "next-document" }, false);
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }),
    );
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(layouts).toHaveLength(2), { timeout: 30_000 });
    await vi.waitFor(() =>
      expect(status()?.[0]?.["timing"]).toMatchObject({
        serviceMs: expect.toSatisfy((ms: number) => ms >= 1_000),
      }),
    );
    expect(executed()).toEqual(["fill:email"]);
    expect(generation.generate).toHaveBeenCalledOnce();
    expect(repairs(reports)).toEqual(["due:"]);
  }, 40_000);

  it("adds the call's time to the login's service time", async () => {
    fake.state.extracted = idPage;
    const { h } = start([japanese], async () => {
      await new Promise((resolve) => setTimeout(resolve, 7_000));
      return {
        outcome: "abstained",
        reason: "ambiguous",
        timing: { networkMs: 300 },
      } as Awaited<ReturnType<LoginGeneration["generate"]>>;
    });
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    const timing = status()![0]!["timing"] as { serviceMs: number; networkMs: number };
    expect(timing.serviceMs).toBeGreaterThanOrEqual(7_000);
    expect(timing.serviceMs).toBeLessThan(8_000);
    expect(timing.networkMs).toBe(300);
  });

  it("sends nothing for a recipe that is not generated", async () => {
    fake.state.extracted = idPage;
    const written = layoutOf("1000", 3, [...japanese.steps], "synthetic-written");
    const { h, reports, generation } = start([written]);
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    sentNothing({ generation, reports });
  });

  it.each([
    ["sends a missing second input", false],
    ["sends nothing for a login that only fills", true],
  ])("%s", async (_, fillOnly) => {
    // After a login the site rejected, the default account's login only fills (ADR 0021 D).
    if (fillOnly) fake.state.session["pateat.login-rejected-asks.v1"] = [{ tabId: 1, origin }];
    fake.state.extracted = idPage;
    const used = layoutOf("1000", 3, [
      idSteps("Continue")[0]!,
      {
        kind: "fill",
        path: "/signin/id",
        fields: [{ slot: "password", target: target("password") }],
        effect: "prepare",
      },
      { kind: "click", path: "/signin/id", target: button("Continue"), purpose: "submit" },
    ]);
    const { h, reports, generation } = start([used]);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(
        reports.filter((entry) => entry.type === "attempt" && entry.cause === "elements-timeout"),
      ).toHaveLength(3),
    );
    expect(executed()).toEqual(["fill:email"]);
    expect(reports.find((entry) => entry.type === "start")?.fillOnly).toBe(
      fillOnly ? true : undefined,
    );
    expect(generation.generate).toHaveBeenCalledTimes(fillOnly ? 0 : 1);
  });

  it("sends nothing for a site whose permission only fills its sign-in pages", async () => {
    fake.state.extracted = idPage;
    const { h, reports, generation } = start(
      [
        layoutOf("1000", 3, [
          idSteps("Continue")[0]!,
          { ...passwordSteps("Continue")[0]!, path: "/signin/id" },
          { kind: "click", path: "/signin/id", target: button("Continue"), purpose: "submit" },
        ]),
      ],
      undefined,
      {
        pagePermissionDefaults: { "sign-in": "fill", confirm: "fill", "personal-details": "fill" },
      },
    );
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(reports).toContainEqual(expect.objectContaining({ cause: "elements-timeout" })),
    );
    expect(status()![0]).toMatchObject({ signInFill: true });
    expect(executed()).toEqual(["fill:email"]);
    sentNothing({ generation, reports });
  });

  it("sends nothing for a login on a list's own form", async () => {
    fake.state.extracted = idPage;
    const { h, reports, generation } = start([japanese]);
    // The path shows the form of the list's button for another account (ADR 0028).
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.chooser.mockResolvedValue({
      version: 1,
      id,
      revision: 3,
      origin,
      layout: "1000",
      chooser: { path: "/signin/id", other: button("Use another account"), afterOther: japanese },
    });
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(status()![0]).toMatchObject({ chooser: { click: "other-shown" } });
    expect(executed()).toEqual(["fill:email"]);
    sentNothing({ generation, reports });
  });

  it.each([
    ["the English page", "Continue", "2000"],
    ["the Japanese page", "続ける", "1000"],
  ])("starts the next login on %s with its own layout", async (_, shown, layout) => {
    fake.state.present = new Set(["email", shown]);
    const added = layoutOf("2000", 4, [...idSteps("Continue"), ...passwordSteps("Sign in")]);
    const { h, reports, generation } = start([{ ...japanese, revision: 4 }, added]);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toEqual(["fill:email", `click:${shown}`]));
    expect(reports.find((entry) => entry.type === "start")).toMatchObject({ layout, layouts: 2 });
    expect(generation.generate).not.toHaveBeenCalled();
  });
});
