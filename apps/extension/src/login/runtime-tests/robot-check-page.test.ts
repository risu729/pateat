import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginStep } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, uriMatch, harness } = createRuntimeTestHarness(fake);

// A robot check that answers in place of the page after a step, as Cloudflare's did at OpenAI's
// authenticator page on 2026-12-29 (#2559): the login waits for the site's page, which comes as
// a new document at the same URL (ADR 0029 amendment of 2026-12-30).
describe("a page that is only a robot check after a login's step", () => {
  const quiet = { password: false, code: false, captcha: false, invalid: false, alert: false };
  const checking = { ...quiet, captcha: true, captchaUnsolved: true, robotCheck: true };
  const { completion: _completion, ...plain } = recipe;
  const coded = parseLoginRecipe({
    ...plain,
    handlers: [{ kind: "totp", path: "/otp", field: target("otp-code"), target: target("verify") }],
  });
  /** What the tab shows once the sign-in was pressed, in a new document. */
  type Page = { path: string; at?: string; present: string[]; signs: object };
  const checkAt = (path: string, at = origin): Page => ({ path, at, present: [], signs: checking });
  const codePage: Page = {
    path: "/otp",
    present: ["otp-code", "verify"],
    signs: { ...quiet, code: true },
  };

  beforeEach(() => {
    vi.useFakeTimers();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.unusable = new Set();
    fake.state.appCode = new Set(["otp-code"]);
    fake.state.awaited = { ok: true };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = quiet;
    fake.state.loaded = true;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  const login = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined)?.[0];
  const waiting = () => ["awaiting-result", "reconciling"].includes(String(login()?.["state"]));
  const executed = () =>
    fake.state.messages.flatMap((entry) => {
      if (entry.type !== "login.execute") return [];
      const { step } = (entry as unknown as { operation: { step: LoginStep } }).operation;
      return [
        step.kind === "fill"
          ? `fill:${step.fields.map(({ slot }) => slot).join(",")}`
          : `click:${(step as { target: { value: string } }).target.value}`,
      ];
    });
  async function until(check: () => boolean, maxMs = 120_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }

  function worker() {
    let alarm: ReturnType<typeof setTimeout> | undefined;
    const reports: LoginReport[] = [];
    const judge = vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "challenge" }));
    const h = harness(
      {},
      {
        report: (entry: LoginReport) => reports.push(entry),
        allowedOrigins: [],
        uris: async () => ({ ok: true, data: uriMatch() }),
        // As the browser's alarm for the login's wait for the site.
        siteWait(at) {
          clearTimeout(alarm);
          if (at !== undefined)
            alarm = setTimeout(() => void h.login.siteWaitDue(), Math.max(0, at - Date.now()));
        },
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
        generation: {
          available: vi.fn<LoginGeneration["available"]>(async () => true),
          generate: vi.fn<LoginGeneration["generate"]>(),
          generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
          judge,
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
    let shown = "synthetic-document";
    let count = 0;
    const show = (page: Page) => {
      const at = page.at ?? origin;
      fake.state.gone.add(shown);
      count += 1;
      shown = `page-${count}`;
      fake.state.pageUrl = `${at}${page.path}`;
      fake.state.observedPath = page.path;
      fake.state.present = new Set(page.present);
      fake.state.signs = page.signs as never;
      // A page the judge could be asked about, as the check's was.
      fake.state.extracted = {
        "signed-in": {
          ok: true,
          observation: {
            version: 1,
            origin: at,
            path: page.path,
            language: "en",
            complete: true,
            headings: ["Performing security verification"],
            candidates: [{ id: "c1", role: "button", target: target("other"), label: "Other" }],
          },
        },
      };
      return h.hello(
        { documentId: shown, url: fake.state.pageUrl, ...(page.at ? { origin: at } : {}) },
        false,
      );
    };
    return { h, reports, judge, show };
  }

  /** A login whose sign-in was pressed, which the site answered with `first`. */
  async function pressed(first: Page) {
    const made = worker();
    let answered = false;
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind !== "click" || step.target.value !== "login") return;
      setTimeout(() => {
        answered = true;
        void made.show(first);
      }, 0);
    };
    expect(await made.h.hello()).toEqual({ ok: true });
    await until(() => answered);
    return made;
  }

  it.each([
    ["at once", 2_000],
    ["after the person solved it, long after", 20 * 60_000],
  ])(
    "waits, unjudged, and types the code of the page after it (%s)",
    async (_label, ms) => {
      const { reports, judge, show } = await pressed(checkAt("/otp"));
      await vi.advanceTimersByTimeAsync(ms);
      expect(login()).not.toHaveProperty("watch");
      expect(["awaiting-result", "reconciling"]).toContain(login()!["state"]);
      if (ms > 60_000)
        expect(reports).toContainEqual(
          expect.objectContaining({ type: "attempt", cause: "captcha-shown" }),
        );
      // It is checked twice in a row.
      void show(checkAt("/otp"));
      await vi.advanceTimersByTimeAsync(ms);
      expect(judge).not.toHaveBeenCalled();
      void show(codePage);
      await until(() => executed().includes("click:verify"));
      expect(executed()).toEqual(["fill:password", "click:login", "fill:totp", "click:verify"]);
      expect(judge).not.toHaveBeenCalled();
    },
    20_000,
  );

  it.each([1_000, 60_000])(
    "reads the sign-in form after one of %i ms as the site's answer to the step",
    async (ms) => {
      const { judge, show } = await pressed(checkAt("/signin"));
      await vi.advanceTimersByTimeAsync(ms);
      void show({
        path: "/signin",
        present: ["password", "login"],
        signs: { ...quiet, password: true },
      });
      await until(() => login()?.["failureShown"] === true, 60_000);
      expect(executed()).toEqual(["fill:password", "click:login"]);
      expect(judge).not.toHaveBeenCalled();
    },
  );

  it("completes on the page of another origin after a check there", async () => {
    const { reports, judge, show } = await pressed(checkAt("/home", "https://app.login.example"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(login()).not.toHaveProperty("watch");
    expect(reports).toContainEqual(
      expect.objectContaining({ type: "move", reason: "robot-check", kept: true }),
    );
    void show({ path: "/home", at: "https://app.login.example", present: [], signs: quiet });
    await until(() => login()?.["state"] === "authenticated", 20_000);
    expect(judge).not.toHaveBeenCalled();
  });

  it("ends on a quiet page of another origin the person opens instead of a long check", async () => {
    const { judge, show } = await pressed(checkAt("/otp"));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    void show({ path: "/", at: "https://elsewhere.example", present: [], signs: quiet });
    await until(() => ["blocked", "authenticated"].includes(String(login()?.["state"])));
    expect(login()).toMatchObject({ state: "blocked", outcome: "left-origin" });
    expect(judge).not.toHaveBeenCalled();
  }, 30_000);

  it("offers the login's passkey to no page of another origin after a long check", async () => {
    const { h } = await pressed(checkAt("/otp"));
    await vi.advanceTimersByTimeAsync(60_000);
    // It asks before it announces itself, while the check is still the tab's known page.
    const elsewhere = "https://elsewhere.example";
    h.login.passkeyRequested(1, elsewhere);
    expect(await h.login.movedLogin(1, elsewhere, "elsewhere-document")).toBeUndefined();
  });

  it("reads no failure from the sign-in page the person opens instead of the check", async () => {
    const { show } = await pressed(checkAt("/otp"));
    await vi.advanceTimersByTimeAsync(60_000);
    void show({
      path: "/signin",
      present: ["password", "login"],
      signs: { ...quiet, password: true },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(login()).toBeDefined();
    expect(login()).not.toHaveProperty("failureShown");
    expect(executed()).toEqual(["fill:password", "click:login"]);
  });

  it("does not judge it while the login is watched, and goes on with the page after it", async () => {
    const { reports, judge, show } = await pressed({ path: "/wait", present: [], signs: quiet });
    await until(() => login()?.["watch"] !== undefined);
    const { length } = judge.mock.calls;
    void show(checkAt("/otp"));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(judge.mock.calls).toHaveLength(length);
    // Nor is its code said to be missing there.
    expect(reports).not.toContainEqual(expect.objectContaining({ type: "handler" }));
    void show(codePage);
    await until(() => executed().includes("click:verify"));
  });

  it("keeps waiting on one that never passes, until the tab is closed", async () => {
    const { reports, judge } = await pressed(checkAt("/otp"));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    const shown = () =>
      reports.filter((entry) => entry.type === "attempt" && entry.cause === "captcha-shown");
    expect(waiting()).toBe(true);
    // Said once, however long; nothing is asked, typed or pressed.
    expect(shown()).toHaveLength(1);
    expect(judge).not.toHaveBeenCalled();
    expect(executed()).toEqual(["fill:password", "click:login"]);
    // The person gives up on it.
    for (const listener of fake.state.removed) listener(1);
    await until(() => login() === undefined || login()!["state"] === "blocked");
    expect(login()?.["outcome"]).not.toBe("authenticated");
    expect(judge).not.toHaveBeenCalled();
  }, 30_000);

  it("ends one on another origin that never passes with the login's wait for the site", async () => {
    const { judge } = await pressed(checkAt("/home", "https://app.login.example"));
    await vi.advanceTimersByTimeAsync(140_000);
    expect(login()?.["state"]).not.toBe("blocked");
    await until(() => login()?.["state"] === "blocked", 30_000);
    expect(login()).toMatchObject({ outcome: "left-origin" });
    expect(judge).not.toHaveBeenCalled();
  });

  it("starts the login on the page after one that was the tab's first page", async () => {
    const { h, judge, show } = worker();
    void show(checkAt("/signin"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(login()).toBeUndefined();
    expect(executed()).toEqual([]);
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind === "click" && step.target.value === "login")
        setTimeout(() => void show(codePage), 0);
    };
    fake.state.present = new Set(["password", "login"]);
    fake.state.signs = { ...quiet, password: true } as never;
    expect(await h.hello({ documentId: "sign-in-document" })).toEqual({ ok: true });
    await until(() => executed().includes("click:verify"));
    expect(executed()).toEqual(["fill:password", "click:login", "fill:totp", "click:verify"]);
    expect(judge).not.toHaveBeenCalled();
  });
});
