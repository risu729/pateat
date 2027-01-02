// Login report fields and log levels, from the runtime's existing decisions (ADR 0019).
import type { LoginReport } from "../login/runtime/report";
import type { ServiceTiming } from "../service/transport";
import { KNOWN_ERROR_CODES, stackPositions, type createLogger } from "./log";

/**
 * A stale announcement that a later one resolves, and a document announcing again while it
 * already carries a login (ADR 0019).
 */
const QUIET_REFUSALS: ReadonlySet<string> = new Set(["stale-document", "duplicate-document"]);
/** Generation skips of ordinary browsing, logged at debug level (ADR 0019, ADR 0028). */
const debugSkips: ReadonlySet<string> = new Set([
  "no-vault-match",
  "not-connected",
  "not-a-list",
  "no-listed-account",
  "nothing-offered",
]);

/** A service request's timing as log fields (ADR 0019); none for a request not sent. */
const requestTimes = (timing: ServiceTiming | undefined) => ({
  roundTripMs: timing?.roundTripMs,
  serverMs: timing?.serverMs,
  networkMs: timing?.networkMs,
  tokenMs: timing?.tokenMs,
  modelMs: timing?.modelMs,
});

/** Binds login report projection to the worker's logger, without owning runtime state. */
export function createLoginReporter(logger: Pick<ReturnType<typeof createLogger>, "log">) {
  // The method of the diagnostics log's report object, moved as it was; only it is
  // returned.
  return {
    login(report: LoginReport) {
      const source = { tabId: report.tabId, origin: report.origin };
      if (report.type === "refused")
        void logger.log(
          "login.refused",
          {
            origin: report.origin,
            url: report.url,
            reason: report.reason,
            detail: report.detail,
            candidates: report.candidates,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            pageKind: report.pageKind,
            permissionSource: report.permissionSource,
            accountSource: report.accountSource,
            stoppedAt: report.stoppedAt,
            unshown: report.unshown,
            registrationFill: report.registrationFill,
            amount: report.amount,
            e1: report.e1,
            e2: report.e2,
            previousUrl: report.previousUrl,
            laterSteps: report.laterSteps,
            laterPartial: report.laterPartial,
            laterMiss: report.laterMiss,
            startMiss: report.startMiss,
            unsent: report.unsent,
            frame: report.frame,
          },
          {
            source,
            // One line per reason per login-related page; a held tab refuses every frame on
            // its page, such as each ad frame. A page that gave up trying to start is news.
            level:
              report.repeat ||
              report.unrelated ||
              (QUIET_REFUSALS.has(report.reason) && report.detail !== "gave-up") ||
              (report.frame && report.reason === "tab-busy")
                ? "debug"
                : "info",
          },
        );
      else if (report.type === "start")
        void logger.log(
          "login.start",
          {
            origin: report.origin,
            url: report.url,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            layout: report.layout,
            layouts: report.layouts,
            route: report.route,
            variant: report.variant,
            account: report.account,
            candidates: report.candidates,
            item: report.itemId,
            ssoMiss: report.ssoMiss,
            fillOnly: report.fillOnly,
            fillMode: report.fillMode,
            fillExpired: report.fillExpired,
            permissionSource: report.permissionSource,
            startStep: report.startStep,
            startPartial: report.startPartial,
            startHandler: report.startHandler,
            list: report.click,
            listUsername: report.listMiss?.username,
            listEntries: report.listMiss?.entries,
            listMasked: report.listMiss?.masked,
            listSameDomain: report.listMiss?.sameDomain,
            listFits: report.listMiss?.fits,
            listEntryMiss: report.listMiss?.entryMiss,
            listBeside: report.listMiss?.beside,
            listNamed: report.listMiss?.named,
            listOther: report.listMiss?.other,
            listContinue: report.listMiss?.continue,
          },
          { source },
        );
      else if (report.type === "confirm-left")
        void logger.log(
          "login.confirm-left",
          {
            origin: report.origin,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            pageKind: report.pageKind,
            personSubmitted: report.personSubmitted,
            nextE1: report.nextE1,
            url: report.url,
          },
          { source },
        );
      else if (report.type === "attempt-closed")
        // Closing an unfinished watched result is its final problem line. A person
        // closing an ordinary running login is still info (ADR 0019).
        void logger.log(
          "login.attempt",
          {
            origin: report.origin,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            route: report.route,
            state: report.state,
            step: report.stepIndex,
            steps: report.stepCount,
            outcome: report.outcome,
            cause: report.cause,
            settled: report.settled,
            unsubmitted: report.unsubmitted,
            fillOnly: report.fillOnly,
            fillMode: report.fillMode,
            fillExpired: report.fillExpired,
            permissionSource: report.permissionSource,
          },
          { source, level: report.watched ? "warn" : "info" },
        );
      else if (report.type === "ask-ended")
        void logger.log(
          "login.ask-ended",
          {
            origin: report.origin,
            ask: report.ask,
            cause: report.cause,
            elsewhere: report.elsewhere,
          },
          { source },
        );
      else if (report.type === "popup")
        void logger.log(
          "login.popup",
          {
            origin: report.origin,
            choice: report.choice,
            candidates: report.candidates,
            ask: report.ask,
            paused: report.paused,
            held: report.held,
            rejectedElsewhere: report.rejectedElsewhere,
            frame: report.frame,
            recordState: report.recordState,
            recordOutcome: report.recordOutcome,
            pageReason: report.pageReason,
            url: report.url,
          },
          // Nothing offered to a tab without a login or a refused page is ordinary browsing.
          {
            source,
            ...(report.choice === "none" && !report.recordState && !report.pageReason
              ? { level: "debug" as const }
              : {}),
          },
        );
      else if (report.type === "detail-offer")
        void logger.log(
          "login.detail-offer",
          {
            origin: report.origin,
            detail: report.detail,
            listed: report.listed,
            otherAccount: report.left["other-account"],
            noValue: report.left["no-value"],
            notUsed: report.left["not-used"],
            review: report.left.review,
            vaultStale: report.left["vault-stale"],
            more: report.left.more,
          },
          { source },
        );
      else if (report.type === "route")
        void logger.log(
          "login.route",
          {
            origin: report.origin,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            layout: report.layout,
            route: report.route,
            used: report.used,
            held: report.held,
            why: report.why,
            outcome: report.outcome,
          },
          { source },
        );
      else if (report.type === "choice")
        void logger.log(
          "login.choice",
          { origin: report.origin, outcome: report.outcome, url: report.url },
          { source },
        );
      else if (report.type === "exception")
        void logger.log(
          "login.exception",
          {
            origin: report.origin,
            url: report.url,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            route: report.route,
            state: report.state,
            step: report.stepIndex,
            unsubmitted: report.unsubmitted,
            fillOnly: report.fillOnly,
            fillMode: report.fillMode,
            fillExpired: report.fillExpired,
            permissionSource: report.permissionSource,
            name: report.name,
            // Engine messages can quote input; only Pateat's own codes are kept.
            message:
              report.message && KNOWN_ERROR_CODES.has(report.message) ? report.message : undefined,
            stack: stackPositions(report.stack),
          },
          { source },
        );
      else if (report.type === "generation")
        void logger.log(
          "recipe.generate",
          {
            origin: report.origin,
            url: report.url,
            outcome: report.outcome,
            reason: report.reason,
            // For refused model output: which check refused it, and why.
            check: report.check,
            detail: report.detail,
            path: report.path,
            recipe: report.recipeId,
            baseRevision: report.baseRevision,
            takenOver: report.takenOver,
            notTakenOver: report.notTakenOver,
            page: report.page,
            pageKind: report.pageKind,
            signedIn: report.signedIn,
            registrationPage: report.registrationPage,
            ...requestTimes(report.timing),
          },
          // A login page without a matching vault item is common and not a problem, nor is
          // a page that is no list of accounts or any page without the service; a request
          // that failed is (ADR 0019).
          {
            source,
            level:
              report.outcome === "skipped" && debugSkips.has(report.reason ?? "")
                ? "debug"
                : report.outcome === "failed"
                  ? "warn"
                  : "info",
          },
        );
      else if (report.type === "judge")
        void logger.log(
          "recipe.judge",
          {
            origin: report.origin,
            url: report.url,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            route: report.route,
            verdict: report.verdict,
            reason: report.reason,
            takenOver: report.takenOver,
            watched: report.watched,
            codePage: report.codePage,
            rejudge: report.rejudge,
            addressOnly: report.addressOnly,
            completed: report.completed,
            disabledLeftOut: report.disabledLeftOut,
            notCompleted: report.notCompleted,
            emptyMiss: report.emptyMiss,
            moved: report.moved,
            stop: report.stop,
            beside: report.beside,
            ...requestTimes(report.timing),
          },
          // The answer follows, but `sent` is what is left when no answer came (ADR 0019).
          // A request that failed before the model is a problem; with no paired service
          // nothing was sent. A watched login that a judged page did not decide, or that has
          // no page left to judge, stays without a result (ADR 0027).
          {
            source,
            ...((report.verdict === "retry" && report.reason !== "not-connected") ||
            // A login completed though the judge could not decide (ADR 0029), or did not
            // complete only because its page's description left out a disabled field.
            report.completed ||
            report.notCompleted ||
            (report.watched &&
              (report.verdict === "unclear" ||
                report.verdict === "challenge" ||
                (report.verdict === "not-sent" && report.reason === "page-limit")))
              ? { level: "warn" as const }
              : {}),
          },
        );
      else if (report.type === "sample")
        void logger.log(
          "recipe.sample",
          {
            origin: report.origin,
            url: report.url,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            route: report.route,
            outcome: report.outcome,
            reason: report.reason,
          },
          // `sent` is what is left when no answer came; a sample the service already had, or
          // of a recipe it no longer holds (`gone`), changed nothing; a page it turned away
          // (`refused`) is worth seeing, and a failed request is a problem (ADR 0019).
          {
            source,
            level:
              report.outcome === "kept" || report.outcome === "refused"
                ? "info"
                : report.outcome === "failed"
                  ? "warn"
                  : "debug",
          },
        );
      else if (report.type === "move")
        void logger.log(
          "login.move",
          {
            origin: report.origin,
            url: report.url,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            route: report.route,
            reason: report.reason,
            frame: report.frame,
            kept: report.kept,
          },
          { source },
        );
      else if (report.type === "moved-code")
        void logger.log(
          "login.moved-code",
          {
            origin: report.origin,
            url: report.url,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            outcome: report.outcome,
            reason: report.reason,
          },
          { source },
        );
      else if (report.type === "state")
        void logger.log(
          "login.state",
          {
            origin: report.origin,
            url: report.url,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            route: report.route,
            decision: report.decision,
            errorStatus: report.errorStatus,
            // Only the signs that show, to keep the entry short.
            ...Object.fromEntries(
              (["s1", "s2", "s3", "s4", "s5", "f1", "f2", "e1", "e1Seen", "e2", "e3"] as const).map(
                (sign) => [sign, report[sign] || undefined],
              ),
            ),
            reshown: report.reshown,
            // Why S1 was not read as the form shown again, or no alert beside it counted.
            reshownMiss: report.reshownMiss,
            alertMiss: report.alertMiss,
            // Why an advance on its next step's own path was not confirmed (ADR 0013).
            advanceBefore: report.advanceBefore,
            advanceAfter: report.advanceAfter,
            advanceWhy: report.advanceWhy,
            advancePath: report.advancePath,
            settled: report.settled,
          },
          // Later pages of a settled attempt repeat what its first page showed.
          { source, level: report.settled ? "debug" : "info" },
        );
      else if (report.type === "code-wait")
        void logger.log(
          "login.code-wait",
          {
            origin: report.origin,
            url: report.url,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            outcome: report.outcome,
            channel: report.channel,
            via: report.via,
            reason: report.reason,
            waitedMs: report.waitedMs,
          },
          { source },
        );
      else if (report.type === "handler")
        void logger.log(
          "login.handler",
          {
            origin: report.origin,
            url: report.url,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            handler: report.handler,
            kind: report.kind,
            outcome: report.outcome,
            steps: report.steps,
            why: report.why,
          },
          { source },
        );
      else if (report.type === "entry")
        void logger.log(
          "login.entry",
          {
            origin: report.origin,
            url: report.url,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            outcome: report.outcome,
            reason: report.reason,
            detail: report.detail,
          },
          // ADR 0019's levels: a press and the first refusal of each reason on a document
          // are info, a page that names no path to return to (an entry page visited while
          // signed in), a press another document's check holds, and a repeated refusal are
          // debug. An entry that led nowhere is a problem, and its revision is now blocked
          // (ADR 0031).
          {
            source,
            level:
              report.outcome === "blocked"
                ? "warn"
                : report.outcome === "refused" &&
                    (report.repeat ||
                      report.reason === "no-return-target" ||
                      report.reason === "in-progress")
                  ? "debug"
                  : "info",
          },
        );
      else if (report.type === "switch")
        void logger.log(
          "login.switch",
          {
            origin: report.origin,
            url: report.url,
            stage: report.stage,
            outcome: report.outcome,
            reason: report.reason,
            detail: report.detail,
            purpose: report.purpose,
            source: report.source,
            learned: report.learned,
            clicks: report.clicks,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            makeDefault: report.makeDefault,
          },
          // A switch that could not log out is a problem the person sees in the popup too.
          { source, level: report.outcome === "failed" ? "warn" : "info" },
        );
      else if (report.type === "pause")
        // The person paused or resumed automatic login of a site, or a login picked in the
        // popup ended its pause (ADR 0062).
        void logger.log(
          "login.pause",
          {
            origin: report.origin,
            action: report.action,
            length: report.length,
            incognito: report.incognito,
            url: report.url,
          },
          { source },
        );
      else if (report.type === "windows")
        void logger.log(
          "login.windows",
          {
            origin: report.origin,
            url: report.url,
            outcome: report.outcome,
            reason: report.reason,
          },
          // A rule that could not be taken back leaves the site allowed until the next try.
          { source, level: report.outcome === "failed" ? "warn" : "info" },
        );
      else if (report.type === "opened-tab")
        void logger.log(
          "login.opened-tab",
          { origin: report.origin, url: report.url, reason: report.reason },
          { source },
        );
      else if (report.type === "timed-out")
        void logger.log(
          "login.timed-out",
          {
            origin: report.origin,
            url: report.url,
            outcome: report.outcome,
            reason: report.reason,
          },
          { source },
        );
      else if (report.type === "birth-date")
        void logger.log(
          "login.birth-date",
          {
            origin: report.origin,
            url: report.url,
            outcome: report.outcome,
            reason: report.reason,
          },
          { source },
        );
      else if (report.type === "identity-page")
        void logger.log(
          "login.identity-page",
          {
            origin: report.origin,
            url: report.url,
            outcome: report.outcome,
            reason: report.reason,
          },
          { source },
        );
      else if (report.type === "choice-press")
        void logger.log(
          "login.choice-press",
          {
            origin: report.origin,
            url: report.url,
            outcome: report.outcome,
            reason: report.reason,
          },
          { source },
        );
      else if (report.type === "repair")
        void logger.log(
          "recipe.repair",
          {
            origin: report.origin,
            url: report.url,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            outcome: report.outcome,
            reason: report.reason,
          },
          // A start page sent for repair is worth seeing; one not sent is logged for
          // evaluation at debug level (ADR 0041).
          { source, level: report.outcome === "due" ? "info" : "debug" },
        );
      else if (report.type === "unfit")
        void logger.log(
          "recipe.unfit",
          {
            origin: report.origin,
            url: report.url,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            route: report.route,
            outcome: report.outcome,
            reason: report.reason,
            detail: report.detail,
          },
          // A recipe the chosen item cannot run, whose repair is claimed or whose newer
          // revision is tried, is worth seeing (ADR 0058 A, amended by ADR 0041); one not due,
          // as within 3 days of the last for the route or on a passkey-only page that shows no
          // form (`no-form`), changed nothing; a claim that could
          // not be recorded is a problem.
          {
            source,
            level:
              report.outcome === "claimed" || report.outcome === "newer"
                ? "info"
                : report.outcome === "not-sent"
                  ? "warn"
                  : "debug",
          },
        );
      // A page a restarted worker admitted again logged its resumed login already.
      else if (!report.logged)
        void logger.log(
          "login.attempt",
          {
            origin: report.origin,
            url: report.url,
            recipe: report.recipeId,
            recipeRevision: report.recipeRevision,
            route: report.route,
            variant: report.variant,
            state: report.state,
            step: report.stepIndex,
            steps: report.stepCount,
            operation: report.operation,
            effect: report.effect,
            handler: report.handler,
            outcome: report.outcome,
            cause: report.cause,
            fieldIndex: report.fieldIndex,
            reason: report.reason,
            settled: report.settled,
            unconfirmed: report.unconfirmed,
            corrected: report.corrected,
            unsubmitted: report.unsubmitted,
            fillOnly: report.fillOnly,
            fillMode: report.fillMode,
            fillExpired: report.fillExpired,
            fillDone: report.fillDone,
            permissionSource: report.permissionSource,
            routeChange: report.routeChange,
            // A switch of layouts names both (ADR 0060).
            layout: report.layoutFrom === undefined ? undefined : report.branch,
            layoutFrom: report.layoutFrom,
            stop: report.stop,
            // Which sign-in method a login that ended used (ADR 0055, amended 2026-11-18).
            used: report.methods?.used,
            held: report.methods?.held,
            why: report.methods?.why,
            ssoChild: report.ssoChild,
            ...report.times,
            ...report.spans,
          },
          {
            source,
            // A watched result is provisional: only its terminal result is a problem.
            // A resumed attempt that changed nothing repeats what was already logged.
            // A fill-only login while its tab asks for an account ends by design without
            // pressing anything. A route change is kept for the log too (ADR 0034).
            level: report.repeat
              ? "debug"
              : (report.state === "blocked" &&
                    report.outcome === "cancelled" &&
                    report.reason === "fill-only") ||
                  // A submit that replaced the document leaves no receiver; any other
                  // unanswered message may be a fault, so it shows without debug logging.
                  (report.cause === "document-gone" && report.reason !== "no-receiver") ||
                  // A page left to the person, under a CAPTCHA or beside a failure the site
                  // showed for the address alone, explains a later challenge.
                  report.cause === "captcha-shown" ||
                  (report.cause === "sign-in-shown" && report.settled !== true)
                ? "info"
                : report.state === "blocked" ||
                    (report.settled && !report.watched) ||
                    // A failure the site showed, though the login goes on being watched.
                    (report.cause === "failure-shown" && report.outcome === "unknown-submit")
                  ? "warn"
                  : report.watched ||
                      report.state === "watching" ||
                      report.state === "authenticated" ||
                      report.state === "retryable" ||
                      report.routeChange !== undefined ||
                      report.layoutFrom !== undefined
                    ? "info"
                    : "debug",
          },
        );
    },
  }.login;
}
