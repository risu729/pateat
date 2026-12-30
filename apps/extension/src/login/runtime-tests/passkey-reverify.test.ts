import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPasskeyRuntime, type PasskeySource } from "../../passkeys/runtime";
import { createPageMoney, PAGE_MONEY_KEY } from "../page-money";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { sessionValue } = await import("../../storage");
const { origin, connectionId, itemId, setPause, harness } = createRuntimeTestHarness(fake);

// A page after the login asks for the passkey again (ADR 0035 amendment of 2026-12-30, #2561):
// the person opens it from a menu page and presses its one button. Wired as the background
// wires the login and passkey runtimes; synthetic pages and values only.
describe("a passkey asked again after the login (ADR 0035, 2026-12-30)", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.onExecute = undefined;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = undefined;
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.disabled = new Set();
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.switchReply = { ok: true };
    fake.state.chosen = { ok: true, click: "entry" };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    fake.state.cardHints = undefined;
    fake.state.question = undefined;
    fake.state.openTabs = [1];
  });

  const start = (overrides: Parameters<typeof harness>[0] = {}) => {
    const h = harness(overrides, {
      passkeys: async () => ({ passkey: true, discoverable: false }),
      pageMoney: createPageMoney(sessionValue(PAGE_MONEY_KEY)),
    });
    const source = {
      candidates: vi.fn<PasskeySource["candidates"]>(async () => ({
        candidates: [
          {
            credentialId: "AQID",
            rpId: "login.example",
            userHandle: "dXNlcg",
            discoverable: false,
            counter: 0,
          },
        ],
        complete: true,
      })),
      sign: vi.fn(async () => Uint8Array.of(0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01)),
    };
    const report = vi.fn();
    const passkeys = createPasskeyRuntime(source, {
      extensionId: "synthetic-extension",
      pagePermission: h.login.passkeyPagePermission,
      loginAccount: h.login.loginAccount,
      reverification: h.login.passkeyReverification,
      decideReverification: h.login.decideReverification,
      report,
    });
    return { ...h, source, passkeys, report };
  };
  type Started = ReturnType<typeof start>;
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const page = (documentId: string, path: string, tabId = 1) =>
    ({
      id: "synthetic-extension",
      tab: { id: tabId, incognito: false },
      frameId: 0,
      documentId,
      documentLifecycle: "active",
      origin,
      url: `${origin}${path}`,
    }) as never;
  const says = (h: Started, documentId: string, path: string, money: boolean) =>
    h.login.handle(
      { version: 1, type: "login.document.page-money", path, money },
      page(documentId, path),
    );
  /** The tab shows a page that announces itself and, unless it left before, says what it is. */
  async function show(h: Started, documentId: string, path: string, money?: boolean) {
    fake.state.pageUrl = `${origin}${path}`;
    fake.state.tabUrls[1] = `${origin}${path}`;
    const answer = await h.hello({ documentId, url: `${origin}${path}` }, false);
    if (money !== undefined) await says(h, documentId, path, money);
    return answer;
  }
  async function signIn(h: Started) {
    expect(await h.hello()).toMatchObject({ ok: true, pageMoney: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]));
    // Signing awaits Web Crypto, which the harness's auto-advancing timers would outrun.
    vi.useRealTimers();
  }
  const ask = (
    h: Started,
    {
      click = true,
      money = false,
      path = "/details",
      documentId = "details",
      id = "AQID",
      tabId = 1,
    } = {},
  ) =>
    h.passkeys.handle(
      {
        version: 1,
        type: "passkey.get",
        operationId: crypto.randomUUID(),
        userActivation: click,
        focused: true,
        ...(click ? { page: { path, money } } : {}),
        request: {
          challenge: "AAECAwQFBgcICQoLDA0ODw",
          rpId: "login.example",
          allowCredentials: [{ type: "public-key", id }],
        },
      },
      page(documentId, path, tabId),
    );
  /** The flow of #2561 up to the page that asks. */
  async function flow(h: Started) {
    await signIn(h);
    expect(await show(h, "menu", "/menu", false)).toMatchObject({ pageMoney: true });
    await show(h, "details", "/details", false);
  }
  const handedOn = (reason: string) => ({ kind: "delegate", reason });

  it("is answered with the login's item after the press on a details page opened from a menu", async () => {
    const h = start();
    await flow(h);
    // Its request without a press, as on load, is not.
    expect(await ask(h, { click: false })).toEqual(handedOn("confirm-fill"));
    expect(await ask(h)).toMatchObject({ kind: "assertion" });
    expect(h.source.candidates.mock.calls.map((call) => call[3])).toEqual([
      { connectionId, itemId },
    ]);
    expect(h.report).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "assertion", reverification: true }),
    );
  });
  it("is answered after the worker restarted on the page", async () => {
    await flow(start());
    const h = start();
    expect(await ask(h)).toMatchObject({ kind: "assertion" });
  });
  it("is not answered where money moves, nor on the page after, but on the one after that", async () => {
    const h = start();
    await signIn(h);
    await show(h, "menu", "/menu", false);
    await show(h, "transfer", "/transfer", true);
    expect(await ask(h, { documentId: "transfer", path: "/transfer", money: true })).toEqual(
      handedOn("confirm-money"),
    );
    // Also once the page took away what named it.
    expect(await ask(h, { documentId: "transfer", path: "/transfer" })).toEqual(
      handedOn("confirm-money"),
    );
    await show(h, "details", "/details", false);
    expect(await ask(h)).toEqual(handedOn("confirm-money-before"));
    expect(h.source.sign).not.toHaveBeenCalled();
    await show(h, "next", "/next", false);
    expect(await ask(h, { documentId: "next", path: "/next" })).toMatchObject({
      kind: "assertion",
    });
  });
  it("is not answered after a page in place that moved money", async () => {
    const h = start();
    await signIn(h);
    await show(h, "app", "/menu", false);
    await says(h, "app", "/transfer", true);
    expect(await ask(h, { documentId: "app" })).toEqual(handedOn("confirm-money-before"));
  });
  it("is not answered after a page it does not know", async () => {
    const h = start();
    await signIn(h);
    await show(h, "menu", "/menu", false);
    await show(h, "left-at-once", "/forward");
    await show(h, "details", "/details", false);
    expect(await ask(h)).toEqual(handedOn("confirm-page-unknown"));
  });
  it("answers no other credential, and no tab without the login", async () => {
    const h = start();
    await flow(h);
    expect(await ask(h, { id: "BBBB" })).toEqual(handedOn("no-credential"));
    // Another tab has no login of its own, so its request is no re-verification: as before.
    expect(await h.login.passkeyReverification(2, origin, "details")).toBe(false);
    expect(
      await h.login.decideReverification({
        tabId: 2,
        origin,
        documentId: "details",
        incognito: false,
        userActivation: true,
        page: { path: "/details", money: false },
      }),
    ).toEqual({ reason: "confirm-account" });
  });
  it("follows the setting of pages after the login", async () => {
    const h = start({
      pagePermissionDefaults: { "sign-in": "auto", confirm: "off", "personal-details": "fill" },
    });
    await flow(h);
    expect(await ask(h)).toEqual(handedOn("confirm-off"));
  });
  it("is not answered on a paused site", async () => {
    const h = start();
    await flow(h);
    await setPause(h, true);
    expect(await ask(h)).toEqual(handedOn("paused"));
    await setPause(h, false);
    expect(await ask(h)).toMatchObject({ kind: "assertion" });
  });
  it("does not leave for a page that moved, or named a transfer, while it signed", async () => {
    const h = start();
    await flow(h);
    const signed = h.source.sign.getMockImplementation()!;
    h.source.sign.mockImplementationOnce(async () => {
      fake.state.tabUrls[1] = `${origin}/transfer`;
      return signed();
    });
    expect(await ask(h)).toEqual(handedOn("page-moved"));
    fake.state.tabUrls[1] = `${origin}/details`;
    h.source.sign.mockImplementationOnce(async () => {
      await says(h, "details", "/details", true);
      return signed();
    });
    expect(await ask(h)).toEqual(handedOn("page-moved"));
  });
  it("asks only the pages of a tab with a login what they are", async () => {
    const h = start();
    expect(await show(h, "menu", "/menu", false)).not.toHaveProperty("pageMoney");
    expect(fake.state.session["pateat.page-money.v1"]).toBeUndefined();
  });
});
