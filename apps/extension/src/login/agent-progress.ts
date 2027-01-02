import type { LoginReport } from "./runtime/report";

/**
 * How a tab's sign-in goes, as the agent of a managed browser is told while no account waits
 * to be chosen (ADR 0093, amendment of 2026-12-26). Only what changes the agent's next step:
 * nothing for a page without a sign-in form or for a login that signed in.
 */
export type AgentProgress =
  /**
   * With `reason` the login waits for a person, as at a CAPTCHA, or for a detail that
   * Pateat cannot fill from the vault (`detail-unlinked:…`).
   */
  { state: "running"; reason?: string } | { state: "failed" | "not_started"; reason: string };

/** `asking`: only the model is asked about the page, so no login runs yet. */
export type TabProgress = AgentProgress & { asking?: true };

/**
 * Refusals of a page that shows no form to sign in with, or that another login or a passkey
 * signs in.
 */
const SILENT = new Set([
  "closed-tab",
  "duplicate-document",
  "form-not-ready",
  "generating",
  "generation-in-progress",
  "logged-in",
  "manual-request-ended",
  "passkey-signed-in",
  "recipe-not-found",
  "sso-in-progress",
  "stale-document",
  "tab-busy",
]);

/** Details of `not-started` for a page after a sign-in, or one that Pateat fills. */
const SILENT_DETAILS = new Set([
  "confirm-fill",
  "confirm-fill-kept",
  "confirm-filled",
  "logged-in",
]);

/**
 * Why a page with a sign-in form was not sent to the model, where only that explains it. A
 * page with only a passkey button (`no-passkey`) shows no form.
 */
const UNSENT = new Set(["no-vault-match", "vault-unavailable"]);

/** The saved username does not fit the page's field, so its recipe was not repaired. */
const USERNAME_TOO_LONG = "username-too-long";

/** The page registers an account, and the model made no recipe of it. */
const REGISTRATION_PAGE = "registration-page";
/** What is known of a registration page: only that, or how its fill ended. */
const REGISTRATION = new Set([
  REGISTRATION_PAGE,
  "registration-filled",
  "registration-fill-stopped",
]);

/**
 * Details of `not-started` that a page gives again whenever it reports: they tell less than
 * that the model is asked about it, or than why the model gave no recipe or was not asked.
 */
const NO_RECIPE = new Set(["first-step-missing", "no-recipe-on-path"]);

/**
 * Outcomes that say nothing about whether the site signed the person in: a page of another
 * origin is often the next one of the sign-in, and the page after a switch starts a login of
 * its own. The agent sees the page.
 */
const UNDECIDED = new Set(["account-switched", "left-origin", "unknown-submit"]);

/** Causes of a wait for the person (ADR 0029, S4). */
const PERSON = new Set(["captcha-shown", "sign-in-shown"]);

// What the browser's host accepts: a code of the log, never a sentence.
const CODE = /^[a-z][a-z0-9:.-]{0,99}$/u;

function code(reason: string, detail?: string): string {
  const both = detail ? `${reason}:${detail}` : reason;
  return CODE.test(both) ? both : CODE.test(reason) ? reason : "unknown";
}

type Report<Type extends LoginReport["type"]> = Extract<LoginReport, { type: Type }>;

/** The page asks for a detail that Pateat cannot fill from the vault (ADR 0061). */
const DETAIL = "detail-unlinked";
/** Whether the agent was told which details the page asks for. */
export const waitsForDetail = (progress: TabProgress | undefined): boolean =>
  progress?.state === "running" && progress.reason?.startsWith(DETAIL) === true;

/**
 * A login that runs, with what it waits for a person at. It ends `challenge` where it needs
 * a detail, which says less than the detail's name.
 */
function runs(
  before: TabProgress | undefined,
  { cause, outcome }: Report<"attempt">,
): TabProgress | undefined {
  if (outcome === "challenge" && waitsForDetail(before)) return undefined;
  const reason = outcome === "challenge" ? outcome : cause && PERSON.has(cause) && cause;
  return reason ? { state: "running", reason } : { state: "running" };
}

function afterAttempt(
  before: TabProgress | undefined,
  report: Report<"attempt">,
): TabProgress | null | undefined {
  // The tab is gone, and what it said was withdrawn with it.
  if (report.reason === "sso-tab-closed") return undefined;
  // An identity provider's own login says only what it waits for: its parent, which ends
  // with it, says how the sign-in ended.
  if (report.ssoChild)
    return before?.state === "running" && report.state !== "blocked"
      ? runs(before, report)
      : undefined;
  // A later page names the login that ended before it once more.
  if (report.repeat && report.state === "blocked") return undefined;
  // One that only fills leaves the page to the agent, as if it never ran.
  if (report.fillOnly || report.state === "authenticated") return null;
  const { cause, outcome } = report;
  if (cause === "failure-shown") return { state: "failed", reason: cause };
  // A form or an error page that the site answered with was told before.
  if (report.settled || UNDECIDED.has(outcome ?? ""))
    return before?.state === "failed" ? undefined : null;
  if (report.state === "blocked")
    return { state: "failed", reason: code(outcome ?? "blocked", cause ?? report.reason) };
  return runs(before, report);
}

function afterHandler(
  before: TabProgress | undefined,
  { outcome, details = [] }: Report<"handler">,
): TabProgress | undefined {
  // A login that only fills leaves the page to the agent, so none runs here for it.
  if ((outcome !== DETAIL && !details.length) || before?.state !== "running" || before.asking)
    return undefined;
  return { state: "running", reason: code(DETAIL, [...new Set(details)].join(".")) };
}

function afterGeneration(
  before: TabProgress | undefined,
  report: Report<"generation">,
): TabProgress | null | undefined {
  const { outcome, reason } = report;
  // A person has to correct the vault item first, whatever recipe the page has.
  if (outcome === "skipped" && reason === USERNAME_TOO_LONG)
    return { state: "not_started", reason };
  if (outcome === "sent") return { state: "running", asking: true };
  if (outcome === "skipped")
    return !report.page && UNSENT.has(reason ?? "") && report.detail !== "no-passkey"
      ? { state: "not_started", reason: code(reason!, report.detail) }
      : undefined;
  // The answer about a page that the tab has left since.
  if (!before?.asking) return undefined;
  // Its form is no sign-in, so the agent goes on with the registration itself.
  if (report.registrationPage) return { state: "not_started", reason: REGISTRATION_PAGE };
  // The page starts its login with the recipe, or says why it does not. A page sent for the
  // link to its sign-in shows no form.
  if (outcome === "recipe" || report.page === "entry" || reason === "no-login-form") return null;
  return { state: "not_started", reason: code(`generation-${outcome}`, reason) };
}

/**
 * How the tab's sign-in goes after a log report about it: `null` once there is nothing to
 * tell, `undefined` for a report that changes nothing.
 */
export function nextProgress(
  before: TabProgress | undefined,
  report: LoginReport,
): TabProgress | null | undefined {
  if (report.type === "start")
    return report.fillOnly || report.fillMode ? null : { state: "running" };
  if (report.type === "attempt") return afterAttempt(before, report);
  if (report.type === "attempt-closed") return null;
  if (report.type === "handler") return afterHandler(before, report);
  // A page that resets a password is not the login's that ran or failed before it.
  if (report.type === "refused" && report.accountSource === "reset")
    return report.detail === "confirm-fill-stopped"
      ? { state: "not_started", reason: code("reset-code-stopped", report.stoppedAt) }
      : null;
  // What the page or a frame of it says beside a login that runs or failed is not about it.
  if (before && !before.asking && before.state !== "not_started") return undefined;
  if (report.type === "generation") return afterGeneration(before, report);
  // After the login no login runs, so the page is told of as one that nothing starts on.
  if (report.type === "birth-date")
    return report.outcome === "unlinked" || report.outcome === "shown-again"
      ? { state: "not_started", reason: code(DETAIL, "birth-date") }
      : undefined;
  if (report.type !== "refused" || report.unrelated || SILENT.has(report.reason)) return undefined;
  const { reason, detail } = report;
  if (reason !== "not-started") return { state: "not_started", reason: code(reason, detail) };
  const known =
    before?.asking ||
    (before?.state === "not_started" &&
      (before.reason === USERNAME_TOO_LONG ||
        REGISTRATION.has(before.reason) ||
        before.reason.startsWith(DETAIL) ||
        before.reason.startsWith("generation-")));
  return SILENT_DETAILS.has(detail ?? "") || (known && NO_RECIPE.has(detail ?? ""))
    ? undefined
    : { state: "not_started", reason: code(detail ?? reason, report.unsent) };
}

/** What the page a login's result settled on shows (ADR 0029): its form again, or an error. */
export function pageProgress(
  before: TabProgress | undefined,
  { formShown, errorPage }: { formShown: boolean; errorPage: number | undefined },
): TabProgress | null | undefined {
  const page = /^(?:error-page:|sign-in-shown$)/u;
  if (before?.state === "failed" && !page.test(before.reason)) return undefined;
  if (errorPage !== undefined) return { state: "failed", reason: `error-page:${errorPage}` };
  if (formShown) return { state: "failed", reason: "sign-in-shown" };
  return before?.state === "failed" ? null : undefined;
}
