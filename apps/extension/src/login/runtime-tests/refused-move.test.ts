import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginStep } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, harness } = createRuntimeTestHarness(fake);

type Verdict = Awaited<ReturnType<LoginGeneration["judge"]>>["verdict"];

// As Optus on 2026-12-30 (#2592): the login's tab moved from `identity` to a page of
// `auth`, `/optus-login.fcc`, that only said that further attempts are blocked, and the
// login was recorded as signed in.
describe("a move to a page that speaks against the sign-in (ADR 0022, amended 2026-12-30)", () => {
  const auth = "https://auth.login.example";
  const elsewhere = "https://www.elsewhere.example";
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
  const clicked = () =>
    fake.state.messages.some((entry) => {
      if (entry.type !== "login.execute") return false;
      return (
        (entry as unknown as { operation: { step: LoginStep } }).operation.step.kind === "click"
      );
    });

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
    fake.state.errorStatus = undefined;
    show(`${origin}/signin`, ["password", "login"], { password: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    fake.state.errorStatus = undefined;
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  /** A login whose password was just sent, and whose tab then shows `url`. */
  async function moved(
    url: string,
    {
      status,
      signs,
      verdict = "unclear",
      judging,
      shown,
    }: {
      status?: number;
      signs?: Record<string, boolean>;
      verdict?: Verdict;
      /** The path the page shows once it is read. */
      shown?: string;
      /** What happens while the page is judged. */
      judging?: (h: ReturnType<typeof harness>) => unknown;
    } = {},
  ) {
    const report = vi.fn<(report: LoginReport) => void>();
    const tell = vi.fn<(tabId: number, notice?: unknown) => Promise<undefined>>(
      async () => undefined,
    );
    const judge = vi.fn<LoginGeneration["judge"]>(async (...args) => {
      args[4]?.();
      await judging?.(h);
      return { verdict };
    });
    const h: ReturnType<typeof harness> = harness(
      {},
      {
        username: true,
        report,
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
    expect(await h.hello({ documentId: "signin" })).toEqual({ ok: true });
    for (let spent = 0; !clicked() && spent < 20_000; spent += 100)
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    show(url, [], signs);
    fake.state.errorStatus = status;
    if (shown) fake.state.observedPath = shown;
    const { origin: at, pathname: path } = new URL(url);
    fake.state.extracted = {
      "signed-in": {
        ok: true,
        observation: {
          version: 1,
          origin: at,
          path,
          language: "en",
          complete: true,
          headings: ["We've blocked any further log in attempts"],
          candidates: [{ id: "c1", role: "link", target: target("help"), label: "Help" }],
        },
      },
    };
    const opened = h.hello({ documentId: "moved", url }, false);
    await vi.advanceTimersByTimeAsync(10_000);
    await opened;
    return {
      h: { ...h, judge },
      judged: judge.mock.calls.length,
      reasons: report.mock.calls.flatMap(([entry]) =>
        entry.type === "move" ? [entry.reason] : [],
      ),
      told: tell.mock.calls.at(-1)?.[1],
    };
  }
  const signedIn = { state: "authenticated", outcome: "authenticated" };
  const ended = { state: "blocked", outcome: "left-origin" };

  it("does not complete a login on a page of its site that names a sign-in and that the judge reads as a refusal", async () => {
    const { judged, reasons, told } = await moved(`${auth}/optus-login.fcc`, {
      verdict: "rejected",
    });
    expect(login()).toMatchObject(ended);
    expect(judged).toBe(1);
    expect(reasons).toEqual(["judged-rejected"]);
    expect(told).toMatchObject({ state: "failed", reason: "failure-shown" });
  });

  it("tells the agent of the refusal when the page announces itself again while it is judged", async () => {
    const url = `${auth}/optus-login.fcc`;
    const { judged, told } = await moved(url, {
      verdict: "rejected",
      judging: async (h) => {
        void h.hello({ documentId: "moved", url }, false);
        await vi.advanceTimersByTimeAsync(100);
      },
    });
    expect(login()).toMatchObject(ended);
    expect(judged).toBe(1);
    expect(told).toMatchObject({ state: "failed", reason: "failure-shown" });
  });

  it("leaves the login to the tab's next page when the judge cannot decide", async () => {
    const { h, judged, reasons, told } = await moved(`${auth}/signin-oidc`);
    expect(login()?.["state"]).not.toBe("authenticated");
    expect(login()?.["state"]).not.toBe("blocked");
    expect(judged).toBe(1);
    expect(reasons).toEqual(["unproven"]);
    expect(told).toMatchObject({ state: "running" });
    show(`${auth}/home`, []);
    const opened = h.hello({ documentId: "home", url: `${auth}/home` }, false);
    await vi.advanceTimersByTimeAsync(5_000);
    await opened;
    expect(login()).toMatchObject(signedIn);
  });

  it("ends the login at an undecided page that stays, without judging it twice", async () => {
    const url = `${auth}/login`;
    const { h, judged } = await moved(url);
    expect(judged).toBe(1);
    fake.state.reconnects = [];
    await vi.advanceTimersByTimeAsync(25_000);
    expect(fake.state.reconnects).toHaveLength(1);
    const again = h.hello({ documentId: "moved", url }, false);
    await vi.advanceTimersByTimeAsync(5_000);
    await again;
    expect(login()).toMatchObject(ended);
    expect(h.judge).toHaveBeenCalledTimes(1);
  });

  it("holds the login for a passkey that the page asks for while it is judged", async () => {
    const { reasons } = await moved(`${auth}/login`, {
      judging: (h) => h.login.passkeyRequested(1, auth),
    });
    expect(login()?.["state"]).not.toBe("blocked");
    expect(reasons).toEqual(["passkey-request"]);
  });

  it("does not judge a page that left the sign-in's path in place", async () => {
    const { judged } = await moved(`${auth}/login`, { shown: "/home" });
    expect(login()).toMatchObject(signedIn);
    expect(judged).toBe(0);
  });

  it.each([
    ["the judge reads it as signed in", { verdict: "signed-in" }, 1],
    ["it shows the account's username", { signs: { username: true } }, 0],
  ] as [string, Parameters<typeof moved>[1], number][])(
    "completes a login on such a page when %s",
    async (_name, options, judgements) => {
      const { judged } = await moved(`${auth}/login.do`, options);
      expect(login()).toMatchObject(signedIn);
      expect(judged).toBe(judgements);
    },
  );

  it.each([
    [`${auth}/blocked`, 403],
    [`${elsewhere}/home`, 429],
    [`${elsewhere}/home`, 503],
  ])("does not complete a login at %s answered with %i", async (url, status) => {
    const { judged, reasons, told } = await moved(url, { status });
    expect(login()).toMatchObject(ended);
    expect(judged).toBe(0);
    expect(reasons).toEqual(["error-page"]);
    expect(told).toMatchObject({ state: "failed", reason: `error-page:${status}` });
  });

  it.each([
    [
      "an error page that shows the account's username",
      `${auth}/home`,
      { status: 403, signs: { username: true } },
    ],
    ["a page of a single-page app that its server does not know", `${auth}/home`, { status: 404 }],
    ["a quiet page", `${auth}/home`, {}],
    ["a page that a sign-in leads to", `${auth}/login-success`, {}],
    ["a page of another site, which is never sent to the judge", `${elsewhere}/login`, {}],
  ] as [string, string, Parameters<typeof moved>[1]][])(
    "completes a login on %s, without the judge",
    async (_name, url, options) => {
      const { judged } = await moved(url, options);
      expect(login()).toMatchObject(signedIn);
      expect(judged).toBe(0);
    },
  );
});
