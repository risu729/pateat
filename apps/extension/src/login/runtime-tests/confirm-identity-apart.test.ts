import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginOperation } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { pickFixture } = await import("./confirmation-pick-fixture");
const { sessionValue } = await import("../../storage");
const { createPageReach, PAGE_REACH_KEY } = await import("../page-reach");
const { createPageMoney, PAGE_MONEY_KEY } = await import("../page-money");
const { PASSED_BARS_MS } = await import("../runtime/identity-claims");
const { MAX_BY_HAND } = await import("../runtime/confirm-state");
const {
  harness,
  sender,
  sessionKey,
  uris,
  both,
  confirmations,
  cached,
  settled,
  setPause,
  press: fillPress,
  recipe,
  origin,
  connectionId,
  itemId,
  otherItemId,
  startsOf,
  savedBinding,
} = pickFixture(fake);

// A page that only confirms who the person is, in a tab where Pateat did not log in, as a site
// that keeps its session for long (ADR 0035 amendment of 2027-01-01): two hosts of one site, and
// a link from the first to the question on the second. Synthetic sites and values only.
type H = ReturnType<typeof harness>;
type From = Record<string, unknown>;
const home = "https://www.login.example/mypage";
const question = `${origin}/confirm`;
const recordKey = PAGE_REACH_KEY.replace("session:", "");
const pageReach = () => createPageReach(sessionValue(PAGE_REACH_KEY));
const told = (h: H, message: Record<string, unknown>, from: From = {}) =>
  h.login.handle({ version: 1, ...message }, sender(from));
const reach = (h: H, what: Record<string, unknown>, from: From) =>
  told(
    h,
    { type: "login.document.page-reach", path: new URL(fake.state.pageUrl).pathname, ...what },
    from,
  );
const rows = (reports: LoginReport[]) =>
  reports.flatMap((entry) =>
    entry.type === "identity-page" ? [[entry.outcome, entry.reason].filter(Boolean).join(" ")] : [],
  );
type Kept = {
  presses?: { state: string; login?: string }[];
  byHand?: unknown[];
};
const kept = () => (fake.state.session[sessionKey] ?? {}) as Kept;
const states = () => kept().presses?.map(({ state }) => state) ?? [];

let documents = 0;
let pressIds: string[];
beforeEach(() => {
  documents = 0;
  pressIds = [];
  fake.state.onIdentity = undefined;
});

/** A tab whose site Pateat did not log in to. */
function open(
  live: Parameters<typeof harness>[1] = {},
  settings: Parameters<typeof harness>[0] = {},
) {
  const reports: LoginReport[] = [];
  const h = harness(settings, {
    uris,
    pageReach: pageReach(),
    ...live,
    report: (entry) => reports.push(entry),
  });
  h.recipes.routes.mockImplementation(async (at) => (at === origin ? [cached()] : []));
  h.recipes.recipe.mockResolvedValue(undefined);
  return { h, reports };
}
/** Shows a page that says what is pressed on it once the answer asks for that. */
async function visit(h: H, url: string, from: From = {}, start = false) {
  documents += 1;
  const document = { documentId: `document-${documents}`, ...from };
  fake.state.pageUrl = url;
  fake.state.observedPath = new URL(url).pathname;
  fake.state.present = new Set();
  const answer = (await h.hello(document, start)) as { pageReach?: true };
  if (answer.pageReach) await reach(h, { shown: "navigate" }, document);
  return { document, asked: answer.pageReach === true };
}
/** Follows a link on the page `document` to the question, and says what became of it. */
async function asks(
  h: H,
  reports: LoginReport[],
  {
    from = {},
    during,
    path = "/confirm",
  }: { from?: From; during?: () => unknown; path?: string } = {},
) {
  const before = rows(reports).length;
  documents += 1;
  const document = { documentId: `document-${documents}`, ...from };
  fake.state.pageUrl = `${origin}${path}`;
  fake.state.observedPath = path;
  fake.state.present = new Set(["password", "login"]);
  fake.state.onReconnect = () => h.hello(document, false);
  fake.state.onIdentity = async ({ type, token, pressId }) => {
    if (type === "login.identity.look") {
      await reach(h, { shown: "navigate" }, document);
      return { ok: true };
    }
    pressIds.push(pressId as string);
    await during?.();
    const allowed = await told(
      h,
      { type: "login.identity.authorize", token, pressId, destinations: [] },
      document,
    );
    return allowed === true ? { ok: true } : { ok: false, reason: "not-allowed" };
  };
  await h.hello(document, false);
  await vi.waitFor(() => expect(rows(reports).length).toBeGreaterThan(before));
  await settled(h);
  fake.state.onReconnect = undefined;
  return rows(reports).slice(before);
}
/** The everyday case: the site's page, a link, the question. */
async function link(h: H, reports: LoginReport[], page: Parameters<typeof asks>[2] = {}) {
  const { document } = await visit(h, home, page.from);
  await reach(h, { press: "link" }, document);
  return asks(h, reports, page);
}

describe("a site the person is signed in to already", () => {
  it("has the question that a link leads to pressed once", async () => {
    const { h, reports } = open();
    expect(await link(h, reports)).toEqual(["submitted"]);
    expect(confirmations()).toHaveLength(1);
    expect(confirmations()[0]!.operation.attemptId).toBe("confirm:only");
    expect(states()).toEqual(["sent"]);
    expect(kept().presses![0]).not.toHaveProperty("login");
    expect(JSON.stringify(fake.state.session)).not.toContain("synthetic-secret");
  });

  it("has a secret answer, which the field's question asks for, sent the same way", async () => {
    const { h, reports } = open({ custom: [{ name: "秘密のこたえ", kind: "text" }] });
    h.settings.settings.bindings.push({
      ...savedBinding,
      recipeId: cached().id,
      slots: [{ slot: "password", field: { custom: "秘密のこたえ" } }],
    });
    expect(await link(h, reports)).toEqual(["submitted"]);
    const look = fake.state.messages.find(({ type }) => type === "login.identity.look");
    expect(look).toMatchObject({ value: { name: "秘密のこたえ" } });
  });

  it("does not know how the tab's first page was reached, and says so", async () => {
    const { h, reports } = open();
    expect(await asks(h, reports)).toEqual(["fill-only reached-unknown"]);
  });

  it.each([
    ["button", "fill-only reached-acted"],
    ["form", "fill-only reached-acted"],
    ["ending", "fill-only reached-ending"],
    ["other", "fill-only reached-unknown"],
  ])("leaves the button to the person after %s", async (press, row) => {
    const { h, reports } = open();
    const { document } = await visit(h, home);
    await reach(h, { press }, document);
    expect(await asks(h, reports)).toEqual([row]);
  });

  it("does not trust a link of another site, as one in a mail", async () => {
    const { h, reports } = open();
    const { document, asked } = await visit(h, "https://mail.example/inbox");
    expect(asked).toBe(true);
    await reach(h, { press: "link" }, document);
    expect(await asks(h, reports)).toEqual(["fill-only reached-unknown"]);
  });

  it("does not take a mail's page for the site's when the page before speaks late", async () => {
    const { h, reports } = open();
    const first = await visit(h, home);
    const { document } = await visit(h, "https://mail.example/inbox");
    const late = () => reach(h, { moved: "on", path: "/late" }, { ...first.document, url: home });
    await late();
    await reach(h, { press: "link" }, document);
    await late();
    expect(await asks(h, reports)).toEqual(["fill-only reached-unknown"]);
  });

  it("knows the page before it also when the worker restarted there", async () => {
    const first = open();
    const { document } = await visit(first.h, home);
    const { h, reports } = open();
    await reach(h, { press: "link" }, document);
    expect(await asks(h, reports)).toEqual(["submitted"]);
  });

  it("is pressed again on a later visit, but not within ten minutes", async () => {
    const { h, reports } = open();
    await link(h, reports);
    const now = vi.spyOn(Date, "now");
    const at = Date.now();
    await visit(h, `${origin}/details`);
    await vi.waitFor(() => expect(states()).toEqual(["passed"]));
    now.mockImplementation(() => at + PASSED_BARS_MS - 60_000);
    expect(await link(h, reports)).toEqual(["fill-only sent-before"]);
    now.mockImplementation(() => at + PASSED_BARS_MS + 60_000);
    expect(await link(h, reports)).toEqual(["submitted"]);
    expect(states()).toEqual(["sent"]);
  });

  it("is not pressed in another tab while it is not known what became of it", async () => {
    const { h, reports } = open();
    await link(h, reports);
    const from = { tab: { id: 2, incognito: false } };
    expect(await link(h, reports, { from })).toEqual(["fill-only sent-before"]);
    // That says nothing of the first tab's.
    expect(states()).toEqual(["sent"]);
  });
});

describe("a question that sends itself with the value", () => {
  const sending = () => {
    const page = cached();
    const fill = page.steps.find((step) => step.kind === "fill")!;
    return { ...page, steps: [{ ...fill, effect: "submit" as const, event: "input" as const }] };
  };
  it("is not even filled in another tab while it is not known what became of it", async () => {
    const { h, reports } = open();
    h.recipes.routes.mockImplementation(async (at) => (at === origin ? [sending()] : []));
    expect(await link(h, reports)).toEqual(["submitted by-itself"]);
    expect(kept().presses).toEqual([expect.objectContaining({ state: "sent", itself: true })]);
    const filled = confirmations().length;
    const from = { tab: { id: 2, incognito: false } };
    expect(await link(h, reports, { from })).toEqual(["fill-only sent-before"]);
    expect(confirmations()).toHaveLength(filled);
    // Nor just after it went through.
    await visit(h, `${origin}/details`);
    await vi.waitFor(() => expect(states()).toEqual(["passed"]));
    expect(await link(h, reports, { from })).toEqual(["fill-only sent-before"]);
    expect(confirmations()).toHaveLength(filled);
  });
});

describe("a tab where Pateat logs in later, or did before", () => {
  const signIn = async (h: H) => {
    h.recipes.starts.mockResolvedValue(startsOf([recipe.steps[0]!]));
    h.recipes.recipe.mockImplementation(async (_at, path) =>
      path === "/signin" ? recipe : undefined,
    );
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as LoginOperation).step.kind === "click")
        fake.state.present = new Set(["authenticated"]);
    };
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    const document = { documentId: "login-document" };
    expect(await h.hello(document)).toMatchObject({ ok: true });
    await vi.waitFor(() =>
      expect(fake.state.session[sessionKey]).toMatchObject({ proofs: [{ tabId: 1 }] }),
    );
    await settled(h);
    fake.state.onExecute = undefined;
    await reach(h, { shown: "navigate" }, document);
    await reach(h, { press: "link" }, document);
  };
  it("does not send there what the site refused without the login", async () => {
    const { h, reports } = open();
    await link(h, reports);
    expect(await asks(h, reports)).toEqual(["shown-again"]);
    await signIn(h);
    expect(await asks(h, reports)).toEqual(["fill-only refused-before"]);
  });
  it("does not send without the login what the site refused after it", async () => {
    const { h, reports } = open();
    await signIn(h);
    expect(await asks(h, reports)).toEqual(["submitted"]);
    expect(await asks(h, reports)).toEqual(["shown-again"]);
    expect(kept().presses![0]).toHaveProperty("login");
    const from = { tab: { id: 2, incognito: false } };
    expect(await link(h, reports, { from })).toEqual(["fill-only refused-before"]);
  });
});

describe("which pages are followed without a login", () => {
  const record = () => fake.state.session[recordKey] ?? [];
  const none = async (connection: string, url: string) => {
    const found = await uris(connection, url);
    return { ...found, data: { ...found.data, candidates: [] } };
  };
  it("say nothing of money, which answers a passkey only after a login", async () => {
    const { h } = open({ pageMoney: createPageMoney(sessionValue(PAGE_MONEY_KEY)) });
    await visit(h, home);
    const answer = await h.hello({ documentId: `document-${documents}` }, false);
    expect(answer).toMatchObject({ pageReach: true });
    expect(answer).not.toHaveProperty("pageMoney");
  });
  it("are not those that no item matches", async () => {
    const { h } = open({ uris: none });
    expect((await visit(h, home)).asked).toBe(false);
    expect(record()).toEqual([]);
  });
  it("are not those the settings keep Pateat from filling", async () => {
    const { h } = open(
      {},
      { pagePermissionDefaults: { "sign-in": "auto", confirm: "off", "personal-details": "fill" } },
    );
    expect((await visit(h, home)).asked).toBe(false);
  });
  it("are not those of a paused site, but again once it is no more", async () => {
    const { h, reports } = open();
    await visit(h, home);
    await setPause(h, true);
    expect((await visit(h, home)).asked).toBe(false);
    expect(record()).toEqual([]);
    await setPause(h, false);
    expect(await link(h, reports)).toEqual(["submitted"]);
  });
  it("are not those of a private window where automatic login is off", async () => {
    const from = { tab: { id: 1, incognito: true } };
    const { h } = open();
    expect((await visit(h, home, from)).asked).toBe(true);
    delete h.settings.settings.loginInPrivateWindows;
    expect((await visit(h, home, from)).asked).toBe(false);
  });
  it("start once the vault can be read", async () => {
    let locked = true;
    const { h, reports } = open({
      uris: async (connection, url) => (locked ? undefined : uris(connection, url)),
    });
    expect((await visit(h, home)).asked).toBe(false);
    locked = false;
    expect(await link(h, reports)).toEqual(["submitted"]);
  });
  it("leave no trace of another page in the tab", async () => {
    const matching = async (connection: string, url: string) =>
      url.includes("login.example") ? uris(connection, url) : none(connection, url);
    const { h } = open({ uris: matching });
    await visit(h, home);
    expect(record()).toHaveLength(1);
    const { document } = await visit(h, "https://news.example/story");
    expect(record()).toEqual([]);
    // Nor when the browser shows it again, which its document says by itself.
    const last = await visit(h, home);
    expect(record()).toHaveLength(1);
    fake.state.pageUrl = "https://news.example/story";
    await reach(h, { shown: "back" }, document);
    expect(record()).toEqual([]);
    // A page that was followed is known again.
    await visit(h, home);
    fake.state.pageUrl = home;
    await reach(h, { shown: "back", followed: true }, last.document);
    expect(record()).toMatchObject([{ page: { documentId: last.document.documentId } }]);
  });
});

describe("whose page it is", () => {
  const signs = (shown: () => string | undefined, other = () => false) => {
    fake.state.signs = (message) => ({
      password: true,
      code: false,
      captcha: false,
      invalid: false,
      alert: false,
      username:
        shown() !== undefined &&
        (message["account"] as { username?: string } | undefined)?.username === shown(),
      ...(other() ? { other: true } : {}),
    });
  };
  const named = (h: H) =>
    h.fields.mockImplementation(async ({ fieldId, account }) =>
      fieldId === "login.username"
        ? account.itemId === otherItemId
          ? "other-user"
          : "first-user"
        : "synthetic-secret",
    );

  it("is the one of two accounts that the page shows", async () => {
    signs(() => "other-user");
    const { h, reports } = open({ uris: both, username: true, otherUsername: true });
    named(h);
    expect(await link(h, reports)).toEqual(["submitted"]);
    expect(
      h.fields.mock.calls.map(([read]) => [read.fieldId, read.account.itemId]),
    ).not.toContainEqual(["login.password", itemId]);
  });
  it("is asked again before the press, when the page shows another one", async () => {
    let shown = "other-user";
    signs(() => shown);
    const { h, reports } = open({ uris: both, username: true, otherUsername: true });
    named(h);
    expect(await link(h, reports, { during: () => (shown = "first-user") })).toEqual([
      "fill-only not-allowed",
    ]);
  });
  it("is not the only matching one where the page shows an account that is not its", async () => {
    signs(
      () => undefined,
      () => true,
    );
    const { h, reports } = open({ username: true });
    named(h);
    expect(await link(h, reports)).toEqual(["fill-only other-account"]);
  });
  it("is no longer the only matching one once such an account shows", async () => {
    let other = false;
    signs(
      () => undefined,
      () => other,
    );
    const { h, reports } = open({ username: true });
    named(h);
    expect(await link(h, reports, { during: () => (other = true) })).toEqual([
      "fill-only not-allowed",
    ]);
  });

  describe("after the person signed in by hand", () => {
    /** The site's sign-in page, where Pateat is paused, and what the person goes on to. */
    async function byHand(h: H) {
      h.recipes.starts.mockResolvedValue(startsOf([recipe.steps[0]!]));
      h.recipes.recipe.mockImplementation(async (_at, path) =>
        path === "/signin" ? recipe : undefined,
      );
      fake.state.pageUrl = `${origin}/signin`;
      await setPause(h, true);
      await visit(h, `${origin}/signin`, {}, true);
      await setPause(h, false);
    }
    const noted = { site: "login.example", items: [{ connectionId, itemId }] };
    /** The person's own sign-in on `url`, in a tab of its own. */
    async function signedIn(h: H, url: string, incognito = false) {
      fake.state.pageUrl = url;
      await setPause(h, true);
      await visit(h, url, { tab: { id: 5, incognito } }, true);
      await setPause(h, false);
    }
    /** The item matches the pages of these hosts alone. */
    const only =
      (...hosts: string[]) =>
      async (connection: string, url: string) => {
        const found = await uris(connection, url);
        return hosts.some((host) => new URL(url).hostname.endsWith(host))
          ? found
          : { ...found, data: { ...found.data, candidates: [] } };
      };
    it("is not the only matching one after a sign-in on another site of the item", async () => {
      const { h, reports } = open({ uris: only("login.example", "partner.example") });
      await signedIn(h, "https://accounts.partner.example/signin");
      expect(await link(h, reports)).toEqual(["fill-only signed-in-by-hand"]);
      await vi.waitFor(() =>
        expect(kept().byHand).toEqual([{ ...noted, site: "partner.example" }]),
      );
    });
    it("is the only matching one after sign-ins on sites that no item matches", async () => {
      const { h, reports } = open({ uris: only("login.example") });
      await signedIn(h, "https://accounts.partner.example/signin");
      await vi.waitFor(() => expect(kept().byHand).toBeUndefined());
      expect(await link(h, reports)).toEqual(["submitted"]);
      expect(JSON.stringify(fake.state.session)).not.toContain("partner");
    });
    /** A vault that answers only once it is no longer locked. */
    const lockable = (...hosts: string[]) => {
      const vault = { locked: true };
      const matching = only(...hosts);
      const asked = async (connection: string, url: string) =>
        vault.locked ? undefined : matching(connection, url);
      return { vault, live: { uris: asked } };
    };
    it.each([
      ["another site", "https://accounts.partner.example", "submitted", undefined],
      ["the site", origin, "fill-only signed-in-by-hand", [noted]],
      [
        "another site of the item",
        "https://accounts.shared.example",
        "fill-only signed-in-by-hand",
        [{ ...noted, site: "shared.example" }],
      ],
    ])(
      "is asked of the vault once it is unlocked, after a sign-in on %s",
      async (_, at, row, left) => {
        const { vault, live } = lockable("login.example", "shared.example");
        const { h, reports } = open(live);
        await signedIn(h, `${at}/signin?next=synthetic`);
        const waiting = { document: "document-1", origin: at, items: [{ connectionId }] };
        await vi.waitFor(() => expect(kept().byHand).toEqual([waiting]));
        // The worker stopped since: only what the session holds is left.
        const before = structuredClone(fake.state.session);
        vault.locked = false;
        const again = open(live);
        expect(await link(again.h, again.reports)).toEqual([row]);
        expect(kept().byHand).toEqual(left);
        fake.state.session = before;
        expect(await link(h, reports)).toEqual([row]);
        expect(kept().byHand).toEqual(left);
      },
    );
    it("is not known on the site whose sign-in page alone the item names by its path", async () => {
      const { vault, live } = lockable("login.example");
      const first = open(live);
      await signedIn(first.h, `${origin}/signin`);
      await vi.waitFor(() => expect(kept().byHand).toMatchObject([{ origin }]));
      vault.locked = false;
      const { h, reports } = open({
        uris: async (connection, url) =>
          new URL(url).pathname === "/" ? only()(connection, url) : uris(connection, url),
      });
      expect(await link(h, reports)).toEqual(["fill-only signed-in-by-hand"]);
      expect(kept().byHand).toEqual([{ site: "login.example", items: [] }]);
    });
    it("is not known after a private sign-in while the vault was locked, unnamed", async () => {
      const { vault, live } = lockable("login.example");
      const first = open(live);
      await signedIn(first.h, "https://accounts.partner.example/signin", true);
      await vi.waitFor(() =>
        expect(kept().byHand).toEqual([
          { private: true, document: "document-1", items: [{ connectionId }] },
        ]),
      );
      expect(JSON.stringify(fake.state.session)).not.toContain("partner");
      vault.locked = false;
      const { h, reports } = open(live);
      const from = { tab: { id: 3, incognito: true } };
      expect(await link(h, reports, { from })).toEqual(["fill-only signed-in-by-hand"]);
      expect(await link(h, reports)).toEqual(["submitted"]);
    });
    it.each([
      ["partner.example", "submitted"],
      ["login.example", "fill-only signed-in-by-hand"],
    ])("is read from a record that names %s alone", async (site, row) => {
      fake.state.session[sessionKey] = { proofs: [], claims: [], typed: [], byHand: [{ site }] };
      const { h, reports } = open();
      expect(await link(h, reports)).toEqual([row]);
    });
    it("is known on no site once a sign-in was dropped", async () => {
      const items = [{ connectionId, itemId: otherItemId }];
      fake.state.session[sessionKey] = {
        proofs: [],
        claims: [],
        typed: [],
        byHand: Array.from({ length: MAX_BY_HAND }, (_, at) => ({ site: `s${at}.example`, items })),
      };
      const { h, reports } = open();
      await signedIn(h, "https://accounts.partner.example/signin");
      await vi.waitFor(() => expect(kept().byHand).toEqual([{}]));
      expect(await link(h, reports)).toEqual(["fill-only signed-in-by-hand"]);
    });
    it("is not known in private windows until the last one closed", async () => {
      const { h, reports } = open();
      const from = { tab: { id: 3, incognito: true } };
      await signedIn(h, `${origin}/signin`, true);
      await vi.waitFor(() => expect(kept().byHand).toEqual([{ ...noted, private: true }]));
      expect(await link(h, reports, { from })).toEqual(["fill-only signed-in-by-hand"]);
      expect(await link(h, reports)).toEqual(["submitted"]);
      fake.state.windows = [false];
      for (const closed of fake.state.windowRemoved) closed(3);
      await vi.waitFor(() => expect(kept().byHand).toBeUndefined());
    });
    it("is not the only matching one, in no tab of the session", async () => {
      const { h, reports } = open();
      await byHand(h);
      await vi.waitFor(() => expect(kept().byHand).toEqual([noted]));
      expect(await link(h, reports)).toEqual(["fill-only signed-in-by-hand"]);
      const from = { tab: { id: 2, incognito: false } };
      expect(await link(h, reports, { from })).toEqual(["fill-only signed-in-by-hand"]);
      // A restarted worker knows it too.
      const again = open();
      expect(await link(again.h, again.reports)).toEqual(["fill-only signed-in-by-hand"]);
    });
    it("is the one that the page shows", async () => {
      signs(() => "first-user");
      const { h, reports } = open({ username: true });
      named(h);
      await byHand(h);
      expect(await link(h, reports)).toEqual(["submitted"]);
    });
    it.each([
      ["the site", `${origin}/signin`, undefined],
      [
        "another site of the item",
        "https://accounts.partner.example/signin",
        [{ ...noted, site: "partner.example", except: ["login.example"] }],
      ],
    ])("is known again once Pateat signed in, after a sign-in on %s", async (_, url, left) => {
      const { h, reports } = open();
      if (left) await signedIn(h, url);
      await byHand(h);
      fake.state.onExecute = async (message) => {
        if ((message["operation"] as LoginOperation).step.kind === "click")
          fake.state.present = new Set(["authenticated"]);
      };
      fake.state.pageUrl = `${origin}/signin`;
      fake.state.observedPath = "/signin";
      fake.state.present = new Set(["password", "login"]);
      const other = { tab: { id: 2, incognito: false }, documentId: "login-document" };
      expect(await h.hello(other)).toMatchObject({ ok: true });
      await vi.waitFor(() => expect(kept().byHand).toEqual(left));
      await settled(h);
      fake.state.onExecute = undefined;
      expect(await link(h, reports)).toEqual(["submitted"]);
    });
  });
});

describe("a value the site refused", () => {
  const refused = async (h: H, reports: LoginReport[]) => {
    const later = rows(reports).length;
    expect(await link(h, reports)).toEqual(["fill-only refused-before"]);
    expect(rows(reports)).toHaveLength(later + 1);
  };
  it("is not sent again when the same page is the next one", async () => {
    const { h, reports } = open();
    await link(h, reports);
    expect(await asks(h, reports)).toEqual(["shown-again"]);
    expect(states()).toEqual(["refused"]);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 10 * PASSED_BARS_MS);
    await refused(h, reports);
  });
  it("is not sent again when another path asks for it", async () => {
    const { h, reports } = open();
    h.recipes.routes.mockImplementation(async (at) =>
      at === origin
        ? [
            cached(),
            {
              ...cached(),
              id: "synthetic-again",
              steps: cached().steps.map((step) => ({ ...step, path: "/again" })),
            },
          ]
        : [],
    );
    await link(h, reports);
    expect(await asks(h, reports, { path: "/again" })).toEqual(["shown-again other-path"]);
    expect(states()).toEqual(["refused", "refused"]);
  });
  it("is not sent again after an error in place", async () => {
    const { h, reports } = open();
    await link(h, reports);
    await told(
      h,
      { type: "login.identity.refused", token: "synthetic-token", pressId: pressIds[0] },
      { documentId: `document-${documents}` },
    );
    expect(rows(reports).at(-1)).toBe("shown-again error");
    await refused(h, reports);
  });
  it("is not sent again when one page in between leads back", async () => {
    const { h, reports } = open();
    await link(h, reports);
    await visit(h, `${origin}/wrong`);
    await asks(h, reports);
    expect(states()).toEqual(["refused"]);
  });
  it("is not sent again when the site's sign-in page is the next one", async () => {
    const { h, reports } = open();
    await link(h, reports);
    await setPause(h, true);
    await visit(h, `${origin}/signin`, {}, true);
    expect(rows(reports).at(-1)).toBe("shown-again signed-out");
    expect(states()).toEqual(["refused"]);
  });
  it("counts as gone through when another site asks to sign in", async () => {
    const { h, reports } = open();
    await link(h, reports);
    await setPause(h, true);
    await visit(h, "https://partner.example/signin", {}, true);
    await vi.waitFor(() => expect(states()).toEqual(["passed"]));
  });
});

it("is never pressed after the popup's Fill, which the log says", async () => {
  const { h, reports } = open({ uris: both });
  const { document } = await visit(h, home);
  await reach(h, { press: "link" }, document);
  fake.state.pageUrl = question;
  fake.state.observedPath = "/confirm";
  fake.state.present = new Set(["password", "login"]);
  const page = { documentId: "picked-document" };
  await h.hello(page, false);
  fake.state.onReconnect = () => h.hello(page, false);
  await fillPress(h);
  await vi.waitFor(() => expect(rows(reports)).toEqual(["fill-only popup-fill"]));
  await settled(h);
  expect(pressIds).toEqual([]);
});
