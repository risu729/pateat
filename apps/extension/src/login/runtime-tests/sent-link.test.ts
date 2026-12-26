import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type { CodeWaitHandle, CodeWaitResult, CodeWaits } from "../../service/code-waits";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
import { RemoteReadError } from "../vault";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, savedBinding, startsOf, harness, uriMatch } =
  createRuntimeTestHarness(fake);

// The `sent` route and the `link` page (ADR 0092, delivery 8): an item with a username and
// neither a password nor a passkey types it on an email-only page and presses Continue,
// with its wait registered before; on the page that says a link was sent, the login is
// watched and opens the link its wait brings in its own tab, once. Synthetic pages, items
// and service only.
describe("signing in with a link sent by email (ADR 0092, delivery 8)", () => {
  afterEach(() => {
    vi.useRealTimers();
    fake.state.signIn = false;
    fake.state.signs = undefined;
    fake.state.loaded = true;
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
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.extracted = {};
  });
  const steps = [
    { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("email") }] },
    { kind: "click", path: "/signin", target: target("continue"), purpose: "submit" },
  ] as const;
  const recipe = parseLoginRecipe({
    version: 1,
    id: savedBinding.recipeId,
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["username"],
    steps,
    sent: { path: "/signin", target: target("continue") },
    handlers: [{ kind: "link", path: "/check" }],
    completion: [{ target: target("logout") }],
    maxSubmissions: 1,
  });
  const binding = { ...savedBinding, slots: [{ slot: "username", field: "username" as const }] };
  const link = "https://login.example/magic?token=synthetic-link-token";
  const linked = (overrides: Partial<Extract<CodeWaitResult, { kind: "link" }>> = {}) =>
    ({
      kind: "link",
      url: link,
      recipient: "person@example.com",
      sender: "mailer.example",
      channel: "email",
      via: "site",
      ...overrides,
    }) as const;
  const noPasskey = vi.fn(async () => ({ passkey: false, discoverable: false }));
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  /** Continue moves the tab to the page that says a link was sent. */
  const pressSends = () => {
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: { kind: string; target?: { value: string } } })
        .step;
      if (step.kind !== "click" || step.target?.value !== "continue") return;
      fake.state.observedPath = "/check";
      fake.state.pageUrl = `${origin}/check`;
      fake.state.present = new Set(["resend"]);
    };
  };
  function codeWaits(answer: () => Promise<CodeWaitResult> = async () => linked()) {
    const handle: CodeWaitHandle = {
      id: "synthetic-wait",
      expires: Date.now() + 10 * 60_000,
      site: "login.example",
      channel: "email",
      kind: "link",
    };
    const waits = {
      pressedAtRegister: [] as number[],
      registerCodeWait: vi.fn<CodeWaits["registerCodeWait"]>(async () => {
        waits.pressedAtRegister.push(presses());
        return { kind: "registered", handle };
      }),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>(async () => answer()),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => false),
      removeLeftoverCodeWaits: vi.fn<CodeWaits["removeLeftoverCodeWaits"]>(async () => []),
    };
    return waits;
  }
  const noSigns = { password: false, code: false, captcha: false, invalid: false, alert: false };
  const presses = () =>
    fake.state.messages.filter(
      (entry) =>
        entry.type === "login.execute" &&
        (entry as unknown as { operation: { step: { kind: string } } }).operation.step.kind ===
          "click",
    ).length;
  const waitReports = (report: ReturnType<typeof vi.fn<(report: LoginReport) => void>>) =>
    report.mock.calls.flatMap(([value]) =>
      value.type === "code-wait" ? [[value.outcome, value.reason]] : [],
    );
  /** A login whose item holds a username and no password, on the email-only page. */
  function signIn(
    waits: ReturnType<typeof codeWaits>,
    live: Parameters<typeof harness>[1] = {},
    password = false,
  ) {
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      { bindings: [binding] },
      {
        username: true,
        ...(password ? {} : { password: "empty" as const }),
        passkeys: noPasskey,
        codeWaits: waits,
        report,
        urls: true,
        ...live,
      },
    );
    h.recipes.recipe.mockResolvedValue(recipe);
    h.recipes.starts.mockImplementation(async (at: string) =>
      at === origin ? startsOf([recipe.steps[0]!]) : [],
    );
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username" ? "person@example.com" : "synthetic-secret",
    );
    return { h, report };
  }

  it("presses Continue with the wait registered, then opens the link in the login's tab once", async () => {
    pressSends();
    const waits = codeWaits();
    const { h, report } = signIn(waits);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(fake.state.tabUpdates).toHaveLength(1), { timeout: 6_000 });
    expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]);
    expect(status()).toMatchObject([{ route: "sent", state: "watching" }]);
    // Registered before the press, for a link by email, and the username typed alone.
    expect(waits.pressedAtRegister).toEqual([0]);
    expect(waits.registerCodeWait).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "email", kind: "link" }),
    );
    expect(
      fake.state.messages.flatMap((entry) =>
        entry.type === "login.execute" ? (entry.values ?? []).map((value) => value.slot) : [],
      ),
    ).toEqual(["username"]);
    expect(waitReports(report)).toEqual([
      ["registered", undefined],
      ["link", undefined],
      ["opened", "via-site"],
    ]);
    // The link, its sender and recipient are never logged, with page URLs or without.
    const logged = JSON.stringify(report.mock.calls);
    for (const secret of ["synthetic-link-token", "/magic", "mailer.example", "person@example.com"])
      expect(logged).not.toContain(secret);
  }, 10_000);

  it("takes it again in the automatic login after a logout (ADR 0062; owner, 2026-12-20)", async () => {
    pressSends();
    const waits = codeWaits();
    const { h } = signIn(waits);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(fake.state.tabUpdates).toHaveLength(1), { timeout: 6_000 });
    // The link's page signs in, then shows the site's home page.
    fake.state.tabUrls = {};
    fake.state.observedPath = "/home";
    fake.state.pageUrl = `${origin}/home`;
    fake.state.present = new Set(["logout"]);
    await h.hello({ documentId: "signed-in-document", url: `${origin}/home` }, false);
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 6_000,
    });
    await vi.waitFor(async () => expect(await h.login.active()).toBe(false));
    // After a logout the email-only page shows again in that tab: it logs in again, as a
    // password site does, and the site sends a new link.
    fake.state.observedPath = "/signin";
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.present = new Set(["email", "continue"]);
    const pressed = presses();
    expect(await h.hello({ documentId: "logged-out-document" })).toEqual({ ok: true });
    await vi.waitFor(() => expect(fake.state.tabUpdates).toHaveLength(2), { timeout: 6_000 });
    expect(presses()).toBe(pressed + 1);
    expect(waits.registerCodeWait).toHaveBeenCalledTimes(2);
    expect(waits.pressedAtRegister).toEqual([0, 1]);
    expect(status()).toMatchObject([
      { route: "sent", document: { documentId: "logged-out-document" } },
    ]);
    // It signs in again and the site logs out at once: ADR 0062's limit of two counted
    // logins in 10 minutes makes the tab ask, and no third mail is sent.
    fake.state.tabUrls = {};
    fake.state.observedPath = "/home";
    fake.state.pageUrl = `${origin}/home`;
    fake.state.present = new Set(["logout"]);
    await h.hello({ documentId: "signed-in-again", url: `${origin}/home` }, false);
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 6_000,
    });
    await vi.waitFor(async () => expect(await h.login.active()).toBe(false));
    fake.state.observedPath = "/signin";
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.present = new Set(["email", "continue"]);
    expect(await h.hello({ documentId: "logged-out-again" })).toMatchObject({
      ok: false,
      reason: "relogin-limit",
    });
    expect(presses()).toBe(pressed + 1);
    expect(waits.registerCodeWait).toHaveBeenCalledTimes(2);
  }, 10_000);

  it.each<[string, () => void, Partial<Extract<CodeWaitResult, { kind: "link" }>>, string]>([
    [
      "the tab shows another page",
      () => void (fake.state.tabUrls[1] = `${origin}/elsewhere`),
      {},
      "unwatched",
    ],
    [
      "the link is of another site",
      () => undefined,
      { url: "https://other.example/magic" },
      "unreadable",
    ],
    ["the link is not https", () => undefined, { url: "http://login.example/magic" }, "unreadable"],
    [
      "it was sent to another address",
      () => undefined,
      { recipient: "someone@example.com" },
      "recipient-differs",
    ],
  ])(
    "never opens it when %s",
    async (_, change, overrides, reason) => {
      pressSends();
      const arrived = Promise.withResolvers<void>();
      const waits = codeWaits(async () => {
        await arrived.promise;
        return linked(overrides);
      });
      const { h, report } = signIn(waits);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "watching" }]), {
        timeout: 6_000,
      });
      change();
      arrived.resolve();
      await vi.waitFor(() => expect(waitReports(report).at(-1)).toEqual(["ended", reason]), {
        timeout: 6_000,
      });
      expect(fake.state.tabUpdates).toEqual([]);
      expect(JSON.stringify(report.mock.calls)).not.toContain("magic");
    },
    10_000,
  );

  it.each([
    ["never opens it when a remote vault does not give", new RemoteReadError(true), 0],
    ["still opens it when the local vault cannot read", new Error("synthetic failure"), 1],
  ])(
    "%s the username to compare",
    async (_name, failure, opened) => {
      pressSends();
      const arrived = Promise.withResolvers<void>();
      const waits = codeWaits(async () => {
        await arrived.promise;
        return linked({ recipient: "someone@example.com" });
      });
      const { h, report } = signIn(waits);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "watching" }]), {
        timeout: 6_000,
      });
      h.fields.mockRejectedValue(failure);
      arrived.resolve();
      await vi.waitFor(
        () =>
          expect(waitReports(report).at(-1)).toEqual(
            opened ? ["opened", "via-site"] : ["ended", "recipient-unread"],
          ),
        { timeout: 6_000 },
      );
      expect(fake.state.tabUpdates).toHaveLength(opened);
    },
    10_000,
  );

  // As Beem's, whose item holds a password that its login page never asks for (issue #2384,
  // ADR 0092 amendment of 2026-12-25).
  it("opens the link on the password route too for an item with a password", async () => {
    pressSends();
    fake.state.signs = noSigns;
    const waits = codeWaits();
    const { h, report } = signIn(waits, {}, true);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(fake.state.tabUpdates).toHaveLength(1), { timeout: 6_000 });
    expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]);
    expect(status()).toMatchObject([{ route: "password", state: "watching" }]);
    expect(waits.pressedAtRegister).toEqual([0]);
    expect(waits.registerCodeWait).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "email", kind: "link" }),
    );
    expect(waitReports(report)).toEqual([
      ["registered", undefined],
      ["link", undefined],
      ["opened", "via-site"],
    ]);
    expect(presses()).toBe(1);
    // The link's page signs in, then shows the site's home page.
    fake.state.tabUrls = {};
    fake.state.observedPath = "/home";
    fake.state.pageUrl = `${origin}/home`;
    fake.state.present = new Set(["logout"]);
    await h.hello({ documentId: "signed-in-document", url: `${origin}/home` }, false);
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 6_000,
    });
  }, 10_000);

  // An item with a passkey and no password: its login's stop lies just past the plan's last
  // step (ADR 0036), as claude.ai's (https://github.com/risu729/pateat/issues/2486).
  describe("on the password route for an item with a passkey and no password", () => {
    const passkeyItem = {
      passkeys: vi.fn(async () => ({ passkey: true, discoverable: false })),
    };
    const { completion: _completion, ...open } = recipe;
    const advancing = parseLoginRecipe({
      ...open,
      steps: [steps[0], { ...steps[1], purpose: "advance" }],
      handlers: [{ kind: "link", path: "/signin" }],
    });
    /** Continue shows the next page in place, on the link page's path. */
    const pressShows = (show: () => void) => {
      fake.state.signs = noSigns;
      fake.state.onExecute = async (message) => {
        if ((message["operation"] as { step: { kind: string } }).step.kind !== "click") return;
        show();
      };
    };

    it("opens the link", async () => {
      pressShows(() => (fake.state.present = new Set(["resend"])));
      const waits = codeWaits();
      const { h, report } = signIn(waits, passkeyItem);
      h.recipes.recipe.mockResolvedValue(advancing);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]), {
        timeout: 6_000,
      });
      expect(status()).toMatchObject([{ route: "password", stopAt: 2, state: "watching" }]);
      expect(waits.pressedAtRegister).toEqual([0]);
      expect(waits.registerCodeWait).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ channel: "email", kind: "link" }),
      );
      expect(waitReports(report)).toEqual([
        ["registered", undefined],
        ["link", undefined],
        ["opened", "via-site"],
      ]);
      expect(presses()).toBe(1);
    }, 10_000);

    it("opens the link of the first login too, which learns the page", async () => {
      pressShows(() => {
        fake.state.present = new Set(["resend"]);
        const candidates = [
          { id: "c1", role: "button", target: target("resend"), label: "Try again" },
        ];
        fake.state.extracted = {
          "signed-in": {
            ok: true,
            observation: {
              version: 1,
              origin,
              path: "/signin",
              language: "en",
              complete: true,
              headings: ["Check your email"],
              candidates,
            },
          },
        };
      });
      const { handlers: _handlers, ...first } = advancing;
      const learned = parseLoginRecipe({ ...advancing, revision: 2 });
      const judge = vi.fn<LoginGeneration["judge"]>(async () => ({
        verdict: "challenge",
        recipe: learned,
      }));
      const generation = {
        available: vi.fn<LoginGeneration["available"]>(async () => "sent"),
        generate: vi.fn<LoginGeneration["generate"]>(async () => ({
          outcome: "skipped",
          reason: "sent",
        })),
        generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
        judge,
        slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
      };
      const waits = codeWaits();
      const { h, report } = signIn(waits, { ...passkeyItem, generation });
      h.recipes.recipe.mockResolvedValue(parseLoginRecipe(first));
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]), {
        timeout: 12_000,
      });
      expect(judge).toHaveBeenCalledOnce();
      expect(status()).toMatchObject([{ route: "password", state: "watching", recipeRevision: 2 }]);
      expect(waitReports(report)).toContainEqual(["opened", "via-site"]);
    }, 20_000);

    it("goes to its stop on a password page on that path, and opens nothing", async () => {
      pressShows(() => {
        fake.state.present = new Set(["password", "login"]);
        fake.state.signIn = true;
        fake.state.signs = { ...noSigns, password: true };
      });
      const waits = codeWaits();
      const { h, report } = signIn(waits, passkeyItem);
      h.recipes.recipe.mockResolvedValue(advancing);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "watching" }]), {
        timeout: 15_000,
      });
      await vi.waitFor(() => expect(waits.removeCodeWait).toHaveBeenCalledOnce());
      expect(status()).toMatchObject([{ stepIndex: 2, stopAt: 2, outcome: "challenge" }]);
      expect(waitReports(report)).not.toContainEqual(["link", undefined]);
      expect(fake.state.tabUpdates).toEqual([]);
    }, 20_000);

    type Harness = ReturnType<typeof signIn>["h"];
    /** The page's own conditional request, and what became of it. */
    const ask = (h: Harness, documentId = "synthetic-document") => {
      const asked: { decision?: unknown } = {};
      void h.login
        .conditionalRequest({
          tabId: 1,
          origin,
          documentId,
          signal: new AbortController().signal,
        })
        .then((decision) => (asked.decision = decision));
      return asked;
    };
    const showSent = () => (fake.state.present = new Set(["resend"]));

    it.each([
      ["before the press", undefined],
      ["at once", 0],
      ["after a moment", 500],
      ["just before the second is over", 950],
    ])(
      "answers a passkey request the page makes %s, and opens nothing",
      async (_, after) => {
        let asked: ReturnType<typeof ask> | undefined;
        const { h, report } = signIn(codeWaits(), passkeyItem);
        pressShows(() => {
          showSent();
          if (after === undefined) return;
          if (after) setTimeout(() => (asked = ask(h)), after);
          else asked = ask(h);
        });
        h.recipes.recipe.mockResolvedValue(advancing);
        if (after === undefined) asked = ask(h);
        expect(await h.hello()).toEqual({ ok: true });
        await vi.waitFor(() => expect(asked?.decision).toMatchObject({ kind: "answer" }), {
          timeout: 15_000,
        });
        expect(waitReports(report)).not.toContainEqual(["link", undefined]);
        expect(fake.state.tabUpdates).toEqual([]);
      },
      20_000,
    );

    it("opens nothing while a passkey prompt of the page is open, and counts its answer", async () => {
      const waits = codeWaits();
      const { h } = signIn(waits, passkeyItem);
      pressShows(() => {
        showSent();
        setTimeout(() => h.login.passkeyRequested(1, origin), 100);
        setTimeout(() => h.login.passkeyAnswered(1, origin, "login.example"), 2_500);
      });
      h.recipes.recipe.mockResolvedValue(advancing);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(
        () => expect(status()).toMatchObject([{ stepIndex: 2, stopAt: 2, submissions: 2 }]),
        { timeout: 8_000 },
      );
      expect(fake.state.tabUpdates).toEqual([]);
    }, 15_000);

    it("answers the page's request after a worker restart too", async () => {
      pressShows(showSent);
      const first = signIn(codeWaits(), passkeyItem);
      first.h.recipes.recipe.mockResolvedValue(advancing);
      expect(await first.h.hello()).toEqual({ ok: true });
      let pressed: Record<string, unknown> | undefined;
      await vi.waitFor(
        () => {
          pressed = status()?.find((entry) => entry["state"] === "awaiting-result");
          expect(pressed).toMatchObject({ stepIndex: 1, operationKind: "click" });
        },
        { timeout: 6_000, interval: 5 },
      );
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "watching" }]), {
        timeout: 6_000,
      });
      await vi.waitFor(() => expect(fake.state.tabUpdates).toHaveLength(1));
      fake.state.tabUpdates = [];
      fake.state.tabUrls = {};
      fake.state.storage["pateat.login-attempts.v5"] = [{ ...pressed, changedAt: Date.now() }];
      const query = fake.browser.tabs.query;
      fake.browser.tabs.query = async () => [{ id: 1 }] as never;
      try {
        const { h } = signIn(codeWaits(), passkeyItem);
        h.recipes.recipe.mockResolvedValue(advancing);
        const asked = ask(h);
        void h.hello({}, false);
        await vi.waitFor(() => expect(asked.decision).toMatchObject({ kind: "answer" }), {
          timeout: 15_000,
        });
        expect(fake.state.tabUpdates).toEqual([]);
      } finally {
        fake.browser.tabs.query = query;
      }
    }, 30_000);

    // The login's stop hands on a request of a path the page left (ADR 0034).
    it.each([
      ["before the press", false],
      ["after it", true],
    ])(
      "opens the link on a page that left the path of the request it made %s",
      async (_, late) => {
        const { h, report } = signIn(codeWaits(), passkeyItem);
        pressShows(() => {
          if (late) ask(h);
          fake.state.observedPath = "/check";
          fake.state.pageUrl = `${origin}/check`;
          showSent();
        });
        h.recipes.recipe.mockResolvedValue(
          parseLoginRecipe({ ...advancing, handlers: [{ kind: "link", path: "/check" }] }),
        );
        if (!late) ask(h);
        expect(await h.hello()).toEqual({ ok: true });
        await vi.waitFor(() => expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]), {
          timeout: 8_000,
        });
        expect(waitReports(report)).toContainEqual(["opened", "via-site"]);
      },
      15_000,
    );

    // As for any login that stops before a missing password (ADR 0036).
    it("is not signed in by the account's name on a page after the link", async () => {
      pressShows(showSent);
      const { h } = signIn(codeWaits(), passkeyItem);
      h.recipes.recipe.mockResolvedValue(advancing);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(fake.state.tabUpdates).toHaveLength(1), { timeout: 6_000 });
      fake.state.tabUrls = {};
      fake.state.present = new Set();
      fake.state.messages = [];
      await h.hello({ documentId: "reloaded-document" }, false);
      await vi.waitFor(
        () =>
          expect(fake.state.messages.filter((entry) => entry.type === "login.state")).not.toEqual(
            [],
          ),
        { timeout: 6_000 },
      );
      for (const entry of fake.state.messages) expect(entry).not.toHaveProperty("account");
      expect(status()).toMatchObject([{ state: "watching" }]);
    }, 15_000);
  });

  // Another account of the site, asked for its password in place on the link page's path.
  it.each([
    ["at once", 0, true],
    ["after a moment", 700, true],
    ["once it loaded", 700, false],
  ])(
    "goes on to a password page that shows on the link page's path %s",
    async (_, after, loaded) => {
      const observation = {
        version: 1,
        origin,
        path: "/signin",
        language: "en",
        complete: true,
        candidates: [
          { id: "c1", role: "password", target: target("password"), label: "Password" },
          { id: "c2", role: "button", target: target("login"), label: "Log in" },
        ],
      };
      fake.state.onExecute = async (message) => {
        if ((message["operation"] as { step: { kind: string } }).step.kind !== "click") return;
        fake.state.present = new Set();
        fake.state.signs = noSigns;
        fake.state.loaded = loaded;
        const show = () => {
          fake.state.present = new Set(["password", "login"]);
          fake.state.signIn = true;
          fake.state.signs = { ...noSigns, password: true };
          fake.state.loaded = true;
          fake.state.extracted = { login: { ok: true, observation } };
        };
        if (after) setTimeout(show, after);
        else show();
      };
      const { completion: _completion, ...open } = recipe;
      const known = parseLoginRecipe({
        ...open,
        steps: [steps[0], { ...steps[1], purpose: "advance" }],
        handlers: [{ kind: "link", path: "/signin" }],
      });
      const generation = {
        available: vi.fn<LoginGeneration["available"]>(async () => "sent"),
        generate: vi.fn<LoginGeneration["generate"]>(async () => ({
          outcome: "abstained",
          reason: "ambiguous",
        })),
        generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
        judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "challenge" })),
        slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
      };
      const { h, report } = signIn(
        codeWaits(),
        { generation, uris: async () => ({ ok: true, data: uriMatch() }) },
        true,
      );
      h.recipes.recipe.mockResolvedValue(known);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(generation.generate).toHaveBeenCalledOnce(), {
        timeout: 12_000,
      });
      expect(waitReports(report)).not.toContainEqual(["link", undefined]);
      expect(fake.state.tabUpdates).toEqual([]);
    },
    20_000,
  );

  it("waits for no link where the password route types a password", async () => {
    pressSends();
    const waits = codeWaits();
    const { h } = signIn(waits, {}, true);
    const typed = parseLoginRecipe({
      ...recipe,
      slots: ["username", "password"],
      steps: [
        steps[0],
        { kind: "fill", path: "/signin", fields: [{ slot: "password", target: target("secret") }] },
        steps[1],
      ],
    });
    h.recipes.recipe.mockResolvedValue(typed);
    fake.state.present = new Set(["email", "secret", "continue"]);
    await h.hello();
    await vi.waitFor(() => expect(presses()).toBe(1), { timeout: 6_000 });
    await vi.waitFor(() => expect(status()).toMatchObject([{ route: "password" }]));
    expect(waits.registerCodeWait).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "link" }),
    );
    expect(fake.state.tabUpdates).toEqual([]);
  }, 10_000);

  it("never takes the sent route for an item with a passkey", async () => {
    const waits = codeWaits();
    const passkeys = vi.fn(async () => ({ passkey: true, discoverable: false }));
    const { h } = signIn(waits, { passkeys });
    // Its passkey is not discoverable and the recipe stops before no password: no route.
    expect(await h.hello()).toMatchObject({ ok: false, reason: "no-route" });
    expect(status() ?? []).toEqual([]);
    expect(presses()).toBe(0);
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
  });

  // ADR 0092 amendment of 2026-12-18 (owner): the login runs in the background, as in a
  // tab its window does not show, behind another window.
  it("takes it in a tab its window does not show, in a window that is not focused", async () => {
    pressSends();
    fake.state.inactive = new Set([1]);
    fake.state.unfocused = new Set([1]);
    const waits = codeWaits();
    const { h } = signIn(waits);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(fake.state.tabUpdates).toHaveLength(1), { timeout: 6_000 });
    expect(waits.pressedAtRegister).toEqual([0]);
    expect(presses()).toBe(1);
    expect(status()).toMatchObject([{ route: "sent", state: "watching" }]);
  }, 10_000);
});
