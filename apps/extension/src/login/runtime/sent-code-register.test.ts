import { describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
vi.mock("wxt/browser", () => ({ browser: {} }));
const { createConfirmCodeState } = await import("./confirm-code-wait");
const { sentCodeOver } = await import("./sent-code");
const {
  awaitFirstCode,
  dropEarlierWait,
  leadsToSentCode,
  MAX_FIRST_CODE_WAITS,
  mayLeadToFirstCode,
  registerSentCode,
} = await import("./sent-code-register");

// The wait for a code page a recipe does not know yet (ADR 0092 amendment of 2026-12-25).
describe("a wait for the first code page", () => {
  const id = (value: string) => ({ by: "id" as const, value });
  const click = (value: string, purpose: "advance" | "submit") => ({
    kind: "click" as const,
    path: "/signin",
    target: id(value),
    purpose,
  });
  const steps = [
    {
      kind: "fill" as const,
      path: "/signin",
      fields: [{ slot: "username" as const, target: id("username") }],
    },
    click("next", "advance"),
    {
      kind: "fill" as const,
      path: "/signin",
      fields: [{ slot: "password" as const, target: id("password") }],
    },
    click("login", "submit"),
  ];
  const recipe = (handlers?: object[], parts: object = {}) =>
    parseLoginRecipe({
      version: 1,
      id: "synthetic-signin",
      revision: 1,
      origin: "https://login.example",
      pageKind: "sign-in",
      slots: ["username", "password"],
      steps,
      maxSubmissions: 2,
      ...(handlers ? { handlers } : {}),
      ...parts,
    });
  const smsPage = { kind: "sent-code", path: "/verify", field: id("code"), channel: "sms" };
  const run = (metadata: object = {}, handlers?: object[]) =>
    ({
      recipe: recipe(handlers),
      metadata: {
        id: "attempt",
        route: "password",
        variant: 0,
        handlers: [],
        document: { frameId: 0 },
        ...metadata,
      },
      live: { document: { tabId: 1 } },
    }) as never;
  const indexes = (login: never) =>
    steps.flatMap((_, at) => (mayLeadToFirstCode(login, at) ? [at] : []));

  it("is asked for beside each of the login's clicks that go to the site", () => {
    expect(indexes(run())).toEqual([1, 3]);
    // The password's steps never run for an item without one.
    expect(indexes(run({ stopAt: 2 }))).toEqual([1]);
  });

  it("is not asked for anew by a click that only goes on after a submit", () => {
    const after = [...steps, click("continue", "advance")];
    const { metadata } = run() as { metadata: object };
    const login = {
      recipe: recipe(undefined, { steps: after, maxSubmissions: 3 }),
      metadata,
    } as never;
    expect(after.flatMap((_, at) => (mayLeadToFirstCode(login, at) ? [at] : []))).toEqual([1, 3]);
  });

  it("is not asked for where the login follows a mailed link", () => {
    const { metadata } = run() as { metadata: object };
    const address = { slots: ["username"], steps: steps.slice(0, 2), maxSubmissions: 1 };
    const link = { kind: "link", path: "/sent" };
    const sent = { path: "/signin", target: id("next") };
    const login = { recipe: recipe([link], { ...address, sent }), metadata } as never;
    expect(indexes(login)).toEqual([]);
    expect(leadsToSentCode(login, 1)).toBe(true);
  });

  it.each([
    ["one no page asked for yet", { first: true }, []],
    ["one a page asked for", {}, ["one"]],
    ["one the person stopped", { stopped: true, ended: true }, ["one"]],
  ])("drops at the login's next click only %s", (_name, more, kept) => {
    const { rt, sentCodes, login, waiting } = setup();
    const handle = { id: "earlier", expires: Date.now() + 600_000 };
    sentCodes.set("one", { handle, kind: "code", controller: new AbortController(), ...more });
    dropEarlierWait(rt, login("one", 1));
    expect(waiting()).toEqual(kept);
  });

  it.each([{ fillOnly: true }, { signInFill: true }, { ssoHandoff: true }, { route: "sent" }])(
    "is not asked for by a login that never reaches one (%o)",
    (metadata) => {
      expect(indexes(run(metadata))).toEqual([]);
    },
  );

  it.each([
    { kind: "sent-code", path: "/verify", field: id("code"), channel: "sms" },
    { kind: "code-destination", path: "/address", target: id("send"), channel: "email" },
  ])("comes before the last click where the recipe knows a $kind page", (handler) => {
    const login = run({}, [handler]);
    expect([1, 3].map((at) => leadsToSentCode(login, at))).toEqual([false, true]);
    // The site may send its code after the address already.
    expect(indexes(login)).toContain(1);
  });

  it("comes before the last click that goes on where none submits (#2292)", () => {
    const { metadata } = run() as { metadata: object };
    const address = { slots: ["username"], steps: steps.slice(0, 2), maxSubmissions: 1 };
    const known = { recipe: recipe([smsPage], address), metadata } as never;
    expect([0, 1].map((at) => leadsToSentCode(known, at))).toEqual([false, true]);
    // It is when the login stops before the password, which its item lacks.
    expect(leadsToSentCode(run({ stopAt: 2 }, [smsPage]), 1)).toBe(true);
  });

  const registered = (first: Map<string, { done: Promise<unknown> }>) =>
    Promise.all([...first.values()].map(({ done }) => done));
  const setup = () => {
    let count = 0;
    const registerCodeWait = vi.fn<(request: { origin: string }) => Promise<unknown>>(async () => ({
      kind: "registered",
      handle: { id: `wait-${++count}`, expires: Date.now() + 600_000 },
    }));
    const removeCodeWait = vi.fn<(handle: { id: string }) => Promise<boolean>>(async () => false);
    const attempts = new Map();
    const rt = {
      attempts,
      persisted: new Map(),
      sentCodes: new Map(),
      firstCodes: new Map(),
      confirmCodes: createConfirmCodeState(),
      codeWaits: { registerCodeWait, removeCodeWait },
      documents: new Map(),
      badge: {},
      log: () => undefined,
      report: () => undefined,
      settings: { handle: async () => ({ ok: false }) },
    };
    /** A login of the site in its own tab. */
    const login = (attempt: string, tabId: number, handlers?: object[], host = "login") => {
      const origin = `https://${host}.example`;
      const document = { tabId, frameId: 0, documentId: attempt, origin };
      const execution = {
        recipe: { ...recipe(handlers), origin },
        metadata: { id: attempt, route: "password", state: "ready", variant: 0, handlers: [] },
        live: { document },
      };
      attempts.set(tabId, execution);
      rt.documents.set(`${tabId}:0`, execution.live);
      return execution as never;
    };
    const waiting = () => [...rt.sentCodes.keys()];
    const removed = () => removeCodeWait.mock.calls.map(([handle]) => handle.id);
    const { firstCodes: first, sentCodes } = rt;
    return { rt: rt as never, first, sentCodes, login, waiting, removed, registerCodeWait };
  };

  it("is not asked for beside another wait of the site", async () => {
    const { rt, first, login, waiting, removed } = setup();
    awaitFirstCode(rt, login("one", 1));
    awaitFirstCode(rt, login("two", 2));
    awaitFirstCode(rt, login("other", 3, undefined, "other"));
    await registered(first);
    expect(waiting()).toEqual(["one", "other"]);
    expect(removed()).toEqual(["wait-2"]);
    awaitFirstCode(rt, login("three", 4));
    expect(first.size).toBe(0);
  });

  // ADR 0035 amendment of 2026-12-25: a page after a login gives way to a login.
  it("stands beside the wait of a page after a login, which it ends", async () => {
    const { rt, first, sentCodes, login, waiting, removed } = setup();
    awaitFirstCode(rt, login("one", 1));
    sentCodes.set("confirm:code:synthetic", {
      handle: { id: "wait-confirm", expires: Date.now() + 600_000 },
      channel: "any",
      kind: "code",
      first: true,
      site: "login.example",
      tabId: 2,
      controller: new AbortController(),
      registeredAt: Date.now(),
      confirm: {
        id: "confirm:code:synthetic",
        document: { tabId: 2, frameId: 0, documentId: "account", origin: "https://login.example" },
        pages: [],
      },
    });
    await registered(first);
    expect(waiting()).toEqual(["one"]);
    expect(removed()).toEqual(["wait-confirm"]);
  });

  it("gives way to a login of the site whose page asks for a code", async () => {
    const { rt, first, login, waiting, removed } = setup();
    awaitFirstCode(rt, login("one", 1));
    await registered(first);
    await registerSentCode(rt, login("known", 2, [smsPage]));
    expect(waiting()).toEqual(["known"]);
    expect(removed()).toEqual(["wait-1"]);
  });

  it("keeps no other login waiting once its own ended during the registration", async () => {
    const { rt, first, login, waiting, removed } = setup();
    awaitFirstCode(rt, login("one", 1));
    const pending = registered(first);
    sentCodeOver(rt, { id: "one", state: "blocked", outcome: "left-origin" } as never);
    awaitFirstCode(rt, login("two", 2));
    await pending;
    await registered(first);
    expect(waiting()).toEqual(["two"]);
    expect(removed()).toEqual(["wait-1"]);
  });

  it("is replaced on the code page once it expired", async () => {
    const { rt, first, login, waiting, registerCodeWait } = setup();
    registerCodeWait.mockResolvedValueOnce({
      kind: "registered",
      handle: { id: "expired", expires: Date.now() - 1 },
    });
    awaitFirstCode(rt, login("one", 1));
    await registered(first);
    const wait = await registerSentCode(rt, login("one", 1, [smsPage]));
    expect(wait?.handle.id).toBe("wait-1");
    expect(wait?.channel).toBe("sms");
    expect(waiting()).toEqual(["one"]);
  });

  it.each<["link" | "code" | "any", object, string]>([
    ["link", {}, "wait-1"],
    ["link", { stopped: true, ended: true }, "earlier"],
    ["code", {}, "earlier"],
    ["any", {}, "earlier"],
  ])("replaces a wait for a %s alone on a code page (%o)", async (kind, more, kept) => {
    const { rt, login } = setup();
    const { sentCodes } = rt as unknown as { sentCodes: Map<string, object> };
    const handle = { id: "earlier", expires: Date.now() + 600_000 };
    sentCodes.set("one", { handle, kind, controller: new AbortController(), ...more });
    const wait = await registerSentCode(rt, login("one", 1, [smsPage]));
    expect(wait?.handle.id).toBe(kept);
  });

  it("keeps a wait for a link alone on a link page, whatever else the recipe learned", async () => {
    const { rt, login, registerCodeWait } = setup();
    const { sentCodes } = rt as unknown as { sentCodes: Map<string, object> };
    const handle = { id: "earlier", expires: Date.now() + 600_000 };
    sentCodes.set("one", { handle, kind: "link", controller: new AbortController() });
    const wait = await registerSentCode(rt, login("one", 1, [smsPage]), true);
    expect(wait?.handle.id).toBe("earlier");
    expect(registerCodeWait).not.toHaveBeenCalled();
  });

  it("leaves the service room for the waits of known code pages", () => {
    const { rt, first, login } = setup();
    for (let at = 0; at < MAX_FIRST_CODE_WAITS + 2; at++) {
      const again = login(`attempt-${at}`, at, undefined, `site-${at}`);
      awaitFirstCode(rt, again);
      awaitFirstCode(rt, again);
    }
    expect([...first.keys()]).toEqual(["attempt-0", "attempt-1", "attempt-2", "attempt-3"]);
  });
});
