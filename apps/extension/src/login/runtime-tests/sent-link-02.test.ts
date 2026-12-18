import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe } from "@pateat/contracts";
import type { CodeWaitHandle, CodeWaitResult, CodeWaits } from "../../service/code-waits";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const {
  origin,
  connectionId,
  itemId,
  target,
  startsOf,
  savedBinding,
  excludingLive,
  harness,
  setPause,
  uriMatch,
  realTime,
} = createRuntimeTestHarness(fake);

// The `sent` route (ADR 0092, delivery 8), after its independent review: what keeps an item
// off it, the pages that never take it, a recipe that lacks it, and the first run that
// learns its link page. Synthetic pages, items and service only.
describe("the sent route's guards and first run (ADR 0092, delivery 8)", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.granted = true;
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.onExecute = undefined;
    fake.state.tabUrls = {};
    fake.state.tabUpdates = [];
    fake.state.inactive = new Set();
    fake.state.unfocused = new Set();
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
    fake.state.loaded = true;
    fake.state.openTabs = undefined;
  });
  const steps = [
    { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("email") }] },
    { kind: "click", path: "/signin", target: target("continue"), purpose: "submit" },
  ] as const;
  const plain = {
    version: 1,
    id: savedBinding.recipeId,
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["username"],
    steps,
    completion: [{ target: target("logout") }],
    maxSubmissions: 1,
  } as const;
  const sent = { path: "/signin", target: target("continue") };
  const linkPage = { kind: "link", path: "/check" } as const;
  const recipe = parseLoginRecipe({ ...plain, sent, handlers: [linkPage] });
  /** The first run's recipe: it has the route, and knows no page after its press yet. */
  const unlearned = parseLoginRecipe({ ...plain, sent, completion: undefined });
  const binding = { ...savedBinding, slots: [{ slot: "username", field: "username" as const }] };
  const link = "https://login.example/magic?token=synthetic-link-token";
  const source = {
    recipient: "person@example.com",
    sender: "mailer.example",
    channel: "email",
    via: "site",
  } as const;
  const linked: CodeWaitResult = { kind: "link", url: link, ...source };
  const noPasskey = vi.fn(async () => ({ passkey: false, discoverable: false }));
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const checkPage = {
    ok: true,
    observation: {
      version: 1,
      origin,
      path: "/check",
      language: "en",
      complete: true,
      candidates: [
        { id: "c1", role: "button", target: target("resend"), label: "Resend the link" },
      ],
    },
  };
  /** Continue moves the tab to the page that says a link was sent. */
  const pressSends = () => {
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: { kind: string; target?: { value: string } } })
        .step;
      if (step.kind !== "click" || step.target?.value !== "continue") return;
      fake.state.observedPath = "/check";
      fake.state.pageUrl = `${origin}/check`;
      fake.state.present = new Set(["resend"]);
      fake.state.extracted = { "signed-in": checkPage };
    };
  };
  function codeWaits(answer: () => Promise<CodeWaitResult> = async () => linked) {
    const handle: CodeWaitHandle = {
      id: "synthetic-wait",
      expires: Date.now() + 10 * 60_000,
      site: "login.example",
      channel: "email",
      kind: "link",
    };
    return {
      registerCodeWait: vi.fn<CodeWaits["registerCodeWait"]>(async (request) => ({
        kind: "registered",
        handle: { ...handle, channel: request.channel, kind: request.kind },
      })),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>(async () => answer()),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => false),
    };
  }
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
  /** A login whose item holds a username and, unless `password`, no password. */
  function signIn(
    waits: ReturnType<typeof codeWaits>,
    options: {
      live?: Parameters<typeof harness>[1];
      settings?: Parameters<typeof harness>[0];
      password?: boolean;
      used?: LoginRecipe;
    } = {},
  ) {
    const report = vi.fn<(report: LoginReport) => void>();
    const used = options.used ?? recipe;
    const h = harness(
      { bindings: [{ ...binding, recipeId: used.id }], ...options.settings },
      {
        username: true,
        ...(options.password ? {} : { password: "empty" as const }),
        passkeys: noPasskey,
        codeWaits: waits,
        report,
        urls: true,
        ...options.live,
      },
    );
    h.recipes.recipe.mockResolvedValue(used);
    h.recipes.starts.mockImplementation(async (at: string) =>
      at === origin ? startsOf([used.steps[0]!]) : [],
    );
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username" ? "person@example.com" : "synthetic-secret",
    );
    return { h, report };
  }
  /** Nothing was pressed and no wait registered: no mail was sent. */
  const nothingSent = (waits: ReturnType<typeof codeWaits>) => {
    expect(presses()).toBe(0);
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
  };

  describe("what keeps an item off it", () => {
    it.each<[string, () => Promise<{ passkey: boolean; discoverable: boolean }>]>([
      ["could not finish", async () => ({ passkey: false, discoverable: false, incomplete: true })],
      ["failed", async () => Promise.reject(new Error("locked"))],
    ])("never takes it when the vault's passkey search %s", async (_, passkeys) => {
      const waits = codeWaits();
      const { h } = signIn(waits, { live: { passkeys: vi.fn(passkeys) } });
      expect(await h.hello()).toMatchObject({ ok: false, reason: "no-route" });
      nothingSent(waits);
    });

    it("never takes it on a site whose passkey requests go to the browser (ADR 0007)", async () => {
      const waits = codeWaits();
      const passkeys = vi.fn(async () => ({ passkey: false, discoverable: false }));
      const { h } = signIn(waits, { live: { passkeys, pendingBrowserSite: () => true } });
      expect(await h.hello()).toMatchObject({ ok: false, reason: "no-route" });
      nothingSent(waits);
    });

    it("never takes it for an item whose password the account may not fill", async () => {
      const waits = codeWaits();
      const { h } = signIn(waits, {
        password: true,
        settings: excludingLive(["login.password"]),
      });
      expect(await h.hello()).toMatchObject({ ok: false });
      nothingSent(waits);
    });

    it("never takes it in a window that is not focused, as one restored behind another", async () => {
      fake.state.unfocused = new Set([1]);
      const waits = codeWaits();
      const { h } = signIn(waits);
      expect(await h.hello()).toMatchObject({ ok: false, reason: "no-route" });
      expect(status() ?? []).toEqual([]);
      nothingSent(waits);
    });

    // ADR 0092 amendment of 2026-12-18: zenn.dev in the owner's Chrome was refused
    // `tab-not-shown` every minute or two and never started once the person looked at it.
    it.each([
      [
        "its tab is shown",
        "inactive",
        () => fake.browser.tabs.onActivated.emit({ tabId: 1, windowId: 101 }),
      ],
      [
        "its window takes the focus",
        "unfocused",
        () => fake.browser.windows.onFocusChanged.emit(101),
      ],
    ] as const)("asks the page to announce again once %s", async (_, hidden, show) => {
      fake.browser.tabs.onActivated.clear();
      fake.browser.windows.onFocusChanged.clear();
      fake.state[hidden] = new Set([1]);
      const waits = codeWaits();
      const { h } = signIn(waits);
      expect(await h.hello()).toMatchObject({ ok: false, reason: "no-route" });
      nothingSent(waits);
      // Another tab or no window taking the focus asks nothing.
      fake.browser.tabs.onActivated.emit({ tabId: 2, windowId: 102 });
      fake.browser.windows.onFocusChanged.emit(-1);
      fake.state[hidden] = new Set();
      show();
      await vi.waitFor(() =>
        expect(fake.state.reconnects).toEqual([
          { tabId: 1, frameId: 0, documentId: expect.any(String) },
        ]),
      );
    });

    it("asks nothing again of a page refused for another reason", async () => {
      fake.browser.tabs.onActivated.clear();
      const waits = codeWaits();
      const { h } = signIn(waits, { live: { pendingBrowserSite: () => true } });
      expect(await h.hello()).toMatchObject({ ok: false, reason: "no-route" });
      fake.browser.tabs.onActivated.emit({ tabId: 1, windowId: 101 });
      await Promise.resolve();
      expect(fake.state.reconnects).toEqual([]);
    });

    it("never offers it where its Continue leads to a password page (identifier first)", async () => {
      const waits = codeWaits();
      const identifierFirst = parseLoginRecipe({
        ...plain,
        slots: ["username", "password"],
        steps: [
          steps[0],
          { kind: "click", path: "/signin", target: target("continue"), purpose: "advance" },
          {
            kind: "fill",
            path: "/password",
            fields: [{ slot: "password", target: target("password") }],
          },
          { kind: "click", path: "/password", target: target("login"), purpose: "submit" },
        ],
        sent,
        maxSubmissions: 2,
      });
      const { h } = signIn(waits, { used: identifierFirst });
      expect(await h.hello()).toMatchObject({ ok: false });
      expect(status()?.some((entry) => entry["route"] === "sent") ?? false).toBe(false);
      expect(waits.registerCodeWait).not.toHaveBeenCalled();
    });
  });

  describe("pages that never take it, and one the person asked for", () => {
    it("never presses on a paused site (ADR 0062)", async () => {
      const waits = codeWaits();
      const { h } = signIn(waits);
      await setPause(h, true);
      expect(await h.hello()).toEqual({ ok: false, reason: "paused" });
      nothingSent(waits);
    });

    it("takes it for Log in now in the popup on an excluded site, the popup focused (ADR 0088)", async () => {
      realTime();
      pressSends();
      const waits = codeWaits();
      const { h } = signIn(waits, {
        settings: { excludedSites: [{ hostname: "login.example", includeSubdomains: true }] },
        live: { uris: async () => ({ ok: true as const, data: uriMatch() }) },
      });
      // The excluded site never logs in by itself.
      expect(await h.hello()).toMatchObject({ ok: false });
      nothingSent(waits);
      const popup = {
        id: "synthetic-extension",
        url: "chrome-extension://synthetic-extension/popup.html",
      };
      const offer = (await h.login.handle(
        { version: 1, type: "login.manual.get", tabId: 1 },
        popup,
      )) as { ok: true; targets: { document: unknown; scope: unknown }[] };
      expect(offer.ok).toBe(true);
      const [page] = offer.targets;
      fake.state.onReconnect = async () => void (await h.hello());
      // The open popup holds the focus, so Chrome reads the page's window as unfocused, as
      // on zenn.dev in the owner's Chrome on 2026-12-12 (ADR 0092 amendment of 2026-12-12).
      fake.state.unfocused = new Set([1]);
      expect(
        await h.login.handle(
          {
            version: 1,
            type: "login.manual.start",
            requestId: "manual-request",
            document: page!.document,
            scope: page!.scope,
            connectionId,
            itemId,
          },
          popup,
        ),
      ).toMatchObject({ ok: true });
      await vi.waitFor(() => expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]), {
        timeout: 6_000,
      });
      expect(status()).toMatchObject([{ route: "sent", state: "watching" }]);
      expect(waits.registerCodeWait).toHaveBeenCalledTimes(1);
    }, 10_000);

    it("ends the watch, unopened, when the person goes back to the sign-in page", async () => {
      pressSends();
      const arrived = Promise.withResolvers<void>();
      const waits = codeWaits(async () => {
        await arrived.promise;
        return { ...linked };
      });
      const { h, report } = signIn(waits);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "watching" }]), {
        timeout: 6_000,
      });
      // Back on the email page in a new document: the watched login is abandoned, and the
      // page asks instead of pressing again (ADR 0027).
      fake.state.observedPath = "/signin";
      fake.state.pageUrl = `${origin}/signin`;
      fake.state.present = new Set(["email", "continue"]);
      await h.hello({ documentId: "back-document" });
      await vi.waitFor(() => expect(status() ?? []).toEqual([]), { timeout: 6_000 });
      arrived.resolve();
      await vi.waitFor(() => expect(waits.awaitCodeWait).toHaveBeenCalled());
      expect(presses()).toBe(1);
      expect(waits.registerCodeWait).toHaveBeenCalledTimes(1);
      expect(fake.state.tabUpdates).toEqual([]);
      expect(waitReports(report).map(([outcome]) => outcome)).not.toContain("opened");
    }, 10_000);
  });

  describe("the first run, before the link page is learned", () => {
    function judged(waits: ReturnType<typeof codeWaits>) {
      pressSends();
      const learned = parseLoginRecipe({ ...unlearned, revision: 2, handlers: [linkPage] });
      const judge = vi.fn<LoginGeneration["judge"]>(async (...args) => {
        args[4]?.();
        return { verdict: "challenge", recipe: learned };
      });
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
      const signed = signIn(waits, { used: unlearned, live: { generation } });
      return { ...signed, judge };
    }

    it.each<[string, CodeWaitResult]>([
      ["a link alone", { kind: "any", value: null, url: link, ...source }],
      ["a code and a link", { kind: "any", value: "482910", url: link, ...source }],
    ])(
      "waits for either, learns the link page from the judge and opens %s's link",
      async (_, value) => {
        const waits = codeWaits(async () => value);
        const { h, report, judge } = judged(waits);
        expect(await h.hello()).toEqual({ ok: true });
        await vi.waitFor(() => expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]), {
          timeout: 6_000,
        });
        // Registered before the press for a code or a link on any channel.
        expect(waits.registerCodeWait).toHaveBeenCalledTimes(1);
        expect(waits.registerCodeWait).toHaveBeenCalledWith(
          expect.objectContaining({ channel: "any", kind: "any" }),
        );
        expect(judge.mock.calls.map((call) => call.slice(0, 3))).toEqual([
          [unlearned.id, 1, "sent"],
        ]);
        expect(status()).toMatchObject([{ route: "sent", state: "watching", recipeRevision: 2 }]);
        expect(waitReports(report)).toEqual([
          ["registered", undefined],
          ["link", undefined],
          ["opened", "via-site"],
        ]);
        // Nothing was typed but the username, and neither the code nor the link is logged.
        expect(
          fake.state.messages.flatMap((entry) =>
            entry.type === "login.execute" ? (entry.values ?? []).map((field) => field.slot) : [],
          ),
        ).toEqual(["username"]);
        const logged = JSON.stringify(report.mock.calls);
        for (const secret of ["synthetic-link-token", "482910", "person@example.com"])
          expect(logged).not.toContain(secret);
      },
      10_000,
    );
  });

  describe("a recipe that lacks it (ADR 0058 A)", () => {
    const generatedId = "gen-0123456789abcdef0123456789abcdef";
    const lacking = parseLoginRecipe({ ...plain, id: generatedId });
    function repairing() {
      const claimRepair = vi.fn<NonNullable<LoginGeneration["claimRepair"]>>(async () => ({
        outcome: "not-due",
      }));
      const generation = {
        available: vi.fn<LoginGeneration["available"]>(async () => true),
        generate: vi.fn<LoginGeneration["generate"]>(),
        generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
        judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "unclear" })),
        slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
        claimRepair,
      };
      return { generation, claimRepair };
    }

    it("sends its start page for repair once, for the sent route", async () => {
      const { generation, claimRepair } = repairing();
      const { createRecipeRepairs } = await import("../repair");
      const repairs = createRecipeRepairs({
        read: async () => fake.state.storage["repairs"],
        write: async (value) => {
          fake.state.storage["repairs"] = value;
        },
      });
      const waits = codeWaits();
      const { h, report } = signIn(waits, { used: lacking, live: { generation, repairs } });
      expect(await h.hello()).toEqual({ ok: false, reason: "generating" });
      await vi.waitFor(() => expect(claimRepair).toHaveBeenCalledWith(generatedId, "sent"));
      await vi.waitFor(() =>
        expect(report).toHaveBeenCalledWith(
          expect.objectContaining({ type: "unfit", route: "sent", outcome: "not-due" }),
        ),
      );
      // A repair not due names it, as on sizu.me in the owner's Chrome on 2026-12-11.
      await vi.waitFor(() =>
        expect(report).toHaveBeenCalledWith(
          expect.objectContaining({ type: "refused", detail: "sent-not-taken:repair-not-due" }),
        ),
      );
      nothingSent(waits);
    });

    it("sends it for repair on the item's first login, with no saved binding", async () => {
      // As on zenn.dev and sizu.me in the owner's Chrome on 2026-12-11: a generated recipe
      // that types the email and presses 確認コードを送信, the item never used there yet.
      const { generation, claimRepair } = repairing();
      const { createRecipeRepairs } = await import("../repair");
      const repairs = createRecipeRepairs({
        read: async () => fake.state.storage["repairs"],
        write: async (value) => {
          fake.state.storage["repairs"] = value;
        },
      });
      const identifier = parseLoginRecipe({
        ...plain,
        id: generatedId,
        completion: undefined,
        steps: [
          { ...steps[0], effect: "prepare" },
          { ...steps[1], purpose: "advance" },
        ],
      });
      const waits = codeWaits();
      const { h, report } = signIn(waits, {
        used: identifier,
        settings: { bindings: [] },
        live: { generation, repairs },
      });
      expect(await h.hello()).toEqual({ ok: false, reason: "generating" });
      await vi.waitFor(() => expect(claimRepair).toHaveBeenCalledWith(generatedId, "sent"));
      await vi.waitFor(() =>
        expect(report).toHaveBeenCalledWith(
          expect.objectContaining({ type: "unfit", route: "sent", outcome: "not-due" }),
        ),
      );
      nothingSent(waits);
    });

    it("names why it is not taken when the vault cannot tell about passkeys", async () => {
      const waits = codeWaits();
      const passkeys = vi.fn(async () => ({
        passkey: false,
        discoverable: false,
        incomplete: true,
      }));
      const { h, report } = signIn(waits, { used: lacking, live: { passkeys } });
      expect(await h.hello()).toMatchObject({ ok: false, reason: "no-route" });
      expect(report).toHaveBeenCalledWith(
        expect.objectContaining({ type: "refused", detail: "sent-not-taken:passkey-unknown" }),
      );
      nothingSent(waits);
    });

    it("asks for no repair for an item that holds a passkey", async () => {
      const { generation, claimRepair } = repairing();
      const waits = codeWaits();
      const passkeys = vi.fn(async () => ({ passkey: true, discoverable: false }));
      const { h } = signIn(waits, { used: lacking, live: { generation, passkeys } });
      expect(await h.hello()).toMatchObject({ ok: false, reason: "no-route" });
      expect(claimRepair).not.toHaveBeenCalled();
    });
  });
  describe("a page refused out of view (ADR 0092 amendment of 2026-12-18)", () => {
    it("starts the login once when the page announces again in view", async () => {
      fake.browser.tabs.onActivated.clear();
      fake.browser.windows.onFocusChanged.clear();
      realTime();
      pressSends();
      fake.state.inactive = new Set([1]);
      // The mail never comes here: the login waits for it until its tab closes.
      const waits = codeWaits(() => new Promise<CodeWaitResult>(() => undefined));
      const { h } = signIn(waits);
      expect(await h.hello()).toMatchObject({ ok: false, reason: "no-route" });
      fake.state.onReconnect = async () => void (await h.hello());
      fake.state.inactive = new Set();
      // Both events may come for one look at the page; one mail is sent.
      fake.browser.tabs.onActivated.emit({ tabId: 1, windowId: 101 });
      fake.browser.windows.onFocusChanged.emit(101);
      await vi.waitFor(() => expect(waits.registerCodeWait).toHaveBeenCalledOnce(), {
        timeout: 6_000,
      });
      expect(presses()).toBe(1);
    });
  });
});
