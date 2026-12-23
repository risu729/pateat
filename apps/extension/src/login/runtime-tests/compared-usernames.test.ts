// The usernames compared with a page to choose an account (ADR 0028), read one at a time
// from the local vault or together from one that is not local.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginChooserRecipe } from "@pateat/contracts";
import { RemoteReadError, type PageUsernameSource } from "../vault";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, itemId, otherItemId, uriMatch, liveDefault, harness, recipe, target } =
  createRuntimeTestHarness(fake);

const other = { by: "text" as const, value: "Sign in with another profile" };
const chooser: LoginChooserRecipe = {
  version: 1,
  id: "gen-synthetic-chooser",
  revision: 1,
  origin,
  layout: "1000",
  chooser: { path: "/signin", other },
};
const matches = [{ uriIndex: 0, match: 0 as const }];
const both = uriMatch({
  candidates: [
    { itemId, matches },
    { itemId: otherItemId, matches },
  ],
});
const own = "own@example.com";
const named = (id: string) => (id === itemId ? own : "other@example.com");

function onList(usernames?: PageUsernameSource) {
  const h = harness(
    { siteDefaults: [liveDefault()], bindings: [] },
    {
      allowedOrigins: [],
      username: true,
      otherUsername: true,
      uris: async () => ({ ok: true, data: both }),
      ...(usernames ? { usernames } : {}),
    },
  );
  h.fields.mockImplementation(async ({ account }) => named(account.itemId));
  h.recipes.recipe.mockResolvedValue(undefined);
  h.recipes.chooser.mockResolvedValue(chooser);
  h.recipes.starts.mockResolvedValue([{ path: "/signin", steps: [], list: [other] }]);
  return h;
}
const sent = (type: string) =>
  (fake.state.messages as unknown as { type: string; list?: Record<string, unknown> }[]).filter(
    (message) => message.type === type,
  );
const asked = (usernames: ReturnType<typeof vi.fn<PageUsernameSource>>) =>
  usernames.mock.calls.map(([reads]) => reads.map((read) => read.itemId));

describe("the usernames compared on a chooser's list", () => {
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.present = new Set();
    fake.state.chosen = { ok: true, click: "entry" };
  });
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  it("come one at a time from the local vault", async () => {
    const h = onList();
    expect(await h.hello()).toEqual({ ok: true });
    expect(sent("login.choose")[0]?.list).toMatchObject({
      username: own,
      others: ["other@example.com"],
      othersComplete: true,
    });
    const read = h.fields.mock.calls.map(([{ account, fieldId }]) => [account.itemId, fieldId]);
    expect(read.slice(0, 2)).toEqual([
      [itemId, "login.username"],
      [otherItemId, "login.username"],
    ]);
  });

  it("come together, with the login's own again, once that is an email address", async () => {
    const usernames = vi.fn<PageUsernameSource>(async (reads) =>
      reads.map((read) => named(read.itemId)),
    );
    const h = onList(usernames);
    expect(await h.hello()).toEqual({ ok: true });
    expect(sent("login.choose")[0]?.list).toMatchObject({
      username: own,
      others: ["other@example.com"],
      othersComplete: true,
    });
    expect(asked(usernames).slice(0, 2)).toEqual([[itemId], [itemId, otherItemId]]);
    expect(h.fields.mock.calls.map(([{ fieldId }]) => fieldId)).not.toContain("login.username");
  });

  it("are only the login's own when that is no email address", async () => {
    const usernames = vi.fn<PageUsernameSource>(async () => ["synthetic-name"]);
    expect(await onList(usernames).hello()).toEqual({ ok: true });
    expect(sent("login.choose")[0]?.list).toMatchObject({ username: "synthetic-name", others: [] });
    expect(new Set(asked(usernames).flat())).toEqual(new Set([itemId]));
  });

  it("are incomplete when one account has none it may use", async () => {
    const usernames = vi.fn<PageUsernameSource>(async (reads) =>
      reads.map((read) => (read.itemId === itemId ? own : undefined)),
    );
    expect(await onList(usernames).hello()).toEqual({ ok: true });
    expect(sent("login.choose")[0]?.list).toMatchObject({ others: [], othersComplete: false });
  });

  it.each<[string, () => Promise<(string | undefined)[]>]>([
    ["fails", async () => Promise.reject(new RemoteReadError(false))],
    ["expires", async () => Promise.reject(new RemoteReadError(true))],
    ["finds another username of the login's own", async () => ["new@example.com", "b@example.com"]],
  ])("are not compared when the second read %s", async (_how, second) => {
    const usernames = vi
      .fn<PageUsernameSource>()
      .mockResolvedValueOnce([own])
      .mockImplementation(second);
    const h = onList(usernames);
    expect(await h.hello()).toMatchObject({ ok: false });
    expect(usernames).toHaveBeenCalledTimes(2);
    expect(sent("login.choose")).toEqual([]);
    expect(sent("login.execute")).toEqual([]);
  });
});

describe("the value a page set in its username input", () => {
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.present = undefined;
  });
  afterEach(() => {
    fake.state.siteAccount = { ok: false };
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  it.each([
    ["one at a time", false],
    ["together", true],
  ])("keeps the place of an account without a username, read %s", async (_how, together) => {
    const usernames = vi.fn<PageUsernameSource>(async (reads) =>
      reads.map((read) => named(read.itemId)),
    );
    const h = harness(
      { siteDefaults: [], bindings: [] },
      {
        allowedOrigins: [],
        otherUsername: true,
        uris: async () => ({ ok: true, data: both }),
        ...(together ? { usernames } : {}),
      },
    );
    h.fields.mockImplementation(async ({ account }) => named(account.itemId));
    h.recipes.recipe.mockResolvedValue(
      parseLoginRecipe({
        ...recipe,
        slots: ["username", "password"],
        steps: [
          {
            kind: "fill",
            path: "/signin",
            fields: [
              { slot: "username", target: target("email") },
              { slot: "password", target: target("password") },
            ],
          },
          recipe.steps[1]!,
        ],
      }),
    );
    fake.state.siteAccount = { ok: true, index: 1 };
    await h.hello();
    expect(sent("login.site.account")).toMatchObject([{ usernames: ["", "other@example.com"] }]);
    await vi.waitFor(() =>
      expect(fake.state.storage["pateat.login-attempts.v5"]).toMatchObject([
        { account: { itemId: otherItemId } },
      ]),
    );
    expect(usernames.mock.calls.map(([reads]) => reads.length)).toEqual(together ? [1] : []);
  });
});
