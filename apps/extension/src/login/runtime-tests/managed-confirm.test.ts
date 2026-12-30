// A page after the login filled from a managed vault (ADR 0093 amendment of 2026-12-30): the
// real source over a synthetic host, whose requests take as long as a test says.
import { isDeepStrictEqual } from "node:util";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginOperation, SavedLoginBinding, SettingsResponse } from "@pateat/contracts";
import { login as managedItem } from "../../vault/__fixtures__/recludat";
import { keyGeneration, registered } from "./managed-host";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { heldSettings } = await import("../../vault/managed");
const { createRecludatLogin } = await import("../../vault/recludat-login");
const { confirmationFixture } = await import("./confirmation-fixture");
const {
  origin,
  connectionId,
  itemId,
  uris,
  userId,
  savedBinding,
  sender,
  confirmations,
  authenticated,
  configure,
  announce,
  settled,
} = confirmationFixture(fake);
const password = `synthetic ${connectionId} login.password`;
const username = `synthetic ${connectionId} login.username`;

/**
 * A login confirmed in tab 1, whose vault is a managed one from then on, and the site's
 * verification page. The host answers one request at a time, each after `takes` ms. The page
 * asks as the content script does: whether its operation holds, whether its form may submit to
 * `destination` when that is on another origin, and just before it fills whether the operation
 * still holds.
 */
async function verification(
  takes = 0,
  {
    destination,
    fields = [],
  }: { destination?: string | undefined; fields?: ReturnType<typeof managedItem>["fields"] } = {},
) {
  const vault = registered({ connectionId, userId }, [
    managedItem({
      id: itemId,
      uris: [{ uri: `${origin}/`, match: null }],
      fields,
      credentials: [],
    }),
  ]);
  let managing = false;
  const { h, reports } = await authenticated({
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
  configure(h);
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
  return { h, vault, managed, settings, filled, ends, slots };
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
