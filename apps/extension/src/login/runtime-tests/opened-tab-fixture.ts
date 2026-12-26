// The shared setup of the tests of a site that posts its sign-in form to a named window: that
// tab shows the signed-in page and the login's own tab keeps its form (#2210, ADR 0022
// amendment of 2026-12-26).
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { LoginRecipe } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
import { createRuntimeTestHarness } from "./harness";
import type { createBrowserFake } from "./browser-fake";

export type Judged = Awaited<ReturnType<LoginGeneration["judge"]>>;
type Signs = Record<"password" | "code" | "captcha" | "invalid" | "alert" | "username", boolean>;
export type Page = {
  path: string;
  origin?: string;
  /** The elements the page shows, by the value of their target. */
  shows?: string[];
  signs?: Partial<Signs>;
  /** The page names the account in its header. */
  named?: boolean;
  loaded?: boolean;
};
export const LOGIN = 1;
export const CHILD = 2;
export const OTHER = 3;

export function openedTabFixture(fake: ReturnType<typeof createBrowserFake>) {
  const base = createRuntimeTestHarness(fake);
  const { origin, target, recipe, harness } = base;
  /** What the tabs other than the login's show. */
  let pages: Record<number, Page> = {};
  const sendMessage = fake.browser.tabs.sendMessage;

  /** Answers as `page` does: the fake reads its state before it first waits. */
  function asPage<Result>(page: Page, ask: () => Result): Result {
    const { state } = fake;
    const { observedPath, present, signs, loaded, extracted } = state;
    Object.assign(state, {
      observedPath: page.path,
      present: new Set(page.shows ?? []),
      signs: (message: Record<string, unknown>) => ({
        password: false,
        code: false,
        captcha: false,
        invalid: false,
        alert: false,
        ...page.signs,
        ...(message["account"] ? { username: page.named === true } : {}),
      }),
      loaded: page.loaded ?? true,
      extracted: {
        "signed-in": {
          ok: true,
          observation: {
            version: 1,
            origin: page.origin ?? origin,
            path: page.path,
            language: "en",
            complete: true,
            headings: ["Trading board"],
            candidates: [{ id: "c1", role: "button", target: target("orders"), label: "Orders" }],
          },
        },
      },
    });
    try {
      return ask();
    } finally {
      Object.assign(state, { observedPath, present, signs, loaded, extracted });
    }
  }

  beforeEach(() => {
    vi.useFakeTimers();
    pages = {};
    const { state } = fake;
    state.storage = {};
    state.session = {};
    state.badges = {};
    state.messages = [];
    state.pageUrl = `${origin}/signin`;
    state.observedPath = "/signin";
    // The login's page keeps showing its form, whatever happens elsewhere.
    state.present = new Set(["password", "login", "key"]);
    state.tabUrls = {};
    state.openers = {};
    state.extracted = {};
    state.ambiguous = new Set();
    state.incognito = new Set();
    state.openTabs = [LOGIN, CHILD, OTHER];
    state.signs = () => ({
      password: true,
      code: false,
      captcha: false,
      invalid: false,
      alert: false,
    });
    state.onExecute = undefined;
    fake.browser.tabs.sendMessage = (tabId, message, options) => {
      const page = pages[tabId];
      const ask = () => sendMessage(tabId, message, options);
      return page ? asPage(page, ask) : ask();
    };
  });
  afterEach(() => {
    fake.browser.tabs.sendMessage = sendMessage;
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [LOGIN, CHILD, OTHER]) listener(tabId);
    fake.state.replaced.length = 0;
    vi.useRealTimers();
  });

  /** Lets the time run until `work` settles. */
  async function settled<Result>(work: Promise<Result>): Promise<Result> {
    const state = { done: false };
    const watched = work.finally(() => (state.done = true));
    watched.catch(() => undefined);
    for (let spent = 0; !state.done; spent += 50) {
      if (spent > 60_000) throw new Error("Not settled in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(50);
    }
    return watched;
  }
  /** Lets the time run until `check` holds. */
  async function until(check: () => void) {
    for (let spent = 0; ; spent += 50) {
      try {
        check();
        return;
      } catch (error) {
        if (spent > 30_000) throw error;
      }
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(50);
    }
  }
  type Stored = Record<string, unknown> & { document: { tabId: number; documentId: string } };
  const records = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as Stored[] | undefined) ?? [];
  const login = () => records().find(({ document }) => document.tabId === LOGIN);
  const passwords = () =>
    fake.state.messages.filter(
      (entry) =>
        entry.type === "login.execute" && entry.values?.some(({ slot }) => slot === "password"),
    ).length;
  const undecided = () => {
    expect(login()).toBeDefined();
    expect(["authenticated", "blocked"]).not.toContain(login()!["state"]);
    expect(login()).not.toHaveProperty("openedTab");
  };

  function worker(overrides: Parameters<typeof harness>[1] = {}, served: LoginRecipe = recipe) {
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness({}, { username: true, report, ...overrides });
    h.recipes.recipe.mockImplementation(async (at) => (at === origin ? served : undefined));
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username" ? "ada@example.test" : "synthetic-secret",
    );
    return { h, report };
  }
  /** The paired service, whose judge answers `verdict` and which learns no page. */
  function service(verdict: () => Judged) {
    return {
      available: vi.fn<LoginGeneration["available"]>(async () => true),
      generate: vi.fn<LoginGeneration["generate"]>(async (_request, sent) => {
        sent?.();
        return { outcome: "abstained", reason: "ambiguous" };
      }),
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
      judge: vi.fn<LoginGeneration["judge"]>(async (...args) => {
        args[4]?.();
        return verdict();
      }),
      slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
    };
  }
  /** A worker whose judge answers `verdict`. */
  function judging(
    verdict: () => Judged,
    overrides: Parameters<typeof worker>[0] = {},
    served?: LoginRecipe,
  ) {
    const generation = service(verdict);
    return { ...worker({ generation, ...overrides }, served), generation, judge: generation.judge };
  }
  type Worker = ReturnType<typeof worker>;

  /** What the content script of the login's page says beyond its form. */
  const says = (w: Pick<Worker, "h">, message: Record<string, unknown>, documentId = "form") =>
    settled(
      w.h.login.handle(
        {
          version: 1,
          type: "login.document.ready",
          token: "synthetic-token",
          ...message,
        },
        base.sender({ documentId, tab: { id: LOGIN, incognito: false } }),
      ),
    );
  /** The login's page announces itself, with its form unless `start` is false. */
  const first = (w: Pick<Worker, "h">, start = true, documentId = "form") =>
    settled(w.h.hello({ documentId, tab: { id: LOGIN, incognito: false } }, start));
  /** Presses Log in, whose form the site sends to another tab, and waits for the press. */
  async function pressed(w: Pick<Worker, "h">) {
    expect(await first(w)).toEqual({ ok: true });
    await until(() => expect(login()).toMatchObject({ submissions: 1, operationEffect: "submit" }));
  }
  /** Shows `page` in a tab, by default one the login's tab opened, and announces it. */
  async function open(
    w: Pick<Worker, "h">,
    page: Page,
    {
      tabId = CHILD,
      documentId = "board",
      opener = LOGIN as number | null,
      start = false,
      incognito = false,
      frameId = 0,
    } = {},
  ) {
    pages[tabId] = page;
    if (opener === null) delete fake.state.openers[tabId];
    else fake.state.openers[tabId] = opener;
    if (incognito) fake.state.incognito.add(tabId);
    const url = `${page.origin ?? origin}${page.path}`;
    fake.state.tabUrls[tabId] = url;
    return settled(w.h.hello({ documentId, tab: { id: tabId, incognito }, url, frameId }, start));
  }
  const board: Page = { path: "/board", shows: ["authenticated"] };
  /** A new tab of the site that shows its login form. */
  const another = (w: Pick<Worker, "h">) =>
    open(
      w,
      { path: "/signin", shows: ["password", "login"], signs: { password: true } },
      { tabId: OTHER, documentId: "another", opener: null, start: true },
    );
  /** A stopped worker handles no more events and keeps only what it stored. */
  function restart() {
    const now = Date.now();
    vi.clearAllTimers();
    vi.setSystemTime(now);
    fake.state.removed.length = 0;
    fake.state.replaced.length = 0;
    fake.browser.tabs.onUpdated.clear();
    fake.browser.tabs.onCreated.clear();
  }

  return {
    ...base,
    /** What each tab other than the login's shows. */
    pages: () => pages,
    settled,
    until,
    records,
    login,
    passwords,
    undecided,
    worker,
    service,
    judging,
    says,
    first,
    pressed,
    open,
    board,
    another,
    restart,
  };
}
