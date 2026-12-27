import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type {
  CodeWaitHandle,
  CodeWaitRegistration,
  CodeWaitResult,
  CodeWaits,
} from "../../service/code-waits";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, harness } = createRuntimeTestHarness(fake);

// A site whose recipe knows no code page yet (issue #2327): its code can come before the judge
// names the page, so the wait is registered beside the click that may lead there (ADR 0092
// amendment of 2026-12-25).
describe("the first code page of a site (ADR 0092)", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });
  beforeEach(() => {
    vi.useFakeTimers();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.unusable = new Set();
    fake.state.typedCode = new Set();
    fake.state.codeSent = new Set(["code"]);
    fake.state.appCode = new Set();
    fake.state.signs = undefined;
    fake.state.title = "Synthetic sign-in";
    fake.state.disabled = new Set();
    fake.state.awaited = { ok: true };
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.extracted = {};
  });
  const { completion: _unlearned, handlers: _handlers, ...bare } = recipe;
  const completion = [{ target: target("logout") }];
  // The markers of a login without a code are known; the code page is not.
  const before = parseLoginRecipe({ ...bare, completion, revision: 1 });
  const sentCode = {
    kind: "sent-code" as const,
    path: "/verify",
    field: target("code"),
    target: target("confirm"),
    channel: "sms" as const,
  };
  type Step = { kind: string; target?: { value: string } };
  const executed = () =>
    fake.state.messages.flatMap((entry) =>
      entry.type === "login.execute"
        ? [
            entry as unknown as {
              operation: { step: Step };
              values?: { slot: string; value: string }[];
            },
          ]
        : [],
    );
  const clicks = () =>
    executed().flatMap(({ operation: { step } }) =>
      step.kind === "click" ? [step.target!.value] : [],
    );
  const typedCodes = () =>
    executed().flatMap(({ values }) =>
      (values ?? []).flatMap(({ slot, value }) => (slot === "sent-code" ? [value] : [])),
    );
  const handle: CodeWaitHandle = {
    id: "synthetic-wait",
    expires: 0,
    site: "login.example",
    channel: "any",
    kind: "code",
  };
  const codeBy = (channel: "email" | "sms"): CodeWaitResult => ({
    kind: "code",
    value: "482913",
    recipient: channel === "sms" ? "+810000000000" : "person@example.com",
    sender: channel === "sms" ? "HOTEL" : "hotel.example",
    channel,
    via: "site",
  });
  function codeWaits(
    register: () => Promise<CodeWaitRegistration> = async () => ({
      kind: "registered",
      handle: { ...handle, expires: Date.now() + 10 * 60_000 },
    }),
    channel: "email" | "sms" = "sms",
  ) {
    const clicksAtRegister: string[][] = [];
    return {
      clicksAtRegister,
      registerCodeWait: vi.fn<CodeWaits["registerCodeWait"]>(async () => {
        clicksAtRegister.push(clicks());
        return register();
      }),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>(async () => codeBy(channel)),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => false),
      removeLeftoverCodeWaits: vi.fn<CodeWaits["removeLeftoverCodeWaits"]>(async () => []),
    };
  }
  const codePage = {
    version: 1,
    origin,
    path: "/verify",
    language: "ja",
    complete: true,
    headings: ["SMS認証"],
    candidates: [
      {
        id: "c1",
        role: "text",
        target: target("code"),
        label: "認証コード",
        autocomplete: "one-time-code",
      },
      { id: "c2", role: "button", target: target("confirm"), label: "認証" },
    ],
  };
  const signs = (code: boolean) => () => ({
    password: false,
    code,
    captcha: false,
    invalid: false,
    alert: false,
    username: false,
  });
  const pageAt = (path: string, present: string[]) => {
    fake.state.observedPath = path;
    fake.state.present = new Set(present);
    fake.state.pageUrl = `https://login.example${path}`;
  };
  const home = () => {
    pageAt("/home", ["logout"]);
    fake.state.signs = signs(false);
    fake.state.extracted = {
      "signed-in": {
        ok: true,
        observation: {
          ...codePage,
          path: "/home",
          headings: [],
          candidates: [{ id: "c1", role: "button", target: target("logout"), label: "ログアウト" }],
        },
      },
    };
  };
  const verify = () => {
    pageAt("/verify", ["code", "confirm"]);
    fake.state.signs = signs(true);
    fake.state.extracted = { "signed-in": { ok: true, observation: codePage } };
  };
  const popup = {
    id: "synthetic-extension",
    url: "chrome-extension://synthetic-extension/popup.html",
  };

  /** A login of the site, whose last click leads to `next`; the judge learns the code page. */
  function login(
    waits: CodeWaits | undefined,
    next: () => void,
    known = before,
    learned: object = sentCode,
  ) {
    const report = vi.fn<(report: LoginReport) => void>();
    const judge = vi.fn<LoginGeneration["judge"]>(async (...args) => {
      args[4]?.();
      return {
        verdict: "challenge",
        recipe: parseLoginRecipe({ ...known, handlers: [learned], revision: 2 }),
      };
    });
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: Step };
      if (step.kind !== "click") return;
      if (step.target!.value === "confirm") home();
      else next();
    };
    const h = harness(
      {},
      {
        username: known.slots.includes("username"),
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
        report,
        ...(waits ? { codeWaits: waits } : {}),
        generation: {
          available: vi.fn<LoginGeneration["available"]>(async () => true),
          generate: vi.fn<LoginGeneration["generate"]>(),
          generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
          judge,
          slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
        },
      },
    );
    h.recipes.recipe.mockResolvedValue(known);
    const state = () =>
      (fake.state.storage["pateat.login-attempts.v5"] as { state: string }[] | undefined)?.[0]
        ?.state;
    const until = async (check: () => boolean) => {
      for (let spent = 0; !check() && spent < 200_000; spent += 100)
        // eslint-disable-next-line no-await-in-loop
        await vi.advanceTimersByTimeAsync(100);
    };
    const reach = async (wanted: string) => {
      await until(() => state() === wanted);
      expect(state()).toBe(wanted);
    };
    const waitReports = () =>
      report.mock.calls.flatMap(([value]) =>
        value.type === "code-wait" ? [[value.outcome, value.reason]] : [],
      );
    const shown = async () =>
      (
        (await h.login.handle({ version: 1, type: "login.status.get", tabId: 1 }, popup)) as {
          codeWait?: unknown;
        }
      ).codeWait;
    return { h, judge, state, until, reach, waitReports, shown };
  }

  it("types a code that came before the judge named the page", async () => {
    const waits = codeWaits();
    const run = login(waits, verify);
    expect(await run.h.hello()).toEqual({ ok: true });
    await run.reach("authenticated");
    expect(run.judge).toHaveBeenCalled();
    // One wait, asked for no later than the click that made the site send the code.
    expect(waits.clicksAtRegister).toEqual([[]]);
    expect(waits.registerCodeWait).toHaveBeenCalledWith(
      expect.objectContaining({
        origin,
        title: "Synthetic sign-in",
        channel: "any",
        kind: "code",
      }),
    );
    expect(typedCodes()).toEqual(["482913"]);
    expect(clicks()).toEqual(["login", "confirm"]);
    expect(waits.ackCodeWait).toHaveBeenCalledOnce();
    expect(run.waitReports()).toEqual([
      ["registered", "first"],
      ["arrived", "recipient-unknown"],
    ]);
  });

  // ChatGPT mails a code after "Continue" below the address (issue #1670).
  const onlyAddress = (parts: object = {}) =>
    parseLoginRecipe({
      ...before,
      slots: ["username"],
      steps: [
        {
          kind: "fill",
          path: "/signin",
          fields: [{ slot: "username", target: target("username") }],
          effect: "prepare",
        },
        { kind: "click", path: "/signin", target: target("login"), purpose: "advance" },
      ],
      ...parts,
    });

  it("does so after a click that only goes on", async () => {
    fake.state.present = new Set(["username", "login"]);
    const waits = codeWaits();
    const run = login(waits, verify, onlyAddress());
    expect(await run.h.hello()).toEqual({ ok: true });
    await run.reach("authenticated");
    expect(waits.clicksAtRegister).toEqual([[]]);
    expect(typedCodes()).toEqual(["482913"]);
    expect(run.waitReports()[0]).toEqual(["registered", "first"]);
  });

  describe("where the recipe expects the password's page after the address", () => {
    const password = {
      slots: ["username", "password"],
      steps: [
        ...onlyAddress().steps,
        {
          kind: "fill",
          path: "/password",
          fields: [{ slot: "password", target: target("password") }],
          effect: "prepare",
        },
        { kind: "click", path: "/password", target: target("send"), purpose: "submit" },
      ],
      maxSubmissions: 2,
    };
    const passwordPage = () => pageAt("/password", ["password", "send"]);
    const afterAddress = (then: () => void) => () =>
      clicks().includes("send") ? then() : passwordPage();
    beforeEach(() => {
      fake.state.present = new Set(["username", "login"]);
    });

    /** Each wait of its own, as the service gives them, with what it was asked for. */
    const numbered = () => {
      let count = 0;
      const waits = codeWaits(async () => ({
        kind: "registered",
        handle: { ...handle, id: `wait-${++count}`, expires: Date.now() + 600_000 },
      }));
      const channels = () => waits.registerCodeWait.mock.calls.map(([asked]) => asked.channel);
      const removed = () => waits.removeCodeWait.mock.calls.map(([gone]) => gone.id);
      return { waits, channels, removed };
    };
    const known = () => onlyAddress({ ...password, handlers: [sentCode] });

    it.each([
      ["knows no code page", () => onlyAddress(password)],
      ["knows the code page", known],
    ])("types a code asked for right after the address, and %s", async (_name, of) => {
      const { waits, channels } = numbered();
      const run = login(waits, verify, of());
      expect(await run.h.hello()).toEqual({ ok: true });
      await run.reach("authenticated");
      expect(waits.clicksAtRegister).toEqual([[]]);
      expect(channels()).toEqual(["any"]);
      expect(typedCodes()).toEqual(["482913"]);
      expect(clicks()).toEqual(["login", "confirm"]);
    });

    it.each([
      ["knows no code page", () => onlyAddress(password)],
      ["knows the code page", known],
    ])("waits anew from the password's click on, and %s", async (_name, of) => {
      const { waits, removed } = numbered();
      const run = login(waits, afterAddress(verify), of());
      expect(await run.h.hello()).toEqual({ ok: true });
      await run.reach("authenticated");
      expect(waits.clicksAtRegister).toEqual([[], ["login"]]);
      // The code typed is the second wait's: the first was given up at that click.
      expect(removed()).toEqual(["wait-1"]);
      expect(waits.awaitCodeWait.mock.calls.map(([wait]) => wait.id)).toEqual(["wait-2"]);
      expect(typedCodes()).toEqual(["482913"]);
      expect(clicks()).toEqual(["login", "send", "confirm"]);
    });

    it("does not hold the password's click for the address's registration", async () => {
      const never = Promise.withResolvers<CodeWaitRegistration>();
      let asked = 0;
      const waits = codeWaits(async () =>
        asked++
          ? { kind: "registered", handle: { ...handle, expires: Date.now() + 600_000 } }
          : never.promise,
      );
      const run = login(waits, afterAddress(verify), known());
      expect(await run.h.hello()).toEqual({ ok: true });
      await run.reach("authenticated");
      expect(typedCodes()).toEqual(["482913"]);
      never.resolve({
        kind: "registered",
        handle: { ...handle, id: "late", expires: Date.now() + 600_000 },
      });
      await vi.waitFor(() =>
        expect(waits.removeCodeWait).toHaveBeenCalledWith(expect.objectContaining({ id: "late" })),
      );
    });
  });

  it("does so when the code page is a new document", async () => {
    const waits = codeWaits();
    const run = login(waits, verify);
    expect(await run.h.hello()).toEqual({ ok: true });
    await run.until(() => clicks().length > 0);
    await run.h.hello({ documentId: "verify" }, false);
    await run.reach("authenticated");
    expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    expect(typedCodes()).toEqual(["482913"]);
  });

  it("does not hold the click for the service, and the code page waits for its answer", async () => {
    const answer = Promise.withResolvers<CodeWaitRegistration>();
    const waits = codeWaits(() => answer.promise);
    const run = login(waits, verify);
    expect(await run.h.hello()).toEqual({ ok: true });
    await run.until(() => run.judge.mock.calls.length > 0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(clicks()).toEqual(["login"]);
    expect(typedCodes()).toEqual([]);
    answer.resolve({
      kind: "registered",
      handle: { ...handle, expires: Date.now() + 10 * 60_000 },
    });
    await run.reach("authenticated");
    expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    expect(typedCodes()).toEqual(["482913"]);
  });

  it("asks again on the code page when the first registration failed", async () => {
    let failed = false;
    const waits = codeWaits(async () => {
      if (failed)
        return {
          kind: "registered",
          handle: { ...handle, expires: Date.now() + 10 * 60_000 },
        };
      failed = true;
      return { kind: "failed", error: "unreachable" };
    });
    const run = login(waits, verify);
    expect(await run.h.hello()).toEqual({ ok: true });
    await run.reach("authenticated");
    expect(waits.registerCodeWait.mock.calls.map(([request]) => request.channel)).toEqual([
      "any",
      "any",
    ]);
    expect(typedCodes()).toEqual(["482913"]);
  });

  it("removes the wait, never shown, when the login meets no code page", async () => {
    const waits = codeWaits();
    const run = login(waits, home);
    const badges: unknown[] = [];
    const click = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      await click(message, tabId);
      badges.push(fake.state.badges[1], await run.shown());
    };
    expect(await run.h.hello()).toEqual({ ok: true });
    await run.reach("authenticated");
    expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    expect(waits.removeCodeWait).toHaveBeenCalledOnce();
    expect(waits.awaitCodeWait).not.toHaveBeenCalled();
    expect(badges.filter((entry) => JSON.stringify(entry)?.includes("✉"))).toEqual([]);
    expect(await run.shown()).toBeUndefined();
  });

  it("removes a wait the service gave only after the login ended", async () => {
    const answer = Promise.withResolvers<CodeWaitRegistration>();
    const waits = codeWaits(() => answer.promise);
    const run = login(waits, home);
    expect(await run.h.hello()).toEqual({ ok: true });
    await run.reach("authenticated");
    expect(waits.removeCodeWait).not.toHaveBeenCalled();
    answer.resolve({ kind: "registered", handle: { ...handle, expires: Date.now() + 600_000 } });
    await vi.waitFor(() => expect(waits.removeCodeWait).toHaveBeenCalledOnce());
    expect(run.waitReports()).toEqual([]);
  });

  // A site sent the code of one page by SMS at one login and by email 40 minutes later (ADR
  // 0092 amendment of 2026-12-27).
  it.each([
    { said: "sms", came: "email", when: "just learned" },
    { said: "sms", came: "email", when: "known" },
    { said: "email", came: "sms", when: "just learned" },
    { said: "email", came: "sms", when: "known" },
  ] as const)(
    "types a code that came by $came on a page $when whose recipe says $said",
    async ({ said, came, when }) => {
      const waits = codeWaits(undefined, came);
      const page = { ...sentCode, channel: said };
      const known = parseLoginRecipe({ ...before, handlers: [page] });
      const run = login(waits, verify, when === "known" ? known : before, page);
      expect(await run.h.hello()).toEqual({ ok: true });
      await run.reach("authenticated");
      expect(run.judge).toHaveBeenCalledTimes(when === "known" ? 0 : 1);
      expect(waits.registerCodeWait).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ channel: "any", kind: "code" }),
      );
      expect(typedCodes()).toEqual(["482913"]);
      expect(clicks()).toEqual(["login", "confirm"]);
      expect(waits.ackCodeWait).toHaveBeenCalledOnce();
    },
  );

  it("removes the wait when the login signs in on another origin of the site", async () => {
    const waits = codeWaits();
    const reply = Promise.withResolvers<void>();
    const run = login(waits, () => undefined);
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: Step };
      if (step.kind === "click") await reply.promise;
    };
    expect(await run.h.hello()).toEqual({ ok: true });
    await run.until(() => clicks().length > 0);
    await vi.advanceTimersByTimeAsync(100);
    expect(waits.removeCodeWait).not.toHaveBeenCalled();
    fake.state.pageUrl = "https://www.login.example/home";
    await run.h.hello({ documentId: "home", origin: "https://www.login.example" }, false);
    await run.until(() => run.state() === "authenticated" || run.state() === "blocked");
    reply.resolve();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(waits.removeCodeWait).toHaveBeenCalledOnce();
  });

  it("removes a wait whose tab closed during its registration, and tells of its code", async () => {
    const answer = Promise.withResolvers<CodeWaitRegistration>();
    const waits = codeWaits(() => answer.promise);
    waits.removeCodeWait.mockResolvedValue(true);
    const run = login(waits, verify);
    expect(await run.h.hello()).toEqual({ ok: true });
    await run.until(() => clicks().length > 0);
    for (const listener of fake.state.removed) listener(1);
    answer.resolve({ kind: "registered", handle: { ...handle, expires: Date.now() + 600_000 } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(waits.removeCodeWait).toHaveBeenCalledOnce();
    expect(typedCodes()).toEqual([]);
    expect(JSON.stringify(fake.state.session)).toContain('"site":"login.example"');
  });

  it("says nothing on a login without a paired service", async () => {
    const waits = codeWaits(async () => ({ kind: "unavailable", reason: "not-connected" }));
    const run = login(waits, home);
    expect(await run.h.hello()).toEqual({ ok: true });
    await run.reach("authenticated");
    expect(run.waitReports()).toEqual([]);
  });
});
