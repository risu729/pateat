import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginHandler } from "@pateat/contracts";
import type { CodeWaitHandle, CodeWaitResult, CodeWaits } from "../../service/code-waits";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, startsOf, savedBinding, harness, sender } = createRuntimeTestHarness(fake);

// platform.claude.com (#2049): the `sent` route's press keeps the URL and the document,
// hides the email form and says that a sign-in link was sent. A sign-in input the press
// only hid no longer keeps that page from the judge or from its `link` handler, and
// nothing completes the login there, as only the address was submitted (ADR 0029 and ADR
// 0092 amendments of 2026-12-24). The service is told so (`addressOnly`), so it keeps no
// marker or `signed-in` of that page. Synthetic pages, items and service only.
describe("an email form the `sent` route's press hid in its own document", () => {
  const quiet = { password: false, code: false, captcha: false, invalid: false, alert: false };
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.onExecute = undefined;
    fake.state.tabUrls = {};
    fake.state.tabUpdates = [];
    fake.state.inactive = new Set();
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["email", "continue"]);
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.disabled = new Set();
    fake.state.hiddenInputs = new Set();
    fake.state.closedDialog = false;
    fake.state.modal = false;
    fake.state.codeSent = new Set();
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.signs = quiet;
    fake.state.loaded = true;
    fake.state.extracted = {};
  });
  const recipeWith = (handlers?: LoginHandler[], revision = 1) =>
    parseLoginRecipe({
      version: 1,
      id: savedBinding.recipeId,
      revision,
      origin,
      pageKind: "sign-in",
      slots: ["username"],
      steps: [
        { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("email") }] },
        { kind: "click", path: "/signin", target: target("continue"), purpose: "submit" },
      ],
      sent: { path: "/signin", target: target("continue") },
      completion: [{ target: target("logout") }],
      maxSubmissions: 1,
      ...(handlers ? { handlers } : {}),
    });
  const linkPage: LoginHandler = { kind: "link", path: "/signin" };
  const sentCode: LoginHandler = {
    kind: "sent-code",
    path: "/signin",
    field: target("code"),
    target: target("verify"),
    channel: "email",
  };
  const binding = { ...savedBinding, slots: [{ slot: "username", field: "username" as const }] };
  const source = {
    recipient: "person@example.com",
    sender: "mailer.example",
    channel: "email",
    via: "site",
  } as const;
  const link = "https://login.example/magic?token=synthetic-link-token";
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const described = (path: string, id: string, label: string) => ({
    ok: true,
    observation: {
      version: 1,
      origin,
      path,
      language: "en",
      complete: true,
      candidates: [{ id: "c1", role: "button", target: target(id), label }],
    },
  });
  /** What each click makes the page show, in the same document. */
  function onClick(pages: Record<string, () => void>) {
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as {
        step: { kind: string; target?: { value: string } };
      };
      if (step.kind === "click") pages[step.target?.value ?? ""]?.();
    };
  }
  /** The page keeps its URL and says that a link was sent; `email` as the site leaves it. */
  const saysSent = (email: "hidden" | "disabled" | "gone", ...others: string[]) => {
    fake.state.present = new Set([...(email === "gone" ? [] : ["email"]), "resend", ...others]);
    fake.state.hiddenInputs = new Set(email === "hidden" ? ["email"] : []);
    fake.state.disabled = new Set(email === "disabled" ? ["email"] : []);
    fake.state.extracted = { "signed-in": described("/signin", "resend", "Resend the link") };
  };
  /** The page asks for a mailed code instead, whose Verify opens the home page. */
  const mailsCode = () =>
    onClick({
      continue: () => {
        saysSent("hidden", "code", "verify");
        fake.state.codeSent = new Set(["code"]);
      },
      verify: () => {
        fake.state.observedPath = "/home";
        fake.state.present = new Set(["logout"]);
        fake.state.hiddenInputs = new Set();
      },
    });
  /** A login whose item holds a username alone, with `answer` as the judge's. */
  function signIn(
    answer: Awaited<ReturnType<LoginGeneration["judge"]>>,
    {
      handlers,
      value = { kind: "any", value: null, url: link, ...source },
    }: { handlers?: LoginHandler[]; value?: CodeWaitResult } = {},
  ) {
    const report = vi.fn<(report: LoginReport) => void>();
    const judge = vi.fn<LoginGeneration["judge"]>(async (...args) => {
      args[4]?.();
      return answer;
    });
    const codeWaits = {
      registerCodeWait: vi.fn<CodeWaits["registerCodeWait"]>(async (request) => ({
        kind: "registered",
        handle: {
          id: "synthetic-wait",
          expires: Date.now() + 10 * 60_000,
          site: "login.example",
          channel: request.channel,
          kind: request.kind,
        } satisfies CodeWaitHandle,
      })),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>(async () => value),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => false),
    };
    const used = recipeWith(handlers);
    const h = harness(
      { bindings: [binding] },
      {
        username: true,
        password: "empty",
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
        codeWaits,
        report,
        urls: true,
        generation: {
          available: vi.fn<LoginGeneration["available"]>(async () => "sent"),
          generate: vi.fn<LoginGeneration["generate"]>(async () => ({
            outcome: "skipped",
            reason: "sent",
          })),
          generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
          judge,
          slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
        },
      },
    );
    h.recipes.recipe.mockResolvedValue(used);
    h.recipes.starts.mockImplementation(async (at: string) =>
      at === origin ? startsOf([used.steps[0]!]) : [],
    );
    h.fields.mockResolvedValue("person@example.com");
    const judgeReports = () =>
      report.mock.calls.flatMap(([entry]) =>
        entry.type === "judge" && entry.verdict !== "sent" ? [entry] : [],
      );
    const handlerReports = () =>
      report.mock.calls.flatMap(([entry]) =>
        entry.type === "handler" ? [[entry.kind, entry.outcome]] : [],
      );
    return { h, judge, judgeReports, handlerReports };
  }
  const typed = () =>
    fake.state.messages.flatMap((entry) =>
      entry.type === "login.execute" ? (entry.values ?? []).map((field) => field.slot) : [],
    );
  /** Whether each judge request went with `rejudge` and `addressOnly`, its last arguments. */
  const flags = (judge: ReturnType<typeof signIn>["judge"]) =>
    judge.mock.calls.map((call) => ({
      rejudge: call[10] === true,
      addressOnly: call[11] === true,
    }));
  const settled = (outcome: Record<string, unknown>) =>
    vi.waitFor(() => expect(status()).toMatchObject([{ route: "sent", ...outcome }]), {
      timeout: 8_000,
    });

  it("goes to the judge, and the link page learned there waits for its link", async () => {
    onClick({ continue: () => saysSent("hidden") });
    const { h, judge, handlerReports } = signIn({
      verdict: "challenge",
      recipe: recipeWith([linkPage], 2),
    });
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]), {
      timeout: 8_000,
    });
    expect(judge.mock.calls.map((call) => call[2])).toEqual(["sent"]);
    expect(flags(judge)).toEqual([{ rejudge: false, addressOnly: true }]);
    expect(handlerReports()).toEqual([["link", "link-wait"]]);
    expect(status()).toMatchObject([{ route: "sent", state: "watching", recipeRevision: 2 }]);
    expect(typed()).toEqual(["username"]);
  }, 12_000);

  it("waits for the link, and types no code, where the page also shows a code input", async () => {
    onClick({ continue: () => saysSent("hidden", "code", "verify") });
    const { h, judge, handlerReports } = signIn(
      { verdict: "unclear" },
      {
        handlers: [linkPage],
        value: { kind: "any", value: "482910", url: link, ...source },
      },
    );
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]), {
      timeout: 8_000,
    });
    expect(judge).not.toHaveBeenCalled();
    expect(handlerReports()).toEqual([["link", "link-wait"]]);
    expect(typed()).toEqual(["username"]);
  }, 12_000);

  it.each([
    ["with its link page learned", [linkPage]],
    ["with no page learned", undefined],
  ])(
    "is still the sign-in page while it shows, only disabled, %s",
    async (_, handlers) => {
      onClick({ continue: () => saysSent("disabled") });
      const { h, judge, judgeReports, handlerReports } = signIn(
        { verdict: "signed-in" },
        handlers ? { handlers } : {},
      );
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(
        () =>
          expect(judgeReports()).toMatchObject([{ verdict: "not-sent", reason: "sign-in-shown" }]),
        { timeout: 8_000 },
      );
      expect(judge).not.toHaveBeenCalled();
      expect(handlerReports()).not.toContainEqual(["link", "link-wait"]);
      expect(fake.state.tabUpdates).toEqual([]);
      expect(status()).not.toMatchObject([{ state: "authenticated" }]);
    },
    12_000,
  );

  it("completes nothing, not even on the judge's signed-in", async () => {
    onClick({ continue: () => saysSent("hidden") });
    const { h, judge, judgeReports } = signIn({ verdict: "signed-in" });
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(
      () =>
        expect(judgeReports()).toMatchObject([
          { verdict: "signed-in", notCompleted: "hidden-field", addressOnly: true },
        ]),
      { timeout: 8_000 },
    );
    expect(judge).toHaveBeenCalledTimes(1);
    expect(flags(judge)).toEqual([{ rejudge: false, addressOnly: true }]);
    await settled({ outcome: "unknown-submit", settled: true });
  }, 12_000);

  it("goes with `rejudge` too where a closed dialog holds the form, and still completes nothing", async () => {
    fake.state.closedDialog = true;
    onClick({ continue: () => saysSent("hidden") });
    const { h, judge, judgeReports } = signIn({ verdict: "signed-in" });
    expect(await h.hello()).toEqual({ ok: true });
    await settled({ outcome: "unknown-submit", settled: true });
    expect(flags(judge)).toEqual([{ rejudge: true, addressOnly: true }]);
    expect(judgeReports()).toMatchObject([{ rejudge: true, addressOnly: true }]);
  }, 12_000);

  // The login is held on the page, by the judge's `challenge` or settled by its wrong
  // `signed-in`, until the site signs the person in, as another device's link may.
  describe.each([
    ["challenge", { state: "watching", outcome: "challenge" }],
    ["signed-in", { outcome: "unknown-submit", settled: true }],
  ] as const)("held there on `%s`", (held, outcome) => {
    async function holds() {
      onClick({ continue: () => saysSent("hidden") });
      const login = signIn({ verdict: held });
      expect(await login.h.hello()).toEqual({ ok: true });
      await settled(outcome);
      expect(login.judge).toHaveBeenCalledTimes(1);
      login.judge.mockImplementation(async () => ({ verdict: "signed-in" }));
      return login;
    }
    /** The signed-in home page, which may keep the hidden form in the same document. */
    const signedInHome = (...kept: string[]) => {
      fake.state.pageUrl = `${origin}/home`;
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["help", ...kept]);
      fake.state.hiddenInputs = new Set(kept);
      fake.state.extracted = { "signed-in": described("/home", "help", "Help") };
    };
    /** The later page is judged as any other, without the flag, and completes the login. */
    const completes = async ({ judge, judgeReports }: ReturnType<typeof signIn>) => {
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
        timeout: 15_000,
      });
      expect(flags(judge)).toEqual([
        { rejudge: false, addressOnly: true },
        { rejudge: false, addressOnly: false },
      ]);
      expect(judge.mock.calls[1]![3].path).toBe("/home");
      expect(judgeReports()[1]).toMatchObject({ verdict: "signed-in" });
      expect(judgeReports()[1]).not.toHaveProperty("notCompleted");
      expect(typed()).toEqual(["username"]);
    };

    it("completes in a new document that is signed in", async () => {
      const login = await holds();
      signedInHome();
      fake.state.gone.add("synthetic-document");
      await login.h.hello({ documentId: "signed-in" }, false);
      await completes(login);
      expect(status()).toMatchObject([{ document: { documentId: "signed-in" } }]);
    }, 30_000);

    it("completes when its own document routes to a signed-in path, the form still hidden", async () => {
      const login = await holds();
      signedInHome("email");
      await login.h.login.handle(
        { version: 1, type: "login.document.moved", token: "synthetic-token" },
        sender(),
      );
      await completes(login);
      expect(status()).toMatchObject([{ document: { documentId: "synthetic-document" } }]);
    }, 30_000);
  });

  it("completes on the judge's signed-in, as before, where the page took the form out", async () => {
    onClick({ continue: () => saysSent("gone") });
    const { h, judge, judgeReports } = signIn({ verdict: "signed-in" });
    expect(await h.hello()).toEqual({ ok: true });
    await settled({ state: "authenticated" });
    expect(judge).toHaveBeenCalledTimes(1);
    expect(flags(judge)).toEqual([{ rejudge: false, addressOnly: false }]);
    expect(judgeReports()).toHaveLength(1);
    expect(judgeReports()[0]).not.toHaveProperty("notCompleted");
    expect(judgeReports()[0]).not.toHaveProperty("addressOnly");
  }, 12_000);

  it.each(["hidden", "gone"] as const)(
    "reads no address in the page's header as a sign-in, the form %s",
    async (email) => {
      // The page says where the link went: the content script would find the username.
      onClick({ continue: () => saysSent(email) });
      fake.state.signs = (message: unknown) => ({
        ...quiet,
        ...((message as { account?: unknown }).account ? { username: true } : {}),
      });
      const { h, judge } = signIn({ verdict: "challenge" });
      expect(await h.hello()).toEqual({ ok: true });
      await settled({ state: "watching" });
      expect(judge).toHaveBeenCalledTimes(1);
    },
    12_000,
  );

  it("still types a mailed code there, and completes after it", async () => {
    // The code input has no marks a page's signs read (S3), so the page reads as quiet.
    mailsCode();
    const { h, judge, handlerReports } = signIn(
      { verdict: "challenge", recipe: recipeWith([sentCode], 2) },
      { value: { kind: "any", value: "482910", url: null, ...source } },
    );
    expect(await h.hello()).toEqual({ ok: true });
    await settled({ state: "authenticated" });
    expect(judge).toHaveBeenCalledTimes(1);
    expect(handlerReports()).toEqual([["sent-code", "entered"]]);
    expect(typed()).toEqual(["username", "sent-code"]);
    expect(fake.state.tabUpdates).toEqual([]);
  }, 12_000);

  it("types a mailed code on a path that has a link page too, each target read as its own", async () => {
    mailsCode();
    const { h, judge, handlerReports } = signIn(
      { verdict: "unclear" },
      {
        handlers: [linkPage, sentCode],
        value: { kind: "any", value: "482910", url: link, ...source },
      },
    );
    expect(await h.hello()).toEqual({ ok: true });
    await settled({ state: "authenticated" });
    expect(judge).not.toHaveBeenCalled();
    expect(handlerReports()).toEqual([["sent-code", "entered"]]);
    expect(typed()).toEqual(["username", "sent-code"]);
    expect(fake.state.tabUpdates).toEqual([]);
    const read = fake.state.messages.find(
      (entry) => entry.type === "login.observe" && entry.require?.includes("sent-code") === true,
    );
    expect(read?.targets).toEqual([target("email"), target("code"), target("verify")]);
    expect(read?.require).toEqual(["shown-input", "sent-code", "shown"]);
  }, 12_000);
});
