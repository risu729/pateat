// The tab's last login and model request, which the toolbar badge keeps for the popup's page
// section (ADR 0038).
import * as v from "valibot";
import type { LoginReport, UsernameTooLong } from "./runtime/report";

/**
 * Refusals that stop a page's login before it starts: the vault item cannot be used with
 * the recipe (`no-route`, `field-unavailable`), the saved account's item is not in this
 * device's vault (`item-missing`, #2345) or cannot be read there (`item-unreadable`), or
 * Pateat cannot keep the login's state
 * (`storage-unavailable`, `attempt-limit`). The owner asked
 * on 2026-10-13 at 20:42 UTC for a failure badge when a login fails after the AI was
 * asked, as on a site whose only item has neither a password nor a passkey.
 */
export const FAILED_REFUSALS = new Set([
  "field-missing",
  "field-ambiguous",
  "field-count-changed",
  "item-missing",
  "item-unreadable",
  "no-route",
  "field-unavailable",
  "storage-unavailable",
  "attempt-limit",
]);

/**
 * A tab's last login and last model request, as the log names them, for the popup's page
 * section (ADR 0038). They go with the badge's result: a top page of another origin, or
 * the tab's closing, drops them.
 */
export type PageStatus = {
  /** The tab's top page origin when they were recorded, else the reporting document's. */
  origin: string;
  /**
   * `started` until the login's first state change, then its state and outcome. `fillOnly`
   * for a login that only fills the form while its tab asks for an account and never
   * presses anything (ADR 0021 D). `formShown` once the page after a password login's
   * submission still showed only its sign-in form (ADR 0029 amendment of 2026-12-24), and
   * `errorPage`, an HTTP status, once the site answered with an error page (2026-12-25).
   */
  login?: {
    state: string;
    outcome?: string;
    cause?: string;
    formShown?: true;
    errorPage?: number;
    unconfirmed?: true;
    fillOnly?: true;
    signInFill?: true;
    fillExpired?: true;
    fillDone?: true;
  };
  /** A refusal that shows a failure badge, until a login of the tab moves on. */
  refused?: { reason: string; detail?: string };
  /**
   * `sent` while a page is out, then what came back, or `skipped` with `usernameTooLong`
   * for a repair not sent; `page` tells a list of accounts, a
   * sign-in entry or a continuation from a plain sign-in page, and `usernameTooLong` a
   * page whose account fields do not take the saved username's length.
   */
  generation?: {
    outcome: string;
    reason?: string;
    page?: "accounts" | "entry" | "continuation" | "repair";
    usernameTooLong?: UsernameTooLong;
    /** The model made no recipe of a page that registers an account. */
    registrationPage?: true;
  };
};

export const pageStatusSchema = v.object({
  origin: v.string(),
  login: v.exactOptional(
    v.object({
      state: v.string(),
      outcome: v.exactOptional(v.string()),
      cause: v.exactOptional(v.string()),
      formShown: v.exactOptional(v.literal(true)),
      errorPage: v.exactOptional(v.number()),
      unconfirmed: v.exactOptional(v.literal(true)),
      fillOnly: v.exactOptional(v.literal(true)),
      signInFill: v.exactOptional(v.literal(true)),
      fillExpired: v.exactOptional(v.literal(true)),
      fillDone: v.exactOptional(v.literal(true)),
    }),
  ),
  refused: v.exactOptional(v.object({ reason: v.string(), detail: v.exactOptional(v.string()) })),
  generation: v.exactOptional(
    v.object({
      outcome: v.string(),
      reason: v.exactOptional(v.string()),
      page: v.exactOptional(v.picklist(["accounts", "entry", "continuation", "repair"])),
      usernameTooLong: v.exactOptional(v.object({ length: v.number(), maxLength: v.number() })),
      registrationPage: v.exactOptional(v.literal(true)),
    }),
  ),
});

/**
 * The page status after a report about a tab whose top page is on `origin`, or undefined
 * for one that tells the popup nothing.
 */
export function nextPageStatus(
  before: PageStatus | undefined,
  report: LoginReport,
  origin: string,
): PageStatus | undefined {
  let change: Partial<Omit<PageStatus, "origin">> | undefined;
  const registers = report.type === "refused" && report.registrationFill === true;
  if (report.type === "start")
    change = {
      login: {
        state: "started",
        ...(report.fillMode === "sign-in-fill" ? { signInFill: true as const } : {}),
      },
    };
  else if (
    report.type === "refused" &&
    !report.repeat &&
    !report.unrelated &&
    FAILED_REFUSALS.has(report.reason)
  )
    change = {
      refused: { reason: report.reason, ...(report.detail ? { detail: report.detail } : {}) },
    };
  else if (report.type === "attempt" && !report.repeat)
    change = {
      login: {
        state: report.state,
        ...(report.outcome ? { outcome: report.outcome } : {}),
        ...(report.cause ? { cause: report.cause } : {}),
        ...(report.unconfirmed ? { unconfirmed: true as const } : {}),
        ...(report.reason === "fill-only" ? { fillOnly: true as const } : {}),
        ...(report.fillMode === "sign-in-fill" ? { signInFill: true as const } : {}),
        ...(report.fillExpired ? { fillExpired: true as const } : {}),
        ...(report.fillDone ? { fillDone: true as const } : {}),
      },
    };
  // A page not sent tells the popup only that the saved username does not fit it.
  else if (
    report.type === "generation" &&
    (report.outcome !== "skipped" || report.usernameTooLong)
  ) {
    // A chooser's `other` branch page goes on from its list, as a continuation does.
    const page =
      report.page === "other"
        ? "continuation"
        : (report.page ?? (report.recipeId ? "continuation" : undefined));
    change = {
      generation: {
        outcome: report.outcome,
        ...(report.reason ? { reason: report.reason } : {}),
        ...(page ? { page } : {}),
        ...(report.usernameTooLong ? { usernameTooLong: report.usernameTooLong } : {}),
        ...(report.registrationPage ? { registrationPage: true as const } : {}),
      },
    };
  }
  // The page that was only named took the password after all, as once an account was chosen.
  else if (registers && before?.origin === origin && before.generation?.registrationPage)
    change = {};
  if (!change) return undefined;
  // The end of a login's watch says no more than the page that began it did.
  if (change.login?.outcome === "unknown-submit" && before?.origin === origin) {
    if (before.login?.formShown) change.login.formShown = true;
    if (before.login?.errorPage) change.login.errorPage = before.login.errorPage;
  }
  // A status of the page before this one does not carry over.
  const next: PageStatus = { ...(before?.origin === origin ? before : {}), ...change, origin };
  // A login that starts or moves on replaces the refusal before it. The badge keeps its
  // `!` until that login ends, while the popup already says the login runs.
  if (report.type === "start" || report.type === "attempt") delete next.refused;
  // One that starts found a page its recipe fits, so neither the username's length nor a
  // registration page shown before matters any more.
  if (
    (report.type === "start" && next.generation?.outcome === "skipped") ||
    ((report.type === "start" || registers) && next.generation?.registrationPage)
  )
    delete next.generation;
  return next;
}

/** `status` with its `login`, saying whether the page shows only the sign-in form. */
export function withFormShown(
  status: PageStatus,
  { formShown: _before, ...login }: NonNullable<PageStatus["login"]>,
  formShown: boolean,
): PageStatus {
  return { ...status, login: { ...login, ...(formShown ? { formShown: true as const } : {}) } };
}

/** `status` with its `login`, saying which error page the site answered with, if any. */
export function withErrorPage(
  status: PageStatus,
  { errorPage: _before, ...login }: NonNullable<PageStatus["login"]>,
  errorPage: number | undefined,
): PageStatus {
  return { ...status, login: { ...login, ...(errorPage === undefined ? {} : { errorPage }) } };
}
