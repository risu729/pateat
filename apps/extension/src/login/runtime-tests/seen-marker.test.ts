import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import { createLoginBadge, memoryBadgeStorage } from "../badge";
import { SEEN_MARKER_MS } from "../runtime/constants";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, harness } = createRuntimeTestHarness(fake);

const noSigns = {
  password: false,
  code: false,
  captcha: false,
  invalid: false,
  alert: false,
  username: false,
};
const STORED = "pateat.login-seen-markers.v1";
const marker = "authenticated";
/** Another layout of the recipe, with a signed-in marker of its own. */
const other = parseLoginRecipe({
  ...recipe,
  layout: "2",
  completion: [{ target: target("positions") }],
});

// A site's fixed menu shows its sign-out link, a learned signed-in marker, to anyone (#2564).
describe("a signed-in marker the page showed before the login (ADR 0029, amended 2026-12-30)", () => {
  /** Whether the submitted sign-in went through: the site then shows no form. */
  let accepted = false;
  beforeEach(() => {
    vi.useFakeTimers();
    accepted = false;
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.gone = new Set();
    fake.state.hiddenInputs = new Set();
    fake.state.extracted = {};
    fake.state.loaded = true;
    fake.state.errorStatus = undefined;
    fake.state.openTabs = [1, 2];
    fake.state.executeReply = undefined;
    fake.state.onExecute = undefined;
    show("/signin");
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0)) for (const id of [1, 2]) listener(id);
    fake.state.replaced.length = 0;
    fake.state.windowRemoved.length = 0;
  });

  /** Makes the tabs show `path`: the sign-in form, or a page with what `has` names. */
  function show(
    path: string,
    has: {
      marker?: boolean;
      /** The marker of the other layout. */
      other?: boolean;
      username?: boolean;
      code?: boolean;
      form?: boolean;
    } = {},
  ) {
    const form = path === "/signin" || has.form === true;
    fake.state.pageUrl = `${origin}${path}`;
    fake.state.observedPath = path;
    fake.state.present = new Set([
      ...(form ? ["user", "password", "login"] : ["continue"]),
      ...(has.marker ? [marker] : []),
      ...(has.other ? ["positions"] : []),
    ]);
    fake.state.signs = {
      ...noSigns,
      password: form,
      code: has.code === true,
      username: has.username === true,
    };
  }
  function worker() {
    const badge = createLoginBadge({
      setBadge: async () => undefined,
      storage: memoryBadgeStorage(),
    });
    const report = vi.fn((entry: LoginReport) => badge.observe(entry));
    const judge = vi.fn<LoginGeneration["judge"]>(async (...args) => {
      args[4]?.();
      return { verdict: "signed-in" };
    });
    const tell = vi.fn(async () => undefined);
    const h = harness(
      {},
      {
        badge,
        report,
        username: true,
        agentAccounts: { named: async () => [], tell },
        generation: {
          available: vi.fn<LoginGeneration["available"]>(async () => true),
          generate: vi.fn<LoginGeneration["generate"]>(),
          generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
          judge,
          slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
        },
      },
    );
    // As the store answers: by the page, or for the recipe a login of the tab goes on with.
    h.recipes.recipe.mockImplementation((async (at: string, path: string, id?: string) =>
      at === origin && (path === "/signin" || id === recipe.id)
        ? recipe
        : undefined) as typeof h.recipes.recipe);
    h.recipes.routes.mockImplementation(async (at) => (at === origin ? [recipe, other] : []));
    Object.assign(h.recipes, { layoutsOf: async () => [recipe, other] });
    return { ...h, badge, report, judge, tell };
  }
  type Worker = ReturnType<typeof worker>;

  const login = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined)?.at(
      -1,
    );
  const seen = () => (fake.state.session[STORED] ?? []) as { path: string; incognito: boolean }[];
  async function until(check: () => boolean, maxMs = 60_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  const passes = (ms = 15_000) => vi.advanceTimersByTimeAsync(ms);
  /** The tab opens `path` in a new document, and its page is read. */
  async function opens(
    h: Worker,
    path: string,
    has: Parameters<typeof show>[1],
    { documentId = `page:${path.slice(1)}`, tabId = 1 } = {},
  ) {
    show(path, has);
    const tab = { id: tabId, incognito: fake.state.incognito.has(tabId) };
    await h.hello({ url: `${origin}${path}`, documentId, tab }, false);
    await passes(1_000);
  }
  /** A login whose sent form still shows: its result is unknown, and it is watched. */
  async function submitted(h: Worker) {
    show("/signin");
    expect(await h.hello({ documentId: "signin" })).toEqual({ ok: true });
    await until(() => login()?.["watch"] !== undefined);
    expect(login()).toMatchObject({ state: "reconciling", outcome: "unknown-submit" });
  }
  /** A login whose form is followed by a page that the judge answers `verdict` for. */
  async function judged(h: Worker, verdict: "challenge" | "unclear") {
    h.judge.mockImplementation(async (...args) => {
      args[4]?.();
      return { verdict };
    });
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as { step: { kind: string } }).step.kind !== "click") return;
      show("/check");
      fake.state.extracted = {
        "signed-in": {
          ok: true,
          observation: {
            version: 1,
            origin,
            path: "/check",
            language: "en",
            complete: true,
            headings: ["One moment"],
            candidates: [
              { id: "c1", role: "button", target: target("continue"), label: "Continue" },
            ],
          },
        },
      };
    };
    show("/signin");
    expect(await h.hello({ documentId: "signin" })).toEqual({ ok: true });
    await until(() => fake.state.pageUrl.endsWith("/check"));
    await h.hello({ documentId: "check" }, false);
  }
  const progress = (h: Worker) => h.tell.mock.calls.at(-1) as unknown;

  it("does not complete a watched login on that page, and says it failed", async () => {
    const h = worker();
    await opens(h, "/menu", { marker: true }, { documentId: "before" });
    expect(seen()).toMatchObject([{ path: "/menu" }]);
    await submitted(h);
    expect(progress(h)).toEqual([1, expect.objectContaining({ reason: "sign-in-shown" })]);
    await opens(h, "/menu", { marker: true }, { documentId: "after" });
    await passes();
    expect(login()).toMatchObject({ state: "reconciling", watch: expect.any(Object) });
    expect(progress(h)).toEqual([
      1,
      expect.objectContaining({ state: "failed", reason: "sign-in-shown" }),
    ]);
    // The popup says so too.
    expect(h.badge.status(1)?.login).toMatchObject({ formShown: true });
    expect(h.report).toHaveBeenCalledWith(
      expect.objectContaining({ type: "state", e1: false, e1Seen: true, decision: "unknown" }),
    );
    // The page looks signed in to the judge as well, and shows no form.
    expect(h.judge).not.toHaveBeenCalled();
    expect(h.report).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "judge", verdict: "not-sent", reason: "marker-shown" }),
    );
  });

  it("tells of the page that the login ended on before, an error page too", async () => {
    const h = worker();
    await opens(h, "/menu", { marker: true });
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as { step: { kind: string } }).step.kind !== "click") return;
      show("/refused");
      fake.state.errorStatus = 403;
    };
    show("/signin");
    expect(await h.hello({ documentId: "signin" })).toEqual({ ok: true });
    await until(() => fake.state.errorStatus === 403);
    await h.hello({ url: `${origin}/refused`, documentId: "refused" }, false);
    const refused = [1, expect.objectContaining({ state: "failed", reason: "error-page:403" })];
    await until(() => login()?.["watch"] !== undefined);
    await passes(100);
    expect(progress(h)).toEqual(refused);
    fake.state.errorStatus = undefined;
    const told = h.tell.mock.calls.length;
    await opens(h, "/menu", { marker: true }, { documentId: "after" });
    await passes();
    expect(login()).toMatchObject({ state: "reconciling" });
    // The new page withdrew it, and once read gave it back.
    expect(h.tell.mock.calls.slice(told)).toEqual([[1, undefined], refused]);
    expect(h.badge.status(1)?.login).toMatchObject({ errorPage: 403 });
  });

  it("tells of a failure that the login showed before", async () => {
    const h = worker();
    await opens(h, "/menu", { marker: true });
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as { step: { kind: string } }).step.kind === "click")
        fake.state.signs = { ...fake.state.signs, alert: true };
    };
    await submitted(h);
    const failed = [1, expect.objectContaining({ state: "failed", reason: "failure-shown" })];
    expect(progress(h)).toEqual(failed);
    const told = h.tell.mock.calls.length;
    await opens(h, "/menu", { marker: true }, { documentId: "after" });
    await passes();
    expect(login()).toMatchObject({ state: "reconciling", failureShown: true });
    expect(h.tell.mock.calls.slice(told)).toEqual([[1, undefined], failed]);
  });

  it("tells nothing after a code page, until the form shows again", async () => {
    const h = worker();
    await opens(h, "/menu", { marker: true });
    await submitted(h);
    await opens(h, "/code", { code: true });
    await passes();
    expect(progress(h)).toEqual([1, undefined]);
    await opens(h, "/menu", { marker: true }, { documentId: "after" });
    await passes();
    expect(login()).toMatchObject({ state: "reconciling" });
    expect(progress(h)).toEqual([1, undefined]);
    expect(h.badge.status(1)?.login).not.toHaveProperty("formShown");
    await opens(h, "/menu", { marker: true, form: true }, { documentId: "form" });
    await passes();
    expect(progress(h)).toEqual([1, expect.objectContaining({ reason: "sign-in-shown" })]);
  });

  it.each([
    ["completes on another marker of", { marker: true }, { marker: true, other: true }, true],
    ["is not completed by another layout's marker on", { other: true }, { other: true }, false],
  ])("%s that page", async (_label, before, after, completes) => {
    const h = worker();
    await opens(h, "/menu", before);
    await submitted(h);
    await opens(h, "/menu", after, { documentId: "after" });
    await passes();
    expect(login()).toMatchObject({ state: completes ? "authenticated" : "reconciling" });
    expect(h.report).toHaveBeenCalledWith(
      expect.objectContaining({ type: "state", e1: completes, e1Seen: true }),
    );
  });

  it("completes on the marker of another page afterwards", async () => {
    const h = worker();
    await opens(h, "/menu", { marker: true });
    await submitted(h);
    await opens(h, "/menu", { marker: true }, { documentId: "after" });
    await passes();
    expect(login()).toMatchObject({ state: "reconciling" });
    await opens(h, "/account", { marker: true });
    await until(() => login()?.["state"] === "authenticated");
  });

  it("completes on a page that was not seen before the login", async () => {
    const h = worker();
    await submitted(h);
    await opens(h, "/menu", { marker: true });
    await until(() => login()?.["state"] === "authenticated");
  });

  it("completes on a page that showed no marker before the login", async () => {
    const h = worker();
    await opens(h, "/menu", {});
    expect(seen()).toEqual([]);
    await submitted(h);
    await opens(h, "/menu", { marker: true }, { documentId: "after" });
    await until(() => login()?.["state"] === "authenticated");
  });

  it("completes on that page once it names the account", async () => {
    const h = worker();
    await opens(h, "/menu", { marker: true });
    await submitted(h);
    await opens(h, "/menu", { marker: true, username: true }, { documentId: "after" });
    await until(() => login()?.["state"] === "authenticated");
  });

  it("keeps the pages once a login completed without a confirmed result", async () => {
    const h = worker();
    await opens(h, "/menu", { marker: true });
    await judged(h, "unclear");
    await until(() => login()?.["state"] === "authenticated");
    expect(login()).toMatchObject({ unconfirmed: true });
    expect(seen()).toMatchObject([{ path: "/menu" }]);
  });

  it("holds for a login that waits at a check of the site, too", async () => {
    const h = worker();
    await opens(h, "/menu", { marker: true });
    await judged(h, "challenge");
    await until(() => login()?.["watch"] !== undefined);
    expect(login()).toMatchObject({ state: "watching", outcome: "challenge" });
    const asked = h.judge.mock.calls.length;
    await opens(h, "/menu", { marker: true }, { documentId: "after" });
    await passes();
    expect(login()).toMatchObject({ state: "watching" });
    expect(h.judge).toHaveBeenCalledTimes(asked);
    await opens(h, "/account", { marker: true });
    await until(() => login()?.["state"] === "authenticated");
  });

  it("completes an ordinary login on that page as before", async () => {
    const h = worker();
    await opens(h, "/menu", { marker: true });
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as { step: { kind: string } }).step.kind !== "click") return;
      accepted = true;
      show("/menu", { marker: true });
    };
    show("/signin");
    expect(await h.hello({ documentId: "signin" })).toEqual({ ok: true });
    await until(() => accepted);
    await h.hello({ documentId: "after" }, false);
    await until(() => login()?.["state"] === "authenticated");
    expect(h.report).not.toHaveBeenCalledWith(expect.objectContaining({ e1Seen: true }));
  });

  it("knows the page from another tab, which has the same cookies", async () => {
    const h = worker();
    await opens(h, "/menu", { marker: true }, { tabId: 2 });
    await submitted(h);
    await opens(h, "/menu", { marker: true }, { documentId: "after" });
    await passes();
    expect(login()).toMatchObject({ state: "reconciling" });
  });

  it("keeps the pages of incognito tabs apart, and drops them with the session", async () => {
    fake.state.incognito = new Set([2]);
    const h = worker();
    await opens(h, "/menu", { marker: true }, { tabId: 2 });
    expect(seen()).toMatchObject([{ path: "/menu", incognito: true }]);
    await submitted(h);
    await opens(h, "/menu", { marker: true }, { documentId: "after" });
    await until(() => login()?.["state"] === "authenticated");
    await passes(100);
    expect(seen()).toHaveLength(1);
    // The last incognito window closes.
    for (const closed of fake.state.windowRemoved) closed(2);
    await passes(100);
    expect(seen()).toEqual([]);
  });

  it("still knows the page after the worker restarted", async () => {
    await opens(worker(), "/menu", { marker: true });
    const now = Date.now();
    vi.clearAllTimers();
    vi.setSystemTime(now + 60_000);
    fake.state.removed.length = 0;
    fake.state.replaced.length = 0;
    const h = worker();
    await submitted(h);
    await opens(h, "/menu", { marker: true }, { documentId: "after" });
    await passes();
    expect(login()).toMatchObject({ state: "reconciling" });
  });

  it("forgets the page after half an hour", async () => {
    const h = worker();
    await opens(h, "/menu", { marker: true });
    vi.setSystemTime(Date.now() + SEEN_MARKER_MS);
    await submitted(h);
    await opens(h, "/menu", { marker: true }, { documentId: "after" });
    await until(() => login()?.["state"] === "authenticated");
  });

  it("forgets the site's pages once a login is confirmed, and notes none while it is", async () => {
    const h = worker();
    await opens(h, "/menu", { marker: true });
    await submitted(h);
    await opens(h, "/account", { marker: true });
    await until(() => login()?.["state"] === "authenticated");
    await passes(100);
    expect(seen()).toEqual([]);
    await opens(h, "/menu", { marker: true }, { documentId: "after" });
    await passes();
    expect(seen()).toEqual([]);
  });
});
