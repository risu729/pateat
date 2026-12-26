import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginStep } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
import type { Runtime } from "../runtime/state";
const runtimes = vi.hoisted(() => [] as Runtime[]);
vi.mock("../runtime/state", async (importActual) => {
  const actual = await importActual<typeof import("../runtime/state")>();
  return {
    ...actual,
    createRuntimeState: (...args: Parameters<typeof actual.createRuntimeState>) => {
      const rt = actual.createRuntimeState(...args);
      runtimes.push(rt);
      return rt;
    },
  };
});
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { createRecipeRepairs } = await import("../repair");
const { noteMovedAccount, movedAccount, startMovedAccount } =
  await import("../runtime/moved-account");
const { origin, connectionId, itemId, otherItemId, recipe, uriMatch, harness, liveDefault } =
  createRuntimeTestHarness(fake);

// A login whose last step moved its tab to another site's page, as `chatgpt.com` to
// `auth.openai.com` (#1670): the login that starts there goes on with the same account where
// several match (ADR 0028 amendment of 2026-12-26).
const auth = "https://auth.other.example";
const quiet = { password: false, code: false, captcha: false, invalid: false, alert: false };

// The SSO check of an announced page chooses an account before its form is known (ADR 0085).
describe.each([
  ["without SSO", undefined],
  [
    "with SSO",
    {
      describe: vi.fn(async () => ({ ok: true, data: { methods: [], candidates: [] } })),
      candidates: vi.fn(async () => ({ ok: true, data: { candidates: [] } })),
      validate: vi.fn(async () => ({ ok: true, data: { candidates: [] } })),
    },
  ],
])("the account of a login whose tab moved to another site, %s", (_name, sso) => {
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0)) for (const tab of [1, 2]) listener(tab);
    fake.state.siteAccount = { ok: false };
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.observedPath = "/signin";
    fake.state.signs = undefined;
    fake.state.onExecute = undefined;
    fake.state.onReconnect = undefined;
    fake.state.tabUrls = {};
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.present = undefined;
    // The first page shows the other item's address; the second shows none.
    fake.state.siteAccount = { ok: true, index: 1 };
    // The sign-in button never answers: the tab moves on meanwhile.
    fake.state.onExecute = (message) =>
      (message["operation"] as { step: LoginStep }).step.kind === "click"
        ? new Promise(() => undefined)
        : Promise.resolve();
  });
  const executed = () => fake.state.messages.filter((entry) => entry.type === "login.execute");
  const attempts = () =>
    (fake.state.storage["pateat.login-attempts.v5"] ?? []) as {
      state: string;
      outcome?: string;
      account: { origin: string; itemId: string };
    }[];
  const there = () => attempts().find((entry) => entry.account.origin === auth);
  const refused = { ok: false, reason: "account-ambiguous" };

  /** Two items match both sites, and the first site's login pressed its button. */
  async function pressed(
    settings: Parameters<typeof harness>[0] = {},
    matches = (_url: string) => [itemId, otherItemId],
    live: Parameters<typeof harness>[1] = {},
  ) {
    const reports: LoginReport[] = [];
    const h = harness(
      { siteDefaults: [], bindings: [], ...settings },
      {
        allowedOrigins: [],
        username: true,
        otherUsername: true,
        report: (entry) => reports.push(entry),
        uris: async (_connection, url) => ({
          ok: true,
          data: uriMatch({
            targetOrigin: new URL(url).origin,
            candidates: matches(url).map((id) => ({
              itemId: id,
              matches: [{ uriIndex: 0, match: 0 as const }],
            })),
          }),
        }),
        ...(sso ? { sso: sso as never } : {}),
        ...live,
      },
    );
    const second = parseLoginRecipe({ ...recipe, id: "synthetic-auth", origin: auth });
    h.recipes.recipe.mockImplementation(async (at: string) => (at === auth ? second : recipe));
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toHaveLength(2));
    fake.state.siteAccount = { ok: false };
    fake.state.signs = { ...quiet, password: true };
    return { h, reports };
  }
  /** The tab shows a page of `at`. */
  const goes = (
    { h }: Awaited<ReturnType<typeof pressed>>,
    { at = auth, documentId = "moved", tab = 1 } = {},
  ) => {
    fake.state.tabUrls[tab] = `${at}/signin`;
    return h.hello({ tab: { id: tab }, documentId, url: `${at}/signin`, origin: at });
  };

  it("goes on in the login that starts there, and saves nothing", async () => {
    const run = await pressed();
    expect(await goes(run)).toEqual({ ok: true });
    await vi.waitFor(() => expect(there()).toMatchObject({ account: { itemId: otherItemId } }));
    expect(attempts()).toContainEqual(
      expect.objectContaining({ state: "blocked", outcome: "left-origin" }),
    );
    expect(run.reports).toContainEqual(
      expect.objectContaining({
        type: "start",
        origin: auth,
        account: "site-value",
        itemId: otherItemId,
      }),
    );
    expect(run.h.settings.settings.siteDefaults).toEqual([]);
  });

  it("stays with that login on its later pages", async () => {
    const run = await pressed();
    await goes(run);
    await vi.waitFor(() => expect(executed()).toHaveLength(4));
    expect(await goes(run, { documentId: "later" })).not.toMatchObject(refused);
    expect(there()).toMatchObject({ account: { itemId: otherItemId } });
  });

  it("is not used in another tab", async () => {
    const run = await pressed();
    expect(await goes(run, { tab: 2, documentId: "other-tab" })).toMatchObject(refused);
  });

  it("is not used for a page of a third site the person opened next", async () => {
    const run = await pressed();
    const recipes = run.h.recipes.recipe.getMockImplementation()!;
    const third = "https://third.example";
    run.h.recipes.recipe.mockImplementation(async (at: string, ...rest) =>
      at === third
        ? parseLoginRecipe({ ...recipe, id: "synthetic-third", origin: third })
        : at === auth
          ? undefined
          : recipes(at, ...rest),
    );
    // The page the login moved to has no recipe, so nothing starts there and takes the account.
    expect(await goes(run)).toMatchObject({ ok: false });
    expect(attempts()).toMatchObject([{ outcome: "left-origin" }]);
    expect(await goes(run, { at: third, documentId: "third" })).toMatchObject(refused);
  });

  it("is handed on once, so two sites that send the tab back and forth do not go on", async () => {
    const run = await pressed();
    expect(await goes(run)).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toHaveLength(4));
    expect(await goes(run, { at: origin, documentId: "back" })).toMatchObject(refused);
    expect(there()).toMatchObject({ outcome: "left-origin" });
    expect(executed()).toHaveLength(4);
  });

  it("is not handed on by a site with a default either, once the tab took one over", async () => {
    const run = await pressed({ siteDefaults: [liveDefault({ itemId: otherItemId })] });
    expect(await goes(run)).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toHaveLength(4));
    // The first site logs in with its default again, and sends the tab on once more.
    fake.state.present = undefined;
    expect(await goes(run, { at: origin, documentId: "back" })).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toHaveLength(6));
    expect(await goes(run, { documentId: "again" })).toMatchObject(refused);
    expect(executed()).toHaveLength(6);
  });

  it("is still handed on once in ten minutes after the worker restarted", async () => {
    await goes(await pressed());
    await vi.waitFor(() => expect(executed()).toHaveLength(4));
    expect(fake.state.session["pateat.login-accounts-moved.v1"]).toEqual([[1, expect.any(Number)]]);
    // The restarted worker's first site shows the account again, and moves the tab once more.
    fake.state.messages = [];
    fake.state.storage = {};
    fake.state.tabUrls = {};
    fake.state.signs = undefined;
    fake.state.siteAccount = { ok: true, index: 1 };
    expect(await goes(await pressed(), { documentId: "again" })).toMatchObject(refused);
  });

  it("is not used by a later login of the same document, as after a logout", async () => {
    const run = await pressed();
    await goes(run);
    await vi.waitFor(() => expect(executed()).toHaveLength(4));
    const [runtime] = runtimes.slice(-1);
    expect(runtime!.movedAccounts.size).toBe(0);
    // The person signed out in the page, which shows its form again.
    runtime!.attempts.clear();
    runtime!.persisted.clear();
    expect(await goes(run)).toMatchObject(refused);
    expect(executed()).toHaveLength(4);
  });

  /** A recipe of the second site that types an authenticator code, which no item makes. */
  const withCode = () => {
    const [fill, click] = recipe.steps as unknown as [
      { fields: { slot: string; target: unknown }[] },
      LoginStep,
    ];
    const code = { slot: "totp", target: { by: "id", value: "code" } };
    return parseLoginRecipe({
      ...recipe,
      id: "synthetic-code",
      origin: auth,
      slots: ["password", "totp"],
      steps: [{ ...fill, fields: [...fill.fields, code] }, click],
    });
  };

  it("leaves the choice to the person where it cannot log in", async () => {
    const run = await pressed();
    run.h.recipes.recipe.mockResolvedValue(withCode());
    expect(await goes(run)).toMatchObject(refused);
    expect(runtimes.at(-1)!.pending.get(1)?.candidates).toHaveLength(2);
  });

  const generated = "gen-0123456789abcdef0123456789abcdef";
  /** A service that repairs recipes, and says that none is due. */
  const repairing = () => {
    let stored: unknown;
    const claimRepair = vi.fn(async () => ({ outcome: "not-due" as const }));
    const repairs = createRecipeRepairs({
      read: async () => stored,
      write: async (value) => void (stored = value),
    });
    return {
      claimRepair,
      due: vi.spyOn(repairs, "due"),
      live: {
        generation: {
          available: async () => true,
          slotFields: async () => undefined,
          claimRepair,
        } as never,
        repairs,
      },
    };
  };

  it("asks for no repair of a recipe that cannot run it", async () => {
    const { claimRepair, live } = repairing();
    const run = await pressed({}, undefined, {
      passkeys: async () => ({ passkey: true, discoverable: true }),
      ...live,
    });
    run.h.recipes.recipe.mockResolvedValue(
      parseLoginRecipe({ ...recipe, id: generated, origin: auth }),
    );
    // The item holds a passkey and no password any more; the recipe knows no passkey button.
    const read = run.h.store.handle.getMockImplementation()!;
    run.h.store.handle.mockImplementation(async () => {
      const response = await read();
      if (response.ok)
        for (const { id, fields } of response.catalog.connections[0]!.items)
          if (id === otherItemId)
            for (const field of fields) if (field.id === "login.password") field.empty = true;
      return response;
    });
    expect(await goes(run)).toMatchObject(refused);
    expect(runtimes.at(-1)!.pending.get(1)?.candidates).toHaveLength(2);
    expect(claimRepair).not.toHaveBeenCalled();
  });

  it("gives way to the account the page shows", async () => {
    const run = await pressed();
    fake.state.siteAccount = { ok: true, index: 0 };
    expect(await goes(run)).toEqual({ ok: true });
    await vi.waitFor(() => expect(there()).toMatchObject({ account: { itemId } }));
  });

  /** A page of the second site without a sign-in form. */
  const lands = async (run: Awaited<ReturnType<typeof pressed>>, documentId: string) => {
    const recipes = run.h.recipes.recipe.getMockImplementation()!;
    run.h.recipes.recipe.mockResolvedValue(undefined);
    expect(await goes(run, { documentId })).toMatchObject({ ok: false });
    run.h.recipes.recipe.mockImplementation(recipes);
  };

  it("is not used by a form its page shows only much later, as after a logout", async () => {
    const run = await pressed();
    await lands(run, "moved");
    vi.setSystemTime(Date.now() + 31_000);
    expect(await goes(run)).toMatchObject(refused);
  });

  it("passes a page without a form on the way", async () => {
    const run = await pressed();
    await lands(run, "way");
    expect(await goes(run)).toEqual({ ok: true });
    await vi.waitFor(() => expect(there()).toMatchObject({ account: { itemId: otherItemId } }));
  });

  it("is not used where the page named an account that cannot log in", async () => {
    const run = await pressed({}, undefined, { password: "empty" });
    fake.state.siteAccount = { ok: true, index: 0 };
    expect(await goes(run)).toMatchObject({ ok: false, reason: "no-route" });
    expect(await goes(run)).toMatchObject(refused);
    expect(executed()).toHaveLength(2);
  });

  /** The second site shows a list of accounts, where the click `chosen` is found. */
  const listed = (run: Awaited<ReturnType<typeof pressed>>, chosen: unknown) => {
    const list = parseLoginRecipe({ ...recipe, id: generated, origin: auth, layout: "1" });
    const other = { by: "text" as const, value: "Use another account" };
    run.h.recipes.recipe.mockResolvedValue(undefined);
    run.h.recipes.chooser.mockResolvedValue({
      version: 1,
      id: list.id,
      revision: 1,
      origin: auth,
      layout: "1",
      chooser: { path: "/signin", other, afterAccount: list, afterOther: list },
    } as never);
    fake.state.chosen = chosen as never;
  };

  it("clicks a list's other button where the list does not show it", async () => {
    const run = await pressed();
    listed(run, { ok: true, click: "other" });
    expect(await goes(run)).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(there()).toMatchObject({
        account: { itemId: otherItemId },
        chooser: { click: "other" },
      }),
    );
  });

  it("leaves a list that neither shows it nor has another button to the person", async () => {
    const { due, live } = repairing();
    const run = await pressed({}, undefined, live);
    const miss = { username: "email", entries: 2, beside: 0, other: "missing", continue: "none" };
    listed(run, { ok: true, click: "none", miss });
    expect(await goes(run)).toMatchObject(refused);
    expect(there()).toBeUndefined();
    expect(runtimes.at(-1)!.accountsMoved.size).toBe(0);
    // The login of the account the person picks sends the list for its missing button.
    expect(due).not.toHaveBeenCalled();
  });

  it("stays while its item's master password is asked for", async () => {
    fake.state.siteAccount = { ok: true, index: 0 };
    const askMasterPassword = vi.fn(async () => "verified" as const);
    const run = await pressed(
      { repromptSites: [{ hostname: "auth.other.example", includeSubdomains: false }] },
      undefined,
      { reprompt: true, askMasterPassword },
    );
    fake.state.onReconnect = () => goes(run);
    await goes(run);
    await vi.waitFor(() => expect(there()).toMatchObject({ account: { itemId } }));
    expect(askMasterPassword).toHaveBeenCalledOnce();
  });

  it("stays when the page is admitted again as another login's choice was saved", async () => {
    const run = await pressed();
    const rt = runtimes.at(-1)!;
    run.h.recipes.recipe.mockImplementationOnce(async () => {
      queueMicrotask(() => (rt.vars.remembered += 1));
      return parseLoginRecipe({ ...recipe, id: "synthetic-auth", origin: auth });
    });
    expect(await goes(run)).toEqual({ ok: true });
    await vi.waitFor(() => expect(there()).toMatchObject({ account: { itemId: otherItemId } }));
  });

  // Only a site with an SSO item asks in the popup before its form shows.
  if (sso) {
    describe("beside an SSO item the person picks", () => {
      const custom = [{ name: "SSO", kind: "text" as const }];
      const pick = ({ h }: Awaited<ReturnType<typeof pressed>>) =>
        h.login.handle(
          {
            version: 1,
            type: "login.choice.pick",
            tabId: 1,
            documentId: "moved",
            connectionId,
            itemId,
            makeDefault: false,
          },
          {
            id: "synthetic-extension",
            url: "chrome-extension://synthetic-extension/popup.html",
          } as never,
        );

      it("goes on with no login that the pick did not start", async () => {
        const run = await pressed({}, undefined, { custom });
        const recipes = run.h.recipes.recipe.getMockImplementation()!;
        run.h.recipes.recipe.mockResolvedValue(undefined);
        await goes(run);
        fake.state.onReconnect = () => goes(run);
        await pick(run);
        expect(runtimes.at(-1)!.movedAccounts.size).toBe(0);
        run.h.recipes.recipe.mockImplementation(recipes);
        await goes(run);
        expect(there()?.account.itemId).not.toBe(otherItemId);
      });

      it("gives way to a pick made while its login is admitted", async () => {
        let picking: Promise<unknown> | undefined;
        const read = { on: false };
        const run = await pressed({}, undefined, {
          custom,
          passkeys: async () => {
            if (read.on) {
              picking ??= pick(run);
              await vi.waitFor(() => expect(runtimes.at(-1)!.movedAccounts.size).toBe(0));
            }
            return { passkey: false, discoverable: false };
          },
        });
        read.on = true;
        await goes(run);
        await picking;
        await vi.waitFor(() => expect(there()).toMatchObject({ account: { itemId } }));
      });
    });
  }

  it("stays when the page announces itself again while its accounts are looked up", async () => {
    const run = await pressed();
    const answers = await Promise.all([goes(run), goes(run)]);
    expect(answers).not.toContainEqual(expect.objectContaining(refused));
    await vi.waitFor(() => expect(there()).toMatchObject({ account: { itemId: otherItemId } }));
  });

  it("is not used once the move is more than 30 seconds after the step", async () => {
    const run = await pressed();
    vi.setSystemTime(Date.now() + 31_000);
    expect(await goes(run)).toMatchObject(refused);
  });

  it("is not used where its item does not match the page", async () => {
    const run = await pressed({}, (url) =>
      new URL(url).origin === auth ? [itemId] : [itemId, otherItemId],
    );
    expect(await goes(run)).toEqual({ ok: true });
    await vi.waitFor(() => expect(there()).toMatchObject({ account: { itemId } }));
  });

  it("gives way to the site's saved default", async () => {
    const run = await pressed({ siteDefaults: [liveDefault({ origin: auth })] });
    expect(await goes(run)).toEqual({ ok: true });
    await vi.waitFor(() => expect(there()).toMatchObject({ account: { itemId } }));
  });
});

describe("which login hands its account on", () => {
  type Ended = Parameters<typeof noteMovedAccount>[1];
  const document = { tabId: 1, frameId: 0, documentId: "moved", origin: auth };
  const account = { origin, connectionId: "synthetic-connection", itemId };
  const record = {
    id: "synthetic-login",
    state: "awaiting-result",
    account,
    document: { ...document, documentId: "first", origin },
  };
  const at = 1_000_000;
  /** What is remembered once the login ended `outcome` on its tab's move. */
  function noted(
    before: Record<string, unknown> = {},
    {
      outcome = "left-origin",
      step = {},
      pick = undefined as unknown,
      taken = undefined as number | undefined,
    } = {},
  ) {
    const rt = {
      effects: new Map([[1, { attemptId: record.id, at, ...step }]]),
      picked: new Map(pick ? [[1, pick]] : []),
      movedAccounts: new Map(),
      accountsMoved: new Map(taken === undefined ? [] : [[1, taken]]),
    };
    noteMovedAccount(
      rt as never,
      { ...record, ...before } as unknown as Ended,
      { ...record, ...before, state: "blocked", outcome } as unknown as Ended,
      document,
    );
    return rt.movedAccounts.get(1) as { at: number } | undefined;
  }

  it("is one that ran by itself in the tab's page", () => {
    expect(noted()).toEqual({
      attemptId: record.id,
      origin: auth,
      connectionId: account.connectionId,
      itemId,
      at,
    });
    expect(noted({}, { pick: { attemptId: record.id, site: true } })).toBeDefined();
  });

  it("counts from the code when the page sent that by itself", () => {
    expect(noted({}, { step: { code: at + 40_000 } })!.at).toBe(at + 40_000);
  });

  it.each([
    ["ran in a frame", { document: { ...record.document, frameId: 3 } }],
    ["only fills", { fillOnly: true }],
    ["only fills a sign-in page", { signInFill: true }],
    ["is an identity provider's of an SSO sign-in", { ssoChild: { flowId: "synthetic" } }],
    ["hands over to an identity provider", { ssoHandoff: true }],
    ["settled", { settled: true }],
    ["was left to the person", { state: "watching" }],
    ["had its last step in another login", { id: "synthetic-other" }],
  ])("is none that %s", (_, before) => {
    expect(noted(before)).toBeUndefined();
  });

  it("is none that ended otherwise", () => {
    expect(noted({}, { outcome: "authenticated" })).toBeUndefined();
  });

  it("is, for ten minutes after the tab took one over, only one the person picked", () => {
    const taken = Date.now() - 60_000;
    const pick = { attemptId: record.id };
    expect(noted({}, { taken })).toBeUndefined();
    expect(noted({}, { taken, pick: { ...pick, site: true } })).toBeUndefined();
    expect(noted({}, { taken, pick: { attemptId: "synthetic-other" } })).toBeUndefined();
    expect(noted({}, { taken, pick })).toBeDefined();
    expect(noted({}, { taken: Date.now() - 11 * 60_000 })).toBeDefined();
  });

  it("gives its account in time, and to a document that asked by then for two minutes", () => {
    const moved = { ...account, attemptId: record.id, origin: auth, at: Date.now() - 20_000 };
    const rt = {
      movedAccounts: new Map([[1, moved]]),
      accountsMoved: new Map(),
      picked: new Map(),
    };
    const asks = (documentId: string, items = [account]) =>
      movedAccount(rt as never, { document: { ...document, documentId } } as never, items);
    expect(asks("moved", [])).toBeUndefined();
    expect(asks("way")).toBe(account);
    expect(asks("moved")).toBe(account);
    // Its form was not ready, and is only after the 30 seconds.
    moved.at -= 20_000;
    expect(asks("next")).toBeUndefined();
    expect(asks("moved")).toBe(account);
    moved.at -= 90_000;
    expect(asks("moved")).toBeUndefined();
    expect(rt.accountsMoved.size).toBe(0);
  });

  it("is used up by the next login of the tab, whose pick it becomes", () => {
    const start = (taken: typeof account | undefined) => {
      const rt = {
        movedAccounts: new Map([[1, {}]]),
        accountsMoved: new Map(),
        picked: new Map(),
      };
      expect(startMovedAccount(rt as never, document, "synthetic-next", taken)).toBe(!!taken);
      expect(rt.movedAccounts.size).toBe(0);
      return rt;
    };
    expect(start(undefined)).toMatchObject({ accountsMoved: new Map(), picked: new Map() });
    const rt = start(account);
    expect(rt.accountsMoved.size).toBe(1);
    expect(rt.picked.get(1)).toMatchObject({ attemptId: "synthetic-next", itemId, site: true });
  });
});
