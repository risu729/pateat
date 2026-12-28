import type { LoginAttemptMetadata } from "@pateat/contracts";

/**
 * Whether a tab's login that ended starts again by itself when its first step shows in a
 * new page of the tab (owner, 2026-12-19, ADR 0027): one that ended at a challenge, one that
 * left its page before it was over (`left`: its code page before the code came, owner,
 * 2026-12-24, ADR 0092, or its robot check, ADR 0029 amendment of 2026-12-28), or one with no
 * known result of a click that met a robot check, in the tab's page, that was not itself such
 * a restart. One with an account the person picked (`picked`) or switched to
 * asks, since a new start takes the site's usual account. So does one that saw a failure
 * shown (`failureShown`), which never submits again by itself (ADR 0029 amendment of
 * 2026-12-25). Any other asks, as before.
 */
export function startsAgain(login: LoginAttemptMetadata, picked = false, left = false): boolean {
  return (
    (left ||
      login.outcome === "challenge" ||
      login.outcome === "challenge-abandoned" ||
      (login.captcha?.step === login.stepIndex && login.outcome === "unknown-submit")) &&
    login.restarted !== true &&
    login.failureShown !== true &&
    !picked &&
    login.accountSwitched !== true &&
    login.document.frameId === 0 &&
    login.fillOnly !== true &&
    login.signInFill !== true
  );
}
