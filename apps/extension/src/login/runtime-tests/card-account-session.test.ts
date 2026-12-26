import { describe, expect, it, vi } from "vitest";
import type { DetailLink, LoginOperation } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { confirmationFixture } = await import("./confirmation-fixture");
const {
  harness,
  recipe,
  origin,
  itemId,
  otherItemId,
  connectionId,
  userId,
  uriMatch,
  uris,
  cached,
  stored,
  authenticated,
  settled,
} = confirmationFixture(fake);
type H = ReturnType<typeof harness>;
type Live = NonNullable<Parameters<typeof harness>[1]>;

// ADR 0035 amendment of 2026-12-26: whose card verification form a page is in a tab where no
// login of its origin ran, as a new tab while the site's session still holds
// (`runtime/card-account.ts`). Synthetic logins and items only.

const cardId = "80000000-0000-4000-8000-0000000000c1";
const extraItems = [
  {
    id: cardId,
    custom: [],
    note: true as const,
    builtin: [
      { id: "card.number", label: "Number", kind: "hidden" as const },
      { id: "card.expMonth", label: "Month", kind: "text" as const },
      { id: "card.expYear", label: "Year", kind: "text" as const },
      { id: "card.code", label: "Code", kind: "hidden" as const },
    ],
  },
];
const links = (login = itemId): DetailLink[] =>
  (
    [
      ["card-expiry", "card.expMonth"],
      ["card-code", "card.code"],
    ] as const
  ).map(([detail, field]) => ({
    origin,
    provider: "bitwarden",
    server: "cloud-us",
    userId,
    itemId: login,
    detail,
    source: { itemId: cardId, field },
  }));
const names = { [itemId]: "holder@mail.example", [otherItemId]: "other@mail.example" };
const both: Live["uris"] = async (_connection, url) => ({
  ok: true as const,
  data: uriMatch({
    targetOrigin: new URL(url).origin,
    candidates: [itemId, otherItemId].map((id) => ({
      itemId: id,
      matches: [{ uriIndex: 0, match: 0 }],
    })),
  }),
});
/** What the page says of an account: its username `shown`, or that it shows another one. */
function says({ shown, other = false }: { shown?: string | undefined; other?: boolean } = {}) {
  fake.state.signs = (message) => ({
    password: false,
    code: false,
    captcha: false,
    invalid: false,
    alert: false,
    username:
      shown !== undefined &&
      (message["account"] as { username?: string } | undefined)?.username === shown,
    ...(other ? { other: true } : {}),
  });
}
const card = "/card-check";
/** The tab goes to `path`, in a document that announces itself. */
async function goes(h: H, path: string, from: Record<string, unknown> = {}) {
  fake.state.pageUrl = `${origin}${path}`;
  fake.state.observedPath = path;
  await h.hello({ documentId: `document${path.replace("/", "-")}`, ...from }, false);
}
/** A tab without a login on the card's page, which shows a signed-in marker while `marker`. */
async function open({ marker = true, live = {} as Live } = {}) {
  const ready = vi.fn<(tabId: number) => void>();
  const h = harness(
    { detailLinks: [...links(), ...links(otherItemId)] },
    {
      uris,
      username: true,
      otherUsername: true,
      extraItems,
      cardPage: { ready, holdsCode: async () => false },
      ...live,
    },
  );
  h.recipes.recipe.mockResolvedValue(undefined);
  h.recipes.routes.mockResolvedValue([recipe]);
  h.fields.mockImplementation(
    async ({ account }) => names[account.itemId as keyof typeof names] ?? "synthetic",
  );
  fake.state.present = new Set(marker ? ["authenticated"] : []);
  await goes(h, card);
  return { h, ready };
}
const account = (h: H, page = `${origin}${card}`) => h.login.card.account(1, page);

describe("a card verification form in a tab without a login", () => {
  it("is of the page's only matching account while it shows a signed-in marker", async () => {
    says();
    const { h, ready } = await open();
    const found = (await account(h))!;
    expect(found).toMatchObject({
      owner: { origin, itemId, userId },
      connectionId,
      linked: { connectionId, itemId: cardId },
      chosen: true,
    });
    expect(found).not.toHaveProperty("loginId");
    expect(h.login.card.free(1, "document-card-check", found)).toBe(true);
    // Its page is known only once it announced itself, so the card's fill is told then.
    expect(ready).toHaveBeenCalledWith(1);
    // Signed out meanwhile.
    fake.state.present = new Set();
    expect(await account(h)).toBeUndefined();
  });

  it("is of nobody without a marker, unless a verification is known on its path", async () => {
    says();
    const { h } = await open({ marker: false });
    expect(await account(h)).toBeUndefined();
    const confirm = cached();
    h.recipes.routes.mockResolvedValue([
      { ...confirm, steps: confirm.steps.map((step) => ({ ...step, path: card })) } as never,
    ]);
    expect(await account(h)).toMatchObject({ owner: { itemId } });
  });

  it("is of nobody where the page shows another account than its only matching one", async () => {
    says({ other: true });
    const { h } = await open();
    expect(await account(h)).toBeUndefined();
    says();
    expect(await account(h)).toBeDefined();
  });

  it("is of the one of two accounts that the page shows, read anew each time", async () => {
    says({ shown: names[otherItemId] });
    const { h } = await open({ marker: false, live: { uris: both } });
    expect(await account(h)).toMatchObject({ owner: { itemId: otherItemId } });
    says({ shown: names[itemId] });
    expect(await account(h)).toMatchObject({ owner: { itemId } });
    // Neither shows: it may be either's.
    says();
    fake.state.present = new Set(["authenticated"]);
    expect(await account(h)).toBeUndefined();
  });

  it("is of nobody on a page the tab does not show, or no page announced", async () => {
    says();
    const { h } = await open();
    expect(await account(h, `${origin}/other`)).toBeUndefined();
    expect(await account(h, "https://card.login.example/check")).toBeUndefined();
    expect(await h.login.card.account(2, `${origin}${card}`)).toBeUndefined();
    fake.state.tabUrls[1] = `${origin}/home`;
    expect(await account(h)).toBeUndefined();
  });

  it("is of nobody in a private window that automatic login is off in", async () => {
    says();
    const { h } = await open();
    fake.state.incognito.add(1);
    await goes(h, card, { documentId: "private", tab: { id: 1, incognito: true } });
    expect(await account(h)).toBeDefined();
    delete h.settings.settings.loginInPrivateWindows;
    expect(await account(h)).toBeUndefined();
  });

  it("is of nobody once a login of the origin runs in the tab, which holds it", async () => {
    says();
    const { h } = await open();
    const found = (await account(h))!;
    const held = Promise.withResolvers<void>();
    fake.state.onExecute = () => held.promise;
    h.recipes.recipe.mockResolvedValue(recipe);
    fake.state.present = new Set(["password", "login"]);
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.observedPath = "/signin";
    void h.hello({ documentId: "document-signin" });
    await vi.waitFor(async () => expect(await h.login.active()).toBe(true));
    expect(h.login.card.free(1, "document-signin", found)).toBe(false);
    expect(await account(h, `${origin}/signin`)).toBeUndefined();
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as LoginOperation).step.kind === "click")
        fake.state.present = new Set(["authenticated"]);
    };
    held.resolve();
    await settled(h);
  });
});

describe("a card verification form on another host than the tab's login", () => {
  const host = "https://card.login.example";
  /** The tab's confirmed login does not match `host`, which the other item alone does. */
  async function elsewhere(shown?: string) {
    const live: Live = {
      extraItems,
      username: true,
      otherUsername: true,
      uris: async (_connection, url) => ({
        ok: true as const,
        data: uriMatch({
          targetOrigin: new URL(url).origin,
          ...(new URL(url).origin === host
            ? { candidates: [{ itemId: otherItemId, matches: [{ uriIndex: 0, match: 0 }] }] }
            : {}),
        }),
      }),
    };
    const { h } = await authenticated(live);
    expect(stored()).toHaveLength(1);
    h.fields.mockImplementation(
      async (read) => names[read.account.itemId as keyof typeof names] ?? "synthetic",
    );
    h.recipes.routes.mockResolvedValue([{ ...recipe, origin: host }]);
    h.recipes.recipe.mockResolvedValue(undefined);
    fake.state.present = new Set(["authenticated"]);
    says(shown === undefined ? {} : { shown });
    fake.state.pageUrl = `${host}/check`;
    fake.state.observedPath = "/check";
    await h.hello({ documentId: "card-host", origin: host, url: `${host}/check` }, false);
    return h;
  }

  it("is not of the page's only account, as the login may be its session's", async () => {
    expect(await account(await elsewhere(), `${host}/check`)).toBeUndefined();
  });

  it("is of the account the page shows", async () => {
    expect(await account(await elsewhere(names[otherItemId]), `${host}/check`)).toMatchObject({
      owner: { itemId: otherItemId, origin: host },
    });
  });
});
