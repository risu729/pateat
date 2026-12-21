import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalFieldSnapshot } from "@risu729/recludat-provider";
import { rfcTotpSecrets } from "../../test/bitwarden/totp";
import type { HostCommand, HostSessionRef } from "./wire";

type CapturedSnapshot = LocalFieldSnapshot & { dispose: ReturnType<typeof vi.fn> };

const mocks = vi.hoisted(() => ({
  decrypt: vi.fn(async ({ cipher }: { cipher: unknown }) => ({
    ok: true as const,
    data: cipher as unknown,
  })),
  // Unless a test answers, no refused item has fields to leave out.
  repair: vi.fn(async (_input: unknown) => ({
    ok: false as const,
    error: { code: "crypto-failed" as const, check: "sdk-decrypt" as const },
  })),
  snapshots: new Map<string, CapturedSnapshot[]>(),
  verify: vi.fn((_input: unknown) => ({ ok: true as const, data: { matches: true } })),
  // Unless a test answers, every Regex URI stays unevaluated, as when no Worker can start.
  regexRun: vi.fn(async (_patterns: readonly string[], _url: string) => new Map<string, boolean>()),
}));

vi.mock("./regex", () => ({ createRegexRunner: () => ({ run: mocks.regexRun }) }));

vi.mock("@risu729/recludat-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@risu729/recludat-provider")>();
  return {
    ...actual,
    createLocalCryptoSession: vi.fn(async () => ({
      ok: true,
      data: {
        metadata: { accountVersion: 1 },
        decryptCipher: mocks.decrypt,
        repairCipher: mocks.repair,
        decryptCatalogGroups: async () => ({ ok: true, data: [] }),
        verifyMasterPassword: mocks.verify,
      },
    })),
    createLocalFieldSnapshot: (input: unknown) => {
      const created = actual.createLocalFieldSnapshot(input);
      if (!created.ok) return created;
      const snapshot = { ...created.data, dispose: vi.fn(() => created.data.dispose()) };
      const itemId = (input as { item: { id: string } }).item.id;
      const instances = mocks.snapshots.get(itemId) ?? [];
      instances.push(snapshot);
      mocks.snapshots.set(itemId, instances);
      return { ok: true, data: snapshot };
    },
  };
});
vi.mock("@risu729/recludat-provider/browser-sdk", () => ({
  loadBrowserCryptoSdk: async () => ({ init_sdk: vi.fn(), LogLevel: { Error: 1 } }),
}));

const generation = "30000000-0000-4000-8000-000000000001";
const connectionId = "synthetic-worker";
const userId = "30000000-0000-4000-8000-000000000002";
const snapshotId = "30000000-0000-4000-8000-000000000003";
const otherSnapshotId = "30000000-0000-4000-8000-000000000004";
const itemId = (index: number) => `a0000000-0000-4000-8000-${index.toString().padStart(12, "0")}`;
const loginCount = 129;
// Received but not readable as fields: an unsupported item type and a login without its login.
/** The last login item holds a Hidden custom field with an RFC 6238 TOTP key. */
const seedIndex = loginCount;
const unsupportedIndex = 130;
const invalidIndex = 131;
const unknownIndex = 999;
const worker = {
  onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
  postMessage: vi.fn<(message: { result: unknown }) => void>(),
};
let session: HostSessionRef;
const syntheticUnlock = { kdf: { pBKDF2: { iterations: 600_000 } }, salt: "synthetic" };
/** The first items' saved URIs: Domain, Host and StartsWith rules, then unevaluable ones. */
const savedUris = [
  [{ uri: "https://router.example", match: 0 }],
  [{ uri: "http://router.example", match: 0 }],
  [{ uri: "router.example", match: 1 }],
  [{ uri: "HTTP://router.example", match: 1 }],
  [
    { uri: "https://router.example/login", match: 2 },
    { uri: "http://router.example/login", match: 2 },
  ],
  [{ uri: "https://router.example", match: 4 }],
  [{ uri: "http://router.example", match: 4 }],
];
/** Snapshots still holding a decrypted item at the moment each reply was posted. */
let undisposedAtReply: number[];

const allSnapshots = () => [...mocks.snapshots.values()].flat();

async function command(operation: HostCommand["operation"]) {
  const result = new Promise<unknown>((receiveResult) => {
    worker.postMessage.mockImplementationOnce((message) => {
      undisposedAtReply.push(
        allSnapshots().filter((snapshot) => snapshot.dispose.mock.calls.length === 0).length,
      );
      receiveResult(message.result);
    });
  });
  worker.onmessage?.({
    data: {
      version: 1,
      type: "crypto.command",
      generation,
      requestId: crypto.randomUUID(),
      connectionId,
      operation,
    },
  } as MessageEvent<unknown>);
  const received = await result;
  // The result arrives before the Worker's finally handler releases its busy flag.
  await Promise.resolve();
  await Promise.resolve();
  return received;
}

function resolve(
  index: number,
  {
    fieldId = "login.password",
    allowedFieldIds = ["login.password"],
    refSnapshotId = snapshotId,
  }: { fieldId?: string; allowedFieldIds?: string[]; refSnapshotId?: string } = {},
) {
  return command({
    kind: "resolve",
    session,
    ref: { connectionId, userId, snapshotId: refSnapshotId, itemId: itemId(index), fieldId },
    allowedFieldIds,
  });
}

const list = (index: number) => command({ kind: "list", session, itemId: itemId(index) });

const resolved = (index: number) => ({
  ok: true,
  data: { kind: "text", value: `synthetic-password-${index}` },
});

const failed = (code: string) => ({ ok: false, error: expect.objectContaining({ code }) });

function captured(index: number, instance = 0) {
  const snapshot = mocks.snapshots.get(itemId(index))?.[instance];
  if (!snapshot) throw new Error("No field snapshot was captured");
  return snapshot;
}

function expectEverySnapshotDisposedOnce() {
  for (const snapshot of allSnapshots()) {
    expect(snapshot.dispose).toHaveBeenCalledOnce();
    expect(snapshot.list()).toEqual([]);
  }
  expect(undisposedAtReply.every((count) => count === 0)).toBe(true);
}

/**
 * Loads a fresh Worker module and opens 129 logins, the first with `uris`' rules, and with
 * `withUnreadable` also an unsupported and an invalid item. `edit` changes a login by its
 * number.
 */
async function openWorker(
  uris: readonly (readonly { uri: string | null; match: number | null }[])[] = savedUris,
  defaultMatch = 0,
  withUnreadable = false,
  edit: (login: Record<string, unknown>, index: number) => Record<string, unknown> = (login) =>
    login,
) {
  vi.resetModules();
  mocks.snapshots.clear();
  undisposedAtReply = [];
  worker.onmessage = null;
  await import("./worker");
  const opened = await command({
    kind: "open",
    snapshotId,
    unlock: { kind: "decrypted-key", userKey: "synthetic-user-key" },
    prepared: {
      binding: { profile: { connectionId }, userId, accountVersion: 1 },
      coverage: "received-envelope",
      ciphers: [
        ...Array.from({ length: loginCount }, (_, index) =>
          edit(
            {
              id: itemId(index + 1),
              type: 1,
              name: `Synthetic item ${index + 1}`,
              collectionIds: [],
              login: { password: `synthetic-password-${index + 1}`, uris: uris[index] ?? [] },
              ...(index + 1 === seedIndex
                ? {
                    fields: [{ name: "seed", value: rfcTotpSecrets.SHA1, type: 1, linkedId: null }],
                  }
                : {}),
            },
            index + 1,
          ),
        ),
        ...(withUnreadable
          ? [
              {
                id: itemId(unsupportedIndex),
                type: 5,
                name: "Synthetic SSH key",
                collectionIds: [],
              },
              { id: itemId(invalidIndex), type: 1, name: "Synthetic invalid", collectionIds: [] },
            ]
          : []),
      ],
      uriMatchContext: { equivalentDomains: [], defaultMatch },
      masterPasswordUnlock: syntheticUnlock,
    },
  });
  expect(opened).toMatchObject({ ok: true });
  session = (opened as { data: { session: HostSessionRef } }).data.session;
  mocks.decrypt.mockClear();
  undisposedAtReply = [];
}

beforeEach(async () => {
  mocks.decrypt.mockClear();
  mocks.verify.mockClear();
  mocks.regexRun.mockReset();
  mocks.regexRun.mockImplementation(async () => new Map());
  worker.postMessage.mockReset();
  vi.stubGlobal("self", worker);
  // The production Worker replaces logging and fetch; keep those changes in this test's globals.
  vi.stubGlobal("console", { ...console });
  vi.stubGlobal("fetch", globalThis.fetch);
  await openWorker();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("crypto Worker master password check", () => {
  it("checks the password against the unlock data retained from the opened account", async () => {
    expect(
      await command({ kind: "verify-password", session, password: "synthetic-guess" }),
    ).toEqual({ ok: true, data: { matches: true } });
    expect(mocks.verify).toHaveBeenCalledExactlyOnceWith({
      password: "synthetic-guess",
      masterPasswordUnlock: syntheticUnlock,
    });
  });

  it("answers only for the session it opened", async () => {
    const other = { ...session, sessionId: "30000000-0000-4000-8000-000000000009" };
    expect(
      await command({ kind: "verify-password", session: other, password: "synthetic-guess" }),
    ).toEqual({ ok: false, error: { code: "crypto-locked" } });
    expect(mocks.verify).not.toHaveBeenCalled();
  });
});

describe("crypto Worker URI matching on plain HTTP pages (ADR 0050)", () => {
  const candidates = async (targetUrl: string) => {
    const verified = await command({ kind: "verify-received-ciphers", session });
    expect(verified).toMatchObject({ ok: true });
    const result = (await command({ kind: "match-uris", session, targetUrl })) as {
      data: { candidates: { itemId: string }[]; unavailableUris: { itemId: string }[] };
    };
    return {
      items: result.data.candidates.map((entry) => entry.itemId),
      unavailable: result.data.unavailableUris.map((entry) => entry.itemId),
    };
  };

  it("matches every saved scheme on an HTTPS page", async () => {
    expect(await candidates("https://router.example/login")).toEqual({
      items: [itemId(1), itemId(2), itemId(3), itemId(4), itemId(5)],
      unavailable: [itemId(6), itemId(7)],
    });
  });

  it("matches only URIs saved with http:// on an HTTP page, in every mode", async () => {
    expect(await candidates("http://router.example/login")).toEqual({
      items: [itemId(2), itemId(4), itemId(5)],
      unavailable: [itemId(7)],
    });
  });

  it("matches a page URL longer than a saved URI may be", async () => {
    const long = `https://router.example/login?SAMLRequest=${"a".repeat(8200)}`;
    expect((await candidates(long)).items).toEqual([
      itemId(1),
      itemId(2),
      itemId(3),
      itemId(4),
      itemId(5),
    ]);
  });
});

describe("crypto Worker Regex URIs (ADR 0056)", () => {
  type Candidates = {
    candidates: { itemId: string; matches: { uriIndex: number; match: number }[] }[];
    unavailableUris: { itemId: string; uriIndex: number; reason: string }[];
    unavailableItemIds: string[];
  };
  const match = async (targetUrl: string) => {
    expect(await command({ kind: "verify-received-ciphers", session })).toMatchObject({ ok: true });
    const result = (await command({ kind: "match-uris", session, targetUrl })) as {
      ok: boolean;
      data: Candidates;
    };
    expect(result.ok).toBe(true);
    const { candidates, unavailableUris, unavailableItemIds } = result.data;
    return { candidates, unavailableUris, unavailableItemIds };
  };
  /** Answers as the Regex Worker would, with the pinned clients' RegExp. */
  const answerAll = () =>
    mocks.regexRun.mockImplementation(
      async (patterns, url) =>
        new Map(patterns.map((pattern) => [pattern, new RegExp(pattern, "i").test(url)])),
    );

  it("reports every Regex URI unevaluated when the Regex Worker gives no answer", async () => {
    expect(await match("https://router.example/login")).toMatchObject({
      unavailableUris: [
        { itemId: itemId(6), uriIndex: 0, reason: "regex-unevaluated" },
        { itemId: itemId(7), uriIndex: 0, reason: "regex-unevaluated" },
      ],
    });
    expect(mocks.regexRun).toHaveBeenCalledExactlyOnceWith(
      ["https://router.example", "http://router.example"],
      "https://router.example/login",
    );
  });

  it("makes an item whose Regex URI matches a candidate with match 4", async () => {
    answerAll();
    expect(await match("https://router.example/login")).toEqual({
      candidates: [1, 2, 3, 4, 5]
        .map((index) => expect.objectContaining({ itemId: itemId(index) }))
        .concat([{ itemId: itemId(6), matches: [{ uriIndex: 0, match: 4 }] }]),
      // `http://router.example` does not match an https: URL: a result, not unavailable.
      unavailableUris: [],
      unavailableItemIds: [],
    });
    expect(mocks.regexRun).toHaveBeenCalledOnce();
  });

  it("on an http: page sends only patterns saved with http:// (ADR 0050)", async () => {
    answerAll();
    const result = await match("http://router.example/login");
    expect(result.candidates.map((entry) => entry.itemId)).toEqual([
      itemId(2),
      itemId(4),
      itemId(5),
      itemId(7),
    ]);
    expect(result.candidates.at(-1)).toEqual({
      itemId: itemId(7),
      matches: [{ uriIndex: 0, match: 4 }],
    });
    expect(result.unavailableUris).toEqual([]);
    expect(mocks.regexRun).toHaveBeenCalledExactlyOnceWith(
      ["http://router.example"],
      "http://router.example/login",
    );
  });

  it("on an http: page neither sends nor waits for a Regex URI without http://", async () => {
    await openWorker([
      [{ uri: "https://router.example", match: 4 }],
      [{ uri: "^http://router\\.example", match: 4 }],
      [{ uri: "router.example", match: 4 }],
    ]);
    answerAll();
    expect(await match("http://router.example/login")).toEqual({
      candidates: [],
      unavailableUris: [],
      unavailableItemIds: [],
    });
    expect(mocks.regexRun).not.toHaveBeenCalled();
  });

  it("runs each pattern once for all items and keeps the URI order", async () => {
    await openWorker([
      [
        { uri: "^https://router\\.example/", match: 4 },
        { uri: "https://other.example", match: 0 },
        { uri: "^https://router\\.example/", match: 4 },
      ],
      [
        { uri: "login$", match: 4 },
        { uri: "^https://router\\.example/", match: 4 },
      ],
      [{ uri: "login$", match: 4 }],
      [{ uri: "^https://elsewhere\\.example/", match: 4 }],
    ]);
    answerAll();
    expect(await match("https://router.example/login")).toEqual({
      candidates: [
        {
          itemId: itemId(1),
          matches: [
            { uriIndex: 0, match: 4 },
            { uriIndex: 2, match: 4 },
          ],
        },
        {
          itemId: itemId(2),
          matches: [
            { uriIndex: 0, match: 4 },
            { uriIndex: 1, match: 4 },
          ],
        },
        { itemId: itemId(3), matches: [{ uriIndex: 0, match: 4 }] },
      ],
      unavailableUris: [],
      unavailableItemIds: [],
    });
    expect(mocks.regexRun).toHaveBeenCalledExactlyOnceWith(
      ["^https://router\\.example/", "login$", "^https://elsewhere\\.example/"],
      "https://router.example/login",
    );
  });

  it("keeps a pattern the Regex Worker did not answer unevaluated", async () => {
    await openWorker([
      [{ uri: "login$", match: 4 }],
      [
        { uri: "(a+)+$", match: 4 },
        { uri: "https://router.example", match: 0 },
      ],
    ]);
    mocks.regexRun.mockImplementation(async () => new Map([["login$", true]]));
    expect(await match("https://router.example/login")).toEqual({
      candidates: [
        { itemId: itemId(1), matches: [{ uriIndex: 0, match: 4 }] },
        { itemId: itemId(2), matches: [{ uriIndex: 1, match: 0 }] },
      ],
      unavailableUris: [{ itemId: itemId(2), uriIndex: 0, reason: "regex-unevaluated" }],
      unavailableItemIds: [],
    });
  });

  it("uses a retained Regex default for a URI saved without a mode", async () => {
    await openWorker([[{ uri: "^https://router\\.example/login$", match: null }]], 4);
    answerAll();
    expect((await match("https://router.example/login")).candidates).toEqual([
      { itemId: itemId(1), matches: [{ uriIndex: 0, match: 4 }] },
    ]);
    expect((await match("https://router.example/other")).candidates).toEqual([]);
    // Each command asks again; the Regex runner alone remembers slow patterns.
    expect(mocks.regexRun).toHaveBeenCalledTimes(2);
  });

  it("does not start the Regex runner without a Regex URI", async () => {
    await openWorker(savedUris.slice(0, 5));
    expect((await match("https://router.example/login")).candidates).toHaveLength(5);
    expect(mocks.regexRun).not.toHaveBeenCalled();
  });
});

describe("crypto Worker login usernames (ADR 0080)", () => {
  const usernames = (ids: string[]) => command({ kind: "login-usernames", session, itemIds: ids });
  beforeEach(async () => {
    await openWorker(savedUris, 0, false, (login, index) => {
      const fields = login["login"] as Record<string, unknown>;
      if (index === 2) return { ...login, login: { ...fields, username: "bob@example.test" } };
      if (index === 3)
        return {
          ...login,
          deletedDate: "2026-10-01T00:00:00.000Z",
          login: { ...fields, username: "carol@example.test" },
        };
      if (index === 4)
        return {
          ...login,
          archivedDate: "2026-10-01T00:00:00.000Z",
          login: { ...fields, username: "dave@example.test" },
        };
      return login;
    });
  });

  it("answers only after the snapshot is verified", async () => {
    expect(await usernames([itemId(2)])).toEqual(failed("invalid-request"));
  });

  it("answers each requested live login's username from memory, without decrypting", async () => {
    expect(await command({ kind: "verify-received-ciphers", session })).toMatchObject({ ok: true });
    mocks.decrypt.mockClear();
    // Item 1 has no username, items 3 and 4 are deleted and archived, and the last is not in
    // the snapshot.
    const ids = [1, 2, 3, 4, unknownIndex].map(itemId);
    expect(await usernames(ids)).toEqual({
      ok: true,
      data: {
        usernames: {
          [itemId(1)]: null,
          [itemId(2)]: "bob@example.test",
          [itemId(3)]: null,
          [itemId(4)]: null,
          [itemId(unknownIndex)]: null,
        },
      },
    });
    expect(mocks.decrypt).not.toHaveBeenCalled();
    // Item identifiers match case-insensitively; the answer keeps the requested spelling.
    const upper = itemId(2).toUpperCase();
    expect(await usernames([upper])).toEqual({
      ok: true,
      data: { usernames: { [upper]: "bob@example.test" } },
    });
  });

  it("forgets the usernames when the snapshot is verified again and fails", async () => {
    expect(await command({ kind: "verify-received-ciphers", session })).toMatchObject({ ok: true });
    mocks.decrypt.mockResolvedValueOnce({ ok: false, error: { code: "crypto-locked" } } as never);
    expect(await command({ kind: "verify-received-ciphers", session })).toMatchObject({
      ok: false,
    });
    expect(await usernames([itemId(2)])).toEqual(failed("invalid-request"));
  });

  it("answers only for the session it opened", async () => {
    expect(await command({ kind: "verify-received-ciphers", session })).toMatchObject({ ok: true });
    const other = { ...session, sessionId: "30000000-0000-4000-8000-000000000009" };
    expect(
      await command({ kind: "login-usernames", session: other, itemIds: [itemId(2)] }),
    ).toEqual(failed("crypto-locked"));
  });
});

describe("crypto Worker snapshot verification failures", () => {
  const ordinary = mocks.decrypt.getMockImplementation()!;
  afterEach(() => {
    mocks.decrypt.mockImplementation(ordinary);
  });

  it("leaves out an item strict decryption refuses, named by check, ID and revision date", async () => {
    await openWorker(savedUris, 0, false, (login, index) =>
      index === 2 ? { ...login, revisionDate: "2026-11-09T20:35:17.000Z" } : login,
    );
    mocks.decrypt.mockImplementationOnce(async ({ cipher }) => ({ ok: true, data: cipher }));
    mocks.decrypt.mockResolvedValueOnce({
      ok: false,
      error: { code: "crypto-failed", check: "attachment" },
    } as never);
    const verified = await command({ kind: "verify-received-ciphers", session });
    expect(verified).toEqual({
      ok: true,
      data: {
        verifiedCipherCount: expect.any(Number),
        unusableItems: [
          {
            itemId: itemId(2),
            check: "attachment",
            revised: Date.parse("2026-11-09T20:35:17.000Z"),
          },
        ],
        partialItems: [],
      },
    });
    // The rest of the vault is used; the refused item is gone from the session, so a
    // request for it finds nothing instead of locking the session.
    const catalog = (await command({ kind: "catalog", session })) as {
      data: { items: { id: string }[] };
    };
    expect(catalog.data.items.map((item) => item.id)).not.toContain(itemId(2));
    expect(catalog.data.items).toHaveLength(
      (verified as { data: { verifiedCipherCount: number } }).data.verifiedCipherCount,
    );
    expect(await command({ kind: "decrypt", session, itemId: itemId(2) })).toEqual(
      failed("field-missing"),
    );
    expect(await command({ kind: "list", session, itemId: itemId(1) })).toMatchObject({
      ok: true,
    });
  });

  it("uses an item without the fields that did not decrypt (ADR 0006)", async () => {
    await openWorker(savedUris);
    mocks.decrypt.mockImplementationOnce(async ({ cipher }) => ({ ok: true, data: cipher }));
    mocks.decrypt.mockResolvedValueOnce({
      ok: false,
      error: { code: "crypto-failed", check: "sdk-decrypt" },
    } as never);
    mocks.repair.mockImplementationOnce((async ({
      cipher,
    }: {
      cipher: Record<string, unknown>;
    }) => ({
      ok: true,
      data: {
        cipher: {
          ...cipher,
          login: { ...(cipher["login"] as Record<string, unknown>), password: null },
          // A linked custom field that would fill the password.
          fields: [{ name: "Linked", value: null, type: 3, linkedId: 101 }],
        },
        unreadable: ["login.password"],
      },
    })) as never);
    const verified = await command({ kind: "verify-received-ciphers", session });
    expect(verified).toMatchObject({
      ok: true,
      data: {
        unusableItems: [],
        partialItems: [{ itemId: itemId(2), fields: ["login.password"] }],
      },
    });
    // The unreadable password is not offered, so it is missing rather than empty.
    const fields = (await list(2)) as { ok: true; data: { ref: { fieldId: string } }[] };
    expect(fields.data.map((field) => field.ref.fieldId)).toContain("login.username");
    expect(fields.data.map((field) => field.ref.fieldId)).not.toContain("login.password");
    expect(fields.data.map((field) => field.ref.fieldId)).not.toContain(`custom.${snapshotId}.0`);
    expect(await resolve(2)).toEqual(failed("field-missing"));
    const linked = `custom.${snapshotId}.0`;
    expect(await resolve(2, { fieldId: linked, allowedFieldIds: [linked] })).toEqual(
      failed("field-missing"),
    );
    const catalog = (await command({ kind: "catalog", session })) as {
      data: { items: { id: string; fields: { id: string }[] }[] };
    };
    const item = catalog.data.items.find((entry) => entry.id === itemId(2));
    expect(item?.fields.map((field) => field.id)).not.toContain("login.password");
  });

  it("refuses the snapshot when a repaired item may hide an SDK fault (ADR 0006)", async () => {
    await openWorker(savedUris);
    // The second item is repaired; then the first, checked again, no longer decrypts.
    let calls = 0;
    let checkedAgain = false;
    mocks.decrypt.mockImplementation(async ({ cipher }) => {
      calls += 1;
      const again = calls > 2 && (cipher as { id?: string }).id === itemId(1);
      checkedAgain ||= again;
      return calls === 2 || again
        ? ({ ok: false, error: { code: "crypto-failed", check: "sdk-decrypt" } } as never)
        : { ok: true, data: cipher };
    });
    mocks.repair.mockImplementationOnce((async ({ cipher }: { cipher: unknown }) => ({
      ok: true,
      data: { cipher, unreadable: ["notes"] },
    })) as never);
    expect(await command({ kind: "verify-received-ciphers", session })).toEqual(
      failed("crypto-failed"),
    );
    expect(checkedAgain).toBe(true);
  });

  it("leaves out an item of a type it cannot read", async () => {
    await openWorker(savedUris);
    mocks.decrypt.mockResolvedValueOnce({ ok: true, data: { type: 9 } } as never);
    expect(await command({ kind: "verify-received-ciphers", session })).toMatchObject({
      ok: true,
      data: { unusableItems: [{ itemId: itemId(1), check: "item-type" }] },
    });
  });

  it("refuses a vault none of whose items verify, keeping the open one", async () => {
    await openWorker(savedUris);
    mocks.decrypt.mockResolvedValue({
      ok: false,
      error: { code: "crypto-failed", check: "sdk-decrypt" },
    } as never);
    expect(await command({ kind: "verify-received-ciphers", session })).toEqual(
      failed("crypto-failed"),
    );
  });

  it("opens an empty vault when every item is refused for its organization key", async () => {
    await openWorker(savedUris);
    // Refused before any SDK call, so no SDK fault can explain it.
    mocks.decrypt.mockResolvedValue({
      ok: false,
      error: { code: "crypto-failed", check: "organization-key" },
    } as never);
    const verified = await command({ kind: "verify-received-ciphers", session });
    expect(verified).toMatchObject({ ok: true, data: { verifiedCipherCount: 0 } });
    const unusable = (verified as { data: { unusableItems: { check?: string }[] } }).data
      .unusableItems;
    expect(unusable.length).toBeGreaterThan(0);
    expect(unusable.every((item) => item.check === "organization-key")).toBe(true);
  });

  it("refuses the snapshot when a verified item no longer decrypts after a refusal", async () => {
    await openWorker(savedUris);
    // A fault partway through: every item after the first, and the first again, fails.
    mocks.decrypt.mockImplementationOnce(async ({ cipher }) => ({ ok: true, data: cipher }));
    mocks.decrypt.mockResolvedValue({
      ok: false,
      error: { code: "crypto-failed", check: "sdk-decrypt" },
    } as never);
    expect(await command({ kind: "verify-received-ciphers", session })).toEqual(
      failed("crypto-failed"),
    );
  });

  it("names a command that threw", async () => {
    await openWorker(savedUris);
    mocks.decrypt.mockRejectedValueOnce(new Error("synthetic SDK panic"));
    expect(await command({ kind: "verify-received-ciphers", session })).toEqual({
      ok: false,
      error: { code: "crypto-failed", check: "worker-exception" },
    });
  });

  it("passes any other failure on unchanged", async () => {
    await openWorker(savedUris);
    mocks.decrypt.mockResolvedValueOnce({ ok: false, error: { code: "crypto-locked" } } as never);
    expect(await command({ kind: "verify-received-ciphers", session })).toEqual(
      failed("crypto-locked"),
    );
  });
});

describe("crypto Worker field requests", () => {
  beforeEach(async () => {
    await openWorker(savedUris, 0, true);
  });

  it("decrypts once per resolve and disposes the snapshot before replying", async () => {
    expect(await resolve(1)).toEqual(resolved(1));

    expect(mocks.decrypt).toHaveBeenCalledOnce();
    expect(mocks.snapshots.get(itemId(1))).toHaveLength(1);
    expect(captured(1).dispose).toHaveBeenCalledOnce();
    expect(captured(1).list()).toEqual([]);
    expect(
      captured(1).resolve(
        { connectionId, userId, snapshotId, itemId: itemId(1), fieldId: "login.password" },
        { allowedFieldIds: ["login.password"] },
      ),
    ).toEqual(failed("crypto-locked"));
    expect(undisposedAtReply).toEqual([0]);
  });

  it("decrypts the same item again for every request instead of keeping a copy", async () => {
    expect(await resolve(1)).toEqual(resolved(1));
    expect(await resolve(1)).toEqual(resolved(1));
    expect(await list(1)).toMatchObject({ ok: true });

    expect(mocks.decrypt).toHaveBeenCalledTimes(3);
    expect(mocks.snapshots.get(itemId(1))).toHaveLength(3);
    expectEverySnapshotDisposedOnce();
  });

  it("resolves every received item with no limit on how many items a session reads", async () => {
    for (let index = 1; index <= loginCount; index += 1) {
      // eslint-disable-next-line no-await-in-loop
      expect(await resolve(index)).toEqual(resolved(index));
    }
    // Reading the first item again after all others still answers from a fresh decryption.
    expect(await resolve(1)).toEqual(resolved(1));

    expect(mocks.decrypt).toHaveBeenCalledTimes(loginCount + 1);
    expect(allSnapshots()).toHaveLength(loginCount + 1);
    expectEverySnapshotDisposedOnce();
  });

  it("replies to a list with the field metadata although its snapshot is disposed", async () => {
    // Item identifiers match case-insensitively.
    const listed = await command({ kind: "list", session, itemId: itemId(1).toUpperCase() });

    expect(listed).toMatchObject({
      ok: true,
      data: expect.arrayContaining([
        expect.objectContaining({
          ref: { connectionId, userId, snapshotId, itemId: itemId(1), fieldId: "login.password" },
          kind: "hidden",
        }),
        expect.objectContaining({
          ref: expect.objectContaining({ fieldId: "login.username" }),
          empty: true,
        }),
      ]),
    });
    expect(JSON.stringify(listed)).not.toContain("synthetic-password-1");
    expect(mocks.decrypt).toHaveBeenCalledOnce();
    expect(captured(1).dispose).toHaveBeenCalledOnce();
    expect(captured(1).list()).toEqual([]);
    expect(undisposedAtReply).toEqual([0]);
  });

  it.each(["list", "resolve"] as const)(
    "returns a decrypt failure from %s as-is without creating a snapshot",
    async (kind) => {
      const failure = { ok: false as const, error: { code: "crypto-failed" as const } };
      mocks.decrypt.mockResolvedValueOnce(failure as never);

      expect(await (kind === "list" ? list(1) : resolve(1))).toEqual(failure);
      expect(mocks.decrypt).toHaveBeenCalledOnce();
      expect(allSnapshots()).toEqual([]);
    },
  );

  it.each([
    ["an unsupported item type", unsupportedIndex, "unsupported-field"],
    ["an invalid item", invalidIndex, "invalid-field-input"],
  ])("returns the snapshot failure for %s", async (_name, index, code) => {
    expect(await list(index)).toEqual(failed(code));
    expect(await resolve(index)).toEqual(failed(code));

    expect(mocks.decrypt).toHaveBeenCalledTimes(2);
    expect(allSnapshots()).toEqual([]);
  });

  it.each([
    ["a field outside the allowlist", { allowedFieldIds: ["login.username"] }, "field-denied"],
    [
      "a reference to another snapshot",
      { refSnapshotId: otherSnapshotId },
      "stale-field-reference",
    ],
    [
      "a custom field the item lacks",
      { fieldId: `custom.${snapshotId}.0`, allowedFieldIds: [`custom.${snapshotId}.0`] },
      "stale-field-reference",
    ],
    [
      "an empty field",
      { fieldId: "login.username", allowedFieldIds: ["login.username"] },
      "field-missing",
    ],
  ])("disposes the snapshot when resolving %s fails", async (_name, options, code) => {
    expect(await resolve(1, options)).toEqual(failed(code));

    expect(mocks.decrypt).toHaveBeenCalledOnce();
    expect(mocks.snapshots.get(itemId(1))).toHaveLength(1);
    expectEverySnapshotDisposedOnce();
  });

  it.each(["list", "resolve"] as const)(
    "answers %s for an unknown item with field-missing without decrypting",
    async (kind) => {
      expect(await (kind === "list" ? list(unknownIndex) : resolve(unknownIndex))).toEqual(
        failed("field-missing"),
      );
      expect(mocks.decrypt).not.toHaveBeenCalled();
      expect(allSnapshots()).toEqual([]);
    },
  );
});

describe("crypto Worker TOTP code grant", () => {
  it("passes the code grant to the field snapshot", async () => {
    const fieldId = `custom.${snapshotId}.0`;
    const ref = { connectionId, userId, snapshotId, itemId: itemId(seedIndex), fieldId };
    const coded = await command({
      kind: "resolve",
      session,
      ref,
      allowedFieldIds: [fieldId],
      nowMs: 59_000,
      code: true,
    });
    expect(coded).toEqual({
      ok: true,
      data: { kind: "otp", value: "287082", period: 30, validUntilMs: 60_000 },
    });
    expect(JSON.stringify(coded)).not.toContain(rfcTotpSecrets.SHA1);
    // Without the grant, a field shaped like a TOTP key is never returned as text.
    const plain = await command({ kind: "resolve", session, ref, allowedFieldIds: [fieldId] });
    expect(plain).toEqual({ ok: false, error: { code: "unsupported-field" } });
    expect(JSON.stringify(plain)).not.toContain(rfcTotpSecrets.SHA1);
  });

  it("flags the field in the value-free catalog (owner, 2026-10-23)", async () => {
    expect(await command({ kind: "verify-received-ciphers", session })).toMatchObject({ ok: true });
    const catalog = await command({ kind: "catalog", session });
    expect(JSON.stringify(catalog)).not.toContain(rfcTotpSecrets.SHA1);
    const items = (catalog as { data: { items: { id: string; fields: object[] }[] } }).data.items;
    expect(items.find((item) => item.id === itemId(seedIndex))?.fields).toContainEqual({
      id: `custom.${snapshotId}.0`,
      label: "seed",
      name: "seed",
      kind: "hidden",
      totpSeed: true,
    });
    expect(JSON.stringify(items.find((item) => item.id === itemId(2)))).not.toContain("totpSeed");
  });
});

describe("crypto Worker SSO discovery admission", () => {
  const key = "A".repeat(43);
  const fieldId = `custom.${snapshotId}.0`;
  const sourceInput = () => ({
    kind: "sso-methods" as const,
    session,
    itemId: itemId(1),
    allowedFieldIds: [fieldId],
    key,
  });
  it("refuses SSO discovery until the encrypted snapshot has been verified", async () => {
    expect(await command(sourceInput())).toEqual(failed("invalid-request"));
    expect(mocks.decrypt).not.toHaveBeenCalled();
  });
  it("requires a relay key and exact live session before reading any method", async () => {
    expect(await command({ kind: "verify-received-ciphers", session })).toMatchObject({ ok: true });
    mocks.decrypt.mockClear();
    const { key: _key, ...input } = sourceInput();
    expect(await command(input)).toEqual(failed("invalid-request"));
    expect(
      await command({ ...sourceInput(), session: { ...session, snapshotId: otherSnapshotId } }),
    ).toEqual(failed("crypto-locked"));
    expect(mocks.decrypt).not.toHaveBeenCalled();
  });
  it("dispatches transient source proofs to the candidate comparison lane without returning usernames", async () => {
    await openWorker(
      [
        [{ uri: "https://site.example.test", match: 0 }],
        [{ uri: "https://idp.example.test/login", match: 0 }],
      ],
      0,
      false,
      (item, index) => ({
        ...item,
        login: {
          ...(item["login"] as object),
          username: index === 1 ? "site-user" : "person@example.test",
        },
        ...(index === 1
          ? {
              fields: [
                { name: "SSO", value: "[Provider] PERSON@EXAMPLE.TEST", type: 0, linkedId: null },
              ],
            }
          : {}),
      }),
    );
    expect(await command({ kind: "verify-received-ciphers", session })).toMatchObject({ ok: true });
    mocks.decrypt.mockClear();
    const described = (await command(sourceInput())) as {
      ok: boolean;
      data: { result: { status: string; methods: { usernameProof: string }[] } };
    };
    expect(described).toMatchObject({
      ok: true,
      data: { result: { status: "ready", methods: [{ form: "bracket", label: "Provider" }] } },
    });
    expect(mocks.decrypt).toHaveBeenCalledOnce();
    const proof = described.data.result.methods[0]!.usernameProof;
    const matched = await command({
      kind: "sso-candidates",
      session,
      usernameProof: proof,
      candidates: [{ itemId: itemId(2), allowedFieldIds: ["login.username"] }],
      key,
    });
    expect(matched).toEqual({
      ok: true,
      data: {
        snapshotId,
        candidates: [{ itemId: itemId(2), origins: ["https://idp.example.test"] }],
      },
    });
    expect(JSON.stringify(matched)).not.toContain("person@example.test");
    expect(mocks.decrypt).toHaveBeenCalledTimes(2);
    expectEverySnapshotDisposedOnce();
  });
});
