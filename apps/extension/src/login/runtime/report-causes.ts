import type { ExecutionDetail } from "../wire";

// The codes a login report gives for why and how, for the local log (ADR 0019): never a text or
// value of the page.

/**
 * Why a login's move to another origin did not complete it (ADR 0022): no step or second
 * factor fits the move, the account has no username to look for, the page went away or
 * could not be read, it shows a sign-in step or asked for a passkey, it never read
 * quiet twice, it is an error page, or its path names a sign-in
 * and nothing proved one (`unproven`), or the judge read a refusal there.
 */
export type MoveMiss =
  | "no-factor"
  | "no-vault-match"
  | "no-username"
  | "page-gone"
  | "robot-check"
  | "unreadable"
  | "sign-in-shown"
  | "passkey-request"
  | "not-quiet"
  | "error-page"
  | "unproven"
  | "judged-rejected";

/**
 * Why a page is not sent now: no paired service, its request is in flight, or a request
 * for it reached the model within the retry window (ADR 0016).
 */
export type GenerationHold = "not-connected" | "sending" | "sent";

/**
 * Why an advance whose next step is on its own path was not confirmed, for the log only
 * (ADR 0019): per next target, joined by `.`, its state just before the advance
 * (`TargetState`, or `unmeasured`), its state when the advance settled, and the check that
 * decided that (`TargetCheck`), and whether the page was on the step's path. Codes only.
 */
export type AdvanceMiss = {
  advanceBefore: string;
  advanceAfter: string;
  advanceWhy: string;
  advancePath: "same" | "other";
};

/**
 * How a login's account was chosen (ADR 0013, ADR 0021): the saved default, the only match,
 * a pick in the popup, an account switch's pick (ADR 0063), or the account the page set in
 * its input (ADR 0028), or the one the agent of a managed browser named (ADR 0093).
 */
export type AccountSource = "default" | "match" | "pick" | "switch" | "site-value" | "named";

/**
 * Why a login changed route (ADR 0034): to the `passkey` route because the page asked for
 * a passkey by itself (`page-request`); back to its password variant because that request
 * went away before the answer, or a press of the page's passkey button led to none
 * (`request-missing`), the page shows no passkey button (`button-missing`, amendment of
 * 2026-12-30), or the item could not answer it (`answer-failed`); or from the `passkey`
 * route to the `password` route of the layout its button led to, which asks for the account
 * first (`passkey-button`, ADR 0060 amendment of 2026-11-18). `identifier-first` is no
 * change of route: the `passkey` login types the account identifier with its recipe's
 * `password` route fills before its button, which the page kept disabled until then (ADR
 * 0027 amendment of 2026-12-11).
 */
export type RouteChange =
  | "identifier-first"
  | "passkey-button"
  | "page-request"
  | "request-missing"
  | "button-missing"
  | "answer-failed";

/**
 * What withdrew a running login's authorization (`POLICY_CHANGED`): a settings sync or a
 * save on the settings page; a settings revision other than the login's, or settings that
 * could not be read; a plan the
 * settings or vault no longer allow; a vault snapshot replaced before delivery; a
 * vault field that could not be read; or a recipe that no longer runs a resumed login.
 */
export type PolicyChangeCause =
  | "settings-synced"
  | "settings-saved"
  | "settings-revision"
  | "settings-unavailable"
  | "plan"
  | "vault-replaced"
  | "field-unavailable"
  // Automatic login of the site was paused (ADR 0062).
  | "paused"
  | "recipe-changed";

export type PolicyChange = { cause: PolicyChangeCause; reason?: string };

/**
 * Why a login failed or was cancelled, for the log (ADR 0019): its step's elements did not
 * show in time (`elements-timeout`), a code page neither submitted the code nor took the
 * click (`code-not-submitted`), no operation could be built (`no-operation`), the operation
 * no longer validated (`operation-invalid`), a field had no binding (`slot-unbound`), the
 * page did not answer or its answer failed its check (`no-answer`), a code page said it
 * submitted the code itself but no check confirmed it (`page-submitted`), the document
 * could not be reached, as when a submit replaced it (`document-gone`), the login's item
 * could not answer its page's own passkey request (`answer-failed`, ADR 0034), the page
 * showed a CAPTCHA, so its click was left to the person (`captcha-shown`, ADR 0029), the
 * page after an effect step settled as unknown while it still showed the sign-in form
 * (S1) with no failure that acted, or while the judge gate held it back for a route's
 * sign-in input it found there, even hidden (`sign-in-shown`, ADR 0029 and its amendment
 * of 2026-12-09), or while the page waits for the person after the `sent` route's press (its
 * amendment of 2026-12-25), the site had shown a sign of a failure, or its form again, after
 * a step of the login (`failure-shown`, the same amendment), the value of an identifier
 * split over several inputs did not fit them, so the page was left to the person
 * (`identifier-unfit`, ADR 0089), or the page's own reason
 * (`ExecutionDetail`), including the fixed check that rejected a fill (ADR 0010).
 */
export type StopCause =
  | "elements-timeout"
  | "answer-failed"
  | "code-not-submitted"
  | "no-operation"
  | "operation-invalid"
  | "slot-unbound"
  | "no-answer"
  | "page-submitted"
  | "document-gone"
  | "captcha-shown"
  | "sign-in-shown"
  | "failure-shown"
  | "identifier-unfit"
  | ExecutionDetail;
