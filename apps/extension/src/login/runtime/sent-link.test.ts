import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type { CodeWaitResult } from "../../service/code-waits";
import type { LoginReport } from "./report";
import type { SentCodeWait } from "./sent-code";
import type { Runtime } from "./state";
import type { Execution } from "./types";

// Where a sign-in link sent by email may be opened (ADR 0092, delivery 8). Synthetic tabs,
// waits and links only.

const tabs = vi.hoisted(() => ({
  url: "https://login.example/check",
  updates: [] as { tabId: number; url?: string }[],
  active: true,
  focused: true as boolean | undefined,
}));
vi.mock("wxt/browser", () => ({
  browser: {
    windows: {
      get: async (id: number) => {
        if (tabs.focused === undefined) throw new Error("No window");
        return { id, focused: tabs.focused };
      },
    },
    tabs: {
      get: async (id: number) => ({ id, windowId: 7, url: tabs.url, active: tabs.active }),
      update: async (id: number, change: { url?: string }) => {
        tabs.updates.push({ tabId: id, ...change });
        return { id };
      },
    },
  },
}));
vi.mock("./plan-2", () => ({
  allowed: async () => ({
    connection: {
      id: "connection",
      provider: "bitwarden",
      items: [{ id: "item", fields: [{ id: "login.username" }] }],
    },
  }),
}));
const { awaitSentLink } = await import("./sent-link");
const { linkFits } = await import("./link-scope");
const { defaultUsernameHeld, sentRouteAllowed, usernameHeld } = await import("./sent-route");
const { passwordHeld } = await import("./item-facts");
const { sentWaitOf } = await import("./sent-code-register");

const target = (value: string) => ({ by: "id" as const, value });
const recipe = (handlers: unknown[] = [{ kind: "link", path: "/check" }]) =>
  parseLoginRecipe({
    version: 1,
    id: "synthetic-sent",
    revision: 1,
    origin: "https://login.example",
    pageKind: "sign-in",
    slots: ["username"],
    steps: [
      { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("email") }] },
      { kind: "click", path: "/signin", target: target("continue"), purpose: "submit" },
    ],
    ...(handlers.length ? { sent: { path: "/signin", target: target("continue") }, handlers } : {}),
    maxSubmissions: 1,
  });
const link = "https://login.example/magic?token=synthetic-link-token";

describe("linkFits", () => {
  it("takes an https link of the site or a learned sender, without user info", () => {
    expect(linkFits(link, "login.example", [])).toBe(true);
    expect(linkFits("https://app.login.example/x", "login.example", [])).toBe(true);
    expect(linkFits("https://mailer.example/x", "login.example", ["mailer.example"])).toBe(true);
    for (const url of [
      "http://login.example/x",
      "https://user:secret@login.example/x",
      "https://login.example.evil.test/x",
      "https://192.0.2.1/x",
      "javascript:alert(1)",
      "not a url",
    ])
      expect(linkFits(url, "login.example", []), url).toBe(false);
    // A learned sender below its registrable domain gives no link host.
    expect(linkFits("https://www.mailer.example/x", "login.example", ["mail.mailer.example"])).toBe(
      false,
    );
  });
});

describe("sentWaitOf", () => {
  const run = (route: string, handlers?: unknown[]) =>
    ({ recipe: recipe(handlers), metadata: { route } }) as unknown as Execution;
  const code = {
    kind: "sent-code",
    path: "/verify",
    field: target("code"),
    target: target("verify"),
    channel: "sms",
  };

  it("asks for a link, a code or either on the sent route, by what the recipe knows", () => {
    expect(sentWaitOf(run("sent"))).toEqual({ kind: "link", channel: "email" });
    expect(sentWaitOf(run("sent", [code]))).toEqual({ kind: "code", channel: "any" });
    // A link comes only by email: beside a page a code is typed on the wait is on any channel,
    // whichever the recipe says; beside the choice of a mailed code alone it stays on email.
    const page = { kind: "link", path: "/check" };
    for (const channel of ["sms", "email"])
      expect(sentWaitOf(run("sent", [{ ...code, channel }, page])), channel).toEqual({
        kind: "any",
        channel: "any",
      });
    const mail = { kind: "email-code", path: "/method", target: target("mail") };
    expect(sentWaitOf(run("sent", [mail, page]))).toEqual({ kind: "any", channel: "email" });
    const { handlers: _handlers, ...first } = recipe();
    expect(
      sentWaitOf({ recipe: parseLoginRecipe(first), metadata: { route: "sent" } } as never),
    ).toEqual({ kind: "any", channel: "any" });
  });

  // An item with a password on an email-only page (ADR 0092 amendment of 2026-12-25).
  it("asks for a known page's link on a password route that types the username alone", () => {
    const login = (metadata: object = {}, handlers?: unknown[]) =>
      ({
        recipe: recipe(handlers),
        metadata: { route: "password", document: { frameId: 0 }, ...metadata },
      }) as unknown as Execution;
    expect(sentWaitOf(login())).toEqual({ kind: "link", channel: "email" });
    expect(sentWaitOf(login({}, [code, { kind: "link", path: "/check" }]))).toEqual({
      kind: "any",
      channel: "any",
    });
    for (const never of [
      { stopAt: 2 },
      { startStep: 2 },
      { fillOnly: true },
      { signInFill: true },
      { ssoHandoff: true },
      { chooser: {} },
      { document: { frameId: 3 } },
      { route: "passkey" },
    ])
      expect(sentWaitOf(login(never)), JSON.stringify(never)).toBeUndefined();
    const button = { kind: "password", path: "/how", target: target("use-password") };
    expect(sentWaitOf(login({}, [button, { kind: "link", path: "/check" }]))).toBeUndefined();
  });

  const password = (handlers: unknown[]) =>
    ({
      recipe: parseLoginRecipe({
        ...recipe([]),
        handlers: handlers.length ? handlers : undefined,
      }),
      metadata: { route: "password", document: { frameId: 0 } },
    }) as unknown as Execution;

  it("asks for a code only on another route, and nothing without a code's page", () => {
    expect(sentWaitOf(password([code]))).toEqual({ kind: "code", channel: "any" });
    expect(sentWaitOf(password([]))).toBeUndefined();
    // The page that chooses a mailed code is a password login's too (amendment of 2026-12-30).
    const mail = { kind: "email-code", path: "/method", target: target("mail") };
    expect(sentWaitOf(password([mail]))).toEqual({ kind: "code", channel: "email" });
    expect(sentWaitOf(password([mail, code]))).toEqual({ kind: "code", channel: "any" });
    expect(sentWaitOf(run("sent", [mail]))).toEqual({ kind: "code", channel: "email" });
    expect(sentWaitOf(run("sent", [mail, code]))).toEqual({ kind: "code", channel: "any" });
  });

  // ADR 0092 amendment of 2026-12-27: a site may send one page's code by either channel.
  it.each(["sms", "email"])(
    "asks for a code by %s only where Pateat has it sent there and knows no page to type it on",
    (channel) => {
      const choice = { kind: "code-destination", path: "/address", target: target("go"), channel };
      expect(sentWaitOf(password([choice]))).toEqual({ kind: "code", channel });
      for (const said of ["sms", "email"])
        expect(sentWaitOf(password([choice, { ...code, channel: said }])), said).toEqual({
          kind: "code",
          channel: "any",
        });
    },
  );
});

describe("sentRouteAllowed", () => {
  const ctx = (overrides: Record<string, unknown> = {}) =>
    ({
      document: { tabId: 1, frameId: 0, documentId: "d", origin: "https://login.example" },
      paused: false,
      previous: undefined,
      later: undefined,
      chooser: undefined,
      ...overrides,
    }) as never;

  it("allows a new login in a tab's top page only, shown or not", () => {
    expect(sentRouteAllowed(ctx())).toBe(true);
    for (const overrides of [
      { unconfirmed: true },
      { paused: true },
      { previous: { id: "earlier" } },
      { later: { variants: new Map() } },
      { chooser: { id: "chooser" } },
      { document: { tabId: 1, frameId: 2, documentId: "d", origin: "https://login.example" } },
    ])
      expect(sentRouteAllowed(ctx(overrides)), JSON.stringify(overrides)).toBe(false);
  });
});

describe("usernameHeld", () => {
  const connection = (
    fields: { id: string; empty?: true; kind?: string; linkedFieldId?: string }[],
  ) => ({ items: [{ id: "item", fields }] }) as never;
  const slots = [{ slot: "username", fieldId: "login.username" }];
  const account = { itemId: "item", fieldIds: ["login.username"] };

  it("reads the catalog's empty flag of the allowed field the username slot names", () => {
    expect(usernameHeld(connection([{ id: "login.username" }]), account, slots)).toBe(true);
    expect(usernameHeld(connection([{ id: "login.username", empty: true }]), account, slots)).toBe(
      false,
    );
    expect(
      usernameHeld(connection([{ id: "login.username" }]), { ...account, fieldIds: [] }, slots),
    ).toBe(false);
    expect(usernameHeld(connection([{ id: "login.username" }]), account, [])).toBe(false);
    // A Linked field reads its built-in source.
    const linked = connection([
      { id: "custom.1", kind: "linked", linkedFieldId: "login.username" },
      { id: "login.username", empty: true },
    ]);
    expect(
      usernameHeld(linked, { itemId: "item", fieldIds: ["custom.1"] }, [
        { slot: "username", fieldId: "custom.1" },
      ]),
    ).toBe(false);
  });
});

describe("what keeps an item off the sent route (ADR 0092, delivery 8)", () => {
  const connection = (fields: { id: string; empty?: true }[]) =>
    ({ provider: "bitwarden", items: [{ id: "item", fields }] }) as never;
  afterEach(() => {
    tabs.active = true;
    tabs.focused = true;
  });

  it("counts a password the account may not fill as a password", () => {
    // No account field list is read: an excluded password still holds a value.
    expect(passwordHeld(connection([{ id: "login.password" }]), "item")).toBe(true);
    expect(passwordHeld(connection([{ id: "login.password", empty: true }]), "item")).toBe(false);
    expect(passwordHeld(connection([]), "item")).toBe(false);
  });

  it("reads the built-in username on a recipe without the route", () => {
    const account = { itemId: "item", fieldIds: ["login.username"] };
    expect(defaultUsernameHeld(connection([{ id: "login.username" }]), account)).toBe(true);
    expect(defaultUsernameHeld(connection([{ id: "login.username", empty: true }]), account)).toBe(
      false,
    );
    expect(
      defaultUsernameHeld(connection([{ id: "login.username" }]), { ...account, fieldIds: [] }),
    ).toBe(false);
  });
});

describe("awaitSentLink", () => {
  beforeEach(() => {
    tabs.url = "https://login.example/check";
    tabs.updates = [];
  });
  afterEach(() => vi.restoreAllMocks());

  /** A runtime with one watched `sent` login in tab 1 and its wait for a link. */
  function setup(answer: Promise<CodeWaitResult>) {
    const reports: LoginReport[] = [];
    const document = {
      tabId: 1,
      frameId: 0,
      documentId: "synthetic-document",
      origin: "https://login.example",
    };
    const run = {
      recipe: recipe(),
      metadata: {
        id: "attempt",
        route: "sent",
        state: "watching",
        account: { origin: document.origin, connectionId: "connection", itemId: "item" },
      },
      live: { document, path: "/check" },
    } as unknown as Execution;
    const wait = {
      handle: {
        id: "wait",
        expires: Date.now() + 600_000,
        site: "login.example",
        channel: "email",
        kind: "link",
      },
      channel: "email",
      kind: "link",
      site: "login.example",
      tabId: 1,
      controller: new AbortController(),
      registeredAt: Date.now(),
    } as unknown as SentCodeWait;
    const awaitCodeWait = vi.fn(async () => answer);
    // Told before the tab moves on (ADR 0095).
    const signingIn = vi.fn(() => expect(tabs.updates).toEqual([]));
    const rt = {
      attempts: new Map([[1, run]]),
      persisted: new Map(),
      documents: new Map(),
      sentCodes: new Map([["attempt", wait]]),
      choiceCodes: new Map(),
      firstCodes: new Map(),
      codeWaits: { awaitCodeWait },
      codeNotices: { add: vi.fn(async () => undefined) },
      badge: { codeWait: vi.fn() },
      settings: { handle: async () => ({ ok: false }) },
      fields: vi.fn(async () => "person@example.com"),
      options: { report: (value: LoginReport) => reports.push(value), signingIn },
    } as unknown as Runtime;
    return { rt, run, wait, reports, awaitCodeWait, signingIn };
  }
  const linked = (overrides: Record<string, unknown> = {}) =>
    ({
      kind: "link",
      url: link,
      recipient: "person@example.com",
      sender: "mailer.example",
      channel: "email",
      via: "site",
      ...overrides,
    }) as CodeWaitResult;

  it("opens the link once in the login's tab, even when its page is entered again", async () => {
    const { promise, resolve } = Promise.withResolvers<CodeWaitResult>();
    const { rt, run, wait, reports, awaitCodeWait, signingIn } = setup(promise);
    const challenge = vi.fn(async () => undefined);
    expect(await awaitSentLink(rt, run, "/check", challenge)).toBe(true);
    expect(await awaitSentLink(rt, run, "/check", challenge)).toBe(true);
    expect(signingIn).not.toHaveBeenCalled();
    const result = linked();
    resolve(result);
    await vi.waitFor(() => expect(tabs.updates).toEqual([{ tabId: 1, url: link }]));
    await vi.waitFor(() =>
      expect(reports.map((entry) => entry.type === "code-wait" && entry.outcome)).toContain(
        "opened",
      ),
    );
    expect(awaitCodeWait).toHaveBeenCalledTimes(1);
    expect(wait).toMatchObject({ link: true, delivered: true });
    expect(signingIn.mock.calls).toEqual([["attempt", [run.live.document.origin]]]);
    // Blanked once used, and never logged.
    expect(result).toMatchObject({ url: "", recipient: "", sender: "" });
    expect(JSON.stringify(reports)).not.toContain("synthetic-link-token");
  });

  it.each<[string, (state: Changed) => void, Record<string, unknown>]>([
    ["the tab shows another path", () => void (tabs.url = "https://login.example/other"), {}],
    ["the tab shows another site", () => void (tabs.url = "https://other.example/check"), {}],
    [
      "the login is in another document",
      ({ run }) => void (run.live.document = { ...run.live.document, documentId: "new" }),
      {},
    ],
    [
      "the login is no longer watched",
      ({ run }) => void (run.metadata.state = "authenticated"),
      {},
    ],
    ["the login left the tab", ({ rt }) => void rt.attempts.clear(), {}],
    ["the link is another site's", () => undefined, { url: "https://other.example/magic" }],
    ["the address differs", () => undefined, { recipient: "someone@example.com" }],
    // The model check never gives a link; one that says it did is not opened.
    ["the link came through the model check", () => undefined, { via: "model" }],
  ])("never opens it when %s", async (_, change, overrides) => {
    const { promise, resolve } = Promise.withResolvers<CodeWaitResult>();
    const state = setup(promise);
    expect(await awaitSentLink(state.rt, state.run, "/check", async () => undefined)).toBe(true);
    change(state as unknown as Changed);
    resolve(linked(overrides));
    // The popup says why it was not opened; a login still in the tab logs it too.
    await vi.waitFor(() =>
      expect(state.rt.codeNotices.add).toHaveBeenCalledWith("login.example", {
        channel: "email",
        kind: "link",
        reason: expect.any(String),
      }),
    );
    expect(tabs.updates).toEqual([]);
    expect(JSON.stringify(state.reports)).not.toContain("magic");
  });

  it("opens it on a link page whose path holds a token segment (ADR 0039)", async () => {
    const { promise, resolve } = Promise.withResolvers<CodeWaitResult>();
    const state = setup(promise);
    tabs.url = "https://login.example/login/check-email/0b8a8d4e-2f1c-4c55-9e2a-6c1f0e9d7a31";
    const path = "/login/check-email/[id]";
    (state.run.live as { path: string }).path = path;
    expect(await awaitSentLink(state.rt, state.run, path, async () => undefined)).toBe(true);
    resolve(linked());
    await vi.waitFor(() => expect(tabs.updates).toEqual([{ tabId: 1, url: link }]));
  });

  it("is not entered for a wait that asks for a code only", async () => {
    const state = setup(new Promise(() => undefined));
    (state.wait as { kind: string }).kind = "code";
    expect(await awaitSentLink(state.rt, state.run, "/check", async () => undefined)).toBe(false);
    expect(state.wait.link).toBeUndefined();
  });
});

/** What a case changes of the login before its link comes. */
type Changed = {
  rt: { attempts: Map<number, unknown> };
  run: { live: { document: Record<string, unknown> }; metadata: { state: string } };
};
