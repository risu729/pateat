import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PAGE_PERMISSIONS, parseLoginRecipe, type LoginOperation } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { pickFixture } = await import("./confirmation-pick-fixture");
const { sessionValue } = await import("../../storage");
const { createPageReach, PAGE_REACH_KEY } = await import("../page-reach");
const {
  harness,
  sender,
  sessionKey,
  uris,
  confirmations,
  authenticated,
  cached,
  configure,
  announce,
  settled,
  setPause,
  press: fillPress,
  target,
  recipe,
  origin,
  itemId,
  savedBinding,
} = pickFixture(fake);

// The promises of a page that only confirms who the person is, once it is known to be one (ADR
// 0035 amendment of 2026-12-31): the value goes once, what a refusal holds back, and what the
// worker reads anew before it lets the page press. Synthetic values only.
type H = ReturnType<typeof harness>;
type From = Record<string, unknown>;
const confirming = { documentId: "confirmation-document" };
const pageReach = () => createPageReach(sessionValue(PAGE_REACH_KEY));
const told = (h: H, message: Record<string, unknown>, from: From = {}) =>
  h.login.handle({ version: 1, ...message }, sender(from));
const reach = (h: H, path: string, what: Record<string, unknown>, from: From = {}) =>
  told(h, { type: "login.document.page-reach", path, ...what }, from);

/** What the document was asked, and whether it was let press. */
let asked: string[];
let pressIds: string[];
interface Page {
  from?: From;
  path?: string;
  /** Runs once the value is in, before the page asks the worker. */
  during?: (ids: { token: unknown; pressId: unknown }) => unknown;
  /** What the page asks with, instead of what it was told. */
  authorize?: Record<string, unknown>;
  sender?: From;
  /** What the page answers once it was let press; a throw is no answer. */
  pressed?: () => unknown;
}
/** The document of a page that fits: it asks the worker right before it presses. */
function pageOf(
  h: H,
  {
    from = confirming,
    path = "/confirm",
    during,
    authorize,
    sender: other = {},
    pressed = () => ({ ok: true }),
  }: Page = {},
) {
  fake.state.onIdentity = async (message) => {
    const { token, pressId, type } = message;
    asked.push((type as string).replace("login.identity.", ""));
    if (type === "login.identity.look") {
      await reach(h, path, { shown: "navigate" }, from);
      return { ok: true };
    }
    pressIds.push(pressId as string);
    await during?.({ token, pressId });
    const allowed = await told(
      h,
      { type: "login.identity.authorize", token, pressId, destinations: [], ...authorize },
      { ...from, ...other },
    );
    asked.push(allowed === true ? "allowed" : "refused");
    return allowed === true ? pressed() : { ok: false, reason: "not-allowed" };
  };
}
const rowsOf = (reports: LoginReport[]) =>
  reports.flatMap((entry) =>
    entry.type === "identity-page" ? [[entry.outcome, entry.reason].filter(Boolean).join(" ")] : [],
  );
type Kept = { proofs: { id: string }[]; presses?: { state: string; path: string }[] };
const kept = () => fake.state.session[sessionKey] as Kept;
const states = () => kept().presses?.map(({ state }) => state) ?? [];
const pressCount = () => asked.filter((entry) => entry === "allowed").length;

/** A login whose page a link leads on from, and the page that confirms. */
async function start(live: Parameters<typeof authenticated>[0] = {}) {
  const { h, reports } = await authenticated({ pageReach: pageReach(), ...live });
  await reach(h, "/signin", { shown: "navigate" });
  await reach(h, "/signin", { press: "link" });
  configure(h);
  return { h, reports };
}
/** Shows the page in the tab and waits for what became of it. */
async function shows(h: H, reports: LoginReport[], page: Page = {}) {
  const rows = rowsOf(reports).length;
  pageOf(h, page);
  await announce(h, page.from ?? confirming);
  await vi.waitFor(() => expect(rowsOf(reports).length).toBeGreaterThan(rows));
  await settled(h);
  return rowsOf(reports).slice(rows);
}
/** The tab shows another page of the site. */
async function moves(h: H, path: string, documentId: string) {
  fake.state.pageUrl = `${origin}${path}`;
  fake.state.observedPath = path;
  fake.state.present = new Set();
  await h.hello({ documentId }, false);
}
/** The site signs the tab out, and Pateat logs in once more. */
async function logsInAgain(h: H, documentId = "signed-out") {
  const [before] = kept().proofs;
  fake.state.pageUrl = `${origin}/signin`;
  fake.state.observedPath = "/signin";
  fake.state.present = new Set(["password", "login"]);
  fake.state.onExecute = async (message) => {
    if ((message["operation"] as LoginOperation).step.kind === "click")
      fake.state.present = new Set(["authenticated"]);
  };
  h.recipes.recipe.mockImplementation(async (_at, path) =>
    path === "/signin" ? recipe : undefined,
  );
  h.recipes.routes.mockResolvedValue([]);
  expect(await h.hello({ documentId })).toEqual({ ok: true, pageReach: true });
  await vi.waitFor(() => expect(kept().proofs[0]?.id).not.toBe(before?.id));
  await vi.waitFor(async () => expect(await h.login.active()).toBe(false));
  fake.state.onExecute = undefined;
  await reach(h, "/signin", { shown: "navigate" }, { documentId });
  await reach(h, "/signin", { press: "link" }, { documentId });
  configure(h);
}
beforeEach(() => {
  asked = [];
  pressIds = [];
  fake.state.onIdentity = undefined;
});

describe("one login", () => {
  it("does not press the page again later, though the value went through", async () => {
    const { h, reports } = await start();
    expect(await shows(h, reports)).toEqual(["submitted"]);
    await moves(h, "/details", "details-document");
    await vi.waitFor(() => expect(states()).toEqual(["passed"]));
    configure(h);
    expect(await shows(h, reports, { from: { documentId: "confirmation-later" } })).toEqual([
      "fill-only sent-before",
    ]);
    // It is still filled for the person.
    expect(confirmations()).toHaveLength(2);
    expect(pressCount()).toBe(1);
  });

  it("does not press again what it did not press", async () => {
    const { h, reports } = await start();
    expect(await shows(h, reports, { during: () => setPause(h, true) })).toEqual([
      "fill-only not-allowed",
    ]);
    await setPause(h, false);
    expect(await shows(h, reports, { from: { documentId: "confirmation-later" } })).toEqual([
      "fill-only sent-before",
    ]);
    expect(pressCount()).toBe(0);
  });

  it("counts what the page leads to as reached by a button", async () => {
    const { h, reports } = await start();
    await shows(h, reports);
    const at = { documentId: "details-document", path: "/details" };
    await moves(h, at.path, at.documentId);
    await reach(h, at.path, { shown: "navigate" }, { documentId: at.documentId });
    expect(await pageReach().of(1, at)).toBe("acted");
  });
});

describe("a worker that restarted", () => {
  it.each<[string, Page]>([
    ["before the page asked", { during: () => new Promise(() => {}) }],
    ["after the page was let press", { pressed: () => new Promise(() => {}) }],
  ])("%s does not send the value again", async (_name, page) => {
    const { h } = await start();
    pageOf(h, page);
    await announce(h);
    await vi.waitFor(() => expect(pressIds).toHaveLength(1));
    expect(states()).toEqual(["sent"]);
    asked = [];
    const reports: LoginReport[] = [];
    fake.state.openTabs = [1];
    const again = harness(
      {},
      { uris, pageReach: pageReach(), report: (entry) => reports.push(entry) },
    );
    configure(again);
    expect(await shows(again, reports, { from: { documentId: "confirmation-again" } })).toEqual([
      "shown-again",
    ]);
    expect(asked).toEqual([]);
    expect(states()).toEqual(["refused"]);
  });
  it("presses a page whose value was not sent before", async () => {
    await start();
    const reports: LoginReport[] = [];
    fake.state.openTabs = [1];
    const again = harness(
      {},
      { uris, pageReach: pageReach(), report: (entry) => reports.push(entry) },
    );
    configure(again);
    expect(await shows(again, reports)).toEqual(["submitted"]);
  });
});

describe("the next login in the browser session", () => {
  it("presses the page once more when the value went through before", async () => {
    const { h, reports } = await start();
    await shows(h, reports);
    await moves(h, "/details", "details-document");
    await moves(h, "/account", "account-document");
    await vi.waitFor(() => expect(states()).toEqual(["passed"]));
    await logsInAgain(h);
    expect(await shows(h, reports, { from: { documentId: "confirmation-later" } })).toEqual([
      "submitted",
    ]);
    expect(pressCount()).toBe(2);
  });

  /** How the site says that the value was wrong. */
  const refusals: [string, string, (h: H, reports: LoginReport[]) => Promise<unknown>][] = [
    [
      "the same page",
      "shown-again",
      (h, reports) => shows(h, reports, { from: { documentId: "confirmation-again" } }),
    ],
    [
      "an error in place",
      "shown-again error",
      (h) =>
        told(
          h,
          { type: "login.identity.refused", token: "synthetic-token", pressId: pressIds[0] },
          confirming,
        ) as Promise<unknown>,
    ],
    ["its sign-in page", "shown-again signed-out", async () => undefined],
  ];
  it.each(refusals)(
    "only fills the page when it was answered by %s",
    async (_name, row, refuses) => {
      const { h, reports } = await start();
      expect(await shows(h, reports)).toEqual(["submitted"]);
      await refuses(h, reports);
      await logsInAgain(h);
      expect(rowsOf(reports)).toEqual(["submitted", row]);
      expect(states()).toEqual(["refused"]);
      const filled = confirmations().length;
      expect(await shows(h, reports, { from: { documentId: "confirmation-later" } })).toEqual([
        "fill-only refused-before",
      ]);
      expect(confirmations()).toHaveLength(filled + 1);
      expect(pressCount()).toBe(1);
    },
  );

  it("takes a sign-out after another page of the site as no refusal", async () => {
    const { h, reports } = await start();
    await shows(h, reports);
    await moves(h, "/details", "details-document");
    await moves(h, "/account", "account-document");
    await logsInAgain(h);
    expect(rowsOf(reports)).toEqual(["submitted"]);
    expect(states()).toEqual(["passed"]);
  });

  it("does not type a value that typing alone sent and the site refused", async () => {
    const { h, reports } = await start();
    await shows(h, reports, { pressed: () => ({ ok: true, itself: true }) });
    await logsInAgain(h);
    const filled = confirmations().length;
    expect(await shows(h, reports, { from: { documentId: "confirmation-later" } })).toEqual([
      "fill-only refused-before",
    ]);
    expect(confirmations()).toHaveLength(filled);
  });
});

describe("an error told of after the press", () => {
  it.each<[string, Record<string, unknown>, From]>([
    ["another press", { pressId: "synthetic-other" }, {}],
    ["another token", { token: "synthetic-other" }, {}],
    ["another document", {}, { documentId: "synthetic-other" }],
    ["another tab", {}, { tab: { id: 2, incognito: false } }],
  ])("counts not for %s", async (_name, change, from) => {
    const { h, reports } = await start();
    await shows(h, reports);
    const refused = { type: "login.identity.refused", token: "synthetic-token" };
    await told(h, { ...refused, pressId: pressIds[0], ...change }, { ...confirming, ...from });
    expect(rowsOf(reports)).toEqual(["submitted"]);
    expect(states()).toEqual(["sent"]);
  });
});

describe("a claim that cannot be kept", () => {
  it("types and presses nothing, as nothing would keep the value from going out again", async () => {
    const { h, reports } = await start();
    const { storage } = await import("wxt/utils/storage");
    const write = storage.setItem.bind(storage);
    vi.spyOn(storage, "setItem").mockImplementation(async (key, value) => {
      if (key === `session:${sessionKey}` && (value as Kept).presses?.length)
        throw new Error("synthetic write failure");
      return write(key, value);
    });
    expect(await shows(h, reports)).toEqual(["fill-only claim"]);
    expect(asked).toEqual(["look"]);
    expect(confirmations()).toEqual([]);
  });
});

describe("two tabs", () => {
  const second = { tab: { id: 2, incognito: false } };
  /** Logs in in the second tab too, whose page then shows the same question. */
  async function both() {
    const { h, reports } = await start();
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as LoginOperation).step.kind === "click")
        fake.state.present = new Set(["authenticated"]);
    };
    h.recipes.recipe.mockImplementation(async (_at, path) =>
      path === "/signin" ? recipe : undefined,
    );
    h.recipes.routes.mockResolvedValue([]);
    const from = { ...second, documentId: "second-login" };
    expect(await h.hello(from)).toEqual({ ok: true, pageReach: true });
    await vi.waitFor(() => expect(kept().proofs).toHaveLength(2));
    await vi.waitFor(async () => expect(await h.login.active()).toBe(false));
    fake.state.onExecute = undefined;
    await reach(h, "/signin", { shown: "navigate" }, from);
    await reach(h, "/signin", { press: "link" }, from);
    configure(h);
    return { h, reports };
  }
  const later = { from: { ...second, documentId: "second-confirmation" } };

  it("do not both send a value of which nothing is known yet", async () => {
    const { h, reports } = await both();
    expect(await shows(h, reports)).toEqual(["submitted"]);
    expect(await shows(h, reports, later)).toEqual(["fill-only sent-before"]);
    expect(pressCount()).toBe(1);
  });
  it("each send it once it went through in the first", async () => {
    const { h, reports } = await both();
    await shows(h, reports);
    await moves(h, "/details", "details-document");
    await vi.waitFor(() => expect(states()).toEqual(["passed"]));
    configure(h);
    expect(await shows(h, reports, later)).toEqual(["submitted"]);
    expect(states()).toEqual(["passed", "sent"]);
  });
  it("do not answer for each other", async () => {
    const { h, reports } = await both();
    expect(await shows(h, reports, { sender: second })).toEqual(["fill-only not-allowed"]);
  });
});

describe("what the worker reads anew before the page presses", () => {
  it("lets it press while nothing changed, once", async () => {
    const { h, reports } = await start();
    const again: unknown[] = [];
    const ids: Record<string, unknown> = {};
    await shows(h, reports, {
      during: (given) => void Object.assign(ids, given),
      pressed: async () => {
        for (let ask = 0; ask < 3; ask += 1)
          again.push(
            // eslint-disable-next-line no-await-in-loop -- one after another
            await told(
              h,
              { type: "login.identity.authorize", ...ids, destinations: [] },
              confirming,
            ),
          );
        return { ok: true };
      },
    });
    expect(rowsOf(reports)).toEqual(["submitted"]);
    expect(again).toEqual([false, false, false]);
    // Nor once the press is over.
    expect(
      await told(h, { type: "login.identity.authorize", ...ids, destinations: [] }, confirming),
    ).toBe(false);
  });

  it.each<[string, (h: H) => unknown]>([
    ["the site was paused", (h) => setPause(h, true)],
    [
      "pages after the login are left to the person",
      (h) => {
        h.settings.settings.pagePermissionDefaults = {
          ...DEFAULT_PAGE_PERMISSIONS,
          confirm: "off",
        };
        h.settings.revision += 1;
      },
    ],
    [
      "the vault changed",
      (h) => void (h.snapshot.current = "60000000-0000-4000-8000-000000000002"),
    ],
    [
      "the page's recipe changed",
      (h) => h.recipes.routes.mockResolvedValue([{ ...cached(), revision: 2 }]),
    ],
    ["the tab moved on", (h) => moves(h, "/other", "replacement-document")],
    ["the tab closed", () => fake.state.removed.forEach((listener) => listener(1))],
    ["a button was pressed on it", (h) => reach(h, "/confirm", { press: "button" }, confirming)],
    ["a form of it was sent", (h) => reach(h, "/confirm", { press: "form" }, confirming)],
    ["an end was pressed on it", (h) => reach(h, "/confirm", { press: "ending" }, confirming)],
    ["the page before it told late", (h) => reach(h, "/signin", { press: "button" })],
  ])("does not once %s", async (_name, change) => {
    const { h, reports } = await start();
    pageOf(h, { during: () => change(h) });
    await announce(h);
    await vi.waitFor(() => expect(asked).toContain("refused"));
    await settled(h);
    expect(rowsOf(reports)).toEqual(["fill-only not-allowed"]);
    expect(pressCount()).toBe(0);
  });

  it.each<[string, Page]>([
    ["another press's ID", { authorize: { pressId: "synthetic-other" } }],
    ["another token", { authorize: { token: "synthetic-other" } }],
    ["another document", { sender: { documentId: "synthetic-other" } }],
    ["a frame", { sender: { frameId: 3 } }],
    ["another origin", { sender: { url: "https://elsewhere.example/confirm" } }],
  ])("does not for %s", async (_name, page) => {
    const { h, reports } = await start();
    expect(await shows(h, reports, page)).toEqual(["fill-only not-allowed"]);
  });

  it("does not before the value is in", async () => {
    const { h, reports } = await start();
    pageOf(h);
    const looks = fake.state.onIdentity!;
    const early: unknown[] = [];
    let ids: Record<string, unknown> = {};
    fake.state.onIdentity = async (message) => {
      if (message["type"] === "login.identity.look")
        ids = { token: message["token"], pressId: message["pressId"] };
      return looks(message);
    };
    fake.state.onExecute = async () => {
      early.push(
        await told(h, { type: "login.identity.authorize", ...ids, destinations: [] }, confirming),
      );
    };
    await announce(h);
    await vi.waitFor(() => expect(rowsOf(reports)).toEqual(["submitted"]));
    expect(early).toEqual([false]);
  });
});

describe("where the form goes", () => {
  /** The item's URI matches the site's own hosts alone. */
  const matching: typeof uris = async (connection, url) => {
    const found = await uris(connection, url);
    return new URL(url).hostname.endsWith("login.example")
      ? found
      : { ...found, data: { ...found.data, candidates: [] } };
  };
  it.each([
    [["https://sibling.login.example/auth"], "submitted"],
    [["https://elsewhere.example/auth"], "fill-only not-allowed"],
    [
      ["https://sibling.login.example/auth", "https://elsewhere.example/auth"],
      "fill-only not-allowed",
    ],
    [["no address"], "fill-only not-allowed"],
  ])("to %j is %s", async (destinations, row) => {
    const { h, reports } = await start({ uris: matching });
    expect(await shows(h, reports, { authorize: { destinations } })).toEqual([row]);
  });
});

describe("what became of the fill", () => {
  it.each<[string, (h: H) => void, string, string]>([
    [
      "held its value already",
      () => (fake.state.executeReply = { ok: true, mutation: "none" }),
      "fill-only kept",
      "unsent",
    ],
    [
      "refused the value",
      () =>
        (fake.state.executeReply = { ok: false, mutation: "possible", reason: "fill-rejected" }),
      "fill-only not-filled",
      "unsent",
    ],
    [
      "left while the value was typed, and may have sent it",
      (h) =>
        (fake.state.onExecute = async (message) => {
          const { attemptId, operationId } = message["operation"] as LoginOperation;
          const { token } = message;
          const request = { type: "login.operation.authorize", token, attemptId, operationId };
          expect(await told(h, request, confirming)).toBe(true);
          throw new Error("synthetic gone");
        }),
      "fill-only page-left",
      "sent",
    ],
  ])("of a page that %s is not pressed", async (_name, fills, row, state) => {
    const { h, reports } = await start();
    fills(h);
    expect(await shows(h, reports)).toEqual([row]);
    expect(asked).toEqual(["look"]);
    expect(states()).toEqual([state]);
  });
  it("of a page that left as it was pressed was sent", async () => {
    const { h, reports } = await start();
    const page = {
      pressed: () => {
        throw new Error("synthetic gone");
      },
    };
    expect(await shows(h, reports, page)).toEqual(["submitted"]);
    expect(states()).toEqual(["sent"]);
  });
  it("of a page that left before it asked may have been sent", async () => {
    const { h, reports } = await start();
    const page = {
      during: () => {
        throw new Error("synthetic gone");
      },
    };
    expect(await shows(h, reports, page)).toEqual(["fill-only page-left"]);
    expect(states()).toEqual(["sent"]);
  });
});

describe("a page that is only filled", () => {
  it("is one in a frame", async () => {
    const { h, reports } = await start();
    await moves(h, "/portal", "top-document");
    fake.state.tabUrls[1] = `${origin}/portal`;
    configure(h);
    const from = {
      frameId: 3,
      documentId: "confirm-frame",
      url: `${origin}/confirm`,
      tab: { id: 1, incognito: false, url: `${origin}/portal` },
    };
    expect(await shows(h, reports, { from })).toEqual(["fill-only frame"]);
    expect(asked).toEqual([]);
  });
  it("is one with two fields", async () => {
    const { h, reports } = await start();
    const [fill, click] = cached().steps;
    if (fill?.kind !== "fill" || !click) throw new Error("synthetic recipe");
    const two = parseLoginRecipe({
      ...cached(),
      slots: ["password", "again"],
      steps: [
        { ...fill, fields: [...fill.fields, { slot: "again", target: target("again") }] },
        click,
      ],
    });
    h.settings.settings.bindings.push({
      ...savedBinding,
      recipeId: two.id,
      slots: [
        { slot: "password", field: "password" },
        { slot: "again", field: { custom: "Branch" } },
      ],
    });
    configure(h, two);
    fake.state.present = new Set(["password", "again", "login"]);
    expect(await shows(h, reports)).toEqual(["fill-only fields"]);
    expect(asked).toEqual([]);
  });
  it("is one whose field takes the username", async () => {
    const { h, reports } = await start({ username: true });
    h.settings.settings.bindings.push({
      ...savedBinding,
      recipeId: cached().id,
      slots: [{ slot: "password", field: "username" }],
    });
    expect(await shows(h, reports)).toEqual(["fill-only unnamed"]);
    expect(asked).toEqual([]);
  });
  it("is one the person asked for with Fill, also where Pateat logged in", async () => {
    const { h, reports } = await start();
    // It showed the page before, and something else was pressed there.
    await reach(h, "/confirm", { press: "button" }, confirming);
    await shows(h, reports, { during: () => setPause(h, true) });
    await setPause(h, false);
    asked = [];
    fake.state.onReconnect = () => announce(h);
    const filled = confirmations().length;
    const answered = await fillPress(h, itemId);
    await settled(h);
    expect(answered).toMatchObject({ ok: true });
    await vi.waitFor(() =>
      expect(
        fake.state.messages.filter((entry) => entry.type === "login.execute").length,
      ).toBeGreaterThan(filled),
    );
    expect(asked).toEqual([]);
  });
  it("is one where Pateat keeps no record of how it was reached", async () => {
    const { h, reports } = await authenticated();
    configure(h);
    pageOf(h);
    await announce(h);
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    await settled(h);
    expect(asked).toEqual([]);
    expect(rowsOf(reports)).toEqual(["fill-only reached-unknown"]);
  });
});

it("tells the page which value it is and nothing of it before it is typed, and logs neither", async () => {
  const username = "holder@login.example";
  const { h, reports } = await start({ username: true });
  h.fields.mockImplementation(async ({ fieldId }) =>
    fieldId === "login.username" ? username : "synthetic-secret",
  );
  expect(await shows(h, reports)).toEqual(["submitted"]);
  const [look, press] = fake.state.messages.filter((entry) =>
    entry.type.startsWith("login.identity."),
  );
  expect(look).toMatchObject({ value: { password: true }, target: target("password") });
  expect(JSON.stringify(look)).not.toMatch(/synthetic-secret|holder/u);
  expect(press).toMatchObject({ value: "synthetic-secret", account: { username } });
  const kinds = JSON.stringify([reports, fake.state.session, fake.state.storage]);
  expect(kinds).not.toMatch(/synthetic-secret|holder@/u);
  expect(reports.filter(({ type }) => type === "identity-page")).toEqual([
    expect.objectContaining({ type: "identity-page", tabId: 1, origin, outcome: "submitted" }),
  ]);
});

describe("the record of how a page was reached", () => {
  const recordKey = PAGE_REACH_KEY.replace("session:", "");
  it("takes no report of a frame, nor of a page of another shape", async () => {
    const { h, reports } = await start();
    await reach(h, "/signin", { press: "button" }, { frameId: 3 });
    await reach(h, "/signin", { press: "synthetic-kind" });
    await reach(h, "/signin", { press: "button", text: "退会" });
    expect(JSON.stringify(fake.state.session[recordKey])).not.toContain("退会");
    expect(await shows(h, reports)).toEqual(["submitted"]);
  });
  it("is kept for no page that no item of the vault matches, without a login", async () => {
    const none = async (connection: string, url: string) => {
      const found = await uris(connection, url);
      return { ...found, data: { ...found.data, candidates: [] } };
    };
    const h = harness({}, { uris: none, pageReach: pageReach() });
    configure(h);
    await announce(h);
    await reach(h, "/confirm", { shown: "navigate" }, confirming);
    await settled(h);
    expect(fake.state.session[recordKey] ?? []).toEqual([]);
  });
  it("goes with its tab", async () => {
    await start();
    expect(fake.state.session[recordKey]).toHaveLength(1);
    for (const listener of fake.state.removed) listener(1);
    await vi.waitFor(() => expect(fake.state.session[recordKey]).toEqual([]));
  });
});
