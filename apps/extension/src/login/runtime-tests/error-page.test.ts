import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginStep } from "@pateat/contracts";
import { createLoginBadge, memoryBadgeStorage } from "../badge";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, uriMatch, harness } = createRuntimeTestHarness(fake);

// A site that answers the submission with an HTTP error page, such as "Access Denied",
// is named to the person and in the log; the login goes on as for any page (ADR 0029
// amendment of 2026-12-25).
describe("an error page the site answers the submission with", () => {
  const popup = {
    id: "synthetic-extension",
    url: "chrome-extension://synthetic-extension/popup.html",
  } as never;
  const quiet = { password: false, code: false, captcha: false, invalid: false, alert: false };
  const generated = parseLoginRecipe({ ...recipe, id: "gen-synthetic" });
  /** A page the judge can be asked about, with one button. */
  const describable = {
    "signed-in": {
      ok: true,
      observation: {
        version: 1,
        origin,
        path: "/action",
        language: "en",
        complete: true,
        candidates: [{ id: "c1", role: "button", target: target("other"), label: "Back" }],
      },
    },
  };
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const presses = () =>
    fake.state.messages.filter(
      (entry) =>
        entry.type === "login.execute" &&
        (entry as unknown as { operation: { step: LoginStep } }).operation.step.kind === "click",
    ).length;
  async function until(check: () => boolean, maxMs = 60_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }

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
    fake.state.loaded = true;
    fake.state.errorStatus = undefined;
    fake.state.refusedStatus = undefined;
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
  });
  afterEach(() => {
    vi.useRealTimers();
    fake.state.errorStatus = undefined;
    fake.state.refusedStatus = undefined;
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  /**
   * A login whose press the site answers after `afterMs` with a new document at `/action`
   * of the given error status, which shows nothing to describe unless `described`.
   */
  async function answered(
    errorStatus: number | undefined,
    options: {
      afterMs?: number;
      described?: boolean;
      signs?: typeof quiet;
      /** The page stays, with these signs. */
      stays?: typeof quiet;
      verdict?: Awaited<ReturnType<LoginGeneration["judge"]>>;
    } = {},
  ) {
    const badge = createLoginBadge({
      setBadge: async () => undefined,
      storage: memoryBadgeStorage(),
    });
    const report = vi.fn((entry: LoginReport) => badge.observe(entry));
    const judge = vi.fn(async () => options.verdict ?? ({ verdict: "unclear" } as const));
    const h = harness(
      { siteDefaults: [], bindings: [] },
      {
        allowedOrigins: [],
        uris: async () => ({ ok: true, data: uriMatch() }),
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
        badge,
        report,
        generation: {
          available: async () => true,
          generate: async () => ({ outcome: "abstained", reason: "ambiguous" }),
          generateEntry: async () => ({ outcome: "abstained", reason: "ambiguous" }),
          slotFields: async () => undefined,
          judge,
        } as never,
      },
    );
    h.recipes.recipe.mockResolvedValue(generated);
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as { step: LoginStep }).step.kind !== "click") return;
      if (options.stays) {
        fake.state.signs = options.stays;
        return;
      }
      setTimeout(() => {
        fake.state.gone.add("synthetic-document");
        fake.state.pageUrl = `${origin}/action`;
        fake.state.observedPath = "/action";
        fake.state.present = new Set();
        fake.state.errorStatus = errorStatus;
        if (options.signs) fake.state.signs = options.signs;
        if (options.described) fake.state.extracted = describable;
        void h.hello({ documentId: "document-answer" }, false);
      }, options.afterMs ?? 0);
    };
    expect(await h.hello()).toEqual({ ok: true });
    const states = () =>
      report.mock.calls.flatMap(([entry]) => (entry.type === "state" ? [entry] : []));
    const shown = () => h.login.handle({ version: 1, type: "login.status.get", tabId: 1 }, popup);
    return { h, judge, states, shown };
  }

  it.each([
    ["while the result is read", 0],
    ["once the login is already watched", 8000],
  ])(
    "is named to the popup and the log, and the login stays unknown (%s)",
    async (_label, afterMs) => {
      const { judge, states, shown } = await answered(403, { afterMs });
      await until(
        () => states().at(-1)?.errorStatus === 403 && status()?.[0]?.["settled"] === true,
      );
      expect(status()).toMatchObject([
        { state: "reconciling", outcome: "unknown-submit", settled: true, submissions: 1 },
      ]);
      expect(states().at(-1)).toMatchObject({ decision: "judge", errorStatus: 403 });
      expect(judge).not.toHaveBeenCalled();
      expect(status()![0]).not.toHaveProperty("failureShown");
      await vi.advanceTimersByTimeAsync(1000);
      expect(await shown()).toMatchObject({ login: { outcome: "unknown-submit", errorPage: 403 } });
      expect(presses()).toBe(1);
    },
  );

  it("is not named to the service, whatever the judge answers", async () => {
    const { judge } = await answered(503, { described: true });
    await until(() => judge.mock.calls.length > 0);
    await vi.advanceTimersByTimeAsync(5000);
    const sent = JSON.stringify(judge.mock.calls);
    expect(sent).toContain("/action");
    expect(sent).not.toContain("503");
    expect(sent).not.toMatch(/error(?:Status|Page)/u);
  });

  it.each([0, 8000])(
    "is named too when the page was judged without an answer, after %i ms, until a later page",
    async (afterMs) => {
      const { h, judge, shown } = await answered(403, {
        afterMs,
        described: true,
        verdict: { verdict: "unclear", reason: "failed" },
      });
      await until(() => judge.mock.calls.length > 0 && status()?.[0]?.["settled"] === true);
      await vi.advanceTimersByTimeAsync(3000);
      const { login } = (await shown()) as { login?: Record<string, unknown> };
      expect(login).toMatchObject({ outcome: "unknown-submit", errorPage: 403 });
      // Nor does the form of the page before it still show.
      expect(login).not.toHaveProperty("formShown");
      fake.state.gone.add("document-answer");
      fake.state.pageUrl = `${origin}/home`;
      fake.state.observedPath = "/home";
      fake.state.errorStatus = undefined;
      fake.state.refusedStatus = undefined;
      await h.hello({ documentId: "document-home" }, false);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await shown()).not.toHaveProperty("login.errorPage");
    },
  );

  // As UNIQLO's login page on 2026-12-30 (#2590): its script's request came back with 429,
  // and the page kept its form beside a message that no rule reads as a failure.
  describe("a request of the page's own that the site refuses", () => {
    const form = { ...quiet, password: true };
    const refused = async (signs: typeof quiet) => {
      const login = await answered(undefined, { stays: signs });
      fake.state.refusedStatus = 429;
      await until(() => status()?.[0]?.["settled"] === true, 200_000);
      await vi.advanceTimersByTimeAsync(1000);
      return login;
    };

    it("is named while the form still shows, and the login stays unknown", async () => {
      const { judge, states, shown } = await refused(form);
      expect(status()).toMatchObject([{ outcome: "unknown-submit", submissions: 1 }]);
      expect(status()![0]).not.toHaveProperty("failureShown");
      expect(states().at(-1)).toMatchObject({ s1: true, errorStatus: 429 });
      expect(judge).not.toHaveBeenCalled();
      expect(await shown()).toMatchObject({ login: { errorPage: 429, formShown: true } });
      const followed = fake.state.messages.filter((entry) => "responses" in entry);
      expect(followed).toMatchObject([
        { responses: "login.example", operation: { step: { kind: "click", purpose: "submit" } } },
      ]);
    });

    it("is not named beside a failure that the page shows", async () => {
      const { states } = await answered(undefined, { stays: { ...form, alert: true } });
      fake.state.refusedStatus = 429;
      await until(() => status()?.[0]?.["failureShown"] === true, 200_000);
      expect(states().at(-1)).not.toHaveProperty("errorStatus");
    });
  });

  it("completes when the judge finds the page signed in, whatever its status", async () => {
    // Some sites serve every page of a single-page app with a 404.
    await answered(404, { described: true, verdict: { verdict: "signed-in" } });
    await until(() => status()?.[0]?.["state"] === "authenticated");
    expect(status()![0]).not.toHaveProperty("failureShown");
  });

  it("changes nothing for a page that asks for another sign-in step", async () => {
    const { states } = await answered(401, { signs: { ...quiet, code: true } });
    await until(() => states().some((entry) => entry.decision === "continuing"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(states().at(-1)).not.toHaveProperty("errorStatus");
    expect(status()?.[0]).not.toHaveProperty("failureShown");
  });

  it("leaves a page with no error status watched, as before", async () => {
    const { shown } = await answered(undefined);
    await until(() => status()?.[0]?.["settled"] === true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(status()?.[0]).not.toHaveProperty("failureShown");
    expect(await shown()).not.toHaveProperty("login.errorPage");
  });
});
