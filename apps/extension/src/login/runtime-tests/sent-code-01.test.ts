import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type { CodeWaitHandle, CodeWaitResult, CodeWaits } from "../../service/code-waits";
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
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => undefined),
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

    it("learns nothing when the login does not complete", async () => {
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
      expect(learnedSenders(h)).toBe(0);
    });
  });
});
