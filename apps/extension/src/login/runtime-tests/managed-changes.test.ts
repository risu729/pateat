import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcludedField, LocalSettings } from "@pateat/contracts";
import { RemoteReadError } from "../remote-read";
import type { LoginGeneration } from "../runtime/deps";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
const { createRecludatLogin } = await import("../../vault/recludat-login");
const { createRuntimeTestHarness } = await import("./harness");
const { createManagedFixture, other } = await import("./managed-fixture");

const tools = createRuntimeTestHarness(fake);
const { origin, connectionId, itemId, otherItemId, liveAccountPolicy, liveItemPolicy } = tools;
const { target, sender } = tools;
const { fixture, loginItem, recorded, typed, reset, closeTab } = createManagedFixture(
  fake,
  tools,
  createRecludatLogin,
);
type Fixture = ReturnType<typeof fixture>;
type Event = (h: Fixture) => unknown;

/** The clock of these tests jumps from one timer to the next. */
const wait = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
const password = `synthetic ${connectionId} login.password`;
const username = (id = itemId, of = connectionId) => `synthetic ${of} ${id}`;

const save =
  (change: (settings: LocalSettings) => void): Event =>
  ({ settings }) => {
    change(settings.settings);
    settings.revision += 1;
  };
/** Has no effect on the account, its item or the page. */
const unrelated = save(({ excludedSites }) => {
  const hostname = `site-${excludedSites.length}.example`;
  excludedSites.push({ hostname, includeSubdomains: false });
});
const accountOff = save((settings) => {
  settings.accountPolicies = [
    liveAccountPolicy({ enabled: false }),
    liveAccountPolicy({ userId: other.userId }),
  ];
});
const itemPolicy = (policy: Parameters<typeof liveItemPolicy>[1]) =>
  save((settings) => {
    settings.itemPolicies = [liveItemPolicy(itemId, policy)];
  });
const itemOff = itemPolicy({ excluded: true });
const without = (field: ExcludedField) => itemPolicy({ excludedFields: [field] });
const launchGone: Event = (h) => {
  h.launch.ready = false;
  unrelated(h);
};
/** Lets the host's first exchange for `kind` answer only once `event` is over. */
function during(h: Fixture, kind: "field" | "usernames", event: Event) {
  const read = h.mine[kind] as ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>;
  const answer = read.getMockImplementation()!;
  read.mockImplementationOnce(async (...args) => {
    await event(h);
    return answer(...args);
  });
}

beforeEach(reset);
afterEach(closeTab);

describe("settings that change while a managed vault is read", () => {
  /** Reads the item's username for a page that shows until `leave`. */
  async function names(h: Fixture) {
    const { connections } = await h.managed.metadata.catalog(h.settings);
    const page = {
      document: { tabId: 1, frameId: 0, documentId: "document", origin },
      topDocumentId: "document",
      url: `${origin}/signin`,
      topUrl: `${origin}/signin`,
      incognito: false,
    };
    let shown = true;
    return {
      read: () =>
        h.managed.usernames([{ connection: connections[0]!, itemId }], {
          page: () => (shown ? page : undefined),
        }),
      leave: () => {
        shown = false;
      },
    };
  }

  it("reads the usernames again after an unrelated change", async () => {
    const h = fixture();
    const { read } = await names(h);
    during(h, "usernames", unrelated);
    expect(await read()).toEqual([username()]);
    expect(h.mine.usernames).toHaveBeenCalledTimes(2);
  });

  it.each<[string, Event]>([
    ["the account is turned off", accountOff],
    ["the item is turned off", itemOff],
    ["the username is excluded", without("login.username")],
    ["the launch ends with a change", launchGone],
    ["the read fails without a change", () => Promise.reject(new Error("synthetic outage"))],
  ])("gives no username when %s", async (_how, event) => {
    const h = fixture();
    const { read } = await names(h);
    during(h, "usernames", event);
    const given = await read().catch((error: unknown) => error);
    if (Array.isArray(given)) expect(given).toEqual([undefined]);
    else expect(given).toMatchObject({ expired: false });
    expect(h.mine.usernames).toHaveBeenCalledTimes(1);
  });

  it("gives no username when the page goes with a change", async () => {
    const h = fixture();
    const { read, leave } = await names(h);
    during(h, "usernames", () => {
      leave();
      unrelated(h);
    });
    await expect(read()).rejects.toThrow(RemoteReadError);
    expect(h.mine.usernames).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (h: Fixture) => void]>([
    [
      "each exchange",
      (h) => {
        const answer = h.mine.usernames.getMockImplementation()!;
        h.mine.usernames.mockImplementation(async (...args) => {
          await wait(2_000);
          unrelated(h);
          return answer(...args);
        });
      },
    ],
    [
      // So that a read after the end would see a change too.
      "each look at them",
      (h) => {
        const stored = h.readSettings.getMockImplementation()!;
        h.readSettings.mockImplementation(async () => {
          await wait(500);
          unrelated(h);
          return stored();
        });
      },
    ],
  ])("ends after the 15 seconds of one read when they change with %s", async (_how, change) => {
    const h = fixture();
    const { read } = await names(h);
    change(h);
    const from = Date.now();
    await expect(read()).rejects.toMatchObject({ expired: true });
    expect(Date.now() - from).toBe(15_000);
    // What ran at the end may still finish, and starts nothing more.
    await wait(5_000);
    const looks = h.readSettings.mock.calls.length;
    const exchanges = h.mine.usernames.mock.calls.length;
    expect(looks + exchanges).toBeGreaterThan(5);
    await wait(20_000);
    expect(h.readSettings).toHaveBeenCalledTimes(looks);
    expect(h.mine.usernames).toHaveBeenCalledTimes(exchanges);
  });

  it("signs in and types the password once after an unrelated change", async () => {
    const h = fixture();
    during(h, "field", unrelated);
    await h.hello();
    await vi.waitFor(() =>
      expect(recorded()).toMatchObject([{ state: "authenticated", retries: 0 }]),
    );
    expect(typed()).toEqual([password]);
    expect(h.mine.field.mock.calls.map(([, , slot]) => slot)).toEqual([
      "login.password",
      "login.password",
      "login.username",
    ]);
  });

  it.each<[string, Event]>([
    ["the account is turned off", accountOff],
    ["the item is turned off", itemOff],
    ["the password is excluded", without("login.password")],
    ["the launch ends with a change", launchGone],
    ["the read fails without a change", () => Promise.reject(new Error("synthetic outage"))],
    [
      "the page goes with a change",
      (h) => {
        closeTab();
        unrelated(h);
      },
    ],
  ])("types nothing when %s", async (_how, event) => {
    const h = fixture();
    during(h, "field", event);
    await h.hello();
    await vi.waitFor(() => expect(h.mine.field).toHaveBeenCalled());
    await wait(20_000);
    expect(h.mine.field).toHaveBeenCalledTimes(1);
    // The login would also refuse such a value itself, just before it types it.
    expect(h.fields.mock.settledResults.map(({ value }) => value)).not.toContain(password);
    expect(typed()).toEqual([]);
    expect(recorded()).not.toMatchObject([{ state: "authenticated" }]);
  });
});

describe.each(["login", "entry"] as const)("the %s page sent from a managed browser", (kind) => {
  const path = kind === "entry" ? "/" : "/signin";
  const url = { pageUrl: fake.state.pageUrl, entry: fake.state.entry };
  beforeEach(() => {
    fake.state.reconnects = [];
    if (kind === "login") return;
    // A sign-in entry is offered for a page that names another one of its site.
    fake.state.pageUrl = `${origin}/?return_to=%2Fbookmarks`;
    fake.state.entry = { ...url.entry, hosts: { ok: true, hosts: ["login.example"] } };
  });
  afterEach(() => {
    Object.assign(fake.state, url, { onReconnect: undefined, extracted: {} });
  });

  /** The page names `shown`, and announces itself again when it is asked to. */
  async function sends(event: Event, shown = [username(), username(itemId, other.connectionId)]) {
    const answer = async () => ({ ok: false }) as never;
    const service = {
      available: async () => true as const,
      generate: vi.fn<LoginGeneration["generate"]>(answer),
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(answer),
      judge: vi.fn<LoginGeneration["judge"]>(),
      slotFields: async () => undefined,
    };
    const h = fixture({ siteDefaults: [], bindings: [] }, undefined, service);
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.starts.mockResolvedValue([]);
    const button = { role: "button", target: target("login"), label: "Sign in" };
    fake.state.extracted = {
      [kind]: {
        ok: true,
        observation: {
          version: 1,
          origin,
          path,
          language: "en",
          complete: true,
          headings: shown.map((name) => `Not ${name}?`),
          candidates:
            kind === "entry"
              ? [{ id: "c1", ...button }]
              : [
                  { id: "c1", role: "email", target: target("user"), autocomplete: "username" },
                  { id: "c2", role: "password", target: target("password") },
                  { id: "c3", ...button },
                ],
        },
      },
    };
    const announce = () =>
      h.login.handle(
        {
          version: 1,
          type: "login.document.ready",
          token: "synthetic-token",
          [kind === "entry" ? "entry" : "signIn"]: { path },
        },
        sender(),
      );
    // The page offers itself a second time only to a `fresh` one (content-fresh.browser.test.ts).
    fake.state.onReconnect = async () =>
      (fake.state.messages.at(-1) as { fresh?: boolean }).fresh ? announce() : { ok: false };
    during(h, "usernames", event);
    expect(await announce()).toEqual({ ok: false, reason: "generating" });
    await vi.waitFor(() => expect(h.mine.usernames).toHaveBeenCalled());
    await wait(5_000);
    const unread = h.report.mock.calls.filter(
      ([entry]) => entry.type === "generation" && entry.reason === "username-unread",
    );
    const headings = [...service.generate.mock.calls, ...service.generateEntry.mock.calls].map(
      ([request]) => request.observation.headings,
    );
    return { h, unread, headings };
  }
  const hidden = "Not [account]?";

  it("is sent once with the usernames hidden after an unrelated settings change", async () => {
    const { h, unread, headings } = await sends(unrelated);
    expect(headings).toEqual([[hidden, hidden]]);
    expect(unread).toEqual([]);
    expect(h.mine.usernames).toHaveBeenCalledTimes(2);
    expect(fake.state.reconnects).toEqual([]);
  });

  it("announces itself again for a vault that changed, and is sent with its usernames", async () => {
    const { unread, headings } = await sends(
      (h) => h.mine.change([loginItem(), loginItem({ id: otherItemId })]),
      [username(), username(otherItemId)],
    );
    expect(unread).toHaveLength(1);
    expect(fake.state.reconnects).toEqual([
      { tabId: 1, frameId: 0, documentId: "synthetic-document" },
    ]);
    expect(headings).toEqual([[hidden, hidden]]);
  });

  // Its usernames could then not be hidden, and the changed settings decide what it is sent for.
  it.each<[string, Event]>([
    ["an account is turned off", accountOff],
    ["an item is turned off", itemOff],
  ])("announces itself again when %s, and is sent for what is left", async (_how, event) => {
    const { unread, headings } = await sends(event, [username(itemId, other.connectionId)]);
    expect(unread).toHaveLength(1);
    expect(fake.state.reconnects).toHaveLength(1);
    expect(headings).toEqual([[hidden]]);
  });

  it("is asked to announce itself once while a connection answers only every second time", async () => {
    let scans = 0;
    const { h, headings } = await sends(async (now) => {
      const scan = now.theirs.scan.getMockImplementation()!;
      now.theirs.scan.mockImplementation(async (...args) => {
        scans += 1;
        if (scans % 2) throw new Error("synthetic outage");
        return scan(...args);
      });
      now.mine.change([loginItem()]);
    });
    expect(fake.state.reconnects.length).toBeLessThanOrEqual(1);
    expect(h.mine.usernames.mock.calls.length).toBeLessThanOrEqual(3);
    expect(headings.length).toBeLessThanOrEqual(1);
  });

  it.each<[string, number, Event]>([
    ["its vault did not change", 1, () => Promise.reject(new Error("synthetic outage"))],
    [
      "its vault cannot be read",
      1,
      (h) => {
        h.mine.change([loginItem()]);
        h.mine.scan.mockRejectedValue(new Error("synthetic outage"));
      },
    ],
    [
      "it is gone by the time its vault is read",
      1,
      (h) => {
        h.mine.change([loginItem()]);
        const scan = h.mine.scan.getMockImplementation()!;
        h.mine.scan.mockImplementation(async (...args) => {
          closeTab();
          return scan(...args);
        });
      },
    ],
    [
      "another document replaced it",
      0,
      async (h) => {
        h.mine.change([loginItem()]);
        void h.hello({ documentId: "next-document" }, false);
        await wait(100);
      },
    ],
  ])("is not asked to announce itself again when %s", async (_how, skipped, event) => {
    const { unread, headings } = await sends(event);
    expect(unread).toHaveLength(skipped);
    expect(fake.state.reconnects).toEqual([]);
    expect(headings).toEqual([]);
  });
});
