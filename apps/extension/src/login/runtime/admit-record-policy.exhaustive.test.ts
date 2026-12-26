import {
  loginAttemptStateSchema,
  loginOutcomeSchema,
  parseAttemptMetadata,
  renewWatch,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
} from "@pateat/contracts";
import { describe, expect, it, vi } from "vitest";
import { startsAgain } from "./admit-record";
import {
  nextRecordStep,
  type RecordPage,
  type RecordPhase,
  type RecordSeen,
} from "./admit-record-policy";
import { followedBy } from "./lapsed-watch";
import { HOLD_MS, RESULT_CORRECTION_MS, WATCH_MS } from "./constants";

vi.mock("wxt/browser", () => ({ browser: {} }));

// What becomes of a tab's recorded login when one of its pages announces itself, over the
// states and outcomes a record can have and what the page and the tab show. The phases run in
// the order `admitRecord` runs them, so these check what the phases give together, against
// ADR 0021 D, 0022, 0027, 0029 and 0062; the table tests next to this file check each alone.
// Autofill records, which `admitRecord` handles before these phases, are left out, and so are
// the finer exceptions of `holdsOrigin`, which the walk over every order of events checks.

const origin = "https://login.example.com";
const now = 4_000_000;
const flags = [false, true];

type Ending = Pick<LoginAttemptMetadata, "state" | "outcome"> & {
  settled?: true;
  /** It saw a failure (ADR 0029 amendment of 2026-12-25). */
  failed?: true;
  /** A tab its own tab opened proved it (ADR 0022 amendment of 2026-12-26). */
  opened?: true;
};
const endings = loginAttemptStateSchema.options.flatMap((state): Ending[] => {
  if (state === "blocked")
    return loginOutcomeSchema.options
      .filter((outcome) => outcome !== "authenticated")
      .flatMap((outcome): Ending[] => [
        { state, outcome },
        ...(["challenge", "unknown-submit"].includes(outcome)
          ? [{ state, outcome, failed: true as const }]
          : []),
      ]);
  if (state === "authenticated")
    return [
      { state, outcome: "authenticated" },
      { state, outcome: "authenticated", opened: true },
    ];
  // Watched after a challenge or after a result read as unknown (ADR 0027).
  if (state === "watching")
    return [
      { state, outcome: "challenge" },
      { state, outcome: "challenge", failed: true },
    ];
  if (state === "reconciling")
    return [
      { state },
      { state, outcome: "unknown-submit", settled: true },
      { state, outcome: "unknown-submit", settled: true, failed: true },
    ];
  return [{ state }];
});

/** A record as the walk builds it; `document` and `watch` say which page they belong to. */
type Kept = Ending & {
  submissions: number;
  /** How long ago it changed: a clock set back, a correction, a hold, and past both. */
  age: number;
  document: "here" | "earlier";
  /** Its watch goes on, ran out, or began later than the clock now says. */
  watch?: { page: "here" | "earlier"; time: "live" | "ran-out" | "set-back" };
  /** An operation is in flight, which the page may have received. */
  operation: "none" | "click" | "fill";
  fillOnly: boolean;
  /** It was itself a restart after a challenge, or followed an account switch. */
  earlier: "none" | "restarted" | "switched";
  frameId: number;
};
/** The page and its tab: what shows there, and what the caller reads when it is asked for. */
type Page = {
  /** The recipe's first step, or a `passkey` handler shown alone (ADR 0049). */
  shows: "nothing" | "first-step" | "handler";
  paused: boolean;
  /** The tab's popup pick, or an account switch that runs in it. */
  tab: "none" | "picked-this" | "picked-other" | "switching";
  /** The page's recipe is a verification's, or the login's was withdrawn. */
  recipes: "none" | "confirm" | "withdrawn" | "withdrawn-probe";
  /** The tab's stored record changed just now, after the one the page was given. */
  storedNow: boolean;
  frameId: number;
};

const pageId = (page: "here" | "earlier") => (page === "here" ? "current" : "earlier");
const inFlight = ["executing", "submit-intent", "awaiting-result", "reconciling"];
const metadataOf = (o: Kept): LoginAttemptMetadata =>
  parseAttemptMetadata({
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
    document: { origin, tabId: 1, frameId: o.frameId, documentId: pageId(o.document) },
    ...(o.frameId ? { pageOrigin: origin } : {}),
    state: o.state,
    ...(o.outcome ? { outcome: o.outcome } : {}),
    ...(o.settled ? { settled: true } : {}),
    ...(o.failed ? { failureShown: true } : {}),
    ...(o.opened ? { openedTab: true } : {}),
    stepIndex: 0,
    stepCount: 1,
    submissions: o.submissions,
    maxSubmissions: 1,
    retries: 0,
    maxRetries: 2,
    ...(o.operation !== "none"
      ? {
          operationId: "operation",
          operationKind: o.operation,
          operationEffect: "submit",
          ...(o.operation === "fill" ? { mutationIntent: true } : {}),
          usedOperationIds: ["operation"],
        }
      : { usedOperationIds: [] }),
    changedAt: now - o.age,
    timing: { since: 0, serviceMs: 0, networkMs: 0, personMs: 0, pageMs: 0 },
    ...(o.fillOnly ? { fillOnly: true } : {}),
    ...(o.earlier === "restarted" ? { restarted: true } : {}),
    ...(o.earlier === "switched" ? { accountSwitched: true } : {}),
    ...(o.watch
      ? {
          watch: {
            since: { live: now, "ran-out": now - WATCH_MS, "set-back": now + 1 }[o.watch.time],
            documentId: pageId(o.watch.page),
            pages: 0,
          },
        }
      : {}),
  });

const places = ["here", "earlier"] as const;
/** The ages that can matter: around the correction of a completion, or the hold after a stop. */
const agesOf = (ending: Ending, submissions: number) => {
  if (ending.state === "authenticated") return [-1, RESULT_CORRECTION_MS - 1, RESULT_CORRECTION_MS];
  // Still running with no result read: it is resumed at any age.
  if (ending.outcome === undefined) return [HOLD_MS - 1];
  return submissions ? [-1, HOLD_MS - 1, HOLD_MS] : [HOLD_MS - 1, HOLD_MS];
};
const kept: Kept[] = endings.flatMap((ending) =>
  [0, 1].flatMap((submissions) =>
    agesOf(ending, submissions).flatMap((age) =>
      places.flatMap((document) =>
        (ending.state === "watching" || ending.settled
          ? places.flatMap((page) =>
              (["live", "ran-out", "set-back"] as const).map((time) => ({ page, time })),
            )
          : [undefined]
        ).flatMap((watch) =>
          (ending.state === "blocked"
            ? (["none", "click", "fill"] as const)
            : inFlight.includes(ending.state)
              ? (["click"] as const)
              : (["none"] as const)
          ).flatMap((operation) =>
            // A fill-only login never submits (ADR 0021 D).
            (submissions || operation !== "none" || watch ? [false] : flags).flatMap((fillOnly) =>
              (ending.outcome?.startsWith("challenge")
                ? (["none", "restarted", "switched"] as const)
                : (["none"] as const)
              ).flatMap((earlier) =>
                [0, 1].map((frameId) => ({
                  ...ending,
                  submissions,
                  age,
                  document,
                  ...(watch ? { watch } : {}),
                  operation,
                  fillOnly,
                  earlier,
                  frameId,
                })),
              ),
            ),
          ),
        ),
      ),
    ),
  ),
);
// A paused site and a record stored since matter apart from the page's recipes.
const pages: Page[] = (["nothing", "first-step", "handler"] as const).flatMap((shows) =>
  (["none", "picked-this", "picked-other", "switching"] as const).flatMap((tab) => {
    const page = {
      shows,
      tab,
      recipes: "none",
      paused: false,
      storedNow: false,
      frameId: 0,
    } as const;
    return [
      page,
      { ...page, paused: true },
      { ...page, storedNow: true },
      ...(["confirm", "withdrawn", "withdrawn-probe"] as const).map((recipes) => ({
        ...page,
        recipes,
      })),
    ];
  }),
);
// A frame of the tab announcing itself, or a login that ran in one, meets fewer pages.
const framed = pages.filter(
  (page) => page.tab === "none" && page.recipes !== "withdrawn-probe" && !page.storedNow,
);

/**
 * What the page does with the record: `resume` it, keep watching for the first step after a
 * finished (`logged-in`) or stopped (`login-stopped`) login, watch it once more
 * (`watch-again`), or release it: to log in again as
 * on any visit (`log-in`), once more after a challenge (`restart`), to ask for an account after
 * a completion its own page corrected, after a stop or during a
 * watch (`ask-…`), or because it ended there (`end-…`).
 */
type Fate =
  | "resume"
  | "logged-in"
  | "login-stopped"
  | "watch-again"
  | "log-in"
  | "restart"
  | "ask-corrected"
  | "ask-stopped"
  | "ask-watched"
  | "end-fill-only"
  | "end-paused";

/** The phases as `admitRecord` runs them, with its reads and its end of a watch that ran out. */
function fateOf(record: LoginAttemptMetadata, o: Page): Fate {
  let recorded = record;
  let phase: RecordPhase = "fill-only";
  let seen: Omit<RecordSeen, "phase"> = {};
  let watchEnded: string | undefined;
  for (;;) {
    if (phase === "submitted") seen = { watchEnded };
    const page: RecordPage = {
      frameId: o.frameId,
      documentId: "current",
      showsFirstStep:
        o.shows === "first-step" || (o.shows === "handler" && phase.startsWith("finished")),
      hasTopUrl: o.frameId !== 0,
      paused: o.paused,
      probe: o.recipes === "withdrawn-probe",
      pickedAttemptId: o.tab === "picked-this" ? "attempt" : undefined,
      picked: o.tab.startsWith("picked"),
      recordedAt: o.storedNow ? now : recorded.changedAt,
      switching: o.tab === "switching",
    };
    // Only these four are given the time.
    const time = ["watch", "finished", "lapsed", "submitted"].includes(phase) ? now : 0;
    const step = nextRecordStep(recorded, page, { phase, ...seen }, time);
    switch (step.kind) {
      case "advance":
        break;
      case "end-watch":
        watchEnded = recorded.watch?.documentId;
        recorded = followedBy(
          transitionLoginAttempt(
            recorded,
            { type: "WATCH_ENDED" },
            recorded.watch!.since + WATCH_MS,
          ),
          page.documentId,
        );
        break;
      case "read-confirm":
        seen = {
          confirm: step.read && o.recipes === "confirm",
          correctedHere: step.correctedHere,
        };
        break;
      case "read-withdrawn":
        seen = { ...seen, withdrawn: step.read && o.recipes.startsWith("withdrawn") };
        break;
      case "forget-fill-only":
        return "end-fill-only";
      case "abandon-watch":
        return startsAgain(recorded, o.tab === "picked-this") ? "restart" : "ask-watched";
      case "stop-paused":
        return "end-paused";
      case "keep-watching":
        return step.reason;
      case "release-finished":
        // `releaseFinished` asks after a correction.
        return step.corrected ? "ask-corrected" : "log-in";
      case "release-stopped":
        return "log-in";
      case "renew-watch":
        // The recipe's withdrawal, read only then, leaves the record as it is.
        if (o.recipes.startsWith("withdrawn")) break;
        expect(renewWatch(recorded, now).watch).toMatchObject({ since: now });
        return "watch-again";
      case "ask-after-stop":
        return startsAgain(recorded, o.tab === "picked-this") ? "restart" : "ask-stopped";
      case "done":
        return "resume";
    }
    phase = step.next;
  }
}

const results = kept.flatMap((record) => {
  const metadata = metadataOf(record);
  const met = record.frameId
    ? framed.flatMap((page) => [page, { ...page, frameId: 1 }])
    : [...pages, ...framed.map((page) => ({ ...page, frameId: 1 }))];
  return met.map((page) => ({ record, page, fate: fateOf(metadata, page) }));
});
type Result = (typeof results)[number];
/** The first cases of `these` whose fate is not the one the rule gives. */
const broken = (these: (entry: Result) => boolean, fate: (entry: Result) => Fate) =>
  results
    .filter(these)
    .map((entry) => ({ ...entry, expected: fate(entry) }))
    .filter((entry) => entry.fate !== entry.expected)
    .slice(0, 5);

const ended = ({ record }: Result) =>
  record.state === "authenticated" || record.state === "blocked";
/** Ended with a result, or by the tab leaving the site (ADR 0022): a logout may follow. */
const finished = ({ record }: Result) =>
  record.state === "authenticated" ||
  ["wrong-account", "left-origin", "interrupted"].includes(record.outcome ?? "");
const topOnly = ({ record, page }: Result) => record.frameId === 0 && page.frameId === 0;
/** Its watch ran out; a clock set back ends it too. */
const ranOut = ({ record }: Result) => record.watch !== undefined && record.watch.time !== "live";
/** Stopped by Pateat itself with nothing the page may have received (ADR 0022). */
const byPateat = ({ record }: Result) =>
  record.state === "blocked" &&
  record.operation === "none" &&
  (["policy-changed", "value-mismatch", "retry-limit", "account-not-listed"].includes(
    record.outcome!,
  ) ||
    (record.outcome === "cancelled" && record.submissions === 0));
/**
 * A login that ended at a challenge in the tab's page starts again, once, unless the person
 * chose its account (ADR 0027 amendment of 2026-12-19) or it saw a failure (ADR 0029
 * amendment of 2026-12-25).
 */
const restarts = ({ record, page }: Result) =>
  ["challenge", "challenge-abandoned"].includes(record.outcome ?? "") &&
  record.earlier === "none" &&
  !record.failed &&
  page.tab !== "picked-this" &&
  record.frameId === 0;

describe("a tab's recorded login when a page announces itself", () => {
  it("walks every case and reaches every fate", () => {
    expect(results.length).toBeGreaterThan(50_000);
    expect([...new Set(results.map(({ fate }) => fate))].toSorted()).toEqual([
      "ask-corrected",
      "ask-stopped",
      "ask-watched",
      "end-fill-only",
      "end-paused",
      "log-in",
      "logged-in",
      "login-stopped",
      "restart",
      "resume",
      "watch-again",
    ]);
  });

  it("goes on with a login still running, unless its site is paused (ADR 0022, 0062)", () => {
    expect(
      broken(
        (entry) => !ended(entry) && !entry.record.watch,
        ({ page }) => (page.paused && page.tab !== "picked-this" ? "end-paused" : "resume"),
      ),
    ).toEqual([]);
  });

  it("ends a live watch only on a later page of its frame showing the first step (ADR 0027)", () => {
    expect(
      broken(
        ({ record }) => record.watch?.time === "live",
        (entry) => {
          const { record, page } = entry;
          const back =
            record.watch!.page === "earlier" &&
            page.shows === "first-step" &&
            page.frameId === record.frameId;
          return !back ? "resume" : restarts(entry) ? "restart" : "ask-watched";
        },
      ),
    ).toEqual([]);
  });

  it("forgets every ended login that only filled (ADR 0021 D)", () => {
    expect(
      broken(
        (entry) => ended(entry) && entry.record.fillOnly,
        () => "end-fill-only",
      ),
    ).toEqual([]);
  });

  it("logs in again after a logout, and asks after a correction (ADR 0029, 0062)", () => {
    expect(
      broken(
        (entry) => finished(entry) && !entry.record.fillOnly && topOnly(entry),
        ({ record, page }) => {
          // A verification's page is no logout.
          if (page.shows === "nothing" || page.recipes === "confirm") return "logged-in";
          // The page a login that ended in an opened tab left keeps its form, whatever time
          // passed (ADR 0022 amendment of 2026-12-26).
          if (record.opened && record.document === "here")
            return ["picked-other", "switching"].includes(page.tab) ? "log-in" : "logged-in";
          // The sign-in form in the completion's own page within 30 seconds: it never signed in.
          return record.state === "authenticated" &&
            record.document === "here" &&
            (page.storedNow || (record.age >= 0 && record.age < RESULT_CORRECTION_MS)) &&
            page.tab !== "picked-other" &&
            page.tab !== "switching"
            ? "ask-corrected"
            : "log-in";
        },
      ),
    ).toEqual([]);
  });

  it("logs in again after a stop only when nothing was sent (ADR 0021 D, 0022, 0027)", () => {
    expect(
      broken(
        (entry) =>
          (ranOut(entry) || (ended(entry) && !finished(entry))) &&
          !entry.record.fillOnly &&
          // One that sent nothing is released in a frame too.
          (topOnly(entry) || entry.record.submissions === 0),
        (entry) => {
          const { record, page } = entry;
          const later = record.document === "earlier";
          // An account switch's stop goes on with the switch.
          if (record.outcome === "account-switched") return "resume";
          if (record.submissions === 0) return byPateat(entry) && later ? "log-in" : "resume";
          // Not in the page it stopped in, unless a watch that began in another page had
          // followed it there. Going back from there to the page the watch began in opens
          // another document than the record's, so it counts as any later page.
          if (!later && record.watch?.page !== "earlier") return "resume";
          // Its watch ran out while the page it began in still showed, and this page follows
          // it: it is watched once more, also while it holds the site (ADR 0027 amendment of
          // 2026-12-25).
          if (
            record.watch?.time === "ran-out" &&
            record.watch.page === record.document &&
            later &&
            !record.failed &&
            page.shows !== "first-step" &&
            !page.paused &&
            !["picked-other", "switching"].includes(page.tab) &&
            !page.recipes.startsWith("withdrawn")
          )
            return "watch-again";
          // While it holds the site it is resumed; a clock set back ends the hold. One that
          // saw a failure holds nothing.
          if (!byPateat(entry) && !record.failed && record.age >= 0 && record.age < HOLD_MS)
            return "resume";
          const over =
            page.recipes !== "confirm" &&
            (page.shows === "first-step" || page.recipes === "withdrawn");
          return !over ? "login-stopped" : restarts(entry) ? "restart" : "ask-stopped";
        },
      ),
    ).toEqual([]);
  });

  it("releases no finished or submitted login of a frame, or to a frame (ADR 0062)", () => {
    expect(
      broken(
        (entry) =>
          !topOnly(entry) &&
          !entry.record.fillOnly &&
          (finished(entry) || ranOut(entry) || (ended(entry) && entry.record.submissions > 0)),
        () => "resume",
      ),
    ).toEqual([]);
  });
});
