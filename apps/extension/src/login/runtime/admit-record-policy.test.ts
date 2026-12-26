import { describe, expect, it } from "vitest";
import type { LoginAttemptMetadata } from "@pateat/contracts";
import { nextRecordStep, type RecordPage, type RecordPhase } from "./admit-record-policy";
import { RESULT_CORRECTION_MS } from "./constants";

const origin = "https://login.example.com";
const now = 4_000_000;
const phases: RecordPhase[] = [
  "fill-only",
  "watch",
  "abandon-watch",
  "pause",
  "finished",
  "finished-confirmed",
  "stopped",
  "lapsed",
  "submitted",
  "submitted-confirmed",
  "submitted-withdrawn",
  "done",
];

function record(overrides: Partial<LoginAttemptMetadata> = {}): LoginAttemptMetadata {
  return {
    version: 1,
    id: "attempt",
    recipeId: "recipe",
    recipeRevision: 1,
    policyRevision: 1,
    account: { origin, connectionId: "connection", itemId: "item" },
    route: "password",
    facts: { password: true, totp: false, passkey: false, discoverablePasskey: false },
    handlers: [],
    document: { origin, tabId: 1, frameId: 0, documentId: "earlier" },
    state: "executing",
    stepIndex: 0,
    stepCount: 1,
    submissions: 1,
    maxSubmissions: 1,
    retries: 0,
    maxRetries: 2,
    usedOperationIds: [],
    changedAt: now - 300_000,
    timing: { since: now, serviceMs: 0, networkMs: 0, personMs: 0, pageMs: 0 },
    ...overrides,
  };
}

function page(overrides: Partial<RecordPage> = {}): RecordPage {
  return {
    frameId: 0,
    documentId: "current",
    showsFirstStep: true,
    hasTopUrl: false,
    paused: false,
    probe: false,
    pickedAttemptId: undefined,
    ...overrides,
  };
}

describe("ordered record phases", () => {
  it.each(phases)("finishes immediately with no record at %s", (phase) => {
    expect(nextRecordStep(undefined, page(), { phase }, now)).toEqual({ kind: "done" });
  });

  it("visits the ordinary phases once, skipping read phases that do not apply", () => {
    const entry = record();
    const input = page();
    const expected = [
      ["fill-only", { kind: "advance", next: "watch" }],
      ["watch", { kind: "advance", next: "abandon-watch" }],
      ["abandon-watch", { kind: "advance", next: "pause" }],
      ["pause", { kind: "advance", next: "finished" }],
      ["finished", { kind: "advance", next: "stopped" }],
      ["stopped", { kind: "advance", next: "lapsed" }],
      ["lapsed", { kind: "advance", next: "submitted" }],
      ["submitted", { kind: "advance", next: "done" }],
      ["done", { kind: "done" }],
    ] as const;
    for (const [phase, action] of expected)
      expect(nextRecordStep(entry, input, { phase }, now)).toEqual(action);
  });

  it.each([
    ["executing", false],
    ["watching", false],
    ["blocked", true],
    ["authenticated", true],
  ] as const)("forgets fill-only %s only after it ends", (state, forget) => {
    expect(
      nextRecordStep(record({ state, fillOnly: true }), page(), { phase: "fill-only" }, now),
    ).toEqual({ kind: forget ? "forget-fill-only" : "advance", next: "watch" });
    expect(nextRecordStep(record({ state }), page(), { phase: "fill-only" }, now)).toEqual({
      kind: "advance",
      next: "watch",
    });
  });

  it.each([
    [-1, "end-watch"],
    [0, "advance"],
    [599_999, "advance"],
    [600_000, "end-watch"],
  ] as const)("ends a watch at age %i, including clock rollback", (age, kind) => {
    const entry = record({
      state: "watching",
      watch: { since: now - age, documentId: "watch-page", pages: 0 },
    });
    expect(nextRecordStep(entry, page(), { phase: "watch" }, now)).toEqual({
      kind,
      next: "abandon-watch",
    });
  });

  it("uses the updated record after expiry before abandonment or a pause is considered", () => {
    const watched = record({
      state: "watching",
      watch: { since: now - 600_000, documentId: "watch-page", pages: 0 },
    });
    expect(nextRecordStep(watched, page({ paused: true }), { phase: "watch" }, now)).toEqual({
      kind: "end-watch",
      next: "abandon-watch",
    });
    const ended = record({ state: "blocked", outcome: "timeout", watch: undefined });
    expect(
      nextRecordStep(
        ended,
        page({ paused: true }),
        { phase: "abandon-watch", watchEnded: "watch-page" },
        now,
      ),
    ).toEqual({ kind: "advance", next: "pause" });
    expect(
      nextRecordStep(
        ended,
        page({ paused: true }),
        { phase: "pause", watchEnded: "watch-page" },
        now,
      ),
    ).toEqual({ kind: "advance", next: "finished" });
    expect(
      nextRecordStep(ended, page(), { phase: "submitted", watchEnded: "watch-page" }, now),
    ).toEqual({
      kind: "read-confirm",
      read: true,
      next: "submitted-confirmed",
    });
  });

  it.each([
    [0, true, "current", "abandon-watch"],
    [0, false, "current", "advance"],
    [1, true, "current", "advance"],
    [0, true, "watch-page", "advance"],
  ] as const)(
    "abandons only a new top document showing the first step: %j/%j/%s",
    (frameId, showsFirstStep, documentId, kind) => {
      const watched = record({
        state: "watching",
        watch: { since: now, documentId: "watch-page", pages: 0 },
      });
      expect(
        nextRecordStep(
          watched,
          page({ frameId, showsFirstStep, documentId }),
          { phase: "abandon-watch" },
          now,
        ),
      ).toEqual({ kind, next: "pause" });
    },
  );

  it.each([
    ["executing", true, undefined, false, "stop-paused"],
    ["executing", true, "other-attempt", false, "stop-paused"],
    ["executing", true, "attempt", false, "advance"],
    ["executing", false, undefined, false, "advance"],
    ["executing", true, undefined, true, "advance"],
    ["blocked", true, undefined, false, "advance"],
    ["authenticated", true, undefined, false, "advance"],
  ] as const)(
    "honors the paused-page exemption for the exact popup attempt: %j",
    (state, paused, pickedAttemptId, watched, kind) => {
      const entry = record({
        state,
        ...(watched ? { watch: { since: now, documentId: "earlier", pages: 0 } } : {}),
      });
      expect(
        nextRecordStep(entry, page({ paused, pickedAttemptId }), { phase: "pause" }, now),
      ).toEqual({ kind, next: "finished" });
    },
  );
});

describe("a completion its own document corrects (ADR 0029, amended 2026-11-03)", () => {
  const completed = (overrides: Partial<LoginAttemptMetadata> = {}) =>
    record({
      state: "authenticated",
      outcome: "authenticated",
      document: { origin, tabId: 1, frameId: 0, documentId: "current" },
      changedAt: now - 5_000,
      ...overrides,
    });
  const finished = (entry: LoginAttemptMetadata, overrides: Partial<RecordPage> = {}) =>
    nextRecordStep(entry, page(overrides), { phase: "finished" }, now);

  it("corrects when the completion's document shows the first step within the window", () => {
    expect(finished(completed())).toEqual({
      kind: "read-confirm",
      read: true,
      correctedHere: true,
      next: "finished-confirmed",
    });
    // A running login's record carries no time of its own; the stored one's counts.
    expect(
      finished(completed({ changedAt: undefined }), { recordedAt: now - 5_000 }),
    ).toMatchObject({ correctedHere: true });
    // A resumed login's record keeps the time of its run's start; the stored one's counts.
    expect(
      finished(completed({ changedAt: now - RESULT_CORRECTION_MS - 60_000 }), {
        recordedAt: now - 5_000,
      }),
    ).toMatchObject({ correctedHere: true });
    expect(
      nextRecordStep(
        completed(),
        page(),
        { phase: "finished-confirmed", confirm: false, correctedHere: true },
        now,
      ),
    ).toEqual({ kind: "release-finished", corrected: true, next: "stopped" });
  });

  it.each([
    [
      "another document",
      completed({ document: { origin, tabId: 1, frameId: 0, documentId: "earlier" } }),
      {},
    ],
    ["no first step", completed(), { showsFirstStep: false }],
    ["past the window", completed({ changedAt: now - RESULT_CORRECTION_MS }), {}],
    ["a clock set back", completed({ changedAt: now + 1 }), {}],
    ["no time known", completed({ changedAt: undefined }), {}],
    ["an account switch", completed(), { switching: true }],
    ["another pick", completed(), { picked: true, pickedAttemptId: undefined }],
    [
      "a failure",
      record({
        state: "blocked",
        outcome: "wrong-account",
        document: { origin, tabId: 1, frameId: 0, documentId: "current" },
        changedAt: now - 5_000,
      }),
      {},
    ],
  ] as const)("does not correct after %s", (_case, entry, overrides) => {
    expect(finished(entry, overrides)).not.toHaveProperty("correctedHere");
  });

  it("corrects the person's own pick of that login too", () => {
    expect(finished(completed(), { picked: true, pickedAttemptId: "attempt" })).toMatchObject({
      correctedHere: true,
    });
  });

  it("keeps watching a page generated as a verification while signed in", () => {
    expect(
      nextRecordStep(
        completed(),
        page(),
        { phase: "finished-confirmed", confirm: true, correctedHere: true },
        now,
      ),
    ).toEqual({ kind: "keep-watching", reason: "logged-in" });
  });
});

describe("a completion that a tab the login's tab opened proved (ADR 0022, amended 2026-12-26)", () => {
  const completed = record({
    state: "authenticated",
    outcome: "authenticated",
    openedTab: true,
    document: { origin, tabId: 1, frameId: 0, documentId: "current" },
    changedAt: now - 5_000,
  });
  const fate = (overrides: Partial<RecordPage> = {}) => {
    const finished = nextRecordStep(completed, page(overrides), { phase: "finished" }, now);
    expect(finished).not.toHaveProperty("correctedHere");
    return nextRecordStep(completed, page(overrides), { phase: "finished-confirmed" }, now);
  };
  const released = { kind: "release-finished", corrected: false, next: "stopped" };

  it("neither corrects it nor takes its own page's form for a logout", () => {
    const kept = { kind: "keep-watching", reason: "logged-in" };
    expect(fate()).toEqual(kept);
    expect(fate({ picked: true, pickedAttemptId: "attempt" })).toEqual(kept);
  });

  it.each([
    ["another document", { documentId: "next" }],
    ["another pick", { picked: true }],
    ["an account switch", { switching: true }],
  ])("logs in again on %s", (_case, overrides) => {
    expect(fate(overrides)).toEqual(released);
  });
});

describe("finished records precede stopped records", () => {
  it("handles wrong-account as finished before its overlapping stopped classification", () => {
    const entry = record({ state: "blocked", outcome: "wrong-account", submissions: 0 });
    expect(nextRecordStep(entry, page(), { phase: "finished" }, now)).toEqual({
      kind: "read-confirm",
      read: true,
      next: "finished-confirmed",
    });
    expect(nextRecordStep(entry, page(), { phase: "stopped" }, now)).toEqual({
      kind: "advance",
      next: "lapsed",
    });
  });

  it.each([
    [0, 0, "read-confirm"],
    [0, 1, "advance"],
    [1, 0, "advance"],
    [1, 1, "advance"],
  ] as const)(
    "requires both records and current pages to be top-level: %i/%i",
    (oldFrame, frameId, kind) => {
      const entry = record({
        state: "authenticated",
        document: { origin, tabId: 1, frameId: oldFrame, documentId: "earlier" },
      });
      const action = nextRecordStep(entry, page({ frameId }), { phase: "finished" }, now);
      expect(action.kind).toBe(kind);
      expect(action).toHaveProperty(
        "next",
        kind === "read-confirm" ? "finished-confirmed" : "stopped",
      );
    },
  );

  it.each([
    ["wrong-account", "current", false, true],
    ["wrong-account", "earlier", false, true],
    ["wrong-account", "current", true, false],
  ] as const)(
    "keeps confirmation explicit when it skips a read: %s/%s/%j",
    (outcome, documentId, hasTopUrl, read) => {
      const entry = record({
        state: "blocked",
        outcome,
        document: { origin, tabId: 1, frameId: 0, documentId },
      });
      expect(nextRecordStep(entry, page({ hasTopUrl }), { phase: "finished" }, now)).toEqual({
        kind: "read-confirm",
        read,
        next: "finished-confirmed",
      });
    },
  );

  it.each([
    [false, undefined, "keep-watching"],
    [false, false, "keep-watching"],
    [false, true, "keep-watching"],
    [true, undefined, "release-finished"],
    [true, false, "release-finished"],
    [true, true, "keep-watching"],
  ] as const)("uses latched confirmation: %j/%j", (showsFirstStep, confirm, kind) => {
    const action = nextRecordStep(
      record({ state: "authenticated" }),
      page({ showsFirstStep }),
      { phase: "finished-confirmed", confirm },
      now,
    );
    expect(action).toEqual(
      kind === "keep-watching"
        ? { kind, reason: "logged-in" }
        : { kind, corrected: false, next: "stopped" },
    );
  });

  it.each([
    ["policy-changed", 0, "earlier", "release-stopped"],
    ["policy-changed", 0, "current", "advance"],
    ["policy-changed", 1, "earlier", "advance"],
    ["wrong-account", 0, "earlier", "advance"],
    ["account-switched", 0, "earlier", "advance"],
    ["interrupted", 0, "earlier", "advance"],
  ] as const)(
    "releases only a non-submitting stopped login on a new document: %s/%i/%s",
    (outcome, submissions, documentId, kind) => {
      const entry = record({
        state: "blocked",
        outcome,
        submissions,
        document: { origin, tabId: 1, frameId: 0, documentId },
      });
      expect(nextRecordStep(entry, page(), { phase: "stopped" }, now)).toEqual({
        kind,
        next: "lapsed",
      });
    },
  );
});

describe("submitted records and asynchronous inputs", () => {
  it.each([
    [-1, "read-confirm"],
    [0, "advance"],
    [299_999, "advance"],
    [300_000, "read-confirm"],
  ] as const)(
    "does not refresh an expired hold or one from a future clock at age %i",
    (age, kind) => {
      const entry = record({ state: "blocked", outcome: "timeout", changedAt: now - age });
      const action = nextRecordStep(entry, page(), { phase: "submitted" }, now);
      expect(action.kind).toBe(kind);
      expect(action).toHaveProperty(
        "next",
        kind === "read-confirm" ? "submitted-confirmed" : "done",
      );
    },
  );

  it.each([
    ["timeout", 1, 0, 0, "read-confirm"],
    ["timeout", 0, 0, 0, "advance"],
    ["timeout", 1, 1, 0, "advance"],
    ["timeout", 1, 0, 1, "advance"],
    ["account-switched", 1, 0, 0, "advance"],
    ["wrong-account", 1, 0, 0, "advance"],
    ["left-origin", 1, 0, 0, "advance"],
  ] as const)(
    "keeps frame, finished-login and account-switch exclusions: %s/%i/%i/%i",
    (outcome, submissions, oldFrame, frameId, kind) => {
      const entry = record({
        state: "blocked",
        outcome,
        submissions,
        document: { origin, tabId: 1, frameId: oldFrame, documentId: "earlier" },
      });
      expect(nextRecordStep(entry, page({ frameId }), { phase: "submitted" }, now).kind).toBe(kind);
    },
  );

  it.each([
    [undefined, "advance"],
    ["current", "advance"],
    ["watch-page", "read-confirm"],
  ] as const)(
    "uses the old watch document latch on the original login document: %j",
    (watchEnded, kind) => {
      const entry = record({
        state: "blocked",
        outcome: "timeout",
        document: { origin, tabId: 1, frameId: 0, documentId: "current" },
      });
      expect(nextRecordStep(entry, page(), { phase: "submitted", watchEnded }, now).kind).toBe(
        kind,
      );
    },
  );

  it("keeps skipped submitted confirmation as an explicit stale-check boundary", () => {
    const entry = record({ state: "blocked", outcome: "timeout" });
    expect(nextRecordStep(entry, page({ hasTopUrl: true }), { phase: "submitted" }, now)).toEqual({
      kind: "read-confirm",
      read: false,
      next: "submitted-confirmed",
    });
  });

  it.each([
    [false, undefined, false, true],
    [false, false, false, true],
    [false, true, false, false],
    [true, undefined, false, false],
    [true, false, false, false],
    [true, true, false, false],
    [false, undefined, true, false],
    [false, false, true, false],
    [false, true, true, false],
    [true, undefined, true, false],
    [true, false, true, false],
    [true, true, true, false],
  ] as const)(
    "reads withdrawn only when the page has no first step, confirmation or probe: %j/%j/%j",
    (showsFirstStep, confirm, probe, read) => {
      expect(
        nextRecordStep(
          record(),
          page({ showsFirstStep, probe }),
          { phase: "submitted-confirmed", confirm },
          now,
        ),
      ).toEqual({ kind: "read-withdrawn", read, next: "submitted-withdrawn" });
    },
  );

  it.each([
    [false, undefined, undefined, "keep-watching"],
    [false, false, false, "keep-watching"],
    [false, true, false, "keep-watching"],
    [true, undefined, false, "ask-after-stop"],
    [true, false, false, "ask-after-stop"],
    [true, true, false, "keep-watching"],
    [false, undefined, true, "ask-after-stop"],
    [false, true, true, "ask-after-stop"],
    [true, false, true, "ask-after-stop"],
  ] as const)(
    "latches withdrawn and confirmation answers before keeping or releasing: %j/%j/%j",
    (showsFirstStep, confirm, withdrawn, kind) => {
      const action = nextRecordStep(
        record(),
        page({ showsFirstStep }),
        { phase: "submitted-withdrawn", confirm, withdrawn },
        now,
      );
      expect(action).toEqual(
        kind === "keep-watching" ? { kind, reason: "login-stopped" } : { kind, next: "done" },
      );
    },
  );

  // The page that stopped the login was still open when its watch ran out (ADR 0027
  // amendment of 2026-12-25).
  const lapsed = (since: number, overrides: Partial<LoginAttemptMetadata> = {}) =>
    record({
      state: "blocked",
      outcome: "challenge",
      lapsedWatch: { since, pages: 1, next: "current" },
      ...overrides,
    });
  const later = page({ showsFirstStep: false });
  const hour = 60 * 60_000;
  it.each([
    ["just after it ran out", lapsed(now - 600_000), later, true],
    [
      "a result settled as unknown",
      lapsed(now - 600_000, { outcome: "unknown-submit" }),
      later,
      true,
    ],
    ["just within an hour", lapsed(now - hour + 1), later, true],
    ["an hour after it began", lapsed(now - hour), later, false],
    ["a clock set back", lapsed(now + 1), later, false],
    ["no watch that ran out so", lapsed(now, { lapsedWatch: undefined }), later, false],
    ["nothing submitted", lapsed(now, { submissions: 0 }), later, false],
    ["a failure shown", lapsed(now, { failureShown: true }), later, false],
    ["the page it stopped on", lapsed(now), { ...later, documentId: "earlier" }, false],
    ["a page after the tab's next one", lapsed(now), { ...later, documentId: "later" }, false],
    ["a frame of the tab", lapsed(now), { ...later, frameId: 1 }, false],
    ["the first step showing", lapsed(now), page(), false],
    ["a paused site", lapsed(now), { ...later, paused: true }, false],
    ["an account switch", lapsed(now), { ...later, switching: true }, false],
    ["another account picked", lapsed(now), { ...later, picked: true }, false],
    ["its own pick", lapsed(now), { ...later, picked: true, pickedAttemptId: "attempt" }, true],
  ] as const)("watches a login again or not: %s", (_name, entry, input, renews) => {
    expect(nextRecordStep(entry, input, { phase: "lapsed" }, now)).toEqual({
      kind: renews ? "renew-watch" : "advance",
      next: "submitted",
    });
  });

  it("does not mutate record, page or latched inputs in any phase", () => {
    const entry = record({ state: "blocked", outcome: "timeout" });
    const input = Object.freeze(page());
    const before = structuredClone(entry);
    Object.freeze(entry);
    for (const phase of phases) {
      const seen = Object.freeze({
        phase,
        confirm: false,
        withdrawn: true,
        watchEnded: "watch-page",
      });
      nextRecordStep(entry, input, seen, now);
      expect(seen).toEqual({ phase, confirm: false, withdrawn: true, watchEnded: "watch-page" });
    }
    expect(entry).toEqual(before);
    expect(input).toEqual(page());
  });
});
