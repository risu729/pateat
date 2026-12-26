import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginHandler, type LoginRecipe } from "@pateat/contracts";
import type { CodeWaits } from "../../service/code-waits";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, startsOf, savedBinding, harness, itemId, otherItemId, uriMatch } =
  createRuntimeTestHarness(fake);
type Live = NonNullable<Parameters<typeof harness>[1]>;
const both = uriMatch({
  candidates: [
    { itemId, matches: [{ uriIndex: 0, match: 0 }] },
    { itemId: otherItemId, matches: [{ uriIndex: 0, match: 0 }] },
  ],
});

// V Point's login (ADR 0092 amendment of 2026-12-25): the first page asks for a number and
// goes on with 「次へ」, and the item holds that number and neither a password nor a passkey.
// Synthetic pages, item and service only.
describe("a login that types the username and goes on without knowing where", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2, 3, 4]) listener(tabId);
  });
  const signInPage = () => {
    fake.state.pageUrl = `${origin}/number`;
    fake.state.observedPath = "/number";
    fake.state.present = new Set(["number", "next"]);
    fake.state.extracted = {};
  };
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.siteAccount = { ok: false };
    fake.state.granted = true;
    fake.state.tabUrls = {};
    fake.state.tabUpdates = [];
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.disabled = new Set();
    fake.state.awaited = { ok: true };
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.loaded = true;
    signInPage();
    // 「次へ」 leads to a page that asks how to confirm the person.
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: { kind: string } };
      if (step.kind !== "click") return;
      fake.state.pageUrl = `${origin}/method`;
      fake.state.observedPath = "/method";
      fake.state.present = new Set(["by-mail", "by-phone"]);
      fake.state.extracted = {
        "signed-in": {
          ok: true,
          observation: {
            version: 1,
            origin,
            path: "/method",
            language: "ja",
            complete: true,
            candidates: [
              { id: "c1", role: "button", target: target("by-mail"), label: "メールで認証" },
              { id: "c2", role: "button", target: target("by-phone"), label: "電話で認証" },
            ],
          },
        },
      };
    };
  });
  const recipeWith = (handlers?: LoginHandler[]) =>
    parseLoginRecipe({
      version: 1,
      id: savedBinding.recipeId,
      revision: 1,
      origin,
      pageKind: "sign-in",
      slots: ["username"],
      steps: [
        {
          kind: "fill",
          path: "/number",
          fields: [{ slot: "username", target: target("number") }],
          effect: "prepare",
        },
        { kind: "click", path: "/number", target: target("next"), purpose: "advance" },
      ],
      maxSubmissions: 1,
      ...(handlers ? { handlers } : {}),
    });
  function signIn(recipe = recipeWith(), live: Live = {}) {
    const report = vi.fn<(report: LoginReport) => void>();
    const judge = vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "unclear" }));
    const waits = {
      registerCodeWait: vi.fn<CodeWaits["registerCodeWait"]>(async (request) => ({
        kind: "registered",
        handle: {
          id: "synthetic-wait",
          expires: Date.now() + 10 * 60_000,
          site: "login.example",
          channel: request.channel,
          kind: request.kind,
        },
      })),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>(async () => new Promise(() => undefined)),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => true),
      removeLeftoverCodeWaits: vi.fn<CodeWaits["removeLeftoverCodeWaits"]>(async () => []),
    };
    const h = harness(
      { bindings: [], ...(live.otherUsername ? { siteDefaults: [] } : {}) },
      {
        username: true,
        password: "empty" as const,
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
        codeWaits: waits,
        report,
        urls: true,
        generation: {
          available: vi.fn<LoginGeneration["available"]>(async () => true),
          generate: vi.fn<LoginGeneration["generate"]>(),
          generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
          judge,
          slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
        },
        ...live,
      },
    );
    h.recipes.recipe.mockResolvedValue(recipe);
    h.recipes.starts.mockImplementation(async (at: string) =>
      at === origin ? startsOf([recipe.steps[0]!]) : [],
    );
    h.fields.mockImplementation(async () => "0000000000000000");
    return { h, report, judge, waits };
  }
  const presses = () =>
    fake.state.messages.filter(
      (entry) =>
        entry.type === "login.execute" &&
        (entry as unknown as { operation: { step: { kind: string } } }).operation.step.kind ===
          "click",
    ).length;
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const refusals = (report: ReturnType<typeof signIn>["report"]) =>
    report.mock.calls.flatMap(([value]) => (value.type === "refused" ? [value.detail] : []));

  it("presses Continue, has the next page judged and leaves it to the person", async () => {
    const { h, judge, waits } = signIn();
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ route: "sent", watch: {} }]), {
      timeout: 8_000,
    });
    expect(presses()).toBe(1);
    // The next page may be the one that sends the code, so the wait came first.
    expect(waits.registerCodeWait).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "any", channel: "any" }),
    );
    expect(judge.mock.calls[0]?.slice(0, 3)).toEqual([savedBinding.recipeId, 1, "sent"]);
    expect(status()![0]!["state"]).not.toBe("authenticated");
    expect(
      fake.state.messages.flatMap((entry) =>
        entry.type === "login.execute" ? (entry.values ?? []).map((field) => field.slot) : [],
      ),
    ).toEqual(["username"]);
  }, 12_000);

  it.each<[string, Live, { ok: true; index: number } | undefined]>([
    ["the site's only account", {}, undefined],
    // Two items match, and the page shows the number of one: Pateat's own choice too.
    [
      "the account the page shows",
      {
        allowedOrigins: [],
        uris: async () => ({ ok: true, data: both }),
        otherUsername: true,
        otherPassword: "empty",
      },
      { ok: true, index: 0 },
    ],
  ])(
    "starts %s by itself no more than twice in ten minutes",
    async (_, live, siteAccount) => {
      fake.state.siteAccount = siteAccount ?? { ok: false };
      const { h, report } = signIn(recipeWith(), live);
      // Each in a new tab, the one before closed: in the same tab, a login that stopped
      // already holds the next one.
      let tab = 0;
      const visit = async (documentId: string) => {
        for (const removed of fake.state.removed) removed(tab);
        signInPage();
        tab++;
        return h.hello({ documentId, tab: { id: tab } });
      };
      expect(await visit("first")).toEqual({ ok: true });
      await vi.waitFor(() => expect(presses()).toBe(1), { timeout: 6_000 });
      await vi.waitFor(() => expect(status()?.at(-1)).toMatchObject({ watch: {} }), {
        timeout: 8_000,
      });
      await visit("second");
      await vi.waitFor(() => expect(presses()).toBe(2), { timeout: 6_000 });
      await vi.waitFor(() => expect(status()?.at(-1)).toMatchObject({ watch: {} }), {
        timeout: 8_000,
      });
      await visit("third");
      await vi.waitFor(() => expect(refusals(report)).toContain("sent-not-taken:start-limit"), {
        timeout: 6_000,
      });
      expect(presses()).toBe(2);
      expect(
        report.mock.calls.flatMap(([value]) => (value.type === "start" ? [value.account] : [])),
      ).toEqual(siteAccount ? ["site-value", "site-value"] : ["default", "default"]);
      // Kept for the browser's session, without the username.
      expect(fake.state.session["pateat.login-identifier-starts.v1"]).toMatchObject([
        { site: "login.example", incognito: false, at: [expect.any(Number), expect.any(Number)] },
      ]);
      // Ten minutes after the first, one more may start.
      const [first] = (
        fake.state.session["pateat.login-identifier-starts.v1"] as { at: number[] }[]
      )[0]!.at;
      vi.spyOn(Date, "now").mockReturnValue(first! + 10 * 60_000 + 1);
      try {
        expect(await visit("fourth")).toEqual({ ok: true });
      } finally {
        vi.mocked(Date.now).mockRestore();
      }
    },
    40_000,
  );

  it("types nothing where the recipe knows that a password comes next", async () => {
    const { h, report } = signIn(
      recipeWith([{ kind: "password", path: "/method", target: target("use-password") }]),
    );
    expect(await h.hello()).toEqual({ ok: false, reason: "no-route" });
    expect(refusals(report)).toEqual(["sent-not-taken:password-next"]);
    expect(presses()).toBe(0);
  });

  it.each<[string, Partial<LoginRecipe>]>([
    [
      "a password page",
      { handlers: [{ kind: "password", path: "/method", target: target("use-password") }] },
    ],
    [
      "a password field",
      {
        slots: ["username", "password"],
        steps: [
          {
            kind: "fill",
            path: "/number",
            effect: "prepare",
            fields: [
              { slot: "username", target: target("member") },
              { slot: "password", target: target("password") },
            ],
          },
          { kind: "click", path: "/number", target: target("login"), purpose: "submit" },
        ],
      },
    ],
  ])("types nothing where another layout of the recipe knows %s", async (_, other) => {
    const { h, report } = signIn();
    const recipe = recipeWith();
    Object.assign(h.recipes, {
      layoutsOf: async () => [recipe, { ...recipe, layout: "l2", ...other }],
    });
    expect(await h.hello()).toEqual({ ok: false, reason: "no-route" });
    expect(refusals(report)).toEqual(["sent-not-taken:password-next"]);
    expect(presses()).toBe(0);
  });

  it("starts in no frame", async () => {
    const { h } = signIn();
    expect(await h.hello({ frameId: 3 })).toMatchObject({ ok: false });
    expect(presses()).toBe(0);
  });
});
