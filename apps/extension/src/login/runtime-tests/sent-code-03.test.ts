import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LearnedCodeEntry } from "@pateat/contracts";
import type { CodeWaitHandle, CodeWaitResult, CodeWaits } from "../../service/code-waits";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, harness } = createRuntimeTestHarness(fake);

// Learned keywords and codes with letters (ADR 0092, Learned senders and keywords; owner,
// 2026-12-11 10:50 UTC): a code the model matched teaches its sender and the words that
// name the site under the same gate as its sender, and a wait sends the site's keywords.
describe("keywords and codes with letters (ADR 0092)", () => {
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
  const waitReports = (report: ReturnType<typeof vi.fn<(report: LoginReport) => void>>) =>
    report.mock.calls.flatMap(([value]) => (value.type === "code-wait" ? [value.outcome] : []));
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
  const learnedSenders = (h: ReturnType<typeof harness>) =>
    h.store.update.mock.calls.filter(([, cause]) => cause === "code-sender").length;

  const learnedAt = "2026-12-11T06:00:00.000Z";
  const learnedList: LearnedCodeEntry[] = [
    { site: "login.example", channel: "email", sender: "mailer.example", learnedAt },
    { site: "login.example", channel: "email", keyword: "Login Example", learnedAt },
    { site: "login.example", channel: "sms", keyword: "ログイン例", learnedAt },
    { site: "other.example", channel: "email", keyword: "Other", learnedAt },
  ];

  it("sends the site's learned senders and keywords with its wait", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits();
    const h = harness({ codeSenders: learnedList }, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(waits.registerCodeWait).toHaveBeenCalled(), { timeout: 6_000 });
    expect(waits.registerCodeWait.mock.calls[0]![0].senders).toEqual({
      email: ["mailer.example"],
      sms: [],
      keywords: { email: ["Login Example"], sms: ["ログイン例"] },
    });
  }, 10_000);

  it("types a code with letters as it came", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits(async () => code({ value: "VXN4Y67L" }));
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 6_000,
    });
    expect(codeFills()).toEqual([{ slot: "sent-code", value: "VXN4Y67L", secret: "otp" }]);
  }, 10_000);

  it("starts again once after the code page was left before the code came (ADR 0092)", async () => {
    onClick({ login: toCode, confirm: toHome });
    // The code never comes while the code page shows.
    const { waits } = codeWaits(() => new Promise(() => undefined));
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits, report });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(waits.awaitCodeWait).toHaveBeenCalled(), { timeout: 6_000 });
    expect(status()).toMatchObject([{ state: "executing", stepIndex: 2, operationKind: "fill" }]);
    // The person goes back to the sign-in page before the code came, as on zenn.dev on
    // 2026-12-20 at 17:33:56 and 2026-12-24 at 13:16:33 UTC: no code went to the site. The
    // page first announces before its form shows.
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.extracted = {};
    await h.hello({ documentId: "went-back" }, false);
    // The login ended there, so it holds the tab no more and never reads a sign-in.
    expect(status() ?? []).toEqual([]);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ type: "attempt", outcome: "cancelled", reason: "code-page-left" }),
    );
    expect(clicks("confirm")).toBe(0);
    expect(codeFills()).toEqual([]);
    // Its form shows: the login starts again from the first step, once (owner, 2026-12-24).
    const before = clicks("login");
    expect(await h.hello({ documentId: "went-back" })).toEqual({ ok: true });
    await vi.waitFor(() => expect(clicks("login")).toBe(before + 1), { timeout: 6_000 });
    expect(status()).toMatchObject([{ restarted: true }]);
    expect(status()![0]!["fillOnly"]).toBeUndefined();
    // Left again before its code came, the tab asks and fills only, as after a stopped login.
    await vi.waitFor(() => expect(waits.awaitCodeWait).toHaveBeenCalledTimes(2), {
      timeout: 6_000,
    });
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    await h.hello({ documentId: "went-back-again" }, false);
    expect(status() ?? []).toEqual([]);
    expect(await h.hello({ documentId: "went-back-again" })).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ fillOnly: true }]), {
      timeout: 6_000,
    });
  }, 30_000);

  it("learns the sender and the keywords of a code the model matched once the login completes", async () => {
    onClick({ login: toCode, confirm: toHome });
    const { waits } = codeWaits(async () =>
      code({ via: "model", sender: "mailer.example", keywords: ["Login Example", "ＬＥＸ Mail"] }),
    );
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness({}, { passkeys: noPasskey, report, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(waitReports(report)).toContain("learned"), { timeout: 6_000 });
    // One settings change for the sender and its keywords, normalized.
    expect(learnedSenders(h)).toBe(1);
    expect(h.settings.settings.codeSenders).toEqual([
      expect.objectContaining({ channel: "email", sender: "mailer.example" }),
      expect.objectContaining({ channel: "email", keyword: "Login Example" }),
      expect.objectContaining({ channel: "email", keyword: "LEX Mail" }),
    ]);
    expect(report.mock.calls.map(([line]) => line)).toContainEqual(
      expect.objectContaining({ type: "code-wait", outcome: "learned", keywords: 2 }),
    );
    // Nothing of the sender or the keywords reaches the log.
    expect(JSON.stringify(report.mock.calls)).not.toMatch(/mailer\.example|Login Example|LEX/iu);
  }, 10_000);

  it("learns the keywords alone of a code without a sender, and drops a word not learned", async () => {
    onClick({ login: toCode, confirm: toHome });
    // A stop-listed word has a keyword's shape, so the sealed value holds it; it is not learned.
    const { waits } = codeWaits(async () =>
      code({ via: "model", sender: null, keywords: ["Login Example", "Your"] }),
    );
    const h = harness({}, { passkeys: noPasskey, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(learnedSenders(h)).toBe(1), { timeout: 6_000 });
    expect(h.settings.settings.codeSenders).toEqual([
      expect.objectContaining({ site: "login.example", keyword: "Login Example" }),
    ]);
  }, 10_000);

  it.each(["site", "learned"] as const)(
    "learns no keyword from a code matched through %s",
    async (via) => {
      onClick({ login: toCode, confirm: toHome });
      const { waits } = codeWaits(async () => code({ via, keywords: ["Login Example"] }));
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

  it("learns nothing when the page refused a code with letters for its digits-only input", async () => {
    vi.useFakeTimers();
    onClick({ login: toCode, confirm: toHome });
    const clicked = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      await clicked(message, tabId);
      const fills = (message["values"] as { slot: string }[] | undefined) ?? [];
      fake.state.executeReply = fills.some((value) => value.slot === "sent-code")
        ? { ok: false, reason: "value-mismatch", detail: "code-letters", mutation: "none" }
        : undefined;
    };
    const { waits } = codeWaits(async () =>
      code({ value: "VXN4Y67L", via: "model", keywords: ["Login Example"] }),
    );
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness({}, { passkeys: noPasskey, report, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(sent);
    expect(await h.hello()).toEqual({ ok: true });
    await until(settled("watching", "challenge"), 10_000);
    expect(clicks("confirm")).toBe(0);
    expect(report.mock.calls.map(([line]) => line)).toContainEqual(
      expect.objectContaining({ type: "code-wait", outcome: "ended", reason: "letters" }),
    );
    await until(() => waits.ackCodeWait.mock.calls.length === 1);
    expect(learnedSenders(h)).toBe(0);
  });
});
