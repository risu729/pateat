import { describe, expect, it, vi } from "vitest";
import type { LoginFieldRequest } from "../login/vault";
import { excludeField, setAccountPolicy } from "./__fixtures__/policy";
import {
  account,
  connection,
  connectionId,
  itemId,
  keyGeneration,
  login,
  managedContext,
  origin,
  passkey,
  request,
  secondId,
  signed,
  snapshotId,
  stamp,
} from "./__fixtures__/recludat";
import type { RecludatCatalog, RecludatClient, RecludatItem } from "./recludat";
import { createRecludatConnectionSet, type RecludatSetContext } from "./recludat-connections";
import type { RecludatHost, RecludatRevision } from "./recludat-session";

const blocked = { kind: "unavailable" };
const empty = { kind: "ready", choices: [] };
const password = { kind: "field", slot: "login.password", code: false } as const;
const assertion = { kind: "assertion" as const, request, userActivation: false };
const now = 1_672_531_200_000;
const otherId = "synthetic-second";
const otherAccount = { ...account, userId: "66666666-6666-4666-8666-666666666666" };
const otherConnection = { ...otherAccount, label: "Other account" };
const first = { connectionId, id: itemId, label: "First" };
const second = { connectionId: otherId, id: itemId, label: "Second" };
const revision = { keyGeneration, snapshotId, content: "a".repeat(64) };
const next = { ...revision, snapshotId: secondId, content: "b".repeat(64) };
const otherLogin = login({
  name: second.label,
  credentials: [{ ...passkey, credentialId: "b64.AQID" }],
});

type SetOwner = ReturnType<typeof createRecludatConnectionSet>;
type Backend = ReturnType<SetOwner["backend"]>;
type Registration = RecludatSetContext["connections"][number];

// Both accounts deliberately share item, key generation and snapshot IDs.
// A saved default still refers to exactly one server and user.
function host(binding: Registration, items: RecludatItem[]) {
  const identity = {
    connectionId: binding.connectionId,
    userId: binding.userId,
    keyGeneration: binding.keyGeneration,
  };
  const catalog: RecludatCatalog = {
    ...identity,
    snapshotId,
    items,
    uriContext: { defaultMatch: 0, equivalentDomains: [] },
  };
  let live = revision;
  const transfer = vi.fn(() => structuredClone({ kind: "catalog", revision: live, catalog }));
  const scan = vi.fn<RecludatHost["scan"]>(async (previous) =>
    previous?.snapshotId === live.snapshotId
      ? { kind: "unchanged", revision: { ...live } }
      : transfer(),
  );
  const value = { kind: "text", value: "synthetic " + binding.connectionId };
  const field = vi.fn<RecludatClient["field"]>(async () => ({ ...value }));
  const sign = vi.fn<RecludatClient["assertion"]>(async () => signed());
  const usernames = vi.fn<RecludatClient["usernames"]>(async (_snapshot, ids) =>
    ids.map((id) => ({ kind: "text", value: `${binding.connectionId} ${id}` })),
  );
  const selection = vi.fn((_revision: RecludatRevision) => ({ field, usernames, assertion: sign }));
  return {
    input: { ...identity, server: binding.server, scan, selection },
    scan,
    transfer,
    field,
    usernames,
    sign,
    selection,
    value,
    change(changed: RecludatItem[]) {
      live = next;
      catalog.snapshotId = live.snapshotId;
      catalog.items = changed;
    },
  };
}

function fixture(others: RecludatItem[] = [otherLogin], initial = [login()]) {
  const { quarantinedItemIds, ...ctx } = managedContext();
  const a = {
    connectionId,
    server: account.server,
    userId: account.userId,
    keyGeneration,
    quarantinedItemIds,
  };
  const b = { ...a, connectionId: otherId, userId: otherAccount.userId, quarantinedItemIds: [] };
  const context: RecludatSetContext = { ...ctx, connections: [a, b], askEveryTime: false };
  setAccountPolicy(ctx.settings, otherConnection);
  const left = host(a, initial);
  const right = host(b, others);
  const owner = createRecludatConnectionSet([left.input, right.input]);
  const current = vi.fn(async () => structuredClone(context));
  const nowMs = vi.fn(() => now);
  const attempt = () => owner.backend({ current, nowMs });
  const save = (target = account) => ctx.settings.siteDefaults.push({ ...target, origin, itemId });
  return { left, right, owner, backend: attempt(), attempt, context, save, nowMs, current };
}

async function choose(backend: Backend, intent: Parameters<Backend["candidates"]>[0] = password) {
  const result = await backend.candidates(intent);
  if (result.kind !== "ready" || !result.preferred) throw new Error("Missing preferred choice");
  return result.preferred;
}

function registration({ connectionId: id, server, userId, keyGeneration: key }: Registration) {
  return { connectionId: id, server, userId, keyGeneration: key };
}

function fill(): LoginFieldRequest {
  return {
    account: { origin, connectionId, itemId },
    connection: {
      ...connection,
      id: connectionId,
      snapshotId,
      state: "ready",
      groups: [],
      items: [],
    },
    fieldId: password.slot,
  };
}

describe("one connection's metadata", () => {
  it("answers callers that overlap, one scan at a time", async () => {
    const h = fixture();
    let running = 0;
    const scan = h.left.scan.getMockImplementation()!;
    h.left.scan.mockImplementation(async (...args) => {
      running += 1;
      expect(running).toBe(1);
      await Promise.resolve();
      running -= 1;
      return scan(...args);
    });
    const read = () => h.owner.metadata(h.context.connections.map(registration), connectionId);
    const answers = await Promise.all([read(), read(), read()]);
    expect(answers.map(({ snapshot }) => snapshot.snapshotId)).toEqual(
      answers.map(() => snapshotId),
    );
    expect(h.left.scan).toHaveBeenCalledTimes(3);
  });

  it("does not overtake a running scan when a waiting one is cancelled", async () => {
    vi.useFakeTimers();
    try {
      const h = fixture();
      const scan = h.left.scan.getMockImplementation()!;
      const slow = Promise.withResolvers<void>();
      h.left.scan.mockImplementationOnce(async (...args) => {
        await slow.promise;
        return scan(...args);
      });
      const roster = h.context.connections.map(registration);
      const running = h.owner.metadata(roster, connectionId);
      const limit = new AbortController();
      const waiting = h.owner.metadata(roster, connectionId, limit.signal);
      const cancelled = expect(waiting).rejects.toThrow("aborted");
      limit.abort();
      const last = h.owner.metadata(roster, connectionId);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(h.left.scan).toHaveBeenCalledTimes(1);
      slow.resolve();
      await cancelled;
      expect((await running).snapshot.snapshotId).toBe(snapshotId);
      expect((await last).snapshot.snapshotId).toBe(snapshotId);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("managed account choice across connections", () => {
  it("keeps both matches without a default and cannot use either directly or through a fill", async () => {
    const h = fixture();
    const result = await h.backend.candidates(password);
    expect(result).toEqual({ kind: "ready", choices: [first, second] });
    if (result.kind !== "ready") throw new Error("Missing choices");
    expect(await h.backend.use(result.choices[0]!)).toEqual(blocked);
    expect(await h.backend.loginField(fill())).toBeUndefined();
    expect(h.left.selection).not.toHaveBeenCalled();
    expect(h.right.selection).not.toHaveBeenCalled();
  });

  it("resolves the saved account across matching IDs, then retires its choice after one use", async () => {
    const h = fixture();
    h.save(otherAccount);
    const chosen = await choose(h.backend);
    expect(chosen).toEqual(second);
    expect(await h.backend.use({ ...chosen })).toEqual(blocked);
    expect(await h.attempt().use(chosen)).toEqual(blocked);
    expect(await h.backend.use(chosen)).toEqual(h.right.value);
    expect(await h.backend.use(chosen)).toEqual(blocked);
    expect(h.right.field.mock.calls.map((args) => args.slice(0, 4))).toEqual([
      [
        { ...stamp, connectionId: otherId, userId: otherAccount.userId },
        itemId,
        password.slot,
        false,
      ],
    ]);
    expect(h.left.selection).not.toHaveBeenCalled();
    for (const source of [h.left, h.right]) {
      expect(source.transfer).toHaveBeenCalledTimes(1);
      expect(source.scan.mock.calls.map(([previous]) => previous)).toEqual([
        null,
        revision,
        revision,
        revision,
      ]);
    }
  });

  it("cannot override a saved default by using another entry from the same result", async () => {
    const h = fixture();
    h.save(otherAccount);
    const result = await h.backend.candidates(password);
    if (result.kind !== "ready") throw new Error("Missing choices");
    expect(result.preferred).toBe(result.choices[1]);
    expect(await h.backend.use(result.choices[0]!)).toEqual(blocked);
    expect(h.left.selection).not.toHaveBeenCalled();
    expect(h.right.selection).not.toHaveBeenCalled();
  });

  it.each([password, assertion])(
    "keeps Ask every time for a saved $kind choice",
    async (intent) => {
      const h = fixture();
      h.save();
      h.context.askEveryTime = true;
      const result = await h.backend.candidates(intent);
      expect(result).toEqual({ kind: "ready", choices: [first, second] });
      if (result.kind !== "ready") throw new Error("Missing choices");
      expect(await h.backend.use(result.choices[0]!)).toEqual(blocked);
      expect(h.left.selection).not.toHaveBeenCalled();
    },
  );

  it.each([password, assertion])(
    "never substitutes the sole other account for a missing saved $kind match",
    async (intent) => {
      const h = fixture([]);
      h.save(otherAccount);
      const result = await h.backend.candidates(intent);
      expect(result).toEqual({ kind: "ready", choices: [first] });
      if (result.kind !== "ready") throw new Error("Missing choices");
      expect(result.preferred).toBeUndefined();
      expect(await h.backend.use(result.choices[0]!)).toEqual(blocked);
      if (intent.kind === "field") expect(await h.backend.loginField(fill())).toBeUndefined();
      expect(h.left.selection).not.toHaveBeenCalled();
      expect(h.right.selection).not.toHaveBeenCalled();
    },
  );

  it("leaves an excluded field on the saved account unavailable without switching accounts", async () => {
    const h = fixture();
    h.save();
    excludeField(h.context.settings, connection, itemId, password.slot);
    expect(await h.backend.use(await choose(h.backend))).toEqual(blocked);
    expect(h.left.selection).not.toHaveBeenCalled();
    expect(h.right.selection).not.toHaveBeenCalled();
  });

  it("applies quarantine only to the named connection and skips disabled providers", async () => {
    const h = fixture();
    h.context.connections[1]!.quarantinedItemIds.push(itemId);
    expect(await choose(h.backend)).toEqual(first);
    const prior = h.right.scan.mock.calls.length;
    expect(prior).toBeGreaterThan(0);
    setAccountPolicy(h.context.settings, otherConnection, false);
    expect(await h.attempt().loginField(fill())).toBe(h.left.value.value);
    expect(h.right.scan).toHaveBeenCalledTimes(prior);
    expect(h.right.selection).not.toHaveBeenCalled();
  });

  it("requires the same connection and item to match the frame and top page", async () => {
    const topUrl = "https://other.test/";
    const h = fixture([login({ uris: [{ uri: topUrl, match: null }] })]);
    Object.assign(h.context, { frameId: 3, documentId: "subframe", topUrl });
    expect(await h.backend.candidates(password)).toEqual(empty);
    expect(h.left.selection).not.toHaveBeenCalled();
    expect(h.right.selection).not.toHaveBeenCalled();
  });

  it("keeps a running login on its selected connection even with another default", async () => {
    const h = fixture();
    h.save(otherAccount);
    expect(await h.backend.loginField(fill())).toBeUndefined();
    h.context.attempt = { id: "login", connectionId, itemId, snapshotId };
    expect(await h.backend.loginField(fill())).toBe(h.left.value.value);
    expect(await choose(h.backend, assertion)).toEqual(first);
    const stale = fill();
    stale.connection.snapshotId = secondId;
    expect(await h.backend.loginField(stale)).toBeUndefined();
    h.context.attempt.snapshotId = secondId;
    expect(await h.backend.loginField(fill())).toBeUndefined();
    expect(h.left.field).toHaveBeenCalledTimes(1);
    expect(h.right.selection).not.toHaveBeenCalled();
  });
});

describe("registered hosts and the current roster", () => {
  it("rejects duplicate host identities even if both answer", () => {
    const { left, right } = fixture();
    expect(() =>
      createRecludatConnectionSet([left.input, { ...right.input, connectionId }]),
    ).toThrow();
    expect(left.scan).not.toHaveBeenCalled();
    expect(right.scan).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown connection", { connectionId: "unexpected" }],
    ["a duplicate connection", { connectionId }],
    ["a different server", { server: "cloud-eu" }],
    ["a different user", { userId: account.userId }],
    ["a new key generation", { keyGeneration: secondId }],
    ["a missing connection", null],
  ] as const)("retires old choices when another attempt sees %s", async (_label, change) => {
    const h = fixture();
    h.save();
    const selected = await choose(h.backend);
    const previous = h.context.connections.pop()!;
    if (change) h.context.connections.push({ ...previous, ...change });
    expect(await h.attempt().candidates(password)).toEqual(blocked);
    h.context.connections[1] = previous;
    expect(await h.backend.use(selected)).toEqual(blocked);
    expect(await h.attempt().candidates(password)).toEqual(blocked);
    expect(h.left.selection).not.toHaveBeenCalled();
    expect(h.right.selection).not.toHaveBeenCalled();
  });

  it("requires a host for every enabled registration, including a non-default", async () => {
    const h = fixture([]);
    h.save();
    const incomplete = createRecludatConnectionSet([h.left.input]);
    expect(await incomplete.backend({ current: h.current }).candidates(password)).toEqual(blocked);
    expect(h.left.selection).not.toHaveBeenCalled();
  });

  it("does not accept a catalog from another user on the same connection", async () => {
    const h = fixture();
    const reply = h.right.transfer();
    reply.catalog.userId = account.userId;
    h.right.scan.mockResolvedValueOnce(reply);
    expect(await h.backend.candidates(password)).toEqual(blocked);
    expect(h.right.selection).not.toHaveBeenCalled();
  });

  it("does not resolve a saved account to one of two registrations for the same user", async () => {
    const h = fixture();
    h.save();
    const other = h.context.connections[1]!;
    other.userId = account.userId;
    const duplicate = host(other, []);
    const owner = createRecludatConnectionSet([h.left.input, duplicate.input]);
    const backend = owner.backend({ current: h.current });
    expect(await backend.candidates(password)).toEqual({ kind: "ready", choices: [first] });
    expect(await backend.loginField(fill())).toBeUndefined();
    expect(h.left.selection).not.toHaveBeenCalled();
    expect(duplicate.selection).not.toHaveBeenCalled();
  });

  it("reports an ambiguous account when synced policies share the user ID across servers", async () => {
    const h = fixture();
    setAccountPolicy(h.context.settings, { ...otherConnection, server: "cloud-eu" });
    h.save();
    expect(await h.backend.candidates(password)).toEqual(blocked);
    expect(h.left.selection).not.toHaveBeenCalled();
  });

  it("does not treat a changed connection list as a fresh selection", async () => {
    const h = fixture([]);
    const selected = await choose(h.backend);
    h.context.connections.pop();
    expect(await h.backend.use(selected)).toEqual(blocked);
    expect(h.left.selection).not.toHaveBeenCalled();
  });

  it("keeps the set available for a fresh decision after navigation or a policy change", async () => {
    const h = fixture([]);
    const before = await choose(h.backend);
    h.context.documentId = "new-page";
    expect(await h.backend.use(before)).toEqual(blocked);
    h.context.topDocumentId = h.context.documentId;
    const onPage = await choose(h.attempt());
    expect(onPage).toEqual(first);
    h.context.askEveryTime = true;
    expect(await h.attempt().candidates(password)).toEqual({ kind: "ready", choices: [first] });
    h.context.askEveryTime = false;
    expect(await h.attempt().loginField(fill())).toBe(h.left.value.value);
  });

  it("drops a pending fill if the other account's policy changes before return", async () => {
    const h = fixture([]);
    h.left.field.mockImplementationOnce(async () => {
      setAccountPolicy(h.context.settings, otherConnection, false);
      return h.left.value;
    });
    expect(await h.backend.loginField(fill())).toBeUndefined();
    expect(h.left.field).toHaveBeenCalledTimes(1);
    expect(h.right.selection).not.toHaveBeenCalled();
  });

  it("retires saved choices when the default changes or a new search starts", async () => {
    const h = fixture();
    h.save();
    const old = await choose(h.backend);
    h.context.settings.siteDefaults.length = 0;
    h.save(otherAccount);
    expect(await h.backend.use(old)).toEqual(blocked);
    const stale = await choose(h.backend);
    const fresh = await choose(h.backend);
    expect(await h.backend.use(stale)).toEqual(blocked);
    expect(await h.backend.use(fresh)).toEqual(h.right.value);
    expect(h.left.selection).not.toHaveBeenCalled();
  });
});

describe("all enabled connections stay current through release", () => {
  it("rechecks both empty catalogs and fetches only the changed one on the next attempt", async () => {
    const h = fixture([], []);
    expect(await h.backend.candidates(password)).toEqual(empty);
    expect(h.left.scan).toHaveBeenCalledTimes(2);
    expect(h.right.scan).toHaveBeenCalledTimes(2);
    h.right.change([otherLogin]);
    const other = h.attempt();
    expect(await other.use(await choose(other))).toEqual(h.right.value);
    expect(h.left.transfer).toHaveBeenCalledTimes(1);
    expect(h.right.transfer).toHaveBeenCalledTimes(2);
    expect(h.right.selection.mock.calls).toEqual([[next]]);
  });

  it("does not discard a valid pending field on another attempt's unchanged scans", async () => {
    const h = fixture([]);
    const selected = await choose(h.backend);
    h.left.field.mockImplementationOnce(async () => {
      expect(await choose(h.attempt())).toEqual(first);
      return h.left.value;
    });
    expect(await h.backend.use(selected)).toEqual(h.left.value);
    expect(h.left.field).toHaveBeenCalledTimes(1);
    expect(h.right.transfer).toHaveBeenCalledTimes(1);
  });

  it("cannot infer a sole match when another connection failed its first scan", async () => {
    const h = fixture([]);
    h.right.scan.mockRejectedValueOnce(new Error("unavailable"));
    expect(await h.backend.candidates(password)).toEqual(blocked);
    expect(h.left.selection).not.toHaveBeenCalled();
    expect(await choose(h.backend)).toEqual(first);
    expect(h.right.scan.mock.calls[1]?.[0]).toBeNull();
  });

  it("refuses a stale list before publication when an empty connection gains a match", async () => {
    const h = fixture([]);
    h.right.scan.mockImplementationOnce(async () => {
      const stale = h.right.transfer();
      h.right.change([otherLogin]);
      return stale;
    });
    expect(await h.backend.candidates(password)).toEqual(blocked);
    expect(await h.backend.candidates(password)).toEqual({
      kind: "ready",
      choices: [first, second],
    });
    expect(h.left.selection).not.toHaveBeenCalled();
  });

  it("requires a new choice when a different account changes before the exchange", async () => {
    const h = fixture();
    h.save();
    const old = await choose(h.backend);
    h.right.change([]);
    expect(await h.backend.use(old)).toEqual(blocked);
    expect(h.left.selection).not.toHaveBeenCalled();
    expect(await h.backend.use(await choose(h.backend))).toEqual(h.left.value);
  });

  it.each(["change", "revoke", "replace", "cancel", "close"] as const)(
    "withholds a pending field on %s even after the selected provider answered",
    async (event) => {
      const h = fixture([]);
      const abort = new AbortController();
      h.left.field.mockImplementationOnce(async () => {
        if (event === "change") h.right.change([otherLogin]);
        if (event === "revoke") h.right.scan.mockRejectedValueOnce(new Error("revoked"));
        if (event === "replace")
          Object.assign(h.context, {
            documentId: "new-document",
            topDocumentId: "new-document",
          });
        if (event === "cancel") abort.abort();
        if (event === "close") h.owner.close();
        return h.left.value;
      });
      const choice = await choose(h.backend);
      expect(await h.backend.use(choice, abort.signal)).toEqual(blocked);
      expect(await h.backend.use(choice)).toEqual(blocked);
      expect(h.left.field).toHaveBeenCalledTimes(1);
      expect(h.right.selection).not.toHaveBeenCalled();
    },
  );

  it("drops a code that expired while checking the other connection", async () => {
    const h = fixture([]);
    const choice = await choose(h.backend, { kind: "field", slot: "login.totp-code", code: true });
    const code = { kind: "otp", value: "194506", period: 30, validUntilMs: now + 30_000 };
    h.left.field.mockImplementationOnce(async () => {
      h.right.scan.mockImplementationOnce(async (previous) => {
        h.nowMs.mockReturnValue(code.validUntilMs);
        return { kind: "unchanged", revision: previous };
      });
      return code;
    });
    expect(await h.backend.use(choice)).toEqual(blocked);
    expect(h.left.field).toHaveBeenCalledTimes(1);
  });

  it.each(["new match", "removed connection"])(
    "withdraws a pending field on a %s seen by another attempt",
    async (event) => {
      const h = fixture([]);
      const selected = await choose(h.backend);
      const started = Promise.withResolvers<void>();
      const pending = Promise.withResolvers<unknown>();
      h.left.field.mockImplementationOnce(() => {
        started.resolve();
        return pending.promise;
      });
      const reading = h.backend.use(selected);
      await started.promise;
      if (event === "new match") {
        h.right.change([otherLogin]);
        expect(await h.attempt().candidates(password)).toEqual({
          kind: "ready",
          choices: [first, second],
        });
      } else {
        const previous = h.context.connections.pop()!;
        expect(await h.attempt().candidates(password)).toEqual(blocked);
        h.context.connections.push(previous);
      }
      pending.resolve(h.left.value);
      expect(await reading).toEqual(blocked);
      expect(h.right.selection).not.toHaveBeenCalled();
    },
  );
});

describe("reads for an exchange that follows at once", () => {
  const attempt = { id: "login", connectionId, itemId, snapshotId };
  const alone = (h: ReturnType<typeof fixture>) => {
    h.context.settings.accountPolicies = h.context.settings.accountPolicies.filter(
      (policy) => policy.userId === account.userId,
    );
    return h;
  };
  const counts = ({ left, right }: ReturnType<typeof fixture>) => [
    left.scan.mock.calls.length,
    right.scan.mock.calls.length,
  ];

  it("asks for a login's value alone, once it holds the only connection's catalog", async () => {
    const h = alone(fixture());
    h.context.attempt = attempt;
    expect(await h.attempt().loginField(fill())).toBe(h.left.value.value);
    expect(await h.attempt().loginField(fill())).toBe(h.left.value.value);
    expect(counts(h)).toEqual([1, 0]);
    expect(h.left.selection.mock.calls).toEqual([[revision], [revision]]);
  });

  it("gives nothing and holds nothing once the host refuses the exchange", async () => {
    const h = alone(fixture());
    h.context.attempt = attempt;
    await h.attempt().loginField(fill());
    h.left.change([login()]);
    h.left.field.mockRejectedValueOnce(new Error("changed"));
    expect(await h.attempt().loginField(fill())).toBeUndefined();
    expect(counts(h)).toEqual([1, 0]);
    // The next one reads the changed catalog, which is not the one the login chose from.
    expect(await h.attempt().loginField(fill())).toBeUndefined();
    expect(h.left.scan.mock.calls[1]?.[0]).toBeNull();
    expect(h.left.field).toHaveBeenCalledTimes(2);
  });

  it("still asks every other connection before and after the exchange", async () => {
    const h = fixture();
    h.context.attempt = attempt;
    expect(await h.attempt().loginField(fill())).toBe(h.left.value.value);
    const [left, right] = counts(h);
    expect(left).toBe(1);
    h.left.field.mockImplementationOnce(async () => {
      expect(h.right.scan.mock.calls.length).toBeGreaterThan(right!);
      h.right.change([]);
      return h.left.value;
    });
    expect(await h.attempt().loginField(fill())).toBeUndefined();
    expect(h.left.scan).toHaveBeenCalledTimes(1);
  });

  it("waits for a running scan, whose newer catalog would refuse it", async () => {
    const h = alone(fixture());
    h.context.attempt = attempt;
    await h.attempt().loginField(fill());
    h.left.change([login()]);
    const slow = Promise.withResolvers<void>();
    const scan = h.left.scan.getMockImplementation()!;
    h.left.scan.mockImplementationOnce(async (...args) => {
      await slow.promise;
      return scan(...args);
    });
    const running = h.owner.metadata(h.context.connections.map(registration), connectionId);
    const reading = h.attempt().loginField(fill());
    setTimeout(slow.resolve, 20);
    expect(await reading).toBeUndefined();
    expect((await running).snapshot.snapshotId).toBe(next.snapshotId);
    // The host was never asked for a value of the older catalog.
    expect(h.left.field).toHaveBeenCalledTimes(1);
  });

  it("waits for a cancelled read, whose late failure would drop the catalog", async () => {
    const h = alone(fixture());
    h.context.attempt = attempt;
    await h.attempt().loginField(fill());
    const abort = new AbortController();
    const late = Promise.withResolvers<never>();
    h.left.field.mockImplementationOnce(() => {
      abort.abort();
      setTimeout(() => late.reject(new Error("synthetic cancellation")), 20);
      return late.promise;
    });
    const cancelled = h.attempt().loginField(fill(), { signal: abort.signal });
    await vi.waitFor(() => expect(h.left.field).toHaveBeenCalledTimes(2));
    expect(await h.attempt().loginField(fill())).toBe(h.left.value.value);
    expect(await cancelled).toBeUndefined();
  });

  it("signs for the only connection without another read", async () => {
    const h = alone(fixture());
    await h.backend.candidates(assertion);
    const before = counts(h);
    const found = await h.backend.candidates(assertion, undefined, true);
    if (found.kind !== "ready") throw new Error("Missing choice");
    expect((await h.backend.use(found.preferred!)).kind).toBe("assertion");
    expect(counts(h)).toEqual(before);
  });

  it("compares usernames by one exchange, but asks the host where none is made", async () => {
    const h = alone(fixture());
    await h.backend.candidates(password);
    const before = h.left.scan.mock.calls.length;
    const { connection: listed } = fill();
    const read = () => h.attempt().pageUsernames([{ connection: listed, itemId }]);
    expect(await read()).toEqual([`${connectionId} ${itemId}`]);
    expect(h.left.scan).toHaveBeenCalledTimes(before);

    const without = alone(fixture([], [login({ username: false })]));
    await without.backend.candidates(password);
    const asked = without.left.scan.mock.calls.length;
    const unnamed = () => without.attempt().pageUsernames([{ connection: listed, itemId }]);
    expect(await unnamed()).toEqual([undefined]);
    expect(without.left.usernames).not.toHaveBeenCalled();
    expect(without.left.scan).toHaveBeenCalledTimes(asked + 1);
    without.left.change([login()]);
    await expect(unnamed()).rejects.toThrow("unavailable");
  });

  it("lists choices to show only after reading every catalog again", async () => {
    const h = alone(fixture());
    await h.backend.candidates(password);
    expect(counts(h)).toEqual([2, 0]);
    await h.backend.candidates(password);
    expect(counts(h)).toEqual([4, 0]);
  });
});

describe("managed passkeys across connections", () => {
  const counted = login({
    credentials: [{ ...passkey, credentialId: "b64.AQID", counter: "1" }],
  });

  it("considers credentials without a saved URI and signs only with the default account", async () => {
    const h = fixture([otherLogin], [login({ uris: [] })]);
    expect(await h.backend.candidates(assertion)).toEqual({
      kind: "ready",
      choices: [first, second],
    });
    h.save();
    const selected = await choose(h.backend, assertion);
    expect(selected).toEqual(first);
    const reply = await signed();
    h.left.sign.mockResolvedValueOnce(reply);
    expect(await h.backend.use(selected)).toEqual(reply);
    expect(h.left.sign.mock.calls[0]?.slice(0, 2)).toEqual([stamp, itemId]);
    expect(h.right.selection).not.toHaveBeenCalled();
  });

  it("counts unsupported alternatives before choosing a passkey", async () => {
    const h = fixture([counted]);
    expect(await h.backend.candidates(assertion)).toEqual(blocked);
    h.save();
    const choice = await choose(h.backend, assertion);
    expect((await h.backend.use(choice)).kind).toBe("assertion");
    expect(h.right.selection).not.toHaveBeenCalled();
  });

  it("does not substitute another passkey during an existing login", async () => {
    const h = fixture([otherLogin], [login({ credentials: [] })]);
    h.save(otherAccount);
    h.context.attempt = { id: "login", connectionId, itemId, snapshotId };
    expect(await h.backend.candidates(assertion)).toEqual(empty);
    expect(h.right.scan).toHaveBeenCalled();
    expect(h.right.selection).not.toHaveBeenCalled();
  });

  it("withholds an assertion if the other connection is revoked before publication", async () => {
    const h = fixture();
    h.save();
    const choice = await choose(h.backend, assertion);
    h.left.sign.mockImplementationOnce(async () => {
      h.right.scan.mockRejectedValueOnce(new Error("revoked"));
      return signed();
    });
    expect(await h.backend.use(choice)).toEqual(blocked);
    expect(h.left.sign).toHaveBeenCalledTimes(1);
    expect(h.right.selection).not.toHaveBeenCalled();
  });
});
