import { FAILED_REFUSALS } from "./badge-status";
import type { LoginReport } from "./runtime/report";

// What a login report means for the tab's toolbar badge (ADR 0038).

/** How long a success or an unsettled result shows before the badge clears. */
export const NOTICE_MS = 4000;

/** Outcomes that ended a login in a failure the person should see (ADR 0038). */
const FAILED = new Set([
  "credential-rejected",
  "structural-mismatch",
  "timeout",
  "retry-limit",
  "submission-limit",
  "value-mismatch",
  "fill-rejected",
  "wrong-account",
  "account-not-listed",
]);

/** Outcomes that ended a login without a known result: shown briefly, as a warning. */
const UNSETTLED = new Set([
  "challenge",
  "unknown-submit",
  "challenge-abandoned",
  "watch-abandoned",
  "left-origin",
]);

export type BadgeResult = {
  kind: "failed" | "succeeded" | "unsettled";
  /**
   * The tab's top page origin when the result was set, else the reporting document's; a
   * later top page of another origin clears it, also after a worker restart.
   */
  origin: string;
  /** The outcome or reason, as the log names it. */
  reason: string;
  /** When a brief result stops showing. */
  until?: number;
};

/**
 * What a log report means for the badge: a result to show, `clear` for a login that just
 * started or ended in a way that needs no notice, or nothing.
 */
export function badgeResult(
  report: LoginReport,
  now: number,
): Omit<BadgeResult, "origin"> | "clear" | undefined {
  if (report.type === "start") return "clear";
  if (report.type === "refused")
    return FAILED_REFUSALS.has(report.reason) && !report.repeat && !report.unrelated
      ? {
          kind: "failed",
          reason: report.detail ? `${report.reason}: ${report.detail}` : report.reason,
        }
      : undefined;
  if (report.type === "generation")
    return report.outcome === "failed" || report.outcome === "unavailable"
      ? {
          kind: "failed",
          reason: `generation ${report.outcome}${report.reason ? `: ${report.reason}` : ""}`,
        }
      : undefined;
  if (report.type !== "attempt" || report.repeat) return undefined;
  const until = now + NOTICE_MS;
  if (report.state === "authenticated")
    return report.unconfirmed
      ? { kind: "unsettled", reason: "unconfirmed", until }
      : { kind: "succeeded", reason: "authenticated", until };
  const outcome = report.outcome ?? "";
  if (report.state === "blocked") {
    if (FAILED.has(outcome))
      return { kind: "failed", reason: report.cause ? `${outcome}: ${report.cause}` : outcome };
    if (UNSETTLED.has(outcome)) return { kind: "unsettled", reason: outcome, until };
    return "clear";
  }
  // A submission whose result just settled as unknown, or a second factor the page asks
  // for: the login goes on watching later pages (ADR 0027).
  if ((report.settled && outcome === "unknown-submit") || outcome === "challenge")
    return { kind: "unsettled", reason: outcome, until };
  return undefined;
}
