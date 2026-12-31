// A page after the login that asks only for the birth date (ADR 0035 amendment of 2026-12-31;
// owner, 2026-12-31 04:35 UTC): whose date goes in, that the page may ask once per login, and
// what the agent of a managed browser is told. Every date is synthetic.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PAGE_PERMISSIONS } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
import type { Runtime } from "../runtime/state";
import { RemoteReadError } from "../vault";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const runtimes = vi.hoisted(() => [] as Runtime[]);
vi.mock("../runtime/state", async (importActual) => {
  const actual = await importActual<typeof import("../runtime/state")>();
  return {
    ...actual,
    createRuntimeState: (...args: Parameters<typeof actual.createRuntimeState>) => {
      const rt = actual.createRuntimeState(...args);
      runtimes.push(rt);
      return rt;
    },
  };
});
const { forgetConfirmProof } = await import("../runtime/confirm-state");
const { endManual } = await import("../runtime/manual-scope");
const { cancelSso } = await import("../runtime/sso/flow");
const { confirmationFixture } = await import("./confirmation-fixture");
const {
  origin,
  itemId,
  userId,
  snapshotId,
  sender,
  harness,
  uris,
  sessionKey,
  setPause,
  authenticated,
  configure,
  holdDelivery,
} = confirmationFixture(fake);

type Live = NonNullable<Parameters<typeof harness>[1]>;
type H = ReturnType<typeof harness>;
const PATH = "/account/verify-dob";
const identityId = "80000000-0000-4000-8000-000000000003";
const noteId = "80000000-0000-4000-8000-000000000004";
const birthField = `custom.${snapshotId}.0`;
const birth = [{ name: "生年月日", kind: "text" as const }];
const identity = {
  id: identityId,
  builtin: [{ id: "identity.phone", label: "Phone number", kind: "text" as const }],
  custom: birth,
};
const note = { id: noteId, custom: birth, note: true as const };
const own = "1990-04-01";
const other = "1991-05-02";
const ownParts = { year: "1990", month: "04", day: "01" };
const otherParts = { year: "1991", month: "05", day: "02" };
const refusedKey = "pateat.login-refused-proposals.v1";

type Stage = "type" | "press";
type Fill = { fillId: string; date: Record<string, string>; account?: { username: string } };
/** What the page was sent, and whether it was let type and press. */
let fills: Fill[] = [];
let allowed: boolean[] = [];

function page(h: H, documentId = "dob", path = PATH) {
  fake.state.tabUrls[1] = `${origin}${path}`;
  fake.state.pageUrl = `${origin}${path}`;
  fake.state.observedPath = path;
  fake.state.present = new Set(["logout"]);
  const from = (extra: Record<string, unknown> = {}) =>
    sender({ documentId, url: `${origin}${path}`, tab: { id: 1, incognito: false }, ...extra });
  const say = (message: Record<string, unknown>, extra?: Record<string, unknown>) =>
    h.login.handle({ version: 1, token: "synthetic-token", ...message }, from(extra));
  const ask = (fillId: string, stage: Stage, destinations: string[] = []) =>
    say({ type: "login.birth-date.authorize", fillId, stage, destinations });
  return {
    announce: () => say({ type: "login.document.ready" }),
    shows: (extra?: Record<string, unknown>) =>
      say({ type: "login.document.birth-date", path, shows: "empty" }, extra),
    /** Shows the birth date's form in another way: with values, or with an error. */
    again: (shows: "asked" | "refused" = "asked") =>
      say({ type: "login.document.birth-date", path, shows }),
    ask,
  };
}
/** The page types and presses when it may, as the content script does. */
const obeys = (at: ReturnType<typeof page>, between?: () => Promise<void> | void) => {
  fake.state.onBirthDate = async (message) => {
    const { fillId } = message as unknown as Fill;
    fills.push(structuredClone(message) as unknown as Fill);
    for (const stage of ["type", "press"] as const) {
      // eslint-disable-next-line no-await-in-loop
      const may = (await at.ask(fillId, stage)) === true;
      allowed.push(may);
      if (!may) return { ok: false, reason: "not-allowed" };
      // eslint-disable-next-line no-await-in-loop
      if (stage === "type") await between?.();
    }
    return { ok: true };
  };
};
const runtime = () => runtimes.at(-1)!;
/** The person's own start in tab 1, on the page it shows, or its end. */
function personStarts(on: boolean, elsewhere = false) {
  const rt = runtime();
  if (!on) return endManual(rt, 1, "cancelled");
  const { document, url, path } = rt.documents.get("1 0") ?? [...rt.documents.values()].at(-1)!;
  const pick = {} as never;
  rt.picked.set(1, pick);
  rt.manualStarts.set(1, {
    document,
    url: elsewhere ? `${origin}/other` : url,
    path,
    topUrl: url,
    topDocumentId: document.documentId,
    expiresAt: Date.now() + 60_000,
    status: { requestId: "synthetic-start", state: "evaluating" },
    pick,
  });
}
/** An SSO flow in tab 1, or its end. */
function ssoRuns(on: boolean) {
  const rt = runtime();
  if (!on) return cancelSso(rt, 1);
  const [live] = [...rt.documents.values()];
  const account = { origin: "https://idp.example" };
  rt.sso.flows.set(1, { live, account, abort: new AbortController() } as never);
}
const outcomes = (reports: LoginReport[]) =>
  reports.flatMap((entry) =>
    entry.type === "birth-date"
      ? [`${entry.outcome}${entry.reason === undefined ? "" : ` ${entry.reason}`}`]
      : [],
  );
const watches = () =>
  fake.state.messages.filter((entry) => entry.type === "login.birth-date.watch").length;

/** A login confirmed in tab 1, whose vault gives `dates` by item. */
async function signedIn(dates: Record<string, string>, live: Live = {}) {
  const items = [identity, note].filter(({ id }) => id in dates);
  const setup = await authenticated({
    custom: itemId in dates ? birth : [],
    extraItems: items,
    ...live,
  });
  setup.reports.length = 0;
  give(setup.h, dates);
  return setup;
}
function give(h: H, dates: Record<string, string>) {
  h.fields.mockImplementation(async ({ account, fieldId }, scope) => {
    if (!scope?.page()) throw new RemoteReadError(false);
    // As a managed vault does: another item's value only as a detail.
    if ((scope.detail === true) !== (account.itemId !== itemId)) throw new RemoteReadError(false);
    return fieldId === birthField ? dates[account.itemId] : "synthetic-user";
  });
}
async function shown(h: H, documentId?: string, between?: () => Promise<void> | void) {
  const at = page(h, documentId);
  obeys(at, between);
  await at.announce();
  await at.shows();
  return at;
}
beforeEach(() => {
  fills = [];
  allowed = [];
  fake.state.onBirthDate = undefined;
});

describe("the birth date a page after the login gets", () => {
  it.each<[string, Record<string, string>, Record<string, string>]>([
    [
      "the login item's own, whatever the others hold",
      { [itemId]: own, [identityId]: other },
      ownParts,
    ],
    ["an identity's, when the login item has none", { [identityId]: other }, otherParts],
    [
      "the one that an identity and a note agree on",
      { [identityId]: other, [noteId]: "1991年5月2日" },
      otherParts,
    ],
  ])("is %s", async (_name, dates, parts) => {
    const { h, reports } = await signedIn(dates);
    await shown(h);
    expect(fills.map(({ date }) => date)).toEqual([parts]);
    expect(allowed).toEqual([true, true]);
    expect(outcomes(reports)).toEqual(["submitted"]);
    // The years as values of their own: a timestamp such as 1798723619907 may hold the digits.
    expect(JSON.stringify([reports, fake.state.session, fake.state.storage])).not.toMatch(
      /(?<![\w-])199[01](?:\d{4})?(?!\w)/u,
    );
  });

  it("is that of the owner's saved link before the login item's own", async () => {
    const { h } = await signedIn({ [itemId]: own, [identityId]: other });
    h.settings.settings.detailLinks = [
      {
        origin,
        provider: "bitwarden",
        server: "cloud-us",
        userId,
        itemId,
        detail: "birth-date",
        source: { itemId: identityId, field: { custom: "生年月日" } },
      },
    ];
    await shown(h);
    expect(fills.map(({ date }) => date)).toEqual([otherParts]);
  });

  it.each<[string, Record<string, string>, Live, string]>([
    ["no field holds one", {}, {}, "unlinked"],
    ["two items disagree", { [identityId]: own, [noteId]: other }, {}, "unlinked"],
    ["the field holds no date", { [itemId]: "April" }, {}, "unlinked"],
    [
      "its item asks for the master password",
      { [identityId]: other },
      { extraItems: [{ ...identity, reprompt: true }] },
      "unlinked",
    ],
  ])("is none when %s, which the agent is told", async (_name, dates, live, outcome) => {
    const told: unknown[] = [];
    const { h, reports } = await signedIn(dates, {
      ...live,
      agentAccounts: {
        named: async () => [],
        tell: async (_tab, notice) => void told.push(notice),
      },
    });
    await shown(h);
    expect(fills).toEqual([]);
    expect(outcomes(reports)).toEqual([outcome]);
    await vi.waitFor(() =>
      expect(told.at(-1)).toMatchObject({
        state: "not_started",
        reason: "detail-unlinked:birth-date",
      }),
    );
    // It goes with the page.
    await page(h, "home", "/home").announce();
    await vi.waitFor(() => expect(told.at(-1)).toBeUndefined());
  });

  it("is not read from a vault that does not answer, which says nothing of the detail", async () => {
    const { h, reports } = await signedIn({ [itemId]: own });
    h.fields.mockRejectedValue(new RemoteReadError(false));
    await shown(h);
    expect(fills).toEqual([]);
    expect(outcomes(reports)).toEqual(["stopped vault-unavailable"]);
  });

  it("goes with the login's username, which the page compares", async () => {
    const { h } = await signedIn({ [itemId]: own }, { username: true });
    await shown(h);
    expect(fills).toMatchObject([{ account: { username: "synthetic-user" } }]);
  });
});

describe("when a page after the login may get the birth date", () => {
  it("asks the tab's page to look once the login signed in, and each later page", async () => {
    const { h } = await signedIn({ [itemId]: own });
    await vi.waitFor(() => expect(watches()).toBeGreaterThan(0));
    const before = watches();
    await page(h).announce();
    await vi.waitFor(() => expect(watches()).toBe(before + 1));
  });

  it("asks nothing of a tab without a login, and fills nothing there", async () => {
    const reports: LoginReport[] = [];
    const h = harness({}, { uris, custom: birth, report: (entry) => reports.push(entry) });
    give(h, { [itemId]: own });
    await shown(h);
    expect(watches()).toBe(0);
    expect(fills).toEqual([]);
    expect(outcomes(reports)).toEqual([]);
  });

  it.each<[string, (h: H) => Promise<unknown> | void]>([
    ["the site is paused", (h) => setPause(h, true)],
    [
      "pages after the login are left to the person",
      (h) => {
        h.settings.settings.pagePermissionDefaults = {
          ...DEFAULT_PAGE_PERMISSIONS,
          confirm: "off",
        };
      },
    ],
  ])("fills nothing while %s", async (_name, change) => {
    const { h } = await signedIn({ [itemId]: own });
    await change(h);
    await shown(h);
    expect(fills).toEqual([]);
  });

  it("fills nothing in a frame, or for a document that is not the tab's", async () => {
    const { h } = await signedIn({ [itemId]: own });
    const at = page(h);
    obeys(at);
    await at.announce();
    await at.shows({ frameId: 3 });
    await at.shows({ documentId: "gone" });
    expect(fills).toEqual([]);
  });

  it("does not let the page press once the site was paused after it typed", async () => {
    const { h, reports } = await signedIn({ [itemId]: own });
    await shown(h, "dob", async () => void (await setPause(h, true)));
    expect(allowed).toEqual([true, false]);
    expect(outcomes(reports)).toEqual(["stopped not-allowed"]);
  });

  it("does not let the page press before it typed, or send the form to another site", async () => {
    const { h } = await signedIn({ [itemId]: own });
    const at = page(h);
    const answers: unknown[] = [];
    fake.state.onBirthDate = async (message) => {
      const { fillId } = message as unknown as Fill;
      answers.push(await at.ask(fillId, "press"));
      answers.push(await at.ask("synthetic-other-fill", "type"));
      answers.push(await at.ask(fillId, "type", ["https://elsewhere.example/dob"]));
      return { ok: false, reason: "not-allowed" };
    };
    await at.announce();
    await at.shows();
    expect(answers).toEqual([false, false, false]);
    // Nothing was typed, so the login's one fill is still there.
    await shown(h, "again");
    expect(allowed).toEqual([true, true]);
  });
});

describe("what the worker checks anew before the page types and presses", () => {
  /** Lets the page type, changes something, and says whether it may press. */
  async function mayPress(
    change: (h: H, at: ReturnType<typeof page>) => unknown,
    { live = {}, destinations = [] }: { live?: Live; destinations?: string[] } = {},
  ) {
    const { h, reports } = await signedIn({ [itemId]: own }, live);
    const at = page(h);
    const answers: unknown[] = [];
    fake.state.onBirthDate = async (message) => {
      const { fillId } = message as unknown as Fill;
      answers.push(await at.ask(fillId, "type"));
      await change(h, at);
      answers.push(await at.ask(fillId, "press", destinations));
      return { ok: false, reason: "not-allowed" };
    };
    await at.announce();
    await at.shows();
    expect(outcomes(reports)).toEqual(["stopped not-allowed"]);
    return answers;
  }

  it("lets it press while nothing changed", async () => {
    expect(await mayPress(() => undefined)).toEqual([true, true]);
  });

  it.each<[string, (h: H, at: ReturnType<typeof page>) => unknown]>([
    ["the settings changed", (h) => void (h.settings.revision += 1)],
    [
      "the vault was synced",
      (h) => {
        h.snapshot.current = "90000000-0000-4000-8000-000000000009";
      },
    ],
    ["the tab shows another path", () => void (fake.state.tabUrls[1] = `${origin}/other`)],
    ["another origin", () => void (fake.state.tabUrls[1] = "https://elsewhere.example/account")],
    ["another document", (h) => page(h, "another").announce()],
    [
      "its time is over",
      () => {
        vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
      },
    ],
    ["an SSO flow runs in the tab", () => ssoRuns(true)],
    ["the person starts a login", () => personStarts(true)],
  ])("does not let it press once %s", async (_name, change) => {
    expect(await mayPress(change)).toEqual([true, false]);
  });

  it("does not let it press for a form that is sent elsewhere by now", async () => {
    expect(
      await mayPress(() => undefined, { destinations: ["https://elsewhere.example/dob"] }),
    ).toEqual([true, false]);
  });
});

describe("what stops a date that is being read", () => {
  it.each<[string, (h: H) => unknown]>([
    ["the tab shows another document", (h) => page(h, "another").announce()],
    ["the login is no more the tab's", () => forgetConfirmProof(runtime(), 1, origin)],
    ["an SSO flow starts in the tab", () => ssoRuns(true)],
  ])("sends it nowhere once %s", async (_name, change) => {
    const { h } = await signedIn({ [itemId]: own });
    const at = page(h);
    obeys(at);
    await at.announce();
    let changed: Promise<unknown> | undefined;
    h.fields.mockImplementation(async ({ fieldId }) => {
      await (changed ??= Promise.resolve(change(h)));
      return fieldId === birthField ? own : "synthetic-user";
    });
    await at.shows();
    expect(changed).toBeDefined();
    expect(fills).toEqual([]);
  });

  it("does not wait for a start of the person's on a page the tab left", async () => {
    const { h } = await signedIn({ [itemId]: own });
    const at = page(h);
    obeys(at);
    await at.announce();
    personStarts(true, true);
    await at.shows();
    expect(fills).toHaveLength(1);
  });
});

describe("a page that got no date for a reason that may pass", () => {
  const told = () => fake.state.messages.filter((entry) => entry.type === "login.birth-date.watch");

  it.each<[string, string, (h: H, on: boolean) => unknown]>([
    ["the site is paused", "not-allowed", (h, on) => setPause(h, on)],
    ["an SSO flow runs in the tab", "busy", (_h, on) => ssoRuns(on)],
    ["the person starts a login there", "busy", (_h, on) => personStarts(on)],
    [
      "the settings leave such pages to the person",
      "not-allowed",
      (h, on) => {
        h.settings.settings.pagePermissionDefaults = {
          ...DEFAULT_PAGE_PERMISSIONS,
          confirm: on ? "off" : "fill",
        };
        h.login.settingsChanged("saved");
      },
    ],
  ])("is looked at again once it is over that %s", async (_name, reason, set) => {
    const { h, reports } = await signedIn({ [itemId]: own });
    const at = page(h);
    obeys(at);
    await at.announce();
    await set(h, true);
    expect(await at.shows()).toBe(false);
    // Asked again without a change, it says so once in the log.
    expect(await at.shows()).toBe(false);
    expect(fills).toEqual([]);
    expect(outcomes(reports)).toEqual([`stopped ${reason}`]);
    const before = told().length;
    await set(h, false);
    await vi.waitFor(() => expect(told().length).toBeGreaterThan(before));
    await at.shows();
    expect(fills).toHaveLength(1);
    expect(outcomes(reports)).toEqual([`stopped ${reason}`, "submitted"]);
  });

  it("is looked at again once a recipe's fill of the tab ended", async () => {
    const { h, reports } = await signedIn({ [itemId]: own });
    const release = holdDelivery();
    configure(h);
    const at = page(h, "dob", "/confirm");
    fake.state.present = new Set(["password", "login"]);
    await at.announce();
    await vi.waitFor(() => expect(runtime().confirmFill.work.has(1)).toBe(true));
    expect(await at.shows()).toBe(false);
    const before = told().length;
    release();
    await vi.waitFor(() => expect(told().length).toBeGreaterThan(before));
    expect(runtime().confirmFill.work.has(1)).toBe(false);
    expect(outcomes(reports)).toEqual(["stopped busy"]);
  });

  it("is looked at again once the vault may answer, ten times at most", async () => {
    const { h, reports } = await signedIn({ [itemId]: own });
    h.fields.mockRejectedValue(new RemoteReadError(false));
    const at = page(h);
    obeys(at);
    await at.announce();
    const before = told().length;
    for (let look = 1; look <= 10; look++) {
      // eslint-disable-next-line no-await-in-loop
      expect(await at.shows()).toBe(false);
      // eslint-disable-next-line no-await-in-loop
      await h.login.vaultStateMayChange();
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() => expect(told()).toHaveLength(before + look));
    }
    expect(await at.shows()).toBe(undefined);
    await h.login.vaultStateMayChange();
    expect(told()).toHaveLength(before + 10);
    expect(outcomes(reports)).toEqual(["stopped vault-unavailable", "stopped vault-unavailable"]);
  });

  it("is looked at again at once when that changed while it was read", async () => {
    const { h } = await signedIn({ [itemId]: own });
    const at = page(h);
    obeys(at);
    await at.announce();
    await vi.waitFor(() => expect(told().length).toBeGreaterThan(0));
    const before = told().length;
    let changed: Promise<void> | undefined;
    h.fields.mockImplementation(async () => {
      await (changed ??= h.login.vaultStateMayChange());
      throw new RemoteReadError(false);
    });
    expect(await at.shows()).toBe(false);
    await vi.waitFor(() => expect(told()).toHaveLength(before + 1));
  });
});

describe("one fill per login", () => {
  it("gives a page that shows again nothing more, and does not fill that value again unasked", async () => {
    const told: unknown[] = [];
    const { h, reports } = await signedIn(
      { [itemId]: own },
      {
        agentAccounts: {
          named: async () => [],
          tell: async (_tab, notice) => void told.push(notice),
        },
      },
    );
    await shown(h);
    expect(fake.state.session[sessionKey]).toMatchObject({ proofs: [{ birthDate: true }] });
    await shown(h, "dob-again");
    await shown(h, "dob-third");
    expect(fills).toHaveLength(1);
    expect(outcomes(reports)).toEqual(["submitted", "shown-again"]);
    await vi.waitFor(() =>
      expect(told).toContainEqual(
        expect.objectContaining({ reason: "detail-unlinked:birth-date" }),
      ),
    );
    await vi.waitFor(() => expect(fake.state.session[refusedKey]).toHaveLength(1));
  });

  it.each(["asked", "refused"] as const)(
    "takes the next page as a refusal when it shows the form as %s",
    async (shows) => {
      const { h, reports } = await signedIn({ [itemId]: own });
      await shown(h);
      const next = page(h, "dob-again");
      await next.announce();
      await next.again(shows);
      expect(outcomes(reports)).toEqual(["submitted", "shown-again"]);
    },
  );

  it("takes only an error as a refusal in the document that was submitted", async () => {
    const { h, reports } = await signedIn({ [itemId]: own });
    const at = await shown(h);
    await at.again("asked");
    await at.shows();
    expect(outcomes(reports)).toEqual(["submitted"]);
    await at.again("refused");
    await at.again("refused");
    expect(outcomes(reports)).toEqual(["submitted", "shown-again"]);
    expect(fills).toHaveLength(1);
  });

  it("hears an error that shows before the press was answered", async () => {
    const { h, reports } = await signedIn({ [itemId]: own });
    const at = page(h);
    let heard: Promise<unknown> | undefined;
    fake.state.onBirthDate = async (message) => {
      const { fillId } = message as unknown as Fill;
      await at.ask(fillId, "type");
      // While the date is typed it is no answer to it yet.
      expect(await at.again("refused")).toBe(false);
      await at.ask(fillId, "press");
      heard = at.again("refused") as Promise<unknown>;
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { ok: true };
    };
    await at.announce();
    await at.shows();
    await heard;
    expect(outcomes(reports)).toEqual(["submitted", "shown-again"]);
  });

  it("gives nothing to a page that shows an error, or asks in another way", async () => {
    const { h, reports } = await signedIn({ [itemId]: own });
    const at = page(h);
    obeys(at);
    await at.announce();
    await at.again("refused");
    await at.again("asked");
    expect(fills).toEqual([]);
    expect(outcomes(reports)).toEqual([]);
  });

  it.each<[string, () => unknown, string]>([
    ["sent its form itself", () => ({ ok: true, itself: true }), "submitted by-itself"],
    [
      "left while the date was typed",
      () => {
        throw new Error("synthetic gone");
      },
      "stopped page-left",
    ],
  ])("knows a refusal of a page that %s", async (_name, answer, outcome) => {
    const { h, reports } = await signedIn({ [itemId]: own });
    const at = page(h);
    fake.state.onBirthDate = async (message) => {
      await at.ask((message as unknown as Fill).fillId, "type");
      return answer();
    };
    await at.announce();
    await at.shows();
    await shown(h, "dob-again");
    expect(outcomes(reports)).toEqual([outcome, "shown-again"]);
  });

  it("says nothing of a refusal when another page came between", async () => {
    const { h, reports } = await signedIn({ [itemId]: own });
    await shown(h);
    await page(h, "home", "/home").announce();
    await shown(h, "dob-later");
    expect(fills).toHaveLength(1);
    expect(outcomes(reports)).toEqual(["submitted"]);
  });

  /** The site's sign-in form shows in the tab, where the released login may start once more. */
  const signInShows = (h: H, documentId = "signed-out") => {
    fake.state.tabUrls = {};
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.onExecute = async (message) => {
      const { operation } = message as unknown as { operation: { step: { kind: string } } };
      if (operation.step.kind === "click") fake.state.present = new Set(["authenticated"]);
    };
    return h.hello({ documentId });
  };
  const signedInAgain = async (h: H, before: string) => {
    await vi.waitFor(() => {
      const [proof] = (fake.state.session[sessionKey] as { proofs: { id: string }[] }).proofs;
      expect(proof?.id).toEqual(expect.not.stringMatching(before));
    });
    await vi.waitFor(async () => expect(await h.login.active()).toBe(false));
  };
  const proofId = () =>
    (fake.state.session[sessionKey] as { proofs: { id: string }[] }).proofs[0]!.id;

  it("takes a sign-out right after it as a refusal, and does not give it to the next login", async () => {
    const { h, reports } = await signedIn({ [itemId]: own });
    const before = proofId();
    await shown(h);
    // The page announces itself before its form shows, and again with it.
    await page(h, "signed-out", "/signin").announce();
    expect(await signInShows(h)).toEqual({ ok: true });
    expect(outcomes(reports)).toEqual(["submitted", "shown-again signed-out"]);
    await vi.waitFor(() => expect(fake.state.session[refusedKey]).toHaveLength(1));
    await signedInAgain(h, before);
    await shown(h, "dob-next-login");
    expect(fills).toHaveLength(1);
    expect(outcomes(reports)).toEqual(["submitted", "shown-again signed-out", "unlinked"]);
  });

  it("takes a sign-out after another page of the site as none", async () => {
    const { h, reports } = await signedIn({ [itemId]: own });
    const before = proofId();
    await shown(h);
    await page(h, "home", "/home").announce();
    expect(await signInShows(h)).toEqual({ ok: true });
    await signedInAgain(h, before);
    await shown(h, "dob-next-login");
    expect(outcomes(reports)).toEqual(["submitted", "submitted"]);
  });

  it("looks again after a fill that an error came into", async () => {
    const { h, reports } = await signedIn({ [itemId]: own });
    const at = page(h);
    fake.state.onBirthDate = async (message) => {
      await at.ask((message as unknown as Fill).fillId, "type");
      expect(await at.again("refused")).toBe(false);
      return { ok: false, reason: "value-refused" };
    };
    await at.announce();
    await vi.waitFor(() => expect(watches()).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const before = watches();
    await at.shows();
    await vi.waitFor(() => expect(watches()).toBe(before + 1));
    expect(outcomes(reports)).toEqual(["stopped value-refused"]);
  });

  it("counts a fill that stopped after it typed", async () => {
    const { h, reports } = await signedIn({ [itemId]: own });
    const at = page(h);
    fake.state.onBirthDate = async (message) => {
      fills.push(message as unknown as Fill);
      await at.ask((message as unknown as Fill).fillId, "type");
      return { ok: false, reason: "value-refused" };
    };
    await at.announce();
    await at.shows();
    await shown(h, "dob-again");
    expect(fills).toHaveLength(1);
    expect(outcomes(reports)).toEqual(["stopped value-refused"]);
  });

  it("holds after the worker restarted", async () => {
    const { h } = await signedIn({ [itemId]: own });
    await shown(h);
    const reports: LoginReport[] = [];
    fake.state.openTabs = [1];
    const again = harness({}, { uris, custom: birth, report: (entry) => reports.push(entry) });
    give(again, { [itemId]: own });
    await shown(again, "dob-again");
    expect(fills).toHaveLength(1);
    expect(outcomes(reports)).toEqual([]);
  });

  it("fills after a restart when the login's page had none yet", async () => {
    await signedIn({ [itemId]: own });
    fake.state.openTabs = [1];
    const again = harness({}, { uris, custom: birth });
    give(again, { [itemId]: own });
    await shown(again);
    expect(fills).toHaveLength(1);
  });

  it("fills nothing when that it filled cannot be kept", async () => {
    const { h } = await signedIn({ [itemId]: own });
    const { storage } = await import("wxt/utils/storage");
    vi.spyOn(storage, "setItem").mockImplementation(async (key) => {
      if (key === `session:${sessionKey}`) throw new Error("synthetic write failure");
    });
    await shown(h);
    expect(allowed).toEqual([false]);
  });
});
