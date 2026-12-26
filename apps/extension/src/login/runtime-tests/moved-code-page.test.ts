import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe, type LoginStep } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { codeStartFixture } = await import("./code-start-fixture");
const {
  origin,
  itemId,
  otherItemId,
  target,
  recipe,
  uriMatch,
  sentHandler,
  executed,
  shows,
  codePage,
  start,
  status,
} = codeStartFixture(fake);

// OpenAI's sign-in of 2026-12-26 (#1670), with synthetic pages: a login on one site ends as its
// last press moves the tab to another one, whose page asks for a second mailed code. That origin
// has a recipe for the address and one for the password, and two items match both sites.
const chat = "https://chat.example";
const steps = {
  address: [
    {
      kind: "fill" as const,
      path: "/signin",
      fields: [{ slot: "username", target: target("email") }],
    },
    {
      kind: "click" as const,
      path: "/signin",
      target: target("next"),
      purpose: "advance" as const,
    },
  ],
};
const own = parseLoginRecipe({ ...recipe, id: "synthetic-chat", origin: chat });
const password = parseLoginRecipe(recipe);
const address = parseLoginRecipe({
  ...recipe,
  id: "synthetic-address",
  slots: ["username"],
  steps: steps.address,
});

describe("a second mailed code on the site a login moved to (#1670)", () => {
  beforeEach(() => {
    fake.state.extracted = {
      "signed-in": {
        ok: true,
        observation: {
          version: 1,
          origin,
          path: "/verify",
          language: "en",
          complete: true,
          candidates: [{ id: "c1", role: "button", target: target("confirm"), label: "Continue" }],
        },
      },
    };
  });
  afterEach(() => {
    fake.state.siteAccount = { ok: false };
  });

  it("is learned, waited for and typed with the account of the login that moved there", async () => {
    let known: LoginRecipe[] = [password, address];
    const learned = parseLoginRecipe({
      ...address,
      revision: address.revision + 1,
      handlers: [sentHandler],
    });
    const judge = vi.fn<LoginGeneration["judge"]>(async (...args) => {
      args[4]?.();
      known = [password, learned];
      return { verdict: "challenge" };
    });
    const run = start(
      known,
      {
        allowedOrigins: [],
        otherUsername: true,
        uris: async (_connection, url) => ({
          ok: true,
          data: uriMatch({
            targetOrigin: new URL(url).origin,
            candidates: [itemId, otherItemId].map((id) => ({
              itemId: id,
              matches: [{ uriIndex: 0, match: 0 as const }],
            })),
          }),
        }),
        generation: {
          available: vi.fn<LoginGeneration["available"]>(async () => true),
          generate: vi.fn<LoginGeneration["generate"]>(),
          generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
          slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
          judge,
          pullRecipes: vi.fn(async () => undefined),
        } as never,
      },
      {},
      { siteDefaults: [], bindings: [] },
    );
    const { h, waits } = run;
    const at = (from: string) => (from === chat ? [own] : known);
    h.recipes.recipe.mockImplementation(async (from: string, path: string, id?: string) =>
      at(from).find((used) => (id === undefined ? used.steps[0]!.path === path : used.id === id)),
    );
    h.recipes.routes.mockImplementation(async (from: string) => at(from));
    const { handlers } = start([learned]).h.recipes as unknown as {
      handlers: (origin: string, path: string) => Promise<LoginRecipe[]>;
    };
    Object.assign(h.recipes, {
      handlers: async (from: string, path: string) =>
        at(from).includes(learned) ? handlers(from, path) : [],
    });
    // The other item's code: each mailed code names the address it went to.
    h.fields.mockImplementation(async ({ account, fieldId }) =>
      fieldId === "login.username"
        ? account.itemId === otherItemId
          ? "person@example.com"
          : "usual@example.com"
        : "synthetic-secret",
    );
    const say = (from: string, documentId: string, message: Record<string, unknown>) =>
      h.login.handle({ version: 1, token: "synthetic-token", ...message }, {
        id: "synthetic-extension",
        origin: from,
        frameId: 0,
        documentId,
        url: `${from}${fake.state.observedPath}`,
        tab: { id: 1, incognito: false },
      } as never);

    // The first site shows the other account's address, as after the person's pick there.
    shows("/signin", ["email", "password", "login"]);
    fake.state.tabUrls[1] = `${chat}/signin`;
    fake.state.siteAccount = { ok: true, index: 1 };
    fake.state.onExecute = (message) =>
      (message["operation"] as { step: LoginStep }).step.kind === "click"
        ? new Promise(() => undefined)
        : Promise.resolve();
    expect(
      await say(chat, "first", { type: "login.document.ready", start: { path: "/signin" } }),
    ).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toContain("click:login"));
    fake.state.messages = [];

    // Its press moves the tab: the code page names no account in a field.
    fake.state.siteAccount = { ok: false };
    shows("/verify", codePage);
    fake.state.tabUrls[1] = `${origin}/verify`;
    fake.state.signs = {
      password: false,
      code: true,
      captcha: false,
      invalid: false,
      alert: false,
    };
    const ready = (handler?: string) =>
      say(origin, "moved", {
        type: "login.document.ready",
        ...(handler ? { start: { path: "/verify", handler } } : {}),
      });
    fake.state.onReconnect = async () => {
      await ready();
      return ready("sent-code");
    };
    expect(await ready()).toMatchObject({ ok: false });
    expect(status()).toMatchObject([{ state: "blocked", outcome: "left-origin" }]);
    await say(origin, "moved", {
      type: "login.document.code-field",
      path: "/verify",
      field: { target: target("code"), sent: true, start: "sent-code", length: 6 },
    });

    await vi.waitFor(
      () =>
        expect(status()).toContainEqual(
          expect.objectContaining({
            recipeId: address.id,
            startHandler: 0,
            account: expect.objectContaining({ origin, itemId: otherItemId }),
          }),
        ),
      { timeout: 10_000 },
    );
    await vi.waitFor(() => expect(executed()).toEqual(["sent-code:482913", "click:confirm"]), {
      timeout: 10_000,
    });
    expect(judge).toHaveBeenCalledOnce();
    expect(judge.mock.calls[0]![0]).toBe(address.id);
    // The wait on the second site stood before the judge was asked, and only that one there.
    const there = waits.registerCodeWait.mock.calls.flatMap(([ask], index) =>
      ask.origin === origin ? [waits.registerCodeWait.mock.invocationCallOrder[index]!] : [],
    );
    expect(there).toHaveLength(1);
    expect(there[0]).toBeLessThan(judge.mock.invocationCallOrder[0]!);
  }, 30_000);
});
