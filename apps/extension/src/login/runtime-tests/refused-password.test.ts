import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe, type LoginStep } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
import type { SsoState } from "../runtime/sso-state";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
// The runtime's SSO state, so a test can make the tab's method choice.
const states = vi.hoisted(() => [] as SsoState[]);
vi.mock("../runtime/sso-state", async (original) => {
  const actual = await original<typeof import("../runtime/sso-state")>();
  return {
    ...actual,
    createSsoState: () => {
      const state = actual.createSsoState();
      states.push(state);
      return state;
    },
  };
});
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const {
  origin,
  connectionId,
  itemId,
  otherItemId,
  snapshotId,
  target,
  recipe,
  uriMatch,
  liveDefault,
  setPause,
  harness,
} = createRuntimeTestHarness(fake);
const { REFUSED_PASSWORDS_KEY } = await import("../runtime/refused-passwords");

// A university's housing portal (#2351): the item's `SSO` method is not on the page, so its
// password goes to the portal's own form, which refuses it on every visit.
describe("a password the site refused, of an item that also signs in with SSO", () => {
  const popup = {
    id: "synthetic-extension",
    url: "chrome-extension://synthetic-extension/popup.html",
  } as never;
  const quiet = { password: false, code: false, captcha: false, invalid: false, alert: false };
  const page = parseLoginRecipe({
    ...recipe,
    completion: [{ target: target("logout") }],
    rejection: target("rejected"),
  });
  const emailFirst = parseLoginRecipe({
    ...page,
    slots: ["username", "password"],
    steps: [
      { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("email") }] },
      { kind: "click", path: "/signin", target: target("next"), purpose: "advance" },
      {
        kind: "fill",
        path: "/signin",
        fields: [{ slot: "password", target: target("password") }],
      },
      { kind: "click", path: "/signin", target: target("login"), purpose: "submit" },
    ],
    maxSubmissions: 2,
  });
  const send = fake.browser.tabs.sendMessage;
  let controls: ReturnType<typeof vi.spyOn>;
  const pressed = () =>
    fake.state.messages.flatMap((entry) => {
      if (entry.type !== "login.execute") return [];
      const { step } = (entry as unknown as { operation: { step: LoginStep } }).operation;
      return [step.kind === "click" ? `click:${step.target.value}` : step.kind];
    });
  const kept = () => fake.state.storage[REFUSED_PASSWORDS_KEY];
  const shows = (path: string, present: string[]) => {
    fake.state.pageUrl = `${origin}${path}`;
    fake.state.observedPath = path;
    fake.state.present = new Set(present);
    for (const tabId of Object.keys(fake.state.tabUrls))
      fake.state.tabUrls[Number(tabId)] = fake.state.pageUrl;
  };
  /** What the site answers the sign-in button with. */
  const answers = (answer: () => void) => {
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind === "click" && step.target.value === "login") answer();
    };
  };
  const refuses = () => answers(() => shows("/signin", ["password", "login", "rejected"]));

  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.awaited = { ok: true };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = quiet;
    shows("/signin", ["password", "login"]);
    refuses();
    controls = vi
      .spyOn(fake.browser.tabs, "sendMessage")
      .mockImplementation(async (tabId, message, options) => {
        if (message["type"] !== "login.sso.controls") return send(tabId, message, options);
        // The page never names the provider, also not later.
        const waits = message["changeWithinMs"] as number | undefined;
        if (waits) await new Promise((resolve) => void setTimeout(resolve, waits));
        return { ok: true, complete: true, controls: [{ role: "button", label: "Log in" }] };
      });
  });
  afterEach(() => {
    controls.mockRestore();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });

  /** `sso`: whether the item also signs in with SSO. */
  function open(sso = true, used: LoginRecipe = page) {
    let matching = uriMatch();
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      {},
      {
        uris: async () => ({ ok: true, data: matching }),
        report,
        username: used.slots.includes("username"),
        ...(sso
          ? {
              sso: {
                describe: async () => ({
                  ok: true as const,
                  data: {
                    sourceEvidence: "E".repeat(43),
                    policyRevision: 3,
                    methods: [
                      {
                        method: { number: 1 as const },
                        form: "bracket" as const,
                        automatic: true,
                        label: "Elsewhere",
                      },
                    ],
                  },
                }),
                candidates: async () => ({
                  ok: true as const,
                  data: { sourceEvidence: "E".repeat(43), policyRevision: 3, candidates: [] },
                }),
                validate: vi.fn(),
              } as never,
            }
          : {}),
      },
    );
    const original = h.store.handle.getMockImplementation()!;
    let revisionDate = "2026-12-01T00:00:00Z";
    h.store.handle.mockImplementation(async () => {
      const response = await original();
      if (response.ok) {
        const item = response.catalog.connections[0]!.items[0]!;
        item.revisionDate = revisionDate;
        if (sso)
          item.fields = [
            ...item.fields,
            { id: `custom.${snapshotId}.7`, label: "SSO", name: "SSO", kind: "text" },
          ] as never;
      }
      return response;
    });
    h.recipes.recipe.mockResolvedValue(used);
    return {
      h,
      report,
      edit: () => (revisionDate = "2026-12-02T00:00:00Z"),
      match: (data: typeof matching) => (matching = data),
    };
  }
  type Opened = ReturnType<typeof open>;
  /** A visit in a new tab; the one before was closed. */
  async function visit({ h }: Opened, tabId: number) {
    fake.state.messages = [];
    shows("/signin", ["password", "login"]);
    fake.state.tabUrls[tabId] = fake.state.pageUrl;
    return h.hello({ tab: { id: tabId }, documentId: `document-${String(tabId)}` });
  }
  async function refused(sso = true) {
    const opened = open(sso);
    expect(await visit(opened, 1)).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(opened.report).toHaveBeenCalledWith(
        expect.objectContaining({ type: "attempt", cause: "failure-shown" }),
      ),
    );
    expect(pressed()).toEqual(["fill", "click:login"]);
    for (const listener of fake.state.removed) listener(1);
    return opened;
  }

  it("is only filled on the next visit, and the tab asks", async () => {
    const opened = await refused();
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
    expect(kept()).toEqual([
      { origin, connectionId, itemId, revisionDate: "2026-12-01T00:00:00Z" },
    ]);
    await visit(opened, 2);
    await vi.waitFor(() => expect(pressed()).toEqual(["fill"]));
    // Once filled, the page announces again and the tab asks, without filling it twice.
    expect(await opened.h.hello({ tab: { id: 2 }, documentId: "document-2" })).toEqual({
      ok: false,
      reason: "account-asked",
    });
    expect(
      await opened.h.login.handle({ version: 1, type: "login.choice.get", tabId: 2 }, popup),
    ).toMatchObject({ ok: true, ask: "password-refused", candidates: [{ connectionId, itemId }] });
    expect(opened.report).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "account-asked", detail: "password-refused" }),
    );
    expect(pressed()).toEqual(["fill"]);
  });

  const choosesInPopup = ({ h }: Opened) =>
    h.login.handle(
      {
        version: 1,
        type: "login.choice.pick",
        tabId: 2,
        documentId: "document-2",
        connectionId,
        itemId,
        makeDefault: false,
      },
      popup,
    );
  /** Picks the held account in tab 2's popup, once its page was filled. */
  async function pick(opened: Opened) {
    const { h } = opened;
    await vi.waitFor(() => expect(pressed()).toEqual(["fill"]));
    await h.hello({ tab: { id: 2 }, documentId: "document-2" });
    fake.state.onReconnect = () => h.hello({ tab: { id: 2 }, documentId: "document-2" });
    return choosesInPopup(opened);
  }

  it("is submitted for the person's pick, and is no longer refused then", async () => {
    const opened = await refused();
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
    await visit(opened, 2);
    answers(() => shows("/home", ["logout"]));
    expect(await pick(opened)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(pressed()).toEqual(["fill", "fill", "click:login"]));
    await vi.waitFor(() => expect(kept()).toEqual([]));
  });

  it("stays refused after a pick that submits nothing", async () => {
    const opened = await refused();
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
    await visit(opened, 2);
    await vi.waitFor(() => expect(pressed()).toEqual(["fill"]));
    fake.state.executeReply = { ok: false, reason: "wrong-account" };
    await pick(opened);
    await vi.waitFor(() => expect(pressed()).toEqual(["fill", "fill"]));
    fake.state.executeReply = undefined;
    expect(kept()).toHaveLength(1);
  });

  it("stays refused after a pick whose press the page declined", async () => {
    const opened = await refused();
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
    const before = kept();
    await visit(opened, 2);
    await vi.waitFor(() => expect(pressed()).toEqual(["fill"]));
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind === "click") fake.state.executeReply = { ok: false, reason: "wrong-account" };
    };
    await pick(opened);
    await vi.waitFor(() =>
      expect(opened.report).toHaveBeenCalledWith(
        expect.objectContaining({ type: "attempt", outcome: "wrong-account" }),
      ),
    );
    fake.state.executeReply = undefined;
    expect(pressed()).toEqual(["fill", "fill", "click:login"]);
    await vi.waitFor(() => expect(kept()).toEqual(before));
  });

  it("is refused again after a pick on a paused site", async () => {
    const opened = await refused();
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
    fake.state.tabUrls[2] = `${origin}/signin`;
    await setPause(opened.h, true, 2);
    await visit(opened, 2);
    expect(pressed()).toEqual([]);
    opened.report.mockClear();
    fake.state.onReconnect = () => opened.h.hello({ tab: { id: 2 }, documentId: "document-2" });
    expect(await choosesInPopup(opened)).toMatchObject({ ok: true });
    await vi.waitFor(() =>
      expect(opened.report).toHaveBeenCalledWith(
        expect.objectContaining({ type: "attempt", cause: "failure-shown" }),
      ),
    );
    expect(pressed()).toEqual(["fill", "click:login"]);
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
  });

  it("leaves another account made the site's default on the held page alone", async () => {
    const opened = await refused();
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
    const before = kept();
    await visit(opened, 2);
    await vi.waitFor(() => expect(pressed()).toEqual(["fill"]));
    await opened.h.hello({ tab: { id: 2 }, documentId: "document-2" });
    opened.match({
      ...uriMatch(),
      candidates: [itemId, otherItemId].map((id) => ({
        itemId: id,
        matches: [{ uriIndex: 0, match: 0 }],
      })),
    } as never);
    const catalog = opened.h.store.handle.getMockImplementation()!;
    opened.h.store.handle.mockImplementation(async () => {
      const response = await catalog();
      if (response.ok)
        response.snapshot.settings.siteDefaults = [liveDefault({ itemId: otherItemId })];
      return response;
    });
    opened.report.mockClear();
    expect(await opened.h.hello({ tab: { id: 2 }, documentId: "document-2" })).toEqual({
      ok: true,
    });
    await vi.waitFor(() =>
      expect(opened.report).toHaveBeenCalledWith(
        expect.objectContaining({ type: "attempt", cause: "failure-shown" }),
      ),
    );
    expect(states.at(-1)!.native.get(2)?.account.itemId).not.toBe(itemId);
    // That one holds no SSO method, so its password stays its only way in.
    await new Promise((resolve) => void setTimeout(resolve, 50));
    expect(kept()).toEqual(before);
  });

  it("is not reached through a page's list of accounts", async () => {
    fake.state.storage[REFUSED_PASSWORDS_KEY] = [
      { origin, connectionId, itemId, revisionDate: "2026-12-01T00:00:00Z" },
    ];
    const other = { by: "text" as const, value: "Another account" };
    const { id, revision } = page;
    const afterOther = parseLoginRecipe({
      ...page,
      layout: "1000",
      slots: ["username", "password"],
      steps: [
        {
          kind: "fill",
          path: "/signin",
          fields: [
            { slot: "username", target: target("email") },
            { slot: "password", target: target("password") },
          ],
        },
        { kind: "click", path: "/signin", target: target("login"), purpose: "submit" },
      ],
    });
    const opened = open(true, emailFirst);
    opened.h.recipes.recipe.mockResolvedValue(undefined);
    opened.h.recipes.chooser.mockResolvedValue({
      version: 1,
      id,
      revision,
      origin,
      layout: "1000",
      chooser: { path: "/signin", other, afterOther },
    } as never);
    opened.h.recipes.starts.mockResolvedValue([
      { path: "/signin", steps: [], list: [other] },
    ] as never);
    fake.state.chosen = { ok: true, click: "other" };
    shows("/signin", []);
    await opened.h.hello({ tab: { id: 1 }, documentId: "document-1" });
    await vi.waitFor(() =>
      expect(opened.report).toHaveBeenCalledWith(
        expect.objectContaining({ reason: "account-asked", detail: "password-refused" }),
      ),
    );
    expect(pressed()).toEqual([]);
  });

  it("is submitted again once the item changed", async () => {
    const opened = await refused();
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
    opened.edit();
    await visit(opened, 2);
    await vi.waitFor(() => expect(pressed()).toEqual(["fill", "click:login"]));
  });

  it("changes nothing for an item without an SSO method", async () => {
    const opened = await refused(false);
    await visit(opened, 2);
    await vi.waitFor(() => expect(pressed()).toEqual(["fill", "click:login"]));
    expect(kept()).toBeUndefined();
  });

  it("is kept with the revision the login submitted, not one synced since", async () => {
    const opened = open();
    answers(() => {
      opened.edit();
      shows("/signin", ["password", "login", "rejected"]);
    });
    await visit(opened, 1);
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
    expect(kept()).toMatchObject([{ revisionDate: "2026-12-01T00:00:00Z" }]);
  });

  it("is kept when a handler led to the password's field", async () => {
    const opened = open(
      true,
      parseLoginRecipe({
        ...emailFirst,
        maxSubmissions: 3,
        handlers: [{ kind: "password", path: "/signin", target: target("use-password") }],
      }),
    );
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind !== "click") return;
      if (step.target.value === "next") shows("/signin", ["use-password"]);
      if (step.target.value === "use-password") shows("/signin", ["password", "login"]);
      if (step.target.value === "login") shows("/signin", ["password", "login", "rejected"]);
    };
    fake.state.messages = [];
    shows("/signin", ["email", "next"]);
    expect(await opened.h.hello({ tab: { id: 1 }, documentId: "document-1" })).toEqual({
      ok: true,
    });
    await vi.waitFor(() => expect(kept()).toHaveLength(1), { timeout: 10_000 });
    expect(pressed()).toEqual(["fill", "click:next", "click:use-password", "fill", "click:login"]);
  }, 15_000);

  /** Opens a login whose site asks for an authenticator code after the password. */
  function withCode() {
    const opened = open(
      true,
      parseLoginRecipe({
        ...page,
        handlers: [
          {
            kind: "totp",
            path: "/two-factor",
            field: target("app-code"),
            target: target("verify"),
          },
        ],
      }),
    );
    const catalog = opened.h.store.handle.getMockImplementation()!;
    opened.h.store.handle.mockImplementation(async () => {
      const response = await catalog();
      if (response.ok)
        response.catalog.connections[0]!.items[0]!.fields.push({
          id: "login.totp-code",
          label: "Verification code",
          name: null,
          kind: "otp",
        } as never);
      return response;
    });
    opened.h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.totp-code" ? "012345" : "synthetic-secret",
    );
    return opened;
  }

  it("stays forgotten when the site took it and the page declines a later press", async () => {
    fake.state.storage[REFUSED_PASSWORDS_KEY] = [
      { origin, connectionId, itemId, revisionDate: "2026-11-01T00:00:00Z" },
    ];
    const opened = withCode();
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind !== "click") return;
      if (step.target.value === "login") shows("/two-factor", ["app-code", "verify"]);
      else fake.state.executeReply = { ok: false, reason: "structural-mismatch" };
    };
    await visit(opened, 1);
    await vi.waitFor(
      () => expect(pressed()).toEqual(["fill", "click:login", "fill", "click:verify"]),
      { timeout: 10_000 },
    );
    await new Promise((resolve) => void setTimeout(resolve, 50));
    fake.state.executeReply = undefined;
    expect(kept()).toEqual([]);
  }, 15_000);

  it("is not kept when a code entered after it may be what the site refused", async () => {
    const opened = withCode();
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind !== "click") return;
      if (step.target.value === "login") shows("/two-factor", ["app-code", "verify"]);
      else shows("/two-factor", ["app-code", "verify", "rejected"]);
    };
    await visit(opened, 1);
    await vi.waitFor(
      () =>
        expect(opened.report).toHaveBeenCalledWith(
          expect.objectContaining({ type: "attempt", cause: "failure-shown" }),
        ),
      { timeout: 10_000 },
    );
    expect(pressed()).toEqual(["fill", "click:login", "fill", "click:verify"]);
    await new Promise((resolve) => void setTimeout(resolve, 50));
    expect(kept() ?? []).toEqual([]);
  }, 15_000);

  it("is not kept from a private window", async () => {
    const opened = open();
    fake.state.incognito.add(1);
    shows("/signin", ["password", "login"]);
    await opened.h.hello({ tab: { id: 1, incognito: true }, documentId: "document-1" });
    await vi.waitFor(() =>
      expect(opened.report).toHaveBeenCalledWith(
        expect.objectContaining({ type: "attempt", cause: "failure-shown" }),
      ),
    );
    await new Promise((resolve) => void setTimeout(resolve, 50));
    expect(kept() ?? []).toEqual([]);
  });

  it("holds back the password the chooser took in place of a refused passkey", async () => {
    const opened = await refused();
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
    const native = {
      document: { origin, tabId: 2, frameId: 0, documentId: "document-2" },
      account: { origin, connectionId, itemId },
      chosen: { connectionId, itemId, saved: false, source: "match" as const },
      route: "password" as const,
      automatic: true as const,
      methods: true as const,
      passkeyRefused: true as const,
    };
    states.at(-1)!.native.set(2, native);
    await visit(opened, 2);
    await vi.waitFor(() => expect(pressed()).toEqual(["fill"]));
    // The passkey stays refused for the document.
    expect(states.at(-1)!.native.get(2)).toMatchObject({ route: "password", passkeyRefused: true });
  });

  it("does not hold back a login that types only the account for the IdP", async () => {
    const refusedOne = { origin, connectionId, itemId, revisionDate: "2026-12-01T00:00:00Z" };
    fake.state.storage[REFUSED_PASSWORDS_KEY] = [refusedOne];
    // Without the chooser, which would decide the hand-off set below anew.
    const opened = open(false, emailFirst);
    states.at(-1)!.native.set(1, {
      document: { origin, tabId: 1, frameId: 0, documentId: "document-1" },
      account: { origin, connectionId, itemId },
      chosen: { connectionId, itemId, saved: false, source: "match" },
      route: "password",
      methods: true,
      handoff: true,
      ssoMiss: "items-2",
    });
    shows("/signin", ["email", "next"]);
    await opened.h.hello({ tab: { id: 1 }, documentId: "document-1" });
    await vi.waitFor(() => expect(pressed()).toEqual(["fill", "click:next"]));
    expect(kept()).toEqual([refusedOne]);
    // The login's start says why the chooser found no account for the SSO method.
    expect(opened.report).toHaveBeenCalledWith(
      expect.objectContaining({ type: "start", ssoMiss: "items-2" }),
    );
  });

  it("is not sent from an identifier page either", async () => {
    fake.state.storage[REFUSED_PASSWORDS_KEY] = [
      { origin, connectionId, itemId, revisionDate: "2026-12-01T00:00:00Z" },
    ];
    const opened = open(true, emailFirst);
    shows("/signin", ["email", "next"]);
    await opened.h.hello({ tab: { id: 1 }, documentId: "document-1" });
    await vi.waitFor(() => expect(pressed()).toEqual(["fill"]));
    // The person pressed Next.
    shows("/signin", ["password", "login"]);
    await opened.h.hello({ tab: { id: 1 }, documentId: "document-1" });
    await new Promise((resolve) => void setTimeout(resolve, 200));
    expect(pressed()).not.toContain("click:login");
  });

  it("is forgotten once it is submitted again", async () => {
    const opened = await refused();
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
    opened.edit();
    answers(() => shows("/home", ["logout"]));
    await visit(opened, 2);
    await vi.waitFor(() => expect(kept()).toEqual([]));
  });

  it("stays refused when the login that saw it ends signed in another way", async () => {
    const opened = open();
    await visit(opened, 1);
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
    shows("/home", ["logout"]);
    await opened.h.hello({ documentId: "document-home" }, false);
    await vi.waitFor(() =>
      expect(opened.report).toHaveBeenCalledWith(
        expect.objectContaining({ type: "attempt", state: "authenticated" }),
      ),
    );
    expect(kept()).toHaveLength(1);
  });
});
