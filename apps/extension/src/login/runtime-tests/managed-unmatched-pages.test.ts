import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LocalSettings, type SettingsResponse } from "@pateat/contracts";
import { login as managedItem } from "../../vault/__fixtures__/recludat";
import type { RecludatItem } from "../../vault/recludat";
import type { LoginGeneration } from "../runtime/deps";
import { keyGeneration, registered } from "./managed-host";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
const { createRecludatLogin } = await import("../../vault/recludat-login");
const { createRuntimeTestHarness } = await import("./harness");

const {
  harness,
  origin,
  connectionId,
  itemId,
  otherItemId,
  userId,
  liveAccountPolicy,
  liveItemPolicy,
  savedBinding,
  recipe,
  sender,
  target,
  startsOf,
} = createRuntimeTestHarness(fake);
const portal = "https://portal.example/";
const sameHost = 1;
const loginItem = (changes: Partial<RecludatItem> = {}) =>
  managedItem({
    id: itemId,
    uris: [{ uri: `${origin}/`, match: null }],
    fields: [],
    credentials: [],
    ...changes,
  });
const username = (id: string) => `synthetic ${connectionId} ${id}`;

function fixture(items: RecludatItem[], overrides: Partial<LocalSettings> = {}) {
  const vault = registered({ connectionId, userId }, items);
  const { server } = vault.host;
  const launch = {
    ready: true,
    connections: [{ connectionId, server, userId, keyGeneration }],
  };
  const service = {
    available: async () => true as const,
    generate: vi.fn<LoginGeneration["generate"]>(async () => ({ ok: false }) as never),
    generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
    judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "signed-in" }) as const),
    slotFields: async () => undefined,
  };
  const h = harness(
    { accountPolicies: [liveAccountPolicy()], ...overrides },
    {
      uris: (...args) => managed.uris(...args),
      usernames: (...args) => managed.usernames(...args),
      generation: service,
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
  return { ...h, managed, service };
}
const observed = (path: string, headings: string[], candidates: unknown[], at = origin) => ({
  ok: true,
  observation: {
    version: 1,
    origin: at,
    path,
    language: "en",
    complete: true,
    headings,
    candidates,
  },
});

// Ordinary Chrome hides the same usernames, so the page can be sent there too.
describe("a managed vault's usernames on a page that their items do not match", () => {
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.tabUrls = {};
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.observedPath = "/signin";
    fake.state.present = undefined;
    fake.state.onExecute = undefined;
    fake.state.signs = undefined;
    fake.state.loaded = true;
  });
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  /** A login that submits its identifier only, whose tab then moves to another host. */
  async function movesHome(shown: boolean) {
    const h = fixture([loginItem({ uris: [{ uri: `${origin}/`, match: sameHost }] })], {
      bindings: [{ ...savedBinding, slots: [{ slot: "username", field: "username" }] }],
    });
    // The recipe submits the identifier only, so the next page has to prove the sign-in.
    const [, submit] = recipe.steps;
    const identifierOnly = parseLoginRecipe({
      ...recipe,
      slots: ["username"],
      steps: [
        {
          kind: "fill",
          path: "/signin",
          fields: [{ slot: "username", target: target("password") }],
        },
        submit,
      ],
    });
    h.recipes.recipe.mockImplementation(async (at: string, path: string) =>
      at === origin && path === "/signin" ? identifierOnly : undefined,
    );
    // The page leaves before the press is answered.
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as { step: { kind: string } }).step.kind === "click")
        await new Promise(() => undefined);
    };
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(fake.state.messages.filter(({ type }) => type === "login.execute")).toHaveLength(2),
    );
    const home = "https://www.login.example/home";
    fake.state.signs = {
      password: false,
      code: false,
      captcha: false,
      invalid: false,
      alert: false,
      ...(shown ? { username: true } : {}),
    };
    fake.state.extracted = {
      "signed-in": observed(
        "/home",
        [`Hi ${username(itemId)}`],
        [{ id: "c1", role: "button", target: target("logout"), label: "Sign out" }],
        new URL(home).origin,
      ),
    };
    fake.state.observedPath = "/home";
    fake.state.tabUrls[1] = home;
    await h.hello({ documentId: "home", url: home }, false);
    expect(fake.state.storage["pateat.login-attempts.v5"]).toMatchObject([
      { state: "authenticated" },
    ]);
    return h;
  }

  it("recognizes the login's own on the page of another origin where it ends", async () => {
    const h = await movesHome(true);
    expect(h.service.judge).not.toHaveBeenCalled();
    expect(fake.state.messages.filter(({ type }) => type === "login.state")).toContainEqual(
      expect.objectContaining({ account: { username: username(itemId) } }),
    );
  }, 15_000);

  it("hides the login's own from the judged page of another origin where it ends", async () => {
    const h = await movesHome(false);
    expect(h.service.judge).toHaveBeenCalledOnce();
    expect(h.service.judge.mock.calls[0]![3].headings).toEqual(["Hi [account]"]);
  }, 15_000);

  it("hides that of an item that matches only the frame from the frame's page", async () => {
    const h = fixture(
      [
        loginItem({
          uris: [
            { uri: `${origin}/`, match: null },
            { uri: portal, match: null },
          ],
        }),
        loginItem({ id: otherItemId }),
      ],
      { siteDefaults: [], bindings: [] },
    );
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.starts.mockResolvedValue(startsOf([]));
    fake.state.tabUrls[1] = portal;
    fake.state.extracted = {
      login: observed(
        "/signin",
        [itemId, otherItemId].map((id) => `Not ${username(id)}?`),
        [
          { id: "c1", role: "email", target: target("user"), autocomplete: "username" },
          { id: "c2", role: "password", target: target("password") },
          { id: "c3", role: "button", target: target("login"), label: "Sign in" },
        ],
      ),
    };
    const frame = { frameId: 3, documentId: "frame", tab: { id: 1, url: portal } };
    await h.hello({ documentId: "portal", url: portal }, false);
    await h.hello(frame, false);
    const signIn = { path: "/signin" };
    await h.login.handle(
      { version: 1, type: "login.document.ready", token: "synthetic-token", signIn },
      sender(frame),
    );
    await vi.waitFor(() => expect(h.service.generate).toHaveBeenCalledOnce());
    expect(h.service.generate.mock.calls[0]![0].observation.headings).toEqual([
      "Not [account]?",
      "Not [account]?",
    ]);
  });

  it("reads none that the settings exclude, and nothing for an account turned off", async () => {
    const elsewhere = loginItem({ uris: [{ uri: "https://elsewhere.example/", match: null }] });
    const h = fixture([elsewhere, { ...elsewhere, id: otherItemId }]);
    const listed = (await h.managed.metadata.catalog(h.settings)).connections[0]!;
    const page = {
      document: { tabId: 1, frameId: 0, documentId: "document", origin },
      topDocumentId: "document",
      url: `${origin}/signin`,
      topUrl: `${origin}/signin`,
      incognito: false,
    };
    const read = (connection = listed) =>
      h.managed.usernames(
        [itemId, otherItemId].map((id) => ({ connection, itemId: id })),
        { page: () => page },
      );
    expect(await read()).toEqual([username(itemId), username(otherItemId)]);
    h.settings.settings.itemPolicies = [
      liveItemPolicy(otherItemId, { excludedFields: ["login.username"] }),
    ];
    expect(await read()).toEqual([username(itemId), undefined]);
    await expect(read({ ...listed, quarantinedItemIds: [itemId] })).rejects.toThrow();
    h.settings.settings.accountPolicies = [liveAccountPolicy({ enabled: false })];
    await expect(read()).rejects.toThrow();
  });
});
