import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginEntryRecipe } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";

// A login whose robot check failed or was left, back where the login began (ADR 0029
// amendment of 2026-12-28), on a page like Cursor's sign-in: "Continue with email" opens the
// form in place, and the password input shows after the email was sent on.

const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const fixtures = createRuntimeTestHarness(fake);
const { origin, sender, target, startsOf, uriMatch, harness } = fixtures;
const { connectionId, itemId, otherItemId } = fixtures;

const path = "/sign-in";
const recipe = parseLoginRecipe({
  version: 1,
  id: "gen-form",
  revision: 2,
  origin,
  pageKind: "sign-in",
  slots: ["username", "password"],
  steps: [
    { kind: "fill", path, fields: [{ slot: "username", target: target("email") }] },
    { kind: "click", path, target: target("submit"), purpose: "advance" },
    { kind: "fill", path, fields: [{ slot: "password", target: target("password") }] },
    { kind: "click", path, target: target("submit"), purpose: "submit" },
  ],
  maxSubmissions: 2,
});
const entry: LoginEntryRecipe = {
  version: 1,
  id: `gen-${"e".repeat(32)}`,
  revision: 1,
  origin,
  entry: { path, target: { by: "text", value: "Continue with email" } },
};
/** The same control on the site's top page, as a header's "Log in" once signed in. */
const topEntry: LoginEntryRecipe = {
  ...entry,
  id: `gen-${"f".repeat(32)}`,
  entry: { ...entry.entry, path: "/" },
};
const none = { password: false, code: false, captcha: false, invalid: false, alert: false };
const passed = { ...none, password: true, captcha: true };
const unsolved = { ...passed, captchaUnsolved: true as const };

const options = { shown: { path, opens: {} } };
const form = { start: { path } };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Page = "options" | "email" | "password";

describe("a login back where it began after its robot check (ADR 0029, 2026-12-28)", () => {
  let reports: LoginReport[];
  let shown: Page;
  let document: string;
  let login: ReturnType<typeof harness>["login"];
  /** The entry stays in the page beside the form, as a header's button, also one a dialog hides. */
  let entryBeside: "shown" | "hidden" | undefined;
  /** The next button that sends the form on meets an unsolved robot check. */
  let checks: "email" | "password" | "result";

  /** What the tab shows now, as the content script and the worker's readings see it. */
  function show(page: Page, signs: typeof fake.state.signs = none, documentId = document) {
    if (documentId !== document) fake.state.gone.add(document);
    document = documentId;
    shown = page;
    fake.state.signs = signs;
    fake.state.present = new Set(
      page === "options"
        ? ["options"]
        : page === "email"
          ? ["email", "submit"]
          : ["email", "password", "submit"],
    );
    fake.state.entry.inspect =
      page === "options" || entryBeside === "shown"
        ? { ok: true, state: "unique", url: fake.state.pageUrl }
        : {
            ok: true,
            state: "missing",
            url: fake.state.pageUrl,
            shows: "sign-in",
            ...(entryBeside ? { inPage: true } : {}),
          };
  }
  const say = (message: object, from: object = {}) =>
    login.handle(
      { version: 1, type: "login.document.ready", token: "synthetic-token", ...message },
      sender({ documentId: document, ...from }),
    );
  /** Announces what the page shows, as the content script does when asked to start anew. */
  const announce = () => say(shown === "options" ? options : form);

  /** The content script tells of the form's `submit` event, which guards the next page. */
  const submitted = () =>
    login.handle(
      { version: 1, type: "login.document.submitted", token: "synthetic-token" },
      sender({ documentId: document }),
    );

  const sent = (type: string) => fake.state.messages.filter((message) => message.type === type);
  const presses = () => sent("login.entry.press").length;
  const submits = () =>
    sent("login.execute").filter(
      (message) =>
        (message as { operation?: { step: { purpose?: string } } }).operation?.step.purpose ===
        "submit",
    ).length;
  const left = () =>
    reports.filter((report) => "reason" in report && report.reason === "captcha-left");
  const started = () => reports.filter((report) => report.type === "start").length;
  const records = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined) ?? [];

  beforeEach(() => {
    Object.assign(fake.state, {
      storage: {},
      session: {},
      messages: [],
      reconnects: [],
      pageUrl: `${origin}${path}?return_to=%2Fdashboard`,
      tabUrls: {},
      observedPath: path,
      gone: new Set(),
      extracted: {},
      executeReply: undefined,
      disabled: new Set(),
    });
    const opened = { ok: true, signIn: false, start: true, signUp: false };
    fake.state.entry = {
      hosts: { ok: true, hosts: ["login.example"] },
      inspect: { ok: true, state: "unique", url: fake.state.pageUrl },
      press: { ok: true },
      check: opened,
      pressed: opened,
    };
    document = "synthetic-document";
    reports = [];
    entryBeside = undefined;
    checks = "password";
    show("options");
    // The email's button opens the password step under a Turnstile; its button is the
    // person's while that is unsolved.
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: { purpose?: string } };
      fake.state.executeReply = undefined;
      if (step.purpose === "advance") {
        if (checks === "email" && fake.state.signs !== passed) {
          show("email", unsolved);
          fake.state.executeReply = { ok: false, reason: "captcha" };
        } else show("password", checks === "password" ? unsolved : { ...none, password: true });
      } else if (step.purpose === "submit") {
        await submitted();
        if (checks === "result") fake.state.signs = unsolved;
        else if (fake.state.signs === unsolved)
          fake.state.executeReply = { ok: false, reason: "captcha" };
      }
    };
    // The form opens in place, and the content script announces its first step.
    fake.state.onPress = () => {
      show("email");
      setTimeout(() => void announce(), 100);
    };
    fake.state.modal = false;
    fake.state.onReconnect = announce;
  });
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) for (const tab of [1, 2]) listener(tab);
    Object.assign(fake.state, { onExecute: undefined, onPress: undefined, onReconnect: undefined });
  });

  /** A login that filled the form and waits at its unsolved robot check. */
  async function atCaptcha(
    sends = 1,
    picks = false,
    /** What happens before the login; without it, Pateat opens the form by its entry. */
    before?: (h: ReturnType<typeof harness>) => Promise<void>,
  ) {
    const h = harness(
      { siteDefaults: [], bindings: [] },
      {
        allowedOrigins: [],
        uris: async () => ({
          ok: true,
          data: picks
            ? uriMatch({
                candidates: [itemId, otherItemId].map((item) => ({
                  itemId: item,
                  matches: [{ uriIndex: 0, match: 0 }],
                })),
              })
            : uriMatch(),
        }),
        username: true,
        custom: [],
        entries: [entry, topEntry],
        report: (report: LoginReport) => reports.push(report),
      },
    );
    ({ login } = h);
    h.recipes.recipe.mockResolvedValue(recipe);
    h.recipes.starts.mockResolvedValue(startsOf([recipe.steps[0]!]));
    await before?.(h);
    await announce();
    if (picks) {
      await sleep(500);
      await login.handle(
        {
          version: 1,
          type: "login.choice.pick",
          tabId: 1,
          documentId: document,
          connectionId,
          itemId,
          makeDefault: false,
        },
        {
          id: "synthetic-extension",
          url: "chrome-extension://synthetic-extension/popup.html",
        } as never,
      );
    }
    await sleep(3000);
    expect([presses(), submits(), started()]).toEqual([before ? 0 : 1, sends, 1]);
    expect(records()).toMatchObject([{ state: "awaiting-result" }]);
  }
  /** The person solved it, and Pateat pressed the button once. */
  async function pressedPast() {
    show("password", passed);
    await sleep(2000);
    expect(submits()).toBe(2);
  }

  const cases = [
    ["the sign-in options in the same document", "options", undefined],
    ["the sign-in options in a new document", "options", "document-2"],
    ["the email step in the same document", "email", undefined],
    ["the email step in a new document", "email", "document-2"],
  ] as const;
  for (const [name, page, next] of cases)
    for (const solved of [true, false])
      it(`starts again once at ${name}, ${solved ? "after its press" : "left unsolved"}`, async () => {
        await atCaptcha();
        if (solved) await pressedPast();
        const before = submits();
        show(page, none, next);
        if (next) await say({});
        // Not at once: the page may only be on its way to another one.
        await sleep(4000);
        expect([left().length, started()]).toEqual([0, 1]);
        await sleep(8000);
        expect(left()).toEqual([
          expect.objectContaining({
            type: "attempt",
            outcome: "cancelled",
            reason: "captcha-left",
          }),
        ]);
        expect(started()).toBe(2);
        expect(presses()).toBe(page === "options" ? 2 : 1);
        // The second login filled the form up to its own robot check.
        expect(submits()).toBe(before + 1);
        expect(records()).toMatchObject([{ state: "awaiting-result", restarted: true }]);

        // Back a second time, the tab asks: nothing is pressed or sent again.
        show(page, none, next);
        await sleep(15_000);
        expect(left()).toHaveLength(2);
        expect([presses(), submits()]).toEqual([page === "options" ? 2 : 1, before + 1]);
      });

  it("lets another tab of the site sign in once the login ended", async () => {
    await atCaptcha();
    await expect(
      say(form, { tab: { id: 2, incognito: false }, documentId: "tab-2" }),
    ).resolves.toMatchObject({
      ok: false,
      reason: "origin-busy",
    });
    show("options");
    // The page does not announce itself again, as one that was closed meanwhile.
    fake.state.onReconnect = undefined;
    await sleep(10_000);
    expect(left()).toHaveLength(1);
    await expect(
      say(form, { tab: { id: 2, incognito: false }, documentId: "tab-3" }),
    ).resolves.toMatchObject({ ok: true });
  });

  it("asks instead of starting again with an account the person picked", async () => {
    await atCaptcha(1, true);
    show("email");
    await sleep(12_000);
    expect(left()).toHaveLength(1);
    expect(submits()).toBe(1);
    expect(records()).toEqual([]);
  });

  it("goes on waiting while the form asks for the robot check again", async () => {
    await atCaptcha();
    await pressedPast();
    show("password", unsolved);
    await sleep(120_000);
    expect(left()).toEqual([]);
    expect(submits()).toBe(2);
    expect(records()).toMatchObject([{ state: "awaiting-result" }]);
  });

  it("does not take a start that shows only for a moment", async () => {
    await atCaptcha();
    await pressedPast();
    show("options");
    await sleep(3000);
    show("password", passed);
    await sleep(20_000);
    expect(left()).toEqual([]);
    expect(started()).toBe(1);
  });

  it("does not press the email step's button as the one the robot check held", async () => {
    await atCaptcha();
    show("email");
    await sleep(4000);
    expect(submits()).toBe(1);
  });

  it("starts again when the tab opens its sign-in page later, while the result is unknown", async () => {
    await atCaptcha();
    await pressedPast();
    await sleep(30_000);
    expect(records()).toMatchObject([{ state: "reconciling", outcome: "unknown-submit" }]);
    show("options", none, "document-2");
    await say({});
    await sleep(12_000);
    expect(left()).toHaveLength(1);
    expect([presses(), started()]).toEqual([2, 2]);
  });

  // A fixed menu shows its sign-out link beside the options too (amendment of 2026-12-30).
  it("ends the login beside a marker the page showed before it, and presses nothing there", async () => {
    const marked = parseLoginRecipe({ ...recipe, completion: [{ target: target("sign-out") }] });
    await atCaptcha(1, false, async (h) => {
      h.recipes.recipe.mockResolvedValue(marked);
      h.recipes.routes.mockResolvedValue([marked]);
      fake.state.present!.add("sign-out");
      await announce();
      await sleep(500);
      expect(fake.state.session["pateat.login-seen-markers.v1"]).toMatchObject([{ path }]);
      // The person opens the form.
      show("email");
    });
    await pressedPast();
    await sleep(30_000);
    expect(records()).toMatchObject([{ state: "reconciling", outcome: "unknown-submit" }]);
    reports.length = 0;
    show("options", none, "document-2");
    fake.state.present!.add("sign-out");
    await say({});
    await sleep(12_000);
    expect(left()).toHaveLength(1);
    expect(records()).toEqual([]);
    expect(reports).toContainEqual(
      expect.objectContaining({ type: "entry", outcome: "refused", reason: "signed-in" }),
    );
    expect([presses(), started()]).toEqual([0, 0]);
  });

  it("starts again after a robot check the site showed only once the form was sent", async () => {
    checks = "result";
    await atCaptcha();
    await sleep(2000);
    checks = "password";
    show("options");
    await sleep(12_000);
    expect(left()).toHaveLength(1);
    expect([presses(), started()]).toEqual([2, 2]);
  });

  // The site may have refused the password on that page, which its first step alone does not
  // tell: only its reading does, so a page that announces its step at once asks.
  it.each([none, { ...none, alert: true }])(
    "only fills a later page that announces the first step while the result is unknown",
    async (signs) => {
      await atCaptcha();
      await pressedPast();
      await sleep(30_000);
      show("email", signs, "document-2");
      await say(form);
      await sleep(10_000);
      expect(submits()).toBe(2);
      expect(records().filter((record) => record["restarted"] === true)).toEqual([]);
    },
  );

  it("does not take the entry of the page after the sign-in for the start", async () => {
    await atCaptcha();
    await pressedPast();
    fake.state.pageUrl = `${origin}/`;
    fake.state.observedPath = "/";
    show("options", none, "document-2");
    await say({});
    await sleep(20_000);
    expect(left()).toEqual([]);
    expect([presses(), submits()]).toEqual([1, 2]);
  });

  it("does not press the email step's button beside an error as the one the robot check held", async () => {
    await atCaptcha();
    show("email", { ...none, alert: true });
    await sleep(30_000);
    expect(submits()).toBe(1);
    expect(left()).toEqual([]);
  });

  it("settles as before when the session storage takes nothing", async () => {
    await atCaptcha();
    await pressedPast();
    const { session } = fake.browser.storage;
    const { set } = session;
    session.set = async () => Promise.reject(new Error("full"));
    show("options");
    await sleep(60_000);
    session.set = set;
    expect(left()).toEqual([]);
    expect(records()).toMatchObject([{ state: "reconciling", outcome: "unknown-submit" }]);
  });

  // What a page shows of a sign-in that goes on, failed or is done wins over its start.
  const alert = { ...none, alert: true };
  const others = [
    ["a failure beside the email step", "email", alert],
    ["a failure beside the sign-in options", "options", alert],
    ["the account's name beside the sign-in options", "options", { ...none, username: true }],
    ["a code input beside the email step", "email", { ...none, code: true }],
    ["a code input beside the sign-in options", "options", { ...none, code: true }],
    ["a robot check beside the sign-in options", "options", { ...unsolved, password: false }],
    ["a dialog over the sign-in options", "options", none, true],
  ] as const;
  for (const [name, page, signs, modal] of others)
    for (const next of [undefined, "document-2"])
      it(`does not start again at ${name} in ${next ? "a new" : "the same"} document`, async () => {
        await atCaptcha();
        await pressedPast();
        fake.state.modal = modal === true;
        show(page, signs, next);
        if (next) await say({});
        await sleep(30_000);
        expect(left()).toEqual([]);
        expect([presses(), submits(), started()]).toEqual([1, 2, 1]);
        if (page === "email" && signs === alert)
          expect(records()).toMatchObject([{ failureShown: true }]);
        if ("username" in signs) expect(records()).toMatchObject([{ state: "authenticated" }]);
      });

  it.each(["shown", "hidden"] as const)(
    "does not take an entry %s beside the form for the start",
    async (beside) => {
      entryBeside = beside;
      await atCaptcha();
      await pressedPast();
      show("options");
      await sleep(30_000);
      expect(left()).toEqual([]);
      expect([presses(), started()]).toEqual([1, 1]);
    },
  );

  it("goes on to the password in a new document after a robot check of the email step", async () => {
    checks = "email";
    await atCaptcha(0);
    show("email", passed);
    const { onExecute } = fake.state;
    fake.state.onExecute = async () => {
      fake.state.executeReply = undefined;
      show("email", none);
    };
    await sleep(1500);
    fake.state.onExecute = onExecute;
    show("password", { ...none, password: true }, "document-2");
    await say({});
    await sleep(8000);
    expect(left()).toEqual([]);
    expect([started(), submits()]).toEqual([1, 1]);
  });

  it("does not start again when only an earlier button met the robot check", async () => {
    checks = "email";
    await atCaptcha(0);
    show("email", passed);
    await sleep(1500);
    expect(submits()).toBe(1);
    show("options");
    await sleep(30_000);
    expect(left()).toEqual([]);
    expect(records()).toMatchObject([{ state: "reconciling", outcome: "unknown-submit" }]);
    // The first step on a later page only asks, too.
    show("email", none, "document-2");
    await say(form);
    await sleep(10_000);
    expect(submits()).toBe(1);
    expect(records().filter((record) => record["restarted"] === true)).toEqual([]);
  });
});
