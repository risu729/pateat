import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginChooserRecipe } from "@pateat/contracts";
import { createRecipeRepairs } from "../repair";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, itemId, otherItemId, recipe, target, uriMatch, harness, sender } =
  createRuntimeTestHarness(fake);

// Microsoft asks a signed-in session for the authenticator app's code again on the path of its
// list of accounts, whose button for another account has its branch stored (ADR 0041 section 6).
describe("a code page on the path of a list of accounts (#2665)", () => {
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.observed = ["unique", "missing"];
    fake.state.siteAccount = { ok: true, index: 1 };
  });
  afterEach(() => {
    fake.state.siteAccount = { ok: false };
    fake.state.awaitReply = undefined;
    fake.state.executeReply = undefined;
    fake.state.present = undefined;
    fake.state.extracted = {};
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  const id = `gen-${"a".repeat(32)}`;
  const other = { by: "text" as const, value: "Use another account" };
  const form = (slot: "username" | "totp", input: string, button: string) =>
    parseLoginRecipe({
      ...recipe,
      id,
      slots: [slot],
      steps: [
        { kind: "fill", path: "/signin", fields: [{ slot, target: target(input) }] },
        {
          kind: "click",
          path: "/signin",
          target: target(button),
          purpose: slot === "totp" ? "submit" : "advance",
        },
      ],
    });
  const afterOther = form("username", "email", "next");
  const list: LoginChooserRecipe = {
    version: 1,
    id,
    revision: 1,
    origin,
    layout: "1000",
    chooser: { path: "/signin", other, afterOther },
  };
  const observation = {
    version: 1,
    origin,
    path: "/signin",
    language: "en",
    complete: true,
    candidates: [
      { id: "c1", role: "tel", target: target("code"), label: "Enter code" },
      { id: "c2", role: "button", target: target("verify"), label: "Verify" },
    ],
  };
  /** What a document shows of the recipe's elements, and never the list. */
  const shows = (...present: string[]) => {
    fake.state.present = new Set(present);
    fake.state.awaitReply = (readiness) =>
      readiness.accounts !== true &&
      (readiness as unknown as { targets: { value: string }[] }).targets.every(({ value }) =>
        present.includes(value),
      )
        ? { ok: true }
        : { ok: false, reason: "timeout" };
  };
  function page(generate: LoginGeneration["generate"]) {
    const reports: LoginReport[] = [];
    const service = {
      available: vi.fn<LoginGeneration["available"]>(async () => "sent"),
      generate: vi.fn<LoginGeneration["generate"]>(generate),
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
      judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "signed-in" })),
      slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
    };
    const h = harness(
      { siteDefaults: [], bindings: [] },
      {
        allowedOrigins: [],
        username: true,
        otherUsername: true,
        custom: [],
        generation: service,
        report: (entry) => reports.push(entry),
        repairs: createRecipeRepairs({
          read: async () => fake.state.storage["repairs"],
          write: async (value) => {
            fake.state.storage["repairs"] = value;
          },
        }),
        uris: async () => ({
          ok: true,
          data: uriMatch({
            candidates: [itemId, otherItemId].map((item) => ({
              itemId: item,
              matches: [{ uriIndex: 0, match: 0 as const }],
            })),
          }),
        }),
      },
    );
    const handle = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const response = await handle();
      const field = { id: "login.totp-code", label: "TOTP", name: null, kind: "otp" };
      if (response.ok)
        for (const item of response.catalog.connections[0]!.items) item.fields.push(field as never);
      return response;
    });
    h.fields.mockImplementation(async ({ account, fieldId }) =>
      fieldId === "login.username"
        ? `${account.itemId === itemId ? "a" : "b"}@example.com`
        : "012345",
    );
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.chooser.mockResolvedValue(list);
    h.recipes.starts.mockResolvedValue([
      { path: "/signin", steps: [afterOther.steps[0]!], list: [other] },
    ]);
    fake.state.extracted = { login: { ok: true, observation } };
    /** The page's report that it shows a form without the list. */
    const shown = (documentId?: string) =>
      h.login.handle(
        {
          version: 1,
          type: "login.document.ready",
          token: "synthetic-token",
          shown: { path: "/signin", miss: { missing: [other], status: 200 } },
        },
        sender(documentId ? { documentId } : {}),
      );
    const repairs = () => reports.filter((entry) => entry.type === "repair");
    return { h, service, shown, repairs };
  }

  it("is learned beside the list, then entered for the account it shows", async () => {
    const learned = { ...form("totp", "code", "verify"), revision: 2 };
    shows("code", "verify");
    const { h, service, shown, repairs } = page(async (_request, sent) => {
      sent?.();
      h.recipes.recipe.mockResolvedValue(learned);
      h.recipes.chooser.mockResolvedValue({ ...list, revision: 2 });
      h.recipes.starts.mockResolvedValue([
        { path: "/signin", steps: [learned.steps[0]!, afterOther.steps[0]!], list: [other] },
      ]);
      return { outcome: "recipe", recipe: learned };
    });
    expect(await shown()).toMatchObject({ ok: false, reason: "form-not-ready" });
    await vi.waitFor(() => expect(service.generate).toHaveBeenCalledTimes(1));
    expect(service.generate.mock.calls[0]![0]).toMatchObject({
      observation,
      repair: { recipeId: id, revision: 1 },
    });
    expect(repairs()).toEqual([expect.objectContaining({ recipeId: id, outcome: "due" })]);
    await vi.waitFor(() =>
      expect(fake.state.messages.map((entry) => entry.type)).toContain("login.reconnect"),
    );
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(fake.state.storage["pateat.login-attempts.v5"]).toMatchObject([
        { account: { itemId: otherItemId }, recipeRevision: 2, submissions: 1 },
      ]),
    );
    expect(fake.state.messages.filter((entry) => entry.type === "login.site.account")).toEqual([
      expect.objectContaining({ targets: [], codes: [target("code")] }),
    ]);
  });

  it("holds the site, so a code it refused is not sent again in another tab", async () => {
    shows("code", "verify");
    const { h } = page(async () => ({ outcome: "abstained", reason: "ambiguous" }));
    const code = form("totp", "code", "verify");
    h.recipes.recipe.mockResolvedValue(code);
    h.recipes.starts.mockResolvedValue([
      { path: "/signin", steps: [code.steps[0]!], list: [other] },
    ]);
    const typed = () =>
      fake.state.messages.filter((entry) => entry.type === "login.execute") as unknown as {
        codeStart?: string;
      }[];
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(typed().map(({ codeStart }) => codeStart)).toEqual(["step-totp", "step-totp"]),
    );
    const held = () => fake.state.session["pateat.login-code-starts.v1"];
    expect(held()).toEqual([expect.objectContaining({ site: "login.example" })]);
    // The tab closes with the code page still there, and another one opens it.
    for (const listener of fake.state.removed) listener(1);
    expect(await h.hello({ tab: { id: 2, incognito: false }, documentId: "second" })).toEqual({
      ok: false,
      reason: "not-started",
    });
    expect(typed()).toHaveLength(2);
  });

  it.each([
    ["value-mismatch", "code-page", "watching"],
    ["value-mismatch", "code-sent", "watching"],
    ["wrong-account", undefined, "blocked"],
  ])(
    "holds nothing where its page takes nothing of the code: %s %s",
    async (reason, detail, state) => {
      shows("code", "verify");
      const { h } = page(async () => ({ outcome: "abstained", reason: "ambiguous" }));
      const code = form("totp", "code", "verify");
      h.recipes.recipe.mockResolvedValue(code);
      h.recipes.starts.mockResolvedValue([
        { path: "/signin", steps: [code.steps[0]!], list: [other] },
      ]);
      fake.state.executeReply = { ok: false, reason, ...(detail ? { detail } : {}) };
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() =>
        expect(fake.state.storage["pateat.login-attempts.v5"]).toMatchObject([{ state }]),
      );
      expect(fake.state.session["pateat.login-code-starts.v1"]).toEqual([]);
      const [fill] = fake.state.messages.filter((entry) => entry.type === "login.execute");
      expect(fill).toMatchObject({
        codeStart: "step-totp",
        account: { username: "b@example.com" },
      });
      // Another account on the page ends the login: no switch is pressed there.
      expect(fill).not.toHaveProperty("otherSwitch");
    },
  );

  it("is not sent where a signed-in marker of the branch shows", async () => {
    shows("code", "verify", "sign-out");
    const { h, service, shown, repairs } = page(async () => ({
      outcome: "abstained",
      reason: "ambiguous",
    }));
    h.recipes.chooser.mockResolvedValue({
      ...list,
      chooser: {
        ...list.chooser,
        afterOther: { ...afterOther, completion: [{ target: target("sign-out") }] },
      },
    });
    await shown();
    await vi.waitFor(() =>
      expect(repairs()).toEqual([
        expect.objectContaining({ outcome: "skipped", reason: "signed-in" }),
      ]),
    );
    expect(service.generate).not.toHaveBeenCalled();
  });

  it("is not sent where the form of the other account's branch came by then", async () => {
    shows();
    const { h, service, shown, repairs } = page(async () => ({
      outcome: "abstained",
      reason: "ambiguous",
    }));
    // Only the check before a page is sent reads every layout of the list.
    const choosers = vi.fn(async () => {
      shows("email", "next");
      return [{ recipe: list }];
    });
    Object.assign(h.recipes, { choosers });
    await shown();
    await vi.waitFor(() =>
      expect(repairs()).toEqual([
        expect.objectContaining({ outcome: "skipped", reason: "branch" }),
      ]),
    );
    expect(service.generate).not.toHaveBeenCalled();
  });

  it("is not sent while the button's branch is still to learn", async () => {
    shows("code", "verify");
    const { h, service, shown, repairs } = page(async () => ({
      outcome: "abstained",
      reason: "ambiguous",
    }));
    const choosers = vi.fn(async () => [
      { recipe: list },
      { recipe: { ...list, layout: "2000", chooser: { path: "/signin", other } } },
    ]);
    Object.assign(h.recipes, { choosers });
    await shown();
    await vi.waitFor(() => expect(choosers).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(repairs()).toEqual([]);
    expect(service.generate).not.toHaveBeenCalled();
  });
});
