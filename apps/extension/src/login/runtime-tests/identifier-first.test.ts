import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type SavedLoginBinding, type LoginStep } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, savedBinding, harness } = createRuntimeTestHarness(fake);

// A sign-in page whose passkey button stays disabled until the account identifier is typed,
// beside a button that goes on to the password, as a single-page sign-in showed on
// 2026-12-11 (ADR 0027 amendment of 2026-12-11). Synthetic names and values only.
describe("a passkey button that waits for the identifier (ADR 0027)", () => {
  afterEach(() => {
    vi.useRealTimers();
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
    fake.state.pageUrl = `${origin}${SIGN_IN}`;
    fake.state.onExecute = undefined;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = SIGN_IN;
    fake.state.unusable = new Set();
    fake.state.disabled = new Set();
    fake.state.unobservable = new Set();
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    fake.state.loaded = true;
    fake.state.ambiguous = new Set();
  });
  const SIGN_IN = "/idcs/login";
  const button = { by: "text" as const, value: "Sign in with a passkey" };
  const choosePassword = { by: "text" as const, value: "Sign in with a password" };
  const layout = (overrides: Record<string, unknown> = {}) =>
    parseLoginRecipe({
      ...recipe,
      id: "synthetic-identifier-first",
      revision: 2,
      slots: ["username"],
      steps: [
        {
          kind: "fill",
          path: SIGN_IN,
          fields: [{ slot: "username", target: target("account") }],
          effect: "prepare",
        },
        { kind: "click", path: SIGN_IN, target: choosePassword, purpose: "advance" },
      ],
      passkey: { path: SIGN_IN, target: button },
      maxSubmissions: 1,
      ...overrides,
    });
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const executed = () =>
    fake.state.messages
      .filter((entry) => entry.type === "login.execute")
      .map((entry) => {
        const step = (entry as unknown as { operation: { step: LoginStep } }).operation.step;
        return step.kind === "fill"
          ? `fill:${step.fields.map((field) => field.target.value).join(",")}`
          : `${step.kind}:${step.kind === "click" ? step.target.value : ""}`;
      });
  /**
   * The page shows the account input and both buttons, the passkey button disabled while
   * `disabled`; typing the account enables it, and its click asks for the passkey, which
   * `answered` answers. `firstWait` answers the button's first wait instead.
   */
  const shows = (
    disabled: boolean,
    answered?: () => void,
    firstWait?: { ok: boolean; reason?: string; miss?: string },
  ) => {
    fake.state.present = new Set(["account", choosePassword.value, button.value]);
    fake.state.disabled = new Set(disabled ? [button.value] : []);
    let waits = 0;
    fake.state.awaitReply = (readiness) => {
      const targets = (readiness as unknown as { targets: { value: string }[] }).targets;
      if (firstWait && targets.some((entry) => entry.value === button.value) && waits++ === 0)
        return firstWait;
      const ready = targets.every(
        (entry) => fake.state.present!.has(entry.value) && !fake.state.disabled.has(entry.value),
      );
      // A wait that runs out says why, as the content script does.
      return ready ? { ok: true } : { ok: false, reason: "timeout", miss: "not-clickable" };
    };
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: LoginStep }).step;
      if (step.kind === "fill") fake.state.disabled = new Set();
      if (step.kind === "click" && step.target.value === button.value) answered?.();
    };
  };
  function start(
    identifierField: "username" | "password" = "username",
    recipes = [layout()],
    more: SavedLoginBinding["slots"] = [],
  ) {
    const reports: LoginReport[] = [];
    const binding: SavedLoginBinding = {
      ...savedBinding,
      recipeId: recipes[0]!.id,
      slots: [{ slot: "username", field: identifierField }, ...more],
    };
    const h = harness(
      { bindings: [binding] },
      {
        username: true,
        report: (entry) => reports.push(entry),
        passkeys: vi.fn(async () => ({ passkey: true, discoverable: true })),
      },
    );
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username" ? "synthetic-account" : "synthetic-secret",
    );
    h.recipes.recipe.mockResolvedValue(recipes[0]!);
    h.recipes.starts.mockResolvedValue([
      {
        path: SIGN_IN,
        steps: [
          recipes[0]!.steps[0]!,
          { kind: "click", path: SIGN_IN, target: button, purpose: "submit" },
        ],
      },
    ]);
    return { h, reports };
  }
  async function until(check: () => boolean, maxMs = 60_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  const secretRead = (h: ReturnType<typeof start>["h"]) =>
    h.fields.mock.calls.some(([request]) => request.fieldId === "login.password");
  const named = (reports: LoginReport[]) =>
    reports.filter((entry) => entry.type === "attempt" && entry.routeChange === "identifier-first");

  it("types the account, then presses the button once it can be pressed", async () => {
    vi.useFakeTimers();
    const { h, reports } = start();
    shows(true, () => void h.login.passkeyAnswered(1, origin, "login.example"));
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => executed().length === 2);
    expect(executed()).toEqual(["fill:account", `click:${button.value}`]);
    expect(status()![0]).toMatchObject({
      route: "passkey",
      identifierFirst: 1,
      stepCount: 2,
      submissions: 1,
    });
    expect(named(reports)).toEqual([
      expect.objectContaining({ route: "passkey", stepIndex: 0, stepCount: 2 }),
    ]);
    // The item's identifier is typed; its password never is, nor is it read.
    expect(h.fields.mock.calls.map(([request]) => request.fieldId)).toContain("login.username");
    expect(secretRead(h)).toBe(false);
  });
  it("types the account when the button became disabled while its wait ran", async () => {
    vi.useFakeTimers();
    const { h, reports } = start();
    shows(true, undefined, { ok: false, reason: "timeout", miss: "not-clickable" });
    // The first look finds no button yet.
    fake.state.present!.delete(button.value);
    const show = fake.state.awaitReply!;
    fake.state.awaitReply = (readiness) => {
      fake.state.present!.add(button.value);
      return show(readiness);
    };
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => executed().length === 2);
    expect(executed()).toEqual(["fill:account", `click:${button.value}`]);
    expect(named(reports)).toHaveLength(1);
  });
  /** A login whose recipe fills the account and the password in one step. */
  const startWhole = () =>
    start(
      "username",
      [
        layout({
          slots: ["username", "password"],
          steps: [
            {
              kind: "fill",
              path: SIGN_IN,
              fields: [
                { slot: "username", target: target("account") },
                { slot: "password", target: target("secret") },
              ],
              effect: "prepare",
            },
            { kind: "click", path: SIGN_IN, target: target("sign-in"), purpose: "submit" },
          ],
        }),
      ],
      [{ slot: "password", field: "password" }],
    );
  it("waits for a button beside the password before it types the account alone", async () => {
    vi.useFakeTimers();
    const { h } = startWhole();
    shows(true, () => void h.login.passkeyAnswered(1, origin, "login.example"));
    const waited: string[][] = [];
    const show = fake.state.awaitReply!;
    fake.state.awaitReply = (readiness) => {
      if (executed().length === 0)
        waited.push(
          (readiness as unknown as { targets: { value: string }[] }).targets.map((t) => t.value),
        );
      return show(readiness);
    };
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => executed().length === 2);
    expect(waited).toContainEqual([button.value]);
    expect(executed()).toEqual(["fill:account", `click:${button.value}`]);
    expect(secretRead(h)).toBe(false);
  });
  it("presses a button that can be pressed without typing anything", async () => {
    vi.useFakeTimers();
    const { h, reports } = start();
    shows(false);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => executed().length === 1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(executed()).toEqual([`click:${button.value}`]);
    expect(status()![0]).not.toHaveProperty("identifierFirst");
    expect(named(reports)).toEqual([]);
  });
  it("types nothing when the button became pressable just after its wait ran out", async () => {
    vi.useFakeTimers();
    const { h, reports } = start();
    shows(false, undefined, { ok: false, reason: "timeout", miss: "not-clickable" });
    // The first look finds no button yet; its wait runs out on a disabled button, which can
    // be pressed by the look after it.
    fake.state.present!.delete(button.value);
    const show = fake.state.awaitReply!;
    fake.state.awaitReply = (readiness) => {
      fake.state.present!.add(button.value);
      return show(readiness);
    };
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => executed().length === 1);
    await vi.advanceTimersByTimeAsync(5_000);
    // The wait failed as before, and the step's retry pressed the button once.
    expect(reports).toContainEqual(
      expect.objectContaining({
        type: "attempt",
        state: "retryable",
        cause: "elements-timeout",
        reason: "not-clickable",
      }),
    );
    expect(executed()).toEqual([`click:${button.value}`]);
    expect(status()![0]).not.toHaveProperty("identifierFirst");
    expect(status()![0]).toMatchObject({ route: "passkey", retries: 1, submissions: 1 });
    expect(named(reports)).toEqual([]);
    // It looked at the button before the wait, after it ran out, and before the retry's wait.
    const looks = fake.state.messages.filter(
      (entry) =>
        entry.type === "login.observe" &&
        (entry as unknown as { targets: { value: string }[] }).targets.some(
          (found) => found.value === button.value,
        ),
    );
    expect(looks.length).toBeGreaterThanOrEqual(3);
    expect(h.fields).not.toHaveBeenCalled();
  });
  it.each([
    ["the binding reads the password into the account", "password" as const, layout()],
    [
      "the recipe has alternatives",
      "username" as const,
      // Every variant of several submits, so each signs in with its own identifier here.
      layout({
        steps: [
          {
            kind: "fill",
            path: SIGN_IN,
            fields: [{ slot: "username", target: target("account") }],
            effect: "prepare",
          },
          { kind: "click", path: SIGN_IN, target: choosePassword, purpose: "submit" },
        ],
        alternatives: [
          {
            slots: ["email"],
            steps: [
              {
                kind: "fill",
                path: SIGN_IN,
                fields: [{ slot: "email", target: target("email") }],
                effect: "prepare",
              },
              { kind: "click", path: SIGN_IN, target: choosePassword, purpose: "submit" },
            ],
          },
        ],
      }),
    ],
  ])("waits for the button as before when %s", async (_label, field, recipeOf) => {
    vi.useFakeTimers();
    const { h, reports } = start(field, [recipeOf]);
    shows(true);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => status()?.[0]?.["state"] === "blocked", 120_000);
    expect(status()![0]).toMatchObject({ route: "passkey", outcome: "retry-limit" });
    expect(executed()).toEqual([]);
    expect(named(reports)).toEqual([]);
    expect(secretRead(h)).toBe(false);
  });

  // As JRE ID's page on 2026-12-30 (#2583): the password view's small passkey button can be
  // pressed at once, and only opens the view whose button waits for the identifier.
  describe("whose press only opens the view that asks for the identifier", () => {
    const passkeyClick = `click:${button.value}`;
    /** The first press swaps the view; the second one asks for the passkey (`answered`). */
    const opensView = (h: () => ReturnType<typeof start>["h"], opened?: () => void) => {
      shows(false);
      fake.state.responses = undefined;
      let presses = 0;
      const { onExecute } = fake.state;
      fake.state.onExecute = async (message, tabId) => {
        await onExecute?.(message, tabId);
        const step = (message["operation"] as { step: LoginStep }).step;
        if (step.kind !== "click" || step.target.value !== button.value) return;
        presses++;
        if (presses === 1) {
          fake.state.disabled = new Set([button.value]);
          fake.state.responses = { replaced: true };
          opened?.();
        } else h().login.passkeyAsked(1, origin, true);
      };
    };
    const submissions = () => status()?.[0]?.["submissions"];

    it("types the identifier there and presses its button once", async () => {
      vi.useFakeTimers();
      let h: ReturnType<typeof start>["h"];
      opensView(() => h);
      const started = start();
      h = started.h;
      await h.hello();
      await until(() => executed().length >= 3);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(executed()).toEqual([passkeyClick, "fill:account", passkeyClick]);
      expect(status()?.[0]).toMatchObject({ route: "passkey", identifierFirst: 1 });
      expect(submissions()).toBe(2);
      expect(
        started.reports.flatMap((entry) =>
          entry.type === "attempt" && entry.routeChange ? [entry.routeChange] : [],
        ),
      ).toEqual(["identifier-first"]);
    });

    // As Saison Asset Management's page on 2027-01-01 (#2364): the recipe was learned from the
    // password view, so one step fills the account and the password.
    it("types the identifier without the password of the same step", async () => {
      vi.useFakeTimers();
      let h: ReturnType<typeof start>["h"];
      opensView(() => h);
      h = startWhole().h;
      await h.hello();
      await until(() => executed().length >= 3);
      await vi.advanceTimersByTimeAsync(130_000);
      expect(executed()).toEqual([passkeyClick, "fill:account", passkeyClick]);
      expect(status()?.[0]).toMatchObject({ route: "passkey", identifierFirst: 1 });
      expect(secretRead(h)).toBe(false);
    });

    it.each([
      ["the page asked for a passkey", (h) => h.login.passkeyAsked(1, origin, false)],
      ["the pressed button stays", () => (fake.state.responses = {})],
      [
        "the page changed otherwise",
        () => (fake.state.responses = { replaced: true, changed: true }),
      ],
      ["its button can be pressed", () => (fake.state.disabled = new Set())],
      ["the identifier's field is gone", () => fake.state.present!.delete("account")],
      ["the identifier's field is disabled too", () => fake.state.disabled.add("account")],
    ] as [string, (h: ReturnType<typeof start>["h"]) => unknown][])(
      "types nothing when %s",
      async (_name, happens) => {
        vi.useFakeTimers();
        let h: ReturnType<typeof start>["h"];
        opensView(
          () => h,
          () => happens(h),
        );
        h = start().h;
        await h.hello();
        await until(() => executed().length === 1);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(executed()).toEqual([passkeyClick]);
        // Nor does it give up the press for a fill it waits to type.
        expect(status()?.[0]).not.toHaveProperty("identifierFirst");
      },
    );

    // The site drew its button anew while it fetched the options, and asks after all.
    it.each([["while the identifier is typed"], ["while the button is waited for"]])(
      "neither presses again nor types a password when the page asks %s",
      async (when) => {
        vi.useFakeTimers();
        let h: ReturnType<typeof start>["h"];
        opensView(() => h);
        const ask = () => h.login.passkeyAsked(1, origin, true);
        const { onExecute } = fake.state;
        fake.state.onExecute = async (message, tabId) => {
          await onExecute?.(message, tabId);
          const step = (message["operation"] as { step: LoginStep }).step;
          if (step.kind !== "fill") return;
          if (when === "while the identifier is typed") ask();
          else fake.state.onAwait = ask;
        };
        h = start().h;
        await h.hello();
        await until(() => executed().length >= 2);
        await vi.advanceTimersByTimeAsync(130_000);
        expect(executed()).toEqual([passkeyClick, "fill:account"]);
        expect(status()?.[0]).toMatchObject({ route: "passkey" });
      },
    );

    it("types no password after the second press asked for a passkey", async () => {
      vi.useFakeTimers();
      let h: ReturnType<typeof start>["h"];
      opensView(() => h);
      const started = start();
      h = started.h;
      await h.hello();
      await until(() => executed().length >= 3);
      await vi.advanceTimersByTimeAsync(130_000);
      expect(executed()).toEqual([passkeyClick, "fill:account", passkeyClick]);
    });

    it("types no secret", async () => {
      vi.useFakeTimers();
      let h: ReturnType<typeof start>["h"];
      opensView(() => h);
      h = start("password").h;
      await h.hello();
      await until(() => executed().length === 1);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(executed()).toEqual([passkeyClick]);
    });
  });
});
