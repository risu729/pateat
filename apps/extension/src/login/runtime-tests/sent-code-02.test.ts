import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type { CodeWaitHandle, CodeWaitResult, CodeWaits } from "../../service/code-waits";
import type { LoginReport } from "../runtime/report";
import { RemoteReadError } from "../vault";
import { createLoginBadge, memoryBadgeStorage, setActionBadge } from "../badge";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, sender, harness } = createRuntimeTestHarness(fake);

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
      channel: "any",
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

  const popupSender = {
    id: "synthetic-extension",
    url: "chrome-extension://synthetic-extension/popup.html",
  };
  type Popup = { login: { handle(message: unknown, sender: unknown): Promise<unknown> } };
  /** The popup's status read of tab 1, for the page it shows (`pageOrigin`). */
  const pageStatus = async (h: Popup, pageOrigin: string | null = origin) =>
    (await h.login.handle(
      {
        version: 1,
        type: "login.status.get",
        tabId: 1,
        ...(pageOrigin === null ? {} : { pageOrigin }),
      },
      popupSender,
    )) as {
      ok: boolean;
      codeWait?: unknown;
      codeNotice?: unknown;
    };
  const stop = (h: Popup) =>
    h.login.handle({ version: 1, type: "login.code-wait.stop", tabId: 1 }, popupSender);
  const badgeText = (tabId = 1) => fake.state.badges[tabId]?.text;
  /** A promise the test resolves itself, as a held request or a vault read it holds. */
  function gate<T>() {
    let open = (_value: T) => {};
    const promise = new Promise<T>((resolve) => {
      open = resolve;
    });
    return { promise, open: (value: T) => open(value) };
  }
  const learnedSenders = (h: ReturnType<typeof harness>) =>
    h.store.update.mock.calls.filter(([, cause]) => cause === "code-sender").length;
  const waitReports = (report: { mock: { calls: [LoginReport][] } }) =>
    report.mock.calls.flatMap(([value]) => (value.type === "code-wait" ? [value] : []));

  it("shows the wait on the badge and in the popup, and the popup's stop leaves the page to the person", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits, handle } = codeWaits(stopped);
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness({}, { passkeys: noPasskey, report, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => waits.awaitCodeWait.mock.calls.length === 1);
    expect(badgeText()).toBe("✉");
    expect(fake.state.badges[1]?.title).toContain("waiting for the code sent by email or SMS");
    expect(await pageStatus(h)).toMatchObject({
      ok: true,
      codeWait: { channel: "any", expires: handle.expires },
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

  it("types the code when the local vault cannot read the username to compare", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits();
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits, username: true });
    h.fields.mockImplementation(async ({ fieldId }) => {
      if (fieldId === "login.username") throw new Error("synthetic local failure");
      return "synthetic-secret";
    });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => codeFills().length > 0);
    expect(codeFills()).toHaveLength(1);
  });

  it("types no code while a remote vault does not give the username to compare", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits(async () => code({ recipient: "other@example.com" }));
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits, username: true });
    h.fields.mockImplementation(async ({ fieldId }) => {
      if (fieldId === "login.username" && vi.mocked(waits.awaitCodeWait).mock.calls.length > 0)
        throw new RemoteReadError(false);
      return fieldId === "login.username" ? "other@example.com" : "synthetic-secret";
    });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(settled("watching", "challenge"));
    expect(codeFills()).toEqual([]);
    expect((await pageStatus(h)).codeNotice).toEqual({
      channel: "email",
      reason: "recipient-unread",
    });
  });

  it.each([
    ["the item's new address", "new@example.com", 1],
    ["the item's old address", "person@example.com", 0],
  ])(
    "compares a code sent to %s with a vault that changed meanwhile",
    async (_to, recipient, fills) => {
      onClick({ login: toCode, confirm: toHome });
      const first = "60000000-0000-4000-8000-000000000001";
      const replaced = "60000000-0000-4000-8000-000000000002";
      const h = harness(
        {},
        {
          passkeys: noPasskey,
          codeWaits: codeWaits(async () => {
            h.snapshot.current = replaced;
            return code({ recipient });
          }).waits,
          username: true,
        },
      );
      h.snapshot.current = first;
      // A managed vault gives nothing for a snapshot it replaced.
      h.fields.mockImplementation(async ({ fieldId, connection }) => {
        if (connection.snapshotId !== h.snapshot.current) throw new RemoteReadError(false);
        if (fieldId !== "login.username") return "synthetic-secret";
        return connection.snapshotId === first ? "person@example.com" : "new@example.com";
      });
      h.recipes.recipe.mockResolvedValue(sent);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => codeFills().length > 0 || settled("watching", "challenge")());
      expect(h.snapshot.current).toBe(replaced);
      expect(codeFills()).toHaveLength(fills);
      expect((await pageStatus(h)).codeNotice).toEqual(
        fills ? undefined : { channel: "email", reason: "recipient-differs" },
      );
    },
  );

  it.each([
    ["while the page's account is read", true, "field-unavailable", "ended"],
    ["after that read", false, "vault-replaced", "ended"],
    ["after the person typed into the code's input", false, "vault-replaced", "typed"],
  ])(
    "types no code of a vault that changed %s, and tells the popup",
    async (_when, before, cause, reason) => {
      onClick({ login: toCode, confirm: toHome });
      const reports: LoginReport[] = [];
      let came = false;
      let reads = 0;
      const h = harness(
        {},
        {
          passkeys: noPasskey,
          codeWaits: codeWaits(async () => {
            came = true;
            return code({ recipient: "person@example.com" });
          }).waits,
          username: true,
          report: (entry) => reports.push(entry),
        },
      );
      h.fields.mockImplementation(async ({ fieldId, connection }) => {
        // The code's address is compared first, then the account that the page shows.
        const change = came && ++reads === 2;
        const replaced = "60000000-0000-4000-8000-000000000002";
        if (change && before) h.snapshot.current = replaced;
        if (connection.snapshotId !== h.snapshot.current) throw new RemoteReadError(false);
        if (change) h.snapshot.current = replaced;
        if (change && reason === "typed")
          await h.login.handle(
            { version: 1, type: "login.document.code-typed", token: "synthetic-token" },
            sender(),
          );
        return fieldId === "login.username" ? "person@example.com" : "synthetic-secret";
      });
      h.recipes.recipe.mockResolvedValue(sent);
      expect(await h.hello()).toEqual({ ok: true });
      await until(settled("blocked", "policy-changed"));
      expect(codeFills()).toEqual([]);
      expect(reports).toContainEqual(expect.objectContaining({ type: "attempt", cause }));
      // The code was given to this wait only, so the person is told of it.
      expect((await pageStatus(h)).codeNotice).toEqual({ channel: "email", reason });
    },
  );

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
      expect((await pageStatus(h)).codeNotice).toEqual({ channel: "any", reason });
    },
  );

  const refused = { ok: false, reason: "value-mismatch", mutation: "none" } as const;
  // The person typed between two characters of the code, so part of it is in.
  const partTyped = { ok: false, reason: "cancelled", mutation: "possible" } as const;
  const { target: _button, ...buttonless } = sentHandler;
  it.each([
    { detail: "code-typed", reason: "typed", answer: refused, recipe: sent },
    { detail: "code-typed", reason: "typed", answer: partTyped, recipe: sent },
    {
      detail: "code-typed",
      reason: "typed",
      answer: partTyped,
      recipe: parseLoginRecipe({ ...unlearned, completion: home, handlers: [buttonless] }),
    },
    { detail: "code-not-sent", reason: "not-sent", answer: refused, recipe: sent },
    // A code with letters for an input that takes digits only (owner, 2026-12-11 10:50 UTC).
    { detail: "code-letters", reason: "letters", answer: refused, recipe: sent },
  ])(
    "tells the popup of a code the page refused ($detail, $answer.reason, button $recipe.handlers.0.target.value)",
    async ({ detail, reason, answer, recipe: shown }) => {
      onClick({ login: toCode, confirm: toHome });
      const clicked = fake.state.onExecute!;
      fake.state.onExecute = async (message, tabId) => {
        await clicked(message, tabId);
        const fills = (message["values"] as { slot: string }[] | undefined) ?? [];
        fake.state.executeReply = fills.some((value) => value.slot === "sent-code")
          ? { ...answer, detail }
          : undefined;
      };
      const { waits } = codeWaits(async () => code({ channel: "sms" }));
      const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
      h.recipes.recipe.mockResolvedValue(shown);
      expect(await h.hello()).toEqual({ ok: true });
      await until(settled("watching", "challenge"), 10_000);
      expect(codeFills()).toHaveLength(1);
      // The person goes on from there: Pateat presses nothing.
      expect(clicks("confirm")).toBe(0);
      // The code's own channel, neither the wait's nor the one the recipe says.
      expect((await pageStatus(h)).codeNotice).toEqual({ channel: "sms", reason });
    },
  );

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
  /**
   * A login whose code comes at once and whose username read waits for `read`, the window
   * between the code's arrival and its fill; `reading` turns true once the read starts.
   */
  function heldRecipientRead(
    options: {
      report?: (report: LoginReport) => void;
      answer?: () => Promise<CodeWaitResult>;
    } = {},
  ) {
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits(options.answer ?? (async () => code({ via: "model" })));
    const h = harness(
      {},
      {
        passkeys: noPasskey,
        codeWaits: waits,
        username: true,
        ...(options.report ? { report: options.report } : {}),
      },
    );
    const read = gate<string>();
    const reading = { started: false };
    h.fields.mockImplementation(async ({ fieldId }) => {
      if (fieldId !== "login.username") return "synthetic-secret";
      // The sign-in form's own fill reads it before the wait; only the recipient's is held.
      if (!waits.awaitCodeWait.mock.calls.length) return "person@example.com";
      reading.started = true;
      return read.promise;
    });
    h.recipes.recipe.mockResolvedValue(sent);
    return { h, waits, read, reading };
  }

  it("hides the wait once its code came, and typing during the recipient read types nothing", async () => {
    const report = vi.fn<(report: LoginReport) => void>();
    const { h, read, reading } = heldRecipientRead({ report });
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => reading.started);
    // The code came: neither the badge nor the popup offers to stop the wait any more, and
    // a Stop sent from a popup that still showed it answers that nothing waits.
    expect(badgeText()).not.toBe("✉");
    expect((await pageStatus(h)).codeWait).toBeUndefined();
    expect(await stop(h)).toEqual({ ok: false, reason: "no-wait" });
    await h.login.handle(
      { version: 1, type: "login.document.code-typed", token: "synthetic-token" },
      sender(),
    );
    read.open("person@example.com");
    await until(settled("watching", "challenge"));
    expect(codeFills()).toEqual([]);
    expect(clicks("confirm")).toBe(0);
    expect(learnedSenders(h)).toBe(0);
    expect((await pageStatus(h)).codeNotice).toEqual({ channel: "email", reason: "typed" });
    expect(waitReports(report).map((entry) => entry.outcome)).toEqual(["registered", "typed"]);
  });

  it("tells the popup the tab closed when it closes during the recipient read", async () => {
    const { h, waits, read, reading } = heldRecipientRead();
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => reading.started);
    for (const listener of fake.state.removed) listener(1);
    read.open("person@example.com");
    await until(() => waits.ackCodeWait.mock.calls.length === 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(codeFills()).toEqual([]);
    expect(learnedSenders(h)).toBe(0);
    expect((await pageStatus(h)).codeNotice).toEqual({ channel: "email", reason: "closed" });
  });

  it("types nothing when a code still came for a wait the person stopped first", async () => {
    onClick({ login: toCode, confirm: toHome });
    // The held request did not see the abort in time and brings the code anyway.
    const { waits } = codeWaits(
      (signal) =>
        new Promise((resolve) =>
          signal?.addEventListener("abort", () => resolve(code({ via: "model" })), {
            once: true,
          }),
        ),
    );
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => waits.awaitCodeWait.mock.calls.length === 1);
    expect(await stop(h)).toEqual({ ok: true });
    await until(settled("watching", "challenge"));
    expect(codeFills()).toEqual([]);
    expect(clicks("confirm")).toBe(0);
    expect(learnedSenders(h)).toBe(0);
    expect((await pageStatus(h)).codeNotice).toEqual({ channel: "email", reason: "stopped" });
  });

  it("tells the popup of a code the service gave the wait as the person stopped it", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits, handle } = codeWaits(stopped);
    // The aborted request lost the answer; the service says it had one.
    waits.removeCodeWait.mockResolvedValue(true);
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => waits.awaitCodeWait.mock.calls.length === 1);
    expect(await stop(h)).toEqual({ ok: true });
    await until(settled("watching", "challenge"));
    expect(waits.removeCodeWait).toHaveBeenCalledExactlyOnceWith(handle);
    expect(codeFills()).toEqual([]);
    // Only a read for a page of the site takes it: not one that names no page, nor one for
    // a page of another site, which the popup would drop.
    expect((await pageStatus(h, null)).codeNotice).toBeUndefined();
    expect((await pageStatus(h, "https://other.test")).codeNotice).toBeUndefined();
    expect((await pageStatus(h)).codeNotice).toEqual({ channel: "any", reason: "stopped" });
    expect((await pageStatus(h)).codeNotice).toBeUndefined();
  });

  it.each([
    ["typed", "the person typed"],
    // The tab was closed, so the popup says so (ADR 0092 amendment of 2026-12-18).
    ["closed", "its tab closed"],
  ] as const)(
    "tells the popup of a code the service gave a wait ended as %s (%s)",
    async (reason, _why) => {
      onClick({ login: toCode, confirm: toHome });
      const { waits } = codeWaits(stopped);
      waits.removeCodeWait.mockResolvedValue(true);
      const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
      h.recipes.recipe.mockResolvedValue(sent);
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => waits.awaitCodeWait.mock.calls.length === 1);
      if (reason === "typed")
        await h.login.handle(
          { version: 1, type: "login.document.code-typed", token: "synthetic-token" },
          sender(),
        );
      else for (const listener of fake.state.removed) listener(1);
      await until(() => waits.removeCodeWait.mock.calls.length === 1);
      await vi.advanceTimersByTimeAsync(0);
      expect(codeFills()).toEqual([]);
      expect((await pageStatus(h)).codeNotice).toEqual({ channel: "any", reason });
    },
  );

  // ADR 0092 amendment of 2026-12-18: Zenn's code page, which the extension did not read
  // as saying a code was sent, was left to the person while the code came.
  it("tells the popup the page was left to the person when the login watches it", async () => {
    fake.state.codeSent = new Set();
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits(stopped);
    waits.removeCodeWait.mockResolvedValue(true);
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    // The login watches the code's page, which it leaves to the person (`unknown-submit`).
    await until(() => waits.removeCodeWait.mock.calls.length === 1);
    expect(status()).toMatchObject([{ outcome: "unknown-submit", settled: true }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(waits.awaitCodeWait).not.toHaveBeenCalled();
    expect(codeFills()).toEqual([]);
    expect((await pageStatus(h)).codeNotice).toEqual({ channel: "any", reason: "left" });
  });

  it("clears the badge of the tab Chrome replaced the wait's tab with", async () => {
    const tabBadge = createLoginBadge({ setBadge: setActionBadge, storage: memoryBadgeStorage() });
    onClick({ login: toCode, confirm: toHome });
    const answer = gate<CodeWaitResult>();
    const { waits } = codeWaits(() => answer.promise);
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits, badge: tabBadge });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => waits.awaitCodeWait.mock.calls.length === 1);
    expect(badgeText()).toBe("✉");
    // Chrome discards the tab: the badge moves to its new ID, and so does the wait.
    tabBadge.replaced(2, 1);
    for (const listener of fake.state.replaced) listener(2, 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(badgeText(2)).toBe("✉");
    answer.open({ status: "expired" });
    await until(() => badgeText(2) !== "✉");
  });

  it("answers a stop only to the popup", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits(stopped);
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => waits.awaitCodeWait.mock.calls.length === 1);
    const message = { version: 1, type: "login.code-wait.stop", tabId: 1 };
    const answers = await Promise.all(
      [
        sender(),
        { id: "synthetic-extension", url: "chrome-extension://synthetic-extension/options.html" },
        { id: "another-extension", url: "chrome-extension://another-extension/popup.html" },
      ].map((from) => h.login.handle(message, from)),
    );
    for (const answer of answers) expect(answer).not.toEqual({ ok: true });
    expect(waits.removeCodeWait).not.toHaveBeenCalled();
    expect(badgeText()).toBe("✉");
    expect(await pageStatus(h)).toMatchObject({ codeWait: { channel: "any" } });
  });
});
