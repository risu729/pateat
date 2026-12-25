import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginStep } from "@pateat/contracts";
import { WATCH_MS, WATCH_RENEW_MS } from "../runtime/constants";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, sender, harness } = createRuntimeTestHarness(fake);

// KrisFlyer's sign-in of 2026-12-25 (#2372): the submitted password led to a robot check,
// which the person may solve only after the login's ten-minute watch ran out. The page after
// it, which asks for a code, goes on with the login (ADR 0027 amendment of 2026-12-25).
describe("a page that stopped the login and is left only after its watch ran out", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.disabled = new Set();
    fake.state.codeSent = new Set();
    fake.state.appCode = new Set();
    fake.state.awaited = { ok: true };
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    fake.state.hiddenInputs = new Set();
    fake.state.modal = false;
    fake.state.closedDialog = false;
    fake.state.openTabs = [1];
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: LoginStep }).step;
      if (step.kind === "click" && step.target.value === "login") open("/blocked");
    };
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  const { completion: _completion, ...plain } = recipe;
  const coded = parseLoginRecipe({
    ...plain,
    handlers: [{ kind: "totp", path: "/otp", field: target("otp-code"), target: target("verify") }],
  });
  /** The robot check's page cannot be described, so the login's result is unknown. */
  let unread = false;
  /** Shows the robot check, a page without a sign-in input, or the code page. */
  function open(path: "/blocked" | "/news" | "/otp") {
    const code = path === "/otp";
    fake.state.pageUrl = `${origin}${path}`;
    fake.state.observedPath = path;
    fake.state.present = new Set(code ? ["otp-code", "verify"] : ["continue"]);
    fake.state.appCode = new Set(code ? ["otp-code"] : []);
    fake.state.signs = () => ({
      password: false,
      code,
      captcha: false,
      invalid: false,
      alert: false,
      username: false,
    });
    fake.state.extracted = {
      "signed-in":
        unread && !code
          ? { ok: false, error: "no-candidates" }
          : {
              ok: true,
              observation: {
                version: 1,
                origin,
                path,
                language: "en",
                complete: true,
                headings: ["Access Blocked"],
                candidates: [
                  { id: "c1", role: "button", target: target("continue"), label: "Continue" },
                ],
              },
            },
    };
  }
  const login = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined)?.[0];
  const fills = (slot: string) =>
    fake.state.messages.filter(
      (entry) =>
        entry.type === "login.execute" && entry.values?.some((value) => value.slot === slot),
    ).length;
  async function until(check: () => boolean, maxMs = 120_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  function worker() {
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      {},
      {
        report,
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
        generation: {
          available: vi.fn<LoginGeneration["available"]>(async () => true),
          generate: vi.fn<LoginGeneration["generate"]>(),
          generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
          judge: vi.fn<LoginGeneration["judge"]>(async (...args) => {
            args[4]?.();
            return { verdict: "challenge" };
          }),
          slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
        },
      },
    );
    h.recipes.recipe.mockResolvedValue(coded);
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
    return { h, report };
  }
  /** A login stopped at the robot check: at a `challenge` as the judge says, or unknown. */
  async function stopped(outcome: "challenge" | "unknown-submit") {
    unread = outcome === "unknown-submit";
    const { h, report } = worker();
    expect(await h.hello()).toEqual({ ok: true });
    // The robot check shows in a new document, where the login stops.
    await until(() => fake.state.pageUrl.endsWith("/blocked"));
    await h.hello({ documentId: "blocked" }, false);
    await until(() => login()?.["watch"] !== undefined);
    expect(login()!["outcome"]).toBe(outcome);
    const watch = login()!["watch"] as { since: number; documentId: string };
    expect(watch.documentId).toBe((login()!["document"] as { documentId: string }).documentId);
    return { h, report, since: watch.since };
  }
  /** Moves the time to `ms` after the watch began; the alarm ends a watch that ran out. */
  async function at({ h, since }: Awaited<ReturnType<typeof stopped>>, ms: number) {
    vi.setSystemTime(since + ms);
    await h.login.siteWaitDue();
  }

  it.each(["challenge", "unknown-submit"] as const)(
    "types the code of the page after it, and no password (%s)",
    async (outcome) => {
      const run = await stopped(outcome);
      await at(run, WATCH_MS + 120_000);
      expect(login()).toMatchObject({ state: "blocked" });
      const passwords = fills("password");
      open("/otp");
      await run.h.hello({ documentId: "otp" }, false);
      await until(() => fills("totp") > 0);
      expect(run.report).toHaveBeenCalledWith(
        expect.objectContaining({ type: "attempt", reason: "watch-renewed", watched: true }),
      );
      await vi.advanceTimersByTimeAsync(20_000);
      expect(fills("totp")).toBe(1);
      expect(fills("password")).toBe(passwords);
    },
  );

  it("types it after the worker restarted too", async () => {
    const run = await stopped("challenge");
    await at(run, WATCH_MS + 1);
    // A stopped worker handles no more events and keeps only what it stored.
    const now = Date.now();
    vi.clearAllTimers();
    vi.setSystemTime(now);
    fake.state.removed.length = 0;
    fake.state.replaced.length = 0;
    const { h } = worker();
    expect(await h.login.active()).toBe(false);
    open("/otp");
    await h.hello({ documentId: "otp" }, false);
    await until(() => fills("totp") > 0);
    expect(fills("totp")).toBe(1);
  });

  it("types nothing an hour after the watch began", async () => {
    const run = await stopped("challenge");
    await at(run, WATCH_RENEW_MS);
    open("/otp");
    expect(await run.h.hello({ documentId: "otp" }, false)).toMatchObject({
      ok: false,
      reason: "login-stopped",
    });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fills("totp")).toBe(0);
  });

  it("types nothing when the tab had left the page that stopped it before the end", async () => {
    const run = await stopped("challenge");
    open("/news");
    await run.h.hello({ documentId: "news" }, false);
    await vi.advanceTimersByTimeAsync(5_000);
    await at(run, WATCH_MS + 1);
    expect(login()).toMatchObject({ state: "blocked" });
    open("/otp");
    expect(await run.h.hello({ documentId: "otp" }, false)).toMatchObject({ ok: false });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fills("totp")).toBe(0);
  });

  it("watches it again once only", async () => {
    const run = await stopped("challenge");
    await at(run, WATCH_MS + 1);
    open("/news");
    await run.h.hello({ documentId: "news" }, false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(login()).toMatchObject({ state: "watching" });
    await at(run, 2 * WATCH_MS + 60_000);
    expect(login()).toMatchObject({ state: "blocked", outcome: "challenge" });
    open("/otp");
    await run.h.hello({ documentId: "otp" }, false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fills("totp")).toBe(0);
  });

  it("watches it again once only when the page after it was refused", async () => {
    const run = await stopped("challenge");
    await at(run, WATCH_MS + 1);
    const original = run.h.store.handle.getMockImplementation()!;
    run.h.store.handle.mockImplementation(async () => {
      const response = await original();
      if (response.ok) response.catalog.connections[0]!.state = "locked" as never;
      return response;
    });
    open("/news");
    expect(await run.h.hello({ documentId: "news" }, false)).toMatchObject({ ok: false });
    expect(login()).toMatchObject({ state: "watching" });
    await at(run, 2 * WATCH_MS + 60_000);
    expect(login()).toMatchObject({ state: "blocked", outcome: "challenge" });
    run.h.store.handle.mockImplementation(original);
    open("/otp");
    await run.h.hello({ documentId: "otp" }, false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fills("totp")).toBe(0);
  });

  it("types nothing once the tab had shown another site in between", async () => {
    const run = await stopped("challenge");
    await at(run, WATCH_MS + 1);
    const elsewhere = "https://elsewhere.example";
    fake.state.pageUrl = `${elsewhere}/`;
    await run.h.hello(
      { documentId: "elsewhere", url: `${elsewhere}/`, origin: elsewhere } as never,
      false,
    );
    open("/otp");
    await run.h.hello({ documentId: "otp" }, false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(login()).toMatchObject({ state: "blocked", lapsedWatch: { next: "elsewhere" } });
    expect(fills("totp")).toBe(0);
  });

  it("types nothing when the page had gone on in place before the end", async () => {
    const run = await stopped("unknown-submit");
    await vi.advanceTimersByTimeAsync(5_000);
    // A single-page site takes another route without a new document.
    open("/news");
    await run.h.login.handle(
      { version: 1, type: "login.document.moved", token: "synthetic-token" },
      sender({ documentId: "blocked" }),
    );
    await vi.advanceTimersByTimeAsync(20_000);
    expect(login()).toMatchObject({ watch: { path: "/news", last: true } });
    await at(run, WATCH_MS + 1);
    open("/otp");
    await run.h.hello({ documentId: "otp" }, false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fills("totp")).toBe(0);
  });
});
