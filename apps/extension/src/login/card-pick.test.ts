import {
  createDefaultSettings,
  MAX_CARD_CHOICES,
  type CardChoiceRequest,
  type LocalSettings,
  type VaultCatalog,
} from "@pateat/contracts";
import { describe, expect, it, vi } from "vitest";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { CARD, SHOP, TAB } = await import("./card-fill-fixture");
const { account, asks: form, PAGE } = await import("./card-verify-fixture");
const { asksNoCard, CARD_ASKS_LIMIT, CARD_PICKS_LIMIT, createCardPicker } =
  await import("./card-pick");
type CardChoiceOutcome = import("../service/card-choice").CardChoiceOutcome;
type CardFillLine = import("./card-deliver").CardFillLine;
type PauseState = import("./pause").PauseState;

// ADR 0035, second card amendment of 2026-12-25: the card chosen without the person, by a
// default, its name or the AI. Synthetic names, items and answers only.

type Connection = VaultCatalog["connections"][number];
type Item = Connection["items"][number];
const cardItem = (id: string, label: string, more: Partial<Item> = {}): Item => ({
  id,
  label,
  allowedOrigins: [],
  groupIds: [],
  fields: Object.keys(CARD).map((field) => ({
    id: field,
    label: field,
    name: null,
    kind: "text" as const,
  })),
  ...more,
});
const without = (item: Item, field: string): Item => ({
  ...item,
  fields: item.fields.filter((entry) => entry.id !== field),
});
const loginItem = (label: string): Item => ({
  id: "login-1",
  label,
  allowedOrigins: [SHOP],
  groupIds: [],
  fields: [{ id: "login.username", label: "Username", name: null, kind: "text" }],
});
function vault(items: Item[], more: Partial<Connection> = {}): VaultCatalog {
  return {
    connections: [
      {
        id: "personal",
        label: "Synthetic vault",
        provider: "dummy",
        server: "cloud-us",
        userId: "synthetic-account",
        snapshotId: "00000000-0000-4000-8000-000000000001",
        groups: [],
        items: [loginItem("Example login"), ...items],
        ...more,
      },
    ],
  };
}
/** The page is of `shop.example.test`, whose site is `example.test`. */
const NAMED = "Example Gold";
const site = (itemId: string, userId = "synthetic-account"): Partial<LocalSettings> => ({
  cardSiteDefaults: [
    { site: "example.test", provider: "dummy", server: "cloud-us", userId, itemId },
  ],
});

type Options = {
  items?: Item[];
  connection?: Partial<Connection>;
  settings?: Partial<LocalSettings>;
  label?: string;
  outcomes?: (CardChoiceOutcome | Error)[];
  pause?: PauseState | Error;
  incognito?: boolean;
  stored?: { value: unknown };
  /** The session's questions, which outlive a worker. */
  asked?: { value: unknown };
  session?: { getValue(): Promise<unknown> };
  tab?: () => Promise<{ incognito?: boolean } | undefined>;
};
function picking(options: Options = {}) {
  const catalog = vault(
    options.items ?? [cardItem("a", "Zentora"), cardItem("b", "Kalmio")],
    options.connection,
  );
  const settings = { ...createDefaultSettings(catalog), ...options.settings };
  const stored = options.stored ?? { value: undefined };
  const lines: CardFillLine[] = [];
  const outcomes = [...(options.outcomes ?? [{ outcome: "chosen", card: "c1" } as const])];
  const ask = vi.fn(async (_request: CardChoiceRequest): Promise<CardChoiceOutcome> => {
    const outcome = outcomes.shift();
    if (!outcome) throw new Error("No synthetic answer queued");
    if (outcome instanceof Error) throw outcome;
    return outcome;
  });
  const record = {
    read: vi.fn(async () => structuredClone(stored.value)),
    write: vi.fn(async (value: unknown) => void (stored.value = structuredClone(value))),
  };
  const asked = options.asked ?? { value: undefined };
  const asks = {
    getValue: vi.fn(async () => structuredClone(asked.value)),
    setValue: vi.fn(async (value: unknown) => void (asked.value = structuredClone(value))),
  };
  const pause = vi.fn(async () => {
    if (options.pause instanceof Error) throw options.pause;
    return options.pause;
  });
  const handle = vi.fn(async () => ({
    version: 1,
    ok: true,
    snapshot: { version: 1, revision: 1, settings },
    catalog,
  }));
  let clock = 0;
  const picker = createCardPicker({
    record: record as never,
    asks: { ...asks, ...options.session },
    settings: { handle: handle as never },
    pause,
    tab: options.tab ?? (async () => ({ incognito: options.incognito })),
    ask,
    report: (line) => lines.push(line),
    now: () => (clock += 5),
  });
  const login = { ...account("login-1"), label: options.label ?? "Example login" };
  const choose = (page: { documentId?: string; page?: string } = {}) =>
    picker.choose(TAB, form(page), login);
  return { picker, choose, ask, lines, record, stored, asks, asked, login, handle, pause };
}
const picked = (itemId: string, by: string) => ({ connectionId: "personal", itemId, by });

describe("a card chosen without the person", () => {
  it("is the one its name decides, with the AI not asked and no line of its own", async () => {
    const run = picking({ items: [cardItem("a", NAMED), cardItem("b", "Kalmio")] });
    expect(await run.choose()).toEqual(picked("a", "name"));
    expect(run.ask).not.toHaveBeenCalled();
    expect(run.lines).toEqual([]);
  });

  const unusable: [string, Options][] = [
    ["is inactive", { items: [cardItem("a", NAMED, { inactive: "archived" as never })] }],
    ["asks for the master password", { items: [cardItem("a", NAMED, { reprompt: true })] }],
    [
      "is quarantined",
      { items: [cardItem("a", NAMED)], connection: { quarantinedItemIds: ["a"] } },
    ],
    [
      "is left out by the item rules",
      {
        items: [cardItem("a", NAMED)],
        settings: {
          accountPolicies: [
            {
              provider: "dummy",
              server: "cloud-us",
              userId: "synthetic-account",
              selection: "all",
              includedGroupIds: [],
              includedItemIds: [],
              excludedGroupIds: [],
              excludedItemIds: ["a"],
            },
          ] as never,
        },
      },
    ],
    ["has no month", { items: [without(cardItem("a", NAMED), "card.expMonth")] }],
    ["has no year", { items: [without(cardItem("a", NAMED), "card.expYear")] }],
    ["has no code", { items: [without(cardItem("a", NAMED), "card.code")] }],
    [
      "has an empty code",
      {
        items: [
          cardItem("a", NAMED, {
            fields: cardItem("a", NAMED).fields.map((field) =>
              field.id === "card.code" ? { ...field, empty: true as const } : field,
            ),
          }),
        ],
      },
    ],
  ];
  it.each(unusable)("is none, nor the AI's, when the named card %s", async (_name, options) => {
    const run = picking({ ...options, items: [...options.items!, cardItem("b", "Kalmio")] });
    expect(await run.choose()).toBeUndefined();
    expect(run.ask).not.toHaveBeenCalled();
    expect(run.lines).toEqual([
      {
        tabId: TAB,
        origin: SHOP,
        outcome: "not-picked",
        reason: "unusable",
        via: "auto",
        by: "name",
      },
    ]);
    // Beside a usable card of the same name it still counts, so the name decides nothing.
    const two = picking({ ...options, items: [...options.items!, cardItem("b", NAMED)] });
    expect(await two.choose()).toBeUndefined();
    expect(two.ask).not.toHaveBeenCalled();
  });

  it("is the AI's among usable cards when several usable ones hold the name", async () => {
    const run = picking({
      items: [cardItem("b", `${NAMED} B`), cardItem("a", `${NAMED} A`), cardItem("c", "Kalmio")],
      outcomes: [{ outcome: "chosen", card: "c2" }],
    });
    expect(await run.choose()).toEqual(picked("b", "ai"));
    expect(run.ask).toHaveBeenCalledExactlyOnceWith({
      version: 1,
      origin: SHOP,
      login: "Example login",
      cards: [
        { id: "c1", name: `${NAMED} A` },
        { id: "c2", name: `${NAMED} B` },
        { id: "c3", name: "Kalmio" },
      ],
    });
    expect(run.lines).toEqual([
      expect.objectContaining({ outcome: "picked", reason: "chosen", by: "ai", ms: 5 }),
    ]);
  });

  it.each<[string, Options, CardChoiceOutcome, string | undefined]>([
    [
      "is another company's by its name",
      { items: [cardItem("a", "Example Bank Debit"), cardItem("b", "Kalmio")] },
      { outcome: "chosen", card: "c2" },
      "b",
    ],
    [
      "is another company's and cannot be filled",
      { items: [cardItem("a", "Example Bank Debit", { reprompt: true }), cardItem("b", "Kalmio")] },
      { outcome: "abstained", reason: "no-match" },
      undefined,
    ],
    [
      "stands beside one of another company",
      { items: [cardItem("a", "Example Bank Debit"), cardItem("b", NAMED)] },
      { outcome: "chosen", card: "c2" },
      "b",
    ],
  ])("is the AI's when the named card %s", async (_name, options, outcome, id) => {
    const run = picking({ ...options, outcomes: [outcome] });
    expect(await run.choose()).toEqual(id === undefined ? undefined : picked(id, "ai"));
    expect(run.ask).toHaveBeenCalledOnce();
  });

  it("is none, nor the AI's, when the login's own named card cannot be filled", async () => {
    const run = picking({
      items: [cardItem("a", "Example Bank Debit"), cardItem("b", NAMED, { reprompt: true })],
    });
    expect(await run.choose()).toBeUndefined();
    expect(run.ask).not.toHaveBeenCalled();
    expect(run.lines).toMatchObject([{ by: "name", reason: "unusable" }]);
  });

  it("sends the names hidden, of the usable cards of the login's vault account alone", async () => {
    const run = picking({
      label: "Mine 12345 (me@example.test)",
      items: [
        cardItem("a", "Zentora 4111"),
        cardItem("b", "Kalmio", { reprompt: true }),
        cardItem("c", "\u{200B}"),
      ],
      outcomes: [{ outcome: "abstained", reason: "no-match" }],
    });
    expect(await run.choose()).toBeUndefined();
    expect(run.ask.mock.calls[0]![0]).toEqual({
      version: 1,
      origin: SHOP,
      login: "Mine [number] ([email])",
      cards: [{ id: "c1", name: "Zentora [number]" }],
    });
  });

  it.each<[string, Options, string | undefined]>([
    ["no card item", { items: [] }, undefined],
    ["a locked vault", { connection: { state: "locked" } }, undefined],
    ["a vault that cannot be read", { connection: { state: "unavailable" } as never }, undefined],
    ["the login's vault account gone", { connection: { id: "other" } }, undefined],
    ["no usable card", { items: [cardItem("b", "Kalmio", { reprompt: true })] }, "no-card"],
    ["a login item without a name", { label: "\u{200B}" }, "no-card"],
    [
      "too many cards",
      {
        items: Array.from({ length: MAX_CARD_CHOICES + 1 }, (_item, at) =>
          cardItem(`card-${at}`, `Kalmio ${"x".repeat(at)}`),
        ),
      },
      "too-many",
    ],
    ["a private window", { incognito: true, pause: { private: true } }, "not-allowed"],
    ["a pause that cannot be read", { pause: new Error("synthetic") }, "not-allowed"],
    ["a tab that is gone", { tab: () => Promise.reject(new Error("synthetic")) }, "not-allowed"],
    [
      "an excluded site",
      { settings: { excludedSites: [{ hostname: "example.test", includeSubdomains: true }] } },
      "not-allowed",
    ],
    [
      "a site outside the allowed ones",
      {
        settings: {
          allowedSitesEnabled: true,
          allowedSites: [{ hostname: "other.test", includeSubdomains: true }],
        },
      },
      "not-allowed",
    ],
    ...(["personal-details", "confirm"] as const).map((page): [string, Options, string] => [
      `the setting ${page} off`,
      {
        settings: {
          sitePagePermissions: [
            {
              hostname: "example.test",
              includeSubdomains: true,
              permissions: { [page]: "off" },
            },
          ],
        },
      },
      "not-allowed",
    ]),
  ])("asks no AI with %s", async (_name, options, reason) => {
    const run = picking(options);
    expect(await run.choose()).toBeUndefined();
    expect(run.ask).not.toHaveBeenCalled();
    expect(run.lines.map((line) => line.reason)).toEqual(reason === undefined ? [] : [reason]);
  });

  it("asks with a tab the browser no longer describes, when nothing pauses the page", async () => {
    const run = picking({ tab: async () => undefined });
    expect(await run.choose()).toEqual(picked("b", "ai"));
  });

  it("is none while the settings cannot be read", async () => {
    const run = picking();
    run.handle.mockRejectedValueOnce(new Error("synthetic"));
    expect(await run.choose()).toBeUndefined();
    run.handle.mockResolvedValueOnce({ version: 1, ok: false } as never);
    expect(await run.choose()).toBeUndefined();
    expect(run.ask).not.toHaveBeenCalled();
  });
});

describe("the person's default card for the site", () => {
  it("comes before a name and the AI", async () => {
    const items = [cardItem("a", NAMED), cardItem("b", "Kalmio")];
    const run = picking({ items, settings: site("b") });
    expect(await run.choose()).toEqual(picked("b", "site-default"));
    // One of another site is none here.
    const other = picking({
      items,
      settings: { cardSiteDefaults: [{ ...site("b").cardSiteDefaults![0]!, site: "other.test" }] },
    });
    expect(await other.choose()).toEqual(picked("a", "name"));
  });

  it.each<[string, Options]>([
    [
      "cannot be filled",
      { items: [cardItem("b", "Kalmio", { reprompt: true })], settings: site("b") },
    ],
    ["is gone", { settings: site("gone") }],
    ["is of another vault account", { settings: site("b", "other-account") }],
  ])("decides for none when it %s", async (_name, options) => {
    const items = [cardItem("a", NAMED), ...(options.items ?? [cardItem("b", "Kalmio")])];
    const run = picking({ ...options, items });
    expect(await run.choose()).toBeUndefined();
    expect(run.ask).not.toHaveBeenCalled();
    expect(run.lines).toMatchObject([{ by: "site-default", reason: "unusable" }]);
  });
});

describe("the AI's answers", () => {
  it.each<[string, CardChoiceOutcome, string | undefined]>([
    ["a card", { outcome: "chosen", card: "c1" }, "b"],
    ["an abstention", { outcome: "abstained", reason: "ambiguous" }, undefined],
  ])("keeps %s, for this login, site and set of names, over a restart", async (_n, first, id) => {
    const stored = { value: undefined };
    const run = picking({ outcomes: [first], stored });
    const answer = id === undefined ? undefined : picked(id, "ai");
    expect(await run.choose()).toEqual(answer);
    expect(await run.choose({ documentId: "top-2" })).toEqual(answer);
    expect(run.ask).toHaveBeenCalledOnce();
    const next = picking({ outcomes: [], stored });
    expect(await next.choose()).toEqual(answer);
    expect(next.ask).not.toHaveBeenCalled();
    // What is kept names no item, site or login.
    expect(JSON.stringify(stored.value)).not.toMatch(/Zentora|Kalmio|Example|shop|login-1/u);
    // Another card in the vault is another question.
    const more = picking({
      items: [cardItem("a", "Zentora"), cardItem("b", "Kalmio"), cardItem("c", "Orvela")],
      stored,
    });
    await more.choose();
    expect(more.ask).toHaveBeenCalledOnce();
  });

  it("takes a card of two with one name for an abstention, and so keeps it", async () => {
    const run = picking({ items: [cardItem("a", "Kalmio 1111"), cardItem("b", "Kalmio 2222")] });
    expect(await run.choose()).toBeUndefined();
    expect(await run.choose()).toBeUndefined();
    expect(run.ask).toHaveBeenCalledOnce();
    expect(run.lines.map((line) => line.reason)).toEqual(["ambiguous", "abstained-before"]);
  });

  it.each<CardChoiceOutcome | Error>([
    { outcome: "failed", reason: "timeout" },
    { outcome: "unavailable", reason: "card-form-limit" },
    { outcome: "skipped", reason: "not-connected" },
    new Error("synthetic"),
  ])("asks again after %o only on a later page", async (failure) => {
    const run = picking({ outcomes: [failure, { outcome: "chosen", card: "c1" }] });
    expect(await run.choose()).toBeUndefined();
    expect(await run.choose()).toBeUndefined();
    expect(run.ask).toHaveBeenCalledOnce();
    expect(run.lines.at(-1)).toMatchObject({ outcome: "not-picked", reason: "failed-before" });
    expect(await run.choose({ page: `${PAGE}/again` })).toEqual(picked("b", "ai"));
    expect(run.ask).toHaveBeenCalledTimes(2);
  });

  it("asks once for two tabs that show the form at the same time", async () => {
    const run = picking();
    expect(await Promise.all([run.choose(), run.choose({ documentId: "top-2" })])).toEqual([
      picked("b", "ai"),
      picked("b", "ai"),
    ]);
    expect(run.ask).toHaveBeenCalledOnce();
  });

  it("takes the answer another tab got while this one read whether it may ask", async () => {
    const run = picking();
    const held = Promise.withResolvers<undefined>();
    run.pause.mockImplementationOnce(() => held.promise);
    const second = run.choose({ documentId: "top-2" });
    await vi.waitFor(() => expect(run.pause).toHaveBeenCalledOnce());
    expect(await run.choose()).toEqual(picked("b", "ai"));
    held.resolve(undefined);
    expect(await second).toEqual(picked("b", "ai"));
    expect(run.ask).toHaveBeenCalledOnce();
  });

  it("asks nothing again for the same page after a worker restart, also one amid the question", async () => {
    const asked = { value: undefined };
    const run = picking({ asked, outcomes: [{ outcome: "failed", reason: "timeout" }] });
    await run.choose();
    // Kept before the question is sent, by a digest alone.
    expect(run.asks.setValue.mock.invocationCallOrder[0]).toBeLessThan(
      run.ask.mock.invocationCallOrder[0]!,
    );
    expect(asked.value).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/u)]);
    const next = picking({ asked });
    expect(await next.choose()).toBeUndefined();
    expect(next.ask).not.toHaveBeenCalled();
    expect(await next.choose({ documentId: "top-2" })).toEqual(picked("b", "ai"));
  });

  it("asks once for a page while the session cannot be read or written", async () => {
    const run = picking({ outcomes: [{ outcome: "failed", reason: "timeout" }] });
    run.asks.setValue.mockRejectedValue(new Error("synthetic"));
    await run.choose();
    await run.choose();
    expect(run.ask).toHaveBeenCalledOnce();
    const stored = { value: undefined };
    const asks = { getValue: async () => Promise.reject(new Error("synthetic")) };
    const unread = picking({ stored, session: asks });
    expect(await unread.choose()).toEqual(picked("b", "ai"));
  });

  it("drops the oldest page it asked for over the limit", async () => {
    const digest = (at: number) => at.toString(16).padStart(64, "0");
    const asked = { value: Array.from({ length: CARD_ASKS_LIMIT }, (_d, at) => digest(at)) };
    await picking({ asked }).choose();
    expect(asked.value).toHaveLength(CARD_ASKS_LIMIT);
    expect(asked.value[0]).toBe(digest(1));
    // What it cannot read is as nothing kept.
    const odd = { value: ["text"] };
    expect(await picking({ asked: odd }).choose()).toEqual(picked("b", "ai"));
    expect(odd.value).toHaveLength(1);
  });

  it("uses an answer that could not be kept", async () => {
    const run = picking();
    run.record.write.mockRejectedValueOnce(new Error("synthetic"));
    expect(await run.choose()).toEqual(picked("b", "ai"));
  });
});

describe("a login whose card was stopped, refused or chosen", () => {
  it("gets none without the person any more, over a restart, and others still do", async () => {
    const items = [cardItem("a", NAMED)];
    const run = picking({ items });
    expect(await run.picker.open(run.login.owner)).toBe(true);
    expect(await run.picker.close(run.login.owner)).toBe(true);
    expect(await run.picker.close(run.login.owner)).toBe(true);
    expect(run.record.write).toHaveBeenCalledOnce();
    expect(await run.choose()).toBeUndefined();
    const next = picking({ items, stored: run.stored });
    expect(await next.choose()).toBeUndefined();
    for (const other of [
      { itemId: "login-2" },
      { origin: "https://other.example.test" },
      { userId: "other-account" },
      { server: "cloud-eu" as const },
      { provider: "bitwarden" as const },
    ])
      // oxlint-disable-next-line no-await-in-loop -- one login after another
      expect(await next.picker.open({ ...run.login.owner, ...other })).toBe(true);
  });

  it("stays closed in this worker when it could not be written, and says so", async () => {
    const run = picking();
    run.record.write.mockRejectedValueOnce(new Error("synthetic"));
    expect(await run.picker.close(run.login.owner)).toBe(false);
    expect(await run.picker.open(run.login.owner)).toBe(false);
  });

  it("counts as closed while the record cannot be read, and is read again later", async () => {
    const run = picking({ items: [cardItem("a", NAMED)] });
    run.record.read.mockRejectedValue(new Error("synthetic"));
    expect(await run.choose()).toBeUndefined();
    expect(await run.picker.close(run.login.owner)).toBe(false);
    run.record.read.mockResolvedValue(undefined);
    expect(await run.choose()).toEqual(picked("a", "name"));
  });

  it("drops what it cannot read of the record, and the oldest over the limit", async () => {
    const digest = (at: number) => at.toString(16).padStart(64, "0");
    const run = picking({
      stored: {
        value: {
          closed: [7, "text", ...Array.from({ length: CARD_PICKS_LIMIT }, (_d, at) => digest(at))],
          guesses: [
            { key: digest(1), tried: ["a", "a", "a"] },
            ...Array.from({ length: CARD_PICKS_LIMIT + 1 }, (_d, at) => ({
              key: digest(at),
              tried: ["a"],
            })),
          ],
          answers: [{ key: "text", itemId: null }, { key: digest(1), itemId: "a" }, null],
        },
      },
    });
    await run.picker.close(run.login.owner);
    const kept = run.stored.value as { closed: string[]; guesses: unknown[]; answers: unknown[] };
    expect(kept.closed).toHaveLength(CARD_PICKS_LIMIT);
    expect(kept.closed[0]).toBe(digest(1));
    expect(kept.guesses).toHaveLength(CARD_PICKS_LIMIT);
    expect(kept.guesses[0]).toEqual({ key: digest(1), tried: ["a"] });
    expect(kept.answers).toEqual([{ key: digest(1), itemId: "a" }]);
  });
});

describe("the tries of a login whose card the AI chose", () => {
  const owner = account("login-1").owner;
  // Neither name decides, so the AI is asked.
  const items = [cardItem("a", "Zentora"), cardItem("b", "Kalmio")];

  it("are two in all, whichever card and tab, also over a restart", async () => {
    const run = picking({ items });
    expect(await run.picker.take(owner, "a", "ai")).toBe(true);
    expect(run.record.write).toHaveBeenCalledOnce();
    expect(JSON.stringify(run.stored.value)).not.toMatch(/Example|shop|login-1/u);
    expect(await run.choose()).toMatchObject({ by: "ai" });
    const next = picking({ items, stored: run.stored });
    const both = [next.picker.take(owner, "a", "ai"), next.picker.take(owner, "b", "ai")];
    expect((await Promise.all(both)).filter(Boolean)).toHaveLength(1);
    // The AI is not asked then, and the login keeps no other end.
    expect(await next.choose()).toBeUndefined();
    expect(next.ask).not.toHaveBeenCalled();
    expect(next.lines).toEqual([]);
    expect(await next.picker.open(owner)).toBe(true);
    expect(await next.picker.take({ ...owner, itemId: "login-2" }, "a", "ai")).toBe(true);
    expect(
      await next.picker.take({ ...owner, origin: "https://other.example.test" }, "a", "ai"),
    ).toBe(true);
  });

  it("give no value when one could not be written, or the choice ended", async () => {
    const run = picking({ items });
    run.record.write.mockRejectedValueOnce(new Error("synthetic"));
    expect(await run.picker.take(owner, "a", "ai")).toBe(false);
    // It counts all the same while this worker runs.
    expect(await run.picker.take(owner, "a", "ai")).toBe(true);
    expect(await run.picker.take(owner, "a", "ai")).toBe(false);
    const stopped = picking({ items });
    stopped.record.write.mockImplementationOnce(async () => {
      // The person stops it in the popup while the try is written.
      void stopped.picker.close(owner);
      await vi.waitFor(async () => expect(await stopped.picker.open(owner)).toBe(false));
    });
    expect(await stopped.picker.take(owner, "a", "ai")).toBe(false);
    expect(await stopped.picker.take(owner, "a", "ai")).toBe(false);
    const unread = picking({ items });
    unread.record.read.mockRejectedValue(new Error("synthetic"));
    expect(await unread.picker.take(owner, "a", "ai")).toBe(false);
    expect(await unread.picker.guessed(owner, "a")).toBeUndefined();
  });

  it.each([
    ["name", { items: [cardItem("a", NAMED)] }],
    ["site-default", { settings: site("a") }],
  ] as ["name" | "site-default", Options][])(
    "are not counted for the card that the %s decides, which only an end stops",
    async (by, options) => {
      const run = picking(options);
      for (let fill = 0; fill < 4; fill += 1) {
        // oxlint-disable-next-line no-await-in-loop -- one fill after another
        expect(await run.choose()).toEqual(picked("a", by));
        // oxlint-disable-next-line no-await-in-loop -- as above
        expect(await run.picker.take(owner, "a", by)).toBe(true);
      }
      expect(run.record.write).not.toHaveBeenCalled();
      // Nor do tries of the AI's end it.
      for (const itemId of ["a", "b"])
        // oxlint-disable-next-line no-await-in-loop -- as above
        expect(await run.picker.take(owner, itemId, "ai")).toBe(true);
      expect(await run.choose()).toEqual(picked("a", by));
      await run.picker.close(owner);
      expect(await run.choose()).toBeUndefined();
      expect(await run.picker.take(owner, "a", by)).toBe(false);
    },
  );

  it("are not taken where no login ran in the tab, whose card only a name or default decides", async () => {
    const session = async (options: Options) => {
      const run = picking(options);
      const { loginId: _none, ...rest } = run.login;
      return { run, found: await run.picker.choose(TAB, form(), rest) };
    };
    const named = await session({ items: [cardItem("a", NAMED)] });
    expect(named.found).toEqual(picked("a", "name"));
    expect((await session({ settings: site("a") })).found).toEqual(picked("a", "site-default"));
    const { run, found } = await session({ items });
    expect(found).toBeUndefined();
    expect(run.ask).not.toHaveBeenCalled();
  });
});

describe("a login's links that came from a guess", () => {
  const owner = account("login-1").owner;

  it("stay told as one over a restart, until the person chooses", async () => {
    const run = picking();
    expect(await run.picker.guessed(owner, "a")).toBeUndefined();
    await run.picker.take(owner, "a", "ai");
    // A try alone makes no link of the same card a guess.
    expect(await run.picker.guessed(owner, "a")).toBeUndefined();
    expect(await run.picker.mark(owner, "a", "ai")).toBe(true);
    expect(await run.picker.open(owner)).toBe(true);
    // Its try still counts when the link could not be written.
    expect(run.stored.value).toMatchObject({ guesses: [{ tried: ["a"] }] });
    expect(await run.picker.linked(owner, "a")).toBe(true);
    expect(await run.picker.open(owner)).toBe(false);
    const next = picking({ stored: run.stored });
    expect(await next.picker.guessed(owner, "a")).toBe("ai");
    expect(await next.picker.guessed(owner, "b")).toBeUndefined();
    // Said at every later form, also while the vault is locked, it writes nothing.
    await next.picker.linked(owner, "a");
    await next.picker.linked(owner);
    expect(next.record.write).not.toHaveBeenCalled();
    expect(await next.picker.guessed(owner, "a")).toBe("ai");
    expect(await next.picker.close(owner)).toBe(true);
    expect(await next.picker.guessed(owner, "a")).toBeUndefined();
    // No mark comes back once the choice ended.
    expect(await next.picker.mark(owner, "a", "ai")).toBe(false);
    expect(await next.picker.guessed(owner, "a")).toBeUndefined();
  });

  it("are the person's once they name another card, as from another device", async () => {
    const run = picking();
    await run.picker.mark(owner, "a", "name");
    await run.picker.linked(owner, "b");
    expect(await run.picker.guessed(owner, "a")).toBeUndefined();
    // So are those of a card only tried here.
    const tried = picking();
    await tried.picker.take(owner, "a", "ai");
    await tried.picker.linked(owner, "a");
    expect(await tried.picker.guessed(owner, "a")).toBeUndefined();
    expect(tried.stored.value).toMatchObject({ closed: [expect.anything()], guesses: [] });
  });

  it("are not written when the mark could not be", async () => {
    const run = picking();
    run.record.write.mockRejectedValueOnce(new Error("synthetic"));
    expect(await run.picker.mark(owner, "a", "name")).toBe(false);
  });
});

describe("a page that asks for no card any more", () => {
  const top = form().documents[0]!;
  const judged = (judgement: unknown, more: Parameters<typeof form>[0] = {}) =>
    asksNoCard(
      form({ verifies: false, documents: [{ ...top, judgement: judgement as never }], ...more }),
    );
  const none = { outcome: "abstained", source: "call", reason: "no-card-form" };
  const judgedAs = (details: unknown[]) => ({
    outcome: "judged",
    source: "call",
    purpose: "unclear",
    meaning: "00000000",
    details,
  });

  it.each<[string, boolean, boolean]>([
    ["a judged page without a card form", judged(none), true],
    ["a judged page without a card input", judged(judgedAs([])), true],
    ["one that is still judged", judged(none, { pending: true }), false],
    ["one that shows the form", judged(none, { verifies: true }), false],
    [
      "one with another card input",
      judged({ ...top.judgement, details: [{ candidate: "n", field: "card-number" }] }),
      false,
    ],
    ["one whose judgement failed", judged({ outcome: "failed", reason: "network" }), false],
    ["one that was not judged", asksNoCard(form({ verifies: false, documents: [] })), false],
  ])("tells %s", (_name, answer, expected) => {
    expect(answer).toBe(expected);
  });
});
