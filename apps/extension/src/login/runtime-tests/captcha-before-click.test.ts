import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, harness } = createRuntimeTestHarness(fake);

describe("a click under a CAPTCHA (ADR 0029, S4)", () => {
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
    fake.state.awaitReply = undefined;
    fake.state.inactive = new Set();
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
  const securityKey = { by: "text" as const, value: "Use security key" };
  const keyHandler = { kind: "passkey" as const, path: "/login/webauthn", target: securityKey };
  const { completion: _unlearned, ...unlearned } = recipe;
  const plain = parseLoginRecipe(unlearned);
  const withPasskey = vi.fn(async () => ({ passkey: true, discoverable: false }));
  const observation = (path: string, candidates: unknown[]) => ({
    ok: true,
    observation: { version: 1, origin, path, language: "en", complete: true, candidates },
  });
  const webauthnPage = observation("/login/webauthn", [
    { id: "c1", role: "button", target: securityKey, label: "Use security key" },
  ]);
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
  const toWebauthn = {
    path: "/login/webauthn",
    present: ["Use security key"],
    extracted: webauthnPage,
  };
  function generation(judge: LoginGeneration["judge"] = async () => ({ verdict: "unclear" })) {
    return {
      available: vi.fn<LoginGeneration["available"]>(async () => "sent"),
      generate: vi.fn<LoginGeneration["generate"]>(async () => ({
        outcome: "skipped",
        reason: "sent",
      })),
      // Like the service, it says just before the request leaves the device.
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
      judge: vi.fn<LoginGeneration["judge"]>(async (...args) => {
        args[4]?.();
        return judge(...args);
      }),
      slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
    };
  }
  async function until(check: () => boolean, maxMs = 200_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  const settled = (state: string, outcome?: string) => () =>
    status()?.[0]?.["state"] === state &&
    (outcome === undefined || status()?.[0]?.["outcome"] === outcome);
  describe("under a CAPTCHA before a click (ADR 0029, S4)", () => {
    /** The login button shows disabled: its step's wait for it runs out on `not-clickable`. */
    const disabledLogin = () => {
      fake.state.disabled = new Set(["login"]);
      fake.state.awaitReply = (readiness) =>
        fake.state.disabled.has("login") && JSON.stringify(readiness).includes('"login"')
          ? ({ ok: false, reason: "timeout", miss: "not-clickable" } as { ok: boolean })
          : undefined;
    };
    const captchaOnLogin = () => {
      fake.state.onExecute = async (message) => {
        const step = (
          message["operation"] as { step: { kind: string; target?: { value: string } } }
        ).step;
        fake.state.executeReply =
          step.kind === "click" && step.target?.value === "login"
            ? { ok: false, reason: "captcha" }
            : undefined;
      };
    };
    it("leaves the click to the person and judges the page only once the button is gone", async () => {
      vi.useFakeTimers();
      captchaOnLogin();
      const service = generation(async () => ({ verdict: "signed-in" }));
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness({}, { generation: service, report });
      h.recipes.recipe.mockResolvedValue(plain);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(status()![0]).toMatchObject({ state: "awaiting-result", submissions: 1 });
      expect(service.judge).not.toHaveBeenCalled();
      expect(report).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "attempt",
          state: "awaiting-result",
          cause: "captcha-shown",
        }),
      );
      // The person solves the CAPTCHA and presses the button.
      fake.state.executeReply = undefined;
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["logout"]);
      fake.state.extracted = { "signed-in": homePage };
      await until(settled("authenticated"));
      expect(service.judge).toHaveBeenCalledTimes(1);
      expect(service.judge.mock.calls[0]![3]).toEqual(homePage.observation);
      expect(clicks("login")).toBe(1);
    });
    it("counts the time the person takes with the CAPTCHA and the button as theirs", async () => {
      vi.useFakeTimers();
      captchaOnLogin();
      const service = generation(async () => ({ verdict: "signed-in" }));
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness({}, { generation: service, report });
      h.recipes.recipe.mockResolvedValue(plain);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      const [held] = status() as { timing: { personSince?: number } }[];
      expect(held!.timing.personSince).toEqual(expect.any(Number));
      await vi.advanceTimersByTimeAsync(60_000);
      fake.state.executeReply = undefined;
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["logout"]);
      fake.state.extracted = { "signed-in": homePage };
      await until(settled("authenticated"));
      const signedIn = report.mock.calls
        .map(([entry]) => entry)
        .find((entry) => entry.type === "attempt" && entry.state === "authenticated");
      const times = (signedIn as { times: Record<string, number> }).times;
      // A minute at least was the person's, and never more than the login took.
      expect(times["personMs"]).toBeGreaterThanOrEqual(60_000);
      expect(times["personMs"]! + times["serviceMs"]!).toBeLessThanOrEqual(times["totalMs"]!);
      expect(times["otherMs"]).toBe(
        times["totalMs"]! - times["personMs"]! - times["serviceMs"]! - times["pageMs"]!,
      );
      expect(status()![0]).not.toHaveProperty("timing.personSince");
    });
    it("does not take a rejection the page already showed as the person's", async () => {
      vi.useFakeTimers();
      captchaOnLogin();
      const service = generation(async () => ({ verdict: "signed-in" }));
      const h = harness({}, { generation: service });
      h.recipes.recipe.mockResolvedValue(
        parseLoginRecipe({ ...unlearned, rejection: target("rejected") }),
      );
      // The page shows a failed sign-in's banner next to its CAPTCHA.
      fake.state.present = new Set(["password", "login", "rejected"]);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(status()![0]).toMatchObject({ state: "awaiting-result" });
      fake.state.executeReply = undefined;
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["logout"]);
      fake.state.extracted = { "signed-in": homePage };
      await until(settled("authenticated"));
      expect(clicks("login")).toBe(1);
    });
    // ADR 0029 amendment of 2026-12-19: Zenn's send button stayed disabled beside
    // Cloudflare Turnstile in a background tab, and three 10-second waits for it ended the
    // login `retry-limit` before the owner could solve the check.
    it("waits for the person's press when the button is disabled beside an unsolved CAPTCHA", async () => {
      vi.useFakeTimers();
      captchaOnLogin();
      disabledLogin();
      fake.state.signs = {
        password: true,
        code: false,
        captcha: true,
        captchaUnsolved: true,
        invalid: false,
        alert: false,
      };
      const service = generation(async () => ({ verdict: "signed-in" }));
      const h = harness({}, { generation: service });
      h.recipes.recipe.mockResolvedValue(plain);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      // The person takes five minutes over the check; no step is retried meanwhile.
      await vi.advanceTimersByTimeAsync(300_000);
      expect(status()![0]).toMatchObject({ state: "awaiting-result", retries: 0 });
      expect(service.judge).not.toHaveBeenCalled();
      // The check passes, the button turns pressable and the person presses it.
      fake.state.disabled = new Set();
      fake.state.signs = undefined;
      fake.state.executeReply = undefined;
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["logout"]);
      fake.state.extracted = { "signed-in": homePage };
      await until(settled("authenticated"));
      expect(clicks("login")).toBe(1);
    });
    // The owner on 2026-12-19: a CAPTCHA that passes by itself in a background tab may be
    // followed by Pateat's own press, once (ADR 0029, S4).
    it("presses the button once when the CAPTCHA passed by itself in a hidden tab", async () => {
      vi.useFakeTimers();
      // The tab state no longer matters (owner, 2026-12-24); kept as the case first seen.
      fake.state.inactive = new Set([1]);
      captchaOnLogin();
      disabledLogin();
      const unsolved = {
        password: true,
        code: false,
        captcha: true,
        captchaUnsolved: true as const,
        invalid: false,
        alert: false,
      };
      const { captchaUnsolved: _solved, ...passed } = unsolved;
      fake.state.signs = unsolved;
      const service = generation(async () => ({ verdict: "signed-in" }));
      const h = harness({}, { generation: service });
      h.recipes.recipe.mockResolvedValue(plain);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(status()![0]).toMatchObject({ state: "awaiting-result" });
      // Turnstile passes with nobody at the tab: its token is in, the button pressable.
      fake.state.signs = passed;
      fake.state.disabled = new Set();
      fake.state.onExecute = async (message) => {
        const step = (
          message["operation"] as { step: { kind: string; target?: { value: string } } }
        ).step;
        if (step.kind !== "click" || step.target?.value !== "login") return;
        fake.state.signs = undefined;
        fake.state.observedPath = "/home";
        fake.state.present = new Set(["logout"]);
        fake.state.extracted = { "signed-in": homePage };
      };
      await until(settled("authenticated"));
      expect(clicks("login")).toBe(2);
      expect(status()![0]).toMatchObject({ captchaPressed: true });
    });
    it("waits for the person again, without a second press, when the CAPTCHA comes back", async () => {
      vi.useFakeTimers();
      captchaOnLogin();
      disabledLogin();
      const unsolved = {
        password: true,
        code: false,
        captcha: true,
        captchaUnsolved: true as const,
        invalid: false,
        alert: false,
      };
      const { captchaUnsolved: _solved, ...passed } = unsolved;
      fake.state.signs = unsolved;
      const service = generation(async () => ({ verdict: "signed-in" }));
      const h = harness({}, { generation: service });
      h.recipes.recipe.mockResolvedValue(plain);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      // It passes, and a new challenge shows as Pateat's press is sent.
      fake.state.signs = passed;
      fake.state.disabled = new Set();
      await until(() => clicks("login") === 2);
      fake.state.signs = unsolved;
      fake.state.disabled = new Set(["login"]);
      // Longer than ten minutes: it waits as long as the CAPTCHA shows unsolved.
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      expect(status()![0]).toMatchObject({ state: "awaiting-result", retries: 0 });
      // Passing again is the person's to press now, and the login goes on after it.
      fake.state.signs = passed;
      fake.state.disabled = new Set();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(clicks("login")).toBe(2);
      expect(status()![0]).toMatchObject({ state: "awaiting-result", maxSubmissions: 2 });
      fake.state.signs = undefined;
      fake.state.executeReply = undefined;
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["logout"]);
      fake.state.extracted = { "signed-in": homePage };
      await until(settled("authenticated"));
      expect(clicks("login")).toBe(2);
    });
    // Only the person knows when they typed a picture's last character (ADR 0029 amendment of
    // 2026-12-30), so the button is theirs, also once the picture is gone.
    it("never presses the button after a picture's characters were typed", async () => {
      vi.useFakeTimers();
      captchaOnLogin();
      const empty = {
        password: true,
        code: false,
        captcha: true,
        captchaUnsolved: true as const,
        captchaPicture: true as const,
        invalid: false,
        alert: false,
      };
      const { captchaUnsolved: _empty, ...typed } = empty;
      const { captchaPicture: _picture, ...gone } = typed;
      fake.state.signs = empty;
      const service = generation(async () => ({ verdict: "signed-in" }));
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness({}, { generation: service, report });
      h.recipes.recipe.mockResolvedValue(plain);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(report).toHaveBeenCalledWith(expect.objectContaining({ cause: "captcha-shown" }));
      fake.state.signs = typed;
      await vi.advanceTimersByTimeAsync(60_000);
      fake.state.signs = { ...gone, captcha: false };
      await vi.advanceTimersByTimeAsync(60_000);
      expect(clicks("login")).toBe(1);
      expect(status()![0]).toMatchObject({ state: "awaiting-result", retries: 0 });
      // The person presses it, and the login goes on.
      fake.state.signs = undefined;
      fake.state.executeReply = undefined;
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["logout"]);
      fake.state.extracted = { "signed-in": homePage };
      await until(settled("authenticated"));
      expect(clicks("login")).toBe(1);
    });
    // The owner on 2026-12-24: after the person ticked Zenn's Turnstile with the tab in
    // front, Pateat should send the code itself (ADR 0029, S4).
    it("presses the button once after the person solved the CAPTCHA in a shown tab", async () => {
      vi.useFakeTimers();
      captchaOnLogin();
      disabledLogin();
      const unsolved = {
        password: true,
        code: false,
        captcha: true,
        captchaUnsolved: true as const,
        invalid: false,
        alert: false,
      };
      const { captchaUnsolved: _solved, ...passed } = unsolved;
      fake.state.signs = unsolved;
      const service = generation(async () => ({ verdict: "signed-in" }));
      const h = harness({}, { generation: service });
      h.recipes.recipe.mockResolvedValue(plain);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(clicks("login")).toBe(1);
      // The person solves it with the tab in front, as a checkbox CAPTCHA asks.
      fake.state.signs = passed;
      fake.state.disabled = new Set();
      fake.state.onExecute = async (message) => {
        const step = (
          message["operation"] as { step: { kind: string; target?: { value: string } } }
        ).step;
        if (step.kind !== "click" || step.target?.value !== "login") return;
        fake.state.signs = undefined;
        fake.state.observedPath = "/home";
        fake.state.present = new Set(["logout"]);
        fake.state.extracted = { "signed-in": homePage };
      };
      await until(settled("authenticated"));
      expect(clicks("login")).toBe(2);
      expect(status()![0]).toMatchObject({ captchaPressed: true });
    });
    it("presses after the CAPTCHA passed although a vault sync saved the settings meanwhile", async () => {
      // zenn.dev, 2026-12-26 at 09:20 UTC in the owner's Chrome: a vault sync during the
      // wait for the person stopped the login, so its press never came (owner, ADR 0027).
      vi.useFakeTimers();
      captchaOnLogin();
      disabledLogin();
      const unsolved = {
        password: true,
        code: false,
        captcha: true,
        captchaUnsolved: true as const,
        invalid: false,
        alert: false,
      };
      const { captchaUnsolved: _solved, ...passed } = unsolved;
      fake.state.signs = unsolved;
      const service = generation(async () => ({ verdict: "signed-in" }));
      const h = harness({}, { generation: service });
      h.recipes.recipe.mockResolvedValue(plain);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      await vi.advanceTimersByTimeAsync(60_000);
      // Another item of the vault changed: the sync writes a settings revision.
      h.settings.revision += 1;
      h.settings.changes = [
        ...(h.settings.changes ?? []),
        { revision: h.settings.revision, cause: "automatic-vault-sync" },
      ];
      h.login.settingsChanged("saved", "automatic-vault-sync");
      await vi.advanceTimersByTimeAsync(5_000);
      expect(status()![0]).not.toMatchObject({ outcome: "policy-changed" });
      fake.state.signs = passed;
      fake.state.disabled = new Set();
      fake.state.onExecute = async (message) => {
        const step = (
          message["operation"] as { step: { kind: string; target?: { value: string } } }
        ).step;
        if (step.kind !== "click" || step.target?.value !== "login") return;
        fake.state.signs = undefined;
        fake.state.observedPath = "/home";
        fake.state.present = new Set(["logout"]);
        fake.state.extracted = { "signed-in": homePage };
      };
      await until(settled("authenticated"));
      expect(clicks("login")).toBe(2);
      expect(status()![0]).toMatchObject({ captchaPressed: true, policyRevision: 2 });
    });
    it("does not press again after the person pressed the button themselves", async () => {
      vi.useFakeTimers();
      captchaOnLogin();
      disabledLogin();
      const unsolved = {
        password: true,
        code: false,
        captcha: true,
        captchaUnsolved: true as const,
        invalid: false,
        alert: false,
      };
      const { captchaUnsolved: _solved, ...passed } = unsolved;
      fake.state.signs = unsolved;
      const h = harness({}, { generation: generation() });
      h.recipes.recipe.mockResolvedValue(plain);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      await vi.advanceTimersByTimeAsync(60_000);
      // The person solves it and presses at once; the site keeps the button pressable.
      await h.login.handle(
        {
          version: 1,
          type: "login.document.person-step",
          token: "synthetic-token",
          path: "/signin",
        },
        {
          id: "synthetic-extension",
          tab: { id: 1, incognito: false },
          frameId: 0,
          documentId: "synthetic-document",
          origin: new URL(fake.state.pageUrl).origin,
          url: fake.state.pageUrl,
        } as never,
      );
      fake.state.signs = passed;
      fake.state.disabled = new Set();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(clicks("login")).toBe(1);
      expect(status()![0]).toMatchObject({ state: "awaiting-result" });
      expect(status()![0]!["captchaPressed"]).toBeUndefined();
    });
    it("presses once the CAPTCHA passed although the person tried the button while unsolved", async () => {
      vi.useFakeTimers();
      captchaOnLogin();
      disabledLogin();
      const unsolved = {
        password: true,
        code: false,
        captcha: true,
        captchaUnsolved: true as const,
        invalid: false,
        alert: false,
      };
      const { captchaUnsolved: _solved, ...passed } = unsolved;
      fake.state.signs = unsolved;
      const h = harness({}, { generation: generation(async () => ({ verdict: "signed-in" })) });
      h.recipes.recipe.mockResolvedValue(plain);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      await vi.advanceTimersByTimeAsync(60_000);
      // The person presses Enter before solving it: the site takes nothing.
      fake.state.pagePresses += 1;
      await h.login.handle(
        {
          version: 1,
          type: "login.document.person-step",
          token: "synthetic-token",
          path: "/signin",
        },
        {
          id: "synthetic-extension",
          tab: { id: 1, incognito: false },
          frameId: 0,
          documentId: "synthetic-document",
          origin: new URL(fake.state.pageUrl).origin,
          url: fake.state.pageUrl,
        } as never,
      );
      await vi.advanceTimersByTimeAsync(10_000);
      fake.state.signs = passed;
      fake.state.disabled = new Set();
      fake.state.onExecute = async (message) => {
        const step = (
          message["operation"] as { step: { kind: string; target?: { value: string } } }
        ).step;
        if (step.kind !== "click" || step.target?.value !== "login") return;
        fake.state.signs = undefined;
        fake.state.observedPath = "/home";
        fake.state.present = new Set(["logout"]);
        fake.state.extracted = { "signed-in": homePage };
      };
      await until(settled("authenticated"));
      expect(clicks("login")).toBe(2);
    });
    it("fails the step as before when the disabled button has no CAPTCHA beside it", async () => {
      vi.useFakeTimers();
      captchaOnLogin();
      disabledLogin();
      const h = harness({}, { generation: generation() });
      h.recipes.recipe.mockResolvedValue(plain);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => status()?.[0]?.["outcome"] === "retry-limit");
      expect(clicks("login")).toBe(0);
    });
    it("gives a handler's click held after a CAPTCHA's its own two minutes", async () => {
      vi.useFakeTimers();
      fake.state.onExecute = async (message) => {
        const step = (
          message["operation"] as { step: { kind: string; target?: { value: string } } }
        ).step;
        fake.state.executeReply =
          step.kind === "click" && step.target?.value === "login" && fake.state.signs
            ? { ok: false, reason: "captcha" }
            : undefined;
      };
      fake.state.signs = {
        password: true,
        code: false,
        captcha: true,
        captchaUnsolved: true,
        invalid: false,
        alert: false,
      };
      const service = generation();
      const h = harness({}, { passkeys: withPasskey, generation: service });
      h.recipes.recipe.mockResolvedValue(
        parseLoginRecipe({ ...unlearned, handlers: [keyHandler] }),
      );
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      // The person solves the CAPTCHA and presses the button: the page asks for a key.
      fake.state.signs = undefined;
      fake.state.observedPath = toWebauthn.path;
      fake.state.present = new Set(toWebauthn.present);
      fake.state.extracted = { "signed-in": toWebauthn.extracted };
      await until(() => clicks("Use security key") === 1);
      // The handler's button still shows: its hold is two minutes, not a CAPTCHA's ten.
      await vi.advanceTimersByTimeAsync(115_000);
      expect(status()![0]).toMatchObject({ state: "awaiting-result" });
      await until(settled("watching", "challenge"), 10_000);
      expect(service.judge).not.toHaveBeenCalled();
    });
    // The owner on 2026-12-26: wait as long as the page shows the CAPTCHA unsolved.
    it("keeps the click the person's past ten minutes while the CAPTCHA stays unsolved", async () => {
      vi.useFakeTimers();
      captchaOnLogin();
      disabledLogin();
      const unsolved = {
        password: true,
        code: false,
        captcha: true,
        captchaUnsolved: true as const,
        invalid: false,
        alert: false,
      };
      const { captchaUnsolved: _solved, ...passed } = unsolved;
      fake.state.signs = unsolved;
      const service = generation(async () => ({ verdict: "signed-in" }));
      const h = harness({}, { generation: service });
      h.recipes.recipe.mockResolvedValue(plain);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      expect(status()![0]).toMatchObject({ state: "awaiting-result", retries: 0 });
      // The page itself tells when its CAPTCHA passes: the worker reads it about once a minute.
      const reads = () =>
        fake.state.messages.filter((entry) => entry.type === "login.state").length;
      const before = reads();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(reads() - before).toBeLessThanOrEqual(15);
      // The person solves it after 35 minutes: Pateat presses once, as after a quick tick.
      fake.state.signs = passed;
      fake.state.disabled = new Set();
      fake.state.onExecute = async (message) => {
        const step = (
          message["operation"] as { step: { kind: string; target?: { value: string } } }
        ).step;
        if (step.kind !== "click" || step.target?.value !== "login") return;
        fake.state.signs = undefined;
        fake.state.observedPath = "/home";
        fake.state.present = new Set(["logout"]);
        fake.state.extracted = { "signed-in": homePage };
      };
      await until(settled("authenticated"));
      expect(clicks("login")).toBe(2);
    });
    it("ends as a challenge when the button still shows after ten minutes without an unsolved CAPTCHA", async () => {
      vi.useFakeTimers();
      captchaOnLogin();
      const service = generation();
      const h = harness({}, { generation: service });
      h.recipes.recipe.mockResolvedValue(plain);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("login") === 1);
      await vi.advanceTimersByTimeAsync(595_000);
      expect(status()![0]).toMatchObject({ state: "awaiting-result" });
      await until(settled("watching", "challenge"), 10_000);
      expect(service.judge).not.toHaveBeenCalled();
      expect(clicks("login")).toBe(1);
    });
  });
});
