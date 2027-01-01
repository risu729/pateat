import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultSettings, type LoginAttemptMetadata } from "@pateat/contracts";
import type { AdmitContext } from "./admit-context";
import type { Runtime } from "./state";
import type { LiveDocument } from "./types";
import type { PickedAccount } from "./session-schemas";
import * as recordPolicy from "./admit-record-policy";

const calls = vi.hoisted(() => ({
  recordFor: vi.fn<() => LoginAttemptMetadata | undefined>(),
  heldElsewhere: vi.fn<() => boolean>(() => false),
  forget: vi.fn(async () => undefined),
  keep: vi.fn(async () => undefined),
  quietly: vi.fn(),
  saveSession: vi.fn(async () => undefined),
  reportAttempt: vi.fn(),
  addAskFill: vi.fn(),
  confirmRecipeOn: vi.fn<() => Promise<object | undefined>>(async () => undefined),
  startsFor: vi.fn(async () => []),
  confirmPage: vi.fn(() => undefined),
  admitRecipe: vi.fn(async () => ({ ok: true })),
}));
vi.mock("./hold", () => ({ recordFor: calls.recordFor, heldElsewhere: calls.heldElsewhere }));
vi.mock("./session-store", () => ({
  forget: calls.forget,
  keep: calls.keep,
  quietly: calls.quietly,
}));
vi.mock("./attempt", () => ({
  saveSession: calls.saveSession,
  reportAttempt: calls.reportAttempt,
}));
vi.mock("./relogin", () => ({ addAskFill: calls.addAskFill }));
vi.mock("./generation-scope", () => ({
  confirmRecipeOn: calls.confirmRecipeOn,
  startsFor: calls.startsFor,
}));
vi.mock("./markers", () => ({ confirmPage: calls.confirmPage }));
vi.mock("./admit-recipe", () => ({ admitRecipe: calls.admitRecipe }));
vi.mock("./constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./constants")>()),
  probeMode: true,
}));

import { admitRecord } from "./admit-record";

const origin = "https://login.example.com";
const now = 4_000_000;

function record(overrides: Partial<LoginAttemptMetadata> = {}): LoginAttemptMetadata {
  return {
    version: 1,
    id: "attempt",
    recipeId: "recipe",
    recipeRevision: 1,
    policyRevision: 1,
    account: { origin, connectionId: "connection", itemId: "item" },
    route: "password",
    variant: 0,
    facts: { password: true, totp: false, passkey: false, discoverablePasskey: false },
    handlers: [],
    document: { origin, tabId: 1, frameId: 0, documentId: "earlier" },
    state: "authenticated",
    outcome: "authenticated",
    stepIndex: 0,
    stepCount: 1,
    submissions: 1,
    maxSubmissions: 1,
    retries: 0,
    maxRetries: 2,
    usedOperationIds: [],
    changedAt: now - 300_000,
    timing: { since: now - 600_000, serviceMs: 0, networkMs: 0, personMs: 0, pageMs: 0 },
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function harness(entry = record()) {
  const document = { origin, tabId: 1, frameId: 0, documentId: "current" };
  const live = {
    document,
    token: "token",
    url: origin + "/signin",
    path: "/signin",
  } as LiveDocument;
  const documents = new Map([["current-key", live]]);
  const picked = new Map<number, PickedAccount>();
  const rt = {
    confirmFill: {
      loaded: Promise.resolve(),
      healthy: true,
      proofs: [],
      claims: [],
      work: new Map(),
      picks: new Map(),
      queue: Promise.resolve(),
    },
    settings: {
      handle: vi.fn(async () => ({
        version: 1,
        ok: true,
        snapshot: { version: 1, revision: 1, settings: createDefaultSettings() },
        catalog: { connections: [] },
      })),
    },
    documents,
    picked,
    manualStarts: new Map(),
    switchStates: new Map(),
    persisted: new Map(),
    attempts: new Map(),
    sentCodes: new Map(),
    firstCodes: new Map(),
    rejectedAsks: new Set(),
    birthDates: { submitted: new Map() },
    identityPresses: new Map(),
    choicePresses: new Map(),
    stoppedAsks: new Set(),
    restarts: new Set(),
    askFills: new Set(),
    vars: { origin: "https://probe.example" },
    recipes: { withdrawn: vi.fn(async () => false) },
  };
  const ctx = {
    document,
    live,
    key: "current-key",
    paused: false,
    start: undefined as { path: string } | undefined,
    refuse: vi.fn(async (reason: string) => ({ ok: false, reason })),
    notStarted: vi.fn(),
    recorded: undefined,
    askKey: "",
  };
  calls.recordFor.mockReturnValue(entry);
  const run = () => admitRecord(rt as unknown as Runtime, ctx as unknown as AdmitContext);
  return { rt, ctx, entry, run };
}

beforeEach(() => {
  vi.resetAllMocks();
  calls.heldElsewhere.mockReturnValue(false);
  calls.forget.mockResolvedValue(undefined);
  calls.keep.mockResolvedValue(undefined);
  calls.saveSession.mockResolvedValue(undefined);
  calls.confirmRecipeOn.mockResolvedValue(undefined);
  calls.startsFor.mockResolvedValue([]);
  calls.confirmPage.mockReturnValue(undefined);
  calls.admitRecipe.mockResolvedValue({ ok: true });
  vi.spyOn(Date, "now").mockReturnValue(now);
});
afterEach(() => vi.restoreAllMocks());

describe("record admission after an awaited confirmation", () => {
  it("does not re-evaluate the finished predicate once its confirmation read began", async () => {
    const h = harness();
    const answer = deferred<object | undefined>();
    calls.confirmRecipeOn.mockReturnValue(answer.promise);
    const result = h.run();
    await vi.waitFor(() => expect(calls.confirmRecipeOn).toHaveBeenCalledTimes(1));
    h.entry.state = "ready";
    h.entry.outcome = undefined;
    answer.resolve(undefined);
    expect(await result).toEqual({ ok: false, reason: "logged-in", starts: [] });
    expect(calls.admitRecipe).not.toHaveBeenCalled();
    expect(calls.forget).not.toHaveBeenCalled();
  });

  it("does not re-evaluate a submitted record's expired hold after confirmation began", async () => {
    const h = harness(record({ state: "blocked", outcome: "timeout" }));
    const answer = deferred<object | undefined>();
    calls.confirmRecipeOn.mockReturnValue(answer.promise);
    const result = h.run();
    await vi.waitFor(() => expect(calls.confirmRecipeOn).toHaveBeenCalledTimes(1));
    h.entry.changedAt = now;
    answer.resolve(undefined);
    expect(await result).toEqual({ ok: false, reason: "login-stopped", starts: [] });
    expect(h.rt.recipes.withdrawn).toHaveBeenCalledOnce();
    expect(calls.admitRecipe).not.toHaveBeenCalled();
  });

  it("keeps a finished login when the recorded document changes during confirmation", async () => {
    const h = harness(record({ state: "blocked", outcome: "wrong-account" }));
    const answer = deferred<object | undefined>();
    calls.confirmRecipeOn.mockReturnValue(answer.promise);
    const result = h.run();
    await vi.waitFor(() => expect(calls.confirmRecipeOn).toHaveBeenCalledOnce());
    h.entry.document.documentId = "current";
    answer.resolve(undefined);
    expect(await result).toEqual({ ok: false, reason: "logged-in", starts: [] });
    expect(calls.forget).not.toHaveBeenCalled();
    expect(h.rt.rejectedAsks.size).toBe(0);
  });

  it.each(["finished", "submitted"] as const)(
    "reads the current first-step snapshot after %s confirmation",
    async (kind) => {
      const h = harness(
        kind === "finished" ? record() : record({ state: "blocked", outcome: "timeout" }),
      );
      const answer = deferred<object | undefined>();
      calls.confirmRecipeOn.mockReturnValue(answer.promise);
      const result = h.run();
      await vi.waitFor(() => expect(calls.confirmRecipeOn).toHaveBeenCalledOnce());
      h.ctx.start = { path: "/signin" };
      answer.resolve(undefined);
      expect(await result).toEqual({ ok: true });
      expect(calls.forget).toHaveBeenCalledOnce();
      expect(calls.admitRecipe).toHaveBeenCalledOnce();
      expect(h.rt.recipes.withdrawn).not.toHaveBeenCalled();
      expect(h.rt.stoppedAsks.size).toBe(kind === "submitted" ? 1 : 0);
    },
  );

  it("reads a fresh first-step snapshot after a deferred withdrawal answer", async () => {
    const h = harness(record({ state: "blocked", outcome: "timeout" }));
    const answer = deferred<boolean>();
    h.rt.recipes.withdrawn.mockReturnValue(answer.promise);
    const result = h.run();
    await vi.waitFor(() => expect(h.rt.recipes.withdrawn).toHaveBeenCalledOnce());
    h.ctx.start = { path: "/signin" };
    answer.resolve(false);
    expect(await result).toEqual({ ok: true });
    expect(h.rt.stoppedAsks.size).toBe(1);
    expect(calls.forget).toHaveBeenCalledOnce();
  });

  it("rebuilds the page and picked snapshot after the awaited watch write", async () => {
    const h = harness(
      record({
        state: "watching",
        outcome: "challenge",
        watch: { since: now - 600_000, documentId: "watch-page", pages: 0 },
      }),
    );
    const kept = deferred<undefined>();
    calls.keep.mockReturnValue(kept.promise);
    const seen = vi.spyOn(recordPolicy, "nextRecordStep");
    const result = h.run();
    await vi.waitFor(() => expect(calls.keep).toHaveBeenCalledOnce());
    h.ctx.start = { path: "/signin" };
    h.rt.picked.set(1, {
      tabId: 1,
      origin,
      documentId: "current",
      attemptId: "new-pick",
      connectionId: "connection",
      itemId: "item",
      makeDefault: false,
      waitedMs: 0,
    });
    kept.resolve(undefined);
    expect(await result).toEqual({ ok: true });
    const afterWrite = seen.mock.calls.filter((call) => call[2].phase === "pause");
    expect(afterWrite).toHaveLength(1);
    expect(afterWrite[0]![1]).toMatchObject({ showsFirstStep: true, pickedAttemptId: "new-pick" });
    expect(calls.admitRecipe).toHaveBeenCalledOnce();
  });
});

describe("a login whose watch ran out on the page that stopped it (ADR 0027, 2026-12-25)", () => {
  const lapsed = () =>
    record({
      state: "blocked",
      outcome: "challenge",
      lapsedWatch: { since: now - 900_000, pages: 1, next: "current" },
    });

  it("is watched again once the tab goes on from that page", async () => {
    const h = harness(lapsed());
    expect(await h.run()).toEqual({ ok: true });
    expect(calls.keep).toHaveBeenCalledOnce();
    expect(h.ctx.recorded).toMatchObject({
      state: "watching",
      outcome: "challenge",
      watch: { since: now, documentId: "earlier", pages: 1, last: true },
    });
    expect(calls.admitRecipe).toHaveBeenCalledOnce();
  });

  it("stays stopped while another tab's login holds the site", async () => {
    calls.heldElsewhere.mockReturnValue(true);
    const h = harness(lapsed());
    expect(await h.run()).toEqual({ ok: false, reason: "login-stopped", starts: [] });
    expect(calls.keep).not.toHaveBeenCalled();
  });

  it("releases the tab once its recipe was withdrawn", async () => {
    const h = harness(lapsed());
    h.rt.recipes.withdrawn.mockResolvedValue(true);
    expect(await h.run()).toEqual({ ok: true });
    expect(calls.keep).not.toHaveBeenCalled();
    expect(calls.forget).toHaveBeenCalledOnce();
  });

  it.each(["withdrawal", "write"] as const)("stops for a page gone during the %s", async (at) => {
    const h = harness(lapsed());
    const gone = async () => void h.rt.documents.delete(h.ctx.key);
    if (at === "write") calls.keep.mockImplementation(gone as never);
    else h.rt.recipes.withdrawn.mockImplementation((async () => (await gone(), false)) as never);
    expect(await h.run()).toEqual({ ok: false, reason: "stale-document" });
    expect(calls.admitRecipe).not.toHaveBeenCalled();
  });

  it("refuses the page when the renewed watch cannot be stored", async () => {
    const h = harness(lapsed());
    calls.keep.mockRejectedValue(new Error("storage-failed"));
    expect(await h.run()).toEqual({ ok: false, reason: "storage-unavailable" });
    expect(calls.admitRecipe).not.toHaveBeenCalled();
  });
});

describe("a released login that never proved it signed in (ADR 0092, 2026-12-20)", () => {
  it.each([
    ["authenticated", record(), false],
    ["left-origin", record({ state: "blocked", outcome: "left-origin" }), true],
    ["interrupted", record({ state: "blocked", outcome: "interrupted" }), true],
  ] as const)("marks a re-login after %s", async (_, entry, unconfirmed) => {
    const h = harness(entry);
    h.ctx.start = { path: "/signin" };
    expect(await h.run()).toEqual({ ok: true });
    expect(calls.forget).toHaveBeenCalledOnce();
    expect((h.ctx as { unconfirmed?: true }).unconfirmed === true).toBe(unconfirmed);
  });
});

describe("stale-document guards around skipped reads", () => {
  it.each(["top-url", "submitted-top-url"] as const)(
    "still checks the document after skipped confirmation: %s",
    async (variant) => {
      const h = harness(
        variant === "submitted-top-url"
          ? record({ state: "blocked", outcome: "timeout" })
          : record(),
      );
      h.ctx.live.topUrl = origin;
      const decide = recordPolicy.nextRecordStep;
      vi.spyOn(recordPolicy, "nextRecordStep").mockImplementation((...args) => {
        const step = decide(...args);
        if (
          (args[2].phase === "finished" || args[2].phase === "submitted") &&
          step.kind === "read-confirm"
        ) {
          expect(step.read).toBe(false);
          h.rt.documents.delete(h.ctx.key);
        }
        return step;
      });
      expect(await h.run()).toEqual({ ok: false, reason: "stale-document" });
      expect(calls.confirmRecipeOn).not.toHaveBeenCalled();
      expect(calls.forget).not.toHaveBeenCalled();
      expect(calls.saveSession).not.toHaveBeenCalled();
      expect(calls.admitRecipe).not.toHaveBeenCalled();
    },
  );

  it.each(["first-step", "confirmed", "probe"] as const)(
    "still checks the document after skipped withdrawal: %s",
    async (variant) => {
      const h = harness(record({ state: "blocked", outcome: "timeout" }));
      if (variant === "first-step") h.ctx.start = { path: "/signin" };
      if (variant === "confirmed") calls.confirmRecipeOn.mockResolvedValue({});
      if (variant === "probe") h.rt.vars.origin = origin;
      const decide = recordPolicy.nextRecordStep;
      vi.spyOn(recordPolicy, "nextRecordStep").mockImplementation((...args) => {
        const step = decide(...args);
        if (args[2].phase === "submitted-confirmed") {
          expect(step).toMatchObject({ kind: "read-withdrawn", read: false });
          h.rt.documents.delete(h.ctx.key);
        }
        return step;
      });
      expect(await h.run()).toEqual({ ok: false, reason: "stale-document" });
      expect(h.rt.recipes.withdrawn).not.toHaveBeenCalled();
      expect(calls.forget).not.toHaveBeenCalled();
      expect(calls.saveSession).not.toHaveBeenCalled();
      expect(calls.admitRecipe).not.toHaveBeenCalled();
    },
  );

  it("stops after an awaited confirmation when a newer document replaced the caller", async () => {
    const h = harness();
    const answer = deferred<object | undefined>();
    calls.confirmRecipeOn.mockReturnValue(answer.promise);
    const result = h.run();
    await vi.waitFor(() => expect(calls.confirmRecipeOn).toHaveBeenCalledOnce());
    h.rt.documents.delete(h.ctx.key);
    answer.resolve(undefined);
    expect(await result).toEqual({ ok: false, reason: "stale-document" });
    expect(calls.startsFor).not.toHaveBeenCalled();
    expect(calls.forget).not.toHaveBeenCalled();
    expect(calls.admitRecipe).not.toHaveBeenCalled();
  });

  it("stops after an awaited withdrawal when a newer document replaced the caller", async () => {
    const h = harness(record({ state: "blocked", outcome: "timeout" }));
    const answer = deferred<boolean>();
    h.rt.recipes.withdrawn.mockReturnValue(answer.promise);
    const result = h.run();
    await vi.waitFor(() => expect(h.rt.recipes.withdrawn).toHaveBeenCalledOnce());
    h.rt.documents.delete(h.ctx.key);
    answer.resolve(true);
    expect(await result).toEqual({ ok: false, reason: "stale-document" });
    expect(calls.startsFor).not.toHaveBeenCalled();
    expect(calls.forget).not.toHaveBeenCalled();
    expect(calls.saveSession).not.toHaveBeenCalled();
    expect(calls.admitRecipe).not.toHaveBeenCalled();
  });
});

describe("a login that ended at a challenge starts again once (ADR 0027, 2026-12-19)", () => {
  const challenge = (overrides: Partial<LoginAttemptMetadata> = {}) =>
    record({ state: "blocked", outcome: "challenge", ...overrides });
  const key = `1 ${origin}`;

  it("stores the restart mark before letting the login go, not an ask", async () => {
    const h = harness(challenge());
    h.ctx.start = { path: "/signin" };
    calls.forget.mockImplementation(async () => {
      expect(h.rt.restarts.has(key)).toBe(true);
      expect(calls.saveSession).toHaveBeenCalledOnce();
    });
    expect(await h.run()).toEqual({ ok: true });
    expect([...h.rt.restarts]).toEqual([key]);
    expect(h.rt.stoppedAsks.size).toBe(0);
    expect(calls.admitRecipe).toHaveBeenCalledOnce();
  });

  it("keeps the mark when a newer page replaced the one that let the login go", async () => {
    const h = harness(challenge());
    h.ctx.start = { path: "/signin" };
    calls.forget.mockImplementation(async () => {
      h.rt.documents.delete(h.ctx.key);
    });
    expect(await h.run()).toEqual({ ok: false, reason: "stale-document" });
    expect([...h.rt.restarts]).toEqual([key]);
    expect(calls.admitRecipe).not.toHaveBeenCalled();
  });

  it("drops the mark again when it could not be stored", async () => {
    const h = harness(challenge());
    h.ctx.start = { path: "/signin" };
    calls.saveSession.mockRejectedValue(new Error("quota"));
    expect(await h.run()).toEqual({ ok: false, reason: "storage-unavailable" });
    expect(h.rt.restarts.size).toBe(0);
    expect(calls.forget).not.toHaveBeenCalled();
  });

  it.each([false, true])("ends a watch the same way, picked: %s", async (picked) => {
    const h = harness(
      challenge({
        state: "watching",
        watch: { since: now - 60_000, documentId: "watch-page", pages: 0 },
      }),
    );
    h.ctx.start = { path: "/signin" };
    if (picked)
      h.rt.picked.set(1, {
        tabId: 1,
        origin,
        documentId: "earlier",
        attemptId: "attempt",
        connectionId: "connection",
        itemId: "item",
        makeDefault: false,
        waitedMs: 0,
      });
    expect(await h.run()).toEqual({ ok: true });
    expect([...h.rt.restarts]).toEqual(picked ? [] : [key]);
    expect([...h.rt.stoppedAsks]).toEqual(picked ? [key] : []);
    expect(calls.saveSession).toHaveBeenCalledOnce();
    expect(calls.reportAttempt).toHaveBeenCalledWith(
      h.rt,
      expect.objectContaining({ outcome: "challenge-abandoned" }),
      undefined,
    );
  });

  it.each(["blocked", "watching"] as const)(
    "starts again after a %s login whose account the page named",
    async (state) => {
      const h = harness(
        challenge({
          state,
          ...(state === "watching"
            ? { watch: { since: now - 60_000, documentId: "watch-page", pages: 0 } }
            : {}),
        }),
      );
      h.ctx.start = { path: "/signin" };
      h.rt.picked.set(1, {
        tabId: 1,
        origin,
        documentId: "earlier",
        attemptId: "attempt",
        connectionId: "connection",
        itemId: "item",
        makeDefault: false,
        waitedMs: 0,
        site: true,
      });
      expect(await h.run()).toEqual({ ok: true });
      // The new page is asked for its account anew.
      expect(h.rt.picked.size).toBe(0);
      expect([...h.rt.restarts]).toEqual([key]);
      expect(h.rt.stoppedAsks.size).toBe(0);
    },
  );

  it("keeps a picked account's pick when the ask could not be stored", async () => {
    const h = harness(challenge());
    h.ctx.start = { path: "/signin" };
    const pick = {
      tabId: 1,
      origin,
      documentId: "earlier",
      attemptId: "attempt",
      connectionId: "connection",
      itemId: "item",
      makeDefault: false,
      waitedMs: 0,
    };
    h.rt.picked.set(1, pick);
    calls.saveSession.mockRejectedValueOnce(new Error("quota"));
    expect(await h.run()).toEqual({ ok: false, reason: "storage-unavailable" });
    expect(h.rt.picked.get(1)).toBe(pick);
    expect(h.rt.stoppedAsks.size + h.rt.restarts.size).toBe(0);
    // The next page still asks, not starting again with the site's usual account.
    expect(await h.run()).toEqual({ ok: true });
    expect([...h.rt.stoppedAsks]).toEqual([key]);
    expect(h.rt.restarts.size).toBe(0);
  });

  it.each(["restarted", "picked", "switched", "fill-only", "frame"] as const)(
    "asks instead after a login that was %s",
    async (kind) => {
      const h = harness(
        challenge({
          ...(kind === "restarted" ? { restarted: true } : {}),
          ...(kind === "switched" ? { accountSwitched: true } : {}),
          ...(kind === "fill-only" ? { fillOnly: true } : {}),
          ...(kind === "frame"
            ? { document: { origin, tabId: 1, frameId: 3, documentId: "earlier" } }
            : {}),
        }),
      );
      h.ctx.start = { path: "/signin" };
      if (kind === "picked")
        h.rt.picked.set(1, {
          tabId: 1,
          origin,
          documentId: "earlier",
          attemptId: "attempt",
          connectionId: "connection",
          itemId: "item",
          makeDefault: false,
          waitedMs: 0,
        });
      await h.run();
      expect(h.rt.restarts.size).toBe(0);
      if (kind !== "fill-only" && kind !== "frame") expect([...h.rt.stoppedAsks]).toEqual([key]);
      if (kind === "picked") expect(h.rt.picked.size).toBe(0);
    },
  );
});
