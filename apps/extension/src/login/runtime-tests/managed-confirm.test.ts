// A page after the login filled from a managed vault (ADR 0093 amendment of 2026-12-30): the
// real source over a synthetic host, whose requests take as long as a test says.
import { isDeepStrictEqual } from "node:util";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseLoginRecipe,
  type LoginOperation,
  type SavedLoginBinding,
  type SettingsResponse,
} from "@pateat/contracts";
import { login as managedItem } from "../../vault/__fixtures__/recludat";
import { keyGeneration, registered } from "./managed-host";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { heldSettings } = await import("../../vault/managed");
const { createRecludatLogin } = await import("../../vault/recludat-login");
const { sessionValue } = await import("../../storage");
const { createPageReach, PAGE_REACH_KEY } = await import("../page-reach");
const { pickFixture } = await import("./confirmation-pick-fixture");
const {
  origin,
  connectionId,
  itemId,
  otherItemId,
  uris,
  userId,
  savedBinding,
  sender,
  confirmations,
  authenticated,
  configure,
  announce,
  settled,
  cached,
  target,
  clicks,
  generation,
  start,
  shownHello,
  excludingLive,
  liveEvidence,
  liveRevisionDate,
} = pickFixture(fake);
const password = `synthetic ${connectionId} login.password`;
const username = `synthetic ${connectionId} login.username`;

type ManagedItem = ReturnType<typeof managedItem>;
/** Starts the runtime of the test's tab, whose vault is a managed one once it is there. */
type Begin = (live: NonNullable<Parameters<typeof authenticated>[0]>) => Promise<{
  h: Awaited<ReturnType<typeof authenticated>>["h"];
  reports: Awaited<ReturnType<typeof authenticated>>["reports"];
}>;

/**
 * A login confirmed in tab 1, or what `begin` starts there, whose vault is a managed one from
 * then on, and the site's verification page. The host answers one request at a time, each after `takes` ms. The page
 * asks as the content script does: whether its operation holds, whether its form may submit to
 * `destination` when that is on another origin, and just before it fills whether the operation
 * still holds.
 */
async function verification(
  takes = 0,
  {
    destination,
    fields = [],
    ids = [itemId],
    item = {},
    recipe = cached(),
    begin = authenticated,
  }: {
    destination?: string | undefined;
    /** The custom fields of every item. */
    fields?: ManagedItem["fields"];
    /** The items that match the page. */
    ids?: string[];
    item?: Partial<ManagedItem>;
    recipe?: ReturnType<typeof cached>;
    begin?: Begin;
  } = {},
) {
  const vault = registered(
    { connectionId, userId },
    ids.map((id) =>
      managedItem({
        id,
        uris: [{ uri: `${origin}/`, match: null }],
        fields,
        credentials: [],
        ...item,
      }),
    ),
  );
  let managing = false;
  const { h, reports } = await begin({
    uris: (id, url) => (managing ? managed.uris(id, url) : uris(id, url)),
    usernames: (...args) => managed.usernames(...args),
    bindingSnapshotCurrent: (id, snapshot) => !managing || managed.snapshotCurrent(id, snapshot),
    heldSettings: async () => (managing ? held.get() : undefined),
  });
  const { server } = vault.host;
  const managed = createRecludatLogin({
    hosts: [vault.host],
    launch: async () => ({
      ready: true,
      connections: [{ connectionId, server, userId, keyGeneration }],
    }),
    settings: async () => structuredClone(h.settings.settings),
    regex: { run: async () => new Map() },
  });
  const settings = {
    read: async () => structuredClone(h.settings),
    handle: async (): Promise<SettingsResponse> => ({
      version: 1,
      ok: true,
      snapshot: structuredClone(h.settings),
      catalog: await managed.metadata.catalog(structuredClone(h.settings)),
    }),
  };
  const held = heldSettings(settings, managed);
  managing = true;
  const slow =
    <Args extends unknown[], T>(answer: (...args: Args) => Promise<T>) =>
    async (...args: Args) => {
      if (takes) await new Promise((resolve) => setTimeout(resolve, takes));
      return answer(...args);
    };
  vault.scan.mockImplementation(slow(vault.scan.getMockImplementation()!));
  vault.field.mockImplementation(slow(vault.field.getMockImplementation()!));
  vault.usernames.mockImplementation(slow(vault.usernames.getMockImplementation()!));
  h.store.handle.mockImplementation(settings.handle);
  h.fields.mockImplementation(managed.fields);
  configure(h, recipe);
  const filled: unknown[] = [];
  fake.state.onExecute = async (message) => {
    const { attemptId, operationId, expiresAt } = message["operation"] as LoginOperation;
    const ask = async (request: { type: string; destination?: string }, answer: unknown) => {
      const given = await h.login.handle(
        { version: 1, token: "synthetic-token", attemptId, operationId, ...request },
        sender({ documentId: "confirmation-document" }),
      );
      if (!isDeepStrictEqual(given, answer) || Date.now() >= expiresAt) throw new Error("refused");
    };
    await ask({ type: "login.operation.authorize" }, true);
    if (destination) await ask({ type: "login.destination.check", destination }, { ok: true });
    await ask({ type: "login.operation.authorize" }, true);
    filled.push(structuredClone({ values: message["values"], account: message["account"] }));
  };
  const ends = () =>
    reports.flatMap((entry) =>
      entry.type === "refused" && entry.detail?.startsWith("confirm-fill")
        ? [[entry.detail, entry.stoppedAt]]
        : [],
    );
  const slots = () => vault.field.mock.calls.map(([, , slot]) => slot);
  return { h, reports, vault, managed, settings, filled, ends, slots };
}
/** Another origin of the page's site, which the item's URI matches too. */
const elsewhere = "https://sibling.login.example/guarded";
const values = [{ slot: "password", value: password, secret: "password" }];
/** The clock of these tests jumps from one timer to the next. */
const timeout = 900_000;

describe("a page after the login with a managed vault", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    vi.setTimerTickMode("nextTimerAsync");
  });

  it.each([
    [0, "its own origin", undefined, 6],
    [2_800, "its own origin", undefined, 6],
    [6_000, "its own origin", undefined, 6],
    [0, "another origin", elsewhere, 7],
    [4_000, "another origin", elsewhere, 7],
  ])(
    "fills it in time from a vault that takes %i ms for each request, for a form to %s",
    async (takes, _to, destination, reads) => {
      const { h, vault, filled, slots } = await verification(takes, { destination });
      await announce(h);
      await vi.waitFor(() => expect(filled).toEqual([{ values, account: { username } }]), {
        timeout,
      });
      await settled(h);
      expect(slots()).toEqual(["login.password", "login.username"]);
      // The announcement, the work's account, the plans before and after the values are read,
      // and each of the page's questions: two, and one more for a form to another origin.
      expect(vault.scan).toHaveBeenCalledTimes(reads);
    },
  );

  it.each([
    ["its own origin", undefined],
    ["another origin", elsewhere],
  ])("fills a form to %s while eight other tabs read the vault", async (_to, destination) => {
    const { h, managed, settings, filled } = await verification(2_000, { destination });
    const page = {
      document: { tabId: 2, frameId: 0, documentId: "other", origin },
      topDocumentId: "other",
      url: `${origin}/signin`,
      topUrl: `${origin}/signin`,
      incognito: false,
    };
    const done = new AbortController();
    const tab = async () => {
      while (!done.signal.aborted) {
        // eslint-disable-next-line no-await-in-loop
        const answer = await settings.handle();
        const connection = answer.ok ? answer.catalog.connections[0]! : undefined;
        // eslint-disable-next-line no-await-in-loop
        await managed.usernames([{ connection: connection!, itemId }], { page: () => page });
      }
    };
    const others = Promise.all(Array.from({ length: 8 }, tab));
    try {
      await announce(h);
      await vi.waitFor(() => expect(filled).toEqual([{ values, account: { username } }]), {
        timeout,
      });
    } finally {
      done.abort();
      await others;
    }
    await settled(h);
  });

  it("reads and types only the hidden custom field its slot is bound to", async () => {
    const name = "取引パスワード";
    const { h, filled, slots } = await verification(0, {
      fields: [
        { name: "PIN", type: 1, linkedId: null, code: false },
        { name, type: 1, linkedId: null, code: false },
      ],
    });
    h.settings.settings.bindings.push({
      ...savedBinding,
      recipeId: "synthetic-confirm",
      slots: [{ slot: "password", field: { custom: name } }],
    } satisfies SavedLoginBinding);
    await announce(h);
    await vi.waitFor(() => expect(filled).toHaveLength(1), { timeout });
    await settled(h);
    const value = `synthetic ${connectionId} custom.1`;
    expect(filled).toEqual([
      {
        values: [{ slot: "password", value, secret: "hidden", question: { whole: name } }],
        account: { username },
      },
    ]);
    expect(slots()).toEqual(["custom.1", "login.username"]);
  });

  it.each(["login.password", "login.username"])(
    "reads the %s once more when its read ran out of time",
    async (slow) => {
      const { h, vault, filled, slots } = await verification();
      const answer = vault.field.getMockImplementation()!;
      let hung = false;
      vault.field.mockImplementation(async (...args) => {
        if (args[2] !== slow || hung) return answer(...args);
        hung = true;
        return new Promise(() => {});
      });
      await announce(h);
      await vi.waitFor(() => expect(filled).toEqual([{ values, account: { username } }]), {
        timeout,
      });
      await settled(h);
      expect(slots()).toEqual(
        ["login.password", "login.username"].flatMap((slot) =>
          slot === slow ? [slot, slot] : [slot],
        ),
      );
      expect(confirmations()).toHaveLength(1);
    },
  );

  it.each([
    ["runs out of time twice", () => new Promise<never>(() => {}), 2],
    ["fails", async () => Promise.reject(new Error("synthetic outage")), 1],
  ])("fills nothing when the read of the value %s", async (_how, answer, reads) => {
    const { h, vault, ends, slots } = await verification();
    vault.field.mockImplementation(answer);
    await announce(h);
    await vi.waitFor(() => expect(ends()).toContainEqual(["confirm-fill-stopped", "value"]), {
      timeout,
    });
    await settled(h);
    expect(slots()).toHaveLength(reads);
    expect(confirmations()).toEqual([]);
  });

  it.each(["answers", "never answers"])(
    "fills nothing once the page is gone while a read %s",
    async (how) => {
      const { h, vault, slots } = await verification();
      const answer = vault.field.getMockImplementation()!;
      vault.field.mockImplementation(async (...args) => {
        for (const listener of fake.state.removed) listener(1);
        return how === "answers" ? answer(...args) : new Promise(() => {});
      });
      await announce(h);
      await vi.waitFor(() => expect(vault.field).toHaveBeenCalled(), { timeout });
      await settled(h);
      await new Promise((resolve) => setTimeout(resolve, 60_000));
      expect(slots()).toEqual(["login.password"]);
      expect(confirmations()).toEqual([]);
    },
  );

  it("fills nothing when the vault changed after its values were read", async () => {
    const { h, vault, ends } = await verification();
    const answer = vault.field.getMockImplementation()!;
    vault.field.mockImplementation(async (...args) => {
      const value = await answer(...args);
      if (args[2] === "login.username") vault.change([]);
      return value;
    });
    await announce(h);
    await vi.waitFor(() => expect(ends()).toContainEqual(["confirm-fill-stopped", "changed"]), {
      timeout,
    });
    await settled(h);
    expect(confirmations()).toEqual([]);
  });

  it("lets the page fill nothing once the vault changed after it was sent the values", async () => {
    const { h, vault, filled, ends } = await verification();
    const authorize = fake.state.onExecute!;
    fake.state.onExecute = async (...args) => {
      vault.change([]);
      await authorize(...args);
    };
    await announce(h);
    await vi.waitFor(() => expect(ends()).toContainEqual(["confirm-fill-stopped", "delivery"]), {
      timeout,
    });
    await settled(h);
    expect(filled).toEqual([]);
  });
});

/** The name of the page's input, and of the item's hidden field that answers it. */
const tradingSlot = "取引パスワード :";
const tradingName = "取引パスワード";
const hidden = (name: string): ManagedItem["fields"][number] => ({
  name,
  type: 1,
  linkedId: null,
  code: false,
});
const tradingFields = [hidden("PIN"), hidden(tradingName)];
/** What the page is sent: the second custom field's value, never the login's password. */
const traded = {
  values: [
    {
      slot: tradingSlot,
      value: `synthetic ${connectionId} custom.1`,
      secret: "hidden",
      question: { whole: tradingName },
    },
  ],
  account: { username },
};
/** The site's verification page, whose recipe asks for the one custom slot. */
const trading = () =>
  parseLoginRecipe({
    ...cached(),
    slots: [tradingSlot],
    steps: [
      {
        kind: "fill",
        path: "/confirm",
        fields: [{ slot: tradingSlot, target: target("password") }],
      },
      { kind: "click", path: "/confirm", target: target("login"), purpose: "submit" },
    ],
  });
/** Settings that exclude the field, on an item whose custom fields were reviewed. */
const reviewed = { evidence: liveEvidence, revisionDate: liveRevisionDate };
const excluded = () => excludingLive([{ custom: tradingName, position: 1, count: 1 }]);
const unanswered: [string, Partial<ManagedItem>, ReturnType<typeof excluded> | undefined][] = [
  ["has no field of that name", { fields: [hidden("PIN"), hidden(`${tradingName} 2`)] }, undefined],
  ["has a field of that name the settings exclude", reviewed, excluded()],
];

describe("a custom slot named as a field of the item, on a device that was told no slot map", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    vi.setTimerTickMode("nextTimerAsync");
  });

  /** The recipe's page of a device whose service answers no slot map. */
  async function untold(
    takes: number,
    { begin = authenticated, ...rest }: Parameters<typeof verification>[1] = {},
  ) {
    const { service } = generation();
    const page = await verification(takes, {
      fields: tradingFields,
      recipe: trading(),
      ...rest,
      begin: (live) => begin({ ...live, generation: service }),
    });
    /** The values read, each with its item. */
    const reads = () => page.vault.field.mock.calls.map(([, id, slot]) => [id, slot]);
    /** How the page's fill ended, once it did, and whose account it was for. */
    const ended = async () => {
      const outcomes = () =>
        page.reports.flatMap((entry) =>
          entry.type === "refused" && /^confirm-(?:filled|fill-)/.test(entry.detail ?? "")
            ? [[entry.detail, entry.accountSource, entry.stoppedAt]]
            : [],
        );
      await vi.waitFor(() => expect(outcomes()).not.toEqual([]), { timeout });
      await settled(page.h);
      return outcomes();
    };
    return { ...page, service, reads, ended };
  }

  describe("after a confirmed login", () => {
    it.each([0, 2_800])(
      "fills it from a vault that takes %i ms for each request",
      async (takes) => {
        const { h, filled, ended, reads, service } = await untold(takes);
        await announce(h);
        expect(await ended()).toEqual([["confirm-filled", "login", undefined]]);
        expect(filled).toEqual([traded]);
        expect(reads()).toEqual([
          [itemId, "custom.1"],
          [itemId, "login.username"],
        ]);
        expect(service.slotFields).toHaveBeenCalledWith("synthetic-confirm");
        // A fill of a page after the login saves no binding.
        expect(h.settings.settings.bindings).toEqual([savedBinding]);
      },
    );

    it.each(unanswered)("fills nothing from an item that %s", async (_what, item, settings) => {
      const { h, filled, ended, reads } = await untold(0, { item });
      Object.assign(h.settings.settings, settings);
      await announce(h);
      expect(await ended()).toEqual([["confirm-fill-stopped", "login", "plan"]]);
      expect(filled).toEqual([]);
      expect(reads()).toEqual([]);
    });

    it("keeps the answer of this device's slot map, also when its field is gone", async () => {
      const { h, filled, ended, reads, service } = await untold(0);
      const [slot] = trading().slots;
      service.slotFields.mockResolvedValue([{ slot: slot!, field: { custom: "Gone" } }]);
      await announce(h);
      expect(await ended()).toEqual([["confirm-fill-stopped", "login", "plan"]]);
      expect(filled).toEqual([]);
      expect(reads()).toEqual([]);
    });
  });

  describe("in a tab without a login of the origin", () => {
    /** Such a tab, on a device that has saved nothing of the site. */
    const signedElsewhere =
      (settings: Parameters<typeof start>[0] = {}): Begin =>
      async (live) =>
        start({ siteDefaults: [], bindings: [], ...settings }, live);
    /** The page announces its form, then reports its first step shown. */
    async function announceShown(h: Awaited<ReturnType<Begin>>["h"]) {
      await announce(h);
      await shownHello(h, { documentId: "confirmation-document" });
    }
    /** The page, which shows the username of the item `shows` when that is one. */
    async function opened(
      takes: number,
      { shows, ...rest }: Parameters<typeof untold>[1] & { shows?: string } = {},
    ) {
      const page = await untold(takes, { begin: signedElsewhere(), ...rest });
      // A new login's lookup takes only recipes that run a login, as the recipe cache's does.
      page.h.recipes.recipe.mockResolvedValue(undefined);
      fake.state.present = new Set(["password", "login", "authenticated"]);
      fake.state.signs = (message) => ({
        password: true,
        code: false,
        captcha: false,
        invalid: false,
        alert: false,
        username:
          shows !== undefined &&
          (message["account"] as { username?: string } | undefined)?.username ===
            `synthetic ${connectionId} ${shows}`,
      });
      fake.state.onReconnect = () => announceShown(page.h);
      await announceShown(page.h);
      return page;
    }

    it.each([
      [0, "whose username the page shows", "shown", [itemId, otherItemId], otherItemId],
      [2_800, "whose username the page shows", "shown", [itemId, otherItemId], otherItemId],
      [0, "that is the only match", "only", [itemId], undefined],
      [2_800, "that is the only match", "only", [itemId], undefined],
    ])(
      "fills it from a vault that takes %i ms for each request, for the item %s",
      async (takes, _which, source, ids, shows) => {
        const { h, filled, ended, reads, service } = await opened(takes, {
          ids,
          ...(shows ? { shows } : {}),
        });
        expect(await ended()).toEqual([["confirm-filled", source, undefined]]);
        expect(filled).toEqual([traded]);
        expect(reads()).toEqual([
          [shows ?? itemId, "custom.1"],
          [shows ?? itemId, "login.username"],
        ]);
        expect(confirmations().map(({ operation }) => operation.attemptId)).toEqual([
          `confirm:${source}`,
        ]);
        expect(clicks()).toEqual([]);
        expect(service.slotFields).toHaveBeenCalledWith("synthetic-confirm");
        expect(h.settings.settings.bindings).toEqual([]);
      },
    );

    it.each(
      unanswered.flatMap(([what, item, settings]) => [
        [what, "shown", item, settings] as const,
        [what, "only", item, settings] as const,
      ]),
    )(
      "fills nothing from an item that %s, found as the %s one",
      async (_what, source, item, settings) => {
        const { filled, ended, reads } = await opened(0, {
          item,
          begin: signedElsewhere(settings),
          ...(source === "shown" ? { shows: itemId } : {}),
        });
        expect(await ended()).toEqual([["confirm-fill-stopped", source, "plan"]]);
        expect(filled).toEqual([]);
        expect(confirmations()).toEqual([]);
        expect(reads()).toEqual([]);
      },
    );
  });

  describe("when the slot is the label of any secret answer and the field is named as the question", () => {
    const label = "秘密のこたえ";
    const question = "初めて飼ったペットの名前は?";
    const fieldName = "初めて飼ったペットの名前は";
    const asked = [hidden("PIN"), hidden(fieldName)];
    const secret = () =>
      parseLoginRecipe(JSON.parse(JSON.stringify(trading()).replaceAll(tradingSlot, label)));
    /** The page asks `shown`; its recipe names the slot after the input's label. */
    async function asks(
      shown: string | undefined,
      { fields = asked, ...rest }: Parameters<typeof untold>[1] = {},
      takes = 0,
    ) {
      fake.state.question = shown;
      return untold(takes, { recipe: secret(), fields, ...rest });
    }
    const answered = (index: number, whole: string) => [
      {
        values: [
          {
            slot: label,
            value: `synthetic ${connectionId} custom.${index}`,
            secret: "answer",
            question: { whole },
          },
        ],
        account: { username },
      },
    ];

    it.each([0, 2_800])(
      "fills it from a vault that takes %i ms for each request",
      async (takes) => {
        const { h, filled, ended, reads } = await asks(question, {}, takes);
        await announce(h);
        expect(await ended()).toEqual([["confirm-filled", "login", undefined]]);
        expect(filled).toEqual(answered(1, fieldName));
        expect(reads()).toEqual([
          [itemId, "custom.1"],
          [itemId, "login.username"],
        ]);
        expect(clicks().filter(({ operation }) => operation.step.path === "/confirm")).toEqual([]);
        expect(h.settings.settings.bindings).toEqual([savedBinding]);
      },
    );

    it("presses the button of a page that only confirms the person by it (ADR 0035)", async () => {
      const pageReach = createPageReach(sessionValue(PAGE_REACH_KEY));
      const at = { documentId: "confirmation-document", path: "/confirm" };
      const looks: unknown[] = [];
      const { h, reports, ended } = await asks(question, {
        begin: (live) => authenticated({ ...live, pageReach }),
      });
      fake.state.onIdentity = async (message) => {
        looks.push(message["value"]);
        if (message["type"] === "login.identity.look") {
          await pageReach.loginActed(1, at);
          await pageReach.announced(1, at);
          await pageReach.shown(1, at, "navigate");
          return { ok: true };
        }
        const { token, pressId } = message;
        const authorize = { type: "login.identity.authorize", token, pressId, destinations: [] };
        const from = sender({ documentId: at.documentId });
        return { ok: (await h.login.handle({ version: 1, ...authorize }, from)) === true };
      };
      await announce(h);
      expect(await ended()).toEqual([["confirm-filled", "login", undefined]]);
      fake.state.onIdentity = undefined;
      expect(looks).toEqual([
        { name: fieldName, question: { whole: fieldName } },
        `synthetic ${connectionId} custom.1`,
      ]);
      expect(
        reports.flatMap((entry) => (entry.type === "identity-page" ? [entry.outcome] : [])),
      ).toEqual(["submitted"]);
    });

    it.each<[string, string | undefined, Parameters<typeof untold>[1]]>([
      ["shows no question", undefined, {}],
      ["asks a question no field is named as", "母の旧姓は?", {}],
      ["asks what two fields are named as", question, { fields: [asked[1]!, asked[1]!] }],
      ["asks only a part of the field's name", "ペットの名前は?", {}],
    ])("fills nothing where the page %s", async (_what, shown, rest) => {
      const { h, filled, ended, reads } = await asks(shown, rest);
      await announce(h);
      expect(await ended()).toEqual([["confirm-fill-stopped", "login", "plan"]]);
      expect(filled).toEqual([]);
      expect(reads()).toEqual([]);
    });

    const link = (custom: string, confirmed?: string) => ({
      origin,
      provider: "bitwarden" as const,
      server: "cloud-us" as const,
      userId,
      itemId,
      detail: "secret-answer" as const,
      source: { itemId, field: { custom } },
      ...(confirmed ? { question: confirmed } : {}),
    });

    it("fills it from the field the person linked to the question", async () => {
      const { h, filled, ended } = await asks(question);
      h.settings.settings.detailLinks = [link("PIN", "初めて飼ったペットの名前は")];
      await announce(h);
      expect(await ended()).toEqual([["confirm-filled", "login", undefined]]);
      expect(filled).toEqual([
        expect.objectContaining({
          values: [
            expect.objectContaining({
              value: `synthetic ${connectionId} custom.0`,
              question: { question: "初めて飼ったペットの名前は" },
            }),
          ],
        }),
      ]);
    });

    it("fills nothing from a linked field named as a label the page shows", async () => {
      const name = "秘密の質問";
      const { h, filled, ended, reads } = await asks(`${name}: ${question}`, {
        fields: [hidden("PIN"), hidden(name)],
      });
      h.settings.settings.detailLinks = [link(name)];
      await announce(h);
      expect(await ended()).toEqual([["confirm-fill-stopped", "login", "plan"]]);
      expect(filled).toEqual([]);
      expect(reads()).toEqual([]);
    });

    it("says that the input never showed", async () => {
      const { h, filled, ended, reads } = await asks(question);
      fake.state.awaitReply = () => ({ ok: false });
      try {
        await announce(h);
        expect(await ended()).toEqual([["confirm-fill-stopped", "login", "not-ready"]]);
      } finally {
        fake.state.awaitReply = undefined;
      }
      expect(filled).toEqual([]);
      expect(reads()).toEqual([]);
    });

    it.each([
      ["beside the username", "username", true],
      ["not beside another slot that nothing names", "PIN 2", false],
    ])("fills it %s", async (_what, slot, fills) => {
      const recipe = secret();
      const fields = [
        { slot, target: target("username") },
        { slot: label, target: target("password") },
      ];
      const { h, filled, ended } = await asks(question, {
        recipe: parseLoginRecipe({
          ...recipe,
          slots: [slot, label],
          steps: [{ kind: "fill", path: "/confirm", fields }, recipe.steps[1]],
        }),
      });
      await announce(h);
      expect(await ended()).toEqual([
        fills ? ["confirm-filled", "login", undefined] : ["confirm-fill-stopped", "login", "plan"],
      ]);
      expect(filled).toHaveLength(fills ? 1 : 0);
    });

    it("fills nothing from a field the settings exclude", async () => {
      const { h, filled, ended, reads } = await asks(question, { item: reviewed });
      Object.assign(
        h.settings.settings,
        excludingLive([{ custom: fieldName, position: 1, count: 1 }]),
      );
      await announce(h);
      expect(await ended()).toEqual([["confirm-fill-stopped", "login", "plan"]]);
      expect(filled).toEqual([]);
      expect(reads()).toEqual([]);
    });

    it("keeps this device's slot map, also when its field is gone", async () => {
      const { h, filled, ended, reads, service } = await asks(question);
      service.slotFields.mockResolvedValue([{ slot: label, field: { custom: "Gone" } }]);
      await announce(h);
      expect(await ended()).toEqual([["confirm-fill-stopped", "login", "plan"]]);
      expect(filled).toEqual([]);
      expect(reads()).toEqual([]);
    });

    it("keeps the field of a synced binding of the recipe", async () => {
      const { h, filled, ended } = await asks(question);
      h.settings.settings.bindings.push({
        ...structuredClone(savedBinding),
        recipeId: "synthetic-confirm",
        slots: [{ slot: label, field: { custom: "PIN" } }],
      });
      await announce(h);
      await ended();
      expect(filled).toEqual([
        expect.objectContaining({
          values: [expect.objectContaining({ value: `synthetic ${connectionId} custom.0` })],
        }),
      ]);
    });

    it("fills nothing once the settings exclude the field before the page is filled", async () => {
      const { h, filled, ended } = await asks(question, { item: reviewed });
      const authorize = fake.state.onExecute!;
      fake.state.onExecute = async (...args) => {
        Object.assign(
          h.settings.settings,
          excludingLive([{ custom: fieldName, position: 1, count: 1 }]),
        );
        await authorize(...args);
      };
      await announce(h);
      expect(await ended()).not.toContainEqual(["confirm-filled", "login", undefined]);
      expect(filled).toEqual([]);
    });
  });
});

describe("a registration page with a managed vault (ADR 0018, 2026-12-30)", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    vi.setTimerTickMode("nextTimerAsync");
  });
  const registration = [
    { by: "name", value: "pw" },
    { by: "name", value: "pw_r" },
  ];
  /** The site's registration page in a tab where no login ran. */
  async function registers(takes: number, named: string[] = []) {
    const page = await verification(takes, {
      ids: [itemId, otherItemId],
      begin: async (live) =>
        start(
          { siteDefaults: [], bindings: [] },
          { ...live, agentAccounts: { named: async () => named, tell: async () => undefined } },
        ),
    });
    page.h.recipes.recipe.mockResolvedValue(undefined);
    page.h.recipes.routes.mockResolvedValue([]);
    page.h.recipes.starts.mockResolvedValue([]);
    await page.h.login.handle(
      {
        version: 1,
        type: "login.document.ready",
        token: "synthetic-token",
        signIn: { path: "/confirm", registration },
      },
      sender({ documentId: "confirmation-document" }),
    );
    return page;
  }

  it.each([0, 2_800])(
    "fills the named account's password from a vault that takes %i ms for each request",
    async (takes) => {
      const { filled, slots, vault, h } = await registers(takes, [otherItemId]);
      await vi.waitFor(() => expect(filled).toHaveLength(1), { timeout });
      await settled(h);
      expect(filled).toEqual([
        {
          values: ["password", "password-repeated"].map((slot) => ({
            slot,
            value: password,
            secret: "password",
          })),
          account: { username },
        },
      ]);
      // Read once for both inputs, from the named account's item.
      expect(slots()).toEqual(["login.password", "login.username"]);
      expect(vault.field.mock.calls.map(([, id]) => id)).toEqual([otherItemId, otherItemId]);
    },
  );

  it("fills nothing where several accounts match and none is named", async () => {
    const { filled, vault, h } = await registers(0);
    await settled(h);
    expect(filled).toEqual([]);
    expect(vault.field).not.toHaveBeenCalled();
  });
});
