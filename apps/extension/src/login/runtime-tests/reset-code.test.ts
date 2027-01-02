// A page that resets a password and asks for an authenticator app's code (ADR 0035 amendment of
// 2027-01-02, #2668): the code goes into its one empty field and nothing is pressed.
import { describe, expect, it, vi } from "vitest";
import type { LoginAttemptMetadata } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { confirmCodeFixture } = await import("./confirm-code-fixture");
const base = confirmCodeFixture(fake);
const { origin, itemId, otherItemId, connectionId, attemptKey, sessionKey, popup } = base;
const { harness, authenticated, uris, uriMatch, service, page, executed, stored, quiet } = base;
const { liveDefault, liveItemPolicy, setPause } = base;

type Live = NonNullable<Parameters<typeof harness>[1]>;
type H = ReturnType<typeof harness>;
const both: Live["uris"] = async (_connection, url) => ({
  ok: true,
  data: uriMatch({
    targetOrigin: new URL(url).origin,
    candidates: [itemId, otherItemId].map((id) => ({
      itemId: id,
      matches: [{ uriIndex: 0, match: 0 }],
    })),
  }),
});

/** A browser with no login of the site; each item makes codes of its own, unless `totp` is false. */
function start(
  live: Live = {},
  { totp = true, settings = {} }: { totp?: boolean; settings?: Parameters<typeof harness>[0] } = {},
) {
  const reports: LoginReport[] = [];
  const { waits } = service();
  const h = harness(
    { siteDefaults: [], ...settings },
    {
      uris,
      username: true,
      otherUsername: true,
      codeWaits: waits,
      ...live,
      report: (entry) => reports.push(entry),
    },
  );
  h.recipes.recipe.mockResolvedValue(undefined);
  h.recipes.routes.mockResolvedValue([]);
  h.recipes.starts.mockResolvedValue([]);
  const handle = h.store.handle.getMockImplementation()!;
  h.store.handle.mockImplementation(async () => {
    const response = await handle();
    if (totp && response.ok)
      for (const item of response.catalog.connections[0]!.items)
        item.fields.push({ id: "login.totp-code", label: "TOTP", name: null, kind: "hidden" });
    return response;
  });
  h.fields.mockImplementation(async ({ fieldId, account }) =>
    fieldId === "login.totp-code"
      ? account.itemId === itemId
        ? "100001"
        : "200002"
      : fieldId === "login.username"
        ? account.itemId === itemId
          ? "first@mail.example"
          : "second@mail.example"
        : "synthetic-secret",
  );
  fake.state.messages = [];
  return { h, reports, waits };
}
/** The tab's page of the reset, which shows the field for the app's code. */
async function resets(h: H, path = "/reset", at = origin) {
  const shown = page(h, "reset-document", path, at);
  const answer = await shown.announce();
  return { ...shown, answer, field: () => shown.field({ other: true, reset: true }) };
}
const typed = () => executed().map(({ values }) => values.map(({ value }) => value).join(" "));
const ends = (reports: LoginReport[]) =>
  reports.flatMap((entry) =>
    entry.type === "refused" && entry.accountSource === "reset"
      ? [[entry.detail, entry.stoppedAt]]
      : [],
  );
const filled = [["confirm-filled", undefined]];

describe("an authenticator app's code on a page that resets a password", () => {
  it("is typed once into the field, with no press and no login", async () => {
    const { h, reports, waits } = start();
    const reset = await resets(h);
    expect(reset.answer).toMatchObject({ codes: {} });
    await reset.field();
    await vi.waitFor(() => expect(ends(reports)).toEqual(filled));
    expect(executed()).toMatchObject([
      {
        operation: {
          attemptId: "confirm:reset",
          signInFill: true,
          step: { kind: "fill", effect: "prepare", path: "/reset", fields: [{ slot: "totp" }] },
        },
        values: [{ slot: "totp", value: "100001", secret: "otp" }],
        appCode: { reset: true },
        account: { username: "first@mail.example" },
      },
    ]);
    expect(stored() ?? []).toEqual([]);
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
    // Neither another look nor a new announcement types it again.
    await reset.field();
    await reset.announce();
    await reset.field();
    await quiet();
    expect(typed()).toEqual(["100001"]);
  });

  const ended = {
    mutationIntent: undefined,
    operationId: undefined,
    operationKind: undefined,
    operationEffect: undefined,
    state: "blocked",
    outcome: "unknown-submit",
    failureShown: true,
  } as const;
  /** A tab that holds the record of a login with the item `of`, changed by `record`. */
  async function after(record: Partial<LoginAttemptMetadata> = {}, of = itemId) {
    await authenticated({ username: true });
    fake.state.storage[attemptKey] = stored().map((entry) => ({
      ...entry,
      ...record,
      account: { ...entry.account, itemId: of },
      changedAt: Date.now(),
      watch: record.settled ? { since: Date.now(), documentId: "sign-in", pages: 0 } : undefined,
    }));
    fake.state.openTabs = [1];
    const proofs = fake.state.session[sessionKey];
    fake.state.session = Object.keys(record).length ? {} : { [sessionKey]: proofs };
  }
  it.each<[string, Partial<LoginAttemptMetadata>]>([
    ["showed a failure", ended],
    [
      "only waits for its result",
      { ...ended, state: "reconciling", failureShown: undefined, settled: true },
    ],
  ])("is typed in a tab whose login %s, of several its account's", async (_name, record) => {
    await after(record, otherItemId);
    const { h, reports } = start({ uris: both }, { settings: { siteDefaults: [liveDefault()] } });
    const reset = await resets(h);
    expect(reset.answer).toMatchObject({ codes: {} });
    await reset.field();
    await vi.waitFor(() => expect(ends(reports)).toEqual(filled));
    expect(typed()).toEqual(["200002"]);
    expect(stored()).toHaveLength(1);
  });

  it("is of the account the tab is signed in with, whatever the default is", async () => {
    await after();
    const { h, reports } = start(
      { uris: both },
      { settings: { siteDefaults: [{ ...liveDefault(), itemId: otherItemId }] } },
    );
    await (await resets(h)).field();
    await vi.waitFor(() => expect(ends(reports)).toEqual(filled));
    expect(typed()).toEqual(["100001"]);
  });

  it.each([
    ["the login's item where it matches", [itemId, otherItemId], "100001"],
    ["the one that matches where the login's does not", [otherItemId], "200002"],
  ])("on another host of the site is of %s", async (_name, matching, value) => {
    await after();
    const { h, reports } = start({
      uris: async (_connection, url) => ({
        ok: true,
        data: uriMatch({
          targetOrigin: new URL(url).origin,
          candidates: matching.map((id) => ({
            itemId: id,
            matches: [{ uriIndex: 0, match: 0 }],
          })),
        }),
      }),
    });
    await (await resets(h, "/reset", "https://trade.login.example")).field();
    await vi.waitFor(() => expect(ends(reports)).toEqual(filled));
    expect(typed()).toEqual([value]);
  });

  /** The page shows the username of the item `of` alone. */
  const noSigns = { password: false, code: true, captcha: false, invalid: false, alert: false };
  const shows = (username: string) => {
    fake.state.signs = (message) => {
      const own = (message["account"] as { username?: string } | undefined)?.username === username;
      return { ...noSigns, username: own, ...(own ? {} : { other: true }) };
    };
  };
  it.each<[string, Parameters<typeof start>[1]]>([
    ["several", {}],
    ["several with a default", { settings: { siteDefaults: [liveDefault()] } }],
  ])("is of the account the page shows, of %s", async (_name, options) => {
    shows("second@mail.example");
    const { h, reports } = start({ uris: both }, options);
    await (await resets(h)).field();
    await vi.waitFor(() => expect(ends(reports)).toEqual(filled));
    expect(typed()).toEqual(["200002"]);
  });

  it("says that several match beside a login of an account that no longer does", async () => {
    await after(ended, "60000000-0000-4000-8000-000000000009");
    const { h, reports } = start({ uris: both });
    await (await resets(h)).field();
    await vi.waitFor(() =>
      expect(ends(reports)).toEqual([["confirm-fill-stopped", "no-account:account-ambiguous"]]),
    );
    expect(typed()).toEqual([]);
  });

  it.each(["shown", "tried"])(
    "goes to no other account where the %s one asks for the master password",
    async (known) => {
      if (known === "tried") await after(ended, otherItemId);
      else shows("second@mail.example");
      const { h, reports } = start(
        { uris: both, otherReprompt: true },
        {
          settings: {
            siteDefaults: [liveDefault()],
            repromptSites: [{ hostname: new URL(origin).hostname, includeSubdomains: false }],
          },
        },
      );
      await (await resets(h)).field();
      await vi.waitFor(() => expect(ends(reports)).toEqual([["confirm-fill-stopped", "reprompt"]]));
      expect(typed()).toEqual([]);
    },
  );

  const unusable = "60000000-0000-4000-8000-000000000008";
  it.each<[string, string[], string]>([
    ["several that match", [itemId, otherItemId], "choose_account"],
    ["one that may not be used", [unusable], "unknown_account"],
  ])("waits for the agent that named %s, also beside a login", async (_name, named, state) => {
    await after(ended, otherItemId);
    shows("second@mail.example");
    const told: unknown[] = [];
    const { h } = start({
      uris: both,
      agentAccounts: {
        named: async () => named,
        tell: async (_tab, notice) => void told.push(notice),
      },
    });
    await (await resets(h)).field();
    await vi.waitFor(() => expect(told.at(-1)).toMatchObject({ state }));
    expect(typed()).toEqual([]);
  });

  it("says why no account is known", async () => {
    const { h, reports } = start({
      agentAccounts: {
        named: async () => {
          throw new Error("synthetic");
        },
        tell: async () => undefined,
      },
    });
    await (await resets(h)).field();
    await vi.waitFor(() =>
      expect(ends(reports)).toEqual([
        ["confirm-fill-stopped", "no-account:vault-unavailable:agent-accounts-unavailable"],
      ]),
    );
    expect(typed()).toEqual([]);
  });

  it("goes with the page's path, also one it took in place", async () => {
    const { h, reports } = start();
    const reset = await resets(h);
    reset.show("/reset/code");
    fake.state.onReconnect = async () => {
      const answer = await reset.announce();
      void reset.field();
      return answer;
    };
    await reset.field();
    await vi.waitFor(() => expect(ends(reports)).toEqual(filled));
    expect(executed()).toMatchObject([{ operation: { step: { path: "/reset/code" } } }]);
  });

  it("is the site's default account's among several", async () => {
    const { h, reports } = start(
      { uris: both },
      { settings: { siteDefaults: [{ ...liveDefault(), itemId: otherItemId }] } },
    );
    await (await resets(h)).field();
    await vi.waitFor(() => expect(ends(reports)).toEqual(filled));
    expect(typed()).toEqual(["200002"]);
  });

  it("waits for the person's choice among several, and is then that account's", async () => {
    const { h, reports } = start({ uris: both });
    const reset = await resets(h);
    await reset.field();
    await quiet();
    expect(typed()).toEqual([]);
    const choice = (await h.login.handle(
      { version: 1, type: "login.choice.get", tabId: 1 },
      popup,
    )) as { candidates: unknown[] };
    expect(choice).toMatchObject({
      ok: true,
      candidates: [
        { connectionId, itemId },
        { connectionId, itemId: otherItemId },
      ],
    });
    fake.state.onReconnect = async () => {
      await reset.announce();
      await reset.field();
    };
    await h.login.handle(
      {
        version: 1,
        type: "login.choice.pick",
        tabId: 1,
        documentId: "reset-document",
        connectionId,
        itemId: otherItemId,
        makeDefault: false,
      },
      popup,
    );
    await vi.waitFor(() => expect(ends(reports)).toEqual(filled));
    expect(typed()).toEqual(["200002"]);
  });

  it("is the account's that the agent of a managed browser named", async () => {
    let named: string[] = [];
    const told: unknown[] = [];
    const { h, reports } = start({
      uris: both,
      agentAccounts: {
        named: async () => named,
        tell: async (_tab, notice) => void told.push(notice),
      },
    });
    const reset = await resets(h);
    await reset.field();
    await vi.waitFor(() =>
      expect(told.at(-1)).toMatchObject({ accounts: [{ id: itemId }, { id: otherItemId }] }),
    );
    expect(typed()).toEqual([]);
    named = [otherItemId];
    await reset.announce();
    await reset.field();
    await vi.waitFor(() => expect(ends(reports)).toEqual(filled));
    expect(typed()).toEqual(["200002"]);
    // The choice is over.
    expect(told.at(-1)).toBeUndefined();
  });

  it.each([1, 2])("tells the agent why none goes in, of %i matching", async (matching) => {
    let named: string[] = [];
    const told: unknown[] = [];
    const { h, reports } = start(
      {
        ...(matching === 2 ? { uris: both } : {}),
        agentAccounts: {
          named: async () => named,
          tell: async (_tab, notice) => void told.push(notice),
        },
      },
      { totp: false },
    );
    const reset = await resets(h);
    await reset.field();
    if (matching === 2) {
      await vi.waitFor(() => expect(told.at(-1)).toHaveProperty("accounts"));
      named = [itemId];
      await reset.announce();
      await reset.field();
    }
    await vi.waitFor(() => expect(ends(reports)).toEqual([["confirm-fill-stopped", "no-code"]]));
    await vi.waitFor(() =>
      expect(told.at(-1)).toMatchObject({
        state: "not_started",
        reason: "reset-code-stopped:no-code",
      }),
    );
    expect(typed()).toEqual([]);
  });

  it.each<[string, Parameters<typeof start>[1]]>([
    [
      "the settings leave pages after a login alone",
      {
        settings: {
          sitePagePermissions: [
            {
              hostname: new URL(origin).hostname,
              includeSubdomains: false,
              permissions: { confirm: "off" },
            },
          ],
        },
      },
    ],
    [
      "the item is turned off",
      { settings: { itemPolicies: [liveItemPolicy(itemId, { excluded: true })] } },
    ],
  ])("is left to the person without a word where %s", async (_name, options) => {
    const { h } = start({}, options);
    const reset = await resets(h);
    // Its document is not asked to look for a code's field, and types none if it tells of one.
    expect(reset.answer).not.toHaveProperty("codes");
    await reset.field();
    await quiet();
    expect(typed()).toEqual([]);
  });

  it("is left to the person on a paused site", async () => {
    const { h } = start();
    await setPause(h, true);
    const reset = await resets(h);
    expect(reset.answer).not.toHaveProperty("codes");
    await reset.field();
    await quiet();
    expect(typed()).toEqual([]);
  });

  it("is left to the person once the page left before it was typed", async () => {
    const { h } = start();
    const reset = await resets(h);
    const read = h.fields.getMockImplementation()!;
    h.fields.mockImplementation(async (request, scope) => {
      const value = await read(request, scope);
      if (request.fieldId === "login.totp-code") {
        const next = page(h, "next-document", "/done");
        await next.announce();
      }
      return value;
    });
    await reset.field();
    await quiet();
    expect(typed()).toEqual([]);
  });
});
