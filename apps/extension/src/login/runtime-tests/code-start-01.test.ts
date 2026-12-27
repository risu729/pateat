import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import { manualOfferResponseSchema } from "../manual-wire";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { codeStartFixture } = await import("./code-start-fixture");
const {
  origin,
  connectionId,
  itemId,
  target,
  recipe,
  uriMatch,
  sentHandler,
  totpHandler,
  passkeyHandler,
  withCode,
  executes,
  executed,
  refusals,
  codePage,
  popup,
  shows,
  start,
  settled,
  inTab,
  failedStart,
  pass,
  status,
} = codeStartFixture(fake);

// A code page that opened directly, without a login step of Pateat before it, starts a
// login at its `sent-code` or `totp` handler (ADR 0049 amendment of 2026-12-24).

describe("a login that starts at a code handler (ADR 0049 amendment of 2026-12-24)", () => {
  it("registers its wait before anything is typed, then fills the mailed code and submits", async () => {
    const { handlerHello, waits, reports } = start([withCode([sentHandler])]);
    expect(await handlerHello()).toEqual({ ok: true });
    await settled({ state: "authenticated" });
    expect(waits.sentAtRegister).toEqual([[]]);
    // Its page does not say when it was requested.
    expect(waits.registerCodeWait.mock.calls[0]![0]).not.toHaveProperty("sentSince");
    expect(executed()).toEqual(["sent-code:482913", "click:confirm"]);
    expect(status()[0]).toMatchObject({
      route: "password",
      startHandler: 0,
      startStep: 2,
      stepCount: 4,
      submissions: 1,
    });
    expect(status()[0]).not.toHaveProperty("unconfirmed");
    expect(reports).toContainEqual(
      expect.objectContaining({ type: "start", startHandler: 0, startStep: 2 }),
    );
    expect(waits.ackCodeWait).toHaveBeenCalledOnce();
    // Nothing of the code reaches the log.
    expect(JSON.stringify(reports)).not.toContain("482913");
  }, 20_000);

  it("takes a code sent since its page was requested (ADR 0092 amendment of 2026-12-25)", async () => {
    fake.state.title = "One-time password";
    fake.state.titleAge = 4000;
    try {
      const { handlerHello, waits } = start([withCode([sentHandler])]);
      expect(await handlerHello()).toEqual({ ok: true });
      await settled({ state: "authenticated" });
      const { title, sentSince } = waits.registerCodeWait.mock.calls[0]![0];
      expect(title).toBe("One-time password");
      expect(sentSince).toBeLessThanOrEqual(Date.now() - 4000);
    } finally {
      fake.state.title = undefined;
      fake.state.titleAge = undefined;
    }
  }, 20_000);

  // ADR 0092 amendment of 2026-12-27: a site sent the code of one page by SMS at one login
  // and by email at the next.
  it.each([
    { said: "sms", came: "email", recipient: "person@example.com", from: "mailer.example" },
    { said: "email", came: "sms", recipient: "+810000000000", from: "SYNTHETIC" },
  ] as const)(
    "types a code that came by $came where the recipe says $said",
    async ({ said, came, recipient, from }) => {
      const { handlerHello, waits } = start([withCode([{ ...sentHandler, channel: said }])]);
      waits.awaitCodeWait.mockResolvedValue({
        kind: "code",
        value: "482913",
        recipient,
        sender: from,
        channel: came,
        via: "site",
      });
      expect(await handlerHello()).toEqual({ ok: true });
      await settled({ state: "authenticated", startHandler: 0 });
      expect(waits.registerCodeWait).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ channel: "any", kind: "code" }),
      );
      expect(executed()).toEqual(["sent-code:482913", "click:confirm"]);
      expect(waits.ackCodeWait).toHaveBeenCalledOnce();
    },
    20_000,
  );

  it("types the item's code at a totp handler, waiting for no mail", async () => {
    fake.state.codeSent = new Set();
    const { handlerHello, waits, reports } = start([withCode([totpHandler])]);
    expect(await handlerHello("totp")).toEqual({ ok: true });
    await settled({ state: "authenticated", startHandler: 0 });
    expect(executed()).toEqual(["totp:012345", "click:confirm"]);
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
    expect(reports).toContainEqual(
      expect.objectContaining({ type: "start", startHandler: 0, startStep: 2 }),
    );
    expect(JSON.stringify(reports)).not.toContain("012345");
  }, 20_000);

  it("submits with the fill alone at a handler without a button", async () => {
    const { target: _button, ...bare } = sentHandler;
    const { handlerHello } = start([withCode([bare])]);
    const typed = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      await typed(message, tabId);
      // The page submits the whole code by itself.
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["authenticated"]);
    };
    expect(await handlerHello()).toEqual({ ok: true });
    await settled({ state: "authenticated", stepCount: 3 });
    expect(executed()).toEqual(["sent-code:482913"]);
  }, 20_000);

  it.each([
    ["the same code handler", "email"],
    ["code handlers that differ only in the channel", "sms"],
  ])(
    "starts once where two recipes hold %s",
    async (_name, channel) => {
      const { handlerHello } = start([
        withCode([sentHandler]),
        withCode([{ ...sentHandler, channel }], { id: "synthetic-signin-2" }),
      ]);
      expect(await handlerHello()).toEqual({ ok: true });
      await settled({ state: "authenticated", recipeId: recipe.id });
      expect(executed()).toEqual(["sent-code:482913", "click:confirm"]);
    },
    20_000,
  );

  it("starts with the second of them when the first cannot run for the account", async () => {
    const slots = ["branch", "password"];
    const [fill] = recipe.steps as unknown as [{ fields: { slot: string; target: unknown }[] }];
    const first = withCode([sentHandler], {
      id: "synthetic-signin-2",
      slots,
      steps: [
        { ...fill, fields: [...fill.fields, { slot: "branch", target: target("branch") }] },
        recipe.steps[1],
      ],
    });
    const { handlerHello } = start([first, withCode([sentHandler])]);
    expect(await handlerHello()).toEqual({ ok: true });
    await settled({ state: "authenticated", recipeId: recipe.id });
  }, 20_000);

  it("starts at the handler of the kind the page announced", async () => {
    // One input for either code, as Luma's page: the page's words chose the kind.
    const { handlerHello } = start([withCode([totpHandler, sentHandler])]);
    expect(await handlerHello("sent-code")).toEqual({ ok: true });
    await settled({ state: "authenticated", startHandler: 1 });
    expect(executed()).toEqual(["sent-code:482913", "click:confirm"]);
  }, 20_000);

  it("sends the item's username with the code to compare, and no account switch", async () => {
    fake.state.executeReply = { ok: false, reason: "wrong-account" };
    const { handlerHello } = start([withCode([sentHandler], { accountSwitch: target("switch") })]);
    expect(await handlerHello()).toEqual({ ok: true });
    await settled({ state: "blocked", outcome: "wrong-account", submissions: 0 });
    expect(executes()).toHaveLength(1);
    expect(executes()[0]).toMatchObject({ account: { username: "person@example.com" } });
    expect(executes()[0]).not.toHaveProperty("accountSwitch");
    expect(executes()[0]).not.toHaveProperty("otherSwitch");
  }, 20_000);
});

describe("a code page that starts no login (ADR 0049 amendment of 2026-12-24)", () => {
  const nothing = (reports: LoginReport[], why: string) => {
    expect(executes()).toEqual([]);
    expect(status()).toEqual([]);
    expect(refusals(reports)).toContain(why);
  };

  it.each([
    ["sent-code", sentHandler],
    ["totp", totpHandler],
  ])("where a confirm recipe starts on the path, at %s", async (kind, handler) => {
    const { h, handlerHello, reports } = start([withCode([handler])]);
    const confirm = parseLoginRecipe({
      ...recipe,
      id: "synthetic-confirm",
      pageKind: "confirm",
      steps: recipe.steps.map((step) => ({ ...step, path: "/verify" })),
    });
    h.recipes.routes.mockResolvedValue([confirm]);
    await handlerHello(kind);
    nothing(reports, "not-started handler-confirm");
  });

  it("while a signed-in marker shows, at a totp handler", async () => {
    shows("/verify", [...codePage, "authenticated"]);
    const used = withCode([totpHandler]);
    const { h, handlerHello, reports } = start([used]);
    h.recipes.routes.mockResolvedValue([used]);
    await handlerHello("totp");
    nothing(reports, "not-started handler-signed-in");
  });

  it("where two recipes hold the same authenticator handler, whose codes may differ", async () => {
    const { handlerHello, reports } = start([
      withCode([totpHandler]),
      withCode([totpHandler], { id: "synthetic-signin-2" }),
    ]);
    await handlerHello("totp");
    nothing(reports, "not-started handler-ambiguous");
  });

  it("once the handler no longer shows", async () => {
    const { handlerHello, reports } = start([withCode([sentHandler])]);
    fake.state.present = new Set(["code"]);
    await handlerHello();
    nothing(reports, "not-started handler-missing");
  });

  it("where two recipes' code handlers show that differ", async () => {
    const { target: _button, ...buttonless } = sentHandler;
    const { handlerHello, reports } = start([
      withCode([sentHandler]),
      withCode([buttonless], { id: "synthetic-signin-2" }),
    ]);
    await handlerHello();
    nothing(reports, "not-started handler-ambiguous");
  });

  it("for an item that makes no code, at a totp handler", async () => {
    const { handlerHello, reports } = start([withCode([totpHandler])], {}, { totp: false });
    await handlerHello("totp");
    nothing(reports, "no-route handler-start:no-totp");
  });

  it("while the tab asks for the account, which would only fill the page", async () => {
    fake.state.session["pateat.login-stopped-asks.v1"] = [{ tabId: 1, origin }];
    const { handlerHello, reports } = start([withCode([sentHandler])]);
    await handlerHello();
    nothing(reports, "no-route handler-start:fill-only");
  });

  it("without the paired service that brings a mailed code", async () => {
    const { handlerHello, reports } = start([withCode([sentHandler])], { codeWaits: undefined });
    await handlerHello();
    nothing(reports, "no-route handler-start:no-code-waits");
  });
});

describe("the site's hold after a login that started at a code page (ADR 0049 of 2026-12-24)", () => {
  const used = withCode([sentHandler, totpHandler, passkeyHandler]);

  it.each(["sent-code", "totp"])(
    "starts no other login at a %s page in another tab",
    async (kind) => {
      const run = start([used]);
      await failedStart(run);
      pass(9);
      await run.handlerHello(kind, inTab(2, "second"));
      expect(executes()).toEqual([]);
      expect(refusals(run.reports)).toContain("not-started handler-held");
    },
    20_000,
  );

  it("starts none on the failed login's own tab either", async () => {
    const run = start([used]);
    await failedStart(run);
    const [record] = status();
    // Only a login that signed in lets go of its tab for a code page.
    expect(await run.handlerHello("sent-code", inTab(1, "second"))).toMatchObject({ ok: false });
    expect(executes()).toEqual([]);
    expect(status()).toMatchObject([{ id: record!["id"], outcome: "wrong-account" }]);
  }, 20_000);

  it("holds from the start of a login that still waits for its code", async () => {
    const run = start([used]);
    run.waits.awaitCodeWait.mockImplementation(() => new Promise(() => undefined));
    expect(await run.handlerHello("sent-code", inTab(1, "first"))).toEqual({ ok: true });
    await vi.waitFor(() => expect(run.waits.awaitCodeWait).toHaveBeenCalledOnce());
    await run.handlerHello("totp", inTab(2, "second"));
    expect(refusals(run.reports)).toContain("not-started handler-held");
    expect(executes()).toEqual([]);
  }, 20_000);

  it("ends 10 minutes after the login failed, not after it started", async () => {
    const run = start([used]);
    fake.state.onExecute = undefined;
    // No code comes for 8 minutes, and then the wait ends.
    run.waits.awaitCodeWait.mockImplementation(async () => {
      pass(8);
      return { status: "expired" };
    });
    expect(await run.handlerHello("sent-code", inTab(1, "first"))).toEqual({ ok: true });
    await settled({ state: "watching", outcome: "challenge" });
    // The tab closes, so its watched login itself holds no other tab.
    for (const listener of fake.state.removed) listener(1);
    await vi.waitFor(() => expect(status()).toEqual([]));
    pass(8);
    await run.handlerHello("totp", inTab(2, "second"));
    expect(refusals(run.reports)).toContain("not-started handler-held");
    expect(executes()).toEqual([]);
    pass(3);
    shows("/verify", codePage);
    expect(await run.handlerHello("totp", inTab(2, "third"))).toEqual({ ok: true });
    await settled({ state: "authenticated" });
  }, 20_000);

  it("holds on after a restart of the worker", async () => {
    await failedStart(start([used]));
    expect(fake.state.session["pateat.login-code-starts.v1"]).toEqual([
      expect.objectContaining({ site: "login.example", incognito: false }),
    ]);
    const restarted = start([used]);
    await restarted.handlerHello("sent-code", inTab(2, "second"));
    expect(executes()).toEqual([]);
    expect(refusals(restarted.reports)).toContain("not-started handler-held");
  }, 20_000);

  it("holds the site's other origins, and no other site", async () => {
    const run = start([used]);
    await failedStart(run);
    const from = (tabId: number, url: string) => {
      fake.state.tabUrls[tabId] = url;
      return { tab: { id: tabId, incognito: false, url }, documentId: `page-${tabId}`, url };
    };
    await run.handlerHello("sent-code", from(2, "https://id.login.example/verify"));
    expect(refusals(run.reports)).toEqual(["not-started handler-held"]);
    await run.handlerHello("sent-code", from(3, "https://other.example/verify"));
    expect(refusals(run.reports).slice(1)).not.toContain("not-started handler-held");
    expect(refusals(run.reports).length).toBeGreaterThan(1);
  }, 20_000);

  it.each([
    ["an incognito", false],
    ["a normal", true],
  ])(
    "leaves %s window's pages alone",
    async (_, first) => {
      const run = start([used]);
      await failedStart(run, "sent-code", first);
      if (!first) fake.state.incognito.add(2);
      expect(await run.handlerHello("sent-code", inTab(2, "second", !first))).toEqual({ ok: true });
      await vi.waitFor(() => expect(executed()).toEqual(["sent-code:482913", "click:confirm"]));
    },
    20_000,
  );

  it("lasts 10 minutes from the end of a login that signed in", async () => {
    const run = start([used]);
    const brings = run.waits.awaitCodeWait.getMockImplementation()!;
    // The code comes 8 minutes after the start.
    run.waits.awaitCodeWait.mockImplementation(async (...args) => {
      pass(8);
      return await brings(...args);
    });
    expect(await run.handlerHello("sent-code", inTab(1, "first"))).toEqual({ ok: true });
    await settled({ state: "authenticated" });
    run.waits.awaitCodeWait.mockImplementation(brings);
    shows("/verify", codePage);
    pass(9);
    await run.handlerHello("sent-code", inTab(2, "second"));
    expect(refusals(run.reports)).toContain("not-started handler-held");
    expect(executed()).toHaveLength(2);
    pass(2);
    expect(await run.handlerHello("sent-code", inTab(2, "third"))).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toHaveLength(4));
  }, 20_000);

  it("stops no login that starts at a passkey handler", async () => {
    const run = start([used]);
    await failedStart(run);
    shows("/verify", ["Verify"]);
    expect(await run.handlerHello("passkey", inTab(2, "second"))).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toEqual(["click:Verify"]));
  }, 20_000);

  it("stops no login that starts at the first step", async () => {
    const run = start([used]);
    await failedStart(run);
    shows("/signin", ["password", "login"]);
    expect(await run.h.hello(inTab(2, "second"))).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(executed()).toEqual(["password:synthetic-secret", "click:login"]),
    );
  }, 20_000);

  /** The person starts a login in the popup at tab 2's code page while the site is held. */
  async function askedWhileHeld() {
    const run = start([used], {
      uris: vi.fn(async (_connection: unknown, url: string) => ({
        ok: true as const,
        data: uriMatch({ targetOrigin: new URL(url).origin }),
      })) as never,
    });
    await failedStart(run);
    const ask = async () => {
      // The same page is refused by itself first, and then asked for.
      await run.handlerHello("sent-code", inTab(2, "second"));
      expect(refusals(run.reports)).toContain("not-started handler-held");
      const offered = v.parse(
        manualOfferResponseSchema,
        await run.h.login.handle({ version: 1, type: "login.manual.get", tabId: 2 }, popup),
      );
      if (!offered.ok) throw new Error("No page");
      const [page] = offered.targets;
      fake.state.onReconnect = () => run.handlerHello("sent-code", inTab(2, "second"));
      expect(
        await run.h.login.handle(
          {
            version: 1,
            type: "login.manual.start",
            requestId: "manual-request",
            document: page!.document,
            scope: page!.scope,
            connectionId,
            itemId,
          },
          popup,
        ),
      ).toMatchObject({ ok: true });
    };
    return { run, ask };
  }

  it("stops no login the person asked for in the popup", async () => {
    const { ask } = await askedWhileHeld();
    await ask();
    await vi.waitFor(() => expect(executed()).toEqual(["sent-code:482913", "click:confirm"]));
  }, 20_000);

  it("stays once a login the person asked for meanwhile ends before its code came", async () => {
    const { run, ask } = await askedWhileHeld();
    run.waits.awaitCodeWait.mockClear();
    run.waits.awaitCodeWait.mockImplementation(() => new Promise(() => undefined));
    await ask();
    await vi.waitFor(() => expect(run.waits.awaitCodeWait).toHaveBeenCalledOnce());
    await run.handlerHello("sent-code", inTab(2, "reloaded"));
    await run.handlerHello("sent-code", inTab(3, "third"));
    expect(run.waits.awaitCodeWait).toHaveBeenCalledOnce();
    expect(executes()).toEqual([]);
  }, 20_000);
});

describe("a code page after the tab's finished login (ADR 0049 amendment of 2026-12-24)", () => {
  const used = withCode([sentHandler, totpHandler, passkeyHandler]);

  /** An ordinary login of tab 1 that ended with `changes`, read by a restarted worker. */
  async function finished(changes: Record<string, unknown> = {}) {
    shows("/signin", ["password", "login"]);
    expect(await start([used]).h.hello(inTab(1, "signed-in"))).toEqual({ ok: true });
    await settled({ state: "authenticated" });
    const record = { ...status()[0]!, ...changes };
    fake.state.storage["pateat.login-attempts.v5"] = [record];
    fake.state.openTabs = [1];
    fake.state.messages = [];
    shows("/verify", codePage);
    return { run: start([used]), id: record["id" as keyof typeof record] };
  }

  it.each(["sent-code", "totp"])(
    "starts at its %s handler on another document",
    async (kind) => {
      const { run, id } = await finished();
      expect(await run.handlerHello(kind, inTab(1, "code-page"))).toEqual({ ok: true });
      await settled({ state: "authenticated", document: { documentId: "code-page" } });
      expect(status()[0]!["id"]).not.toBe(id);
      expect(executes()).toHaveLength(2);
    },
    20_000,
  );

  it.each<[string, Record<string, unknown>, string]>([
    ["the document it ended on", {}, "signed-in"],
    ["an unconfirmed completion", { unconfirmed: true }, "code-page"],
    [
      "a watched challenge",
      {
        state: "watching",
        outcome: "challenge",
        settled: true,
        watch: { documentId: "signed-in", since: Date.now() },
      },
      "code-page",
    ],
  ])(
    "starts nothing after %s",
    async (_, changes, documentId) => {
      const { run, id } = await finished(changes);
      expect(await run.handlerHello("sent-code", inTab(1, documentId))).toMatchObject({
        ok: false,
      });
      expect(await run.handlerHello("totp", inTab(1, documentId))).toMatchObject({ ok: false });
      expect(executes()).toEqual([]);
      // The record is still the tab's.
      expect(status()).toMatchObject([{ id, state: changes["state"] ?? "authenticated" }]);
    },
    20_000,
  );

  it("starts nothing while the tab holds a login it switched away from", async () => {
    const { run, id } = await finished({
      state: "blocked",
      outcome: "account-switched",
      changedAt: Date.now() - 6 * 60_000,
    });
    await run.handlerHello("sent-code", inTab(1, "code-page"));
    expect(executes()).toEqual([]);
    expect(refusals(run.reports)).toContain("not-started handler-recorded");
    expect(status()).toMatchObject([{ id, outcome: "account-switched" }]);
  }, 20_000);

  it("still starts at a passkey handler after an unconfirmed completion", async () => {
    const { run } = await finished({ unconfirmed: true });
    shows("/verify", ["Verify"]);
    expect(await run.handlerHello("passkey", inTab(1, "code-page"))).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toEqual(["click:Verify"]));
  }, 20_000);
});
