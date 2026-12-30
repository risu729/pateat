import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginStep } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, harness } = createRuntimeTestHarness(fake);

const elsewhere = "https://news.elsewhere.example/home";
const learned = parseLoginRecipe({
  ...recipe,
  handlers: [
    { kind: "totp", path: "/two-factor", field: target("app-code"), target: target("verify") },
  ],
});
// A site that answered with its sign-in form again signed nobody in: the next address an
// agent opens says nothing of that login (#2576).
describe("a move to another site after the sign-in form showed again (ADR 0022, amended 2026-12-30)", () => {
  const noSigns: Record<string, boolean> = {
    password: false,
    code: false,
    captcha: false,
    invalid: false,
    alert: false,
    username: false,
  };
  /** Makes the tab show `url` with these elements and signs. */
  function show(url: string, present: string[], signs: Record<string, boolean> = {}) {
    fake.state.pageUrl = url;
    fake.state.tabUrls[1] = url;
    fake.state.observedPath = new URL(url).pathname;
    fake.state.present = new Set(present);
    fake.state.signs = { ...noSigns, ...signs };
  }
  const form = (path = "/signin", signs: Record<string, boolean> = {}) =>
    show(`${origin}${path}`, ["password", "login"], { password: true, ...signs });
  const login = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined)?.at(
      -1,
    );
  async function until(check: () => boolean, maxMs = 20_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  const passes = (ms: number) => vi.advanceTimersByTimeAsync(ms);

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
    form();
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  type Harness = Awaited<ReturnType<typeof submitted>>;
  /** A login whose button was just pressed in the document `signin`. */
  async function submitted() {
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      {},
      {
        username: true,
        report,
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
    const original = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const response = await original();
      if (response.ok)
        response.catalog.connections[0]!.items[0]!.fields.push({
          id: "login.totp-code",
          label: "Verification code",
          name: null,
          kind: "otp",
        } as never);
      return response;
    });
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.totp-code" ? "012345" : "synthetic-secret",
    );
    h.recipes.recipe.mockImplementation(async (at: string) =>
      at === origin ? learned : undefined,
    );
    expect(await h.hello({ documentId: "signin" })).toEqual({ ok: true });
    await until(() => clicks().includes("login"));
    return { ...h, report };
  }
  /** Pateat's passkey goes back to the document `again`. */
  const answers = (h: Harness) =>
    h.login.passkeyAnswered(1, origin, "login.example", undefined, {
      incognito: false,
      documentId: "again",
    });
  const clicks = () =>
    fake.state.messages.flatMap((entry) => {
      if (entry.type !== "login.execute") return [];
      const { step } = (entry as unknown as { operation: { step: LoginStep } }).operation;
      return step.kind === "click" ? [step.target.value] : [];
    });
  /** The tab shows the page set by `show` in a new document. */
  const opens = async (h: Harness, documentId: string) => {
    const opened = h.hello({ documentId, url: fake.state.pageUrl }, false);
    await passes(5_000);
    await opened;
  };
  const moves = async (h: Harness, url = elsewhere, signs: Record<string, boolean> = {}) => {
    show(url, [], signs);
    await opens(h, "moved");
  };
  const watched = { state: "reconciling", outcome: "unknown-submit", watch: expect.any(Object) };
  const signedIn = { state: "authenticated", outcome: "authenticated" };
  /** The move ended it. A result that had settled before stays as it was. */
  const left = { state: "blocked", outcome: "unknown-submit" };

  it.each([
    ["its form", {}, "unknown-submit"],
    ["its form with a CAPTCHA", { captcha: true }, "unknown-submit"],
    ["its form with an unsolved CAPTCHA", { captcha: true, captchaUnsolved: true }, "left-origin"],
    ["its form with an error", { alert: true }, "unknown-submit"],
  ] as [string, Record<string, boolean>, string][])(
    "does not complete a login the site answered with %s in a new page",
    async (_name, signs, outcome) => {
      const h = await submitted();
      form("/signin", signs);
      await opens(h, "again");
      await moves(h);
      expect(login()).toMatchObject({ state: "blocked", outcome });
      expect(h.report).toHaveBeenCalledWith(
        expect.objectContaining({ type: "move", reason: "no-factor" }),
      );
    },
  );

  it("does not complete a login whose form showed again on a later page", async () => {
    const h = await submitted();
    show(`${origin}/sorry`, ["continue"]);
    await opens(h, "sorry");
    form();
    await opens(h, "again");
    expect(login()).toMatchObject(watched);
    await moves(h);
    expect(login()).toMatchObject(left);
  });

  it("does not complete a login watched at a step of the person's once its form shows again", async () => {
    const h = await submitted();
    show(`${origin}/approve`, ["continue"]);
    fake.state.extracted = {
      "signed-in": {
        ok: true,
        observation: {
          version: 1,
          origin,
          path: "/approve",
          language: "en",
          complete: true,
          headings: ["Approve the sign-in"],
          candidates: [{ id: "c1", role: "button", target: target("continue"), label: "Continue" }],
        },
      },
    };
    await opens(h, "approve");
    await until(() => login()?.["state"] === "watching");
    form();
    await opens(h, "again");
    await moves(h);
    expect(login()).toMatchObject({ state: "blocked", outcome: "challenge" });
  });

  it("completes a login whose own page showed an alert until the site moved on", async () => {
    const h = await submitted();
    form("/signin", { alert: true });
    await until(() => login()?.["failureShown"] === true);
    await moves(h);
    expect(login()).toMatchObject(signedIn);
  });

  it("completes when the form only showed in a page that was still loading", async () => {
    const h = await submitted();
    form();
    fake.state.loaded = false;
    await opens(h, "again");
    fake.state.loaded = true;
    await moves(h);
    expect(login()).toMatchObject(signedIn);
  });

  it("does not take the username on that site, which may be signed in there before, for this login's", async () => {
    const h = await submitted();
    form();
    await opens(h, "again");
    await moves(h, elsewhere, { username: true });
    expect(login()).toMatchObject(left);
  });

  it("completes on another origin of the login's own site as before", async () => {
    const h = await submitted();
    form();
    await opens(h, "again");
    await moves(h, "https://www.login.example/home");
    expect(login()).toMatchObject(signedIn);
  });

  it("completes on a page of the login's own origin that names the account", async () => {
    const h = await submitted();
    form();
    await opens(h, "again");
    await moves(h, `${origin}/home`, { username: true });
    expect(login()).toMatchObject(signedIn);
  });

  it("completes after a passkey answered since the form showed again", async () => {
    const h = await submitted();
    form();
    await opens(h, "again");
    answers(h);
    await moves(h);
    expect(login()).toMatchObject(signedIn);
  });

  it("completes after a code typed since the form showed again", async () => {
    const h = await submitted();
    form();
    await opens(h, "again");
    show(`${origin}/two-factor`, ["app-code", "verify"], { code: true });
    await h.hello({ documentId: "code", url: fake.state.pageUrl }, false);
    await until(() => clicks().includes("verify"));
    await moves(h);
    expect(login()).toMatchObject(signedIn);
  });

  it("completes when the form only shows for a moment on the way", async () => {
    const h = await submitted();
    form();
    void h.hello({ documentId: "again", url: fake.state.pageUrl }, false);
    await passes(1_500);
    await moves(h);
    expect(login()).toMatchObject(signedIn);
  });

  it("completes a login whose own page kept its form until the site moved on", async () => {
    const h = await submitted();
    await until(() => login()?.["watch"] !== undefined);
    expect(login()).toMatchObject(watched);
    await moves(h);
    expect(login()).toMatchObject(signedIn);
  });

  it("completes after a passkey that a page with the form asked for as the second factor", async () => {
    const h = await submitted();
    form();
    void h.hello({ documentId: "again", url: fake.state.pageUrl }, false);
    await passes(500);
    h.login.passkeyRequested(1, origin);
    answers(h);
    await passes(5_000);
    await moves(h);
    expect(login()).toMatchObject(signedIn);
  });
});
