import { afterEach, describe, expect, it, vi } from "vitest";
import {
  VAULT_CHECK_INTERVAL_MS,
  VAULT_CHECK_WAIT_MS,
  VAULT_DEFER_LIMIT_MS,
  VAULT_DEFERRED_RETRY_MS,
  VAULT_DRAIN_RETRY_MS,
  VAULT_DRAIN_WAIT_MS,
  VAULT_IDLE_WAIT_MS,
  VAULT_MISS_RETRY_MS,
  VAULT_MISS_WINDOW_MS,
  VAULT_RATE_LIMIT_MS,
  createVaultAutoSync,
  createVaultSyncRecords,
  type VaultApplyHold,
  type VaultSyncResult,
} from "./auto-sync";

function harness(options: { ids?: string[]; online?: boolean } = {}) {
  let clock = 1_800_000_000_000;
  let stored: unknown;
  let login = false;
  const records = createVaultSyncRecords({
    read: async () => structuredClone(stored),
    write: async (record) => {
      stored = structuredClone(record);
    },
  });
  const run = vi.fn<(id: string, hold: VaultApplyHold) => Promise<VaultSyncResult>>(
    async () => "unchanged",
  );
  const report = vi.fn();
  const auto = createVaultAutoSync({
    records,
    connections: async () => [...(options.ids ?? ["a"])],
    run,
    report,
    loginActive: async () => login,
    online: () => options.online ?? true,
    nowMs: () => clock,
  });
  return {
    auto,
    run,
    report,
    records,
    stored: () => stored as { connections: Record<string, Record<string, unknown>> } | undefined,
    setStored: (value: unknown) => {
      stored = value;
    },
    setLogin: (value: boolean) => {
      login = value;
    },
    advance: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
    settle: async () => {
      await auto.running();
    },
  };
}

afterEach(() => vi.useRealTimers());

/** A run that takes the replacement hold and applies a new snapshot, as a sync does. */
async function applied(_id: string, hold: VaultApplyHold): Promise<VaultSyncResult> {
  const release = await hold.take();
  release?.();
  return release ? "synced" : "deferred";
}

describe("vault check schedule", () => {
  it("checks each connection at most once per interval and records the outcome", async () => {
    const h = harness({ ids: ["a", "b"] });
    h.auto.refreshIfStale();
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.run.mock.calls.map(([id]) => id)).toEqual(["a", "b"]);
    expect(h.stored()?.connections["a"]).toEqual({
      checkedAt: h.now(),
      unchangedAt: h.now(),
      outcome: "unchanged",
    });
    h.advance(VAULT_CHECK_INTERVAL_MS - 1);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.run).toHaveBeenCalledTimes(2);
    h.advance(1);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.run).toHaveBeenCalledTimes(4);
  });
  it("reports each outcome with the stored one before it, which outlives the worker", async () => {
    const h = harness();
    h.run.mockResolvedValue("reauthentication-required");
    h.auto.refreshIfStale();
    await h.settle();
    h.advance(VAULT_CHECK_INTERVAL_MS);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.report.mock.calls.map(([event]) => event)).toEqual([
      { connectionId: "a", outcome: "reauthentication-required", previous: undefined },
      {
        connectionId: "a",
        outcome: "reauthentication-required",
        previous: "reauthentication-required",
      },
    ]);
  });
  it("sends nothing while the browser reports offline", async () => {
    const h = harness({ online: false });
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.run).not.toHaveBeenCalled();
  });
  it("treats a check time in the future as due and keeps the revision", async () => {
    const h = harness();
    h.setStored({
      version: 1,
      connections: { a: { checkedAt: h.now() + 3_600_000, revisionMs: 5 } },
    });
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.run).toHaveBeenCalledTimes(1);
    expect(h.stored()?.connections["a"]?.["revisionMs"]).toBe(5);
  });
  it("waits after a 429 and retries a deferred check sooner", async () => {
    const h = harness();
    h.run.mockResolvedValueOnce("rate-limited");
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.stored()?.connections["a"]?.["retryAt"]).toBe(h.now() + VAULT_RATE_LIMIT_MS);
    h.advance(VAULT_RATE_LIMIT_MS - 1);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.run).toHaveBeenCalledTimes(1);
    h.advance(1);
    h.run.mockResolvedValueOnce("deferred");
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.stored()?.connections["a"]).toMatchObject({
      outcome: "deferred",
      deferredSince: h.now(),
    });
    expect(h.stored()?.connections["a"]?.["retryAt"]).toBeUndefined();
    h.advance(VAULT_DEFERRED_RETRY_MS);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.run).toHaveBeenCalledTimes(3);
    expect(h.stored()?.connections["a"]?.["deferredSince"]).toBeUndefined();
  });
  it("stops after a deleted account until a full sync records a revision", async () => {
    const h = harness();
    h.run.mockResolvedValueOnce("account-deleted");
    h.auto.refreshIfStale();
    await h.settle();
    h.advance(VAULT_RATE_LIMIT_MS);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.run).toHaveBeenCalledTimes(1);
    await h.records.setRevision("a", 7);
    expect(h.stored()?.connections["a"]).toEqual({ checkedAt: expect.any(Number), revisionMs: 7 });
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.run).toHaveBeenCalledTimes(2);
  });
  it("an unreadable record reads as empty", async () => {
    const h = harness();
    h.setStored({ version: 2 });
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.run).toHaveBeenCalledTimes(1);
  });
  it("a thrown check counts as failed and does not stop the next connection", async () => {
    const h = harness({ ids: ["a", "b"] });
    h.run.mockRejectedValueOnce(new Error("synthetic"));
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.stored()?.connections["a"]?.["outcome"]).toBe("failed");
    expect(h.run).toHaveBeenCalledTimes(2);
    expect(h.report).toHaveBeenCalledWith({
      connectionId: "a",
      outcome: "failed",
      cause: "exception",
      previous: undefined,
    });
    expect(JSON.stringify(h.report.mock.calls)).not.toContain("synthetic");
  });
  it("stores a decryption failure's check and item, and reports them", async () => {
    const h = harness();
    const failure = {
      outcome: "failed" as const,
      cause: "crypto-failed",
      check: "attachment",
      item: "00000000-0000-4000-8000-000000000002",
      revised: 1_762_720_517_000,
    };
    h.run.mockResolvedValue(failure);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.report).toHaveBeenCalledWith({ connectionId: "a", ...failure, previous: undefined });
    expect(h.stored()?.connections["a"]).toEqual({
      checkedAt: h.now(),
      outcome: "failed",
      failure: { at: h.now(), cause: "crypto-failed", check: "attachment", item: failure.item },
    });
    h.advance(VAULT_CHECK_INTERVAL_MS);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.report).toHaveBeenLastCalledWith({
      connectionId: "a",
      ...failure,
      previous: "failed",
      previousFailure: { cause: "crypto-failed", check: "attachment", item: failure.item },
    });
  });
  it("reports a failure code and HTTP status, and the stored one of the check before", async () => {
    const h = harness();
    h.run.mockResolvedValue({ outcome: "failed", cause: "http-error", status: 503 });
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.report).toHaveBeenCalledWith({
      connectionId: "a",
      outcome: "failed",
      cause: "http-error",
      status: 503,
      previous: undefined,
    });
    expect(h.stored()?.connections["a"]).toEqual({
      checkedAt: h.now(),
      outcome: "failed",
      failure: { at: h.now(), cause: "http-error", status: 503 },
    });
    h.advance(VAULT_CHECK_INTERVAL_MS);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.run).toHaveBeenCalledTimes(2);
    expect(h.report).toHaveBeenLastCalledWith({
      connectionId: "a",
      outcome: "failed",
      cause: "http-error",
      status: 503,
      previous: "failed",
      previousFailure: { cause: "http-error", status: 503 },
    });
    // A sync that applied forgets the failure, so the next failed check warns again.
    await h.records.setRevision("a", 7);
    expect(h.stored()?.connections["a"]?.["failure"]).toBeUndefined();
    h.advance(VAULT_CHECK_INTERVAL_MS);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.report).toHaveBeenLastCalledWith({
      connectionId: "a",
      outcome: "failed",
      cause: "http-error",
      status: 503,
      previous: "failed",
    });
    // A check that does not fail forgets the failure.
    h.run.mockResolvedValue("unchanged");
    h.advance(VAULT_CHECK_INTERVAL_MS);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.stored()?.connections["a"]?.["failure"]).toBeUndefined();
  });
});

describe("vault replacement hold", () => {
  it("is refused while a login is active, until the deferral limit", async () => {
    const h = harness();
    h.setLogin(true);
    let hold!: VaultApplyHold;
    h.run.mockImplementation(async (_id, value) => {
      hold = value;
      return (await value.take()) ? "synced" : "deferred";
    });
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.report).toHaveBeenLastCalledWith({
      connectionId: "a",
      outcome: "deferred",
      blockedBy: "login",
      deferredMs: 0,
      overLimit: false,
      changed: true,
      previous: undefined,
    });
    expect(await hold.ready()).toBe(false);
    expect(h.stored()?.connections["a"]?.["outcome"]).toBe("deferred");
    h.advance(VAULT_DEFER_LIMIT_MS);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.stored()?.connections["a"]?.["outcome"]).toBe("synced");
  });
  it("records an unchanged time only when that check answers, and keeps it after a failed one", async () => {
    const h = harness();
    h.auto.refreshIfStale();
    await h.settle();
    const confirmed = h.now();
    h.advance(VAULT_CHECK_INTERVAL_MS);
    let finish!: (result: VaultSyncResult) => void;
    h.run.mockImplementationOnce(
      () =>
        new Promise<VaultSyncResult>((resolve) => {
          finish = resolve;
        }),
    );
    h.auto.refreshIfStale();
    await vi.waitFor(() => expect(h.run).toHaveBeenCalledTimes(2));
    // A check in flight, or one cut off, has its check time but confirms nothing yet.
    expect(h.stored()?.connections["a"]).toMatchObject({
      checkedAt: h.now(),
      unchangedAt: confirmed,
    });
    finish({ outcome: "failed", cause: "network" });
    await h.settle();
    expect(h.stored()?.connections["a"]).toMatchObject({
      outcome: "failed",
      unchangedAt: confirmed,
    });
  });
  it("is refused while a page has entered, and blocks pages while held", async () => {
    vi.useFakeTimers();
    const h = harness();
    const release = await h.auto.enter(false);
    let hold!: VaultApplyHold;
    h.run.mockImplementationOnce(async (_id, value) => {
      hold = value;
      return "unchanged";
    });
    h.auto.refreshIfStale();
    await vi.waitFor(() => expect(h.run).toHaveBeenCalled());
    await h.settle();
    const refused = hold.take();
    await vi.advanceTimersByTimeAsync(VAULT_IDLE_WAIT_MS);
    expect(await refused).toBeUndefined();
    release();
    const done = await hold.take();
    expect(done).toBeTypeOf("function");
    let entered = false;
    const page = h.auto.enter(false).then((leave) => {
      entered = true;
      return leave;
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(entered).toBe(false);
    done!();
    (await page)();
    expect(entered).toBe(true);
  });
  it("waits briefly for a page being handled before replacing", async () => {
    vi.useFakeTimers();
    const h = harness();
    const release = await h.auto.enter(false);
    let hold!: VaultApplyHold;
    h.run.mockImplementationOnce(async (_id, value) => {
      hold = value;
      return "unchanged";
    });
    h.auto.refreshIfStale();
    await vi.waitFor(() => expect(h.run).toHaveBeenCalled());
    await h.settle();
    const taking = hold.take();
    await vi.advanceTimersByTimeAsync(VAULT_IDLE_WAIT_MS - 1);
    release();
    const done = await taking;
    expect(done).toBeTypeOf("function");
    done!();
  });
  it("a starting login waits for a running check at most briefly", async () => {
    vi.useFakeTimers();
    const h = harness();
    let finish!: () => void;
    h.run.mockImplementationOnce(
      () =>
        new Promise<VaultSyncResult>((resolve) => {
          finish = () => resolve("unchanged");
        }),
    );
    h.auto.refreshIfStale();
    await vi.waitFor(() => expect(h.run).toHaveBeenCalled());
    let entered = false;
    void h.auto.enter(true).then(() => {
      entered = true;
      return undefined;
    });
    await vi.advanceTimersByTimeAsync(VAULT_CHECK_WAIT_MS - 1);
    expect(entered).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(entered).toBe(true);
    finish();
  });
});

describe("why a sync waits (#1819)", () => {
  it("names a page that still holds the vault after the idle wait", async () => {
    vi.useFakeTimers();
    const h = harness();
    const leave = await h.auto.enter(false);
    h.run.mockImplementation(applied);
    h.auto.refreshIfStale();
    await vi.waitFor(() => expect(h.run).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(VAULT_IDLE_WAIT_MS);
    await h.settle();
    expect(h.report).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: "deferred", blockedBy: "pages", overLimit: false }),
    );
    leave();
  });
  it("names another replacement that is still applying", async () => {
    const h = harness({ ids: ["a", "b"] });
    let release: (() => void) | undefined;
    h.run.mockImplementationOnce(async (_id, hold) => {
      release = await hold.take();
      return "synced";
    });
    h.run.mockImplementationOnce(applied);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.report).toHaveBeenLastCalledWith(
      expect.objectContaining({ connectionId: "b", outcome: "deferred", blockedBy: "replacing" }),
    );
    release?.();
  });
  it("keeps the deferral clock through a brief skip", async () => {
    const h = harness();
    // A skip with no deferral running has no change waiting.
    h.run.mockResolvedValueOnce({ outcome: "skipped", reason: "busy" });
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.report).toHaveBeenLastCalledWith({
      connectionId: "a",
      outcome: "skipped",
      reason: "busy",
      previous: undefined,
    });
    h.setLogin(true);
    h.run.mockImplementation(applied);
    h.advance(VAULT_CHECK_INTERVAL_MS);
    h.auto.refreshIfStale();
    await h.settle();
    const since = h.now();
    expect(h.stored()?.connections["a"]).toMatchObject({
      outcome: "deferred",
      deferredSince: since,
    });
    h.advance(VAULT_DEFERRED_RETRY_MS);
    h.run.mockResolvedValueOnce({ outcome: "skipped", reason: "refresh-claimed" });
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.stored()?.connections["a"]).toMatchObject({
      outcome: "skipped",
      deferredSince: since,
    });
    expect(h.report).toHaveBeenLastCalledWith({
      connectionId: "a",
      outcome: "skipped",
      reason: "refresh-claimed",
      pending: true,
      changed: true,
      previous: "deferred",
    });
    // The same reason again is no change.
    h.advance(VAULT_CHECK_INTERVAL_MS);
    h.run.mockResolvedValueOnce({ outcome: "skipped", reason: "refresh-claimed" });
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.report).toHaveBeenLastCalledWith({
      connectionId: "a",
      outcome: "skipped",
      reason: "refresh-claimed",
      pending: true,
      previous: "skipped",
    });
    // The limit counts from the first deferral, so the login no longer holds the sync.
    h.advance(VAULT_CHECK_INTERVAL_MS);
    expect(h.now() - since).toBeGreaterThanOrEqual(VAULT_DEFER_LIMIT_MS);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.run).toHaveBeenCalledTimes(5);
    expect(h.stored()?.connections["a"]?.["outcome"]).toBe("synced");
    expect(h.stored()?.connections["a"]?.["deferredSince"]).toBeUndefined();
  });
  it.each([
    ["a locked vault", { outcome: "skipped", reason: "locked" }],
    ["a failure", { outcome: "failed", cause: "network" }],
  ] as const)("starts the deferral clock again after %s", async (_name, ended) => {
    const h = harness();
    h.setLogin(true);
    h.run.mockImplementation(applied);
    h.auto.refreshIfStale();
    await h.settle();
    h.advance(VAULT_DEFERRED_RETRY_MS);
    h.run.mockResolvedValueOnce(ended);
    h.auto.refreshIfStale();
    await h.settle();
    // A change still waits, but a locked vault or a failure may last hours.
    expect(h.report).toHaveBeenLastCalledWith(
      ended.outcome === "skipped"
        ? { connectionId: "a", ...ended, pending: true, changed: true, previous: "deferred" }
        : { connectionId: "a", ...ended, previous: "deferred" },
    );
    expect(h.stored()?.connections["a"]?.["deferredSince"]).toBeUndefined();
    // Past the limit counted from the first deferral, the login still holds a new run.
    h.advance(VAULT_DEFER_LIMIT_MS);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.report).toHaveBeenLastCalledWith(
      expect.objectContaining({
        outcome: "deferred",
        blockedBy: "login",
        deferredMs: 0,
        overLimit: false,
        changed: true,
        previous: ended.outcome,
      }),
    );
    expect(h.stored()?.connections["a"]?.["deferredSince"]).toBe(h.now());
  });
  it("reports whether the hold found the run past the limit when it refused", async () => {
    const h = harness();
    let release: (() => void) | undefined;
    h.run.mockImplementationOnce(async (_id, hold) => {
      release = await hold.take();
      return "synced";
    });
    h.auto.refreshIfStale();
    await h.settle();
    h.run.mockImplementation(applied);
    h.advance(VAULT_CHECK_INTERVAL_MS);
    h.auto.refreshIfStale();
    await h.settle();
    // Refused just before the limit; the check ends just after it.
    h.advance(VAULT_DEFER_LIMIT_MS - 1);
    h.run.mockImplementationOnce(async (id, hold) => {
      const result = await applied(id, hold);
      h.advance(2);
      return result;
    });
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.report).toHaveBeenLastCalledWith(
      expect.objectContaining({
        blockedBy: "replacing",
        deferredMs: VAULT_DEFER_LIMIT_MS + 1,
        overLimit: false,
      }),
    );
    h.advance(VAULT_DEFERRED_RETRY_MS);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.report).toHaveBeenLastCalledWith(
      expect.objectContaining({ blockedBy: "replacing", overLimit: true, changed: true }),
    );
    release?.();
  });
  it("marks nothing changed when the same deferral and skip alternate", async () => {
    const h = harness();
    h.setLogin(true);
    const changes = () =>
      h.report.mock.calls.map(([event]) => [event.outcome, event.reason, event.changed]);
    // Within the limit: a skip is due a minute later, a deferred check ten seconds later.
    for (const step of ["deferred", "busy", "deferred", "busy"] as const) {
      h.run.mockImplementationOnce(
        step === "deferred" ? applied : async () => ({ outcome: "skipped", reason: step }),
      );
      h.auto.refreshIfStale();
      // oxlint-disable-next-line no-await-in-loop -- one check after another
      await h.settle();
      h.advance(step === "deferred" ? VAULT_DEFERRED_RETRY_MS : VAULT_CHECK_INTERVAL_MS);
    }
    expect(changes()).toEqual([
      ["deferred", undefined, true],
      ["skipped", "busy", true],
      ["deferred", undefined, undefined],
      ["skipped", "busy", undefined],
    ]);
  });
  it("marks a deferral changed when its blocker or the limit changes, not on a repeat", async () => {
    vi.useFakeTimers();
    const h = harness();
    h.setLogin(true);
    h.run.mockImplementation(applied);
    const deferrals = () =>
      h.report.mock.calls.map(([event]) => [
        event.blockedBy,
        event.deferredMs,
        event.overLimit,
        event.changed,
      ]);
    h.auto.refreshIfStale();
    await h.settle();
    h.advance(VAULT_DEFERRED_RETRY_MS);
    h.auto.refreshIfStale();
    await h.settle();
    const leave = await h.auto.enter(false);
    for (const wait of [VAULT_DEFERRED_RETRY_MS, VAULT_DEFER_LIMIT_MS, VAULT_DEFERRED_RETRY_MS]) {
      h.advance(wait);
      const calls = h.run.mock.calls.length;
      h.auto.refreshIfStale();
      // oxlint-disable-next-line no-await-in-loop -- one check after another
      await vi.waitFor(() => expect(h.run).toHaveBeenCalledTimes(calls + 1));
      // Past the limit the check also waits for the page through the drain.
      // oxlint-disable-next-line no-await-in-loop -- one check after another
      await vi.advanceTimersByTimeAsync(VAULT_IDLE_WAIT_MS + VAULT_DRAIN_WAIT_MS);
      // oxlint-disable-next-line no-await-in-loop -- one check after another
      await h.settle();
    }
    leave();
    const limit = VAULT_DEFER_LIMIT_MS + 2 * VAULT_DEFERRED_RETRY_MS;
    expect(deferrals()).toEqual([
      ["login", 0, false, true],
      ["login", VAULT_DEFERRED_RETRY_MS, false, undefined],
      ["pages", 2 * VAULT_DEFERRED_RETRY_MS, false, true],
      ["pages", limit, true, true],
      ["pages", limit + VAULT_DEFERRED_RETRY_MS, true, undefined],
    ]);
    // A check that ends otherwise forgets the last deferral.
    h.advance(VAULT_DEFERRED_RETRY_MS);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.report.mock.calls.at(-1)?.[0].outcome).toBe("synced");
    h.setLogin(true);
    h.advance(VAULT_CHECK_INTERVAL_MS);
    h.auto.refreshIfStale();
    await h.settle();
    expect(deferrals().at(-1)).toEqual(["login", 0, false, true]);
  });
});

describe("pages past the deferral limit (#1819)", () => {
  /** Waits for the run to be called `count` times without moving fake time, as `vi.waitFor` would. */
  async function runs(h: ReturnType<typeof harness>, count: number) {
    for (let turn = 0; turn < 100 && h.run.mock.calls.length < count; turn += 1)
      // oxlint-disable-next-line no-await-in-loop -- lets the check's own promises run
      await vi.advanceTimersByTimeAsync(0);
    expect(h.run).toHaveBeenCalledTimes(count);
  }
  /** A run deferred for a login, then a page that holds the vault once past the limit. */
  async function pastTheLimit() {
    vi.useFakeTimers();
    const h = harness();
    h.setLogin(true);
    h.run.mockImplementation(applied);
    h.auto.refreshIfStale();
    await h.settle();
    expect(h.stored()?.connections["a"]?.["outcome"]).toBe("deferred");
    h.advance(VAULT_DEFER_LIMIT_MS);
    const leave = await h.auto.enter(false);
    h.auto.refreshIfStale();
    await runs(h, 2);
    // The idle wait runs out with the page inside; the drain begins.
    await vi.advanceTimersByTimeAsync(VAULT_IDLE_WAIT_MS);
    let entered = false;
    const page = h.auto.enter(false).then((next) => {
      entered = true;
      return next;
    });
    await vi.advanceTimersByTimeAsync(VAULT_DRAIN_WAIT_MS - 1);
    // No new page enters while the drain waits for the one inside.
    expect(entered).toBe(false);
    return { h, leave, page, entered: () => entered };
  }
  it("keeps new pages out and replaces once the page inside leaves", async () => {
    const { h, leave, page, entered } = await pastTheLimit();
    // A page inside that found no item hears of the snapshot applied after it asked.
    const missed = h.auto.checkAfterMiss();
    leave();
    await h.settle();
    expect(h.stored()?.connections["a"]?.["outcome"]).toBe("synced");
    expect(await missed).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(entered()).toBe(true);
    (await page)();
  });
  it("lets the pages in again and defers when a page still holds the vault", async () => {
    const { h, leave, page, entered } = await pastTheLimit();
    h.advance(VAULT_IDLE_WAIT_MS + VAULT_DRAIN_WAIT_MS);
    await vi.advanceTimersByTimeAsync(1);
    await h.settle();
    expect(h.report).toHaveBeenLastCalledWith(
      expect.objectContaining({
        outcome: "deferred",
        blockedBy: "pages",
        overLimit: true,
        // The page waiting at the gate had not entered; the one inside held it this long.
        holders: 1,
        heldMs: VAULT_IDLE_WAIT_MS + VAULT_DRAIN_WAIT_MS,
      }),
    );
    (await page)();
    expect(entered()).toBe(true);
    leave();
  });
  it("after a drain in vain, defers for pages without fetching until a minute passed", async () => {
    const { h, leave, page } = await pastTheLimit();
    await vi.advanceTimersByTimeAsync(1);
    await h.settle();
    (await page)();
    const readies: boolean[] = [];
    h.run.mockImplementation(async (id, hold) => {
      readies.push(await hold.ready());
      return applied(id, hold);
    });
    h.advance(VAULT_DEFERRED_RETRY_MS);
    h.auto.refreshIfStale();
    await runs(h, 3);
    await vi.advanceTimersByTimeAsync(VAULT_IDLE_WAIT_MS);
    // No drain: a new page enters at once.
    const next = await h.auto.enter(false);
    next();
    await vi.advanceTimersByTimeAsync(VAULT_IDLE_WAIT_MS);
    await h.settle();
    expect(readies).toEqual([false]);
    expect(h.report).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: "deferred", blockedBy: "pages", overLimit: true }),
    );
    // A minute after the drain failed, the vault is fetched and the drain tried again.
    h.advance(VAULT_DRAIN_RETRY_MS);
    h.auto.refreshIfStale();
    await runs(h, 4);
    await vi.advanceTimersByTimeAsync(VAULT_IDLE_WAIT_MS);
    leave();
    await h.settle();
    expect(readies).toEqual([false, true]);
    expect(h.stored()?.connections["a"]?.["outcome"]).toBe("synced");
  });
  it("still defers for pages before the limit", async () => {
    vi.useFakeTimers();
    const h = harness();
    let ready: boolean | undefined;
    h.run.mockImplementation(async (_id, hold) => {
      ready = await hold.ready();
      return "deferred";
    });
    const leave = await h.auto.enter(false);
    h.auto.refreshIfStale();
    await runs(h, 1);
    await vi.advanceTimersByTimeAsync(VAULT_IDLE_WAIT_MS);
    await h.settle();
    expect(ready).toBe(false);
    expect(h.report).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: "deferred", blockedBy: "pages", overLimit: false }),
    );
    leave();
  });
  it("fetches the vault past the limit though a page holds it", async () => {
    vi.useFakeTimers();
    const h = harness();
    let ready: boolean | undefined;
    h.run.mockImplementation(async (_id, hold) => {
      ready = await hold.ready();
      return "deferred";
    });
    h.setLogin(true);
    h.auto.refreshIfStale();
    await h.settle();
    expect(ready).toBe(false);
    h.advance(VAULT_DEFER_LIMIT_MS);
    const leave = await h.auto.enter(false);
    h.auto.refreshIfStale();
    await runs(h, 2);
    await vi.advanceTimersByTimeAsync(VAULT_IDLE_WAIT_MS);
    await h.settle();
    expect(ready).toBe(true);
    leave();
  });
});

describe("vault check after a page finds no matching item", () => {
  /** Settles every pass, including one that a miss asked for during another. */
  async function settleAll(h: ReturnType<typeof harness>) {
    for (let pass = h.auto.running(); pass; pass = h.auto.running())
      // oxlint-disable-next-line no-await-in-loop -- one pass after another
      await pass;
  }
  it("checks again after ten seconds while a regular check still waits a minute", async () => {
    vi.useFakeTimers();
    const h = harness();
    h.auto.refreshIfStale();
    await settleAll(h);
    h.advance(VAULT_MISS_RETRY_MS - 1);
    void h.auto.checkAfterMiss();
    await settleAll(h);
    expect(h.run).toHaveBeenCalledTimes(1);
    h.advance(1);
    h.auto.refreshIfStale();
    await settleAll(h);
    expect(h.run).toHaveBeenCalledTimes(1);
    void h.auto.checkAfterMiss();
    await settleAll(h);
    expect(h.run).toHaveBeenCalledTimes(2);
    // The miss check moved the stored check time, which the regular limit counts from.
    h.advance(VAULT_CHECK_INTERVAL_MS - 1);
    h.auto.refreshIfStale();
    await settleAll(h);
    expect(h.run).toHaveBeenCalledTimes(2);
  });
  it("runs once more when a miss is asked for during a running check", async () => {
    vi.useFakeTimers();
    const h = harness();
    let finish!: () => void;
    h.run.mockImplementationOnce(
      () =>
        new Promise<VaultSyncResult>((resolve) => {
          finish = () => resolve("unchanged");
        }),
    );
    h.auto.refreshIfStale();
    await vi.waitFor(() => expect(h.run).toHaveBeenCalledTimes(1));
    h.advance(VAULT_MISS_RETRY_MS);
    h.run.mockImplementationOnce(applied);
    const synced = h.auto.checkAfterMiss();
    void h.auto.checkAfterMiss();
    expect(h.run).toHaveBeenCalledTimes(1);
    finish();
    await settleAll(h);
    // The running check counted from its own start; one follow-up checks after ten seconds.
    expect(h.run).toHaveBeenCalledTimes(2);
    expect(await synced).toBe(true);
  });
  it("answers true only when a check applies a new snapshot within ten seconds", async () => {
    vi.useFakeTimers();
    const h = harness();
    h.run.mockImplementationOnce(applied);
    expect(await h.auto.checkAfterMiss()).toBe(true);
    for (const outcome of [
      "unchanged",
      "deferred",
      { outcome: "failed", cause: "network" },
      { outcome: "skipped", reason: "busy" },
      "reauthentication-required",
    ] as const) {
      h.advance(VAULT_MISS_RETRY_MS);
      h.run.mockResolvedValueOnce(outcome);
      let answered: boolean | undefined;
      void h.auto.checkAfterMiss().then((value) => {
        answered = value;
        return undefined;
      });
      // oxlint-disable-next-line no-await-in-loop -- one outcome after another
      await settleAll(h);
      // oxlint-disable-next-line no-await-in-loop -- one outcome after another
      await vi.advanceTimersByTimeAsync(VAULT_MISS_WINDOW_MS - 1);
      expect(answered).toBeUndefined();
      // oxlint-disable-next-line no-await-in-loop -- one outcome after another
      await vi.advanceTimersByTimeAsync(1);
      expect(answered).toBe(false);
    }
  });
  it("answers false when the snapshot is applied only after ten seconds", async () => {
    vi.useFakeTimers();
    const h = harness();
    let finish!: () => void;
    h.run.mockImplementationOnce(
      () =>
        new Promise<VaultSyncResult>((resolve) => {
          finish = () => resolve("synced");
        }),
    );
    const synced = h.auto.checkAfterMiss();
    await vi.advanceTimersByTimeAsync(VAULT_MISS_WINDOW_MS);
    expect(await synced).toBe(false);
    finish();
    await settleAll(h);
    expect(h.stored()?.connections["a"]?.["outcome"]).toBe("synced");
  });
  it("is answered by a regular check that applies a new snapshot after the miss", async () => {
    vi.useFakeTimers();
    const h = harness();
    let proceed!: () => void;
    const gate = new Promise<void>((resolve) => {
      proceed = resolve;
    });
    h.run.mockImplementationOnce(async (id, hold) => {
      await gate;
      return applied(id, hold);
    });
    h.auto.refreshIfStale();
    await vi.waitFor(() => expect(h.run).toHaveBeenCalledTimes(1));
    // Asked while the regular check is still fetching; its replacement comes after.
    const synced = h.auto.checkAfterMiss();
    proceed();
    await settleAll(h);
    expect(await synced).toBe(true);
  });
  it("is not answered by a snapshot applied before the miss was asked", async () => {
    vi.useFakeTimers();
    const h = harness();
    let finish!: () => void;
    const recorded = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let missed: Promise<boolean> | undefined;
    h.run.mockImplementationOnce(async (_id, hold) => {
      const release = await hold.take();
      release?.();
      // A page plans with the new snapshot, still finds nothing and asks.
      missed = h.auto.checkAfterMiss();
      finish();
      return "synced";
    });
    h.auto.refreshIfStale();
    await recorded;
    await settleAll(h);
    await vi.advanceTimersByTimeAsync(VAULT_MISS_WINDOW_MS);
    expect(await missed).toBe(false);
  });
  it.each<[string, (h: ReturnType<typeof harness>) => void]>([
    [
      "after a 429",
      (h) =>
        h.setStored({
          version: 1,
          connections: {
            a: { checkedAt: h.now() - 60_000, outcome: "rate-limited", retryAt: h.now() + 60_000 },
          },
        }),
    ],
    [
      "for a deleted account",
      (h) =>
        h.setStored({
          version: 1,
          connections: { a: { checkedAt: h.now() - 60_000, outcome: "account-deleted" } },
        }),
    ],
  ])("sends nothing %s and answers false", async (_name, setup) => {
    vi.useFakeTimers();
    const h = harness();
    setup(h);
    const synced = h.auto.checkAfterMiss();
    await settleAll(h);
    await vi.advanceTimersByTimeAsync(VAULT_MISS_WINDOW_MS);
    expect(await synced).toBe(false);
    expect(h.run).not.toHaveBeenCalled();
  });
  it("sends nothing while offline and answers false", async () => {
    vi.useFakeTimers();
    const h = harness({ online: false });
    const synced = h.auto.checkAfterMiss();
    await settleAll(h);
    await vi.advanceTimersByTimeAsync(VAULT_MISS_WINDOW_MS);
    expect(await synced).toBe(false);
    expect(h.run).not.toHaveBeenCalled();
  });
  it("is not answered by a connection removed during its check", async () => {
    vi.useFakeTimers();
    const ids = ["a"];
    const h = harness({ ids });
    h.run.mockImplementationOnce(async (id, hold) => {
      ids.length = 0;
      return applied(id, hold);
    });
    const synced = h.auto.checkAfterMiss();
    await settleAll(h);
    await vi.advanceTimersByTimeAsync(VAULT_MISS_WINDOW_MS);
    expect(await synced).toBe(false);
    expect(h.stored()?.connections["a"]).toBeUndefined();
  });
});
