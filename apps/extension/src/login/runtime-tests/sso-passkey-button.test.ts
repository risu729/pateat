import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe, type LoginStep } from "@pateat/contracts";
import { manualOfferResponseSchema } from "../manual-wire";
import { createRecipeRepairs } from "../repair";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
import type { ConditionalDecision } from "../../passkeys/runtime";
import { ssoResponseSchema } from "../sso-wire";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, connectionId, itemId, target, recipe, savedBinding, uriMatch, setPause, harness } =
  createRuntimeTestHarness(fake);

// An item with an `SSO` field, a passkey and a password: the method chooser takes the passkey
// first (ADR 0085). The recipe made before the site had its passkey button lacks it (#2346).
describe("a passkey the SSO method chooser picks for a login that starts", () => {
  const generatedId = `gen-${"a".repeat(32)}`;
  const { completion: _unlearned, ...unlearned } = recipe;
  const without = parseLoginRecipe({ ...unlearned, id: generatedId });
  const withButton = parseLoginRecipe({
    ...without,
    revision: 2,
    passkey: { path: "/signin", target: target("passkey-login") },
  });
  /** Shipped with the extension, so it is never made again. */
  const shipped = recipe;
  type Claim = NonNullable<LoginGeneration["claimRepair"]>;
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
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
    fake.state.present = new Set(["password", "login", "passkey-login"]);
    fake.state.extracted = {};
    fake.state.signs = undefined;
  });
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  const executed = () =>
    fake.state.messages
      .filter((entry) => entry.type === "login.execute")
      .map((entry) => (entry as unknown as { operation: { step: LoginStep } }).operation.step);
  const refusals = (reports: LoginReport[]) =>
    reports.flatMap((entry) => (entry.type === "refused" ? [[entry.reason, entry.detail]] : []));
  const formPage = {
    ok: true,
    observation: {
      version: 1,
      origin,
      path: "/signin",
      language: "en",
      complete: true,
      candidates: [
        { id: "c1", role: "password", target: target("password"), label: "Password" },
        { id: "c2", role: "button", target: target("login"), label: "Log in" },
        { id: "c3", role: "button", target: target("passkey-login"), label: "Use a passkey" },
      ],
    },
  };
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;

  const claimed: Claim = async () => ({
    outcome: "claimed",
    release: vi.fn(async () => undefined),
  });

  /** `claim`: whether this device may still have the recipe repaired. */
  function start(
    used: LoginRecipe,
    claim: Claim = async () => ({ outcome: "not-due" }),
    /** The item has the `SSO` field. */
    sso = true,
  ) {
    const passkeys = vi.fn(async () => ({ passkey: true, discoverable: true }));
    const reports: LoginReport[] = [];
    const generation = {
      available: vi.fn<LoginGeneration["available"]>(async () => true),
      generate: vi.fn<LoginGeneration["generate"]>(async () => ({
        outcome: "abstained",
        reason: "ambiguous",
      })),
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
      judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "unclear" })),
      slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
      claimRepair: vi.fn<Claim>(claim),
    };
    const described = {
      sourceEvidence: "E".repeat(43),
      policyRevision: 1,
      methods: [
        {
          method: { number: 1 },
          form: "bracket" as const,
          automatic: true,
          label: "Provider",
        },
      ],
    };
    const h = harness(
      { bindings: [{ ...savedBinding, recipeId: used.id }] },
      {
        generation,
        username: true,
        uris: async () => ({ ok: true as const, data: uriMatch() }),
        // An item without the field holds no password, so that its passkey is the way in.
        ...(sso ? { custom: [{ name: "SSO", kind: "text" }] } : { custom: [], password: "empty" }),
        passkeys,
        repairs: createRecipeRepairs({
          read: async () => fake.state.storage["repairs"],
          write: async (value) => {
            fake.state.storage["repairs"] = value;
          },
        }),
        report: (entry) => reports.push(entry),
        sso: {
          describe: async () => ({ ok: true as const, data: described }),
          candidates: async () => ({ ok: true as const, data: { ...described, candidates: [] } }),
          validate: async () => ({ ok: true as const, data: { ...described, candidates: [] } }),
        },
      },
    );
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username" ? "me@example.com" : "synthetic-secret",
    );
    h.recipes.recipe.mockResolvedValue(used);
    h.recipes.starts.mockResolvedValue([{ path: "/signin", steps: [used.steps[0]!] }]);
    return { h, generation, passkeys, reports };
  }

  it("presses the button of a recipe that has it", async () => {
    const { h, generation } = start(withButton);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(executed()).toEqual([
        expect.objectContaining({ kind: "click", target: target("passkey-login") }),
      ]),
    );
    // No password is recorded to go on to: the item's SSO methods come before it.
    expect(status()).toMatchObject([{ route: "passkey" }]);
    expect(status()![0]).not.toHaveProperty("variant");
    expect(generation.claimRepair).not.toHaveBeenCalled();
  });
  it("has a recipe without the button made again, and presses the new one", async () => {
    const { h, generation, reports } = start(without, claimed);
    fake.state.extracted = { login: formPage };
    generation.generate.mockImplementation(async (_request, sent) => {
      sent?.();
      h.recipes.recipe.mockResolvedValue(withButton);
      return { outcome: "recipe", recipe: withButton };
    });
    fake.state.onReconnect = () => h.hello();
    expect(await h.hello()).toEqual({ ok: false, reason: "generating" });
    await vi.waitFor(() =>
      expect(executed()).toEqual([
        expect.objectContaining({ kind: "click", target: target("passkey-login") }),
      ]),
    );
    expect(generation.claimRepair).toHaveBeenCalledExactlyOnceWith(generatedId, "passkey");
    expect(status()).toMatchObject([{ route: "passkey", recipeRevision: 2 }]);
    expect(refusals(reports)).toEqual([]);
  });
  it("goes on to the item's next method when no repair gives the button", async () => {
    const { h, reports } = start(without);
    const again: unknown[] = [];
    fake.state.onReconnect = async () => {
      again.push(await h.hello());
    };
    expect(await h.hello()).toEqual({ ok: false, reason: "generating" });
    // The chooser takes the SSO method, whose account nothing names here.
    await vi.waitFor(() => expect(again).toEqual([{ ok: false, reason: "expired" }]));
    expect(refusals(reports)).toEqual([
      ["no-route", "passkey-button-missing"],
      ["expired", "mapping-required"],
    ]);
    // The password never stands in for a passkey by itself.
    expect(executed()).toEqual([]);
  });
  it("starts nothing on a site paused while its recipe was made again", async () => {
    const { h, generation } = start(without, claimed);
    fake.state.extracted = { login: formPage };
    generation.generate.mockImplementation(async (_request, sent) => {
      sent?.();
      await setPause(h, true);
      h.recipes.recipe.mockResolvedValue(withButton);
      return { outcome: "recipe", recipe: withButton };
    });
    const again: unknown[] = [];
    fake.state.onReconnect = async () => {
      again.push(await h.hello());
    };
    expect(await h.hello()).toEqual({ ok: false, reason: "generating" });
    await vi.waitFor(() => expect(again).toContainEqual({ ok: false, reason: "paused" }));
    expect(executed()).toEqual([]);
  });
  it("answers the page's own passkey request that came during the repair", async () => {
    const claiming = Promise.withResolvers<void>();
    const { h, generation } = start(without, async () => {
      await claiming.promise;
      return { outcome: "not-due" };
    });
    fake.state.onReconnect = () => h.hello();
    expect(await h.hello()).toEqual({ ok: false, reason: "generating" });
    await vi.waitFor(() => expect(generation.claimRepair).toHaveBeenCalledOnce());
    let decided: ConditionalDecision | undefined;
    void h.login
      .conditionalRequest({
        tabId: 1,
        origin,
        documentId: "synthetic-document",
        signal: new AbortController().signal,
      })
      .then((value) => (decided = value));
    await vi.advanceTimersByTimeAsync(100);
    claiming.resolve();
    await vi.waitFor(() =>
      expect(decided).toMatchObject({ kind: "answer", item: { connectionId, itemId } }),
    );
    expect(executed()).toEqual([]);
    // An item with SSO methods records no password to go on to: they come first.
    expect(status()).toMatchObject([{ route: "passkey" }]);
    expect(status()![0]).not.toHaveProperty("variant");
  });
  it("answers that request too on a recipe that cannot be made again", async () => {
    const { h, reports } = start(shipped);
    let decided: ConditionalDecision | undefined;
    void h.login
      .conditionalRequest({
        tabId: 1,
        origin,
        documentId: "synthetic-document",
        signal: new AbortController().signal,
      })
      .then((value) => (decided = value));
    fake.state.onReconnect = () => h.hello();
    await h.hello();
    await vi.waitFor(() =>
      expect(decided).toMatchObject({ kind: "answer", item: { connectionId, itemId } }),
    );
    // The SSO methods never follow a passkey the page asks for by itself.
    expect(refusals(reports)).not.toContainEqual(["expired", "mapping-required"]);
  });
  it("goes on to the item's next method on a recipe that cannot be made again", async () => {
    const { h, generation, reports } = start(shipped);
    const again: unknown[] = [];
    fake.state.onReconnect = async () => {
      again.push(await h.hello());
    };
    expect(await h.hello()).toEqual({ ok: false, reason: "no-route" });
    await vi.waitFor(() => expect(again).toEqual([{ ok: false, reason: "expired" }]));
    expect(refusals(reports)).toEqual([
      ["no-route", "passkey-button-missing"],
      ["expired", "mapping-required"],
    ]);
    expect(generation.claimRepair).not.toHaveBeenCalled();
    expect(executed()).toEqual([]);
  });
  it("does not have a recipe with the button made again for an item that lost its passkey", async () => {
    const { h, generation, passkeys, reports } = start(withButton, claimed);
    passkeys
      .mockResolvedValueOnce({ passkey: true, discoverable: true })
      .mockResolvedValue({ passkey: false, discoverable: false });
    expect(await h.hello()).toEqual({ ok: false, reason: "no-route" });
    expect(refusals(reports)).toEqual([["no-route", "passkey-unresolved"]]);
    expect(generation.claimRepair).not.toHaveBeenCalled();
  });

  describe("with Log in now", () => {
    // The request ends by itself after five minutes, which must not pass here.
    beforeEach(() => vi.setTimerTickMode("manual"));

    function popupOf({ h }: ReturnType<typeof start>) {
      const popup = async (message: Record<string, unknown>) =>
        h.login.handle(
          { version: 1, ...message },
          {
            id: "synthetic-extension",
            url: "chrome-extension://synthetic-extension/popup.html",
          },
        );
      const manual = async () =>
        v.parse(manualOfferResponseSchema, await popup({ type: "login.manual.get", tabId: 1 }));
      const methods = async () => {
        const answer = v.parse(ssoResponseSchema, await popup({ type: "login.sso.get", tabId: 1 }));
        return answer.ok ? answer.offer : undefined;
      };
      const logInNow = async (requestId: string) => {
        const answer = await manual();
        const page = answer.ok ? answer.targets[0] : undefined;
        if (!page) throw new Error("No target");
        return popup({
          type: "login.manual.start",
          requestId,
          document: page.document,
          scope: page.scope,
          connectionId,
          itemId,
        });
      };
      const pickPasskey = async () => {
        const offer = await methods();
        expect(offer).toMatchObject({ passkey: true, password: true });
        expect(
          await popup({
            type: "login.sso.choose",
            tabId: 1,
            offerId: offer!.id,
            selection: { kind: "native", route: "passkey" },
          }),
        ).toEqual({ ok: true });
      };
      return { manual, methods, logInNow, pickPasskey };
    }
    /** The site only fills, so the page starts nothing by itself. */
    const fillOnly = (h: ReturnType<typeof start>["h"]) => {
      h.settings.settings.sitePagePermissions = [
        { hostname: "login.example", includeSubdomains: false, permissions: { "sign-in": "fill" } },
      ];
    };

    it.each(["fills only", "is paused"])(
      "ends a picked passkey on a site that %s, and offers the other methods next",
      async (site) => {
        const started = start(without);
        const { h } = started;
        const { manual, methods, logInNow, pickPasskey } = popupOf(started);
        if (site === "is paused") await setPause(h, true);
        else fillOnly(h);
        expect(await h.signIn()).toMatchObject({ ok: false });
        fake.state.onReconnect = () => h.hello();
        expect(await logInNow("first")).toEqual({ ok: true, state: "choosing" });
        await pickPasskey();
        await vi.waitFor(async () =>
          expect(await manual()).toMatchObject({
            status: { requestId: "first", state: "blocked", reason: "no-route" },
          }),
        );
        expect(executed()).toEqual([]);
        expect(await logInNow("second")).toEqual({ ok: true, state: "choosing" });
        expect(await methods()).toMatchObject({ passkey: false, password: true });
      },
    );
    it.each(["with", "without"])(
      "answers the page's own request that came during the repair, for an item %s an SSO method",
      async (sso) => {
        const claiming = Promise.withResolvers<void>();
        const started = start(
          without,
          async () => {
            await claiming.promise;
            return { outcome: "not-due" };
          },
          sso === "with",
        );
        const { h, generation } = started;
        const { logInNow, pickPasskey } = popupOf(started);
        fillOnly(h);
        expect(await h.signIn()).toMatchObject({ ok: false });
        fake.state.onReconnect = () => h.hello();
        const pressed = logInNow("first");
        if (sso === "with") {
          expect(await pressed).toEqual({ ok: true, state: "choosing" });
          await pickPasskey();
        }
        await vi.waitFor(() => expect(generation.claimRepair).toHaveBeenCalledOnce());
        let decided: ConditionalDecision | undefined;
        void h.login
          .conditionalRequest({
            tabId: 1,
            origin,
            documentId: "synthetic-document",
            signal: new AbortController().signal,
          })
          .then((value) => (decided = value));
        await vi.advanceTimersByTimeAsync(100);
        claiming.resolve();
        await vi.waitFor(() =>
          expect(decided).toMatchObject({ kind: "answer", item: { connectionId, itemId } }),
        );
        expect(executed()).toEqual([]);
      },
    );
    it("offers the methods on a site paused after the chooser picked the passkey", async () => {
      const started = start(withButton);
      const { h } = started;
      const { methods, logInNow } = popupOf(started);
      expect(await h.hello()).toEqual({ ok: true });
      await setPause(h, true);
      fake.state.onReconnect = () => h.hello();
      expect(await h.hello()).toEqual({ ok: false, reason: "paused" });
      expect(await logInNow("first")).toEqual({ ok: true, state: "choosing" });
      expect(await methods()).toMatchObject({ passkey: true, password: true });
    });
  });
});
