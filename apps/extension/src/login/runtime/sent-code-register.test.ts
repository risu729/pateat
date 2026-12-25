import { describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
vi.mock("wxt/browser", () => ({ browser: {} }));
const {
  awaitFirstCode,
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
  const recipe = (handlers?: object[], shown = steps) =>
    parseLoginRecipe({
      version: 1,
      id: "synthetic-signin",
      revision: 1,
      origin: "https://login.example",
      pageKind: "sign-in",
      slots: shown === steps ? ["username", "password"] : ["username"],
      steps: shown,
      maxSubmissions: 2,
      ...(handlers ? { handlers } : {}),
    });
  const run = (metadata: object = {}, handlers?: object[], shown = steps) =>
    ({
      recipe: recipe(handlers, shown),
      metadata: { id: "attempt", route: "password", variant: 0, handlers: [], ...metadata },
      live: { document: { tabId: 1 } },
    }) as never;
  const indexes = (login: never) =>
    steps.flatMap((_, at) => (mayLeadToFirstCode(login, at) ? [at] : []));

  it("is asked for beside the last click that submits only", () => {
    expect(indexes(run())).toEqual([3]);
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
  ])("is not asked for where the recipe knows a $kind page", (handler) => {
    const login = run({}, [handler]);
    expect(indexes(login)).toEqual([]);
    expect(leadsToSentCode(login, 3)).toBe(true);
  });

  // AirAsia's recipe (issue 2337): the address and Continue, which mails the code.
  describe("on a recipe whose route ends with a click that only goes on", () => {
    const addressFirst = steps.slice(0, 2);
    const sentCode = { kind: "sent-code", path: "/signin", field: id("code"), channel: "email" };

    it("is asked for beside that click", () => {
      expect(indexes(run({}, undefined, addressFirst))).toEqual([1]);
    });

    it("comes before that click once the recipe knows the code page", () => {
      const login = run({}, [sentCode], addressFirst);
      expect(indexes(login)).toEqual([]);
      expect(leadsToSentCode(login, 0)).toBe(false);
      expect(leadsToSentCode(login, 1)).toBe(true);
    });

    it("stands before the click of a login that is on the code page already", () => {
      const login = run({ handlers: [{ index: 0, start: 2 }] }, [sentCode], addressFirst);
      expect(leadsToSentCode(login, 1)).toBe(true);
      expect(leadsToSentCode(login, 2)).toBe(false);
    });

    it.each([{ fillOnly: true }, { signInFill: true }, { ssoHandoff: true }])(
      "is not asked for by a login that never reaches one (%o)",
      (metadata) => {
        expect(indexes(run(metadata, undefined, addressFirst))).toEqual([]);
        expect(leadsToSentCode(run(metadata, [sentCode], addressFirst), 1)).toBe(false);
      },
    );
  });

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
    return { rt: rt as never, first: rt.firstCodes, login, waiting, removed, registerCodeWait };
  };
  const smsPage = { kind: "sent-code", path: "/verify", field: id("code"), channel: "sms" };

  it("is not asked for beside another wait of the site", async () => {
    const { rt, first, login, waiting, removed } = setup();
    awaitFirstCode(rt, login("one", 1));
    awaitFirstCode(rt, login("two", 2));
    awaitFirstCode(rt, login("other", 3, undefined, "other"));
    await Promise.all(first.values());
    expect(waiting()).toEqual(["one", "other"]);
    expect(removed()).toEqual(["wait-2"]);
    awaitFirstCode(rt, login("three", 4));
    expect(first.size).toBe(0);
  });

  it("gives way to a login of the site whose page asks for a code", async () => {
    const { rt, first, login, waiting, removed } = setup();
    awaitFirstCode(rt, login("one", 1));
    await Promise.all(first.values());
    await registerSentCode(rt, login("known", 2, [smsPage]));
    expect(waiting()).toEqual(["known"]);
    expect(removed()).toEqual(["wait-1"]);
  });

  it("is replaced on the code page once it expired", async () => {
    const { rt, first, login, waiting, registerCodeWait } = setup();
    registerCodeWait.mockResolvedValueOnce({
      kind: "registered",
      handle: { id: "expired", expires: Date.now() - 1 },
    });
    awaitFirstCode(rt, login("one", 1));
    await Promise.all(first.values());
    const wait = await registerSentCode(rt, login("one", 1, [smsPage]));
    expect(wait?.handle.id).toBe("wait-1");
    expect(wait?.channel).toBe("sms");
    expect(waiting()).toEqual(["one"]);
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
