// The press of the button beside the pictures or checkboxes that a mail named (ADR 0092, third
// amendment of 2026-12-31; owner, 2026-12-31 13:14 UTC): when the page is told to press, that it
// may only once, and what the login and the log are told of it. Synthetic values only.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PAGE_PERMISSIONS, type LoginOperation } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { confirmCodeFixture } = await import("./confirm-code-fixture");
const { sessionValue } = await import("../../storage");
const { createPageReach, PAGE_REACH_KEY } = await import("../page-reach");
const {
  origin,
  signedIn,
  service,
  harness,
  uris,
  page,
  status,
  waitReports,
  quiet,
  stored,
  sender,
  sessionKey,
  connectionId,
  itemId,
} = confirmCodeFixture(fake);

type H = ReturnType<typeof harness>;
type Live = NonNullable<Parameters<typeof signedIn>[0]>;
const names = ["Kite", "Lamp", "Boat", "Drum", "One", "Two"];
const mail = {
  kind: "choice" as const,
  chosen: [1, 4],
  recipient: "holder@mail.example",
  sender: "info@login.example",
  channel: "email" as const,
  via: "site" as const,
};
const token = "synthetic-token";
const told = (h: H, message: Record<string, unknown>, from: Record<string, unknown> = {}) =>
  h.login.handle({ version: 1, token, ...message }, sender({ url: fake.state.pageUrl, ...from }));
const reach = (h: H, path: string, what: Record<string, unknown>, documentId?: string) =>
  h.login.handle(
    { version: 1, type: "login.document.page-reach", path, ...what },
    sender({ url: `${origin}${path}`, ...(documentId ? { documentId } : {}) }),
  );
const rows = (reports: LoginReport[]) =>
  reports.flatMap((entry) =>
    entry.type === "choice-press" ? [[entry.outcome, entry.reason].filter(Boolean).join(" ")] : [],
  );
/** Whether it is known what became of the button since the row `before`. */
const settledSince = (reports: LoginReport[], before: number) =>
  rows(reports)
    .slice(before)
    .some((row) => !row.startsWith("shown-again"));
type Claim = { login: string; path: string; during: boolean; account: string; state: string };
const claims = () =>
  (fake.state.session[sessionKey] as { choices?: Claim[] } | undefined)?.choices ?? [];
const states = () => claims().map(({ path, state }) => `${path} ${state}`);

/** What the document was told of a press, and answered when it asked. */
let asked: unknown[];
type Page = {
  documentId: string;
  /** Before the page asks. */
  during?: ((ids: { pressId: string }) => unknown) | undefined;
  authorize?: Record<string, unknown>;
  from?: Record<string, unknown>;
  answer?: unknown;
};
/** The document chooses, and asks before it presses, as `content-choice-press.ts` does. */
function chooses(h: H, { documentId, during, authorize, from, answer }: Page) {
  fake.state.onChoose = async ({ press, path }) => {
    const command = press as { id: string; login?: true } | undefined;
    asked.push(command ? (command.login ? "login" : "after") : "no press");
    if (!command) return { ok: true };
    await told(h, { type: "login.document.choice-code", path, last: true }, { documentId });
    await during?.({ pressId: command.id });
    const question = {
      type: "login.choice-code.authorize",
      pressId: command.id,
      destinations: [],
      ...authorize,
    };
    const allowed = await told(h, question, { documentId, ...from });
    asked.push(allowed);
    // Once only.
    expect(await told(h, question, { documentId, ...from })).toBe(false);
    if (allowed !== true) return { ok: true, press: { ok: false, reason: "not-allowed" } };
    return answer === undefined ? { ok: true, press: { ok: true } } : answer;
  };
}
const says = (h: H, documentId: string) =>
  told(
    h,
    { type: "login.document.choice-code", path: fake.state.observedPath, names },
    { documentId },
  );

/** A signed-in tab whose page a link leads on from. */
async function after(live: Live = {}, press = "link") {
  const setup = await signedIn({
    pageReach: createPageReach(sessionValue(PAGE_REACH_KEY)),
    ...live,
  });
  await reach(setup.h, "/signin", { shown: "navigate" });
  await reach(setup.h, "/signin", { press });
  return setup;
}
/** The page after the login that shows the choices, and its mail. */
async function choosesAfter(
  setup: Awaited<ReturnType<typeof after>>,
  { documentId = "profile", ...rest }: Partial<Page> = {},
  path = "/profile",
) {
  const { h, reports, come } = setup;
  const before = rows(reports).length;
  const shown = page(h, documentId, path);
  expect(await shown.announce()).toMatchObject({ choices: true });
  await reach(h, path, { shown: "navigate" }, documentId);
  chooses(h, { documentId, ...rest });
  await says(h, documentId);
  await come(mail);
  await vi.waitFor(() => expect(settledSince(reports, before)).toBe(true));
  await quiet();
  return rows(reports).slice(before);
}

const noSigns = { password: false, code: false, captcha: false, invalid: false, alert: false };
/** A login that stopped at a page that shows the choices, after its form was sent. */
async function stopped(live: Live = {}) {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const { waits, come } = service();
  const reports: LoginReport[] = [];
  const credentialSent = vi.fn();
  const signingIn = vi.fn();
  const pageReach = createPageReach(sessionValue(PAGE_REACH_KEY));
  const h = harness(
    {},
    {
      username: true,
      codeWaits: waits,
      uris,
      pageReach,
      credentialSent,
      signingIn,
      generation: {
        available: vi.fn<LoginGeneration["available"]>(async () => true),
        generate: vi.fn<LoginGeneration["generate"]>(),
        generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
        judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "challenge" }) as never),
        slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
      },
      report: (entry) => reports.push(entry),
      ...live,
    },
  );
  h.fields.mockImplementation(async (read) =>
    read.fieldId === "login.username" ? "holder@mail.example" : "synthetic-secret",
  );
  fake.state.onExecute = async (message) => {
    // As the document tells of itself before it acts (`content-page-watches.ts`).
    await reach(h, "/signin", { shown: "navigate" });
    if ((message["operation"] as LoginOperation).step.kind !== "click") return;
    fake.state.present = new Set();
    await reach(h, "/signin", { press: "form" });
  };
  fake.state.signs = noSigns;
  fake.state.extracted = {
    "signed-in": {
      ok: true,
      observation: {
        version: 1,
        origin,
        path: "/signin",
        language: "en",
        complete: true,
        headings: ["One-time password"],
        candidates: [],
      },
    },
  };
  expect(await h.hello()).toEqual({ ok: true, pageReach: true });
  await vi.waitFor(() => expect(stored()[0]?.submissions).toBe(1));
  // What came of it is not known, so the login is watched as the page that asks opens.
  for (let turn = 0; turn < 120 && !stored()[0]?.watch; turn++)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(1000);
  expect(stored()[0]?.watch).toBeDefined();
  /** The tab shows a page, which tells how it is left. */
  const goes = async (documentId: string, path: string, press?: string) => {
    const shown = page(h, documentId, path);
    fake.state.present = new Set();
    const answer = await shown.announce();
    await reach(h, path, { shown: "navigate" }, documentId);
    if (press) await reach(h, path, { press }, documentId);
    return answer;
  };
  const show = async (
    documentId: string,
    { path = "/choose", ...rest }: Partial<Page> & { path?: string } = {},
  ) => {
    const before = rows(reports).length;
    expect(await goes(documentId, path)).toMatchObject({ choices: true });
    credentialSent.mockClear();
    signingIn.mockClear();
    chooses(h, { documentId, ...rest });
    await says(h, documentId);
    await come(mail);
    await vi.waitFor(() => expect(settledSince(reports, before)).toBe(true));
    await quiet();
    return rows(reports).slice(before);
  };
  return { h, reports, waits, show, goes, credentialSent, signingIn, pageReach };
}

beforeEach(() => {
  asked = [];
  fake.state.onChoose = undefined;
  fake.state.signs = undefined;
  fake.state.extracted = {};
  fake.state.gone = new Set();
});

describe("the button beside the choices of a page after a login", () => {
  it("is pressed once where links alone led to the page", async () => {
    const setup = await after();
    expect(await choosesAfter(setup)).toEqual(["submitted"]);
    expect(asked).toEqual(["after", true]);
    expect(claims()).toEqual([expect.objectContaining({ path: "/profile", during: false })]);
    expect(waitReports(setup.reports)).toEqual([
      "registered choice",
      "arrived choice",
      "ended choice-chosen",
    ]);
    expect((await status(setup.h)).codeNotice).toBeUndefined();
    // Neither the names nor the address are in the log or kept.
    expect(JSON.stringify([setup.reports, fake.state.session[sessionKey]])).not.toMatch(
      /Lamp|mail\.example/u,
    );
  });

  it.each([
    ["a button", "button", "left reached-acted"],
    ["a form", "form", "left reached-acted"],
    ["a link to an end", "ending", "left reached-ending"],
    ["something unknown", "other", "left reached-unknown"],
  ])("is left where %s led to it, though they are chosen", async (_name, press, row) => {
    const setup = await after({}, press);
    expect(await choosesAfter(setup)).toEqual([row]);
    expect(asked).toEqual(["no press"]);
    expect(waitReports(setup.reports)).toContain("ended choice-chosen");
    expect(claims()).toEqual([]);
  });

  it("is left with the reason that the document gives", async () => {
    const setup = await after();
    const { h, reports, come } = setup;
    await page(h, "profile", "/profile").announce();
    await reach(h, "/profile", { shown: "navigate" }, "profile");
    fake.state.onChoose = async () => ({ ok: true, press: { ok: false, reason: "not-taken" } });
    await says(h, "profile");
    await come(mail);
    await vi.waitFor(() => expect(rows(reports)).toEqual(["left not-taken"]));
    expect(states()).toEqual(["/profile unsent"]);
    expect((await status(h)).codeNotice).toBeUndefined();
  });

  it("is left for a page that shows again after the press, also by a restarted worker", async () => {
    const setup = await after();
    expect(await choosesAfter(setup)).toEqual(["submitted"]);
    await reach(setup.h, "/profile", { press: "link" }, "profile");
    expect(await choosesAfter(setup, { documentId: "again" })).toEqual([
      "shown-again choices",
      "left refused-before",
    ]);
    // Under another path neither.
    await reach(setup.h, "/profile", { press: "link" }, "again");
    expect(await choosesAfter(setup, { documentId: "other" }, "/other")).toEqual([
      "left pressed-before",
    ]);
    expect(asked).toEqual(["after", true, "no press", "no press"]);
    expect(states()).toEqual(["/profile refused"]);

    fake.state.openTabs = [1];
    const { waits, come } = service();
    const reports: LoginReport[] = [];
    const h = harness(
      {},
      {
        username: true,
        codeWaits: waits,
        uris,
        pageReach: createPageReach(sessionValue(PAGE_REACH_KEY)),
        report: (entry) => reports.push(entry),
      },
    );
    h.fields.mockResolvedValue("holder@mail.example");
    await reach(h, "/other", { press: "link" }, "other");
    expect(await choosesAfter({ ...setup, h, reports, come }, { documentId: "third" })).toEqual([
      "left refused-before",
    ]);
  });

  it("is left where the claim cannot be kept", async () => {
    const setup = await after();
    const keep = fake.state.session[sessionKey];
    Object.defineProperty(fake.state.session, sessionKey, {
      configurable: true,
      enumerable: true,
      get: () => keep,
      set: (value: { choices?: unknown }) => {
        if (value.choices) throw new Error("synthetic");
      },
    });
    try {
      expect(await choosesAfter(setup)).toEqual(["left claim"]);
    } finally {
      Object.defineProperty(fake.state.session, sessionKey, {
        configurable: true,
        enumerable: true,
        writable: true,
        value: keep,
      });
    }
  });

  it("is left where the site's sign-in is set to fill only", async () => {
    const setup = await after();
    setup.h.settings.settings.pagePermissionDefaults = {
      ...DEFAULT_PAGE_PERMISSIONS,
      "sign-in": "fill",
      confirm: "fill",
    };
    setup.h.settings.revision += 1;
    expect(await choosesAfter(setup)).toEqual(["left fill-only"]);
    expect(asked).toEqual(["no press"]);
  });
});

/** Nothing more can be written to the session's record. */
function breakSession() {
  const keep = fake.state.session[sessionKey];
  Object.defineProperty(fake.state.session, sessionKey, {
    configurable: true,
    enumerable: true,
    get: () => keep,
    set: () => {
      throw new Error("synthetic");
    },
  });
}

describe("choices while the session's record cannot be written", () => {
  it("are left to the person after a login", async () => {
    const setup = await after();
    const { h, come, reports } = setup;
    await page(h, "profile", "/profile").announce();
    await reach(h, "/profile", { shown: "navigate" }, "profile");
    chooses(h, { documentId: "profile" });
    breakSession();
    await says(h, "profile");
    await come(mail);
    await quiet();
    expect(asked).toEqual([]);
    expect(rows(reports)).toEqual([]);
    expect(waitReports(reports)).toContain("ended choice-unwatched");
  });

  it("are chosen during a login, whose button is left", async () => {
    const { show } = await stopped();
    breakSession();
    expect(await show("choose")).toEqual(["left claim"]);
    expect(asked).toEqual(["no press"]);
  });
});

describe("the worker's answer before the press", () => {
  it.each<[string, Omit<Page, "documentId">]>([
    ["another press's ID", { authorize: { pressId: "synthetic-other" } }],
    ["another token", { authorize: { token: "synthetic-other" } }],
    ["another document", { from: { documentId: "synthetic-other" } }],
    ["a frame", { from: { frameId: 3 } }],
    [
      "a form sent to another site",
      { authorize: { destinations: ["https://elsewhere.example/"] } },
    ],
    ["a form sent to no address", { authorize: { destinations: ["no address"] } }],
  ])("is no for %s", async (_name, how) => {
    const setup = await after();
    expect(await choosesAfter(setup, how)).toEqual(["left not-allowed"]);
    expect(asked).toEqual(["after", false]);
  });

  it.each<[string, (h: H) => unknown]>([
    ["a button was pressed", (h) => reach(h, "/profile", { press: "button" }, "profile")],
    ["the page's form was sent", (h) => reach(h, "/profile", { press: "form" }, "profile")],
    [
      "such pages were left to the person",
      (h) => {
        h.settings.settings.pagePermissionDefaults = {
          ...DEFAULT_PAGE_PERMISSIONS,
          confirm: "off",
        };
        h.settings.revision += 1;
      },
    ],
    [
      "the sign-in was set to fill only",
      (h) => {
        h.settings.settings.pagePermissionDefaults = {
          ...DEFAULT_PAGE_PERMISSIONS,
          "sign-in": "fill",
          confirm: "fill",
        };
        h.settings.revision += 1;
      },
    ],
  ])("is no once %s", async (_name, change) => {
    const setup = await after();
    expect(await choosesAfter(setup, { during: () => change(setup.h) })).toEqual([
      "left not-allowed",
    ]);
  });
});

describe("a page that leaves without an answer", () => {
  it("counts as sent once it might press", async () => {
    const setup = await after();
    const row = await choosesAfter(setup, { answer: Promise.resolve(undefined) });
    expect(row).toEqual(["submitted"]);
    expect(waitReports(setup.reports)).toContain("ended choice-chosen");
    expect((await status(setup.h)).codeNotice).toBeUndefined();
  });

  it.each([
    ["counts as sent by itself after the last choice", true, "submitted by-itself", "chosen"],
    ["is told of before the last choice", false, "left page-left", "unwatched"],
  ])("%s", async (_name, last, row, ended) => {
    const setup = await after();
    const { h, reports, come } = setup;
    await page(h, "profile", "/profile").announce();
    await reach(h, "/profile", { shown: "navigate" }, "profile");
    fake.state.onChoose = async ({ path }) => {
      if (last)
        await told(
          h,
          { type: "login.document.choice-code", path, last: true },
          { documentId: "profile" },
        );
      await page(h, "next", "/next").announce();
      throw new Error("Could not establish connection");
    };
    await says(h, "profile");
    await come(mail);
    await vi.waitFor(() => expect(rows(reports)).toEqual([row]));
    expect(waitReports(reports)).toContain(`ended choice-${ended}`);
    await quiet();
    if (last) expect((await status(h)).codeNotice).toBeUndefined();
    else expect((await status(h)).codeNotice).toMatchObject({ reason: "unwatched" });
  });
});

describe("the button beside the choices of a login's page", () => {
  it("is pressed once, and the login goes on being watched", async () => {
    const { h, show, credentialSent, signingIn, pageReach } = await stopped();
    const [login] = stored();
    expect(await show("choose")).toEqual(["submitted"]);
    expect(asked).toEqual(["login", true]);
    expect(claims()).toEqual([
      expect.objectContaining({ login: login!.id, during: true, path: "/choose", state: "sent" }),
    ]);
    expect(credentialSent).toHaveBeenCalledExactlyOnceWith(1, origin);
    expect(signingIn).toHaveBeenCalledExactlyOnceWith(login!.id, [origin]);
    // The page after it was reached by the login alone, whose watch goes on.
    const next = page(h, "home", "/home");
    fake.state.present = new Set();
    await next.announce();
    expect(stored()[0]).toMatchObject({ id: login!.id, watch: { since: login!.watch!.since } });
    await reach(h, "/home", { shown: "navigate" }, "home");
    expect(await pageReach.of(1, { documentId: "home", path: "/home" })).toBe("link");
    expect(states()).toEqual(["/choose passed"]);
  });

  it.each([
    ["a button was pressed on", "button", "left reached-acted"],
    ["a form was sent from", "form", "left reached-acted"],
    ["something unknown was pressed on", "other", "left reached-unknown"],
  ])("is left once %s a page after its form, as it may have worked", async (_name, press, row) => {
    const { show, goes } = await stopped();
    await goes("menu", "/menu", press);
    expect(await show("otp", { path: "/mail-change/otp" })).toEqual([row]);
    expect(asked).toEqual(["no press"]);
    expect(claims()).toEqual([]);
  });

  it("is left once a button is pressed on its own page", async () => {
    const { h, show } = await stopped();
    const during = () => reach(h, "/choose", { press: "button" }, "choose");
    expect(await show("choose", { during })).toEqual(["left not-allowed"]);
    expect(states()).toEqual(["/choose unsent"]);
  });

  it("is left when the page asks again in the same login, wherever it stands", async () => {
    const { show } = await stopped();
    expect(await show("choose")).toEqual(["submitted"]);
    expect(await show("again", { path: "/choose/again" })).toEqual([
      "shown-again choices",
      "left refused-before",
    ]);
    expect(states()).toEqual(["/choose refused", "/choose/again refused"]);
    expect(await show("third")).toEqual(["left refused-before"]);
    expect(await show("fourth", { path: "/choose/more" })).toEqual(["left pressed-before"]);
    expect(asked).toEqual(["login", true, "no press", "no press", "no press"]);
  });

  it.each([
    ["refused", "left refused-before"],
    ["sent", "left sent-before"],
    ["passed", "submitted"],
    ["unsent", "submitted"],
  ])("follows what an earlier login's press there became: %s", async (state, row) => {
    const account = JSON.stringify([origin, connectionId, itemId]);
    const claim = { login: "synthetic-earlier", during: true, account, path: "/choose", state };
    fake.state.session[sessionKey] = { proofs: [], claims: [], typed: [], choices: [claim] };
    const { show } = await stopped();
    expect(await show("choose")).toEqual([row]);
  });

  it("counts as refused where the page then shows an error in place", async () => {
    const { h, reports, show } = await stopped();
    let pressId = "";
    const during = (ids: { pressId: string }) => void (pressId = ids.pressId);
    expect(await show("choose", { during })).toEqual(["submitted"]);
    const refused = { type: "login.choice-code.refused", pressId };
    await told(h, { ...refused, pressId: "synthetic-other" }, { documentId: "choose" });
    await told(h, refused, { documentId: "synthetic-other" });
    expect(states()).toEqual(["/choose sent"]);
    await told(h, refused, { documentId: "choose" });
    expect(states()).toEqual(["/choose refused"]);
    expect(rows(reports).at(-1)).toBe("shown-again error");
  });

  it("counts as refused where the site then asks to sign in again", async () => {
    const { h, reports, show } = await stopped();
    expect(await show("choose")).toEqual(["submitted"]);
    page(h, "signin-again", "/signin");
    await h.hello({ documentId: "signin-again", url: `${origin}/signin` });
    await vi.waitFor(() => expect(states()).toEqual(["/choose refused"]));
    expect(rows(reports).at(-1)).toBe("shown-again signed-out");
  });

  it("is left where an earlier page of the login ended without its mail", async () => {
    const { h, goes, show } = await stopped();
    await goes("first", "/choose");
    await says(h, "first");
    expect(await show("resent")).toEqual(["left earlier-mail"]);
    expect(asked).toEqual(["no press"]);
    expect(claims()).toEqual([]);
  });

  it("is pressed on a later page than the one where the person chose by hand", async () => {
    const { h, goes, show } = await stopped();
    await goes("first", "/choose");
    await says(h, "first");
    await told(
      h,
      { type: "login.document.choice-code", path: "/choose", chosen: true },
      { documentId: "first" },
    );
    await goes("home", "/home", "link");
    expect(await show("later", { path: "/profile" })).toEqual(["submitted"]);
  });

  it("is left on the page right after the one where the person chose by hand", async () => {
    const { h, goes, show } = await stopped();
    await goes("first", "/choose");
    await says(h, "first");
    await told(
      h,
      { type: "login.document.choice-code", path: "/choose", chosen: true },
      { documentId: "first" },
    );
    expect(await show("again")).toEqual(["left earlier-mail"]);
  });

  it("is pressed where the page only drew more choices before the mail", async () => {
    const { h, goes, show } = await stopped();
    await goes("choose", "/choose");
    await told(
      h,
      { type: "login.document.choice-code", path: "/choose", names: names.slice(0, 4) },
      { documentId: "choose" },
    );
    expect(await show("choose")).toEqual(["submitted"]);
  });

  it("is left where a link to an end had the site ask for the login", async () => {
    const { h, show } = await stopped();
    await reach(h, "/signin", { shown: "navigate" });
    await reach(h, "/signin", { press: "ending" });
    expect(await show("choose")).toEqual(["left reached-ending"]);
    expect(asked).toEqual(["no press"]);
  });

  it("is left where the login only fills", async () => {
    const { h, show } = await stopped();
    h.settings.settings.pagePermissionDefaults = {
      ...DEFAULT_PAGE_PERMISSIONS,
      "sign-in": "fill",
      confirm: "fill",
    };
    h.settings.revision += 1;
    expect(await show("choose")).toEqual(["left fill-only"]);
    expect(asked).toEqual(["no press"]);
  });

  it("is left once the login ended meanwhile", async () => {
    const { show, credentialSent } = await stopped();
    const row = await show("choose", {
      during: () => fake.state.removed.forEach((listener) => listener(1)),
    });
    expect(row).toEqual(["left not-allowed"]);
    expect(credentialSent).not.toHaveBeenCalled();
  });
});
