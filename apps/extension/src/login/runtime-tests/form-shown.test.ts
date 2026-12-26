import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLoginBadge, memoryBadgeStorage } from "../badge";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { notePage } = await import("../runtime/reconcile");
const { frameKey } = await import("../runtime/steps");
const { origin, harness } = createRuntimeTestHarness(fake);

const noSigns = { password: false, code: false, captcha: false, invalid: false, alert: false };
const popup = {
  id: "synthetic-extension",
  url: "chrome-extension://synthetic-extension/popup.html",
} as never;

describe("a sign-in form still shown after the submission (ADR 0029)", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.messages = [];
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.onExecute = undefined;
    fake.state.tabUrls = {};
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["user", "password", "login"]);
    fake.state.hiddenInputs = new Set();
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = { ...noSigns, password: true };
    fake.state.loaded = true;
  });

  function start() {
    const badge = createLoginBadge({
      setBadge: async () => undefined,
      storage: memoryBadgeStorage(),
    });
    const report = vi.fn((entry: LoginReport) => badge.observe(entry));
    const h = harness({}, { badge, report, username: true });
    const status = () => h.login.handle({ version: 1, type: "login.status.get", tabId: 1 }, popup);
    const settled = () =>
      vi.waitFor(
        () =>
          expect(report).toHaveBeenCalledWith(
            expect.objectContaining({
              type: "attempt",
              outcome: "unknown-submit",
              cause: "sign-in-shown",
              settled: true,
            }),
          ),
        { timeout: 6_000 },
      );
    return { h, status, settled };
  }

  it("tells the popup at once, while the login stays watched", async () => {
    const { h, status, settled } = start();
    expect(await h.hello()).toEqual({ ok: true });
    await settled();
    await vi.waitFor(async () =>
      expect(await status()).toMatchObject({
        login: {
          state: "reconciling",
          outcome: "unknown-submit",
          settled: true,
          formShown: true,
        },
      }),
    );
    expect(fake.state.storage["pateat.login-attempts.v5"]).toMatchObject([
      { state: "reconciling", watch: expect.any(Object) },
    ]);
  }, 10_000);

  it("takes it back when a later page of the login asks for something else", async () => {
    const { h, status, settled } = start();
    // The step's own document, so the login is watched and its next page read.
    expect(await h.hello()).toEqual({ ok: true });
    await settled();
    await vi.waitFor(async () => expect(await status()).toHaveProperty("login.formShown", true));
    fake.state.signs = { ...noSigns, password: true, captcha: true };
    await h.hello({ documentId: "later" }, false);
    await vi.waitFor(
      async () => {
        expect(await status()).toMatchObject({ login: { outcome: "unknown-submit" } });
        expect(await status()).not.toHaveProperty("login.formShown");
      },
      { timeout: 6_000 },
    );
  }, 15_000);

  it("says so only of a login on the password route", () => {
    const formShown = vi.fn();
    const note = (route: string) => {
      const live = { document: { tabId: 1, frameId: 0, documentId: "synthetic-document" } };
      const run = { live, metadata: { route } };
      const rt = {
        options: {},
        badge: { formShown },
        sso: { children: new Map() },
        attempts: new Map([[1, run]]),
        documents: new Map([[frameKey(live.document), live]]),
      };
      notePage(rt as never, run as never, {
        decision: "unknown",
        confirmed: false,
        formShown: true,
      });
    };
    for (const route of ["passkey", "sso", "sent"]) note(route);
    expect(formShown).not.toHaveBeenCalled();
    note("password");
    expect(formShown).toHaveBeenCalledExactlyOnceWith(1, true);
  });

  it.each([
    ["only keeps the form hidden", ["user", "password", "login"], noSigns],
    ["also shows a CAPTCHA", [], { ...noSigns, password: true, captcha: true }],
    ["also asks for a code", [], { ...noSigns, password: true, code: true }],
    ["names the account", [], { ...noSigns, password: true, username: true }],
  ])(
    "does not say so of a page that %s",
    async (_label, hidden, signs) => {
      const { h, status } = start();
      fake.state.onExecute = async (message) => {
        const step = (message["operation"] as { step: { kind: string } }).step;
        if (step.kind !== "click") return;
        fake.state.hiddenInputs = new Set(hidden);
        fake.state.signs = signs;
      };
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(
        async () => expect(await status()).toMatchObject({ login: { outcome: expect.anything() } }),
        { timeout: 6_000 },
      );
      expect(await status()).not.toHaveProperty("login.formShown");
    },
    10_000,
  );
});
