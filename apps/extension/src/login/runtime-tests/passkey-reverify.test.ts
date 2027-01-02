import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPasskeyRuntime, type PasskeySource } from "../../passkeys/runtime";
import { createPageMoney, PAGE_MONEY_KEY } from "../page-money";
import { createPageReach, PAGE_REACH_KEY } from "../page-reach";
import type { LoginReport } from "../runtime/report";
import { noMoneySigns, wordDigest, type MoneySigns } from "../../page/money-signs";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { sessionValue } = await import("../../storage");
const { origin, connectionId, itemId, setPause, harness } = createRuntimeTestHarness(fake);

// A page after the login asks for the passkey again (ADR 0035 amendment of 2026-12-30, #2561):
// the person opens it from a menu page and presses its one button. Wired as the background
// wires the login and passkey runtimes; synthetic pages and values only.
const none = noMoneySigns;
const says = (...words: string[]): MoneySigns => ({ ...none, words: words.map(wordDigest) });
const order = says("振込内容の確認");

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

  const start = (overrides: Parameters<typeof harness>[0] = {}, passkey = true) => {
    const reports: LoginReport[] = [];
    const pageReach = createPageReach(sessionValue(PAGE_REACH_KEY));
    const h = harness(overrides, {
      passkeys: async () => ({ passkey, discoverable: false }),
      pageMoney: createPageMoney(sessionValue(PAGE_MONEY_KEY)),
      pageReach,
      report: (entry) => reports.push(entry),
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
      leftLogin: h.login.leftLogin,
      reverification: h.login.passkeyReverification,
      decideReverification: h.login.decideReverification,
      report,
    });
    return { ...h, source, passkeys, report, reports, pageReach };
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
  const tells = (
    h: Started,
    documentId: string,
    path: string,
    signs: MoneySigns,
    pressed = false,
  ) =>
    h.login.handle(
      {
        version: 1,
        type: "login.document.page-money",
        path,
        signs,
        ...(pressed ? { pressed } : {}),
      },
      page(documentId, path),
    );
  /** The tab shows a page that announces itself and, unless it left before, is pressed. */
  async function show(
    h: Started,
    documentId: string,
    path: string,
    signs?: MoneySigns,
    pressed = true,
  ) {
    fake.state.pageUrl = `${origin}${path}`;
    fake.state.tabUrls[1] = `${origin}${path}`;
    const answer = await h.hello({ documentId, url: `${origin}${path}` }, false);
    if (signs) await tells(h, documentId, path, signs, pressed);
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
      signs = none,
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
        page: { path, signs },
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
    expect(await show(h, "menu", "/menu", none)).toMatchObject({ pageMoney: true });
    await show(h, "details", "/details", none);
  }
  /** How often a page was asked to say what it shows and how the next ones are reached. */
  const told = () => fake.state.messages.filter(({ type }) => type === "login.pages.watch").length;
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
    await show(h, "menu", "/menu", none);
    await show(h, "transfer", "/transfer", order);
    expect(await ask(h, { documentId: "transfer", path: "/transfer", signs: order })).toEqual(
      handedOn("confirm-money"),
    );
    // Also once the page took away what named it.
    expect(await ask(h, { documentId: "transfer", path: "/transfer" })).toEqual(
      handedOn("confirm-money"),
    );
    await show(h, "details", "/details", none);
    expect(await ask(h)).toEqual(handedOn("confirm-money-before"));
    expect(h.source.sign).not.toHaveBeenCalled();
    await show(h, "next", "/next", none);
    expect(await ask(h, { documentId: "next", path: "/next" })).toMatchObject({
      kind: "assertion",
    });
  });
  it("is not answered after a page in place that moved money", async () => {
    const h = start();
    await signIn(h);
    await show(h, "app", "/menu", none);
    await tells(h, "app", "/transfer", order, true);
    expect(await ask(h, { documentId: "app" })).toEqual(handedOn("confirm-money-before"));
  });
  it("is not answered on a page in place right after one that moved money again", async () => {
    const h = start();
    await signIn(h);
    await show(h, "app", "/transfer", order);
    await tells(h, "app", "/menu", none, true);
    await tells(h, "app", "/transfer", order, true);
    await tells(h, "app", "/details", none, true);
    expect(await ask(h, { documentId: "app" })).toEqual(handedOn("confirm-money-before"));
    await tells(h, "app", "/next", none, true);
    fake.state.tabUrls[1] = `${origin}/next`;
    expect(await ask(h, { documentId: "app", path: "/next" })).toMatchObject({ kind: "assertion" });
  });
  it("is not answered after a transfer that a page without a press forwards from", async () => {
    const h = start();
    await signIn(h);
    await show(h, "transfer", "/transfer", order);
    await show(h, "working", "/working", none, false);
    await show(h, "details", "/details", none);
    expect(await ask(h)).toEqual(handedOn("confirm-money-before"));
  });
  it("is answered after a home page that shows a balance, but not on it", async () => {
    const h = start();
    await signIn(h);
    const balance: MoneySigns = { ...none, amount: "shown" };
    await show(h, "home", "/home", balance);
    expect(await ask(h, { documentId: "home", path: "/home", signs: balance })).toEqual(
      handedOn("confirm-money"),
    );
    await show(h, "details", "/details", none);
    expect(await ask(h)).toMatchObject({ kind: "assertion" });
  });
  it("is answered after a home page that names what the site offers, but not on it or after a transfer", async () => {
    const h = start();
    await signIn(h);
    const offers: MoneySigns = { ...none, offers: [wordDigest("らくらく積立")] };
    await show(h, "home", "/home", offers);
    expect(await ask(h, { documentId: "home", path: "/home", signs: offers })).toEqual(
      handedOn("confirm-money"),
    );
    await show(h, "details", "/details", none);
    expect(await ask(h)).toMatchObject({ kind: "assertion" });
    await show(h, "transfer", "/transfer", order);
    await show(h, "home-again", "/home", offers);
    await show(h, "details-again", "/details", none);
    expect(await ask(h, { documentId: "details-again" })).toEqual(handedOn("confirm-money-before"));
  });
  it("is not answered after a page it does not know", async () => {
    const h = start();
    await signIn(h);
    await show(h, "menu", "/menu", none);
    await show(h, "left-at-once", "/forward");
    await show(h, "details", "/details", none);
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
        page: { path: "/details", signs: none },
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
      await tells(h, "details", "/details", order);
      return signed();
    });
    expect(await ask(h)).toEqual(handedOn("page-moved"));
  });
  it("asks only the pages of a tab with a login what they are", async () => {
    const h = start();
    expect(await show(h, "menu", "/menu", none)).not.toHaveProperty("pageMoney");
    expect(fake.state.session["pateat.page-money.v1"]).toBeUndefined();
    expect(told()).toBe(0);
  });

  // A page that asks for the passkey once its button is pressed (ADR 0035 amendment of
  // 2026-12-31 on passkey pages, #2635): Pateat presses it once, and its press counts as one.
  describe("on a page that only confirms the person by their passkey", () => {
    const reach = (h: Started, documentId: string, path: string, what: Record<string, unknown>) =>
      h.login.handle(
        { version: 1, type: "login.document.page-reach", path, ...what },
        page(documentId, path),
      );
    /** The tab shows a page that also says how it was reached and what is pressed on it. */
    async function visit(
      h: Started,
      documentId: string,
      path: string,
      press?: string,
      signs: MoneySigns = none,
    ) {
      await show(h, documentId, path);
      await reach(h, documentId, path, { shown: "navigate" });
      await tells(h, documentId, path, signs, press !== undefined);
      if (press) await reach(h, documentId, path, { press });
    }
    /** The login, then a page with a link that is pressed, then the page that asks. */
    async function open(h: Started, press = "link", signs: MoneySigns = none) {
      await signIn(h);
      await visit(h, "menu", "/menu", press, signs);
      await visit(h, "details", "/details");
    }
    const mayPress = (
      h: Started,
      { signs = none, token = "synthetic-token", id = "details" } = {},
    ) =>
      h.login.handle(
        { version: 1, type: "login.document.passkey-page", token, path: "/details", signs },
        page(id, "/details"),
      );
    const said = (h: Started) =>
      h.reports.flatMap((entry) =>
        entry.type === "identity-page" ? [`${entry.outcome} ${entry.reason}`] : [],
      );

    it("is pressed once, and its request then answered with the login's item", async () => {
      const h = start();
      await open(h);
      expect(await ask(h, { click: false })).toEqual(handedOn("confirm-fill"));
      expect(await mayPress(h)).toBe(true);
      expect(await ask(h, { click: false })).toMatchObject({ kind: "assertion" });
      expect(h.source.candidates.mock.calls.map((call) => call[3])).toEqual([
        { connectionId, itemId },
      ]);
      // One press is one answer, and the page is not pressed again, also after a reload.
      expect(await ask(h, { click: false })).toEqual(handedOn("confirm-fill"));
      expect(await mayPress(h)).toBeUndefined();
      await reach(h, "details", "/details", { shown: "reload" });
      expect(await mayPress(h)).toBeUndefined();
      expect(said(h)).toEqual([
        "press passkey",
        "no-press reached-acted",
        "no-press reached-acted",
      ]);
    });
    it("is pressed after a page that names a transfer, once a link there led to it", async () => {
      // #2635 of 2027-01-02: an account page that offers a transfer beside its links.
      const h = start();
      await open(h, "link", order);
      // A request after the person's own press keeps its rule.
      expect(await ask(h)).toEqual(handedOn("confirm-money-before"));
      expect(await mayPress(h)).toBe(true);
      expect(await ask(h, { click: false })).toMatchObject({ kind: "assertion" });
      expect(said(h)).toEqual(["press passkey"]);
    });
    it("is pressed after such a page over one that only forwards", async () => {
      const h = start();
      await signIn(h);
      await visit(h, "menu", "/menu", "link", order);
      await visit(h, "forwards", "/forward");
      await visit(h, "details", "/details");
      expect(await mayPress(h)).toBe(true);
    });
    it("is left to the person after such a page once something else was pressed there", async () => {
      const h = start();
      await signIn(h);
      await visit(h, "menu", "/menu", "link", order);
      await reach(h, "menu", "/menu", { press: "onward" });
      await visit(h, "details", "/details");
      expect(await mayPress(h)).toBeUndefined();
      expect(said(h)).toEqual(["no-press money-before"]);
    });
    it("knows the link that was followed right before the page moved in place", async () => {
      const h = start();
      await signIn(h);
      await visit(h, "menu", "/menu", "button");
      // Neither message waits for the other.
      await Promise.all([
        reach(h, "menu", "/menu", { press: "link" }),
        reach(h, "menu", "/details", { moved: "on" }),
      ]);
      expect(await h.pageReach.of(1, { documentId: "menu", path: "/details" })).toBe("link");
    });
    it("is left to the person where a page that names a transfer goes on by itself", async () => {
      const h = start();
      await signIn(h);
      await visit(h, "menu", "/menu", "link");
      await visit(h, "working", "/working", undefined, order);
      await visit(h, "details", "/details");
      expect(await mayPress(h)).toBeUndefined();
      expect(said(h)).toEqual(["no-press money-before"]);
    });
    it("is left to the person after a page that names a transfer and a link that only goes on", async () => {
      const h = start();
      await open(h, "onward", order);
      expect(await mayPress(h)).toBeUndefined();
      expect(said(h)).toEqual(["no-press money-before"]);
    });
    it("is left to the person after a page that was not read", async () => {
      const h = start();
      await signIn(h);
      await visit(h, "menu", "/menu", "link");
      // It said that it is shown, but left before it said what it shows.
      await show(h, "left-at-once", "/forward");
      await reach(h, "left-at-once", "/forward", { shown: "navigate" });
      await visit(h, "details", "/details");
      expect(await mayPress(h)).toBeUndefined();
      expect(said(h)).toEqual(["no-press money-unknown"]);
    });
    it.each(["button", "form", "ending", "other"])(
      "is left to the person after a page that names a transfer and a press there (%s)",
      async (press) => {
        const h = start();
        await open(h, press, order);
        expect(await mayPress(h)).toBeUndefined();
        expect(said(h)).toEqual(["no-press money-before"]);
      },
    );
    it("is pressed but its request not answered once the page itself names a transfer", async () => {
      const h = start();
      await open(h, "link", order);
      expect(await mayPress(h)).toBe(true);
      expect(await ask(h, { click: false, signs: order })).toEqual(handedOn("confirm-money"));
    });
    it("is pressed again once a link led to it anew", async () => {
      const h = start();
      await open(h);
      expect(await mayPress(h)).toBe(true);
      await visit(h, "menu-again", "/menu", "link");
      await visit(h, "details-anew", "/details");
      expect(await mayPress(h, { id: "details-anew" })).toBe(true);
    });
    it("is not pressed again after another login that no link follows", async () => {
      const h = start();
      await open(h);
      expect(await mayPress(h)).toBe(true);
      const { pageReach } = h;
      await pageReach.announced(1, { documentId: "login-again", path: "/signin" });
      await pageReach.shown(1, { documentId: "login-again", path: "/signin" }, "navigate");
      await pageReach.loginActed(1);
      await visit(h, "details-again", "/details");
      expect(await mayPress(h, { id: "details-again" })).toBeUndefined();
      await visit(h, "menu-again", "/menu", "link");
      await visit(h, "details-anew", "/details");
      expect(await mayPress(h, { id: "details-anew" })).toBe(true);
    });
    it("is allowed once when it asks twice at a time", async () => {
      const h = start();
      await open(h);
      const answers = await Promise.all([mayPress(h), mayPress(h)]);
      expect(answers.filter(Boolean)).toHaveLength(1);
    });
    it("answers one request after its press, whoever made it", async () => {
      const h = start();
      await open(h);
      expect(await mayPress(h)).toBe(true);
      expect(await ask(h)).toMatchObject({ kind: "assertion" });
      expect(await ask(h, { click: false })).toEqual(handedOn("confirm-fill"));
    });
    it("answers no request of another path", async () => {
      const h = start();
      await open(h);
      expect(await mayPress(h)).toBe(true);
      expect(await ask(h, { click: false, path: "/other" })).toEqual(handedOn("confirm-fill"));
    });
    it.each(["button", "form", "ending", "other"])(
      "is left to the person after a press of another kind (%s)",
      async (press) => {
        const h = start();
        await open(h, press);
        expect(await mayPress(h)).toBeUndefined();
        expect(await ask(h, { click: false })).toEqual(handedOn("confirm-fill"));
      },
    );
    it("answers no request of another document, nor one that comes late", async () => {
      const h = start();
      await open(h);
      expect(await mayPress(h)).toBe(true);
      expect(await ask(h, { click: false, documentId: "other" })).toEqual(handedOn("confirm-fill"));
      const now = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(now + 10_001);
      expect(await ask(h, { click: false })).toEqual(handedOn("confirm-fill"));
      clock.mockRestore();
    });
    it("is not pressed where money moves, or by a document that is not the tab's", async () => {
      const h = start();
      await open(h);
      expect(await mayPress(h, { signs: order })).toBeUndefined();
      expect(await mayPress(h, { token: "another-token" })).toBeUndefined();
      expect(said(h)).toEqual(["no-press money-here"]);
    });
    it("is not pressed when the login's item holds no passkey", async () => {
      const h = start({}, false);
      await open(h);
      expect(await mayPress(h)).toBeUndefined();
      expect(said(h)).toEqual(["no-press no-passkey"]);
    });
    it("is not pressed on a site whose passkeys the browser answers", async () => {
      const h = start({ passkeyBrowserSites: [{ hostname: new URL(origin).hostname }] });
      await open(h);
      expect(await mayPress(h)).toBeUndefined();
      expect(await ask(h, { click: false })).toEqual(handedOn("confirm-fill"));
    });
    it("waits for a pause to end, which is said once", async () => {
      const h = start();
      await open(h);
      await setPause(h, true);
      expect(await mayPress(h)).toBe(false);
      expect(await mayPress(h)).toBe(false);
      expect(said(h)).toEqual(["no-press not-allowed"]);
      const looks = () =>
        fake.state.messages.filter(
          (message) => (message as { type?: string }).type === "login.birth-date.watch",
        ).length;
      const before = looks();
      await setPause(h, false);
      await vi.waitFor(() => expect(looks()).toBeGreaterThan(before));
      expect(await mayPress(h)).toBe(true);
    });
    it("follows the setting of pages after the login", async () => {
      const h = start({
        pagePermissionDefaults: { "sign-in": "auto", confirm: "off", "personal-details": "fill" },
      });
      await open(h);
      expect(await mayPress(h)).toBe(false);
    });
  });

  // Until its result is confirmed, and for 30 seconds in the document it completed in, a login
  // answers the tab's requests with its own item: never on a page that something was pressed
  // to reach since and where money may move.
  describe("while the login itself still answers", () => {
    const brand: MoneySigns = {
      amount: "none",
      titles: [wordDigest("〇〇ネット取引")],
      words: [wordDigest("〇〇ネット取引")],
      offers: [],
      controls: true,
    };
    const signInPage = "synthetic-document";
    /** The sign-in page says what it shows before the login's button is pressed. */
    function reports(h: Started, signs: MoneySigns, hang: boolean) {
      let pressed = false;
      fake.state.onExecute = async (message) => {
        const { step } = message["operation"] as { step: { kind: string } };
        if (step.kind !== "click") return tells(h, signInPage, "/signin", signs) as Promise<void>;
        pressed = true;
        // Its result is not known yet.
        return hang ? new Promise<void>(() => undefined) : undefined;
      };
      return () => vi.waitFor(() => expect(pressed).toBe(true));
    }
    async function submitted(signs = brand) {
      const h = start();
      const pressed = reports(h, signs, true);
      await h.hello();
      await pressed();
      vi.useRealTimers();
      expect(await h.login.loginAccount(1, origin)).toEqual({ connectionId, itemId });
      return h;
    }

    it("answers the second factor of the sign-in page, whatever it shows", async () => {
      const h = await submitted();
      expect(
        await ask(h, { click: false, documentId: signInPage, path: "/signin", signs: order }),
      ).toMatchObject({ kind: "assertion" });
    });
    it("answers the second factor of a page that names money only as the site does", async () => {
      const h = await submitted();
      const factor = { click: false, documentId: "factor", path: "/factor" };
      expect(await ask(h, { ...factor, signs: brand })).toMatchObject({ kind: "assertion" });
      const advert: MoneySigns = { ...brand, amount: "shown" };
      expect(await ask(h, { ...factor, signs: advert })).toMatchObject({ kind: "assertion" });
    });
    it("answers a page the site led to that names a trade or shows a fee", async () => {
      const h = await submitted();
      await show(h, "factor", "/two-factor", undefined);
      const factor = { click: false, documentId: "factor", path: "/two-factor" };
      for (const signs of [says("不正取引防止のため、パスキーで認証してください"), order])
        for (const amount of ["none", "asked"] as const)
          // oxlint-disable-next-line no-await-in-loop -- one request after another
          expect(await ask(h, { ...factor, signs: { ...signs, amount } })).toMatchObject({
            kind: "assertion",
          });
    });
    it("hands on the request of a page opened with a press that may move money", async () => {
      const h = await submitted();
      await show(h, "home", "/home", none);
      fake.state.tabUrls[1] = `${origin}/transfer`;
      const transfer = { documentId: "transfer", path: "/transfer", signs: order };
      expect(await ask(h, transfer)).toEqual(handedOn("confirm-money"));
      expect(await ask(h, { ...transfer, click: false })).toEqual(handedOn("confirm-money"));
      // Also of the document that was pressed, on another path.
      expect(await ask(h, { ...transfer, documentId: "home" })).toEqual(handedOn("confirm-money"));
      expect(await ask(h, { ...transfer, signs: { ...none, amount: "asked" } })).toEqual(
        handedOn("confirm-money"),
      );
      expect(h.source.sign).not.toHaveBeenCalled();
      await vi.waitFor(() =>
        expect(h.report).toHaveBeenCalledWith(
          expect.objectContaining({ reason: "confirm-money", duringLogin: true }),
        ),
      );
    });
    it("answers as ever where the sign-in page never said what it shows", async () => {
      const h = start();
      fake.state.onExecute = async (message) => {
        const { step } = message["operation"] as { step: { kind: string } };
        if (step.kind === "click") return new Promise<void>(() => undefined);
      };
      await h.hello();
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "submit-intent" }]));
      vi.useRealTimers();
      expect(
        await ask(h, { documentId: "transfer", path: "/transfer", signs: order }),
      ).toMatchObject({ kind: "assertion" });
    });
    it("holds for the document the login just completed in too", async () => {
      const h = start();
      reports(h, brand, false);
      await signIn(h);
      const here = { documentId: signInPage, click: false };
      expect(await ask(h, { ...here, path: "/factor", signs: brand })).toMatchObject({
        kind: "assertion",
      });
      const transfer = { ...here, path: "/transfer", signs: order };
      expect(await ask(h, transfer)).toMatchObject({ kind: "assertion" });
      await tells(h, signInPage, "/home", none, true);
      expect(await ask(h, transfer)).toEqual(handedOn("confirm-money"));
    });
  });
});
