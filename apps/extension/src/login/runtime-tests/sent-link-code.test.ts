import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe } from "@pateat/contracts";
import type { CodeWaitCandidateSeen, CodeWaitResult, CodeWaits } from "../../service/code-waits";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, savedBinding, startsOf, harness, sender } = createRuntimeTestHarness(fake);

// A page that asks for a code after the mailed link (https://github.com/risu729/pateat/issues/2384,
// ADR 0092 amendment of 2026-12-25), as Beem's: the person opens the link elsewhere, and the
// login's own page goes on in place to the code it sends by SMS. Synthetic pages and codes only.
describe("a code asked for after a mailed link", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.tabUrls = {};
    fake.state.tabUpdates = [];
    fake.state.inactive = new Set();
    fake.state.incognito = new Set();
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["email", "continue"]);
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.disabled = new Set();
    fake.state.codeSent = new Set();
    fake.state.appCode = new Set();
    fake.state.codeDigest = "a1a1a1a1a1a1a1a1";
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = noSigns;
    fake.state.termsHosts = undefined;
    fake.state.typedCode = new Set();
    // Continue shows, in the same document, that a link was sent.
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: { kind: string; target?: { value: string } } })
        .step;
      if (step.kind !== "click" || step.target?.value !== "continue") return;
      fake.state.present = new Set(["resend"]);
    };
  });
  const noSigns = { password: false, code: false, captcha: false, invalid: false, alert: false };
  const linkPage = { kind: "link", path: "/signin" } as const;
  const codePage = {
    kind: "sent-code",
    path: "/signin",
    field: target("code"),
    target: target("verify"),
    channel: "sms",
  } as const;
  const recipe = parseLoginRecipe({
    version: 1,
    id: savedBinding.recipeId,
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["username"],
    steps: [
      { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("email") }] },
      { kind: "click", path: "/signin", target: target("continue"), purpose: "advance" },
    ],
    sent: { path: "/signin", target: target("continue") },
    handlers: [linkPage],
    maxSubmissions: 1,
  });
  const both = parseLoginRecipe({ ...recipe, revision: 2, handlers: [linkPage, codePage] });
  const link = "https://login.example/magic?token=synthetic-link-token";
  const sms: CodeWaitResult = {
    kind: "any",
    value: "482910",
    url: null,
    recipient: null,
    sender: "Synthetic",
    channel: "sms",
    via: "site",
  };
  const linked: CodeWaitResult = {
    kind: "any",
    value: null,
    url: link,
    recipient: "person@example.com",
    sender: "login.example",
    channel: "email",
    via: "site",
  };
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const typed = () =>
    fake.state.messages.flatMap((entry) =>
      entry.type === "login.execute" ? (entry.values ?? []).map((field) => field.value) : [],
    );
  /** Runs the fake clock until `check` holds. */
  async function until(check: () => boolean, maxMs = 20_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  const bothTyped = () => typed().length === 2;
  type Registering = CodeWaits["registerCodeWait"];
  /**
   * The login's waits in the order they were registered, each answered by the test; `later`
   * comes before the answer to each registration but the first.
   */
  function codeWaits(later?: (register: Registering) => Registering) {
    const held: PromiseWithResolvers<CodeWaitResult>[] = [];
    const kinds: string[] = [];
    /** What gives the first wait a link of another domain's mail. */
    const offers: CodeWaitCandidateSeen[] = [];
    const register: Registering = async ({ channel, kind }) => {
      held.push(Promise.withResolvers());
      return {
        kind: "registered",
        handle: {
          id: `synthetic-wait-${held.length - 1}`,
          expires: Date.now() + 10 * 60_000,
          site: "login.example",
          channel,
          kind,
        },
      };
    };
    const waits = {
      registerCodeWait: vi.fn<Registering>(async (ask) => {
        kinds.push(`${ask.kind} ${ask.channel}`);
        return (kinds.length > 1 && later ? later(register) : register)(ask);
      }),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>(async ({ id }, options) => {
        if (options?.onCandidate) offers.push(options.onCandidate);
        return held[Number(id.split("-").at(-1))]!.promise;
      }),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => false),
      removeLeftoverCodeWaits: vi.fn<CodeWaits["removeLeftoverCodeWaits"]>(async () => []),
    };
    return { waits, held, kinds, offers };
  }
  /** A login of an item with a password that the page never asks for, left on the link page. */
  async function waiting(
    used: LoginRecipe,
    learned?: LoginRecipe,
    later?: (register: Registering) => Registering,
    linkShown = true,
  ) {
    vi.useFakeTimers();
    const { waits, held, kinds, offers } = codeWaits(later);
    const report = vi.fn<(report: LoginReport) => void>();
    const judge = vi.fn<LoginGeneration["judge"]>(async (...args) => {
      args[4]?.();
      return { verdict: "challenge", ...(learned ? { recipe: learned } : {}) };
    });
    const generation = {
      available: vi.fn<LoginGeneration["available"]>(async () => "sent"),
      generate: vi.fn<LoginGeneration["generate"]>(),
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
      judge,
      slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
    };
    const binding = {
      ...savedBinding,
      slots: [{ slot: "username", field: "username" as const }],
    };
    const h = harness(
      { bindings: [binding] },
      {
        username: true,
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
        codeWaits: waits,
        report,
        generation,
        urls: true,
      },
    );
    h.recipes.recipe.mockResolvedValue(used);
    h.recipes.starts.mockImplementation(async (at: string) =>
      at === origin ? startsOf([used.steps[0]!]) : [],
    );
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username" ? "person@example.com" : "synthetic-secret",
    );
    expect(await h.hello()).toEqual({ ok: true });
    if (!linkShown) return { h, held, kinds, judge, offers, report, waits };
    await until(
      () =>
        status()?.[0]?.["state"] === "watching" &&
        (status()![0]!["watch"] as { code?: string } | undefined)?.code !== undefined,
    );
    expect(waits.awaitCodeWait).toHaveBeenCalledOnce();
    judge.mockClear();
    return { h, held, kinds, judge, offers, report, waits };
  }
  const codeShown = {
    "signed-in": {
      ok: true,
      observation: {
        version: 1,
        origin,
        path: "/signin",
        language: "en",
        complete: true,
        headings: ["Verify your mobile"],
        candidates: [
          { id: "c1", role: "text", target: target("code"), maxLength: 6 },
          { id: "c2", role: "button", target: target("verify"), label: "Verify" },
        ],
      },
    },
  };
  /** The person opened the link: the login's page asks for the code in place. */
  async function goesOn({ h }: Awaited<ReturnType<typeof waiting>>) {
    fake.state.present = new Set(["code", "verify"]);
    fake.state.codeDigest = "b2b2b2b2b2b2b2b2";
    fake.state.extracted = codeShown;
    await h.login.handle(
      {
        version: 1,
        type: "login.document.code-changed",
        token: "synthetic-token",
        digest: fake.state.codeDigest,
      },
      sender(),
    );
  }
  const watches = () => fake.state.messages.filter((entry) => entry.type === "login.code.watch");

  it("learns the code page and types the code, which the wait takes before the judge answers", async () => {
    const login = await waiting(recipe, both);
    expect(login.kinds).toEqual(["link email"]);
    expect(watches()[0]).toMatchObject({ plain: true });
    await goesOn(login);
    // Widened at the change, so a code sent at once is not missed.
    await until(() => login.kinds.length === 2, 200);
    expect(login.kinds).toEqual(["link email", "any any"]);
    expect(login.judge).not.toHaveBeenCalled();
    login.held[1]!.resolve({ ...sms });
    await until(bothTyped);
    expect(typed()).toEqual(["person@example.com", "482910"]);
    expect(login.judge).toHaveBeenCalledOnce();
    expect(login.kinds).toHaveLength(2);
    expect(JSON.stringify(login.report.mock.calls)).not.toContain("482910");
  });

  it("keeps an SMS code that comes before the page, and types it into the page it knows", async () => {
    const login = await waiting(both);
    expect(login.kinds).toEqual(["any any"]);
    login.held[0]!.resolve({ ...sms });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(typed()).toEqual(["person@example.com"]);
    await goesOn(login);
    await until(bothTyped);
    expect(typed()).toEqual(["person@example.com", "482910"]);
    expect(login.kinds).toHaveLength(1);
    expect(login.judge).not.toHaveBeenCalled();
    expect(fake.state.tabUpdates).toEqual([]);
  });

  it("types a code that comes once the page asks for it", async () => {
    const login = await waiting(both);
    await goesOn(login);
    await until(() => status()![0]!["state"] === "executing");
    login.held[0]!.resolve({ ...sms });
    await until(bothTyped);
    expect(typed()).toEqual(["person@example.com", "482910"]);
    expect(login.kinds).toHaveLength(1);
  });

  it("still opens the link when only a code's input came up beside it", async () => {
    const login = await waiting(recipe);
    await goesOn(login);
    await until(() => login.kinds.length === 2, 200);
    expect(login.kinds).toEqual(["link email", "any any"]);
    login.held[1]!.resolve({ ...linked });
    await until(() => fake.state.tabUpdates.length > 0);
    expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]);
    expect(typed()).toEqual(["person@example.com"]);
  });

  it("waits for the code as soon as it opened the link, and types it on the page after it", async () => {
    const login = await waiting(both);
    login.held[0]!.resolve({ ...linked });
    await until(() => login.kinds.length === 2);
    expect(login.kinds).toEqual(["any any", "code sms"]);
    expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]);
    login.held[1]!.resolve({ ...sms, kind: "code", value: "482910" });
    fake.state.tabUrls = {};
    fake.state.present = new Set(["code", "verify"]);
    fake.state.codeDigest = "b2b2b2b2b2b2b2b2";
    await login.h.hello({ documentId: "after-link-document" }, false);
    await until(bothTyped);
    expect(typed()).toEqual(["person@example.com", "482910"]);
  });

  const popup = {
    id: "synthetic-extension",
    url: "chrome-extension://synthetic-extension/popup.html",
  };
  const typing = { version: 1, type: "login.document.code-typed", token: "synthetic-token" };

  /** The site refused the code the person typed, and asks again in a new document. */
  async function asksAgain({ h }: Awaited<ReturnType<typeof waiting>>) {
    fake.state.unusable = new Set();
    fake.state.typedCode = new Set();
    await h.hello({ documentId: "verify-again" }, false);
    await vi.advanceTimersByTimeAsync(130_000);
  }

  it("types nothing after the person typed there before the page was read", async () => {
    const login = await waiting(recipe, both);
    const watching = () =>
      fake.state.messages.filter((entry) => entry.type === "login.sent-code.watch");
    expect(watching()).toEqual([]);
    await goesOn(login);
    await until(() => watching().length > 0, 200);
    expect(watching()[0]).not.toHaveProperty("target");
    await login.h.login.handle(typing, sender());
    await vi.advanceTimersByTimeAsync(5_000);
    for (const held of login.held) held.resolve({ ...sms });
    await asksAgain(login);
    expect(typed()).toEqual(["person@example.com"]);
    expect(login.kinds.length).toBeLessThanOrEqual(2);
    // Every wait the service gave is removed there.
    expect(login.waits.removeCodeWait).toHaveBeenCalledTimes(login.held.length);
  });

  it("types nothing into a page whose input holds what the person typed", async () => {
    const login = await waiting(both);
    fake.state.unusable = new Set(["code"]);
    fake.state.typedCode = new Set(["code"]);
    await goesOn(login);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(login.waits.removeCodeWait).toHaveBeenCalledOnce();
    login.held[0]!.resolve({ ...sms });
    await asksAgain(login);
    expect(typed()).toEqual(["person@example.com"]);
    expect(login.kinds).toHaveLength(1);
  });

  it("types nothing into a page that names an authenticator app", async () => {
    const login = await waiting(both);
    fake.state.appCode = new Set(["code"]);
    login.held[0]!.resolve({ ...sms });
    await goesOn(login);
    await vi.advanceTimersByTimeAsync(130_000);
    expect(typed()).toEqual(["person@example.com"]);
  });

  it("lets the person stop a code that is held for the page", async () => {
    const login = await waiting(both);
    login.held[0]!.resolve({ ...sms });
    await vi.advanceTimersByTimeAsync(1_000);
    const stop = { version: 1, type: "login.code-wait.stop", tabId: 1 };
    expect(await login.h.login.handle(stop, popup)).toEqual({ ok: true });
    await goesOn(login);
    await vi.advanceTimersByTimeAsync(130_000);
    expect(typed()).toEqual(["person@example.com"]);
    expect(login.kinds).toHaveLength(1);
  });

  const slowly =
    (ms: number) =>
    (register: Registering): Registering =>
    async (ask) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return register(ask);
    };

  it.each([500, 8_000])(
    "keeps the login's wait when a new document comes while it is widened (%i ms)",
    async (ms) => {
      const login = await waiting(recipe, both, slowly(ms));
      await goesOn(login);
      await until(() => login.kinds.length === 2, 200);
      await login.h.hello({ documentId: "code-document" }, false);
      await until(() => login.held.length === 2);
      login.held[1]!.resolve({ ...sms });
      await until(bothTyped, 40_000);
      expect(typed()).toEqual(["person@example.com", "482910"]);
      expect(login.kinds).toEqual(["link email", "any any"]);
    },
  );

  it("still opens the link when the wider wait cannot be registered", async () => {
    const login = await waiting(recipe, undefined, () => async () => ({
      kind: "failed",
      error: "rate-limited",
    }));
    await goesOn(login);
    await until(() => login.kinds.length === 2, 200);
    await vi.advanceTimersByTimeAsync(1_000);
    login.held[0]!.resolve({ ...linked, kind: "link", url: link } as CodeWaitResult);
    await until(() => fake.state.tabUpdates.length > 0);
    expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]);
  });

  it("types the code of a wait that took long to register after the link", async () => {
    const login = await waiting(both, undefined, slowly(8_000));
    login.held[0]!.resolve({ ...linked });
    await until(() => login.kinds.length === 2);
    fake.state.tabUrls = {};
    fake.state.present = new Set(["code", "verify"]);
    fake.state.codeDigest = "b2b2b2b2b2b2b2b2";
    await login.h.hello({ documentId: "after-link-document" }, false);
    await until(() => login.held.length === 2);
    login.held[1]!.resolve({ ...sms, kind: "code", value: "482910" } as CodeWaitResult);
    await until(bothTyped, 40_000);
    expect(typed()).toEqual(["person@example.com", "482910"]);
    expect(login.kinds).toHaveLength(2);
  });

  it("waits for the link on the first login too, which has just learned its page", async () => {
    // The page is entered only once it stood for a second, which that login waits for.
    const first = parseLoginRecipe({ ...recipe, handlers: undefined });
    fake.state.extracted = {
      "signed-in": {
        ok: true,
        observation: {
          ...codeShown["signed-in"].observation,
          headings: ["Click on the link in the email"],
          candidates: [{ id: "c1", role: "button", target: target("resend"), label: "Try again" }],
        },
      },
    };
    const learned = parseLoginRecipe({ ...recipe, revision: 2 });
    const login = await waiting(first, learned, undefined, false);
    await until(() => login.kinds.includes("link email"));
    login.held.at(-1)!.resolve({ ...linked, kind: "link", url: link } as CodeWaitResult);
    await until(() => fake.state.tabUpdates.length > 0);
    expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]);
  });

  const foreign = {
    kind: "candidate",
    url: "https://login.example/magic#synthetic-foreign-token",
    recipient: "person@example.com",
    domain: "sender.example",
  } as const;

  /** The code of the page after a link opened from another domain's mail. */
  async function codeAfterOffer(login: Awaited<ReturnType<typeof waiting>>, at: number) {
    await until(() => fake.state.tabUpdates.length > 0);
    await until(() => login.kinds.length === at + 1);
    expect(login.kinds[at]).toBe("code sms");
    login.held[at]!.resolve({ ...sms, kind: "code", value: "482910" } as CodeWaitResult);
    fake.state.tabUrls = {};
    fake.state.present = new Set(["code", "verify"]);
    fake.state.codeDigest = "b2b2b2b2b2b2b2b2";
    await login.h.hello({ documentId: "after-link-document" }, false);
    await until(bothTyped);
    expect(typed()).toEqual(["person@example.com", "482910"]);
  }

  it("waits for the code after a link the person pressed in the popup", async () => {
    const login = await waiting(both);
    login.offers[0]!({ ...foreign });
    await vi.advanceTimersByTimeAsync(1_000);
    const shown = (await login.h.login.handle(
      { version: 1, tabId: 1, type: "login.status.get", pageOrigin: origin },
      popup,
    )) as { codeWait: { offer: { id: string } } };
    const press = {
      version: 1,
      tabId: 1,
      type: "login.link-offer.open",
      offer: shown.codeWait.offer.id,
      site: "login.example",
      sender: foreign.domain,
      always: false,
    };
    expect(await login.h.login.handle(press, popup)).toEqual({ ok: true });
    await codeAfterOffer(login, 1);
  });

  it("still opens a link of the site's operator once the wait takes a code too", async () => {
    fake.state.termsHosts = { hosts: ["www.sender.example"], doubted: [] };
    const login = await waiting(recipe);
    await goesOn(login);
    await until(() => login.offers.length === 2);
    expect(login.kinds).toEqual(["link email", "any any"]);
    login.offers[1]!({ ...foreign });
    await until(() => fake.state.tabUpdates.length > 0);
    expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: foreign.url }]);
  });

  it("follows the page's own words where the login never waited for a link", async () => {
    // Continue led straight to the page of a code, which says that it was sent.
    const ask = fake.state.onExecute;
    fake.state.onExecute = async (message, tabId) => {
      await ask?.(message, tabId);
      if (fake.state.present?.has("resend") !== true) return;
      fake.state.observedPath = "/verify";
      fake.state.pageUrl = `${origin}/verify`;
      fake.state.extracted = {
        "signed-in": {
          ok: true,
          observation: { ...codeShown["signed-in"].observation, path: "/verify" },
        },
      };
      fake.state.present = new Set(["code", "verify"]);
      fake.state.codeSent = new Set(["code"]);
    };
    const asks = parseLoginRecipe({
      ...both,
      handlers: [linkPage, { ...codePage, path: "/verify" }],
    });
    const login = await waiting(recipe, asks, undefined, false);
    await until(() => login.held.length === 2);
    login.held[1]!.resolve({ ...sms });
    await until(bothTyped);
    expect(fake.state.messages.filter((entry) => "codeChosen" in entry)).toEqual([]);
  });
});
