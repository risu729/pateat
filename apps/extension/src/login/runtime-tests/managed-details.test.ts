import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseLoginRecipe,
  type DetailLink,
  type LocalSettings,
  type SettingsResponse,
} from "@pateat/contracts";
import { login as managedItem } from "../../vault/__fixtures__/recludat";
import type { RecludatItem } from "../../vault/recludat";
import type { LoginFieldScope } from "../vault";
import { keyGeneration, registered, snapshotOf } from "./managed-host";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
const { createRecludatLogin } = await import("../../vault/recludat-login");
const { createRuntimeTestHarness } = await import("./harness");

const {
  harness,
  origin,
  connectionId,
  itemId,
  userId,
  liveAccountPolicy,
  liveItemPolicy,
  recipe,
  target,
} = createRuntimeTestHarness(fake);
const cardId = "80000000-0000-4000-8000-000000000004";
const identityId = "80000000-0000-4000-8000-000000000005";
const bankId = "80000000-0000-4000-8000-000000000006";
const noteId = "80000000-0000-4000-8000-000000000007";
const custom = (name: string): RecludatItem["fields"][number] => ({
  name,
  type: 0,
  linkedId: null,
  code: false,
});
const item = (id: string, type: RecludatItem["type"], changes: Partial<RecludatItem> = {}) =>
  managedItem({
    id,
    name: id,
    type,
    username: false,
    password: false,
    totp: false,
    reprompt: false,
    uris: [],
    fields: [],
    credentials: [],
    ...changes,
  });
const ownLogin = managedItem({
  id: itemId,
  uris: [{ uri: `${origin}/`, match: null }],
  fields: [],
  credentials: [],
});
const card = (changes: Partial<RecludatItem> = {}) =>
  item(cardId, 3, { filled: ["card.number", "card.code"], ...changes });
const identity = (changes: Partial<RecludatItem> = {}) =>
  item(identityId, 4, { filled: ["identity.phone"], fields: [custom("生年月日")], ...changes });
const bank = managedItem({
  id: bankId,
  uris: [{ uri: "https://bank.example/", match: null }],
  fields: [custom("口座番号"), { name: "Same", type: 3, linkedId: 101, code: false }],
  credentials: [],
});
const stored: Record<string, string> = {
  "identity.phone": "+81 90-0000-1234",
  "card.number": "4111 1111 1111 1111",
  "card.code": "0123",
  "custom.0": "1990-04-01",
  "login.username": "synthetic-username",
  "login.password": "synthetic-password",
};

function fixture(items: RecludatItem[], overrides: Partial<LocalSettings> = {}) {
  const vault = registered({ connectionId, userId }, [ownLogin, ...items]);
  vault.field.mockImplementation(async (_snapshot, _id, slot) => ({
    kind: "text",
    value: stored[slot] ?? "",
  }));
  const { server } = vault.host;
  const launch = { ready: true, connections: [{ connectionId, server, userId, keyGeneration }] };
  const h = harness(
    { accountPolicies: [liveAccountPolicy()], ...overrides },
    {
      uris: (...args) => managed.uris(...args),
      usernames: (...args) => managed.usernames(...args),
      passkeys: async () => ({ passkey: false, discoverable: false }),
    },
  );
  const managed = createRecludatLogin({
    hosts: [vault.host],
    launch: async () => structuredClone(launch),
    settings: async () => structuredClone(h.settings.settings),
    regex: { run: async () => new Map() },
  });
  h.store.handle.mockImplementation(async (): Promise<SettingsResponse> => ({
    version: 1,
    ok: true,
    snapshot: structuredClone(h.settings),
    catalog: await managed.metadata.catalog(structuredClone(h.settings)),
  }));
  h.fields.mockImplementation(managed.fields);
  return { ...h, managed, vault, launch };
}

beforeEach(() => {
  fake.state.storage = {};
  fake.state.session = {};
  fake.state.messages = [];
  fake.state.tabUrls = {};
  fake.state.pageUrl = `${origin}/signin`;
  fake.state.observedPath = "/signin";
  fake.state.onExecute = undefined;
  fake.state.present = new Set(["password", "login"]);
  fake.state.extracted = {};
});
afterEach(() => {
  for (const listener of fake.state.removed.splice(0)) listener(1);
});

describe("a login step that asks for a detail of a managed vault", () => {
  const { completion: _unlearned, ...unlearned } = recipe;
  const asks = (field: Record<string, unknown>) =>
    parseLoginRecipe({
      ...unlearned,
      completion: [{ target: target("logout") }],
      handlers: [
        {
          kind: "detail",
          path: "/signin",
          fields: [{ ...field, target: target("detail") }],
          target: target("confirm"),
        },
      ],
    });
  const fills = () =>
    fake.state.messages.flatMap((entry) =>
      entry.type === "login.execute"
        ? (entry.values ?? []).filter(({ slot }) => slot === "detail")
        : [],
    );
  async function run(
    field: Record<string, unknown>,
    items: RecludatItem[],
    overrides: Partial<LocalSettings> = {},
  ) {
    const h = fixture(items, overrides);
    h.recipes.recipe.mockResolvedValue(asks(field));
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as {
        step: { kind: string; target?: { value: string } };
      };
      if (step.kind !== "click") return;
      const submitted = step.target?.value === "confirm";
      fake.state.present = new Set(submitted ? ["logout"] : ["detail", "confirm"]);
      if (submitted) fake.state.observedPath = "/home";
    };
    await h.hello();
    return h;
  }
  const detailReads = ({ vault }: ReturnType<typeof fixture>) =>
    vault.field.mock.calls.flatMap(([, id, slot]) => (id === itemId ? [] : [[id, slot]]));
  const state = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as { state: string }[] | undefined)?.[0]?.state;
  const link = (detail: DetailLink["detail"], source: DetailLink["source"]): DetailLink => ({
    origin,
    provider: "bitwarden",
    server: "cloud-us",
    userId,
    itemId,
    detail,
    source,
  });

  it.each([
    ["the last digits of the only identity's phone number", { detail: "phone-last-4" }, "1234"],
    ["the only identity's birth date", { detail: "birth-date", format: "yyyymmdd" }, "19900401"],
  ])(
    "fills %s",
    async (_name, field, value) => {
      await run(field, [card(), identity()]);
      await vi.waitFor(() => expect(state()).toBe("authenticated"), { timeout: 6_000 });
      expect(fills()).toEqual([{ slot: "detail", value, secret: "detail" }]);
      expect(JSON.stringify(fake.state.messages)).not.toContain("0000-1234");
    },
    10_000,
  );

  it("fills the security code of the linked card", async () => {
    const links = [link("card-code", { itemId: cardId, field: "card.code" })];
    const h = await run({ detail: "card-code" }, [card(), identity()], { detailLinks: links });
    await vi.waitFor(() => expect(state()).toBe("authenticated"), { timeout: 6_000 });
    expect(fills()).toEqual([{ slot: "detail", value: "0123", secret: "card-code" }]);
    expect(detailReads(h)).toEqual([[cardId, "card.code"]]);
  }, 10_000);

  it("reads no identity that asks for the master password, which nobody can type", async () => {
    const h = await run({ detail: "phone-last-4" }, [identity({ reprompt: true })], {
      repromptSites: [{ hostname: new URL(origin).hostname, includeSubdomains: false }],
    });
    await vi.waitFor(() => expect(fake.state.present?.has("detail")).toBe(true));
    await new Promise((resolve) => {
      setTimeout(resolve, 1_000);
    });
    expect(state()).not.toBe("authenticated");
    expect(fills()).toEqual([]);
    expect(detailReads(h)).toEqual([]);
  }, 10_000);
});

describe("one read of a detail from a managed vault", () => {
  const page = {
    document: { tabId: 1, frameId: 0, documentId: "document", origin },
    topDocumentId: "document",
    url: `${origin}/verify`,
    topUrl: `${origin}/verify`,
    incognito: false,
  };
  const forPage = (at: typeof page | undefined = page): LoginFieldScope => ({
    detail: true,
    page: () => at,
  });
  async function open(items: RecludatItem[], overrides: Partial<LocalSettings> = {}) {
    const h = fixture(items, overrides);
    const connection = (await h.managed.metadata.catalog(h.settings)).connections[0]!;
    const read = (id: string, fieldId: string, scope: LoginFieldScope | undefined = forPage()) =>
      h.managed.fields(
        { account: { origin, connectionId, itemId: id }, connection, fieldId },
        scope,
      );
    return { ...h, connection, read };
  }
  const number = (index: number) => `custom.${snapshotOf(1)}.${index}`;

  it("lists a card and an identity as the local vault does, without a secure note", async () => {
    const { connection } = await open([
      card({ reprompt: true }),
      identity({ filled: [] }),
      item(noteId, 2),
      { ...card({ inactive: true }), id: bankId },
    ]);
    expect(connection.items.map(({ id, reprompt }) => [id, reprompt])).toEqual([
      [itemId, undefined],
      [cardId, true],
      [identityId, undefined],
    ]);
    const fields = (id: string) =>
      connection.items
        .find((entry) => entry.id === id)!
        .fields.map((field) => [field.id, field.empty === true]);
    expect(fields(cardId)).toEqual([
      ["notes", false],
      ["card.cardholderName", true],
      ["card.expMonth", true],
      ["card.expYear", true],
      ["card.code", false],
      ["card.brand", true],
      ["card.number", false],
    ]);
    expect(fields(identityId)).toEqual([
      ["notes", false],
      ["identity.phone", true],
      [number(0), false],
    ]);
  });

  it("lists none while Recludat does not say which fields hold a value", async () => {
    const { filled: _card, ...plainCard } = card();
    const { filled: _identity, ...plainIdentity } = identity();
    const { connection } = await open([plainCard, plainIdentity]);
    expect(connection.items.map(({ id }) => id)).toEqual([itemId]);
  });

  it("gives a card's, an identity's and another site's account detail for the page", async () => {
    const h = await open([card(), identity(), bank]);
    expect(await h.read(cardId, "card.number")).toBe("4111 1111 1111 1111");
    expect(await h.read(identityId, "identity.phone")).toBe("+81 90-0000-1234");
    expect(await h.read(bankId, number(0))).toBe("1990-04-01");
  });

  it("gives an empty field as none", async () => {
    const h = await open([card({ filled: ["card.number"] })]);
    expect(await h.read(cardId, "card.code")).toBeUndefined();
    expect(h.vault.field).not.toHaveBeenCalled();
  });

  it("asks Recludat for nothing that is no detail or has no page", async () => {
    const h = await open([card(), identity(), bank]);
    const elsewhere = "https://elsewhere.example";
    const other = {
      ...page,
      document: { ...page.document, origin: elsewhere },
      url: `${elsewhere}/`,
      topUrl: `${elsewhere}/`,
    };
    for (const read of [
      // A login's own credentials, also through a linked field.
      () => h.read(itemId, "login.password"),
      () => h.read(bankId, "login.password"),
      () => h.read(bankId, number(1)),
      // No page, one that is gone, or another than the request's.
      () =>
        h.managed.fields({
          account: { origin, connectionId, itemId: cardId },
          connection: h.connection,
          fieldId: "card.number",
        }),
      () => h.read(cardId, "card.number", { detail: true, page: () => undefined }),
      () => h.read(cardId, "card.number", forPage(other)),
      // As a value of the login's own item, a card matches no page.
      () =>
        h.read(cardId, "card.number", {
          page: () => ({ ...page, attemptId: "10000000-0000-4000-8000-000000000001" }),
        }),
    ])
      // eslint-disable-next-line no-await-in-loop -- one read at a time, as the runtime does
      await expect(read()).rejects.toThrow();
    expect(h.vault.field).not.toHaveBeenCalled();
  });

  it("gives none of an item or a field the settings leave out", async () => {
    const h = await open([card(), identity()], {
      itemPolicies: [liveItemPolicy(cardId, { excludedFields: ["card.number"] })],
    });
    expect(await h.read(cardId, "card.number")).toBeUndefined();
    expect(await h.read(cardId, "card.code")).toBe("0123");
    h.settings.settings.itemPolicies = [liveItemPolicy(cardId, { excluded: true })];
    await expect(h.read(cardId, "card.code")).rejects.toThrow();
    h.settings.settings.itemPolicies = [];
    h.settings.settings.excludedSites = [
      { hostname: new URL(origin).hostname, includeSubdomains: false },
    ];
    await expect(h.read(cardId, "card.code")).rejects.toThrow();
    expect(h.vault.field).toHaveBeenCalledOnce();
  });

  it("drops a value once the page, the launch or the vault changed during its read", async () => {
    const live = async () => {
      const h = await open([card()]);
      let shown: typeof page | undefined = page;
      const read = () => h.read(cardId, "card.number", { detail: true, page: () => shown });
      return { ...h, read, leave: () => (shown = undefined) };
    };
    for (const change of [
      (h: Awaited<ReturnType<typeof live>>) => h.leave(),
      (h: Awaited<ReturnType<typeof live>>) => (h.launch.ready = false),
    ]) {
      // eslint-disable-next-line no-await-in-loop -- a vault of its own for each change
      const h = await live();
      h.vault.field.mockImplementationOnce(async () => {
        change(h);
        return { kind: "text", value: stored["card.number"]! };
      });
      // eslint-disable-next-line no-await-in-loop
      await expect(h.read()).rejects.toThrow();
    }
    const h = await live();
    h.vault.change([ownLogin, card({ name: "Renamed" })]);
    await h.managed.metadata.catalog(h.settings);
    await expect(h.read()).rejects.toThrow();
    expect(h.vault.field).not.toHaveBeenCalled();
  });
});
