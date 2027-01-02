import { describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginStep } from "@pateat/contracts";
import { SITE_MOVE_MS, WATCH_MS, WATCH_SETTLE_MS } from "../runtime/constants";
import type { Judged, Page } from "./opened-tab-fixture";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { CHILD, LOGIN, OTHER, openedTabFixture } = await import("./opened-tab-fixture");
const {
  origin,
  target,
  recipe,
  until,
  records,
  login,
  passwords,
  undecided,
  worker,
  judging,
  first,
  pressed,
  open,
  board,
  another,
  restart,
  setPause,
  connectionId,
  itemId,
} = openedTabFixture(fake);

// A page of a tab the login's tab opened completes the login once it proves the sign-in
// (ADR 0022 amendment of 2026-12-26).
describe("a login that ends in a tab its own tab opened", () => {
  describe("whose page proves the sign-in", () => {
    it.each([
      ["a signed-in marker of the recipe", board],
      ["the account's username", { path: "/board", named: true }],
    ])("completes on %s and frees the site", async (_evidence, page) => {
      const w = worker();
      await pressed(w);
      expect(await another(w)).toMatchObject({ ok: false, reason: "origin-busy" });
      await open(w, page);
      expect(login()).toMatchObject({
        state: "authenticated",
        outcome: "authenticated",
        openedTab: true,
        document: { tabId: LOGIN, documentId: "form" },
      });
      expect(w.report).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "attempt",
          tabId: LOGIN,
          state: "authenticated",
          reason: "opened-tab",
        }),
      );
      // The login's own page is told, and the opened tab ran no login.
      expect(fake.state.messages).toContainEqual(
        expect.objectContaining({ type: "login.status", state: "authenticated" }),
      );
      expect(records().filter(({ document }) => document.tabId === CHILD)).toEqual([]);
      expect(await another(w)).toEqual({ ok: true });
    });

    it("completes a passkey login whose answer opened the tab", async () => {
      const keyed = parseLoginRecipe({
        ...recipe,
        passkey: { path: "/signin", target: target("key") },
      });
      const w = worker({ passkeys: async () => ({ passkey: true, discoverable: true }) }, keyed);
      await pressed(w);
      expect(login()).toMatchObject({ route: "passkey" });
      await open(w, board);
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
      expect(passwords()).toBe(0);
    });

    it("waits for a page that is still loading, and for a marker that shows late", async () => {
      const w = worker();
      await pressed(w);
      const late: Page = { ...board, loaded: false };
      setTimeout(() => {
        undecided();
        late.loaded = true;
      }, 1000);
      await open(w, late);
      expect(late.loaded).toBe(true);
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
    });

    it("completes on a new document of a window that was open before", async () => {
      const w = worker();
      // The site's named window, from an earlier visit, still names the account.
      await open(w, { path: "/board", named: true }, { documentId: "yesterday" });
      await pressed(w);
      // Its old page announcing again proves nothing about this login.
      await open(w, { path: "/board", named: true }, { documentId: "yesterday" });
      undecided();
      await open(w, { path: "/board", named: true }, { documentId: "today" });
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
    });

    it("keeps the link of a tab moved to another window, which drops its opener", async () => {
      const w = worker();
      await pressed(w);
      await open(w, { path: "/loading" }, { documentId: "loading" });
      undecided();
      await open(w, board, { opener: null });
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
    });

    it("follows an opened tab the browser replaced", async () => {
      const w = worker();
      await pressed(w);
      await open(w, { path: "/loading" }, { documentId: "loading" });
      for (const listener of fake.state.replaced) listener(OTHER, CHILD);
      await vi.advanceTimersByTimeAsync(0);
      await open(w, board, { tabId: OTHER, opener: null });
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
    });
  });

  // Chrome names the tab in front as the opener of a window that a tab behind it opens (#2210).
  describe("while another tab was in front", () => {
    const FRONT = 9;
    /** The site's window opens, for which Chrome names the front tab or none. */
    const opens = (openerTabId?: number, id: number = CHILD) =>
      fake.emitCreated({ id, ...(openerTabId === undefined ? {} : { openerTabId }) });

    it.each([
      ["names the front tab", FRONT],
      ["names none", null],
    ])("completes when Chrome %s as the opener", async (_case, opener) => {
      const w = worker();
      await pressed(w);
      opens(opener ?? undefined);
      await open(w, { path: "/loading" }, { documentId: "loading", opener });
      undecided();
      await vi.advanceTimersByTimeAsync(SITE_MOVE_MS);
      // The same tab still counts for a later page.
      await open(w, board, { opener });
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
      expect(await another(w)).toEqual({ ok: true });
    });

    it("completes in a tab Chrome replaced meanwhile", async () => {
      const w = worker();
      await pressed(w);
      opens(FRONT);
      for (const listener of fake.state.replaced) listener(OTHER, CHILD);
      await open(w, board, { tabId: OTHER, opener: FRONT });
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
    });

    it("does not count a tab from before the press", async () => {
      const w = worker();
      await first(w, false);
      opens(FRONT);
      await vi.advanceTimersByTimeAsync(1);
      await pressed(w);
      await open(w, board, { opener: FRONT });
      undecided();
    });

    it("does not count a tab from long after it, nor one that closed", async () => {
      const w = worker();
      await pressed(w);
      opens(FRONT, OTHER);
      for (const listener of fake.state.removed) listener(OTHER);
      await open(w, board, { tabId: OTHER, documentId: "again", opener: FRONT });
      undecided();
      await vi.advanceTimersByTimeAsync(SITE_MOVE_MS + 1);
      opens(FRONT);
      await open(w, board, { opener: FRONT });
      undecided();
    });

    const passkeys = async () => ({ passkey: true, discoverable: true });
    const keyed = parseLoginRecipe({
      ...recipe,
      passkey: { path: "/signin", target: target("key") },
    });

    it("counts a tab from after a late passkey answer, and none the person opened before", async () => {
      const w = worker({ passkeys }, keyed);
      await pressed(w);
      await vi.advanceTimersByTimeAsync(SITE_MOVE_MS + 5000);
      opens(FRONT, OTHER);
      const mine = { tabId: OTHER, opener: FRONT };
      await open(w, board, { ...mine, documentId: "before" });
      await vi.advanceTimersByTimeAsync(5000);
      w.h.login.passkeyAnswered(LOGIN, origin, "login.example", { connectionId, itemId });
      await open(w, board, { ...mine, documentId: "after" });
      undecided();
      opens(FRONT);
      await open(w, board, { opener: FRONT });
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
    });

    it("does not count a tab from after a passkey answered once the login settled", async () => {
      const w = worker();
      await pressed(w);
      await vi.advanceTimersByTimeAsync(SITE_MOVE_MS + 5000);
      const other = { connectionId, itemId: "another-item" };
      const facts = { incognito: false, documentId: "form" };
      w.h.login.passkeyAnswered(LOGIN, origin, "login.example", other, facts);
      opens(FRONT);
      await open(w, board, { opener: FRONT });
      undecided();
    });

    it("keeps its link when Chrome names another opener later", async () => {
      const w = worker();
      await pressed(w);
      await open(w, { path: "/loading" }, { documentId: "loading" });
      undecided();
      await open(w, board, { opener: FRONT });
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
    });

    it("still needs a page that proves the sign-in", async () => {
      const w = worker();
      await pressed(w);
      opens(FRONT);
      await open(w, { path: "/help", shows: ["orders"] }, { opener: FRONT });
      undecided();
    });

    it.each([
      ["of another origin", { ...board, origin: "https://www.login.example" }, {}],
      ["in an incognito window", board, { incognito: true }],
    ])("does not count a page %s", async (_case, page, from) => {
      const w = worker();
      await pressed(w);
      opens(FRONT);
      await open(w, page, { opener: FRONT, ...from });
      undecided();
      // Nor is it kept as the login's, which would count as the site's window.
      const kept = JSON.stringify(fake.state.session["pateat.login-opened-tabs.v1"]);
      expect(kept).toContain(`"tabId":${CHILD}`);
      expect(kept).not.toContain("attemptId");
    });
  });

  it("completes on a signed-in marker of another layout of the recipe", async () => {
    const w = worker();
    const other = { ...recipe, layout: "l2", completion: [{ target: target("positions") }] };
    Object.assign(w.h.recipes, { layoutsOf: async () => [recipe, other] });
    await pressed(w);
    await open(w, { path: "/board", shows: ["positions"] });
    expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
  });

  it("does not complete a watched login on a page that showed its marker before it", async () => {
    // Its sign-out link shows to anyone (ADR 0029 amendment of 2026-12-30).
    const late: Page = { ...board, shows: ["orders"] };
    const w = judging(() => {
      late.shows = board.shows!;
      return { verdict: "signed-in" };
    });
    w.h.recipes.routes.mockResolvedValue([recipe]);
    await open(w, board, { tabId: OTHER, documentId: "before", opener: null });
    await pressed(w);
    await until(() => expect(login()).toHaveProperty("watch"));
    await open(w, board);
    undecided();
    expect(w.judge).not.toHaveBeenCalled();
    // Nor when it shows only while the page is judged.
    await open(w, late, { documentId: "late" });
    expect(w.judge).toHaveBeenCalledTimes(1);
    undecided();
    await open(w, { ...board, path: "/orders" }, { documentId: "orders" });
    expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
  });

  it("follows the login's own tab when the browser replaced it", async () => {
    const w = worker();
    await pressed(w);
    await open(w, { path: "/loading" }, { documentId: "loading" });
    for (const listener of fake.state.replaced) listener(OTHER, LOGIN);
    await vi.advanceTimersByTimeAsync(0);
    await open(w, board, { opener: null });
    expect(records()).toEqual([
      expect.objectContaining({
        state: "authenticated",
        openedTab: true,
        document: expect.objectContaining({ tabId: OTHER }),
      }),
    ]);
  });

  it("forgets a tab that closed", async () => {
    const w = worker();
    await pressed(w);
    await open(w, { path: "/loading" });
    const kept = () => fake.state.session["pateat.login-opened-tabs.v1"];
    expect(kept()).toEqual([expect.objectContaining({ tabId: CHILD, openerTabId: LOGIN })]);
    for (const listener of fake.state.removed) listener(CHILD);
    await vi.waitFor(() => expect(kept()).toEqual([]));
  });

  describe("whose page announces itself again while it is read", () => {
    const quiet: Page = { path: "/help" };

    it("reads the page once for both", async () => {
      const w = worker();
      await pressed(w);
      const started = Date.now();
      const announced = open(w, quiet);
      await vi.advanceTimersByTimeAsync(WATCH_SETTLE_MS - 1000);
      await Promise.all([announced, open(w, quiet)]);
      // The second announcement started no reading of its own, which takes as long again.
      expect(Date.now() - started).toBeLessThan(WATCH_SETTLE_MS + 1000);
      undecided();
    });
  });

  describe("whose page still loads when its time is over", () => {
    /** Shows `after` once the reading that waits for the page's load comes. */
    async function loadedLate(before: Page, after: Page) {
      const w = worker();
      await pressed(w);
      const page: Page = { ...before, loaded: false };
      const send = fake.browser.tabs.sendMessage;
      fake.browser.tabs.sendMessage = (tabId, message, options) => {
        const answer = send(tabId, message, options);
        // The page answers this reading as it loads, and shows the rest just after.
        if (tabId === CHILD && message["loadWithinMs"] !== undefined) {
          Object.assign(page, after, { loaded: true });
          return send(tabId, message, options);
        }
        return answer;
      };
      await open(w, page);
      expect(page.loaded).toBe(true);
      return w;
    }

    it("reads it afresh after the load", async () => {
      await loadedLate({ path: "/board" }, board);
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
    });

    it("does not count what it showed before the load", async () => {
      await loadedLate(board, { path: "/board", shows: ["password"], signs: { password: true } });
      undecided();
    });
  });

  describe("after the worker restarted", () => {
    it.each([
      ["before the opened tab's page came", false],
      ["and the login's page announced itself again", true],
    ])("completes %s", async (_case, again) => {
      await pressed(worker());
      restart();
      const w = worker();
      if (again) await first(w, false);
      await open(w, board);
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
      expect(w.report).toHaveBeenCalledWith(
        expect.objectContaining({ type: "attempt", reason: "opened-tab" }),
      );
      // The form the login left goes on showing and is not filled.
      const before = passwords();
      expect(await first(w)).toMatchObject({ ok: false, reason: "logged-in" });
      expect(passwords()).toBe(before);
    });

    it("still tells a page that was open before the press", async () => {
      const w = worker();
      await first(w, false);
      await open(w, { path: "/help", named: true }, { documentId: "help" });
      await pressed(w);
      restart();
      const next = worker();
      await open(next, { path: "/help", named: true }, { documentId: "help" });
      undecided();
    });
  });

  describe("that proves nothing", () => {
    const quiet: Page = { path: "/help", shows: ["orders"] };

    it("goes on with a quiet page, as a help page opened beside the login", async () => {
      const w = worker();
      await pressed(w);
      await open(w, quiet);
      undecided();
      expect(await another(w)).toMatchObject({ ok: false, reason: "origin-busy" });
    });

    it("does not count a page opened before the press", async () => {
      const w = worker();
      await first(w, false);
      await open(w, { ...quiet, named: true }, { documentId: "help" });
      await pressed(w);
      await open(w, { ...quiet, named: true }, { documentId: "help" });
      undecided();
    });

    it.each([
      ["of another origin", { ...board, origin: "https://www.login.example" }, {}],
      ["in an incognito window", board, { incognito: true }],
      ["without an opener", board, { opener: null }],
      ["opened by another tab", board, { opener: OTHER }],
      ["in a frame", board, { frameId: 4 }],
    ])("does not count a page %s", async (_case, page, from) => {
      const w = worker();
      await pressed(w);
      await open(w, page, from);
      undecided();
    });

    it.each([
      ["its sign-in form", { shows: ["password", "login"], signs: { password: true } }],
      ["another password input", { signs: { password: true } }],
      ["a code input", { signs: { code: true } }],
      ["a CAPTCHA", { signs: { captcha: true } }],
    ])("does not count a page that shows %s beside the evidence", async (_sign, page) => {
      const w = worker();
      await pressed(w);
      await open(w, { path: "/board", named: true, ...page });
      undecided();
    });

    it("does not count a page that asks for a passkey beside the evidence", async () => {
      const w = worker();
      await pressed(w);
      await vi.advanceTimersByTimeAsync(10);
      w.h.login.passkeyRequested(CHILD, origin);
      await open(w, board);
      undecided();
    });

    it("does not count a page once the login's own page showed a failure", async () => {
      const w = worker();
      let clicked = false;
      fake.state.onExecute = async (message) => {
        const { step } = message["operation"] as { step: LoginStep };
        clicked ||= step.kind === "click";
      };
      fake.state.signs = () => ({
        password: true,
        code: false,
        captcha: false,
        invalid: clicked,
        alert: clicked,
      });
      await pressed(w);
      await until(() => expect(login()).toMatchObject({ failureShown: true }));
      await open(w, board);
      undecided();
    });

    it("does not count an earlier page the person goes back to", async () => {
      const w = worker();
      await first(w, false);
      const help: Page = { path: "/help", named: true };
      await open(w, help, { documentId: "help" });
      await pressed(w);
      await open(w, { path: "/news" }, { documentId: "news" });
      // The back/forward cache shows the same document again, after a restart too.
      await open(w, help, { documentId: "help" });
      undecided();
      restart();
      const next = worker();
      await open(next, { path: "/news" }, { documentId: "news" });
      await open(next, help, { documentId: "help" });
      undecided();
      // One that came after the press still counts when it shows again.
      await open(next, { path: "/news", named: true }, { documentId: "news" });
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
    });

    it.each([
      [
        "runs a login of its own",
        () => {
          const own = structuredClone(login()!);
          Object.assign(own, { id: "synthetic-own-login" });
          Object.assign(own.document, { tabId: CHILD, documentId: "earlier" });
          records().push(own);
        },
      ],
      [
        "has an account the person picked",
        () => {
          fake.state.session["pateat.login-picks.v1"] = [
            {
              tabId: CHILD,
              origin,
              documentId: "earlier",
              connectionId,
              itemId,
              makeDefault: false,
              waitedMs: 0,
            },
          ];
        },
      ],
    ])("does not count a page of a tab that %s", async (_case, arrange) => {
      const w = worker();
      await pressed(w);
      await until(() => expect(login()).toHaveProperty("watch"));
      arrange();
      restart();
      await open(worker(), board);
      undecided();
    });

    it("leaves the login as it was when the site rejects it there", async () => {
      const w = worker();
      await pressed(w);
      const sent = passwords();
      const rejected: Page = {
        path: "/signin",
        shows: ["password", "login"],
        signs: { password: true, alert: true, invalid: true },
        named: true,
      };
      expect(await open(w, rejected, { start: true })).toMatchObject({
        ok: false,
        reason: "origin-busy",
      });
      undecided();
      expect(login()).not.toHaveProperty("failureShown");
      expect(passwords()).toBe(sent);
    });

    it("goes on watching once that tab moved on or closed, and ends as before", async () => {
      const w = worker();
      await pressed(w);
      await open(w, quiet);
      await open(w, { path: "/news", origin: "https://news.example" }, { documentId: "news" });
      for (const listener of fake.state.removed) listener(CHILD);
      await vi.advanceTimersByTimeAsync(5000);
      undecided();
      const { since } = login()!["watch"] as { since: number };
      vi.setSystemTime(since + WATCH_MS + 1);
      await w.h.login.siteWaitDue();
      expect(login()).toMatchObject({ state: "blocked", outcome: "unknown-submit" });
      // An ended login is not completed any more.
      await open(w, board, { documentId: "late" });
      expect(login()).toMatchObject({ state: "blocked", outcome: "unknown-submit" });
    });
  });

  describe("whose page only the judge can read", () => {
    const plain: Page = { path: "/board", shows: ["orders"] };

    it("completes on its `signed-in`, asked once and counted", async () => {
      const w = judging(() => ({ verdict: "signed-in" }));
      await pressed(w);
      await open(w, plain);
      expect(w.judge).toHaveBeenCalledTimes(1);
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
      const lines = w.report.mock.calls.flatMap(([line]) =>
        line.type === "judge" && line.tabId === CHILD ? [line] : [],
      );
      expect(lines.map(({ verdict }) => verdict)).toEqual(["sent", "signed-in"]);
      for (const line of lines) expect(line).not.toHaveProperty("moved");
      expect(JSON.stringify(w.judge.mock.calls)).not.toContain("ada@example.test");
    });

    it("completes a login whose passkey button is a handler, as on a form with a password too", async () => {
      const handled = parseLoginRecipe({
        ...recipe,
        handlers: [{ kind: "passkey", path: "/signin", target: target("key") }],
      });
      const passkeys = async () => ({ passkey: true, discoverable: true });
      const w = judging(() => ({ verdict: "signed-in" }), { passkeys }, handled);
      await pressed(w);
      expect(login()).toMatchObject({ route: "password", handlers: [{ index: 0 }] });
      await open(w, plain);
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
      expect(passwords()).toBe(0);
    });

    const unended = (w: ReturnType<typeof judging>) =>
      w.report.mock.calls.flatMap(([line]) => (line.type === "opened-tab" ? [line.reason] : []));

    it.each([
      ["not-loaded", { ...plain, loaded: false }, 0],
      ["not-signed-in", { ...plain, signs: { password: true } }, 0],
      ["not-judged", plain, 1],
    ] as const)("logs `%s` for a page that did not end the login", async (reason, page, before) => {
      const w = judging(() => ({ verdict: "unclear" }));
      await pressed(w);
      if (before) await open(w, plain, { documentId: "earlier" });
      await open(w, page);
      undecided();
      expect(unended(w)).toEqual([reason]);
    });

    it.each(["unclear", "optional", "challenge", "rejected"] as const)(
      "goes on after `%s`, and sends no other page of an opened tab",
      async (verdict) => {
        const w = judging(() => ({ verdict }) as Judged);
        await pressed(w);
        await open(w, plain);
        undecided();
        await open(w, plain);
        await open(w, plain, { documentId: "next" });
        expect(w.judge).toHaveBeenCalledTimes(1);
        // The login's own pages keep the other of the step's two pages.
        const { watch, judged: pagesJudged } = login() as {
          watch?: { pages: number };
          judged?: { pages: number };
        };
        expect(watch?.pages ?? pagesJudged?.pages).toBe(1);
      },
    );

    it("sends no second page after a later step, until the login ends", async () => {
      const w = judging(() => ({ verdict: "unclear" }));
      await pressed(w);
      await open(w, plain);
      expect(w.judge).toHaveBeenCalledTimes(1);
      undecided();
      const kept = () => fake.state.session["pateat.login-opened-judged.v1"];
      expect(kept()).toEqual([login()!["id"]]);
      // Its next step submitted, which gives the login two pages again.
      const { watch: _watch, settled: _settled, outcome: _outcome, ...record } = login()!;
      const operationId = "synthetic-next-step";
      records().splice(0, 1, {
        ...record,
        state: "awaiting-result",
        operationId,
        usedOperationIds: [record["operationId"], operationId],
        submissions: 2,
        maxSubmissions: 2,
      } as never);
      restart();
      const next = judging(() => ({ verdict: "signed-in" }));
      await open(next, plain, { documentId: "next" });
      expect(next.judge).not.toHaveBeenCalled();
      undecided();
      await open(next, board, { documentId: "last" });
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
      expect(kept()).toEqual([]);
    });

    it("forgets that page of a login whose tab closed while the worker was stopped", async () => {
      const w = judging(() => ({ verdict: "unclear" }));
      await pressed(w);
      await open(w, plain);
      const kept = () => fake.state.session["pateat.login-opened-judged.v1"];
      expect(kept()).toEqual([login()!["id"]]);
      restart();
      fake.state.openTabs = [CHILD, OTHER];
      const next = worker();
      await open(next, plain, { documentId: "next" });
      expect(login()).toBeUndefined();
      expect(kept()).toEqual([]);
    });

    it("sends no page of a paused site", async () => {
      const w = judging(() => ({ verdict: "signed-in" }));
      await pressed(w);
      await until(() => expect(login()).toHaveProperty("watch"));
      await setPause(w.h, true, LOGIN);
      await open(w, plain);
      expect(w.judge).not.toHaveBeenCalled();
      undecided();
    });

    it("sends no page that shows a signed-in marker which proves nothing", async () => {
      const w = judging(() => ({ verdict: "signed-in" }));
      await pressed(w);
      fake.state.ambiguous = new Set(["authenticated"]);
      await open(w, board);
      expect(w.judge).not.toHaveBeenCalled();
      undecided();
    });

    it("does not complete when the page moved on in place while it was judged", async () => {
      const page: Page = { ...plain };
      const w = judging(() => {
        page.path = "/offers";
        return { verdict: "signed-in" };
      });
      await pressed(w);
      await open(w, page);
      expect(w.judge).toHaveBeenCalledTimes(1);
      undecided();
    });

    it("sends the page again later when the service judged nothing", async () => {
      let verdict: Judged = { verdict: "retry" } as Judged;
      const w = judging(() => verdict);
      await pressed(w);
      await open(w, plain);
      undecided();
      verdict = { verdict: "signed-in" };
      await open(w, plain, { documentId: "next" });
      expect(w.judge).toHaveBeenCalledTimes(2);
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
    });

    it("does not complete on a sign-in step that showed while it was judged", async () => {
      const page: Page = { ...plain };
      const w = judging(() => {
        page.signs = { password: true };
        return { verdict: "signed-in" };
      });
      await pressed(w);
      await open(w, page);
      undecided();
    });
  });

  it("waits until the press was delivered", async () => {
    const w = worker();
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind !== "click") return;
      await new Promise<void>((resolve) => {
        setTimeout(() => {
          undecided();
          resolve();
        }, 1000);
      });
    };
    await pressed(w);
    expect(login()).toMatchObject({ state: "submit-intent" });
    await open(w, board);
    expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
  });
});
