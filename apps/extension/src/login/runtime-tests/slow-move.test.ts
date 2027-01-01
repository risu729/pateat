import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { createPageMoney, PAGE_MONEY_KEY } = await import("../page-money");
const { sessionValue } = await import("../../storage");
const { origin, harness } = createRuntimeTestHarness(fake);

const site = "https://www.login.example";

// The page a login's tab moved to shows long before its images and adverts have loaded (#2635).
describe("a move to a page that loads slowly (ADR 0022, amended 2027-01-01)", () => {
  const noSigns: Record<string, boolean> = {
    password: false,
    code: false,
    captcha: false,
    invalid: false,
    alert: false,
    username: false,
  };
  function show(url: string, present: string[], signs: Record<string, boolean> = {}) {
    fake.state.pageUrl = url;
    fake.state.tabUrls[1] = url;
    fake.state.observedPath = new URL(url).pathname;
    fake.state.present = new Set(present);
    fake.state.signs = { ...noSigns, ...signs };
  }
  const login = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined)?.at(
      -1,
    );
  const passes = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const ended = () => login()?.["outcome"];

  beforeEach(() => {
    vi.useFakeTimers();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.awaited = { ok: true };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.loaded = true;
    fake.state.executeReply = undefined;
    fake.state.onExecute = undefined;
    show(`${origin}/signin`, ["password", "login"], { password: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    fake.state.loaded = true;
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  /** A login whose password was just sent, and whose tab then shows a page that still loads. */
  async function moved(at = site, signs: Record<string, boolean> = {}, after = 0) {
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      {},
      {
        username: true,
        report,
        pageMoney: createPageMoney(sessionValue(PAGE_MONEY_KEY)),
      },
    );
    expect(await h.hello({ documentId: "signin" })).toMatchObject({ ok: true });
    const clicked = () =>
      fake.state.messages.some((entry) => JSON.stringify(entry).includes('"kind":"click"'));
    for (let spent = 0; !clicked() && spent < 20_000; spent += 100)
      // eslint-disable-next-line no-await-in-loop
      await passes(100);
    expect(clicked()).toBe(true);
    await passes(after);
    fake.state.loaded = false;
    fake.state.messages = [];
    show(`${at}/home`, [], signs);
    const answered = vi.fn<(answer: unknown) => void>();
    void h.hello({ documentId: "home", url: `${at}/home` }, false).then(answered);
    return {
      ...h,
      answered,
      misses: () =>
        report.mock.calls.flatMap(([entry]) =>
          entry.type === "move" ? [`${entry.reason}${entry.kept ? " kept" : ""}`] : [],
        ),
    };
  }

  it("completes the login once the page has loaded and is quiet", async () => {
    await moved();
    await passes(12_000);
    expect(ended()).toBeUndefined();
    fake.state.loaded = true;
    await passes(3_000);
    expect(ended()).toBe("authenticated");
    // Each reading but the first ends with the page's load, not after a second.
    const readings = fake.state.messages.filter(({ type }) => type === "login.state");
    expect(readings[0]).not.toHaveProperty("loadWithinMs");
    expect(readings[1]).toHaveProperty("loadWithinMs", 1_000);
    expect(readings.at(-1)).not.toHaveProperty("loadWithinMs");
  });

  it("ends the login elsewhere when the page has not loaded 30 seconds after its step", async () => {
    const h = await moved();
    await passes(28_000);
    expect(ended()).toBeUndefined();
    await passes(4_000);
    expect(ended()).toBe("left-origin");
    expect(h.misses()).toEqual(["not-quiet"]);
  });

  it("gives a page that comes late the five readings it had", async () => {
    await moved(site, {}, 28_000);
    await passes(2_500);
    fake.state.loaded = true;
    await passes(3_000);
    expect(ended()).toBe("authenticated");
  });

  // The next address the person opens says nothing of the login, which a slow one has longer to
  // be taken for.
  it("gives a page of another site no longer than before", async () => {
    const h = await moved("https://news.elsewhere.example");
    await passes(5_000);
    expect(ended()).toBe("left-origin");
    expect(h.misses()).toEqual(["not-quiet"]);
  });

  it("does not wait on for a page that a robot check was replaced with in place", async () => {
    const h = await moved(site, { captcha: true, robotCheck: true });
    await passes(2_000);
    expect(ended()).toBeUndefined();
    show(`${site}/home`, []);
    void h.hello({ documentId: "home", url: `${site}/home` }, false);
    await passes(35_000);
    expect(ended()).toBe("left-origin");
  });

  it("ends it at once where a sign-in form shows before the page has loaded", async () => {
    const h = await moved();
    await passes(7_000);
    show(`${site}/home`, ["password"], { password: true });
    await passes(1_500);
    expect(ended()).toBe("left-origin");
    expect(h.misses()).toEqual(["sign-in-shown"]);
  });

  it("leaves it to the next page when this one goes away before it has loaded", async () => {
    const h = await moved();
    await passes(7_000);
    fake.state.gone.add("home");
    await passes(1_500);
    expect(h.misses()).toEqual(["page-gone kept"]);
    fake.state.loaded = true;
    show(`${site}/account`, []);
    void h.hello({ documentId: "account", url: `${site}/account` }, false);
    await passes(3_000);
    expect(ended()).toBe("authenticated");
  });

  // What is pressed there meanwhile says how the next page is reached (ADR 0035).
  it("asks the page to say what is pressed on it before its announcement is answered", async () => {
    const { answered } = await moved();
    await passes(3_000);
    expect(fake.state.messages.map(({ type }) => type)).toContain("login.pages.watch");
    expect(answered).not.toHaveBeenCalled();
    fake.state.loaded = true;
    await passes(3_000);
    expect(answered).toHaveBeenCalledWith(expect.objectContaining({ pageMoney: true }));
  });
});
