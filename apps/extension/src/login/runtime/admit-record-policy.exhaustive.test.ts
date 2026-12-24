import {
  loginAttemptStateSchema,
  loginOutcomeSchema,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
} from "@pateat/contracts";
import { describe, expect, it } from "vitest";
import {
  nextRecordStep,
  type RecordPage,
  type RecordPhase,
  type RecordSeen,
} from "./admit-record-policy";
import { HOLD_MS, RESULT_CORRECTION_MS, WATCH_MS } from "./constants";

// What becomes of a tab's recorded login when one of its pages announces itself, over every
// state and outcome the record can have and everything else the decision reads. The phases run
// in the order `admitRecord` runs them, so these check what the phases give together, against
// ADR 0021 D, 0022, 0027, 0029 and 0062; the table tests next to this file check each alone.

const origin = "https://login.example.com";
const now = 4_000_000;
const flags = [false, true];

/** Each state with the outcomes it can hold: only an ended login has one. */
type Ending = Pick<LoginAttemptMetadata, "state" | "outcome">;
const endings = loginAttemptStateSchema.options.flatMap((state): Ending[] =>
  state === "blocked"
    ? loginOutcomeSchema.options
        .filter((outcome) => outcome !== "authenticated")
        .map((outcome) => ({ state, outcome }))
    : state === "authenticated"
      ? [{ state, outcome: "authenticated" }]
      : [{ state, outcome: undefined }],
);
/** When the record last changed: within a correction, within its hold, and past both. */
const ages = [RESULT_CORRECTION_MS - 1, RESULT_CORRECTION_MS, HOLD_MS];
/** The tab's popup pick: none, one that started this login, or one for a later login. */
const picks = ["none", "own", "other"] as const;

type Case = {
  state: LoginAttemptMetadata["state"];
  outcome: LoginAttemptMetadata["outcome"];
  submissions: number;
  age: number;
  /** A watch in the page, in an earlier one, or run out there. */
  watch: "none" | "here" | "earlier" | "over";
  fillOnly: boolean;
  sameDocument: boolean;
  showsFirstStep: boolean;
  paused: boolean;
  pick: (typeof picks)[number];
  /** The page is one generated as a verification, whose recipe is read when asked for. */
  confirm: boolean;
  /** The login's recipe was withdrawn. */
  withdrawn: boolean;
};

const cases: Case[] = endings.flatMap(({ state, outcome }) =>
  [0, 1].flatMap((submissions) =>
    ages.flatMap((age) =>
      (state === "watching" ? (["here", "earlier", "over"] as const) : (["none"] as const)).flatMap(
        (watch) =>
          flags.flatMap((fillOnly) =>
            flags.flatMap((sameDocument) =>
              flags.flatMap((showsFirstStep) =>
                flags.flatMap((paused) =>
                  picks.flatMap((pick) =>
                    flags.flatMap((confirm) =>
                      flags.map((withdrawn) => ({
                        state,
                        outcome,
                        submissions,
                        age,
                        watch,
                        fillOnly,
                        sameDocument,
                        showsFirstStep,
                        paused,
                        pick,
                        confirm,
                        withdrawn,
                      })),
                    ),
                  ),
                ),
              ),
            ),
          ),
      ),
    ),
  ),
);

const recordOf = (o: Case): LoginAttemptMetadata => ({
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
  document: {
    origin,
    tabId: 1,
    frameId: 0,
    documentId: o.sameDocument ? "current" : "earlier",
  },
  state: o.state,
  ...(o.outcome ? { outcome: o.outcome } : {}),
  stepIndex: 0,
  stepCount: 1,
  submissions: o.submissions,
  maxSubmissions: 1,
  retries: 0,
  maxRetries: 2,
  usedOperationIds: [],
  changedAt: now - o.age,
  timing: { since: now, serviceMs: 0, networkMs: 0, personMs: 0, pageMs: 0 },
  ...(o.fillOnly ? { fillOnly: true as const } : {}),
  ...(o.watch === "none"
    ? {}
    : {
        watch: {
          since: o.watch === "over" ? now - WATCH_MS : now,
          documentId: o.watch === "here" ? "current" : "earlier",
          pages: 0,
        },
      }),
});

/**
 * What the page does with the record: `resume` it, keep watching for the first step after a
 * finished (`logged-in`) or stopped (`login-stopped`) login, or release it: to log in again as
 * on any visit (`log-in`), to ask for an account after the site refused it, after a completion
 * its own page corrected or after a stop (`ask-…`), or because it ended there (`end-…`).
 */
type Fate =
  | "resume"
  | "logged-in"
  | "login-stopped"
  | "log-in"
  | "ask-rejected"
  | "ask-corrected"
  | "ask-stopped"
  | "ask-watched"
  | "end-fill-only"
  | "end-paused";

/** The phases in `admitRecord`'s order, with its reads and its end of a watch that ran out. */
function fateOf(o: Case, frameId = 0): Fate {
  let recorded = recordOf(o);
  const page: RecordPage = {
    frameId,
    documentId: "current",
    showsFirstStep: o.showsFirstStep,
    hasTopUrl: frameId !== 0,
    paused: o.paused,
    probe: false,
    pickedAttemptId: o.pick === "own" ? "attempt" : undefined,
    picked: o.pick !== "none",
    recordedAt: now - o.age,
  };
  let phase: RecordPhase = "fill-only";
  let seen: Omit<RecordSeen, "phase"> = {};
  let watchEnded: string | undefined;
  for (;;) {
    if (phase === "submitted") seen = { watchEnded };
    const step = nextRecordStep(recorded, page, { phase, ...seen }, now);
    switch (step.kind) {
      case "advance":
        break;
      case "end-watch":
        watchEnded = recorded.watch?.documentId;
        recorded = transitionLoginAttempt(
          recorded,
          { type: "WATCH_ENDED" },
          recorded.watch!.since + WATCH_MS,
        );
        break;
      case "read-confirm":
        seen = {
          confirm: step.read && o.confirm,
          rejectedHere: step.rejectedHere,
          correctedHere: step.correctedHere,
        };
        break;
      case "read-withdrawn":
        seen = { ...seen, withdrawn: step.read && o.withdrawn };
        break;
      case "forget-fill-only":
        return "end-fill-only";
      case "abandon-watch":
        return "ask-watched";
      case "stop-paused":
        return "end-paused";
      case "keep-watching":
        return step.reason;
      case "release-finished":
        return step.corrected
          ? "ask-corrected"
          : recorded.outcome === "credential-rejected"
            ? "ask-rejected"
            : "log-in";
      case "release-stopped":
        return "log-in";
      case "ask-after-stop":
        return "ask-stopped";
      case "done":
        return "resume";
    }
    phase = step.next;
  }
}

const results = cases.map((o) => ({ o, fate: fateOf(o) }));
type Result = (typeof results)[number];
const broken = (rule: (entry: Result) => boolean) =>
  results.filter((entry) => !rule(entry)).slice(0, 5);
const ended = (o: Case) => o.state === "authenticated" || o.state === "blocked";
/** Ended with a result, or by the tab leaving the site (ADR 0022): a logout may follow. */
const finished = (o: Case) =>
  o.state === "authenticated" ||
  ["credential-rejected", "wrong-account", "left-origin", "interrupted"].includes(o.outcome ?? "");
/** Stops by Pateat itself with nothing in flight (ADR 0022), beside a cancel. */
const stops: Case["outcome"][] = [
  "policy-changed",
  "value-mismatch",
  "retry-limit",
  "account-not-listed",
];

describe("a tab's recorded login when a page announces itself, over every record", () => {
  it("walks every case and reaches every fate", () => {
    expect(results.length).toBeGreaterThan(20_000);
    expect([...new Set(results.map(({ fate }) => fate))].toSorted()).toEqual([
      "ask-corrected",
      "ask-rejected",
      "ask-stopped",
      "ask-watched",
      "end-fill-only",
      "end-paused",
      "log-in",
      "logged-in",
      "login-stopped",
      "resume",
    ]);
  });

  it("logs in again by itself only after a logout, or a stop that sent nothing (ADR 0022, 0062)", () => {
    expect(
      broken(({ o, fate }) => {
        if (fate !== "log-in") return true;
        return finished(o) ? o.showsFirstStep : o.submissions === 0 && !o.sameDocument;
      }),
    ).toEqual([]);
  });

  it("goes on with a login still running, unless its site is paused (ADR 0022, 0062)", () => {
    expect(
      broken(({ o, fate }) => {
        if (ended(o) || o.state === "watching") return true;
        return fate === (o.paused && o.pick !== "own" ? "end-paused" : "resume");
      }),
    ).toEqual([]);
  });

  it("forgets every ended login that only filled, and no other (ADR 0021 D)", () => {
    expect(
      broken(({ o, fate }) => (fate === "end-fill-only") === (o.fillOnly && ended(o))),
    ).toEqual([]);
  });

  it("ends a live watch only on a later page showing the first step (ADR 0027)", () => {
    expect(
      broken(({ o, fate }) => {
        if (o.watch !== "here" && o.watch !== "earlier") return true;
        return fate === (o.watch === "earlier" && o.showsFirstStep ? "ask-watched" : "resume");
      }),
    ).toEqual([]);
  });

  it("asks after a rejection, never logging in by itself (ADR 0062)", () => {
    expect(
      broken(({ o, fate }) => {
        if (o.outcome !== "credential-rejected" || o.fillOnly) return true;
        // The page the rejection was read in asks at once, on whichever path it is.
        const asks = o.sameDocument || (o.showsFirstStep && !o.confirm);
        return fate === (asks ? "ask-rejected" : "logged-in");
      }),
    ).toEqual([]);
  });

  it("reads a sign-in form in the completion's own page as a correction for 30 seconds (ADR 0029)", () => {
    expect(
      broken(({ o, fate }) => {
        if (o.state !== "authenticated" || o.fillOnly) return true;
        if (!o.showsFirstStep || o.confirm) return fate === "logged-in";
        const corrects = o.sameDocument && o.age < RESULT_CORRECTION_MS && o.pick !== "other";
        return fate === (corrects ? "ask-corrected" : "log-in");
      }),
    ).toEqual([]);
  });

  it("keeps a stop that may have submitted from logging in again (ADR 0021 D, 0022)", () => {
    expect(
      broken(({ o, fate }) => {
        if (o.state !== "blocked" || finished(o) || o.fillOnly) return true;
        // The document it stopped in, and an account switch's, always resume it.
        if (o.sameDocument || o.outcome === "account-switched") return fate === "resume";
        const byPateat =
          stops.includes(o.outcome!) || (o.outcome === "cancelled" && o.submissions === 0);
        if (o.submissions === 0) return fate === (byPateat ? "log-in" : "resume");
        // While it holds the site, a later page resumes it; then the tab asks once the first
        // step shows or its recipe is gone, and watches for that until then.
        if (!byPateat && o.age < HOLD_MS) return fate === "resume";
        const asks = !o.confirm && (o.showsFirstStep || o.withdrawn);
        return fate === (asks ? "ask-stopped" : "login-stopped");
      }),
    ).toEqual([]);
  });

  it("never logs in again by itself after a watch that ran out and submitted (ADR 0027)", () => {
    expect(
      broken(({ o, fate }) => o.watch !== "over" || o.submissions === 0 || fate !== "log-in"),
    ).toEqual([]);
  });

  it("never lets a frame release or end a finished or watched login of the tab's page", () => {
    const frames = cases
      .filter((o) => !o.fillOnly && o.state !== "blocked" && !o.paused && o.watch !== "over")
      .map((o) => ({ o, fate: fateOf(o, 1) }))
      .filter(({ fate }) => fate !== "resume");
    expect(frames.slice(0, 5)).toEqual([]);
  });
});
