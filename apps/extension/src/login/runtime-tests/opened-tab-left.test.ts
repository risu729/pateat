import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import { HOLD_MS, RESULT_CORRECTION_MS } from "../runtime/constants";
import { manualOfferResponseSchema } from "../manual-wire";
import { createRecipeRepairs } from "../repair";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { LOGIN, openedTabFixture } = await import("./opened-tab-fixture");
const {
  origin,
  target,
  recipe,
  startsOf,
  savedBinding,
  liveDefault,
  otherItemId,
  userId,
  until,
  login,
  passwords,
  worker,
  service,
  judging,
  says,
  first,
  pressed,
  open,
  board,
  restart,
  connectionId,
  itemId,
  uriMatch,
} = openedTabFixture(fake);

// The page a login leaves when a tab it opened proved its sign-in goes on showing its form
// (ADR 0022 amendment of 2026-12-26).
describe("the page of a login that ended in a tab it opened", () => {
  async function completed(overrides: Parameters<typeof worker>[0] = {}) {
    const w = worker(overrides);
    await pressed(w);
    await open(w, board);
    expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
    return { w, sent: passwords() };
  }

  it.each([
    ["at once", 0],
    ["after the time a result may be corrected in", RESULT_CORRECTION_MS + 1],
    ["much later", 3 * HOLD_MS],
  ])("neither corrects the result nor logs in again: %s", async (_when, ms) => {
    const { w, sent } = await completed();
    const record = login();
    await vi.advanceTimersByTimeAsync(ms);
    expect(await first(w)).toMatchObject({ ok: false, reason: "logged-in" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(await first(w)).toMatchObject({ ok: false, reason: "logged-in" });
    expect(login()).toEqual(record);
    expect(passwords()).toBe(sent);
    expect(w.report).not.toHaveBeenCalledWith(expect.objectContaining({ corrected: true }));
  });

  it("stays left when the tab keeps a pick of an earlier login on another site", async () => {
    const { sent } = await completed();
    fake.state.session["pateat.login-picks.v1"] = [
      {
        tabId: LOGIN,
        origin: "https://earlier.example",
        documentId: "earlier",
        connectionId,
        itemId,
        makeDefault: false,
        waitedMs: 0,
        attemptId: "synthetic-earlier-login",
      },
    ];
    restart();
    const next = worker();
    expect(await first(next)).toMatchObject({ ok: false, reason: "logged-in" });
    expect(passwords()).toBe(sent);
  });

  it("gets no passkey answer as the login's second factor", async () => {
    const { w } = await completed();
    expect(await w.h.login.loginAccount(LOGIN, origin, "form")).toBeUndefined();
  });

  it("logs in again on a new document of that tab, as after a logout", async () => {
    const { w, sent } = await completed();
    expect(await first(w, true, "reloaded")).toEqual({ ok: true });
    await until(() => expect(passwords()).toBe(sent + 1));
  });

  it("logs in again there when the person asks for it", async () => {
    const { w, sent } = await completed({ uris: async () => ({ ok: true, data: uriMatch() }) });
    const popup = {
      id: "synthetic-extension",
      url: "chrome-extension://synthetic-extension/popup.html",
    } as never;
    fake.state.onReconnect = () =>
      w.h.hello({ documentId: "form", tab: { id: LOGIN, incognito: false } });
    expect(await first(w)).toMatchObject({ ok: false, reason: "logged-in" });
    const offer = v.parse(
      manualOfferResponseSchema,
      await w.h.login.handle({ version: 1, type: "login.manual.get", tabId: LOGIN }, popup),
    );
    const page = offer.ok ? offer.targets[0]! : undefined!;
    // Its scope is a digest, which takes real time.
    const answer = await w.h.login.handle(
      {
        version: 1,
        type: "login.manual.start",
        requestId: "synthetic-press",
        document: page.document,
        scope: page.scope,
        connectionId,
        itemId,
      },
      popup,
    );
    fake.state.onReconnect = undefined;
    expect(answer).toMatchObject({ ok: true });
    // It moves the fake time on by each real interval it waits.
    await vi.waitFor(() => expect(passwords()).toBe(sent + 1), { timeout: 20_000 });
  });

  describe("that asks for the password on a path of its own", () => {
    const twoPaths = parseLoginRecipe({
      ...recipe,
      slots: ["username", "password"],
      steps: [
        { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("email") }] },
        { kind: "click", path: "/signin", target: target("next"), purpose: "advance" },
        ...recipe.steps.map((step) => ({ ...step, path: "/password" })),
      ],
      maxSubmissions: 2,
    });
    const confirm = parseLoginRecipe({
      ...recipe,
      id: "synthetic-confirm",
      pageKind: "confirm",
      steps: recipe.steps.map((step) => ({ ...step, path: "/password" })),
    });
    const uris = async () => ({ ok: true as const, data: uriMatch() });
    const popup = {
      id: "synthetic-extension",
      url: "chrome-extension://synthetic-extension/popup.html",
    } as never;
    /** Shows `path` in the login's tab. */
    function shows(path: string, present: string[]) {
      fake.state.pageUrl = `${origin}${path}`;
      fake.state.observedPath = path;
      fake.state.present = new Set(present);
    }
    /** The login pressed on /password, left there, and completed in the tab it opened. */
    async function left(overrides: Parameters<typeof worker>[0] = {}) {
      const w = judging(() => ({ verdict: "unclear" }), { uris, ...overrides }, twoPaths);
      w.h.settings.settings.bindings = [
        {
          ...savedBinding,
          slots: [
            { slot: "username", field: "username" },
            { slot: "password", field: "password" },
          ],
        },
      ];
      shows("/signin", ["email", "next"]);
      fake.state.signs = undefined;
      w.h.recipes.starts.mockResolvedValue(startsOf([twoPaths.steps[0]!]));
      expect(await first(w, true, "identifier")).toEqual({ ok: true });
      await until(() => expect(login()).toMatchObject({ submissions: 1 }));
      shows("/password", ["password", "login"]);
      await first(w, false);
      await until(() => expect(login()).toMatchObject({ submissions: 2 }));
      await open(w, board);
      expect(login()).toMatchObject({
        state: "authenticated",
        openedTab: true,
        document: { documentId: "form" },
      });
      return { w, sent: passwords() };
    }
    const signIn = { signIn: { path: "/password" } };
    const answered = { unoffered: { path: "/password", why: "text-answer" } };

    it("is not classified as a verification page, nor is its password filled again", async () => {
      const { w, sent } = await left();
      fake.state.extracted["login"] = {
        ok: true,
        observation: {
          version: 1,
          origin,
          path: "/password",
          language: "en",
          complete: true,
          candidates: [
            { id: "c1", role: "password", target: target("password") },
            { id: "c2", role: "button", target: target("login"), label: "Confirm" },
          ],
        },
      };
      const seen = await first(w, false);
      expect(seen).toMatchObject({ ok: false, reason: "logged-in" });
      expect(seen).not.toHaveProperty("generate");
      for (const message of [signIn, answered])
        // eslint-disable-next-line no-await-in-loop
        expect(await says(w, message)).toMatchObject({ ok: false, reason: "logged-in" });
      expect(w.generation.generate).not.toHaveBeenCalled();
      expect(passwords()).toBe(sent);
      // The tab's next document is a page after a login, as before.
      expect(await first(w, false, "later")).toMatchObject({ generate: true });
      expect(await says(w, signIn, "later")).toMatchObject({ reason: "generating" });
      await vi.waitFor(() => expect(w.generation.generate).toHaveBeenCalledOnce());
    });

    it("is not filled by a verification's recipe, except by the person's Fill", async () => {
      const { w, sent } = await left();
      w.h.recipes.routes.mockResolvedValue([confirm]);
      expect(await first(w, false)).toMatchObject({ ok: false, reason: "logged-in" });
      await vi.advanceTimersByTimeAsync(5000);
      expect(passwords()).toBe(sent);
      const offer = v.parse(
        manualOfferResponseSchema,
        await w.h.login.handle({ version: 1, type: "login.manual.get", tabId: LOGIN }, popup),
      );
      const page = offer.ok ? offer.targets[0]! : undefined!;
      fake.state.onReconnect = () =>
        w.h.hello({ documentId: "form", tab: { id: LOGIN, incognito: false } }, false);
      await w.h.login.handle(
        {
          version: 1,
          type: "login.confirm.fill",
          requestId: "synthetic-fill",
          document: page.document,
          scope: page.scope,
          connectionId,
          itemId,
        },
        popup,
      );
      await vi.waitFor(() => expect(passwords()).toBe(sent + 1), { timeout: 20_000 });
      fake.state.onReconnect = undefined;
    });

    it("gets no code sent after a login and lends no card its account", async () => {
      const registerCodeWait = vi.fn(async () => ({ kind: "refused" }));
      const removeLeftoverCodeWaits = vi.fn(async () => []);
      const { w } = await left({
        codeWaits: { registerCodeWait, removeLeftoverCodeWaits } as never,
      });
      registerCodeWait.mockClear();
      const field = (documentId: string) =>
        says(
          w,
          {
            type: "login.document.code-field",
            path: "/password",
            field: { target: target("code"), sent: true },
          },
          documentId,
        );
      const card = () => w.h.login.card.account(LOGIN, `${origin}/password`);
      await field("form");
      await vi.advanceTimersByTimeAsync(1000);
      expect(registerCodeWait).not.toHaveBeenCalled();
      expect(await card()).toBeUndefined();
      await first(w, false, "later");
      await field("later");
      await vi.waitFor(() => expect(registerCodeWait).toHaveBeenCalled());
      expect(await card()).toMatchObject({ connectionId });
    });
  });

  it("is no list to learn after a sign-out when it names the account", async () => {
    const generated = parseLoginRecipe({ ...recipe, id: "gen-synthetic" });
    const generation = {
      ...service(() => ({ verdict: "unclear" })),
      claimRepair: vi.fn(async () => ({ outcome: "not-due" as const })),
    };
    let repairs: unknown;
    const w = worker(
      {
        generation,
        uris: async () => ({ ok: true, data: uriMatch() }),
        repairs: createRecipeRepairs({
          read: async () => repairs,
          write: async (value) => void (repairs = value),
        }),
      },
      generated,
    );
    w.h.settings.settings.bindings = [{ ...savedBinding, recipeId: generated.id }];
    await pressed(w);
    await open(w, board);
    expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
    // The page shows its password step in place: the account's name and a way to change it.
    fake.state.present = new Set();
    const named = {
      shown: { path: "/signin", miss: { missing: [target("password")] }, names: ["Ada Example"] },
    };
    const repairLines = () =>
      w.report.mock.calls.filter(([line]) => line.type === "repair").map(([line]) => line);
    expect(await says(w, named)).toMatchObject({ ok: false, reason: "logged-in" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(repairLines()).toEqual([]);
    // On the tab's next document it is one.
    await says(w, named, "later");
    await vi.waitFor(() => expect(repairLines()).not.toEqual([]));
  });

  it("offers no SSO method by itself", async () => {
    const entry = { by: "id" as const, value: "sso-entry" };
    let methods: unknown[] = [];
    const described = { sourceEvidence: "E".repeat(43), policyRevision: 1 };
    const describeMethods = vi.fn(async () => ({ ok: true, data: { ...described, methods } }));
    const start = () =>
      worker({
        uris: async () => ({ ok: true, data: uriMatch() }),
        custom: [{ name: "SSO", kind: "text" }],
        otherUsername: true,
        otherLabel: "Example ID",
        sso: {
          describe: describeMethods,
          candidates: vi.fn(async () => ({ ok: true, data: { ...described, candidates: [] } })),
          validate: vi.fn(async () => ({ ok: true, data: { ...described, candidates: [] } })),
        } as never,
      });
    let w = start();
    await pressed(w);
    await open(w, board);
    expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
    // The item gets a method of its own only now, and the form shows a button for it.
    methods = [{ method: { number: 1 }, form: "url", automatic: true }];
    const account = { provider: "bitwarden" as const, server: "cloud-us", userId };
    const configure = () => {
      w.h.settings.settings.siteDefaults = [liveDefault()];
      w.h.settings.settings.ssoMappings = [
        {
          ...account,
          itemId,
          method: 1,
          idp: { ...account, itemId: otherItemId, origin: "https://idp.example" },
        },
      ];
    };
    fake.state.extracted["login"] = {
      ok: true,
      observation: {
        version: 1,
        origin,
        path: "/signin",
        language: "en",
        complete: true,
        candidates: [{ id: "c1", role: "button", target: entry, label: "Sign in with Example ID" }],
      },
    };
    // The password it chose for this document is not remembered by a restarted worker.
    restart();
    w = start();
    configure();
    describeMethods.mockClear();
    expect(await first(w)).toMatchObject({ ok: false, reason: "logged-in" });
    expect(describeMethods).not.toHaveBeenCalled();
    // A new document with that form is one after a logout, whose method is offered.
    void w.h.hello({ documentId: "reloaded", tab: { id: LOGIN, incognito: false } });
    await vi.waitFor(() => expect(describeMethods).toHaveBeenCalled());
  });
});
