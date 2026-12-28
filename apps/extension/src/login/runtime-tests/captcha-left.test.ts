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
const { origin, sender, target, startsOf, uriMatch, harness } = createRuntimeTestHarness(fake);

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
      page === "options"
        ? { ok: true, state: "unique", url: fake.state.pageUrl }
        : { ok: true, state: "missing", url: fake.state.pageUrl, shows: "sign-in" };
  }
  const say = (message: object, from: object = {}) =>
    login.handle(
      { version: 1, type: "login.document.ready", token: "synthetic-token", ...message },
      sender({ documentId: document, ...from }),
    );
  /** Announces what the page shows, as the content script does when asked to start anew. */
  const announce = () => say(shown === "options" ? options : form);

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
    show("options");
    // The email's button opens the password step under a Turnstile; its button is the
    // person's while that is unsolved.
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: { purpose?: string } };
      fake.state.executeReply = undefined;
      if (step.purpose === "advance") show("password", unsolved);
      else if (step.purpose === "submit" && fake.state.signs === unsolved)
        fake.state.executeReply = { ok: false, reason: "captcha" };
    };
    // The form opens in place, and the content script announces its first step.
    fake.state.onPress = () => {
      show("email");
      setTimeout(() => void announce(), 100);
    };
    fake.state.onReconnect = announce;
  });
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) for (const tab of [1, 2]) listener(tab);
    Object.assign(fake.state, { onExecute: undefined, onPress: undefined, onReconnect: undefined });
  });

  /** A login that filled the form and waits at its unsolved robot check. */
  async function atCaptcha() {
    const h = harness(
      { siteDefaults: [], bindings: [] },
      {
        allowedOrigins: [],
        uris: async () => ({ ok: true, data: uriMatch() }),
        username: true,
        custom: [],
        entries: [entry],
        report: (report: LoginReport) => reports.push(report),
      },
    );
    ({ login } = h);
    h.recipes.recipe.mockResolvedValue(recipe);
    h.recipes.starts.mockResolvedValue(startsOf([recipe.steps[0]!]));
    await announce();
    await sleep(3000);
    expect([presses(), submits(), started()]).toEqual([1, 1, 1]);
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
});
