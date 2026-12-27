import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type { CodeWaitResult, CodeWaits } from "../../service/code-waits";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { target, recipe, harness, sender } = createRuntimeTestHarness(fake);

// The page that takes a one-time code but sends it only once its own button is pressed (ADR
// 0092 amendment of 2026-12-25), as SmartEX shows it after the password with 「SMS送信」 above
// its input (issue #2343): the button is pressed once, and the code is typed below it.
describe("the button that sends the code of its own page (ADR 0092)", () => {
  afterEach(() => {
    vi.useRealTimers();
    fake.state.openTabs = undefined;
    fake.state.destinations = new Set();
    fake.state.codeToSend = new Set();
    fake.state.awaitReply = undefined;
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });
  beforeEach(() => {
    vi.useFakeTimers();
    codePath = "/code";
    // A worker that starts again keeps the records of open tabs alone.
    fake.state.openTabs = [1];
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.onExecute = undefined;
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.unusable = new Set();
    fake.state.typedCode = new Set();
    fake.state.codeSent = new Set();
    // 「ワンタイムパスワードを送信します」 reads as a page whose code is on its way.
    fake.state.codeToSend = new Set(["code"]);
    fake.state.appCode = new Set();
    fake.state.destinations = new Set(["send"]);
    fake.state.signs = undefined;
    fake.state.disabled = new Set();
    fake.state.awaited = { ok: true };
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.extracted = {};
  });
  const { completion: _unlearned, ...unlearned } = recipe;
  const send = {
    kind: "code-destination" as const,
    path: "/code",
    field: target("code"),
    target: target("send"),
    channel: "sms" as const,
  };
  const sentCode = {
    kind: "sent-code" as const,
    path: "/code",
    field: target("code"),
    target: target("confirm"),
    channel: "sms" as const,
  };
  const railway = parseLoginRecipe({
    ...unlearned,
    completion: [{ target: target("logout") }],
    handlers: [sentCode, send],
  });
  type Step = { kind: string; target?: { value: string } };
  const clicks = () =>
    fake.state.messages.flatMap((entry) => {
      if (entry.type !== "login.execute") return [];
      const { step } = (entry as unknown as { operation: { step: Step } }).operation;
      return step.kind === "click" ? [step.target!.value] : [];
    });
  const show = (path: string, present: string[]) => {
    fake.state.observedPath = path;
    fake.state.pageUrl = `https://login.example${path}`;
    fake.state.present = new Set(present);
  };
  let codePath = "/code";
  const codePage = () => show(codePath, ["code", "send", "confirm"]);
  /** A fake paired service; each wait brings its code once `bring` is called. */
  function service() {
    let bring!: (result: CodeWaitResult) => void;
    const brought = new Promise<CodeWaitResult>((resolve) => {
      bring = resolve;
    });
    const clicksAtRegister: string[][] = [];
    const waits = {
      registerCodeWait: vi.fn<CodeWaits["registerCodeWait"]>(async ({ channel }) => {
        clicksAtRegister.push(clicks());
        return {
          kind: "registered",
          handle: {
            id: `synthetic-wait-${clicksAtRegister.length}`,
            expires: Date.now() + 10 * 60_000,
            site: "login.example",
            channel,
            kind: "code",
          },
        };
      }),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>(async () => brought),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => false),
      removeLeftoverCodeWaits: vi.fn<CodeWaits["removeLeftoverCodeWaits"]>(async () => []),
    };
    const code = () =>
      bring({
        kind: "code",
        value: "482913",
        recipient: "+81900000000",
        sender: "RAILWAY",
        channel: "sms",
        via: "site",
      });
    return { waits, clicksAtRegister, code };
  }
  const status = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as { state: string }[] | undefined)?.[0];
  /** Lets fake time pass until `when`, or fails. */
  const until = async (when: () => boolean) => {
    for (let spent = 0; !when() && spent < 60_000; spent += 100)
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    expect(when()).toBe(true);
  };
  const inState = (state: string) => until(() => status()?.state === state);

  /** Starts a login whose password leads to the code page; `onSend` is what its button does. */
  async function begin(
    waits: CodeWaits | undefined,
    {
      onSend,
      learned = railway,
      judge,
    }: {
      onSend?: () => void;
      learned?: typeof railway;
      judge?: LoginGeneration["judge"];
    } = {},
  ) {
    const report = vi.fn<(report: LoginReport) => void>();
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: Step };
      if (step.kind !== "click") return;
      if (step.target!.value === "login") codePage();
      if (step.target!.value === "send") onSend?.();
      if (step.target!.value === "confirm") show("/home", ["logout"]);
    };
    const h = harness(
      {},
      {
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
        report,
        ...(waits ? { codeWaits: waits } : {}),
        ...(judge
          ? {
              generation: {
                available: vi.fn<LoginGeneration["available"]>(async () => true),
                generate: vi.fn<LoginGeneration["generate"]>(),
                generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
                judge: vi.fn(judge),
                slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
              },
            }
          : {}),
      },
    );
    h.recipes.recipe.mockResolvedValue(learned);
    expect(await h.hello()).toEqual({ ok: true });
    const handlers = () =>
      report.mock.calls.flatMap(([value]) =>
        value.type === "handler" ? [[value.kind, value.outcome]] : [],
      );
    return { h, handlers, report };
  }
  const sentThenTyped = [
    ["code-destination", "entered"],
    ["sent-code", "entered"],
  ];

  it("presses it once and types the code beside it, though the button stays", async () => {
    const { waits, clicksAtRegister, code } = service();
    const { handlers } = await begin(waits);
    await until(() => waits.awaitCodeWait.mock.calls.length > 0);
    expect(clicks()).toEqual(["login", "send"]);
    code();
    await inState("authenticated");
    expect(clicks()).toEqual(["login", "send", "confirm"]);
    expect(handlers()).toEqual(sentThenTyped);
    // The wait since the password is replaced just before the press, so an earlier code is not
    // typed.
    expect(clicksAtRegister).toEqual([[], ["login"]]);
    expect(waits.removeCodeWait).toHaveBeenCalledOnce();
    expect(waits.awaitCodeWait.mock.calls.map(([handle]) => handle.id)).toEqual([
      "synthetic-wait-2",
    ]);
  });

  it("types it in the new document its press loads", async () => {
    const { waits, code } = service();
    const { h, handlers } = await begin(waits, {
      // The form is posted to its own path before the press is answered.
      onSend: () => {
        fake.state.gone = new Set(["document"]);
        throw new Error("The page was replaced.");
      },
    });
    await until(() => clicks().includes("send"));
    fake.state.gone = new Set();
    await h.hello({ documentId: "posted" }, false);
    await until(() => waits.awaitCodeWait.mock.calls.length > 0);
    code();
    await inState("authenticated");
    expect(clicks()).toEqual(["login", "send", "confirm"]);
    expect(handlers()).toEqual(sentThenTyped);
  });

  it("types it in a new document that comes while the code is awaited", async () => {
    const { waits, code } = service();
    const { h, report } = await begin(waits);
    await until(() => waits.awaitCodeWait.mock.calls.length > 0);
    await h.hello({ documentId: "posted" }, false);
    await vi.advanceTimersByTimeAsync(5_000);
    code();
    await inState("authenticated");
    expect(clicks()).toEqual(["login", "send", "confirm"]);
    // Before the password either may come; the press asks for one by SMS.
    expect(waits.registerCodeWait.mock.calls.map(([{ channel }]) => channel)).toEqual([
      "any",
      "sms",
    ]);
    expect(report).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "attempt", reason: "code-page-left" }),
    );
  });

  it("presses nothing in the login that starts again after the page was left", async () => {
    const { waits } = service();
    const { h, handlers, report } = await begin(waits);
    await until(() => waits.awaitCodeWait.mock.calls.length > 0);
    // The person goes back to the sign-in form.
    show("/signin", ["password", "login"]);
    await h.hello({ documentId: "back" }, false);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ type: "attempt", reason: "code-page-left" }),
    );
    expect(await h.hello({ documentId: "back" })).toEqual({ ok: true });
    await until(() => handlers().length === 3);
    await vi.advanceTimersByTimeAsync(130_000);
    expect(status()).toMatchObject({ restarted: true });
    expect(handlers().at(-1)).toEqual(["code-destination", "code-used"]);
    expect(clicks()).toEqual(["login", "send", "login"]);
  });

  it("leaves a page on the same path without the code's input as one that was left", async () => {
    const { waits } = service();
    const { h, report } = await begin(waits);
    await until(() => waits.awaitCodeWait.mock.calls.length > 0);
    fake.state.awaited = { ok: false, reason: "timeout", miss: "missing" };
    await h.hello({ documentId: "expired" }, false);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ type: "attempt", reason: "code-page-left" }),
    );
    expect(clicks()).toEqual(["login", "send"]);
  });

  it("types a code the page says it sent already, without the press", async () => {
    fake.state.codeSent = new Set(["code"]);
    fake.state.destinations = new Set();
    const { waits, code } = service();
    const { handlers } = await begin(waits);
    code();
    await inState("authenticated");
    expect(clicks()).toEqual(["login", "confirm"]);
    expect(handlers()).toEqual([["sent-code", "entered"]]);
    expect(waits.registerCodeWait).toHaveBeenCalledOnce();
  });

  it("neither presses nor waits on a page whose button it may not press", async () => {
    fake.state.destinations = new Set();
    const { waits } = service();
    await begin(waits);
    await vi.advanceTimersByTimeAsync(130_000);
    expect(clicks()).toEqual(["login"]);
    expect(waits.awaitCodeWait).not.toHaveBeenCalled();
  });

  it("presses nothing without the button that submits the code", async () => {
    const { waits } = service();
    const { report } = await begin(waits);
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: Step };
      if (step.kind === "click") show("/code", ["code", "send"]);
    };
    await vi.advanceTimersByTimeAsync(130_000);
    expect(clicks()).toEqual(["login"]);
    expect(report).not.toHaveBeenCalledWith(expect.objectContaining({ outcome: "entered" }));
  });

  it("presses nothing without a wait for the code", async () => {
    const { handlers } = await begin(undefined);
    await vi.advanceTimersByTimeAsync(130_000);
    expect(handlers()).toEqual([["code-destination", "no-code-wait"]]);
    expect(clicks()).toEqual(["login"]);
  });

  it("presses nothing once the person stopped the wait, though the button was ready", async () => {
    const { waits } = service();
    const { h, handlers } = await begin(waits);
    const stop = { version: 1, type: "login.code-wait.stop", tabId: 1 };
    const popup = {
      id: "synthetic-extension",
      url: "chrome-extension://synthetic-extension/popup.html",
    };
    let stopped: Promise<unknown> | undefined;
    fake.state.awaitReply = (readiness) => {
      if ((readiness as { require?: string }).require === "own-code-destination")
        stopped = h.login.handle(stop, popup);
      return { ok: true };
    };
    await until(() => stopped !== undefined);
    expect(await stopped).toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(130_000);
    expect(handlers()).toEqual([["code-destination", "entered"]]);
    expect(clicks()).toEqual(["login"]);
  });

  it("asks for no second code when the site shows the page again after it", async () => {
    const { waits, code } = service();
    await begin(waits);
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: Step };
      if (step.kind === "click") codePage();
    };
    code();
    await until(() => clicks().includes("confirm"));
    await vi.advanceTimersByTimeAsync(130_000);
    expect(clicks()).toEqual(["login", "send", "confirm"]);
    expect(status()).not.toMatchObject({ state: "authenticated" });
  });

  it("asks for no other code after the site refused one it sent by itself", async () => {
    fake.state.codeSent = new Set(["code"]);
    fake.state.destinations = new Set();
    const { waits, code } = service();
    const { h, handlers } = await begin(waits);
    await until(() => waits.awaitCodeWait.mock.calls.length > 0);
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: Step };
      if (step.kind === "click") posted();
    };
    code();
    await until(() => clicks().includes("confirm"));
    // The document its submission loads has the button that sends one.
    fake.state.gone = new Set();
    fake.state.codeSent = new Set();
    fake.state.destinations = new Set(["send"]);
    codePage();
    await h.hello({ documentId: "posted" }, false);
    await vi.advanceTimersByTimeAsync(130_000);
    expect(clicks()).toEqual(["login", "confirm"]);
    expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    expect(handlers()).not.toContainEqual(["code-destination", "entered"]);
  });

  it("presses nothing in a worker that restarted since the press", async () => {
    const { waits } = service();
    await begin(waits);
    await until(() => waits.awaitCodeWait.mock.calls.length > 0);
    const again = harness(
      {},
      {
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
        codeWaits: waits,
      },
    );
    again.recipes.recipe.mockResolvedValue(railway);
    await again.hello({ documentId: "posted" }, false);
    await vi.advanceTimersByTimeAsync(130_000);
    expect(clicks()).toEqual(["login", "send"]);
  });

  /** The code's document answers a wait for its input once `shows` says it does. */
  const shownOnce = (shows: () => boolean) => {
    const asked: unknown[] = [];
    fake.state.awaitReply = (readiness) => {
      if ((readiness as { require?: string }).require !== "chosen-code") return undefined;
      asked.push(readiness);
      return new Promise((resolve) => {
        const end = Date.now() + 3_000;
        const look = () => {
          if (shows()) resolve({ ok: true });
          else if (Date.now() >= end)
            resolve({ ok: false, reason: "timeout", miss: "not-writable" });
          else setTimeout(look, 100);
        };
        look();
      });
    };
    return asked;
  };
  function posted(): never {
    fake.state.gone = new Set(["document"]);
    throw new Error("The page was replaced.");
  }

  it.each<[string, () => void, () => void]>([
    [
      "takes no value yet",
      () => (fake.state.disabled = new Set(["code"])),
      () => (fake.state.disabled = new Set()),
    ],
    [
      "has no button to submit it yet",
      () => (fake.state.present = new Set(["code", "send"])),
      () => (fake.state.present = new Set(["code", "send", "confirm"])),
    ],
  ])("waits for the input of the document its press loads when it %s", async (_, hide, reveal) => {
    const { waits, code } = service();
    const { h, handlers } = await begin(waits, { onSend: posted });
    await until(() => clicks().includes("send"));
    fake.state.gone = new Set();
    hide();
    let shows = false;
    const asked = shownOnce(() => shows);
    await h.hello({ documentId: "posted" }, false);
    await until(() => asked.length === 1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(status()).not.toMatchObject({ state: "watching" });
    reveal();
    shows = true;
    await until(() => waits.awaitCodeWait.mock.calls.length > 0);
    code();
    await inState("authenticated");
    expect(clicks()).toEqual(["login", "send", "confirm"]);
    expect(handlers()).toEqual(sentThenTyped);
    expect(asked[0]).toEqual({
      path: "/code",
      require: "chosen-code",
      targets: [target("code")],
      button: target("confirm"),
    });
  });

  it("leaves that document to the person when its input stays disabled", async () => {
    const { waits } = service();
    const { h } = await begin(waits, { onSend: posted });
    await until(() => clicks().includes("send"));
    fake.state.gone = new Set();
    fake.state.disabled = new Set(["code"]);
    const asked = shownOnce(() => false);
    await h.hello({ documentId: "posted" }, false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(status()).not.toMatchObject({ state: "watching" });
    await inState("watching");
    expect(asked).toHaveLength(1);
    expect(clicks()).toEqual(["login", "send"]);
  });

  it("asks a document that may be the sign-in form again for its fields too", async () => {
    // The sign-in and the code's page share a path and the input's name.
    const shared = parseLoginRecipe({
      ...railway,
      handlers: [sentCode, send].map((handler) => ({ ...handler, path: "/signin" })),
    });
    codePath = "/signin";
    const { waits } = service();
    const { h, report } = await begin(waits, { learned: shared });
    await until(() => waits.awaitCodeWait.mock.calls.length > 0);
    const asked = shownOnce(() => false);
    show("/signin", ["password", "login"]);
    const back = h.hello({ documentId: "back" }, false);
    await until(() => asked.length > 0);
    await vi.advanceTimersByTimeAsync(5_000);
    await back;
    expect(asked[0]).toMatchObject({
      path: "/signin",
      button: target("confirm"),
      noSignIn: [target("password")],
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ type: "attempt", reason: "code-page-left" }),
    );
  });

  // The first login there: the person does not wait for the page to be judged.
  describe("once the person pressed it themselves", () => {
    const { handlers: _handlers, ...none } = railway;
    const first = parseLoginRecipe({ ...none, revision: 1 });
    const learned = parseLoginRecipe({ ...railway, revision: 2 });
    /** A first login whose code page is judged once `judged` is called. */
    async function judging(waits: CodeWaits | undefined) {
      let judged!: () => void;
      const judgement = new Promise<void>((resolve) => {
        judged = resolve;
      });
      fake.state.extracted = {
        "signed-in": {
          ok: true,
          observation: {
            version: 1,
            origin: "https://login.example",
            path: "/code",
            language: "ja",
            complete: true,
            headings: ["ワンタイムパスワード入力"],
            candidates: [
              { id: "c1", role: "button", target: target("send"), label: "SMS送信" },
              { id: "c2", role: "text", target: target("code"), label: "ワンタイムパスワード" },
              { id: "c3", role: "button", target: target("confirm"), label: "OK 次へ" },
            ],
          },
        },
      };
      fake.state.signs = () => ({
        password: false,
        code: true,
        captcha: false,
        invalid: false,
        alert: false,
        username: false,
      });
      const judge = vi.fn<LoginGeneration["judge"]>(async (...args) => {
        args[4]?.();
        await judgement;
        return { verdict: "challenge", recipe: learned };
      });
      const begun = await begin(waits, { learned: first, judge });
      await until(() => judge.mock.calls.length > 0);
      return { ...begun, judged };
    }
    const asked = (
      h: { login: { handle: (message: unknown, from: never) => unknown } },
      from: Record<string, unknown> = {},
    ) =>
      h.login.handle(
        { version: 1, type: "login.document.code-asked", token: "synthetic-token" },
        sender(from),
      );

    it("types the code they asked for, and asks for no other", async () => {
      const { waits, code } = service();
      const { h, handlers, judged } = await judging(waits);
      await asked(h);
      judged();
      code();
      await inState("authenticated");
      expect(clicks()).toEqual(["login", "confirm"]);
      expect(handlers()).toEqual([["sent-code", "entered"]]);
      expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    });

    it.each<[string, typeof railway]>([
      ["whose button Pateat may press", railway],
      [
        "whose button the recipe does not name",
        parseLoginRecipe({ ...none, handlers: [sentCode] }),
      ],
    ])("types the code in the document their press loads on a page %s", async (_, known) => {
      // The site says that it sent a code itself, which the login awaits when they press.
      fake.state.codeSent = new Set(["code"]);
      fake.state.destinations = new Set();
      const { waits, code } = service();
      const { h, report } = await begin(waits, { learned: known });
      await until(() => waits.awaitCodeWait.mock.calls.length > 0);
      await asked(h);
      fake.state.codeSent = new Set();
      fake.state.destinations = new Set(["send"]);
      await h.hello({ documentId: "posted" }, false);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(report).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "attempt", reason: "code-page-left" }),
      );
      code();
      await inState("authenticated");
      expect(clicks()).toEqual(["login", "confirm"]);
    });

    /**
     * A login that knows the page but may not press its button yet, as while the page shows
     * something in front, without a wait for a code; one asked for later is registered.
     */
    async function beforeThePress() {
      fake.state.destinations = new Set();
      const { waits } = service();
      waits.registerCodeWait.mockResolvedValueOnce({ kind: "failed", error: "network" } as never);
      const begun = await begin(waits);
      await until(() => status()?.state === "reconciling");
      await vi.advanceTimersByTimeAsync(500);
      return { ...begun, waits };
    }
    /** The document that takes the page's place, whose button Pateat may press. */
    const reloaded = async (h: {
      hello: (from: Record<string, unknown>, start: boolean) => Promise<unknown>;
    }) => {
      fake.state.destinations = new Set(["send"]);
      await h.hello({ documentId: "posted" }, false);
      await vi.advanceTimersByTimeAsync(130_000);
    };
    const startAgain = (waits: CodeWaits) => {
      const again = harness(
        {},
        {
          passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
          codeWaits: waits,
        },
      );
      again.recipes.recipe.mockResolvedValue(railway);
      return again;
    };

    it("would have pressed it in the document that takes the page's place", async () => {
      const { h } = await beforeThePress();
      await reloaded(h);
      expect(clicks()).toEqual(["login", "send"]);
    });

    it("presses nothing in the document their press loads, though no wait was there", async () => {
      const { h } = await beforeThePress();
      await asked(h);
      expect(status()).toMatchObject({ codeAsked: true });
      await reloaded(h);
      expect(status()).toMatchObject({ codeAsked: true });
      expect(clicks()).toEqual(["login"]);
    });

    it("presses nothing when they did while the document was admitted", async () => {
      const { h } = await beforeThePress();
      fake.state.destinations = new Set(["send"]);
      let admitting!: () => void;
      const admitted = new Promise<void>((resolve) => {
        admitting = resolve;
      });
      let reading = false;
      h.recipes.recipe.mockImplementationOnce(async () => {
        reading = true;
        await admitted;
        return railway;
      });
      const hello = h.hello({ documentId: "posted" }, false);
      await until(() => reading);
      await asked(h, { documentId: "posted" });
      admitting();
      await hello;
      await vi.advanceTimersByTimeAsync(130_000);
      expect(status()).toMatchObject({ codeAsked: true });
      expect(clicks()).toEqual(["login"]);
    });

    it("presses nothing in a worker that starts again after their press", async () => {
      const { h, waits } = await beforeThePress();
      await asked(h);
      await reloaded(startAgain(waits));
      expect(clicks()).toEqual(["login"]);
    });

    it("presses nothing when their press is what starts the worker again", async () => {
      const { waits } = await beforeThePress();
      const again = startAgain(waits);
      await asked(again);
      expect(status()).toMatchObject({ codeAsked: true });
      await reloaded(again);
      expect(clicks()).toEqual(["login"]);
    });

    it("leaves the page to them when they did while its own wait was registered", async () => {
      const { waits } = service();
      const { h } = await begin(waits);
      const register = waits.registerCodeWait.getMockImplementation()!;
      waits.registerCodeWait.mockImplementation(async (...args) => {
        if (clicks().length > 0) await asked(h);
        return register(...args);
      });
      await inState("blocked");
      expect(waits.registerCodeWait).toHaveBeenCalledTimes(2);
      expect(status()).toMatchObject({ outcome: "challenge", codeAsked: true });
      expect(clicks()).toEqual(["login"]);
    });

    it("presses nothing when they did just before the login's own press", async () => {
      const { waits } = service();
      const { h, handlers } = await begin(waits);
      let pressed: unknown;
      fake.state.awaitReply = (readiness) => {
        if ((readiness as { require?: string }).require !== "own-code-destination")
          return undefined;
        pressed = asked(h);
        return { ok: true };
      };
      await until(() => pressed !== undefined);
      await vi.advanceTimersByTimeAsync(130_000);
      expect(handlers()).toEqual([["code-destination", "entered"]]);
      expect(clicks()).toEqual(["login"]);
    });
  });
});
