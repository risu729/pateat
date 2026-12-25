// Whose page and login a code after the login is: what a page changed between the code's
// arrival and its typing takes, a code sent again, a login of the site, a password filled on
// the same page, the account a page shows and the pages of a `sent-code` handler (ADR 0035
// amendment of 2026-12-25, ADR 0049).
import { describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginOperation } from "@pateat/contracts";
import type { CodeWaitRegistration, CodeWaitResult } from "../../service/code-waits";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { code, codeSentTo, confirmCodeFixture } = await import("./confirm-code-fixture");
const {
  origin,
  recipe,
  itemId,
  otherItemId,
  uriMatch,
  uris,
  harness,
  sender,
  target,
  cached,
  configure,
  executes,
  service,
  signedIn,
  page,
  status,
  fill,
  executed,
  typed,
  waitReports,
  waiting,
  holding,
  quiet,
} = confirmCodeFixture(fake);

type Setup = Awaited<ReturnType<typeof signedIn>>;
type H = Setup["h"];
const lastReport = (setup: Setup) => waitReports(setup.reports).at(-1);
const stays = `sent-code ${code}`;
/** The code the site sends again; a used one is blanked. */
const newer = "570364";
const resent = () => ({ ...codeSentTo("holder@mail.example"), value: newer });
/** The document asks whether it may type what `operation` brings. */
const authorize = (
  h: H,
  { attemptId, operationId }: LoginOperation,
  from: Record<string, unknown>,
) =>
  h.login.handle(
    {
      version: 1,
      type: "login.operation.authorize",
      token: "synthetic-token",
      attemptId,
      operationId,
    },
    sender({ url: fake.state.pageUrl, ...from }),
  );

describe("a page that changes between the code's arrival and its typing", () => {
  type Verify = ReturnType<typeof page>;
  it.each<{ name: string; change: (h: H, verify: Verify) => unknown }>([
    { name: "another document loads", change: (h) => page(h, "home", "/home").announce() },
    { name: "the page moves on in place", change: (_h, verify) => verify.show("/verify/done") },
    { name: "the person types", change: (_h, verify) => verify.typed() },
    {
      name: "the tab leaves the site",
      change: () => fake.emitUpdated(1, { url: "https://elsewhere.test/" }),
    },
  ])("types nothing once $name", async ({ change }) => {
    const setup = await signedIn();
    const verify = await waiting(setup);
    // The document types only what the worker allows as it is about to, as the content script.
    const allowed: unknown[] = [];
    fake.state.onExecute = async (message) => {
      const operation = message["operation"] as LoginOperation;
      allowed.push(await authorize(setup.h, operation, { documentId: "verify" }));
      if (allowed.at(-1) !== true) fake.state.executeReply = { ok: false, reason: "cancelled" };
    };
    // The code is compared with the item's username before it is typed.
    const username = Promise.withResolvers<string>();
    setup.h.fields.mockReturnValueOnce(username.promise);
    await setup.come();
    await vi.waitFor(() => expect(setup.h.fields).toHaveBeenCalledOnce());
    await change(setup.h, verify);
    username.resolve("holder@mail.example");
    await vi.waitFor(() => expect(lastReport(setup)).toMatch(/^ended (?!filled)/u));
    await quiet();
    expect(allowed).not.toContain(true);
    expect((await status(setup.h)).codeWait).toBeUndefined();
  });

  it("does not let a document type it once the tab shows another", async () => {
    const setup = await signedIn();
    await waiting(setup);
    const answers: unknown[] = [];
    fake.state.onExecute = async (message) => {
      const operation = message["operation"] as LoginOperation;
      await page(setup.h, "home", "/home").announce();
      answers.push(await authorize(setup.h, operation, { documentId: "verify" }));
      throw new Error("The document is gone");
    };
    await setup.come();
    await vi.waitFor(() => expect(lastReport(setup)).toMatch(/^ended (?!filled)/u));
    expect(answers).toEqual([false]);
    expect(await status(setup.h)).toHaveProperty("codeNotice");
  });

  it("does not let it type once the settings leave its code to the person", async () => {
    const setup = await signedIn();
    await waiting(setup);
    const answers: unknown[] = [];
    fake.state.onExecute = async (message) => {
      const operation = message["operation"] as LoginOperation;
      answers.push(await authorize(setup.h, operation, { documentId: "verify" }));
      setup.h.settings.settings.excludedSites = [
        { hostname: "login.example", includeSubdomains: false },
      ];
      setup.h.settings.revision += 1;
      answers.push(await authorize(setup.h, operation, { documentId: "verify" }));
    };
    await setup.come();
    await vi.waitFor(() => expect(answers).toEqual([true, false]));
  });

  it("counts a page that leaves by itself as the code goes in as filled", async () => {
    const setup = await signedIn();
    await waiting(setup);
    fake.state.onExecute = async (message) => {
      const operation = message["operation"] as LoginOperation;
      expect(await authorize(setup.h, operation, { documentId: "verify" })).toBe(true);
      await page(setup.h, "home", "/home").announce();
      throw new Error("The document is gone");
    };
    await setup.come();
    await vi.waitFor(() => expect(lastReport(setup)).toBe("ended filled"));
    expect(await status(setup.h)).not.toHaveProperty("codeNotice");
    expect(setup.waits.ackCodeWait).toHaveBeenCalledOnce();
  });

  it("holds the code once the page said that it may move money while it waited", async () => {
    const setup = await signedIn();
    const verify = await waiting(setup);
    expect((await status(setup.h)).codeWait).not.toHaveProperty("fill");
    await verify.field({ sent: true, money: true, other: true });
    await vi.waitFor(async () => expect((await status(setup.h)).codeWait?.fill).toBeDefined());
    await setup.come();
    await vi.waitFor(async () =>
      expect((await status(setup.h)).codeWait).toMatchObject({ fill: { arrived: true } }),
    );
    expect(typed()).toEqual([]);
    const { codeWait } = await status(setup.h);
    expect(await fill(setup.h, codeWait!.fill!.id)).toEqual({ ok: true, state: "filled" });
    expect(typed()).toMatchObject([{ values: [stays], asked: "person" }]);
  });

  it("takes the person's press for the path it was given on only", async () => {
    const setup = await signedIn();
    const pay = await waiting(setup, { sent: true, money: true, other: true }, "/transfer");
    const { id } = (await status(setup.h)).codeWait!.fill!;
    expect(await fill(setup.h, id)).toEqual({ ok: true, state: "waits" });
    // The page shows another transfer's field in place before the code comes.
    pay.show("/transfer/other");
    await pay.field({ sent: true, money: true, other: true });
    await vi.waitFor(async () => expect((await status(setup.h)).codeWait?.fill).toBeDefined());
    expect((await status(setup.h)).codeWait!.fill!.id).not.toBe(id);
    await setup.come();
    await vi.waitFor(async () =>
      expect((await status(setup.h)).codeWait).toMatchObject({ fill: { arrived: true } }),
    );
    expect(typed()).toEqual([]);
  });
});

describe("another field on the same page that may move money", () => {
  const next = { sent: true, money: true, other: true, target: target("code-next") };

  it("asks for the person's press again", async () => {
    const setup = await signedIn();
    const pay = await waiting(setup, { sent: true, money: true, other: true }, "/transfer");
    const { id } = (await status(setup.h)).codeWait!.fill!;
    expect(await fill(setup.h, id)).toEqual({ ok: true, state: "waits" });
    await pay.field(next);
    const again = (await status(setup.h)).codeWait!.fill!.id;
    expect(again).not.toBe(id);
    await setup.come();
    await vi.waitFor(async () =>
      expect((await status(setup.h)).codeWait).toMatchObject({ fill: { arrived: true } }),
    );
    expect(typed()).toEqual([]);
    expect(await fill(setup.h, id)).toEqual({ ok: false, reason: "no-code" });
    expect(await fill(setup.h, again)).toEqual({ ok: true, state: "filled" });
    expect(executed()).toMatchObject([
      { operation: { step: { fields: [{ target: next.target }] } } },
    ]);
  });

  it("takes no press whose code is about to be typed", async () => {
    const setup = await signedIn();
    const { pay, id } = await holding(setup);
    const username = Promise.withResolvers<string>();
    setup.h.fields.mockClear();
    setup.h.fields.mockReturnValueOnce(username.promise);
    const said = fill(setup.h, id);
    await vi.waitFor(() => expect(setup.h.fields).toHaveBeenCalledOnce());
    await pay.field(next);
    username.resolve("holder@mail.example");
    expect(await said).toEqual({ ok: false, reason: "no-code" });
    expect(typed()).toEqual([]);
    const { codeWait } = await status(setup.h);
    expect(codeWait).toMatchObject({ fill: { arrived: true } });
    expect(await fill(setup.h, codeWait!.fill!.id)).toEqual({ ok: true, state: "filled" });
  });
});

describe("a code after the login that is sent again", () => {
  it("types the new one, once the page emptied the field that holds the old one", async () => {
    const setup = await signedIn();
    const verify = await waiting(setup);
    await setup.come();
    await vi.waitFor(() => expect(lastReport(setup)).toBe("ended filled"));
    await verify.press();
    await vi.waitFor(() => expect(lastReport(setup)).toBe("registered confirm-press"));
    // The page still shows the old code, so it reports no empty field and nothing is typed.
    await quiet();
    expect((await status(setup.h)).codeWait).toBeUndefined();
    expect(typed()).toHaveLength(1);
    await verify.field();
    await setup.come(resent());
    await vi.waitFor(() =>
      expect(typed().map(({ values }) => values)).toEqual([[stays], [`sent-code ${newer}`]]),
    );
  });

  it("never types the code of the wait that the press replaced", async () => {
    const setup = await signedIn();
    const old = Promise.withResolvers<CodeWaitResult>();
    // The old code is on its way as the person presses again.
    setup.waits.awaitCodeWait.mockReturnValueOnce(old.promise);
    const verify = await waiting(setup);
    await verify.press();
    await verify.field();
    await vi.waitFor(() => expect(setup.waits.registerCodeWait).toHaveBeenCalledTimes(2));
    old.resolve(codeSentTo("holder@mail.example"));
    await quiet();
    expect(typed()).toEqual([]);
    await setup.come(resent());
    await vi.waitFor(() =>
      expect(typed().map(({ values }) => values)).toEqual([[`sent-code ${newer}`]]),
    );
  });

  it("keeps a code that came already, as the press replaces only an empty wait", async () => {
    const setup = await signedIn();
    const { pay, id } = await holding(setup);
    await pay.press();
    await quiet();
    expect(setup.waits.registerCodeWait).toHaveBeenCalledOnce();
    expect(await fill(setup.h, id)).toEqual({ ok: true, state: "filled" });
  });
});

describe("a login of the site and a wait for a code after the login", () => {
  /** A login of the site in tab 2, whose document starts it now. */
  const login = (h: H) => {
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.tabUrls[2] = `${origin}/signin`;
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    return h.hello({ tab: { id: 2, incognito: false }, documentId: "login-two" });
  };

  it("displaces a wait that the person does not see yet", async () => {
    const setup = await signedIn();
    const first = page(setup.h, "device", "/device");
    await first.announce();
    await first.press();
    await vi.waitFor(() => expect(lastReport(setup)).toBe("registered confirm-press"));
    expect(await login(setup.h)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(waitReports(setup.reports)).toContain("ended login"));
  });

  it("displaces one the service has not registered yet", async () => {
    const setup = await signedIn();
    const answer = Promise.withResolvers<CodeWaitRegistration>();
    setup.waits.registerCodeWait.mockReturnValueOnce(answer.promise);
    const first = page(setup.h, "device", "/device");
    await first.announce();
    const said = first.press();
    await vi.waitFor(() => expect(setup.waits.registerCodeWait).toHaveBeenCalledOnce());
    expect(await login(setup.h)).toMatchObject({ ok: true });
    const handle = {
      id: "synthetic-late",
      expires: Date.now() + 600_000,
      site: "login.example",
      channel: "any" as const,
      kind: "code" as const,
    };
    answer.resolve({ kind: "registered", handle });
    await said;
    await vi.waitFor(() =>
      expect(setup.waits.removeCodeWait.mock.calls.map(([removed]) => removed.id)).toContain(
        handle.id,
      ),
    );
    expect(waitReports(setup.reports)).not.toContain("registered confirm-press");
  });

  it("starts none beside the wait of a login that runs", async () => {
    const setup = await signedIn();
    const click = Promise.withResolvers<void>();
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as LoginOperation).step.kind === "click") await click.promise;
    };
    expect(await login(setup.h)).toMatchObject({ ok: true });
    // The login's own wait stands beside its last press.
    await vi.waitFor(() => expect(waitReports(setup.reports)).toEqual(["registered first"]));
    const verify = page(setup.h, "verify", "/verify");
    await verify.announce();
    await verify.press();
    await verify.field();
    await quiet();
    expect(waitReports(setup.reports)).toEqual(["registered first"]);
    expect(setup.waits.registerCodeWait).toHaveBeenCalledOnce();
    click.resolve();
  });
});

describe("a password and a code that one page after the login asks for", () => {
  it("fills both at the same time, each by its own right", async () => {
    const setup = await signedIn();
    const { h } = setup;
    configure(h, cached());
    const confirm = page(h, "confirmation-document", "/confirm");
    fake.state.present = new Set(["password", "login"]);
    const both = Promise.withResolvers<void>();
    const running = new Map<string, unknown>();
    fake.state.onExecute = async (message) => {
      const operation = message["operation"] as LoginOperation;
      const kind = operation.attemptId.startsWith("confirm:code:") ? "code" : "password";
      running.set(kind, undefined);
      if (running.size === 2) both.resolve();
      await both.promise;
      running.set(kind, await authorize(h, operation, { documentId: "confirmation-document" }));
    };
    expect(await confirm.announce()).toMatchObject({ reason: "confirm-fill", codes: {} });
    await vi.waitFor(() => expect([...running.keys()]).toEqual(["password"]));
    await confirm.field();
    await setup.come();
    await vi.waitFor(() =>
      expect(Object.fromEntries(running)).toEqual({ password: true, code: true }),
    );
    await vi.waitFor(() => expect(lastReport(setup)).toBe("ended filled"));
    expect(executes()).toMatchObject([
      { operation: { step: { kind: "fill", effect: "prepare" } }, values: [{ slot: "password" }] },
      { operation: { step: { kind: "fill", effect: "prepare" } }, values: [{ slot: "sent-code" }] },
    ]);
    await vi.waitFor(async () => expect(await h.login.active()).toBe(false));
  });
});

describe("the account a page shows, in a tab without a login of the site", () => {
  /** Two accounts match the page, which shows the username `shown`, if any. */
  function open(shown: string | undefined) {
    const { waits, come } = service();
    const h = harness(
      {},
      {
        username: true,
        otherUsername: true,
        codeWaits: waits,
        uris: async (_connection, url) => ({
          ok: true as const,
          data: uriMatch({
            targetOrigin: new URL(url).origin,
            candidates: [itemId, otherItemId].map((id) => ({
              itemId: id,
              matches: [{ uriIndex: 0, match: 0 }],
            })),
          }),
        }),
      },
    );
    h.recipes.recipe.mockResolvedValue(undefined);
    h.fields.mockImplementation(async ({ account }) =>
      account.itemId === otherItemId ? "other@mail.example" : "holder@mail.example",
    );
    fake.state.signs = (message) => ({
      password: false,
      code: true,
      captcha: false,
      invalid: false,
      alert: false,
      username:
        shown !== undefined &&
        (message["account"] as { username?: string } | undefined)?.username === shown,
    });
    return { h, waits, come };
  }

  it("takes that account's code, without a signed-in marker", async () => {
    const { h, waits, come } = open("other@mail.example");
    await waiting({ h });
    expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    await come(codeSentTo("other@mail.example"));
    await vi.waitFor(() => expect(typed()).toMatchObject([{ values: [stays], asked: "auto" }]));
  });

  it("takes none that went to the other matching account", async () => {
    const { h, come } = open("other@mail.example");
    await waiting({ h });
    await come(codeSentTo("holder@mail.example"));
    await vi.waitFor(async () =>
      expect(await status(h)).toMatchObject({ codeNotice: { reason: "recipient-differs" } }),
    );
    expect(typed()).toEqual([]);
  });

  it("waits for nothing when it shows neither of two", async () => {
    const { h, waits } = open(undefined);
    const verify = page(h, "verify", "/verify");
    await verify.announce();
    await verify.field();
    await verify.press();
    await quiet();
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
  });

  it("takes the page's only account where a verification is known on the path", async () => {
    const { waits, come } = service();
    const h = harness({}, { username: true, codeWaits: waits, uris });
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.routes.mockResolvedValue([cached()]);
    h.fields.mockResolvedValue("holder@mail.example");
    fake.state.signs = {
      password: false,
      code: true,
      captcha: false,
      invalid: false,
      alert: false,
      username: false,
    };
    // Neither its username nor a signed-in marker shows.
    const other = page(h, "elsewhere", "/verify");
    await other.announce();
    await other.field();
    await quiet();
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
    await waiting({ h }, { sent: true }, "/confirm");
    await come();
    await vi.waitFor(() => expect(typed()).toMatchObject([{ path: "/confirm" }]));
  });
});

describe("a page of a sent-code handler that such a login refuses (ADR 0049)", () => {
  const handled = parseLoginRecipe({
    ...recipe,
    handlers: [
      {
        kind: "sent-code",
        path: "/verify",
        field: target("code"),
        target: target("confirm"),
        channel: "email",
      },
    ],
  });
  async function signedInWithHandler() {
    const setup = await signedIn();
    Object.assign(setup.h.recipes, {
      handlers: vi.fn(async (_origin: string, path: string) =>
        path === "/verify" ? [handled] : [],
      ),
    });
    return setup;
  }

  it("types the code by itself where the page names a change", async () => {
    const setup = await signedInWithHandler();
    await waiting(setup, { sent: true, other: true });
    await setup.come();
    await vi.waitFor(() => expect(typed()).toMatchObject([{ values: [stays], asked: "auto" }]));
  });

  it("keeps the code for the person's press where the page may move money", async () => {
    const setup = await signedInWithHandler();
    const { id } = await holding(setup);
    expect(typed()).toEqual([]);
    expect(await fill(setup.h, id)).toEqual({ ok: true, state: "filled" });
    expect(typed()).toMatchObject([{ values: [stays], asked: "person" }]);
  });

  it("serves the site's paths without a handler as any other", async () => {
    const setup = await signedInWithHandler();
    await waiting(setup, { sent: true }, "/device/code");
    await setup.come();
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
  });

  it("takes the page up once it comes to name a change", async () => {
    const setup = await signedInWithHandler();
    const verify = page(setup.h, "verify", "/verify");
    await verify.announce();
    await verify.field();
    await quiet();
    expect(setup.waits.registerCodeWait).not.toHaveBeenCalled();
    await verify.field({ sent: true, other: true });
    await setup.come();
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
  });
});

describe("a frame of a page after the login", () => {
  const inFrame = { frameId: 4, documentId: "synthetic-frame" };
  it("is told of no code, and starts no wait", async () => {
    const { h, waits } = await signedIn();
    const verify = page(h, "verify", "/verify");
    await verify.announce();
    const answer = await h.hello({ ...inFrame, url: `${origin}/verify` }, false);
    expect(answer).not.toHaveProperty("codes");
    await verify.press(undefined, inFrame);
    await verify.press(true, inFrame);
    await verify.field({ sent: true }, inFrame);
    await quiet();
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
  });

  it("neither ends nor replaces its page's wait", async () => {
    const setup = await signedIn();
    const verify = await waiting(setup);
    await setup.h.hello({ ...inFrame, url: `${origin}/verify` }, false);
    await verify.press(undefined, inFrame);
    for (const type of ["login.document.code-typed", "login.document.code-field"])
      // eslint-disable-next-line no-await-in-loop
      await setup.h.login.handle(
        {
          version: 1,
          type,
          token: "synthetic-token",
          ...(type === "login.document.code-field" ? { path: "/verify" } : {}),
        },
        sender({ ...inFrame, url: `${origin}/verify` }),
      );
    await quiet();
    expect(waitReports(setup.reports)).toEqual(["registered confirm-field"]);
    await setup.come();
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
  });
});
