// A verification page in a tab without Pateat's login (ADR 0035, amended 2026-11-22): it
// is filled automatically only when it shows the username of exactly one of its matching
// accounts, or, amended 2026-12-10, when only one account matches it at all, never for an
// item that asks for the master password, and nothing is pressed.
import { describe, expect, it, vi } from "vitest";
import { SIGN_IN_RECHECK_MS } from "../runtime/constants";
import { RemoteReadError, type PageUsernameSource } from "../vault";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
/** Whether the verification's account lookup (`shownConfirmAccount`) is running. */
const lookup = vi.hoisted(() => ({ running: false }));
vi.mock("../runtime/confirm-shown", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../runtime/confirm-shown")>();
  return {
    ...actual,
    shownConfirmAccount: async (...args: Parameters<typeof actual.shownConfirmAccount>) => {
      lookup.running = true;
      try {
        return await actual.shownConfirmAccount(...args);
      } finally {
        lookup.running = false;
      }
    },
  };
});
vi.stubEnv("MODE", "production");
const { pickFixture } = await import("./confirmation-pick-fixture");
const {
  otherItemId,
  offConnectionId,
  offItemId,
  connectionId,
  popup,
  confirmations,
  cached,
  configure,
  announce,
  settled,
  shownHello,
  start,
  offers,
  clicks,
  both,
  uriMatch,
  itemId,
  liveItemPolicy,
  liveAccountPolicy,
  setPause,
  sender,
  authenticated,
  press,
} = pickFixture(fake);

type H = ReturnType<typeof start>["h"];
type Live = Parameters<typeof start>[1];
const listed = { repromptSites: [{ hostname: "login.example", includeSubdomains: false }] };

/** The page announces its form, then reports its first step shown, as the content script does. */
async function announceShown(h: H) {
  await announce(h);
  await shownHello(h, { documentId: "confirmation-document" });
}

/** Each item's username, and the one the page shows in its header, if any. */
function page(
  usernames: { first: string; other: string; shown?: string },
  live: Live = {},
  settings: Parameters<typeof start>[0] = {},
) {
  const { h, reports } = start(settings, { username: true, otherUsername: true, ...live });
  h.fields.mockImplementation(async (read) =>
    read.fieldId === "login.username"
      ? read.account.itemId === otherItemId
        ? usernames.other
        : usernames.first
      : "synthetic-secret",
  );
  fake.state.signs = (message) => ({
    password: true,
    code: false,
    captcha: false,
    invalid: false,
    alert: false,
    username:
      usernames.shown !== undefined &&
      (message["account"] as { username?: string } | undefined)?.username === usernames.shown,
  });
  configure(h, cached());
  // A new login's lookup takes only recipes that run a login, as the recipe cache's does.
  h.recipes.recipe.mockResolvedValue(undefined);
  // The page shows the site's signed-in marker, so its log signs are read at once.
  fake.state.present = new Set(["password", "login", "authenticated"]);
  // The document announces again when asked, as the content script does.
  fake.state.onReconnect = () => announceShown(h);
  return { h, reports };
}

const passwordReads = (h: H) =>
  h.fields.mock.calls
    .filter(([read]) => read.fieldId === "login.password")
    .map(([read]) => read.account.itemId);
/** How many usernames were sent to the page for its comparison, E2's and the lookup's. */
const compared = () =>
  fake.state.messages.filter(
    (entry) => entry.type === "login.state" && (entry as { account?: unknown }).account,
  ).length;

/** Waits until the page compared `count` usernames and the lookup acted on its last answer. */
async function looked(h: H, count: number) {
  await vi.waitFor(() => expect(compared()).toBeGreaterThanOrEqual(count));
  await settled(h);
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("a verification page that shows one matching account's username", () => {
  it("fills that account's password once, pressing nothing", async () => {
    const { h, reports } = page({ first: "first-user", other: "other-user", shown: "other-user" });
    await announceShown(h);
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    await settled(h);
    expect(confirmations()[0]).toMatchObject({
      operation: {
        attemptId: "confirm:shown",
        signInFill: true,
        step: { kind: "fill", effect: "prepare" },
      },
    });
    expect(passwordReads(h)).toEqual([otherItemId]);
    expect(clicks()).toEqual([]);
    // The lookup also counts a masked account number; E2's own reading does not.
    const masked = fake.state.messages
      .filter((entry) => entry.type === "login.state")
      .map((entry) => (entry as { account?: { masked?: true } }).account?.masked);
    expect(masked).toContain(true);
    expect(masked).toContain(undefined);
    await vi.waitFor(() =>
      expect(reports).toContainEqual(
        expect.objectContaining({ detail: "confirm-filled", accountSource: "shown" }),
      ),
    );
    expect(JSON.stringify(reports)).not.toContain(otherItemId);
    // Another announcement of the same page fills nothing again, and is no unsupported page.
    await announceShown(h);
    await settled(h);
    expect(confirmations()).toHaveLength(1);
    expect(reports).not.toContainEqual(expect.objectContaining({ detail: "confirm-unsupported" }));
  });

  it("logs a page no account fills when its announcement overtakes the report", async () => {
    // Two accounts match and the page names neither, so nothing asks it to announce again.
    const { h, reports } = page({ first: "first-user", other: "other-user" });
    await announce(h);
    const reported = shownHello(h, { documentId: "confirmation-document" });
    await announce(h);
    expect(await reported).toMatchObject({ ok: false, reason: "stale-document" });
    await vi.waitFor(() =>
      expect(reports).toContainEqual(expect.objectContaining({ detail: "confirm-unsupported" })),
    );
  });

  it("logs the fill with the page's fields when its announcement overtakes the report", async () => {
    const { h, reports } = page({ first: "first-user", other: "other-user", shown: "other-user" });
    // The content script reports its first step shown once per path, so asked to announce
    // again it only announces, here while that report is still being admitted.
    const looks = Promise.withResolvers<void>();
    fake.state.onReconnect = async () => {
      const reported = shownHello(h, { documentId: "confirmation-document" });
      const announced = announce(h);
      expect(await reported).toMatchObject({ ok: false, reason: "stale-document" });
      await announced;
      looks.resolve();
    };
    await announce(h);
    await looks.promise;
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    await settled(h);
    const rows = () =>
      reports.flatMap((entry) =>
        entry.type === "refused" && entry.detail?.startsWith("confirm-fill")
          ? [[entry.detail, entry.unshown]]
          : [],
      );
    await vi.waitFor(() =>
      expect(rows()).toEqual([
        ["confirm-fill", undefined],
        ["confirm-filled", undefined],
      ]),
    );
  });

  it("reads the usernames together from a vault that is not local", async () => {
    const usernames = vi.fn<PageUsernameSource>(async (reads) =>
      reads.map(({ itemId: id }) => (id === otherItemId ? "other-user" : "first-user")),
    );
    const { h } = page({ first: "x", other: "x", shown: "other-user" }, { usernames });
    await announceShown(h);
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    await settled(h);
    expect(passwordReads(h)).toEqual([otherItemId]);
    // To choose the account and for the page's signs in the log, always both in one read.
    const pair = [itemId, otherItemId];
    expect(usernames.mock.calls.map(([reads]) => reads.map(({ itemId: id }) => id))).toEqual([
      pair,
      pair,
      pair,
    ]);
  });

  it.each<[string, PageUsernameSource]>([
    [
      "one of the usernames read together is missing",
      async (reads) =>
        reads.map(({ itemId: id }) => (id === otherItemId ? "other-user" : undefined)),
    ],
    [
      "that read fails",
      async () => {
        throw new RemoteReadError(false);
      },
    ],
  ])("fills nothing when %s", async (_name, answer) => {
    const usernames = vi.fn(answer);
    const { h } = page({ first: "x", other: "x", shown: "other-user" }, { usernames });
    await announceShown(h);
    await vi.waitFor(() => expect(usernames).toHaveBeenCalled());
    await settled(h);
    expect(confirmations()).toEqual([]);
    expect(passwordReads(h)).toEqual([]);
  });

  it("still fills when the page reports its step shown while the vault is read", async () => {
    const { h } = page({ first: "first-user", other: "other-user", shown: "other-user" });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const read = h.fields.getMockImplementation()!;
    h.fields.mockImplementationOnce(async (...args) => {
      await held;
      return read(...args);
    });
    await announce(h);
    await vi.waitFor(() => expect(h.fields).toHaveBeenCalled());
    // The page's own report arrives as a new announcement of the same document.
    await shownHello(h, { documentId: "confirmation-document" });
    release();
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    expect(passwordReads(h)).toEqual([otherItemId]);
  });

  it.each([
    ["shows no username", { first: "first-user", other: "other-user" }, 4],
    ["shows a username both accounts hold", { first: "same", other: "same", shown: "same" }, 3],
  ] as const)("fills nothing when the page %s", async (_name, usernames, count) => {
    const { h } = page(usernames);
    await announceShown(h);
    await looked(h, count);
    expect(fake.state.messages.filter((entry) => entry.type === "login.reconnect")).toEqual([]);
    expect(confirmations()).toEqual([]);
    expect(passwordReads(h)).toEqual([]);
    // The popup still offers **Fill**.
    expect(await offers(h)).toMatchObject({
      ok: true,
      targets: [expect.objectContaining({ fill: true })],
    });
  });

  it.each([
    ["its username", { first: "first-user", other: "other-user", shown: "first-user" }, 3],
    ["a username another item holds too", { first: "same", other: "same", shown: "same" }, 3],
  ] as const)(
    "never fills when an item asking for the master password shows %s",
    async (_name, usernames, count) => {
      const askMasterPassword = vi.fn();
      const { h } = page(usernames, { reprompt: true, askMasterPassword }, listed);
      await announceShown(h);
      await looked(h, count);
      expect(fake.state.messages.filter((entry) => entry.type === "login.reconnect")).toEqual([]);
      expect(confirmations()).toEqual([]);
      expect(passwordReads(h)).toEqual([]);
      expect(askMasterPassword).not.toHaveBeenCalled();
    },
  );

  it("fills an item without the re-prompt beside one that has it", async () => {
    const askMasterPassword = vi.fn();
    const { h } = page(
      { first: "first-user", other: "other-user", shown: "other-user" },
      { reprompt: true, askMasterPassword },
      listed,
    );
    await announceShown(h);
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    expect(passwordReads(h)).toEqual([otherItemId]);
    expect(askMasterPassword).not.toHaveBeenCalled();
  });

  it("lets a Fill press go ahead when the account is found while it is checked", async () => {
    let gate: Promise<void> | undefined;
    const entered = vi.fn();
    const uris: typeof both = async (connection, url) => {
      if (gate) {
        entered();
        await gate;
      }
      return both(connection, url);
    };
    const { h } = page({ first: "first-user", other: "other-user", shown: "other-user" }, { uris });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const read = h.fields.getMockImplementation()!;
    h.fields.mockImplementationOnce(async (...args) => {
      await held;
      return read(...args);
    });
    await announceShown(h);
    await vi.waitFor(() => expect(h.fields).toHaveBeenCalled());
    const offered = await offers(h);
    if (!offered.ok) throw new Error("No page");
    const [selected] = offered.targets;
    let open!: () => void;
    gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const pressed = h.login.handle(
      {
        version: 1,
        type: "login.confirm.fill",
        requestId: "fill-press",
        document: selected!.document,
        scope: selected!.scope,
        connectionId,
        itemId: otherItemId,
      },
      popup,
    );
    // The lookup finds the account while the press is checked, and leaves the page alone.
    await vi.waitFor(() => expect(entered).toHaveBeenCalled());
    release();
    await looked(h, 2);
    expect(fake.state.messages.filter((entry) => entry.type === "login.reconnect")).toEqual([]);
    expect(confirmations()).toEqual([]);
    gate = undefined;
    open();
    expect(await pressed).toMatchObject({ ok: true });
    await vi.waitFor(() =>
      expect(confirmations().map((entry) => entry.operation.attemptId)).toEqual([
        expect.stringMatching(/^confirm:pick:/),
      ]),
    );
  });

  it("fills after all when a press checked during the lookup is refused", async () => {
    let gate: Promise<void> | undefined;
    const entered = vi.fn();
    const uris: typeof both = async (connection, url) => {
      if (gate) {
        entered();
        await gate;
      }
      return both(connection, url);
    };
    const { h } = page({ first: "first-user", other: "other-user", shown: "other-user" }, { uris });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const read = h.fields.getMockImplementation()!;
    h.fields.mockImplementationOnce(async (...args) => {
      await held;
      return read(...args);
    });
    await announceShown(h);
    await vi.waitFor(() => expect(h.fields).toHaveBeenCalled());
    const offered = await offers(h);
    if (!offered.ok) throw new Error("No page");
    const [selected] = offered.targets;
    let open!: () => void;
    gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const pressed = h.login.handle(
      {
        version: 1,
        type: "login.confirm.fill",
        requestId: "stale-press",
        document: selected!.document,
        scope: selected!.scope,
        connectionId,
        itemId: "missing-item",
      },
      popup,
    );
    await vi.waitFor(() => expect(entered).toHaveBeenCalled());
    release();
    await looked(h, 2);
    expect(confirmations()).toEqual([]);
    gate = undefined;
    open();
    expect(await pressed).toMatchObject({ ok: false, reason: "not-a-candidate" });
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    expect(confirmations()[0]?.operation.attemptId).toBe("confirm:shown");
    expect(passwordReads(h)).toEqual([otherItemId]);
  });

  it("goes on when a Fill press is refused", async () => {
    const { h } = page({ first: "first-user", other: "other-user", shown: "other-user" });
    let ready!: (value: { ok: boolean }) => void;
    fake.state.awaited = new Promise((resolve) => {
      ready = resolve;
    }) as never;
    await announceShown(h);
    await vi.waitFor(() =>
      expect(fake.state.messages.some((entry) => entry.type === "login.await")).toBe(true),
    );
    fake.state.awaited = { ok: true };
    const offered = await offers(h);
    if (!offered.ok) throw new Error("No page");
    const [selected] = offered.targets;
    expect(
      await h.login.handle(
        {
          version: 1,
          type: "login.confirm.fill",
          requestId: "stale-press",
          document: selected!.document,
          scope: "stale-scope",
          connectionId,
          itemId: otherItemId,
        },
        popup,
      ),
    ).toMatchObject({ ok: false, reason: "page-changed" });
    ready({ ok: true });
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    expect(confirmations()[0]?.operation.attemptId).toBe("confirm:shown");
  });

  it("gives way to the person's own Fill press", async () => {
    const { h } = page({ first: "first-user", other: "other-user", shown: "other-user" });
    // The page's step is not ready yet, so the automatic fill waits for it.
    let ready!: (value: { ok: boolean }) => void;
    fake.state.awaited = new Promise((resolve) => {
      ready = resolve;
    }) as never;
    await announceShown(h);
    await vi.waitFor(() =>
      expect(fake.state.messages.some((entry) => entry.type === "login.await")).toBe(true),
    );
    fake.state.awaited = { ok: true };
    const offered = await offers(h);
    if (!offered.ok) throw new Error("No page");
    const [selected] = offered.targets;
    expect(
      await h.login.handle(
        {
          version: 1,
          type: "login.confirm.fill",
          requestId: "fill-press",
          document: selected!.document,
          scope: selected!.scope,
          connectionId,
          itemId: otherItemId,
        },
        popup,
      ),
    ).toMatchObject({ ok: true });
    ready({ ok: true });
    await vi.waitFor(() =>
      expect(confirmations().map((entry) => entry.operation.attemptId)).toEqual([
        expect.stringMatching(/^confirm:pick:/),
      ]),
    );
  });
});

/** Only the other item matches the site's pages, and `extra` items too. */
const only =
  (extra: string[] = []): typeof both =>
  async (_connection, url) => ({
    ok: true as const,
    data: uriMatch({
      targetOrigin: new URL(url).origin,
      candidates: [otherItemId, ...extra].map((id) => ({
        itemId: id,
        matches: [{ uriIndex: 0, match: 0 }],
      })),
    }),
  });
/** The page's own requests to announce again, as the lookup sends once it found an account. */
const reconnects = () =>
  fake.state.reconnects.filter((entry) => entry.documentId === "confirmation-document");

describe("a verification page with one matching account (amended 2026-12-10)", () => {
  it("fills it when the page shows no username, pressing nothing", async () => {
    const { h, reports } = page({ first: "first-user", other: "other-user" }, { uris: only() });
    await announceShown(h);
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    await settled(h);
    expect(confirmations()[0]).toMatchObject({
      operation: {
        attemptId: "confirm:only",
        signInFill: true,
        step: { kind: "fill", effect: "prepare" },
      },
      // The content script compares the username with what the page shows, and drops it.
      account: { username: "other-user" },
    });
    expect(passwordReads(h)).toEqual([otherItemId]);
    expect(clicks()).toEqual([]);
    await vi.waitFor(() =>
      expect(reports).toContainEqual(
        expect.objectContaining({ detail: "confirm-filled", accountSource: "only" }),
      ),
    );
    expect(JSON.stringify(reports)).not.toContain(otherItemId);
    // Once per document and path.
    await announceShown(h);
    await settled(h);
    expect(confirmations()).toHaveLength(1);
  });

  it("fills an item without a username", async () => {
    const { h, reports } = page(
      { first: "first-user", other: "" },
      { uris: only(), otherUsername: false },
    );
    await announceShown(h);
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    expect(confirmations()[0]?.operation.attemptId).toBe("confirm:only");
    expect(confirmations()[0]).not.toHaveProperty("account");
    expect(passwordReads(h)).toEqual([otherItemId]);
    await vi.waitFor(() =>
      expect(reports).toContainEqual(
        expect.objectContaining({ detail: "confirm-filled", accountSource: "only" }),
      ),
    );
  });

  it("fills it beside a matching item in a vault turned off for Pateat, which is not searched", async () => {
    const uris = vi.fn<typeof both>(async (connection, url) =>
      connection === offConnectionId
        ? {
            ok: true as const,
            data: uriMatch({
              targetOrigin: new URL(url).origin,
              candidates: [{ itemId: offItemId, matches: [{ uriIndex: 0, match: 0 }] }],
            }),
          }
        : only()(connection, url),
    );
    const { h, reports } = page(
      { first: "first-user", other: "other-user" },
      { uris, offAccount: true },
    );
    await announceShown(h);
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    expect(confirmations()[0]?.operation.attemptId).toBe("confirm:only");
    expect(passwordReads(h)).toEqual([otherItemId]);
    expect(uris.mock.calls.map(([connection]) => connection)).not.toContain(offConnectionId);
    await vi.waitFor(() =>
      expect(reports).toContainEqual(
        expect.objectContaining({ detail: "confirm-filled", accountSource: "only" }),
      ),
    );
  });

  it("names the account the page shows when it shows the only item's username", async () => {
    const { h } = page(
      { first: "first-user", other: "other-user", shown: "other-user" },
      { uris: only() },
    );
    await announceShown(h);
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    expect(confirmations()[0]?.operation.attemptId).toBe("confirm:shown");
  });

  const ssoOnly = "80000000-0000-4000-8000-000000000003";
  type Case = [
    name: string,
    live: NonNullable<Live> & { uris: NonNullable<NonNullable<Live>["uris"]>; unmatched?: true },
    settings: Parameters<typeof start>[0],
  ];
  it.each<Case>([
    [
      "beside an SSO-only item",
      {
        uris: only([ssoOnly]),
        extraItems: [{ id: ssoOnly, custom: [{ name: "SSO", kind: "text" }], note: true }],
      },
      {},
    ],
    [
      "when another item's URIs could not all be checked",
      {
        uris: async (_connection, url) => ({
          ok: true,
          data: uriMatch({
            targetOrigin: new URL(url).origin,
            candidates: [{ itemId: otherItemId, matches: [{ uriIndex: 0, match: 0 }] }],
            unavailableItemIds: [itemId],
          }),
        }),
      },
      {},
    ],
    [
      "when another vault connection is unavailable",
      {
        duplicateAccount: true,
        uris: async (connection, url) => {
          if (connection !== connectionId) throw new Error("unavailable");
          return only()(connection, url);
        },
      },
      {},
    ],
    [
      "when the vault account is ambiguous",
      { uris: only(), unmatched: true },
      { itemPolicies: [liveItemPolicy(otherItemId, { server: "cloud-eu" })] },
    ],
    [
      "when it asks for the master password on the site",
      { uris: only(), otherReprompt: true, askMasterPassword: vi.fn() },
      listed,
    ],
  ])("fills nothing %s", async (_name, live, settings) => {
    const uris = vi.fn(live.uris);
    const { unmatched, ...options } = live;
    const { h } = page(
      { first: "first-user", other: "other-user" },
      { ...options, uris },
      settings,
    );
    await announceShown(h);
    // The lookup matched the page's URL, unless no vault may be searched.
    if (!unmatched)
      await vi.waitFor(() => expect(uris.mock.calls.length).toBeGreaterThanOrEqual(2));
    await settled(h);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reconnects()).toEqual([]);
    expect(confirmations()).toEqual([]);
    expect(passwordReads(h)).toEqual([]);
  });

  it.each([
    ["a paused site", "paused"],
    ["a page where confirm is off", "off"],
    ["a frame", "frame"],
  ] as const)("fills nothing on %s", async (_name, kind) => {
    const { h } = page(
      { first: "first-user", other: "other-user" },
      { uris: only() },
      kind === "off"
        ? {
            pagePermissionDefaults: {
              "sign-in": "auto",
              confirm: "off",
              "personal-details": "fill",
            },
          }
        : {},
    );
    if (kind === "paused") expect(await setPause(h, true)).toMatchObject({ ok: true });
    if (kind === "frame") {
      fake.state.onReconnect = undefined;
      await h.login.handle(
        { version: 1, type: "login.document.ready", token: "synthetic-token" },
        sender({
          frameId: 2,
          documentId: "confirmation-frame",
          tab: { id: 1, incognito: false, url: `${fake.state.pageUrl}` },
        }),
      );
    } else await announceShown(h);
    await settled(h);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reconnects()).toEqual([]);
    expect(confirmations()).toEqual([]);
    expect(passwordReads(h)).toEqual([]);
  });

  it("fills nothing in a tab with a login record of the origin", async () => {
    const { h: first } = await authenticated({ uris: only() });
    // The record stays, but a restarted browser lost its proof: it lends no account.
    fake.state.session = {};
    fake.state.openTabs = [1];
    const { h } = page({ first: "first-user", other: "other-user" }, { uris: only() });
    void first;
    await announceShown(h);
    await settled(h);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reconnects()).toEqual([]);
    expect(confirmations()).toEqual([]);
    expect(passwordReads(h)).toEqual([]);
  });

  it("stops when the settings changed after the account was found", async () => {
    const { h, reports } = page({ first: "first-user", other: "other-user" }, { uris: only() });
    fake.state.onReconnect = async () => {
      // A sync, or any settings change, may have added a second account meanwhile.
      h.settings.revision += 1;
      return announceShown(h);
    };
    await announceShown(h);
    await vi.waitFor(() =>
      expect(reports).toContainEqual(
        expect.objectContaining({
          detail: "confirm-fill-stopped",
          accountSource: "only",
          stoppedAt: "account",
        }),
      ),
    );
    expect(confirmations()).toEqual([]);
    expect(passwordReads(h)).toEqual([]);
  });

  it("leaves the page to the tab's own login", async () => {
    const { h } = await authenticated({ uris: only([itemId]) });
    configure(h, cached());
    await announce(h);
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    expect(confirmations()[0]?.operation.attemptId).not.toMatch(/^confirm:(?:only|shown)$/);
  });

  it("gives way to the person's own Fill press", async () => {
    const { h } = page({ first: "first-user", other: "other-user" }, { uris: only() });
    let ready!: (value: { ok: boolean }) => void;
    fake.state.awaited = new Promise((resolve) => {
      ready = resolve;
    }) as never;
    await announceShown(h);
    await vi.waitFor(() =>
      expect(fake.state.messages.some((entry) => entry.type === "login.await")).toBe(true),
    );
    fake.state.awaited = { ok: true };
    expect(await press(h)).toMatchObject({ ok: true });
    ready({ ok: true });
    await vi.waitFor(() =>
      expect(confirmations().map((entry) => entry.operation.attemptId)).toEqual([
        expect.stringMatching(/^confirm:pick:/),
      ]),
    );
  });

  it("reads the tab's next page for E1 when the fill's end finds the page gone", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { h, reports } = page({ first: "first-user", other: "other-user" }, { uris: only() });
    // The verification shows no signed-in marker, so its signs are read a second apart.
    fake.state.present = new Set(["password", "login"]);
    // Once the fill went in, the next reading of the usernames waits, so the end row's
    // reading of the page starts only after the person left it.
    const reading = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const read = h.fields.getMockImplementation()!;
    h.fields.mockImplementation(async (...args) => {
      if (args[0].fieldId === "login.username" && confirmations().length > 0) {
        reading.resolve();
        await gate.promise;
      }
      return read(...args);
    });
    await announceShown(h);
    await reading.promise;
    expect(confirmations()).toHaveLength(1);
    expect(
      h.fields.mock.calls.filter(([entry]) => entry.fieldId === "login.username").length,
    ).toBeGreaterThanOrEqual(3);
    // The person submits the form; the tab's next page shows the signed-in marker.
    await h.login.handle(
      { version: 1, type: "login.document.person-submitted", token: "synthetic-token" },
      sender({ documentId: "confirmation-document" }),
    );
    fake.state.pageUrl = `${fake.state.pageUrl.replace(/\/confirm$/, "")}/done`;
    fake.state.observedPath = "/done";
    fake.state.present = new Set(["authenticated"]);
    await h.hello({ documentId: "done" }, false);
    gate.resolve();
    // Let the earlier sign check notice on its next reading that the old document is gone.
    await vi.advanceTimersByTimeAsync(SIGN_IN_RECHECK_MS);
    expect(reports.filter((entry) => entry.type === "confirm-left")).toEqual([
      expect.objectContaining({ personSubmitted: true, nextE1: true }),
    ]);
    expect(reports).toContainEqual(
      expect.objectContaining({ detail: "confirm-filled", accountSource: "only" }),
    );
  }, 15_000);

  it.each<[string, Parameters<typeof start>[0], Live]>([
    ["an excluded item", { itemPolicies: [liveItemPolicy(itemId, { excluded: true })] }, {}],
    [
      "an item outside the selected ones",
      {
        accountPolicies: [liveAccountPolicy({ selection: { mode: "selected", groups: [] } })],
        itemPolicies: [liveItemPolicy(otherItemId, { selected: true })],
      },
      {},
    ],
    ["a quarantined item", {}, { quarantined: true }],
  ])("fills nothing when %s matches the page too", async (_name, settings, live) => {
    const uris = vi.fn(both);
    const { h } = page({ first: "first-user", other: "other-user" }, { ...live, uris }, settings);
    await announceShown(h);
    await vi.waitFor(() => expect(uris.mock.calls.length).toBeGreaterThanOrEqual(2));
    await settled(h);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reconnects()).toEqual([]);
    expect(confirmations()).toEqual([]);
    expect(passwordReads(h)).toEqual([]);
  });

  it("fills nothing when the settings change while the lookup matches the page", async () => {
    let h!: H;
    let changed = false;
    const uris: typeof both = async (connection, url) => {
      // Only the lookup's own match, which its settings reads come before and after; the
      // verification's log signs match the page too.
      if (!changed && lookup.running) {
        changed = true;
        h.settings.revision += 1;
      }
      return only()(connection, url);
    };
    ({ h } = page({ first: "first-user", other: "other-user" }, { uris }));
    await announceShown(h);
    await vi.waitFor(() => expect(changed).toBe(true));
    await settled(h);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reconnects()).toEqual([]);
    expect(confirmations()).toEqual([]);
    expect(passwordReads(h)).toEqual([]);
  });

  it("stops when a vault sync replaced the snapshot after the account was found", async () => {
    let h!: H;
    // The vault answers for its current snapshot, as after a sync.
    const uris: typeof both = async (_connection, url) => ({
      ok: true,
      data: uriMatch({
        snapshotId: h.snapshot.current,
        targetOrigin: new URL(url).origin,
        candidates: [{ itemId: otherItemId, matches: [{ uriIndex: 0, match: 0 }] }],
      }),
    });
    let reports: ReturnType<typeof page>["reports"];
    ({ h, reports } = page({ first: "first-user", other: "other-user" }, { uris }));
    fake.state.onReconnect = async () => {
      h.snapshot.current = "b0000000-0000-4000-8000-0000000000ff";
      return announceShown(h);
    };
    await announceShown(h);
    await vi.waitFor(() =>
      expect(reports).toContainEqual(
        expect.objectContaining({
          detail: "confirm-fill-stopped",
          accountSource: "only",
          stoppedAt: "account",
        }),
      ),
    );
    expect(confirmations()).toEqual([]);
    expect(passwordReads(h)).toEqual([]);
  });

  it("never fills a page for its only account once it was filled for the account it showed", async () => {
    const first = page(
      { first: "first-user", other: "other-user", shown: "other-user" },
      { uris: only() },
    );
    await announceShown(first.h);
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    await settled(first.h);
    expect(confirmations()[0]?.operation.attemptId).toBe("confirm:shown");
    // After a worker restart the same page no longer shows the username: its lookup finds
    // the only account, whose fill finds the step claimed already.
    fake.state.openTabs = [1];
    const { h } = page({ first: "first-user", other: "other-user" }, { uris: only() });
    let announced = false;
    fake.state.onReconnect = async () => {
      const answer = await announceShown(h);
      announced = true;
      return answer;
    };
    await announceShown(h);
    await vi.waitFor(() => expect(announced).toBe(true));
    await settled(h);
    expect(confirmations()).toHaveLength(1);
    expect(passwordReads(h)).toEqual([]);
  });
});
