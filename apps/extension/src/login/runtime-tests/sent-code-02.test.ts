import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type { CodeWaitHandle, CodeWaitResult, CodeWaits } from "../../service/code-waits";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, harness } = createRuntimeTestHarness(fake);

// What the person sees of a login's wait for a code sent to them (ADR 0092, delivery 7):
// the tab's badge and the popup's page section while it waits, the popup's stop of it, and
// a notice, once and without the code, of a code that came and was not typed.
describe("the badge and popup of a code wait (ADR 0092)", () => {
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

  const popupSender = {
    id: "synthetic-extension",
    url: "chrome-extension://synthetic-extension/popup.html",
  };
  type Popup = { login: { handle(message: unknown, sender: unknown): Promise<unknown> } };
  const pageStatus = async (h: Popup) =>
    (await h.login.handle({ version: 1, type: "login.status.get", tabId: 1 }, popupSender)) as {
      ok: boolean;
      codeWait?: unknown;
      codeNotice?: unknown;
    };
  const stop = (h: Popup) =>
    h.login.handle({ version: 1, type: "login.code-wait.stop", tabId: 1 }, popupSender);
  const badgeText = () => fake.state.badges[1]?.text;

  it("shows the wait on the badge and in the popup, and the popup's stop leaves the page to the person", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits, handle } = codeWaits(stopped);
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness({}, { passkeys: noPasskey, report, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => waits.awaitCodeWait.mock.calls.length === 1);
    expect(badgeText()).toBe("✉");
    expect(fake.state.badges[1]?.title).toContain("waiting for the code sent by email");
    expect(await pageStatus(h)).toMatchObject({
      ok: true,
      codeWait: { channel: "email", expires: handle.expires },
    });
    expect(await stop(h)).toEqual({ ok: true });
    await until(settled("watching", "challenge"));
    expect(codeFills()).toEqual([]);
    expect(clicks("confirm")).toBe(0);
    // Removed on the service once, and nothing was acknowledged, as no code came.
    expect(waits.removeCodeWait).toHaveBeenCalledExactlyOnceWith(handle);
    expect(waits.ackCodeWait).not.toHaveBeenCalled();
    expect(badgeText()).not.toBe("✉");
    const after = await pageStatus(h);
    expect(after.codeWait).toBeUndefined();
    expect(after.codeNotice).toBeUndefined();
    expect(
      report.mock.calls.flatMap(([value]) => (value.type === "code-wait" ? [value] : [])),
    ).toEqual([
      expect.objectContaining({ outcome: "registered" }),
      expect.objectContaining({ outcome: "ended", reason: "stopped" }),
    ]);
    // A wait already stopped, or a tab without one, is not stopped again.
    expect(await stop(h)).toEqual({ ok: false, reason: "no-wait" });
  });

  it("stops a wait registered before its code page, which the login then leaves to the person", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    onClick({ login: toCode, confirm: toHome });
    const { waits, handle } = codeWaits(stopped);
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    // The page after Log in is held, so the login waits between the click and the code page.
    const onExecute = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      await onExecute(message, tabId);
      const step = (message["operation"] as { step: { kind: string } }).step;
      if (step.kind === "click") await held;
    };
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => waits.registerCodeWait.mock.calls.length === 1);
    expect(await stop(h)).toEqual({ ok: true });
    expect(waits.removeCodeWait).toHaveBeenCalledExactlyOnceWith(handle);
    release();
    await until(settled("watching", "challenge"));
    expect(waits.awaitCodeWait).not.toHaveBeenCalled();
    expect(codeFills()).toEqual([]);
    expect(waits.registerCodeWait).toHaveBeenCalledOnce();
  });

  it("tells the popup once, without the code, of a code sent to another address", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits(async () => code({ recipient: "other@example.com" }));
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits, username: true });
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username" ? "Person@Example.com" : "synthetic-secret",
    );
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(settled("watching", "challenge"));
    const first = await pageStatus(h);
    expect(first.codeNotice).toEqual({ channel: "email", reason: "recipient-differs" });
    for (const secret of ["482913", "other@example.com", "mailer.example"]) {
      expect(JSON.stringify(first)).not.toContain(secret);
      expect(JSON.stringify(fake.state.session)).not.toContain(secret);
    }
    // Shown once: the next read has none.
    expect((await pageStatus(h)).codeNotice).toBeUndefined();
    expect(badgeText()).not.toBe("✉");
  });

  it.each([
    [{ status: "spoiled" } as const, "spoiled"],
    [{ status: "ambiguous" } as const, "ambiguous"],
    [{ status: "failed", error: "unreadable" } as const, "unreadable"],
  ])(
    "tells the popup of a source the service claimed and did not give: %o",
    async (answer, reason) => {
      onClick({ login: toCode, confirm: toHome });
      const { waits } = codeWaits(async () => answer);
      const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
      h.recipes.recipe.mockResolvedValue(sent);
      expect(await h.hello()).toEqual({ ok: true });
      await until(settled("watching", "challenge"));
      expect((await pageStatus(h)).codeNotice).toEqual({ channel: "email", reason });
    },
  );

  it.each([
    ["code-typed", "typed"],
    ["code-not-sent", "not-sent"],
  ])("tells the popup of a code the page refused (%s)", async (detail, reason) => {
    onClick({ login: toCode, confirm: toHome });
    const clicked = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      await clicked(message, tabId);
      const fills = (message["values"] as { slot: string }[] | undefined) ?? [];
      fake.state.executeReply = fills.some((value) => value.slot === "sent-code")
        ? { ok: false, reason: "value-mismatch", detail, mutation: "none" }
        : undefined;
    };
    const { waits } = codeWaits(async () => code({ channel: "sms" }));
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(settled("watching", "challenge"), 10_000);
    expect(codeFills()).toHaveLength(1);
    // The code's own channel, not the wait's.
    expect((await pageStatus(h)).codeNotice).toEqual({ channel: "sms", reason });
  });

  it("tells the popup nothing when no code came", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits(async () => ({ status: "expired" }));
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(settled("watching", "challenge"));
    expect((await pageStatus(h)).codeNotice).toBeUndefined();
  });

  it("shows nothing once the code was typed and the login signed in", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits();
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(settled("authenticated"));
    const after = await pageStatus(h);
    expect(after.codeWait).toBeUndefined();
    expect(after.codeNotice).toBeUndefined();
    expect(badgeText()).not.toBe("✉");
  });
});
