import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LocalSettings, type LoginStep } from "@pateat/contracts";
import type { ManualOfferResponse } from "../manual-wire";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, itemId, target, recipe, uriMatch, liveDefault, harness } =
  createRuntimeTestHarness(fake);

// A failure the site shows after the sign-in ends nothing: the login stays watched, helps
// with the person's own sign-in, and presses sign-in in no tab again (ADR 0029 amendment of
// 2026-12-25).
describe("a login that saw a failure", () => {
  const popup = {
    id: "synthetic-extension",
    url: "chrome-extension://synthetic-extension/popup.html",
  } as never;
  const quiet = { password: false, code: false, captcha: false, invalid: false, alert: false };
  const failing = parseLoginRecipe({
    ...recipe,
    completion: [{ target: target("logout") }],
    rejection: target("rejected"),
    handlers: [
      {
        kind: "totp",
        path: "/two-factor",
        field: target("app-code"),
        target: target("verify"),
      },
      { kind: "passkey", path: "/choose", target: target("use-passkey") },
    ],
  });
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const pressed = () =>
    fake.state.messages.flatMap((entry) => {
      if (entry.type !== "login.execute") return [];
      const { step } = (entry as unknown as { operation: { step: LoginStep } }).operation;
      return [step.kind === "click" ? `click:${step.target.value}` : step.kind];
    });
  async function until(check: () => boolean, maxMs = 60_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  /** Shows a page in tab 1, as the site's answer to what the person did. */
  const shows = (path: string, present: string[]) => {
    fake.state.pageUrl = `${origin}${path}`;
    fake.state.observedPath = path;
    fake.state.present = new Set(present);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.awaited = { ok: true };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = quiet;
    shows("/signin", ["password", "login"]);
    // The site answers the click with an error beside its form.
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind === "click" && step.target.value === "login")
        fake.state.present = new Set(["password", "login", "rejected"]);
    };
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });

  /** Gives the item an authenticator code. */
  function withCode(h: ReturnType<typeof harness>) {
    const original = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const response = await original();
      if (response.ok) {
        const item = response.catalog.connections[0]!.items[0]!;
        item.fields = [
          ...item.fields,
          { id: "login.totp-code", label: "Verification code", name: null, kind: "otp" },
        ] as never;
      }
      return response;
    });
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.totp-code" ? "012345" : "synthetic-secret",
    );
  }

  /** A login in tab 1 that pressed sign-in once and saw the site's error. */
  async function failed(overrides: Partial<LocalSettings> = {}, passkey = false) {
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(overrides, {
      allowedOrigins: [],
      uris: async () => ({ ok: true, data: uriMatch() }),
      passkeys: vi.fn(async () => ({ passkey, discoverable: passkey })),
      report,
    });
    withCode(h);
    h.recipes.recipe.mockResolvedValue(failing);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => status()?.[0]?.["failureShown"] === true);
    expect(status()).toMatchObject([
      { state: "reconciling", outcome: "unknown-submit", settled: true, submissions: 1 },
    ]);
    expect(pressed()).toEqual(["fill", "click:login"]);
    fake.state.messages = [];
    return { h, report };
  }
  const attempts = (report: Awaited<ReturnType<typeof failed>>["report"]) =>
    report.mock.calls.flatMap(([entry]) => (entry.type === "attempt" ? [entry] : []));

  it("enters the code of the sign-in the person pressed, and completes it", async () => {
    const { h, report } = await failed({ siteDefaults: [], bindings: [] });
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind === "click") shows("/home", ["logout"]);
    };
    shows("/two-factor", ["app-code", "verify"]);
    await h.hello({ documentId: "document-code" }, false);
    await until(() => status()?.[0]?.["state"] === "authenticated");
    expect(pressed()).toEqual(["fill", "click:verify"]);
    // The record still says that a failure showed, and the choice of account is not saved:
    // the person may have typed another one.
    expect(attempts(report).at(-1)).toMatchObject({
      state: "authenticated",
      cause: "failure-shown",
    });
    expect(h.store.update).not.toHaveBeenCalled();
    // It does not count toward the limit of logging in again (ADR 0062).
    expect(fake.state.session["pateat.login-relogins.v1"] ?? []).toEqual([]);
  });

  it("completes on a later page that shows the person signed in", async () => {
    const { h } = await failed();
    shows("/home", ["logout"]);
    await h.hello({ documentId: "document-home" }, false);
    await until(() => status()?.[0]?.["state"] === "authenticated");
    expect(pressed()).toEqual([]);
  });

  it("presses sign-in in no other tab, also after its watch", async () => {
    const { h } = await failed({ siteDefaults: [liveDefault()] });
    fake.state.onExecute = undefined;
    for (const [tabId, waited] of [
      [2, 0],
      [3, 11 * 60_000],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop -- the tabs open one after the other
      await vi.advanceTimersByTimeAsync(waited);
      fake.state.tabUrls[tabId] = fake.state.pageUrl;
      const from = { tab: { id: tabId }, documentId: `document-${tabId}` };
      // It fills the form once and leaves the press to the person, then asks.
      // eslint-disable-next-line no-await-in-loop
      expect(await h.hello(from)).toEqual({ ok: true });
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(5000);
      // eslint-disable-next-line no-await-in-loop
      expect(await h.hello(from)).toEqual({ ok: false, reason: "account-asked" });
    }
    expect(pressed()).toEqual(["fill", "fill"]);
  });

  it("never starts again by itself when a CAPTCHA follows the failure", async () => {
    const { h } = await failed();
    fake.state.onExecute = undefined;
    // The first step shows again in a new page of the tab: a login that ended at a
    // challenge would start again there, once (ADR 0027).
    shows("/check", []);
    fake.state.signs = { ...quiet, captcha: true };
    await h.hello({ documentId: "document-check" }, false);
    await vi.advanceTimersByTimeAsync(30_000);
    fake.state.signs = quiet;
    shows("/signin", ["password", "login"]);
    await h.hello({ documentId: "document-again" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(pressed()).toEqual(["fill"]);
    expect(await h.hello({ documentId: "document-again" })).toEqual({
      ok: false,
      reason: "account-asked",
    });
  });

  it("gives way to an account the person starts from the popup in the same page", async () => {
    const { h } = await failed();
    fake.state.onExecute = async () => undefined;
    shows("/signin", ["password", "login"]);
    const offer = (await h.login.handle(
      { version: 1, type: "login.manual.get", tabId: 1 },
      popup,
    )) as ManualOfferResponse;
    if (!offer.ok) throw new Error("No offer");
    const [page] = offer.targets;
    const { id } = status()![0]!;
    fake.state.onReconnect = () => h.hello();
    expect(
      await h.login.handle(
        {
          version: 1,
          type: "login.manual.start",
          requestId: "manual-request",
          document: page!.document,
          scope: page!.scope,
          connectionId: page!.candidates[0]!.connectionId,
          itemId,
        },
        popup,
      ),
    ).toMatchObject({ ok: true });
    await until(() => pressed().includes("click:login"));
    expect(status()).toHaveLength(1);
    expect(status()![0]!["id"]).not.toBe(id);
    expect(status()![0]).not.toHaveProperty("failureShown");
  });

  it("keeps asking after the worker restarts", async () => {
    await failed({ siteDefaults: [liveDefault()] });
    fake.state.openTabs = [1];
    fake.state.onExecute = undefined;
    const restarted = harness({ siteDefaults: [liveDefault()] });
    restarted.recipes.recipe.mockResolvedValue(failing);
    shows("/signin", ["password", "login"]);
    const later = { documentId: "document-later" };
    expect(await restarted.hello(later)).toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(pressed()).toEqual(["fill"]);
    expect(await restarted.hello(later)).toEqual({ ok: false, reason: "account-asked" });
  });

  it("runs no step of its own form after a code the person's sign-in asked for", async () => {
    const h = harness(
      {},
      {
        username: true,
        allowedOrigins: [],
        uris: async () => ({ ok: true, data: uriMatch() }),
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
      },
    );
    withCode(h);
    h.settings.settings.bindings = [
      {
        ...h.settings.settings.bindings[0]!,
        slots: [
          { slot: "username", field: "username" },
          { slot: "password", field: "password" },
        ],
      },
    ] as never;
    h.recipes.recipe.mockResolvedValue(
      parseLoginRecipe({
        ...failing,
        slots: ["username", "password"],
        maxSubmissions: 2,
        steps: [
          {
            kind: "fill",
            path: "/signin",
            fields: [{ slot: "username", target: target("user") }],
          },
          { kind: "click", path: "/signin", target: target("next"), purpose: "advance" },
          {
            kind: "fill",
            path: "/password",
            fields: [{ slot: "password", target: target("password") }],
          },
          { kind: "click", path: "/password", target: target("login"), purpose: "submit" },
        ],
      }),
    );
    shows("/signin", ["user", "next"]);
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind !== "click") return;
      if (step.target.value === "next") fake.state.present = new Set(["user", "next", "rejected"]);
      if (step.target.value === "verify") shows("/password", ["password", "login"]);
    };
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => status()?.[0]?.["failureShown"] === true);
    expect(status()).toMatchObject([{ state: "watching", submissions: 1 }]);
    fake.state.signs = { ...quiet, code: true };
    fake.state.appCode = new Set(["app-code"]);
    shows("/two-factor", ["app-code", "verify"]);
    await h.hello({ documentId: "document-code" }, false);
    await until(() => pressed().includes("click:verify"));
    await vi.advanceTimersByTimeAsync(40_000);
    // The password page after the code is the person's.
    expect(pressed()).toEqual(["fill", "click:next", "fill", "click:verify"]);
    expect(status()).toMatchObject([{ outcome: "unknown-submit", failureShown: true }]);
  });

  it("gives way to the popup while a later page waits under a CAPTCHA", async () => {
    const { h } = await failed();
    fake.state.onExecute = undefined;
    shows("/retry", ["password", "login"]);
    fake.state.signs = { ...quiet, captcha: true, captchaUnsolved: true };
    await h.hello({ documentId: "document-retry" }, false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(
      await h.login.handle({ version: 1, type: "login.manual.get", tabId: 1 }, popup),
    ).not.toMatchObject({ reason: "login-running" });
  });

  it("keeps no proof that the failed login's account signed in", async () => {
    const { h } = await failed();
    shows("/home", ["logout"]);
    await h.hello({ documentId: "document-home" }, false);
    await until(() => status()?.[0]?.["state"] === "authenticated");
    await vi.advanceTimersByTimeAsync(1000);
    expect(fake.state.session["pateat.confirm-fills.v1"] ?? []).toEqual([]);
  });

  it("leaves a passkey button on a later page to the person", async () => {
    const { h } = await failed({}, true);
    shows("/choose", ["use-passkey"]);
    await h.hello({ documentId: "document-choose" }, false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(pressed()).toEqual([]);
  });

  it("does not take the first failure's element for the answer to a code", async () => {
    const { h } = await failed();
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      // The site answers in place, a while after the press.
      if (step.kind === "click") setTimeout(() => shows("/two-factor", ["logout"]), 700);
    };
    shows("/two-factor", ["app-code", "verify", "rejected"]);
    await h.hello({ documentId: "document-code" }, false);
    await until(() => pressed().includes("click:verify"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(status()).toMatchObject([{ state: "authenticated" }]);
  });
});
