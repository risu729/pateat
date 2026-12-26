import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginChooserRecipe, type LoginStep } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, connectionId, itemId, otherItemId, target, uriMatch, harness } =
  createRuntimeTestHarness(fake);

const id = "gen-synthetic-chooser";
const other = { by: "text" as const, value: "Log in to another account" };
const proceed = { by: "text" as const, value: "Log in" };
const form = (layout: string, email = "email", button = "next") =>
  parseLoginRecipe({
    version: 1,
    id,
    revision: 1,
    origin,
    layout,
    pageKind: "sign-in",
    slots: ["username"],
    steps: [
      {
        kind: "fill",
        path: "/signin",
        fields: [{ slot: "username", target: target(email) }],
        effect: "prepare",
      },
      { kind: "click", path: "/signin", target: target(button), purpose: "advance" },
    ],
    maxSubmissions: 1,
  });
const afterOther = form("1000");
/** As ChatGPT's list: a button for the account it shows, and one for another account. */
const chooser: LoginChooserRecipe = {
  version: 1,
  id,
  revision: 1,
  origin,
  layout: "1000",
  chooser: { path: "/signin", other, continue: proceed, afterOther },
};
/** Older layouts of the same list: the first had no button for another account. */
const middle: LoginChooserRecipe = {
  ...chooser,
  layout: "700",
  chooser: {
    path: "/signin",
    other: { by: "text", value: "Switch user" },
    continue: proceed,
    afterOther: form("700", "email", "old-next"),
  },
};
const older: LoginChooserRecipe = {
  ...chooser,
  layout: "500",
  chooser: { path: "/signin", continue: proceed },
};

// ChatGPT's form opens in a dialog in front of its hidden list, while the site's header and
// sidebar still show buttons with the words of the list's own "Log in" (#1670, 2026-12-26).
describe("the form for another account in front of the list (ADR 0028)", () => {
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.chosen = { ok: true, click: "other" };
    fake.state.extracted = {};
  });
  afterEach(() => {
    fake.state.awaitReply = undefined;
    fake.state.present = undefined;
    fake.state.onReconnect = undefined;
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  const attempts = () => fake.state.storage["pateat.login-attempts.v5"];
  const types = () => fake.state.messages.map((entry) => entry.type);
  /** The page shows these elements and buttons; `listed` for an account listed by email. */
  const shows = (elements: string[], listed = false) => {
    const shown = new Set(elements);
    fake.state.present = shown;
    fake.state.awaitReply = (readiness) => {
      const { targets, accounts } = readiness as unknown as {
        targets: { value: string }[];
        accounts?: true;
      };
      const there = ({ value }: { value: string }) => shown.has(value);
      return { ok: accounts ? listed || targets.some(there) : targets.every(there) };
    };
  };
  const page = (items = [itemId]) => {
    const h = harness(
      { siteDefaults: [], bindings: [] },
      {
        allowedOrigins: [],
        username: true,
        otherUsername: true,
        uris: async () => ({
          ok: true,
          data: uriMatch({
            candidates: items.map((item) => ({
              itemId: item,
              matches: [{ uriIndex: 0, match: 0 as const }],
            })),
          }),
        }),
      },
    );
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.chooser.mockResolvedValue(chooser);
    h.recipes.starts.mockResolvedValue([
      { path: "/signin", steps: [afterOther.steps[0]!], list: [other, proceed] },
    ]);
    return { h };
  };
  const filled = () =>
    fake.state.messages.flatMap((entry) => {
      if (entry.type !== "login.execute") return [];
      const { step } = (entry as unknown as { operation: { step: LoginStep } }).operation;
      return step.kind === "fill" ? step.fields.map((field) => field.target.value) : [];
    });

  it("fills the form although a button elsewhere has the words of the list's", async () => {
    shows(["email", "next", proceed.value]);
    const { h } = page();
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(filled()).toEqual(["email"]));
    expect(types()).not.toContain("login.choose");
    expect(attempts()).toMatchObject([{ chooser: { click: "other-shown" } }]);
  });

  it("fills it for the account picked in the popup", async () => {
    shows(["email", "next", proceed.value]);
    const { h } = page([itemId, otherItemId]);
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    fake.state.onReconnect = () => h.hello();
    expect(
      await h.login.handle(
        {
          version: 1,
          type: "login.choice.pick",
          tabId: 1,
          documentId: "synthetic-document",
          connectionId,
          itemId: otherItemId,
          makeDefault: false,
        },
        {
          id: "synthetic-extension",
          url: "chrome-extension://synthetic-extension/popup.html",
        } as never,
      ),
    ).toEqual({ ok: true });
    await vi.waitFor(() => expect(filled()).toEqual(["email"]));
    expect(attempts()).toMatchObject([
      { account: { itemId: otherItemId }, chooser: { click: "other-shown" } },
    ]);
  });

  it.each([
    ["its button for another account shows", [other.value], false],
    ["it lists an account by email", [], true],
  ])("still clicks on the list while %s", async (_name, buttons, listed) => {
    shows(["email", "next", proceed.value, ...buttons], listed);
    expect(await page().h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ chooser: { click: "other" } }]));
  });

  it.each([
    ["the branch where the recipe's own form does not show", [], "email", true],
    ["the recipe's own form where it shows too", ["own-email", "own-next"], "own-email", false],
    ["the list while its button shows", [other.value], undefined, true],
  ])("takes, in a recipe that also holds a form, %s", async (_name, more, field, onChooser) => {
    shows(["email", "next", proceed.value, ...more]);
    const { h } = page();
    h.recipes.recipe.mockResolvedValue(form("2000", "own-email", "own-next"));
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(types()).toContain("login.execute"));
    expect(filled()[0]).toBe(field);
    const [attempt] = attempts() as unknown as [object];
    expect("chooser" in attempt).toBe(onChooser);
  });

  it.each([
    ["the layout whose form shows", [], false],
    ["the recipe's own form where that shows", ["own-email", "own-next"], true],
  ])(
    "takes, beside older layouts, one with its only button shown, %s",
    async (_name, more, own) => {
      shows(["email", "next", proceed.value, ...more]);
      const { h } = page();
      if (own) h.recipes.recipe.mockResolvedValue(form("2000", "own-email", "own-next"));
      Object.assign(h.recipes, {
        choosers: vi.fn(async () => [
          { recipe: older, language: "en" as const, createdAt: 500 },
          { recipe: middle, language: "en" as const, createdAt: 700 },
          { recipe: chooser, language: "en" as const, createdAt: 1000 },
        ]),
      });
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(filled()).toEqual([own ? "own-email" : "email"]));
      if (!own)
        expect(attempts()).toMatchObject([{ layout: "1000", chooser: { click: "other-shown" } }]);
    },
  );

  it("clicks on the list while the button of another layout for another account shows", async () => {
    shows(["email", "next", proceed.value, "Switch user"]);
    const { h } = page();
    h.recipes.chooser.mockImplementation(async (...args: unknown[]) =>
      args[3] === "700" ? middle : chooser,
    );
    Object.assign(h.recipes, {
      choosers: vi.fn(async () => [
        { recipe: middle, language: "en" as const, createdAt: 700 },
        { recipe: chooser, language: "en" as const, createdAt: 1000 },
      ]),
    });
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(attempts()).toMatchObject([{ layout: "700", chooser: { click: "other" } }]),
    );
  });
});
