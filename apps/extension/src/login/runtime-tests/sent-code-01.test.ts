import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe } from "@pateat/contracts";
import type { CodeWaitHandle, CodeWaitResult, CodeWaits } from "../../service/code-waits";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, sender, harness } = createRuntimeTestHarness(fake);

// The `sent-code` handler (ADR 0092, delivery 6): the login registers its wait before the
// click that leads to the code page, types the code the wait brings, and leaves the page
// to the person whenever it cannot.
describe("codes sent to the person (ADR 0092)", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.onExecute = undefined;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.unusable = new Set();
    fake.state.codeSent = new Set(["code"]);
    fake.state.appCode = new Set();
    fake.state.refusedCode = new Set();
    fake.state.signs = undefined;
    fake.state.unobservable = new Set();
    fake.state.disabled = new Set();
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.extracted = {};
  });
  const { completion: _unlearned, ...unlearned } = recipe;
  const home = [{ target: target("logout") }];
  const sentHandler = {
    kind: "sent-code" as const,
    path: "/verify",
    field: target("code"),
    target: target("confirm"),
    channel: "email" as const,
  };
  const sent = parseLoginRecipe({ ...unlearned, completion: home, handlers: [sentHandler] });
  const toCode = { path: "/verify", present: ["code", "confirm"] };
  const homePage = {
    ok: true,
    observation: {
      version: 1,
      origin,
      path: "/home",
      language: "en",
      complete: true,
      candidates: [{ id: "c1", role: "button", target: target("logout"), label: "Sign out" }],
    },
  };
  const toHome = { path: "/home", present: ["logout"], extracted: homePage };
  const noPasskey = vi.fn(async () => ({ passkey: false, discoverable: false }));
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const executed = () =>
    fake.state.messages
      .filter((entry) => entry.type === "login.execute")
      .map(
        (entry) =>
          (
            entry as unknown as {
              operation: { step: { kind: string; target?: { value: string } } };
            }
          ).operation.step,
      );
  const clicks = (value: string) =>
    executed().filter((step) => step.kind === "click" && step.target?.value === value).length;
  const onClick = (
    pages: Record<string, { path: string; present: string[]; extracted?: unknown }>,
  ) => {
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: { kind: string; target?: { value: string } } })
        .step;
      if (step.kind !== "click" || !step.target) return;
      const next = pages[step.target.value];
      if (!next) return;
      fake.state.observedPath = next.path;
      fake.state.present = new Set(next.present);
      if (next.extracted) fake.state.extracted = { "signed-in": next.extracted };
    };
  };
  const codeFills = (slot = "sent-code") =>
    fake.state.messages.flatMap((entry) =>
      entry.type === "login.execute"
        ? (entry.values ?? []).filter((value) => value.slot === slot)
        : [],
    );
  const watches = () =>
    fake.state.messages.filter((entry) => entry.type === "login.sent-code.watch");
  const waitReports = (report: ReturnType<typeof vi.fn<(report: LoginReport) => void>>) =>
    report.mock.calls.flatMap(([value]) => (value.type === "code-wait" ? [value.outcome] : []));
  const handlerReports = (report: ReturnType<typeof vi.fn<(report: LoginReport) => void>>) =>
    report.mock.calls.flatMap(([value]) =>
      value.type === "handler" ? [[value.handler, value.kind, value.outcome]] : [],
    );
  async function until(check: () => boolean, maxMs = 200_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  const settled = (state: string, outcome?: string) => () =>
    status()?.[0]?.["state"] === state &&
    (outcome === undefined || status()?.[0]?.["outcome"] === outcome);
  const code = (overrides: Partial<Extract<CodeWaitResult, { kind: "code" }>> = {}) =>
    ({
      kind: "code",
      value: "482913",
      recipient: "person@example.com",
      sender: "mailer.example",
      channel: "email",
      via: "site",
      ...overrides,
    }) as const;
  /**
   * A fake paired service: `answer` is what the held request brings, given its signal; by
   * default the code, at once.
   */
  function codeWaits(
    answer: (signal: AbortSignal | undefined) => Promise<CodeWaitResult> = async () => code(),
  ) {
    const handle: CodeWaitHandle = {
      id: "synthetic-wait",
      expires: Date.now() + 10 * 60_000,
      site: "login.example",
      channel: "email",
      kind: "code",
    };
    const waits = {
      // How many times the login button was clicked when the wait was registered.
      clicksAtRegister: [] as number[],
      registerCodeWait: vi.fn<CodeWaits["registerCodeWait"]>(async () => {
        waits.clicksAtRegister.push(clicks("login"));
        return { kind: "registered", handle };
      }),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>(async (_handle, options) =>
        answer(options?.signal),
      ),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => false),
      removeLeftoverCodeWaits: vi.fn<CodeWaits["removeLeftoverCodeWaits"]>(async () => []),
    };
    return { waits, handle };
  }
  const stopped = (signal: AbortSignal | undefined) =>
    new Promise<CodeWaitResult>((resolve) =>
      signal?.addEventListener("abort", () => resolve({ status: "stopped" }), { once: true }),
    );
  const learnedSenders = (h: ReturnType<typeof harness>) =>
    h.store.update.mock.calls.filter(([, cause]) => cause === "code-sender").length;

  it("registers the wait before the click that leads to the code page and types its code", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits, handle } = codeWaits();
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness({}, { passkeys: noPasskey, report, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 6_000,
    });
    expect(waits.clicksAtRegister).toEqual([0]);
    expect(waits.registerCodeWait).toHaveBeenCalledWith(
      expect.objectContaining({ origin, channel: "email", kind: "code" }),
    );
    expect(watches()).toMatchObject([{ path: "/verify", target: target("code") }]);
    expect(codeFills()).toEqual([{ slot: "sent-code", value: "482913", secret: "otp" }]);
    expect(clicks("confirm")).toBe(1);
    // Only the code's own button answers a dialog that asks whether to stay signed in.
    expect(
      fake.state.messages.flatMap((entry) => {
        const { operation, codeSubmit } = entry as unknown as {
          operation?: { step: { target?: { value: string } } };
          codeSubmit?: true;
        };
        return codeSubmit ? [operation?.step.target?.value] : [];
      }),
    ).toEqual(["confirm"]);
    expect(waits.ackCodeWait).toHaveBeenCalledWith(handle);
    expect(waits.removeCodeWait).not.toHaveBeenCalled();
    expect(learnedSenders(h)).toBe(0);
    expect(waitReports(report)).toEqual(["registered", "arrived"]);
    expect(handlerReports(report)).toEqual([[0, "sent-code", "entered"]]);
    // Nothing of the code, its sender or recipient reaches the log.
    const logged = JSON.stringify(report.mock.calls);
    for (const secret of ["482913", "mailer.example", "person@example.com"])
      expect(logged).not.toContain(secret);
  }, 10_000);

  it("has a frame wait for no dialog after its code's button", async () => {
    onClick({ login: toCode, confirm: toHome });
    const h = harness({}, { passkeys: noPasskey, codeWaits: codeWaits().waits });
    h.recipes.recipe.mockResolvedValue(sent);
    const top = "https://login.example/home";
    fake.state.tabUrls[1] = top;
    const frame = { frameId: 3, documentId: "frame-document", tab: { id: 1, url: top } };
    expect(await h.hello(frame)).toEqual({ ok: true });
    await vi.waitFor(() => expect(clicks("confirm")).toBe(1), { timeout: 6_000 });
    expect(fake.state.messages.some((entry) => "codeSubmit" in entry)).toBe(false);
  }, 10_000);

  it("does so before the click that only goes on, as with an address alone (#2292)", async () => {
    fake.state.present = new Set(["username", "login"]);
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits();
    const h = harness({}, { username: true, passkeys: noPasskey, codeWaits: waits });
    const button = { path: "/signin", target: target("login") };
    h.recipes.recipe.mockResolvedValue(
      parseLoginRecipe({
        ...unlearned,
        slots: ["username"],
        steps: [
          {
            kind: "fill",
            path: "/signin",
            fields: [{ slot: "username", target: target("username") }],
            effect: "prepare",
          },
          { kind: "click", ...button, purpose: "advance" },
        ],
        sent: button,
        completion: home,
        handlers: [sentHandler],
      }),
    );
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 6_000,
    });
    expect(waits.clicksAtRegister).toEqual([0]);
    expect(codeFills()).toEqual([{ slot: "sent-code", value: "482913", secret: "otp" }]);
  }, 10_000);

  it("still clicks when the service never answers the registration", async () => {
    vi.useFakeTimers();
    onClick({ login: toCode });
    const { waits } = codeWaits();
    waits.registerCodeWait.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ kind: "failed", error: "unreachable" }), 15_000),
        ),
    );
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => clicks("login") === 1);
    expect(waits.registerCodeWait).toHaveBeenCalled();
  });

  it("types a TOTP instead on the same input when the page does not say a code was sent", async () => {
    // Luma's page: one input for an authenticator code or an emailed one.
    const totpHandler = { ...sentHandler, kind: "totp" as const };
    const { channel: _channel, ...totp } = totpHandler;
    const both = parseLoginRecipe({
      ...unlearned,
      completion: home,
      handlers: [totp, sentHandler],
    });
    fake.state.codeSent = new Set();
    onClick({ login: toCode, confirm: toHome });
    const { waits, handle } = codeWaits();
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    const original = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const response = await original();
      if (response.ok)
        response.catalog.connections[0]!.items[0]!.fields.push({
          id: "login.totp-code",
          label: "Verification code",
          name: null,
          kind: "otp",
        } as never);
      return response;
    });
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.totp-code" ? "012345" : "synthetic-secret",
    );
    h.recipes.recipe.mockResolvedValue(both);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 6_000,
    });
    expect(codeFills("totp")).toEqual([{ slot: "totp", value: "012345", secret: "otp" }]);
    expect(codeFills()).toEqual([]);
    expect(waits.awaitCodeWait).not.toHaveBeenCalled();
    // The wait registered before the click is removed unused.
    expect(waits.removeCodeWait).toHaveBeenCalledWith(handle);
    expect(waits.ackCodeWait).not.toHaveBeenCalled();
  }, 10_000);

  // Vercel's one input takes the mailed code, then the authenticator app's, on one path (#2292).
  describe("an authenticator app's code asked for after the sent one, in the same input", () => {
    const { target: _button, ...typed } = sentHandler;
    const { channel: _channel, ...appHandler } = { ...typed, kind: "totp" as const };
    const recipeWith = (handlers: unknown[]) =>
      parseLoginRecipe({ ...unlearned, completion: home, handlers });
    /** The page after each code: the app's question, then the signed-in page. */
    const asksApp = (after = toHome) => {
      fake.state.onExecute = async (message) => {
        const { step } = message["operation"] as { step: { kind: string; path: string } };
        const slot = (message["values"] as { slot: string }[] | undefined)?.[0]?.slot;
        if (step.kind === "click") {
          fake.state.observedPath = toCode.path;
          fake.state.present = new Set(["code"]);
        } else if (slot === "sent-code") {
          fake.state.codeSent = new Set();
          fake.state.appCode = new Set(["code"]);
        } else if (slot === "totp") {
          fake.state.observedPath = after.path;
          fake.state.present = new Set(after.present);
          fake.state.extracted = { "signed-in": after.extracted };
        }
      };
    };
    const start = (known: LoginRecipe, generation?: LoginGeneration) => {
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness(
        {},
        {
          passkeys: noPasskey,
          report,
          codeWaits: codeWaits().waits,
          ...(generation ? { generation } : {}),
        },
      );
      const original = h.store.handle.getMockImplementation()!;
      h.store.handle.mockImplementation(async () => {
        const response = await original();
        if (response.ok)
          response.catalog.connections[0]!.items[0]!.fields.push({
            id: "login.totp-code",
            label: "Verification code",
            name: null,
            kind: "otp",
          } as never);
        return response;
      });
      h.fields.mockImplementation(async ({ fieldId }) =>
        fieldId === "login.totp-code" ? "012345" : "synthetic-secret",
      );
      h.recipes.recipe.mockResolvedValue(known);
      return { h, report };
    };

    it("types both, one after the other", async () => {
      asksApp();
      const { h, report } = start(recipeWith([typed, appHandler]));
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
        timeout: 6_000,
      });
      expect(codeFills()).toHaveLength(1);
      expect(codeFills("totp")).toEqual([{ slot: "totp", value: "012345", secret: "otp" }]);
      expect(handlerReports(report)).toEqual([
        [0, "sent-code", "entered"],
        [1, "totp", "entered"],
      ]);
    }, 10_000);

    it("has the app's page judged at once and types with the handler it learns", async () => {
      vi.useFakeTimers();
      asksApp();
      const known = recipeWith([typed]);
      const learned = parseLoginRecipe({ ...known, revision: 2, handlers: [typed, appHandler] });
      const judge = vi.fn<LoginGeneration["judge"]>(async (...args) => {
        args[4]?.();
        return { verdict: "challenge", recipe: learned };
      });
      fake.state.signs = () => ({
        password: false,
        code: true,
        captcha: false,
        invalid: false,
        alert: false,
        username: false,
      });
      fake.state.extracted = {
        "signed-in": {
          ok: true,
          observation: {
            version: 1,
            origin,
            path: toCode.path,
            language: "en",
            complete: true,
            headings: ["Verify Your Identity"],
            nearCode: ["Enter the 6-digit code from your authenticator app."],
            candidates: [
              {
                id: "c1",
                role: "text",
                target: target("code"),
                autocomplete: "one-time-code",
                inputMode: "numeric",
              },
            ],
          },
        },
      };
      const { h, report } = start(known, {
        available: vi.fn<LoginGeneration["available"]>(async () => true),
        generate: vi.fn<LoginGeneration["generate"]>(),
        generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
        judge,
        slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
      });
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => codeFills().length === 1);
      const typedAt = Date.now();
      await until(() => codeFills("totp").length === 1);
      // The button of a sent code's page is otherwise held for minutes while it shows.
      expect(Date.now() - typedAt).toBeLessThan(30_000);
      expect(judge).toHaveBeenCalledTimes(1);
      expect(handlerReports(report)).toEqual([
        [0, "sent-code", "entered"],
        [1, "totp", "entered"],
      ]);
    });

    it.each([
      ["names no authenticator app", { appCode: [] }],
      // "Incorrect code. You can also enter a code from your authenticator app."
      ["says the code was refused and offers the app's", { refusedCode: ["code"] }],
    ])("still holds a sent code's page that %s", async (_, state) => {
      vi.useFakeTimers();
      asksApp();
      const swap = fake.state.onExecute!;
      fake.state.onExecute = async (...args) => {
        await swap(...args);
        for (const [name, values] of Object.entries(state))
          fake.state[name as "appCode" | "refusedCode"] = new Set(values);
      };
      const { h, report } = start(recipeWith([typed, appHandler]));
      expect(await h.hello()).toEqual({ ok: true });
      await until(settled("watching"));
      expect(codeFills()).toHaveLength(1);
      expect(codeFills("totp")).toEqual([]);
      expect(handlerReports(report)[0]).toEqual([0, "sent-code", "entered"]);
    });

    it("types no app's code once the refusal of the sent one is gone", async () => {
      vi.useFakeTimers();
      asksApp();
      const swap = fake.state.onExecute!;
      fake.state.onExecute = async (...args) => {
        await swap(...args);
        fake.state.refusedCode = new Set(["code"]);
        setTimeout(() => {
          fake.state.refusedCode = new Set();
        }, 5_000);
      };
      const { h } = start(recipeWith([typed, appHandler]));
      expect(await h.hello()).toEqual({ ok: true });
      await until(settled("watching"));
      expect(fake.state.refusedCode.size).toBe(0);
      expect(codeFills()).toHaveLength(1);
      expect(codeFills("totp")).toEqual([]);
    });

    it.each([
      ["refuses the sent code beside the app's", ["code"], ["code"]],
      ["does not name the app", [], []],
    ])("types no app's code in a new document that %s", async (_, appCode, refusedCode) => {
      vi.useFakeTimers();
      asksApp();
      const swap = fake.state.onExecute!;
      fake.state.onExecute = async (...args) => {
        await swap(...args);
        if (!codeFills().length) return;
        fake.state.appCode = new Set(appCode);
        fake.state.refusedCode = new Set(refusedCode);
      };
      const { h, report } = start(recipeWith([typed, appHandler]));
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => codeFills().length === 1);
      await h.hello({ ...sender, documentId: "document-2" });
      await until(settled("watching"));
      expect(codeFills("totp")).toEqual([]);
      expect(handlerReports(report).filter(([, kind]) => kind === "totp")).toEqual([]);
    });

    it("goes on where the sent code's page has a button both pages show", async () => {
      asksApp();
      const swap = fake.state.onExecute!;
      fake.state.onExecute = async (...args) => {
        const { step } = args[0]["operation"] as {
          step: { kind: string; target?: { value: string } };
        };
        const confirms = step.kind === "click" && step.target?.value === "confirm";
        const slot = (args[0]["values"] as { slot: string }[] | undefined)?.[0]?.slot;
        if (step.kind === "click" && !confirms) {
          await swap(...args);
          fake.state.present = new Set(["code", "confirm"]);
        } else if (confirms && fake.state.codeSent.has("code")) {
          fake.state.codeSent = new Set();
          fake.state.appCode = new Set(["code"]);
        } else if (confirms) {
          fake.state.observedPath = toHome.path;
          fake.state.present = new Set(toHome.present);
          fake.state.extracted = { "signed-in": toHome.extracted };
        } else if (slot === "sent-code") expect(fake.state.appCode.size).toBe(0);
      };
      const { h, report } = start(
        recipeWith([sentHandler, { ...appHandler, target: target("confirm") }]),
      );
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
        timeout: 8_000,
      });
      expect(clicks("confirm")).toBe(2);
      expect(handlerReports(report)).toEqual([
        [0, "sent-code", "entered"],
        [1, "totp", "entered"],
      ]);
    }, 10_000);

    it("types no second code when the app's page shows again", async () => {
      vi.useFakeTimers();
      asksApp({ ...toCode, present: ["code"], extracted: undefined as never });
      const { h, report } = start(recipeWith([typed, appHandler]));
      expect(await h.hello()).toEqual({ ok: true });
      await until(settled("watching"));
      expect(codeFills()).toHaveLength(1);
      expect(codeFills("totp")).toHaveLength(1);
      expect(handlerReports(report).filter(([, , outcome]) => outcome === "entered")).toHaveLength(
        2,
      );
    });
  });

  it("registers the wait on the code page when none could be before the click", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits();
    const registered = waits.registerCodeWait.getMockImplementation()!;
    waits.registerCodeWait.mockImplementationOnce(async () => {
      waits.clicksAtRegister.push(clicks("login"));
      return { kind: "failed", error: "unreachable" };
    });
    waits.registerCodeWait.mockImplementation(registered);
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness({}, { passkeys: noPasskey, report, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 6_000,
    });
    expect(waits.clicksAtRegister).toEqual([0, 1]);
    expect(codeFills()).toHaveLength(1);
    expect(waitReports(report)).toEqual(["failed", "registered", "arrived"]);
  }, 10_000);

  it("leaves the code page to the person without a paired service", async () => {
    onClick({ login: toCode, confirm: toHome });
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness({}, { passkeys: noPasskey, report });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(
      () => expect(status()).toMatchObject([{ state: "watching", outcome: "challenge" }]),
      { timeout: 6_000 },
    );
    expect(codeFills()).toEqual([]);
    expect(clicks("confirm")).toBe(0);
    expect(handlerReports(report)).toEqual([[0, "sent-code", "no-code-wait"]]);
  }, 10_000);

  it("types nothing when the code went to another address than the item's username", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits, handle } = codeWaits(async () => code({ recipient: "other@example.com" }));
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness({}, { passkeys: noPasskey, report, codeWaits: waits, username: true });
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username" ? "Person@Example.com" : "synthetic-secret",
    );
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(
      () => expect(status()).toMatchObject([{ state: "watching", outcome: "challenge" }]),
      { timeout: 6_000 },
    );
    expect(codeFills()).toEqual([]);
    expect(clicks("confirm")).toBe(0);
    // The code was opened, so the wait is acknowledged.
    expect(waits.ackCodeWait).toHaveBeenCalledWith(handle);
    expect(waitReports(report)).toEqual(["registered", "recipient-differs"]);
    expect(JSON.stringify(report.mock.calls)).not.toContain("other@example.com");
  }, 10_000);

  it("types the code sent to the item's username", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits();
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits, username: true });
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username" ? "Person@Example.com" : "synthetic-secret",
    );
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 6_000,
    });
    expect(codeFills()).toHaveLength(1);
  }, 10_000);

  it("stops waiting and leaves the input when the person types into it", async () => {
    vi.useFakeTimers();
    onClick({ login: toCode, confirm: toHome });
    const { waits, handle } = codeWaits(stopped);
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness({}, { passkeys: noPasskey, report, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => waits.awaitCodeWait.mock.calls.length === 1);
    expect(watches()).toHaveLength(1);
    // The content script says only that the person typed, never what.
    await h.login.handle(
      { version: 1, type: "login.document.code-typed", token: "synthetic-token" },
      sender(),
    );
    await until(settled("watching", "challenge"));
    expect(codeFills()).toEqual([]);
    expect(clicks("confirm")).toBe(0);
    expect(waits.removeCodeWait).toHaveBeenCalledWith(handle);
    expect(waits.ackCodeWait).not.toHaveBeenCalled();
    expect(waitReports(report)).toEqual(["registered", "typed"]);
  });

  it("ignores typing reported with another document's token", async () => {
    vi.useFakeTimers();
    onClick({ login: toCode, confirm: toHome });
    let release: (() => void) | undefined;
    const { waits } = codeWaits(
      () =>
        new Promise((resolve) => {
          release = () => resolve(code());
        }),
    );
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => release !== undefined);
    await h.login.handle(
      { version: 1, type: "login.document.code-typed", token: "another-token" },
      sender(),
    );
    release!();
    await until(settled("authenticated"));
    expect(codeFills()).toHaveLength(1);
  });

  it.each([
    [{ status: "expired" } as const, "expired"],
    [{ status: "ambiguous" } as const, "ambiguous"],
    [{ status: "failed", error: "lost" } as const, "lost"],
  ])(
    "leaves the page to the person when the wait ends with %o",
    async (result, reason) => {
      onClick({ login: toCode, confirm: toHome });
      const { waits, handle } = codeWaits(async () => result);
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness({}, { passkeys: noPasskey, report, codeWaits: waits });
      h.recipes.recipe.mockResolvedValue(sent);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(
        () => expect(status()).toMatchObject([{ state: "watching", outcome: "challenge" }]),
        { timeout: 6_000 },
      );
      expect(codeFills()).toEqual([]);
      expect(waits.removeCodeWait).toHaveBeenCalledWith(handle);
      expect(
        report.mock.calls.flatMap(([value]) =>
          value.type === "code-wait" && value.outcome === "ended" ? [value.reason] : [],
        ),
      ).toEqual([reason]);
    },
    10_000,
  );

  it("leaves the code page shown again after a wrong code to the person", async () => {
    vi.useFakeTimers();
    onClick({ login: toCode, confirm: toCode });
    const { waits, handle } = codeWaits();
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness({}, { passkeys: noPasskey, report, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => clicks("confirm") === 1);
    fake.state.pageUrl = `${origin}/verify`;
    await h.hello({ documentId: "again" }, false);
    await until(settled("watching", "challenge"), 5_000);
    expect(codeFills()).toHaveLength(1);
    expect(waits.awaitCodeWait).toHaveBeenCalledTimes(1);
    expect(waits.ackCodeWait).toHaveBeenCalledWith(handle);
    expect(handlerReports(report)).toEqual([
      [0, "sent-code", "entered"],
      [0, "sent-code", "shown-again"],
    ]);
  });

  it("removes the wait when the tab closes during it", async () => {
    vi.useFakeTimers();
    onClick({ login: toCode, confirm: toHome });
    const { waits, handle } = codeWaits(stopped);
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => waits.awaitCodeWait.mock.calls.length === 1);
    fake.state.gone.add("synthetic-document");
    for (const listener of fake.state.removed) listener(1);
    await until(() => waits.removeCodeWait.mock.calls.length > 0);
    expect(waits.removeCodeWait).toHaveBeenCalledWith(handle);
    expect(waits.awaitCodeWait.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    expect(codeFills()).toEqual([]);
  });

  describe("a login that goes without ending its wait", () => {
    it("removes the wait of a login its paused site stops on the code page", async () => {
      onClick({});
      let pausedTill: number | undefined;
      const { waits, handle } = codeWaits(stopped);
      // The site is paused as its password page's button is pressed.
      const clicked = fake.state.onExecute!;
      fake.state.onExecute = async (message, tabId) => {
        await clicked(message, tabId);
        pausedTill = Date.now() + 60_000;
      };
      const h = harness(
        {},
        {
          passkeys: noPasskey,
          codeWaits: waits,
          pauses: {
            until: async () => pausedTill,
            pause: async () => pausedTill,
            resume: async () => false,
            clearIncognito: async () => undefined,
            browserStarted: async () => undefined,
          },
        },
      );
      h.recipes.recipe.mockResolvedValue(sent);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(clicks("login")).toBe(1));
      expect(waits.registerCodeWait).toHaveBeenCalledTimes(1);
      fake.state.pageUrl = `${origin}/verify`;
      fake.state.observedPath = "/verify";
      fake.state.present = new Set(toCode.present);
      expect(await h.hello({ documentId: "code-page" })).toEqual({ ok: false, reason: "paused" });
      expect(waits.removeCodeWait).toHaveBeenCalledWith(handle);
      expect(waits.awaitCodeWait).not.toHaveBeenCalled();
      expect(codeFills()).toEqual([]);
    }, 10_000);

    it("leaves no wait once a watched login's first step shows again", async () => {
      vi.useFakeTimers();
      onClick({ login: toCode, confirm: toHome });
      const { waits, handle } = codeWaits(stopped);
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness({}, { passkeys: noPasskey, report, codeWaits: waits });
      h.recipes.recipe.mockResolvedValue(sent);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => waits.awaitCodeWait.mock.calls.length === 1);
      await h.login.handle(
        { version: 1, type: "login.document.code-typed", token: "synthetic-token" },
        sender(),
      );
      await until(settled("watching", "challenge"));
      // The code expired, and the person is back at the sign-in form.
      fake.state.pageUrl = `${origin}/signin`;
      fake.state.observedPath = "/signin";
      fake.state.present = new Set(["password", "login"]);
      await h.hello({ documentId: "back-at-start" });
      await until(() =>
        report.mock.calls.some(
          ([value]) => value.type === "attempt" && value.outcome === "challenge-abandoned",
        ),
      );
      // The tab fills its form again without pressing anything, so no new wait either.
      expect(waits.registerCodeWait).toHaveBeenCalledTimes(1);
      expect(waits.removeCodeWait).toHaveBeenCalledTimes(1);
      expect(waits.removeCodeWait).toHaveBeenCalledWith(handle);
      expect(waits.awaitCodeWait.mock.calls[0]![1]?.signal?.aborted).toBe(true);
      expect(waits.ackCodeWait).not.toHaveBeenCalled();
      expect(codeFills()).toEqual([]);
    });
  });

  describe("learning senders", () => {
    it("learns the sender of a code the model check matched once the login completes", async () => {
      onClick({ login: toCode, confirm: toHome });
      const { waits } = codeWaits(async () => code({ via: "model", sender: "Mailer.Example" }));
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness({}, { passkeys: noPasskey, report, codeWaits: waits });
      h.recipes.recipe.mockResolvedValue(sent);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(waitReports(report)).toContain("learned"), {
        timeout: 6_000,
      });
      expect(status()).toMatchObject([{ state: "authenticated" }]);
      expect(learnedSenders(h)).toBe(1);
      expect(h.settings.settings.codeSenders).toEqual([
        expect.objectContaining({
          site: "login.example",
          channel: "email",
          sender: "mailer.example",
        }),
      ]);
      expect(JSON.stringify(report.mock.calls)).not.toMatch(/mailer\.example/iu);
    }, 10_000);

    it.each(["site", "learned"] as const)(
      "learns nothing from a code matched through %s",
      async (via) => {
        onClick({ login: toCode, confirm: toHome });
        const { waits } = codeWaits(async () => code({ via }));
        const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
        h.recipes.recipe.mockResolvedValue(sent);
        expect(await h.hello()).toEqual({ ok: true });
        await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
          timeout: 6_000,
        });
        await vi.waitFor(() => expect(waits.ackCodeWait).toHaveBeenCalled());
        expect(learnedSenders(h)).toBe(0);
      },
      10_000,
    );

    /** The person signs in on the watched page by themselves: the site's home shows. */
    async function personCompletes(h: ReturnType<typeof harness>) {
      fake.state.pageUrl = `${origin}/home`;
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["logout"]);
      fake.state.extracted = { "signed-in": homePage };
      await h.hello({ documentId: "person-home" }, false);
      await until(settled("authenticated"), 60_000);
    }

    it("learns nothing from a code shown again, even once the person signs in", async () => {
      vi.useFakeTimers();
      onClick({ login: toCode, confirm: toCode });
      const { waits } = codeWaits(async () => code({ via: "model" }));
      const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
      h.recipes.recipe.mockResolvedValue(sent);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => clicks("confirm") === 1);
      fake.state.pageUrl = `${origin}/verify`;
      await h.hello({ documentId: "again" }, false);
      await until(settled("watching", "challenge"), 5_000);
      await until(() => waits.ackCodeWait.mock.calls.length === 1);
      // The person types a code of their own, and the watched login completes.
      await personCompletes(h);
      expect(learnedSenders(h)).toBe(0);
      expect(h.settings.settings.codeSenders ?? []).toEqual([]);
    });

    it("learns nothing when the document refused to type the code and the person signed in", async () => {
      vi.useFakeTimers();
      onClick({ login: toCode, confirm: toHome });
      const clicked = fake.state.onExecute!;
      fake.state.onExecute = async (message, tabId) => {
        await clicked(message, tabId);
        const fills = (message["values"] as { slot: string }[] | undefined) ?? [];
        // The person typed into the code's form just before the code went in.
        fake.state.executeReply = fills.some((value) => value.slot === "sent-code")
          ? { ok: false, reason: "value-mismatch", detail: "code-typed", mutation: "none" }
          : undefined;
      };
      const { waits, handle } = codeWaits(async () => code({ via: "model" }));
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness({}, { passkeys: noPasskey, report, codeWaits: waits });
      h.recipes.recipe.mockResolvedValue(sent);
      expect(await h.hello()).toEqual({ ok: true });
      await until(settled("watching", "challenge"), 10_000);
      expect(codeFills()).toHaveLength(1);
      expect(clicks("confirm")).toBe(0);
      expect(waits.ackCodeWait).toHaveBeenCalledWith(handle);
      expect(waitReports(report)).toEqual(["registered", "arrived", "typed"]);
      await personCompletes(h);
      expect(learnedSenders(h)).toBe(0);
    });

    it("learns nothing when the code's fill failed and the page then signed in", async () => {
      vi.useFakeTimers();
      onClick({ login: toCode });
      const clicked = fake.state.onExecute!;
      fake.state.onExecute = async (message, tabId) => {
        await clicked(message, tabId);
        const fills = (message["values"] as { slot: string }[] | undefined) ?? [];
        if (!fills.some((value) => value.slot === "sent-code")) return;
        // The fill timed out, so the code may or may not be in.
        fake.state.executeReply = { ok: false, reason: "timeout", mutation: "possible" };
      };
      const { waits } = codeWaits(async () => code({ via: "model" }));
      const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
      h.recipes.recipe.mockResolvedValue(sent);
      expect(await h.hello()).toEqual({ ok: true });
      await until(settled("reconciling"), 10_000);
      // The person submits the page, which signs in.
      await personCompletes(h);
      expect(codeFills()).toHaveLength(1);
      expect(clicks("confirm")).toBe(0);
      await until(() => waits.ackCodeWait.mock.calls.length === 1);
      expect(learnedSenders(h)).toBe(0);
    });
  });
});
