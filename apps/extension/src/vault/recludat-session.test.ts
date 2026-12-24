import { describe, expect, it, vi } from "vitest";
import { excludeField } from "./__fixtures__/policy";
import {
  account,
  connection,
  connectionId,
  itemId,
  keyGeneration,
  login,
  managedContext,
  origin,
  request,
  secondId,
  server,
  signed,
  snapshotId,
  stamp,
  userId,
} from "./__fixtures__/recludat";
import type { createRecludatBackend, RecludatCatalog, RecludatClient } from "./recludat";
import { createRecludatSession, type RecludatRevision } from "./recludat-session";

const now = 1_672_531_200_000;
const blocked = { kind: "unavailable" };
const empty = { kind: "ready", choices: [] };
const password = { kind: "field" as const, slot: "login.password", code: false };
const assertion = { kind: "assertion" as const, request, userActivation: false };
const revision = { keyGeneration, snapshotId, content: "a".repeat(64) };
const changed = { ...revision, snapshotId: secondId, content: "b".repeat(64) };
const value = { kind: "text", value: "synthetic value" };

// The authenticated client assembles a complete catalog before handing it to
// Pateat. Count transfers across that boundary separately from freshness checks.
function fixture(items = [login()], id = connectionId) {
  const context = managedContext();
  const catalog: RecludatCatalog = {
    ...stamp,
    connectionId: id,
    items,
    uriContext: { defaultMatch: 0, equivalentDomains: [] },
  };
  const transfer = vi.fn(() => structuredClone({ kind: "catalog", revision, catalog }));
  const scan = vi.fn(
    async (previous: RecludatRevision | null, _signal?: AbortSignal): Promise<unknown> =>
      previous ? { kind: "unchanged", revision: structuredClone(previous) } : transfer(),
  );
  function change(next: RecludatCatalog["items"]) {
    scan.mockResolvedValueOnce({
      kind: "catalog",
      revision: changed,
      catalog: { ...catalog, snapshotId: changed.snapshotId, items: next },
    });
  }
  const field = vi.fn<RecludatClient["field"]>(async () => structuredClone(value));
  const sign = vi.fn<RecludatClient["assertion"]>(async () => signed());
  const usernames = vi.fn<RecludatClient["usernames"]>(async () => []);
  const selection = vi.fn((_revision: RecludatRevision) => ({ field, usernames, assertion: sign }));
  const start = () =>
    createRecludatSession({ connectionId: id, userId, server, keyGeneration, scan, selection });
  const session = start();
  const backend = (owner = session) =>
    owner.backend({ current: async () => structuredClone(context), nowMs: () => now });
  return {
    session,
    backend,
    start,
    catalog,
    context,
    scan,
    transfer,
    change,
    field,
    usernames,
    sign,
    selection,
  };
}

type Backend = ReturnType<typeof createRecludatBackend>;
async function choose(backend: Backend, intent: Parameters<Backend["candidates"]>[0] = password) {
  const result = await backend.candidates(intent);
  if (result.kind !== "ready" || !result.preferred) throw new Error("Expected a preferred choice");
  return result.preferred;
}

function pendingRead<T = unknown>() {
  const started = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<T>();
  function read() {
    started.resolve();
    return pending.promise;
  }
  return { read, started: started.promise, resolve: pending.resolve, reject: pending.reject };
}

function fill(): Parameters<Backend["loginField"]>[0] {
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
    fieldId: "login.password",
  };
}

function many() {
  const others = Array.from({ length: 128 }, (_, index) =>
    login({
      id: "66666666-6666-4666-8666-" + String(index).padStart(12, "0"),
      credentials: [],
      uris: [],
    }),
  );
  return [...others, login()];
}

describe("managed catalog reuse across attempts on one connection", () => {
  it("finds the last of 129 items once and checks the revision for every search and use", async () => {
    const h = fixture(many());
    const first = h.backend();
    const choice = await choose(first);
    expect(choice).toEqual({ id: itemId, label: "First" });
    expect(h.selection).not.toHaveBeenCalled();
    expect(await first.use(choice)).toEqual(value);
    h.field.mockResolvedValueOnce({ ...value, value: "new synthetic value" });
    const next = h.backend();
    expect(await next.loginField(fill())).toBe("new synthetic value");
    expect(h.transfer).toHaveBeenCalledTimes(1);
    expect(h.scan.mock.calls.map(([previous]) => previous)).toEqual([
      null,
      revision,
      revision,
      revision,
    ]);
    expect(h.selection.mock.calls).toEqual([[revision], [revision]]);
    expect(h.field.mock.calls.map((args) => args.slice(0, 4))).toEqual([
      [stamp, itemId, "login.password", false],
      [stamp, itemId, "login.password", false],
    ]);
  });

  it("reapplies defaults, quarantine and linked-field restrictions to unchanged metadata", async () => {
    const h = fixture([login(), login({ id: secondId, name: "Second" })]);
    const { settings, quarantinedItemIds } = h.context;
    settings.siteDefaults.push({ ...account, origin, itemId: secondId });
    const backend = h.backend();
    expect((await choose(backend)).id).toBe(secondId);
    settings.siteDefaults[0]!.itemId = itemId;
    const linked = { ...password, slot: `custom.${snapshotId}.3` };
    expect(await backend.use(await choose(backend, linked))).toEqual(value);
    expect(h.field.mock.calls[0]?.slice(0, 4)).toEqual([stamp, itemId, "login.password", false]);
    excludeField(settings, connection, itemId, "login.password");
    expect(await backend.use(await choose(backend, linked))).toEqual(blocked);
    quarantinedItemIds.push(itemId, secondId);
    expect(await backend.candidates(password)).toEqual(empty);
    expect(h.field).toHaveBeenCalledTimes(1);
    expect(h.transfer).toHaveBeenCalledTimes(1);
  });

  it("checks empty results again and admits a new snapshot only for a new choice", async () => {
    const h = fixture([]);
    const backend = h.backend();
    expect(await backend.candidates(password)).toEqual(empty);
    expect(await backend.candidates(password)).toEqual(empty);
    h.change([login()]);
    expect(await backend.use(await choose(backend))).toEqual(value);
    expect(h.scan.mock.calls.map(([previous]) => previous)).toEqual([
      null,
      revision,
      revision,
      changed,
    ]);
    expect(h.selection.mock.calls).toEqual([[changed]]);
  });

  it("requires a fresh choice after the selected account changes", async () => {
    const h = fixture();
    const backend = h.backend();
    const old = await choose(backend);
    h.change([login({ id: secondId })]);
    expect(await backend.use(old)).toEqual(blocked);
    expect(h.field).not.toHaveBeenCalled();
    expect((await choose(backend)).id).toBe(secondId);
    expect(h.scan.mock.calls.at(-1)?.[0]).toEqual(changed);
  });

  it("requests a fresh code each time and withholds an expired result", async () => {
    const h = fixture();
    const backend = h.backend();
    const code = { ...password, slot: "login.totp-code", code: true };
    const fresh = { kind: "otp", value: "194506", period: 30, validUntilMs: now + 30_000 };
    h.field.mockResolvedValueOnce(fresh).mockResolvedValueOnce({ ...fresh, validUntilMs: now });
    expect(await backend.use(await choose(backend, code))).toEqual(fresh);
    expect(await backend.use(await choose(backend, code))).toEqual(blocked);
    expect(h.field).toHaveBeenCalledTimes(2);
    expect(h.transfer).toHaveBeenCalledTimes(1);
  });

  it("requests a fresh assertion for a passkey without a URI", async () => {
    const h = fixture([login({ uris: [] })]);
    const backend = h.backend();
    expect(await backend.candidates(password)).toEqual(empty);
    expect((await backend.use(await choose(backend, assertion))).kind).toBe("assertion");
    expect((await backend.use(await choose(backend, assertion))).kind).toBe("assertion");
    expect(h.sign).toHaveBeenCalledTimes(2);
    expect(h.transfer).toHaveBeenCalledTimes(1);
    expect(h.field).not.toHaveBeenCalled();
  });

  it("isolates two connections even when item and snapshot IDs match", async () => {
    const first = fixture();
    const second = fixture([login({ name: "Second account" })], "other");
    const a = first.backend();
    const b = second.backend();
    const selected = await choose(a);
    expect((await choose(b)).label).toBe("Second account");
    expect(await b.use(selected)).toEqual(blocked);
    expect(second.field).not.toHaveBeenCalled();
    first.session.close();
    expect(await b.use(await choose(b))).toEqual(value);
    expect(second.field.mock.calls[0]?.[0]).toEqual({ ...stamp, connectionId: "other" });
    expect(second.transfer).toHaveBeenCalledTimes(1);
  });

  it("does not carry choices or revisions across sessions", async () => {
    const h = fixture();
    const first = h.backend();
    const choice = await choose(first);
    h.session.close();
    expect(await first.use(choice)).toEqual(blocked);
    const fresh = h.backend(h.start());
    expect(await fresh.use(choice)).toEqual(blocked);
    expect(await choose(fresh)).toEqual(choice);
    expect(h.scan.mock.calls.map(([previous]) => previous)).toEqual([null, null]);
    expect(h.field).not.toHaveBeenCalled();
  });
});

describe("managed catalog admission and invalidation", () => {
  it.each([
    ["no initial catalog", null],
    ["another connection", { connectionId: "another" }],
    ["another user", { userId: secondId }],
    ["another snapshot", { snapshotId: secondId }],
    ["another enrollment", { keyGeneration: secondId }],
  ])("does not admit a scan with %s", async (_label, mismatch) => {
    const h = fixture();
    h.scan.mockResolvedValueOnce(
      mismatch
        ? { ...h.transfer(), catalog: { ...h.catalog, ...mismatch } }
        : { kind: "unchanged", revision },
    );
    const backend = h.backend();
    expect(await backend.candidates(password)).toEqual(blocked);
    expect((await choose(backend)).id).toBe(itemId);
    expect(h.scan.mock.calls.at(-1)?.[0]).toBeNull();
  });

  it("accepts no partial catalog and never remembers a malformed last item", async () => {
    const h = fixture(many());
    const malformed = h.transfer();
    Object.assign(malformed.catalog.items.at(-1)!, { secret: "unexpected value" });
    h.scan.mockResolvedValueOnce(malformed);
    const backend = h.backend();
    expect(await backend.candidates(password)).toEqual(blocked);
    expect((await choose(backend)).id).toBe(itemId);
    expect(h.scan.mock.calls.map(([previous]) => previous)).toEqual([null, null]);
  });

  it.each([2, 3] as const)(
    "never caches a code on incompatible custom field type %i",
    async (type) => {
      const h = fixture();
      const reply = h.transfer();
      reply.catalog.items[0]!.fields.find((field) => field.type === type)!.code = true;
      h.scan.mockResolvedValueOnce(reply);
      const backend = h.backend();
      expect(await backend.candidates(password)).toEqual(blocked);
      expect((await choose(backend)).id).toBe(itemId);
      expect(h.scan.mock.calls.at(-1)?.[0]).toBeNull();
    },
  );

  it("keeps private copies of both the authenticated revision and the metadata", async () => {
    const h = fixture();
    const reply = h.transfer();
    h.scan.mockResolvedValueOnce(reply);
    const backend = h.backend();
    const choice = await choose(backend);
    reply.revision.content = "f".repeat(64);
    reply.catalog.items[0]!.name = "Changed after delivery";
    expect(await backend.use(choice)).toEqual(value);
    expect(h.selection.mock.calls).toEqual([[revision]]);
    expect(await choose(backend)).toEqual(choice);
  });

  it.each([
    ["a new snapshot", { ...changed }],
    ["a new content digest", { ...revision, content: changed.content }],
    ["an invalid content digest", { ...revision, content: "short" }],
    ["a new enrollment", { ...revision, keyGeneration: secondId }],
    ["extra response data", { ...revision, token: "unexpected" }],
  ])("does not trust an unchanged reply carrying %s", async (_label, invalid) => {
    const h = fixture();
    const backend = h.backend();
    const choice = await choose(backend);
    h.scan.mockResolvedValueOnce({ kind: "unchanged", revision: invalid });
    expect(await backend.use(choice)).toEqual(blocked);
    expect(h.selection).not.toHaveBeenCalled();
    expect(await choose(backend)).toEqual(choice);
    expect(h.scan.mock.calls.at(-1)?.[0]).toBeNull();
  });

  it("rejects different metadata under the same revision even for a new search", async () => {
    const h = fixture();
    const backend = h.backend();
    await choose(backend);
    h.catalog.items[0]!.name = "Changed under the same revision";
    h.scan.mockResolvedValueOnce(h.transfer());
    expect(await backend.candidates(password)).toEqual(blocked);
    expect(h.selection).not.toHaveBeenCalled();
  });

  it("cannot reuse a previous result when a fresh check reports revocation", async () => {
    const h = fixture();
    const backend = h.backend();
    const choice = await choose(backend);
    h.scan.mockRejectedValue(new Error("revoked"));
    expect(await backend.use(choice)).toEqual(blocked);
    expect(await h.backend().candidates(password)).toEqual(blocked);
    expect(h.scan.mock.calls.at(-1)?.[0]).toBeNull();
    expect(h.selection).not.toHaveBeenCalled();
  });

  it("does not admit a result that arrives after cancellation", async () => {
    const h = fixture();
    const pending = pendingRead();
    h.scan.mockImplementationOnce(pending.read);
    const abort = new AbortController();
    const backend = h.backend();
    const listing = backend.candidates(password, abort.signal);
    await pending.started;
    abort.abort();
    pending.resolve(h.transfer());
    expect(await listing).toEqual(blocked);
    expect((await choose(backend)).id).toBe(itemId);
    expect(h.scan.mock.calls.map(([previous]) => previous)).toEqual([null, null]);
  });

  it("drops a stale result during the final document check", async () => {
    const h = fixture();
    const pending = pendingRead<typeof h.context>();
    const current = vi.fn(pending.read).mockResolvedValueOnce(h.context);
    const listing = h.session.backend({ current }).candidates(password);
    await pending.started;
    h.change([]);
    expect(await h.backend().candidates(password)).toEqual(empty);
    pending.resolve(h.context);
    expect(await listing).toEqual(blocked);
    expect(h.selection).not.toHaveBeenCalled();
  });

  it("never lets a late scan displace a newer revision from another attempt", async () => {
    const h = fixture();
    const pending = pendingRead();
    h.scan.mockImplementationOnce(pending.read);
    const late = h.backend().candidates(password);
    await pending.started;
    h.change([login({ id: secondId })]);
    const next = h.backend();
    const selected = await choose(next);
    pending.resolve(h.transfer());
    expect(await late).toEqual(blocked);
    expect(await next.use(selected)).toEqual(value);
    expect(h.selection.mock.calls).toEqual([[changed]]);
  });

  it("discards an outstanding scan when the selected exchange reports revocation", async () => {
    const h = fixture();
    const field = pendingRead();
    h.field.mockImplementationOnce(field.read);
    const backend = h.backend();
    const reading = backend.use(await choose(backend));
    await field.started;
    const scan = pendingRead();
    h.scan.mockImplementationOnce(scan.read);
    const listing = h.backend().candidates(password);
    await scan.started;
    field.reject(new Error("revoked"));
    expect(await reading).toEqual(blocked);
    scan.resolve({
      kind: "catalog",
      revision: changed,
      catalog: { ...h.catalog, snapshotId: changed.snapshotId },
    });
    expect(await listing).toEqual(blocked);
    expect((await choose(backend)).id).toBe(itemId);
    expect(h.scan.mock.calls.at(-1)?.[0]).toBeNull();
  });

  it.each(["close", "change", "unchanged"] as const)(
    "checks an outstanding field on %s",
    async (event) => {
      const h = fixture();
      const pending = pendingRead();
      h.field.mockImplementationOnce(pending.read);
      const backend = h.backend();
      const reading = backend.use(await choose(backend));
      await pending.started;
      if (event === "close") h.session.close();
      else if (event === "unchanged") expect((await choose(h.backend())).id).toBe(itemId);
      else {
        h.change([]);
        expect(await h.backend().candidates(password)).toEqual(empty);
      }
      pending.resolve(value);
      expect(await reading).toEqual(event === "unchanged" ? value : blocked);
      expect(h.field.mock.calls[0]?.[4]?.aborted).toBe(event !== "unchanged");
    },
  );
});

// Resolve the final current() call directly so the interruption runs after
// recheck has succeeded but before its caller publishes or sends anything.
describe("managed release across promise continuations", () => {
  function pauseAt(read: number) {
    const h = fixture();
    const pending = pendingRead<typeof h.context>();
    let reads = 0;
    const current = () => (++reads === read ? pending.read() : Promise.resolve(h.context));
    const backend = h.session.backend({ current });
    return { ...h, backend, pending };
  }

  it.each(["candidates", "field", "assertion"] as const)(
    "does not publish %s after close",
    async (phase) => {
      const h = pauseAt(phase === "candidates" ? 2 : 5);
      const result =
        phase === "candidates"
          ? h.backend.candidates(password)
          : h.backend.use(await choose(h.backend, phase === "field" ? password : assertion));
      await h.pending.started;
      h.pending.resolve(h.context);
      queueMicrotask(() => h.session.close());
      expect(await result).toEqual(blocked);
    },
  );

  it("does not send a field request after cancellation at the pre-send check", async () => {
    const h = pauseAt(4);
    const abort = new AbortController();
    const result = h.backend.use(await choose(h.backend), abort.signal);
    await h.pending.started;
    h.pending.resolve(h.context);
    queueMicrotask(() => abort.abort());
    expect(await result).toEqual(blocked);
    expect(h.field).not.toHaveBeenCalled();
  });

  it.each(["close", "new search"] as const)(
    "stops a login field on %s between use and fill",
    async (event) => {
      const h = pauseAt(5);
      const result = h.backend.loginField(fill());
      await h.pending.started;
      h.pending.resolve(h.context);
      let replacement: ReturnType<Backend["candidates"]> | undefined;
      queueMicrotask(() =>
        queueMicrotask(() => {
          if (event === "close") h.session.close();
          else replacement = h.backend.candidates(password);
        }),
      );
      expect(await result).toBeUndefined();
      if (event === "new search") expect((await replacement)?.kind).toBe("ready");
    },
  );
});

describe("concurrent checks of the same managed revision", () => {
  it.each([
    ["older failure", false],
    ["older failure", true],
    ["older change", false],
    ["older change", true],
    ["newer confirmation", false],
  ] as const)(
    "handles %s arriving first with the older caller cancelled = %s",
    async (first, cancelled) => {
      const h = fixture();
      await choose(h.backend());
      const a = pendingRead();
      const b = pendingRead();
      h.scan.mockImplementationOnce(a.read).mockImplementationOnce(b.read);
      const controller = new AbortController();
      const prior = h.backend().candidates(password, controller.signal);
      await a.started;
      const recent = h.backend().candidates(password);
      await b.started;
      if (cancelled) controller.abort();
      const confirmed = { kind: "unchanged", revision };
      if (first !== "newer confirmation") {
        if (first === "older failure") a.reject(new Error("revoked"));
        else
          a.resolve({
            kind: "catalog",
            revision: changed,
            catalog: { ...h.catalog, snapshotId: changed.snapshotId },
          });
        expect(await prior).toEqual(blocked);
        b.resolve(confirmed);
        expect(await recent).toEqual(blocked);
      } else {
        b.resolve(confirmed);
        expect((await recent).kind).toBe("ready");
        a.reject(new Error("late failure"));
        expect(await prior).toEqual(blocked);
      }
      expect((await choose(h.backend())).id).toBe(itemId);
      expect(h.scan.mock.calls.at(-1)?.[0]).toEqual(
        first === "newer confirmation" ? revision : null,
      );
    },
  );

  it("keeps a confirmed revision despite a late failure of an earlier selection", async () => {
    const h = fixture();
    const backend = h.backend();
    const field = pendingRead();
    h.field.mockImplementationOnce(field.read);
    const reading = backend.use(await choose(backend));
    await field.started;
    const next = h.backend();
    const choice = await choose(next);
    field.reject(new Error("late failure"));
    expect(await reading).toEqual(blocked);
    expect(await next.use(choice)).toEqual(value);
    expect(h.scan.mock.calls.at(-1)?.[0]).toEqual(revision);
    expect(h.transfer).toHaveBeenCalledTimes(1);
  });

  it("does not let local cancellation mask a rejected selection", async () => {
    const h = fixture();
    const backend = h.backend();
    const controller = new AbortController();
    const field = pendingRead();
    h.field.mockImplementationOnce(field.read);
    const reading = backend.use(await choose(backend), controller.signal);
    await field.started;
    controller.abort();
    field.reject(new Error("revoked"));
    expect(await reading).toEqual(blocked);
    expect((await choose(backend)).id).toBe(itemId);
    expect(h.scan.mock.calls.at(-1)?.[0]).toBeNull();
  });

  it.each(["field", "assertion"] as const)(
    "stops %s requests when selection closes the session",
    async (kind) => {
      const h = fixture();
      const backend = h.backend();
      const choice = await choose(backend, kind === "field" ? password : assertion);
      h.selection.mockImplementationOnce(() => {
        h.session.close();
        return { field: h.field, usernames: h.usernames, assertion: h.sign };
      });
      expect(await backend.use(choice)).toEqual(blocked);
      expect(h.field).not.toHaveBeenCalled();
      expect(h.sign).not.toHaveBeenCalled();
    },
  );
});
