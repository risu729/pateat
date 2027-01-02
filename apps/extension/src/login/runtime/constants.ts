import { DESCRIBED_WATCH_MAX_MS, HELD_CLICK_WAIT_MS } from "../wire";

/**
 * Automatic logins of a site that may end `authenticated` within `RELOGIN_WINDOW_MS`; the
 * next one asks for an account instead (`relogin-limit`, ADR 0062).
 */
export const RELOGIN_LIMIT = 2;

export const RELOGIN_WINDOW_MS = 10 * 60_000;

/**
 * How long no other login starts by itself at a code page of a site after such a login
 * started or ended (ADR 0049 amendment of 2026-12-24; for one that
 * failed, owner 14:59 UTC).
 */
export const CODE_START_HOLD_MS = 10 * 60_000;

/**
 * How long another tab's login that has not succeeded holds its origin after its record
 * last changed (ADR 0022, owner's choice on 2026-10-12).
 */
export const HOLD_MS = 5 * 60_000;

/**
 * How often a login page offered for generation is read before it counts as one that
 * cannot be described, and how long apart: a form rendered in steps or fading in settles
 * meanwhile, for about nine seconds after the page offers itself (ADR 0016).
 */
export const EXTRACT_READS = 10;

/**
 * At most this many matching items' usernames are looked for in a page's header or
 * navigation for its generation request's `signedIn` hint (ADR 0035), one page read each.
 */
export const MAX_HINT_USERNAMES = 8;

export const EXTRACT_RETRY_MS = 1000;

/** How soon after a sign-in (a password, code or passkey) the tab's next page counts as right after it (ADR 0028). */
export const AFTER_SIGN_IN_MS = 60_000;

/**
 * How long after the person's own sign-in step in a tab a conditional request that names
 * its credentials still follows it (ADR 0034 amendment of 2026-11-17).
 */
export const PERSON_STEP_MS = 60_000;

/**
 * How long after another tab's login of an origin authenticated a list of accounts showing
 * on it is not sent for generation (ADR 0028, owner 2026-10-17).
 */
export const SIGNED_IN_ELSEWHERE_MS = 60 * 60_000;

/**
 * How long a page that showed a signed-in marker while nobody was known to be signed in
 * proves no watched login (ADR 0029 amendment of 2026-12-30).
 */
export const SEEN_MARKER_MS = 30 * 60_000;

/**
 * How far apart the pages Pateat does not fill (ADR 0035) and the new page of a move to
 * another origin of the site (ADR 0022) are read while they render.
 */
export const SIGN_IN_RECHECK_MS = 1000;

/**
 * The longest the sign-in state of a page whose document is still loading waits for its
 * `load` event before it is read again (ADR 0029, amended 2026-11-03): only the bound of
 * that wait, which a page that loads ends at once (ADR 0082).
 */
export const SIGN_IN_LOAD_WAIT_MS = 10_000;

/**
 * How long after a login completed its document showing the sign-in form again corrects
 * the result instead of being taken for a logout (ADR 0029, amended 2026-11-03): the tab
 * then asks for an account, as after a refused password, rather than logging in again.
 */
export const RESULT_CORRECTION_MS = 30_000;

/**
 * How soon after a passkey answer, or after a password login's last effect step, a move to
 * another origin of that site may complete (ADR 0022), and a new document may be the site's
 * answer to the step, read for a sign-in form shown again (ADR 0029).
 */
export const SITE_MOVE_MS = 30_000;

/**
 * The longest a login waits for the site's answer to a step (ADR 0022, amended 2026-11-03):
 * the waits kept in memory, as for a held click's button (`HELD_CLICK_WAIT_MS`) or for the
 * tab's next page after a page of another origin asked for a passkey, decide before it. It
 * bounds a wait that a worker stop lost, which then ends when it ran out, however much later
 * that is noticed.
 */
export const SITE_WAIT_MS = HELD_CLICK_WAIT_MS + SITE_MOVE_MS;

/** The `browser.alarms` alarm that wakes the worker when such a wait runs out. */
export const LOGIN_SITE_WAIT_ALARM = "pateat.login-site-wait";

/**
 * The alarm that wakes a stopped worker once the pop-ups allowed for a press end (ADR 0009
 * amendment of 2026-12-26). They end `SITE_MOVE_MS` after it, which is also Chrome's shortest
 * alarm delay. One set for a rule with less time left, as when another login's rule ended
 * first, fires that delay after it was set, so up to that much late; it counts only for a
 * worker that stopped meanwhile.
 */
export const LOGIN_WINDOWS_ALARM = "pateat.login-windows";

/**
 * How long after the passkey bridge answered a tab's top document outside a login no new
 * automatic login starts on that page: the assertion is the page's sign-in, and the site
 * moves on by itself. A form still showing after it is read as the site's refusal, as for
 * a login's own answer (ADR 0034 rule 6).
 */
export const PASSKEY_SIGN_IN_MS = 15_000;
/**
 * How long after such an answer a sign-in form on the same page means that the site did not
 * take the passkey (ADR 0034, amended 2026-12-25); later it may be a new sign-in, as after a
 * logout in place.
 */
export const PASSKEY_REFUSED_MS = 10 * 60_000;

export const PASSKEY_SIGNED_IN = "passkey-signed-in";

/** How long a master password typed for a re-prompt item lets its document's login start. */
export const REPROMPT_GRANT_MS = 60_000;

/** Readings of that move's new page once it has loaded, a second apart, before it must be quiet. */
export const SITE_MOVE_READINGS = 5;

/**
 * How long a login stays watched after its result stopped at `challenge` or settled as
 * unknown (ADR 0027, owner's choice on 2026-10-12).
 */
export const WATCH_MS = DESCRIBED_WATCH_MAX_MS;

/**
 * How long after a login's watch began the page after the one that stopped it, as a robot
 * check the person solved late, may still start one more watch (ADR 0027 amendment of
 * 2026-12-25).
 */
export const WATCH_RENEW_MS = 60 * 60_000;

/**
 * How many times one document of a watched login is asked to say it shows something after
 * a judged page there described nothing (ADR 0027 amendment of 2026-11-04), or that a
 * modal dialog in front of the route's closed sign-in dialog closed (ADR 0029 amendment
 * of 2026-12-10), in all.
 */
export const DESCRIBED_WATCHES = 3;
/**
 * How many times one watched document is asked to say its code field changed (ADR 0027
 * amendment of 2026-11-17): each change it reports is read once, so a dialog that keeps
 * swapping its pages is read a bounded number of times.
 */
export const CODE_WATCHES = 4;

/**
 * How long each new page of a watched login's tab is read before a reading that shows no
 * sign-in is acted on or the page is judged, as the result of a click is (ADR 0027). A
 * signed-in marker or a `signed-in` reading of the loaded document completes the login as
 * soon as it shows (ADR 0029, amended 2026-11-03); only the other readings wait for it.
 */
export const WATCH_SETTLE_MS = 3000;

/** How far apart a watched login's new page is read meanwhile, as a result's poll is. */
export const WATCH_POLL_MS = 50;

/**
 * How long a page must show where the login began before a login that met a robot check ends
 * there and starts again (ADR 0029 amendment of 2026-12-28): longer than a page takes to go
 * on after a sign-in whose form it already closed.
 */
export const CAPTCHA_LEFT_MS = 5000;

/** A tab presses a sign-in entry at most once in this time (ADR 0031). */
export const ENTRY_PRESS_MS = 10 * 60_000;

/**
 * A tab leaves a page that says its session timed out at most once in this time (ADR 0031
 * amendment of 2026-12-28): a tab left open at night on a site that moves it there every 20
 * minutes logs in once more, not until the morning.
 */
export const TIMED_OUT_PRESS_MS = 12 * 60 * 60_000;

/** How soon after a press the next page must show: a new document or a URL change. */
export const ENTRY_NEXT_PAGE_MS = 10_000;

/**
 * An account switch's waits (ADR 0063): how often the tab is looked at after a click, how
 * long a page that stays the same must be quiet before it counts as settled, as when a menu
 * opened, how long the tab may take to settle at all, and how long its sign-in input is
 * waited for once it did.
 */
export const SWITCH_POLL_MS = 250;

export const SWITCH_QUIET_MS = 1500;

export const SWITCH_SETTLE_MS = 15_000;

export const SWITCH_CHECK_MS = 1500;

/**
 * How long a page's own conditional passkey request waits for a login of its document to
 * start before it is handed on (ADR 0034).
 */
export const REQUEST_START_WAIT_MS = 3000;
/**
 * How long a new document that followed the press of a code's send button may take to show
 * the code's input again (ADR 0092 amendment of 2026-12-25).
 */
export const CODE_FIELD_WAIT_MS = 3000;

/**
 * Longest a conditional request waits for its login to end, or for a pick while its tab
 * asks for an account (ADR 0021 D); it is then withheld, so a login that runs that long never meets another provider's prompt
 * (ADR 0034). One that waits this long for a pick in an ordinary popup choice is handed on.
 */
export const REQUEST_PARK_MS = 4 * 60_000;

/**
 * How long the `passkey` route waits for its page's own request before it falls back, and
 * a login of an item without a password waits at its stop (ADR 0036).
 */
export const REQUEST_WAIT_MS = 3000;

/**
 * How long the start page's sign-in form may still show in the document after the
 * `passkey` route answered its request, before the login falls back (ADR 0034), and the
 * form after an answer at a login's stop, before it ends (ADR 0036). So may a pressed passkey
 * button after the answer to its request (`leftAfterAnswer`).
 */
export const REQUEST_HOLD_MS = 15_000;

/** Internal: admit again, because an account choice was saved while admitting (ADR 0022). */
export const CHOICE_SAVED = "choice-saved";

export const probeMode = import.meta.env.MODE === "probe";

/** How many of an unconfirmed in-place advance's next targets the log names (ADR 0019). */
export const ADVANCE_LOG_TARGETS = 4;

/**
 * How long the page after a recipe's final `advance` step must keep showing a sign-in input,
 * on one path, before it is sent to continue the recipe (ADR 0018).
 */
export const CONTINUATION_STABLE_MS = 1000;

/**
 * How long a later document of the login waits for the continuation its earlier document
 * asked for (ADR 0018); the request itself gives up after 90 seconds.
 */
export const CONTINUATION_WAIT_MS = 100_000;

/** Custom-field values read for their shapes per generation request (ADR 0027). */
export const MAX_CUSTOM_SHAPE_READS = 32;
