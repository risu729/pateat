import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe } from "@pateat/contracts";
import type { CodeWaitResult } from "../../service/code-waits";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
import type { Runtime } from "../runtime/state";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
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
vi.stubEnv("MODE", "production");
const { codeStartFixture } = await import("./code-start-fixture");
const {
  origin,
  connectionId,
  itemId,
  otherItemId,
  target,
  recipe,
  uriMatch,
  sentHandler,
  totpHandler,
  withCode,
  executed,
  codePage,
  shows,
  start,
  settled,
  inTab,
  failedStart,
  pass,
  status,
  setPause,
} = codeStartFixture(fake);

// A code page that opens directly on an origin whose recipe does not know it: the judge is
// asked at once, a mailed code's wait stands before it answers, and the login then starts by
// the rules of any code start (ADR 0049 amendment of 2026-12-25).

type Judge = LoginGeneration["judge"];
type Answer = Awaited<ReturnType<Judge>>;
type Field = Record<string, unknown>;
const plain = (changes: Record<string, unknown> = {}) =>
  parseLoginRecipe({ ...recipe, ...changes });
const bare = plain();
const mailed = { sent: true, start: "sent-code", length: 6 };
const app = { start: "totp" };

beforeEach(() => {
  fake.state.title = "One-time password";
  fake.state.titleAge = 2500;
  fake.state.extracted = {
    "signed-in": {
      ok: true,
      observation: {
        version: 1,
        origin,
        path: "/verify",
        language: "en",
        complete: true,
        candidates: [{ id: "c1", role: "button", target: target("confirm"), label: "Send" }],
      },
    },
  };
});
afterEach(() => {
  fake.state.title = undefined;
  fake.state.titleAge = undefined;
});

/** A worker whose recipe knows no code page until the judge's answer stored one. */
function learning({
  before = [bare],
  handler = sentHandler,
  answer = { verdict: "challenge" },
  stored = true,
  codes,
  live = {},
  settings = {},
  service = true,
  totp = true,
}: {
  before?: LoginRecipe[];
  handler?: typeof sentHandler | typeof totpHandler;
  answer?: Answer | Error;
  /** The service keeps the page's handler in the recipe. */
  stored?: boolean;
  codes?: Promise<CodeWaitResult>;
  live?: Parameters<typeof start>[1];
  settings?: Parameters<typeof start>[3];
  service?: boolean;
  totp?: boolean;
} = {}) {
  const gate = Promise.withResolvers<void>();
  const judge = vi.fn<Judge>(async (...args) => {
    args[4]?.();
    await gate.promise;
    if (answer instanceof Error) throw answer;
    if (stored) knows([withCode([handler], { revision: bare.revision + 1 })]);
    return answer;
  });
  const generation = {
    available: vi.fn<LoginGeneration["available"]>(async () => true),
    generate: vi.fn<LoginGeneration["generate"]>(),
    generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
    slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
    judge,
    pullRecipes: vi.fn(async () => undefined),
  };
  const run = start(
    before,
    {
      uris: async () => ({ ok: true, data: uriMatch() }),
      ...(service ? { generation: generation as never } : {}),
      ...live,
    },
    { totp },
    settings,
  );
  const { h, waits } = run;
  if (codes) waits.awaitCodeWait.mockImplementation(async () => codes);
  h.recipes.routes.mockImplementation(async (at) => (at === origin ? before : []));
  /** The recipes the device has from now on. */
  function knows(recipes: LoginRecipe[]) {
    const next = start(recipes).h.recipes;
    for (const name of ["recipe", "starts"] as const)
      h.recipes[name].mockImplementation(next[name].getMockImplementation() as never);
    h.recipes.routes.mockImplementation(async (at) => (at === origin ? recipes : []));
    const { handlers } = next as unknown as { handlers: () => Promise<LoginRecipe[]> };
    Object.assign(h.recipes, { handlers });
  }
  const from = (extra: Record<string, unknown> = {}) => ({
    documentId: "document-code",
    url: `${origin}/verify`,
    tab: { id: 1, incognito: false },
    ...extra,
  });
  const say = (message: Record<string, unknown>, extra?: Record<string, unknown>) =>
    h.login.handle({ version: 1, token: "synthetic-token", ...message }, {
      id: "synthetic-extension",
      origin,
      frameId: 0,
      ...from(extra),
    } as never);
  const announce = (startAt?: string, extra?: Record<string, unknown>) =>
    say(
      {
        type: "login.document.ready",
        ...(startAt ? { start: { path: "/verify", handler: startAt } } : {}),
      },
      extra,
    );
  const field = (shown: Field = mailed, extra?: Record<string, unknown>) =>
    say(
      {
        type: "login.document.code-field",
        path: "/verify",
        field: { target: target("code"), ...shown },
      },
      extra,
    );
  // The document announces itself again, and then what it sees its recipe starts at.
  fake.state.onReconnect = async () => {
    await announce();
    return announce(handler.kind);
  };
  /** The page opens and says that it shows its code's field. */
  const opens = async (shown: Field = mailed, extra?: Record<string, unknown>) => {
    await announce(undefined, extra);
    await field(shown, extra);
  };
  return { ...run, opens, judge, generation, knows, say, announce, field, answered: gate.resolve };
}
const waitsOf = (reports: LoginReport[]) =>
  reports.flatMap((entry) =>
    entry.type === "code-wait" ? [`${entry.outcome} ${entry.reason ?? ""}`.trim()] : [],
  );
const judged = (reports: LoginReport[]) =>
  reports.flatMap((entry) =>
    entry.type === "judge" ? [`${entry.verdict} ${entry.reason ?? ""}`.trim()] : [],
  );
const quiet = async () => {
  for (let turn = 0; turn < 50; turn++)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(0);
};

describe("a code page the recipe does not know (ADR 0049 amendment of 2026-12-25)", () => {
  it("has its wait before the judge answers, then starts a login that takes it over", async () => {
    const run = learning();
    await run.opens();
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    expect(run.waits.registerCodeWait).toHaveBeenCalledOnce();
    expect(run.waits.registerCodeWait.mock.calls[0]![0]).toMatchObject({
      origin,
      title: "One-time password",
      channel: "any",
      kind: "code",
      codeLength: 6,
    });
    const { sentSince } = run.waits.registerCodeWait.mock.calls[0]![0];
    expect(Date.now() - sentSince!).toBeGreaterThanOrEqual(2500);
    expect(Date.now() - sentSince!).toBeLessThan(4000);
    // Nothing is asked of the service or typed before the judge answers.
    expect(run.waits.awaitCodeWait).not.toHaveBeenCalled();
    expect(executed()).toEqual([]);
    run.answered();
    await settled({ state: "authenticated", startHandler: 0, submissions: 1 });
    expect(executed()).toEqual(["sent-code:482913", "click:confirm"]);
    // One wait, registered once and never removed for a second one.
    expect(run.waits.registerCodeWait).toHaveBeenCalledOnce();
    expect(run.waits.removeCodeWait).not.toHaveBeenCalled();
    expect(run.waits.ackCodeWait).toHaveBeenCalledOnce();
    expect(run.judge).toHaveBeenCalledOnce();
    expect(waitsOf(run.reports)[0]).toBe("registered confirm-start");
    expect(waitsOf(run.reports)).not.toContain("ended login");
    expect(run.reports).toContainEqual(
      expect.objectContaining({ type: "judge", verdict: "challenge", codePage: true }),
    );
    expect(JSON.stringify(run.reports)).not.toContain("482913");
  }, 20_000);

  it("asks the judge as a login does, for the item's account", async () => {
    const run = learning();
    await run.opens();
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    const [id, revision, route, observation] = run.judge.mock.calls[0]!;
    expect([id, revision, route]).toEqual([bare.id, bare.revision, "password"]);
    expect(observation.path).toBe("/verify");
    // No step of a login led there, and the judge is told so.
    expect(run.judge.mock.calls[0]!.slice(9)).toEqual([undefined, undefined, undefined, true]);
    run.answered();
    await settled({ state: "authenticated" });
  }, 20_000);

  it("learns an authenticator app's page and types the item's code, with no wait", async () => {
    fake.state.codeSent = new Set();
    const run = learning({ handler: totpHandler });
    await run.opens(app);
    run.answered();
    await settled({ state: "authenticated", startHandler: 0 });
    expect(executed()).toEqual(["totp:012345", "click:confirm"]);
    expect(run.waits.registerCodeWait).not.toHaveBeenCalled();
    expect(run.judge).toHaveBeenCalledOnce();
  }, 20_000);

  it("asks nothing where the recipe knows the page", async () => {
    const run = learning({ before: [withCode([sentHandler, totpHandler])] });
    await run.opens();
    await run.field(app);
    await quiet();
    expect(run.judge).not.toHaveBeenCalled();
    expect(run.waits.registerCodeWait).not.toHaveBeenCalled();
  });

  it.each([
    ["challenge without a handler", { answer: { verdict: "challenge" } }],
    ["unclear", { answer: { verdict: "unclear", reason: "already-judged" } }],
    ["a failure", { answer: { verdict: "retry", reason: "busy" } }],
    ["an error", { answer: new Error("synthetic") }],
  ] as [string, { answer: Answer | Error }][])(
    "ends the wait on the judge's %s, and asks no more on the page",
    async (_name, { answer }) => {
      const run = learning({ answer, stored: false });
      await run.opens();
      run.answered();
      await vi.waitFor(() => expect(run.waits.removeCodeWait).toHaveBeenCalledOnce());
      expect(fake.state.reconnects).toEqual([]);
      await run.announce();
      await run.field();
      await quiet();
      expect(run.judge).toHaveBeenCalledOnce();
      expect(run.waits.registerCodeWait).toHaveBeenCalledOnce();
      expect(status()).toEqual([]);
      expect(executed()).toEqual([]);
    },
    20_000,
  );

  it("takes a handler another device stored, though the judge kept its answer", async () => {
    const run = learning({ answer: { verdict: "unclear", reason: "already-judged" } });
    await run.opens();
    run.answered();
    await settled({ state: "authenticated", startHandler: 0 });
    expect(run.generation.pullRecipes).toHaveBeenCalled();
  }, 20_000);

  it("ends the wait when the login does not start", async () => {
    const run = learning();
    // The site shows an amount by now, as the page's own check of the start says.
    fake.state.onReconnect = async () => {
      fake.state.present = new Set(["code"]);
      await run.announce();
      return run.announce("sent-code");
    };
    await run.opens();
    run.answered();
    await vi.waitFor(() => expect(waitsOf(run.reports)).toContain("ended not-started"));
    expect(run.waits.removeCodeWait).toHaveBeenCalledOnce();
    expect(status()).toEqual([]);
  }, 20_000);

  it("ends the wait when the document announces no start again", async () => {
    const run = learning();
    // The handler no longer shows as its recipe asks once the document looks for it.
    fake.state.onReconnect = async () => run.announce();
    await run.opens();
    run.answered();
    await vi.waitFor(() => expect(waitsOf(run.reports)).toContain("ended not-started"));
    expect(run.waits.removeCodeWait).toHaveBeenCalledOnce();
    expect(status()).toEqual([]);
  }, 20_000);

  it("keeps the wait while the document asks again for its start", async () => {
    const run = learning();
    const tried = Promise.withResolvers<void>();
    const answers: unknown[] = [];
    fake.state.onReconnect = async () => {
      await run.announce();
      // The tab does not show the document's URL yet, so the document asks again.
      fake.state.tabUrls[1] = `${origin}/elsewhere`;
      answers.push(await run.announce("sent-code"));
      tried.resolve();
      await quiet();
      expect(waitsOf(run.reports)).toEqual(["registered confirm-start"]);
      delete fake.state.tabUrls[1];
      answers.push(await run.announce("sent-code"));
      return answers.at(-1);
    };
    await run.opens();
    run.answered();
    await tried.promise;
    await settled({ state: "authenticated", startHandler: 0 });
    expect(answers).toEqual([
      expect.objectContaining({ ok: false, reason: "form-not-ready" }),
      expect.objectContaining({ ok: true }),
    ]);
    expect(run.waits.registerCodeWait).toHaveBeenCalledOnce();
  }, 20_000);

  it("ends the wait when the recipes cannot be read again", async () => {
    const run = learning({ stored: false });
    run.generation.pullRecipes.mockRejectedValue(new Error("synthetic"));
    await run.opens();
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    Object.assign(run.h.recipes, {
      handlers: async () => {
        throw new Error("synthetic");
      },
    });
    run.answered();
    await vi.waitFor(() => expect(waitsOf(run.reports)).toContain("ended not-learned"));
  }, 20_000);

  it("ends the wait when the learned handler does not show", async () => {
    const run = learning();
    await run.opens();
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    fake.state.present = new Set(["code"]);
    run.answered();
    await vi.waitFor(() => expect(waitsOf(run.reports)).toContain("ended not-learned"));
    expect(fake.state.reconnects).toEqual([]);
  }, 20_000);

  it("ends the wait when the document cannot be asked again", async () => {
    const run = learning();
    fake.state.onReconnect = async () => {
      throw new Error("no receiver");
    };
    await run.opens();
    run.answered();
    await vi.waitFor(() => expect(waitsOf(run.reports)).toContain("ended page-left"));
  }, 20_000);
});

describe("what the judge is told", () => {
  const shownName = "person@example.com";
  beforeEach(() => {
    const page = fake.state.extracted["signed-in"] as { observation: { headings?: string[] } };
    page.observation.headings = [`Code for ${shownName}`];
  });

  it("holds no username of the account", async () => {
    const run = learning({ stored: false });
    await run.opens();
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    expect(JSON.stringify(run.judge.mock.calls[0]![3])).not.toContain(shownName);
    run.answered();
    await vi.waitFor(() => expect(waitsOf(run.reports)).toContain("ended not-learned"));
  }, 20_000);

  it("is nothing when the username cannot be read", async () => {
    const run = learning();
    run.h.fields.mockRejectedValue(new Error("synthetic"));
    await run.opens();
    await vi.waitFor(() => expect(waitsOf(run.reports)).toContain("ended not-learned"));
    expect(run.judge).not.toHaveBeenCalled();
    expect(judged(run.reports)).toEqual(["not-sent username-unread"]);
  }, 20_000);

  it("is nothing when the page cannot be described", async () => {
    fake.state.extracted = {};
    const run = learning();
    await run.opens();
    await vi.waitFor(() => expect(waitsOf(run.reports)).toContain("ended not-learned"));
    expect(run.judge).not.toHaveBeenCalled();
    expect(judged(run.reports)).toEqual(["not-sent no-candidates"]);
  }, 20_000);
});

describe("what happens while the judge reads the page", () => {
  async function asked(options: Parameters<typeof learning>[0] = {}) {
    const run = learning(options);
    await run.opens();
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    return run;
  }
  /** Once the judge answered, no login started and nothing more was asked. */
  async function left(run: Awaited<ReturnType<typeof asked>>, reason: string) {
    await vi.waitFor(() => expect(waitsOf(run.reports)).toContain(`ended ${reason}`));
    run.answered();
    await quiet();
    expect(run.waits.removeCodeWait).toHaveBeenCalledOnce();
    expect(status()).toEqual([]);
    expect(executed()).toEqual([]);
    expect(run.judge).toHaveBeenCalledOnce();
    expect(fake.state.reconnects).toEqual([]);
  }

  it("leaves the code to a person who types first", async () => {
    const run = await asked();
    await run.say({ type: "login.document.code-typed" });
    await left(run, "typed");
  }, 20_000);

  it("ends with the page the person left", async () => {
    const run = await asked();
    shows("/home", ["authenticated"]);
    await run.announce(undefined, { documentId: "document-next", url: `${origin}/home` });
    await left(run, "field-gone");
  }, 20_000);

  it("ends with a path the document left in place", async () => {
    const run = await asked();
    shows("/home", ["authenticated"]);
    await run.say({ type: "login.document.code-field", path: "/verify" });
    await left(run, "field-gone");
  }, 20_000);

  it("ends with the tab", async () => {
    const run = await asked();
    for (const listener of fake.state.removed) listener(1);
    await left(run, "tab-closed");
  }, 20_000);

  it("ends once the person pauses the site", async () => {
    const run = await asked();
    await setPause(run.h, true);
    await left(run, "paused");
  }, 20_000);

  it("is left to end by a login of another account", async () => {
    const run = await asked();
    const wait = [...runtimes.at(-1)!.sentCodes.values()][0]!;
    wait.confirm!.account = {
      source: "start",
      account: { ...wait.confirm!.account.account, itemId: "80000000-0000-4000-8000-0000000000aa" },
    };
    run.answered();
    await settled({ state: "authenticated", startHandler: 0 });
    expect(waitsOf(run.reports)).toContain("ended login");
    // The login has a wait of its own, for the same page.
    expect(run.waits.registerCodeWait).toHaveBeenCalledTimes(2);
  }, 20_000);

  it("ends once the page says more than a sign-in's", async () => {
    const run = await asked();
    await run.field({ sent: true, money: true, other: true });
    await left(run, "page");
  }, 20_000);

  it("goes on while the page draws the field anew", async () => {
    const run = await asked();
    await run.say({ type: "login.document.code-field", path: "/verify" });
    await run.field();
    run.answered();
    await settled({ state: "authenticated", startHandler: 0 });
    expect(run.waits.registerCodeWait).toHaveBeenCalledOnce();
    expect(run.judge).toHaveBeenCalledOnce();
  }, 20_000);

  it("types a code that came meanwhile", async () => {
    const codes = Promise.withResolvers<CodeWaitResult>();
    codes.resolve({
      kind: "code",
      value: "739104",
      recipient: "person@example.com",
      sender: "mailer.example",
      channel: "email",
      via: "site",
    });
    const run = await asked({ codes: codes.promise });
    // The service holds it: nobody asked for it yet.
    expect(run.waits.awaitCodeWait).not.toHaveBeenCalled();
    run.answered();
    await settled({ state: "authenticated" });
    expect(executed()[0]).toBe("sent-code:739104");
  }, 20_000);

  it("registers no second wait for another tab of the site, nor asks for it", async () => {
    const run = await asked();
    fake.state.tabUrls[2] = `${origin}/verify`;
    await run.announce(undefined, inTab(2, "second"));
    await run.field(mailed, inTab(2, "second"));
    await quiet();
    expect(run.waits.registerCodeWait).toHaveBeenCalledOnce();
    expect(run.judge).toHaveBeenCalledOnce();
    run.answered();
    await settled({ state: "authenticated" });
  }, 20_000);

  it("sends no page for a recipe of its own", async () => {
    const run = await asked();
    await run.say({ type: "login.document.ready", signIn: { path: "/verify" } });
    expect(run.generation.generate).not.toHaveBeenCalled();
    run.answered();
    await settled({ state: "authenticated" });
  }, 20_000);

  it("is asked again of a worker that restarted, whose wait is a new one", async () => {
    await asked();
    const again = learning();
    await again.opens();
    again.answered();
    await settled({ state: "authenticated", startHandler: 0 });
    expect(again.waits.registerCodeWait).toHaveBeenCalledOnce();
  }, 20_000);
});

describe("a code page that is not learned", () => {
  async function silent(run: ReturnType<typeof learning>, shown: Field = mailed) {
    await run.opens(shown);
    await quiet();
    expect(run.judge).not.toHaveBeenCalled();
    expect(run.waits.registerCodeWait).not.toHaveBeenCalled();
    expect(status()).toEqual([]);
  }
  const other = plain({ id: "synthetic-signin-2" });
  const confirm = plain({
    id: "synthetic-confirm",
    pageKind: "confirm",
    steps: recipe.steps.map((step) => ({ ...step, path: "/verify" })),
  });

  it("where no login could start at the field", () => silent(learning(), { sent: true }));
  it("where the page approves something else", () =>
    silent(learning(), { sent: true, other: true }));
  it("without a service", () => silent(learning({ service: false })));
  it("on an origin without a recipe", () => silent(learning({ before: [] })));
  it("where a confirm recipe starts on the path, whose code is a page's after the login", async () => {
    const mail = learning({ before: [bare, confirm] });
    await mail.opens();
    await vi.waitFor(() => expect(waitsOf(mail.reports)).toContain("registered confirm-field"));
    expect(mail.judge).not.toHaveBeenCalled();
    await silent(learning({ before: [bare, confirm] }), app);
  });
  it("where either of two recipes could be the page's", () =>
    silent(learning({ before: [bare, other] })));
  it("for an item that makes no code, on an authenticator app's page", () =>
    silent(learning({ handler: totpHandler, totp: false }), app));
  describe("beside a signed-in marker", () => {
    const marked = plain({ completion: [{ target: target("authenticated") }] });
    beforeEach(() => shows("/verify", [...codePage, "authenticated"]));

    it("on an authenticator app's page, whose start would be refused", () =>
      silent(learning({ before: [marked], handler: totpHandler }), app));
    it("nor where the recipes with the markers cannot be read", async () => {
      const run = learning({ before: [marked], handler: totpHandler });
      const rt = runtimes.at(-1)!;
      await run.announce();
      let reads = 0;
      const routes = run.h.recipes.routes.getMockImplementation()!;
      run.h.recipes.routes.mockImplementation(async (...args) => {
        // The first read finds the page's recipe.
        if ((reads += 1) > 1) throw new Error("synthetic");
        return routes(...args);
      });
      await run.field(app);
      await quiet();
      expect(run.judge).not.toHaveBeenCalled();
      expect(rt.confirmCodes.learning.size).toBe(0);
    });
    it("on a mailed code's page, which the rule for a page after a login takes", async () => {
      const run = learning({ before: [marked] });
      await run.opens();
      await vi.waitFor(() => expect(waitsOf(run.reports)).toContain("registered confirm-field"));
      expect(run.judge).not.toHaveBeenCalled();
    });
  });

  it("while the tab asks for the account", () => {
    fake.state.session["pateat.login-stopped-asks.v1"] = [{ tabId: 1, origin }];
    return silent(learning());
  });
  it("where the page shows a step a login starts at", () => {
    shows("/verify", [...codePage, "password"]);
    const run = learning();
    run.h.recipes.starts.mockResolvedValue([
      {
        path: "/verify",
        steps: [{ ...bare.steps[0]!, path: "/verify" }] as never,
      },
    ]);
    return silent(run);
  });

  it("for ten minutes after a login that started at a code page", async () => {
    await failedStart(start([withCode([sentHandler])]));
    for (const listener of fake.state.removed) listener(1);
    await vi.waitFor(() => expect(status()).toEqual([]));
    fake.state.tabUrls[2] = `${origin}/verify`;
    const run = learning({ stored: false });
    await run.opens(mailed, inTab(2, "second"));
    await quiet();
    expect(run.judge).not.toHaveBeenCalled();
    pass(11);
    await run.field(mailed, inTab(2, "second"));
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    run.answered();
    await vi.waitFor(() => expect(waitsOf(run.reports)).toContain("ended not-learned"));
  }, 20_000);

  it("where the recipe cannot be read", async () => {
    const run = learning();
    await run.announce();
    run.h.recipes.recipe.mockRejectedValue(new Error("synthetic"));
    await run.field();
    await quiet();
    expect(run.judge).not.toHaveBeenCalled();
    expect(run.waits.registerCodeWait).not.toHaveBeenCalled();
  });
  it("where the person picks the account every time", async () => {
    const run = learning();
    const rt = runtimes.at(-1)!;
    vi.spyOn(rt.accountPicks, "asksEveryTime").mockResolvedValue(true);
    await silent(run);
  });
  it("where the person left the page before the wait was registered", async () => {
    const run = learning();
    const { registerCodeWait } = run.waits;
    const registers = registerCodeWait.getMockImplementation()!;
    registerCodeWait.mockImplementation(async (...args) => {
      const answer = await registers.apply(run.waits, args);
      shows("/home", ["authenticated"]);
      await run.announce(undefined, { documentId: "document-next", url: `${origin}/home` });
      return answer;
    });
    await run.opens();
    await vi.waitFor(() => expect(run.waits.removeCodeWait).toHaveBeenCalledOnce());
    await quiet();
    expect(run.judge).not.toHaveBeenCalled();
    expect(status()).toEqual([]);
  });

  it("where the wait cannot be registered", async () => {
    const run = learning();
    run.waits.registerCodeWait.mockResolvedValue({ kind: "failed", error: "unreachable" });
    await run.opens();
    await quiet();
    expect(run.judge).not.toHaveBeenCalled();
  });
});

describe("the recipe a page is learned for", () => {
  it("is the one with a step on the page's path", async () => {
    const here = plain({
      id: "synthetic-signin-2",
      steps: recipe.steps.map((step) => ({ ...step, path: "/verify" })),
    });
    const run = learning({ before: [bare, here], stored: false });
    run.h.recipes.starts.mockResolvedValue([]);
    await run.opens();
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    expect(run.judge.mock.calls[0]![0]).toBe("synthetic-signin-2");
    run.answered();
    await vi.waitFor(() => expect(waitsOf(run.reports)).toContain("ended not-learned"));
  }, 20_000);

  // OpenAI's `auth.openai.com` has a recipe for the address and one for the password (#1670).
  it("is the only one of several that types the account alone", async () => {
    const [fill] = recipe.steps;
    const address = plain({
      id: "synthetic-address",
      slots: ["username"],
      steps: [
        { ...fill, fields: [{ slot: "username", target: target("email") }] },
        { kind: "click", path: "/signin", target: target("next"), purpose: "advance" },
      ],
    });
    const run = learning({ before: [bare, address], stored: false });
    await run.opens();
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    expect(run.judge.mock.calls[0]![0]).toBe(address.id);
    run.answered();
    await vi.waitFor(() => expect(waitsOf(run.reports)).toContain("ended not-learned"));
    // Another recipe that does leaves the page to the person.
    const second = plain({ ...address, id: "synthetic-address-2" });
    const both = learning({ before: [bare, address, second] });
    await both.opens(mailed, inTab(2, "second"));
    await quiet();
    expect(both.judge).not.toHaveBeenCalled();
  }, 20_000);

  it("starts with the account of the login that just moved the tab here, of several", async () => {
    const candidates = [otherItemId, itemId].map((id) => ({
      itemId: id,
      matches: [{ uriIndex: 0, match: 0 as const }],
    }));
    const live = {
      otherUsername: true,
      uris: async () => ({ ok: true as const, data: uriMatch({ candidates }) }),
    };
    const settings = { siteDefaults: [] };
    const asks = learning({ live, settings });
    await asks.opens();
    await quiet();
    expect(asks.judge).not.toHaveBeenCalled();
    for (const listener of fake.state.removed) listener(1);
    const run = learning({ live, settings });
    runtimes.at(-1)!.movedAccounts.set(1, {
      attemptId: "synthetic-moved",
      origin,
      connectionId,
      itemId,
      at: Date.now() - 4000,
    });
    await run.opens();
    await vi.waitFor(() => expect(run.judge).toHaveBeenCalledOnce());
    expect(run.waits.registerCodeWait).toHaveBeenCalledOnce();
    run.answered();
    await settled({ state: "authenticated", account: { origin, connectionId, itemId } });
    expect(executed()).toEqual(["sent-code:482913", "click:confirm"]);
  }, 20_000);
});
