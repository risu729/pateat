/**
 * How many times a document announces a ready first step before it waits until the form
 * goes, each try about half a second after a refusal that may pass, such as a stale
 * announcement. The worker counts them to log the page giving up (ADR 0019).
 */
export const START_TRIES = 4;
/**
 * How long apart a document's tries of one start may be to count together. The worker
 * cannot see the form go and come back between tries, so the count is an estimate: a
 * short window keeps a form that flickers from counting as one that gave up.
 */
export const START_TRY_WINDOW_MS = 2000;
/** How long a started attempt waits for a fill or click step's elements (owner-approved). */
export const LOGIN_STEP_WAIT_MS = 10000;
/**
 * How long the page after an entry press may take to show its sign-in (ADR 0031 amendment
 * of 2026-12-25): longer than a step's wait, as Microsoft's page shows "Trying to sign you
 * in" for about 12 seconds before its email field when its look for accounts gets no answer.
 */
export const ENTRY_SIGN_IN_WAIT_MS = 20_000;
/**
 * How long an account switch waits for the page to react to a logout control it found by
 * its words before the page goes to the model (ADR 0063, owner 2026-10-23).
 */
export const LOGOUT_REACTION_MS = 5000;
/**
 * How long a page is left unjudged while a held click's button still shows (ADR 0027): a
 * handler's, such as "Use security key", or the `passkey` route's, such as "Sign in with a
 * passkey", during a WebAuthn exchange; the passkey chooser's limit.
 */
export const HELD_CLICK_WAIT_MS = 120_000;
/**
 * How long a login waits for the person to solve a CAPTCHA (ADR 0029, S4): a click left to
 * them under one, and a result read while one shows; a code wait's 10 minutes, as a code
 * the site sends once the person presses its button still comes to the login (ADR 0029
 * amendment of 2026-12-19, owner 08:42:59 UTC).
 */
export const CAPTCHA_WAIT_MS = 10 * 60_000;
/**
 * The longest one `login.state` waits in the page for an unsolved CAPTCHA to pass or go
 * (`captchaWithinMs`, ADR 0029 amendment of 2026-12-26): the page re-checks it only when it
 * changes, and the worker reads the page again at least this often while the person has
 * not solved it, however long that wait lasts.
 */
export const CAPTCHA_ROUND_MS = 60_000;
/** The longest a `login.extract.watch` lasts: a watched login's 10 minutes (`WATCH_MS`, ADR 0027). */
export const DESCRIBED_WATCH_MAX_MS = 10 * 60_000;
/**
 * The longest a `login.sent-code.watch` lasts: a code wait's 10 minutes and the clock slack
 * the worker allows past it (ADR 0092).
 */
export const SENT_CODE_WATCH_MAX_MS = 11 * 60_000;
