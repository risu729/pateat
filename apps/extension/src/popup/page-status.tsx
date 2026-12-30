import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n";
import {
  Bug,
  CircleCheck,
  CircleStop,
  CircleX,
  Info,
  LoaderCircle,
  TriangleAlert,
} from "lucide-react";
import { Button } from "../options/button";
import type { ReactNode } from "react";
import { normalizeHostname } from "@pateat/contracts";
import type { StatusResponse } from "../login/choice-wire";
import { WindowPermissionLink, type WindowPermissionHost } from "./window-permission";
import type { CodeFillShown, CodeWaitShown, LinkOfferShown } from "../login/code-wait-wire";
import { DESCRIBED_WATCH_MAX_MS } from "../login/wire/constants";
import { LinkOfferActions, linkOfferText } from "./link-offer";
import { CodeFillAction } from "./code-fill";
import { codeFillText, codeNoticeText, codeWaitText, useCodeWaitClock } from "./code-wait";

type Status = Extract<StatusResponse, { ok: true }>;
export type StatusTone = "idle" | "busy" | "ok" | "warn" | "err";
export type StatusLine = { id: string; tone: StatusTone; text: string };

/** Why a login ended, in plain words; an outcome missing here shows as the log names it. */
const OUTCOMES: Record<string, string> = {
  "retry-limit": "the steps kept failing, and the retry limit was reached",
  "submission-limit": "the login was already submitted as often as allowed",
  "unknown-submit": "the page after submitting did not show whether it worked",
  "structural-mismatch": "the page did not match the recipe",
  timeout: "the page did not respond in time",
  "left-origin": "the tab moved to another site during the login",
  interrupted: "the page moved on before submitting, or Pateat restarted",
  "value-mismatch": "a value did not fit its input, so nothing was filled",
  "fill-rejected": "the page marked a filled input as invalid, so nothing was pressed",
  "wrong-account": "the page shows a different account from the one chosen",
  "account-switched": "the page showed another account, so the login switched accounts",
  "account-not-listed": "the list of accounts does not show this account",
  challenge: "the site asks for another step, such as a code",
  "challenge-abandoned": "the site's other step was not finished",
  "watch-abandoned": "no later page showed that the login finished",
  cancelled: "the login was cancelled",
  "policy-changed": "the settings or the vault changed during the login",
};
/**
 * Why a login ended after Pateat pressed keys on the page's software keyboard
 * (`keypad-pressed`, ADR 0067), where it differs from {@link OUTCOMES}.
 */
const KEYPAD_OUTCOMES: Record<string, string> = {
  "fill-rejected":
    "the page's software keyboard did not show a key Pateat pressed, so nothing more was pressed",
};
/** Outcomes that end a login without a failure (ADR 0038 item 4). */
const QUIET = new Set(["cancelled", "account-switched", "interrupted", "policy-changed"]);
/** Outcomes that are known but not a failure: the badge shows a yellow `!` for them. */
const UNSETTLED = new Set([
  "challenge",
  "unknown-submit",
  "challenge-abandoned",
  "watch-abandoned",
  "left-origin",
]);
/** Outcomes of a login that saw a failure and nothing since (ADR 0029, 2026-12-25). */
const FAILURE_OUTCOMES = new Set(["unknown-submit", "watch-abandoned"]);
/** Failures of the recipe itself, which Pateat does not make again on its own. */
const RECIPE_FAILURES = new Set(["structural-mismatch", "timeout", "retry-limit"]);

/**
 * A verification page's autofill for the tab's confirmed login (ADR 0035 delivery 3): while
 * it checks the page, and whether it filled anything once it ended.
 */
const CONFIRM_FILL: Record<string, string> = {
  "confirm-fill": "checking this page, and filling only its empty fields",
  "confirm-filled": "filled this page's empty fields; review them and press the button yourself",
  "confirm-fill-kept":
    "filled nothing, as this page's fields already had values; press the button yourself when ready",
  "confirm-fill-stopped": "stopped; check the page, vault and settings before continuing",
};

/** The saved password's fill into a registration page (ADR 0018 amendment of 2026-12-30). */
const REGISTRATION_FILL: Record<string, { tone: StatusTone; text: string }> = {
  "registration-fill": {
    tone: "busy",
    text: "This looks like a registration page. Pateat is filling in the saved password…",
  },
  "registration-filled": {
    tone: "warn",
    text: "This looks like a registration page, so Pateat filled in only the saved password, in both password fields, and pressed nothing. Check it, fill in the rest and press the button yourself.",
  },
  "registration-fill-stopped": {
    tone: "warn",
    text: "This looks like a registration page, but filling in the saved password stopped. Check the password fields and go on yourself.",
  },
};

/** Why the page's sign-in did not start a login, in plain words. */
const NOT_STARTED: Record<string, string> = {
  "logged-in": "this site is already logged in",
  "passkey-signed-in": "a passkey Pateat returned to this page is signing it in",
  "stopped-login": "the last login on this site stopped in this tab",
  "first-step-missing": "the sign-in form shows, but the recipe's first step was not found",
  "no-recipe-on-path": "no recipe of this site starts on this page",
  "account-asked": "Pateat waits for you to choose an account",
  "relogin-limit":
    "Pateat logged in to this site twice in the last 10 minutes; choose an account to log in again",
  "page-off": "verification filling is turned off for this site or profile",
  "confirm-unsupported":
    "the AI classified this page as a verification while signed in, or could not tell, and Pateat fills one by itself only for a login it confirmed in this tab and browser session; choose an account and press Fill to fill it now, or, if this is a sign-in page, revoke its recipe on the service's Sites page (/manage/sites) so the page is sent again",
  "account-ambiguous": "several accounts match; choose one to log in",
  paused: "automatic login is paused on this site; choose an account to log in",
  // In a private window whose automatic login is off (ADR 0062).
  "paused-private": "automatic login is off in private windows; choose an account to log in",
  "origin-busy": "another tab's login to this site is running or did not succeed",
  "tab-busy": "another login runs in this tab",
  "attempt-limit": "Pateat already holds as many login records as it can",
  "storage-unavailable": "Pateat could not save the login's state",
  "no-route": "the recipe has no way to log in with this vault item",
  // Deleted since it was saved (#2345).
  "item-missing":
    "the vault item saved for this site is not in the vault on this device; choose another account",
  // The settings page lists it among the items that could not be read (ADR 0006).
  "item-unreadable":
    "Pateat cannot read the vault item saved for this site; fix it in Bitwarden or choose another account",
  "entry-blocked": "the site's sign-in link or button was not pressed",
  "account-changed": "the chosen account changed",
  "master-password-reprompt":
    "this vault item asks for the master password first; enter it in the window Pateat opens",
  "field-unavailable":
    "the vault item's username could not be read, so its account cannot be found on the list",
};

/** Why a page was not sent to the AI, in plain words. */
const NOT_SENT: Record<string, string> = {
  sending: "another request for this page is already being sent to the AI",
  sent: "the AI was asked about this page within the last 10 minutes, so it is not asked again yet",
  "not-connected": "Pateat cannot use the sync service on this device",
  "no-vault-match": "no vault item matches this site",
  "vault-unavailable": "the vault could not be read",
  "connection-disabled": "the vault connection is turned off",
  "after-sign-in": "this page came right after a sign-in",
  "nothing-offered": "the page showed no sign-in form",
  paused: "automatic login is paused on this site",
  "paused-private": "automatic login is off in private windows",
};

const plain = (table: Record<string, string>, code: string, t: TFunction) =>
  Object.hasOwn(table, code) ? t(table[code] ?? code) : code;

/**
 * Why a login of a vault item without a password did not go on to its passkey (ADR 0036,
 * ADR 0049), in plain words, by the `password-empty:<why>` detail.
 */
const NO_PASSWORD: Record<string, string> = {
  "no-passkey": "the vault item has neither a password nor a passkey",
  // ADR 0007: the item's passkey is not used on a site listed by "Always for this site".
  "passkey-browser-site":
    "the vault item has no password, and Pateat leaves passkey requests on this site to the browser, as listed in its settings",
  "no-advance": "the vault item has no password, and the recipe has no way on without one",
  alternatives:
    "the vault item has no password, and Pateat goes on to a passkey only on a recipe with one way to sign in",
  "no-password-step":
    "the vault item has no password, and the recipe neither asks for one nor goes on to another page",
  "fills-lacking":
    "the vault item has no password, and the recipe needs another value the item lacks before it",
  "password-field":
    "the vault item has no password, and the account fills its password from another field",
  "later-start": "the vault item has no password, and this page asks for it",
  frame:
    "the vault item has no password, and Pateat goes on without one only in the page itself, not in a frame",
};
/**
 * Details whose item holds a usable passkey: only a discoverable one signs in, and only when
 * the page asks for a passkey by itself or the recipe has a passkey button (ADR 0027,
 * ADR 0034).
 */
const HELD_PASSKEY = new Set([
  "no-advance",
  "alternatives",
  "no-password-step",
  "fills-lacking",
  "password-field",
  "later-start",
]);

/**
 * Why a login of a vault item with a username and neither a password nor a passkey did not
 * take the `sent` route, which types the username and presses the button that makes the
 * site send a code or a sign-in link (ADR 0092), by the `sent-not-taken:<why>` detail.
 */
const SENT_NOT_TAKEN: Record<string, string> = {
  frame: "the sign-in form is in a frame",
  relogin: "this was an automatic login again after a logout",
  resumed: "the login was already running",
  "later-start": "the login started on a later page",
  chooser: "the page lists accounts to choose from",
  "sso-handoff": "the login hands on to a single sign-on provider",
  "sign-in-fill": "Pateat only fills this page",
  "method-picked": "another way to sign in was picked",
  "passkey-unknown": "the vault could not tell whether the item holds a passkey",
  "route-unfit": "the recipe's email step does not fit this item",
  "password-next": "the site asks for a password on its next page",
  "start-limit": "it already typed the username and went on twice in the last 10 minutes",
  "not-learnable": "the recipe has no step that types the username on its first page",
  "repair-not-due":
    "the recipe was sent to learn the button that sends the email less than 3 days ago",
  "repair-abstained": "the AI was asked to learn the button that sends the email, but named none",
  "repair-failed": "the AI was asked to learn the button that sends the email, but named none",
};

/** A refusal the badge shows as a failure, in plain words. */
function refusalText(refused: NonNullable<Status["refused"]>, t: TFunction): string {
  const { reason, detail } = refused;
  if (reason === "no-route" && detail?.startsWith("sent-not-taken:")) {
    const why = detail.slice("sent-not-taken:".length);
    const because = Object.hasOwn(SENT_NOT_TAKEN, why)
      ? t(SENT_NOT_TAKEN[why] ?? why)
      : why.startsWith("repair-")
        ? t("the recipe was not sent to learn the button that sends the email ({{why}})", {
            why: why.slice("repair-".length),
          })
        : why;
    return t(
      "the vault item has only a username, and Pateat did not have the site send a sign-in email: {{because}}",
      { because },
    );
  }
  if (reason === "no-route" && detail?.startsWith("password-empty")) {
    const why = detail.slice("password-empty:".length);
    const text = t(
      Object.hasOwn(NO_PASSWORD, why)
        ? (NO_PASSWORD[why] ?? "the vault item has no password")
        : "the vault item has no password",
    );
    return HELD_PASSKEY.has(why)
      ? t(
          "{{text}}. Pateat logs in with its passkey only when the passkey needs no username, and the page asks for a passkey or the recipe presses a passkey button",
          { text },
        )
      : text;
  }
  if (reason === "no-route")
    return `${t("the recipe has no way to log in with this vault item")}${detail ? ` (${detail})` : ""}`;
  return plain(NOT_STARTED, reason, t);
}

function recipeLines(status: Status, t: TFunction): StatusLine[] {
  const generation = status.generation;
  const what =
    generation?.page === "entry"
      ? t("the site's sign-in link or button")
      : generation?.page === "accounts"
        ? t("the site's list of accounts")
        : generation?.page === "continuation"
          ? t("the rest of the site's sign-in")
          : generation?.page === "repair"
            ? t("the site's changed sign-in page")
            : t("the site's sign-in page");
  const lines: StatusLine[] = [];
  if (status.recipe === "page")
    lines.push({ id: "recipe", tone: "idle", text: t("This site has a recipe for this page.") });
  else if (status.recipe === "other-paths")
    lines.push({
      id: "recipe",
      tone: "idle",
      text: t("This site has a recipe, but none starts on this page."),
    });
  else lines.push({ id: "recipe", tone: "idle", text: t("This site has no recipe yet.") });
  // Whether the request is still in flight comes from the badge's spin, which a stopped
  // worker does not leave behind.
  if (generation?.outcome === "sent" && status.asking)
    lines.push({
      id: "generation",
      tone: "busy",
      text: t("The AI is making a recipe for {{what}}…", { what }),
    });
  else if (generation?.outcome === "sent")
    lines.push({
      id: "generation",
      tone: "warn",
      text: t("A page was sent to the AI for {{what}}, and no answer was recorded.", { what }),
    });
  else if (generation?.outcome === "recipe")
    lines.push({
      id: "generation",
      tone: "ok",
      text: t("The AI made a recipe for {{what}}.", { what }),
    });
  else if (generation?.registrationPage)
    lines.push({
      id: "generation",
      tone: "warn",
      text: t(
        "The page sent to the AI looks like a registration page, so nothing was filled in there.",
      ),
    });
  else if (generation?.outcome === "abstained")
    lines.push({
      id: "generation",
      tone: "warn",
      text: t("The AI chose not to make a recipe for {{what}} ({{reason}}).", {
        what,
        reason: generation.reason ?? "abstained",
      }),
    });
  // A page not sent only has the line on its username below.
  else if (generation && generation.outcome !== "skipped")
    lines.push({
      id: "generation",
      tone: "err",
      text: t("The AI could not make a recipe for {{what}} ({{reason}}).", {
        what,
        reason: [generation.outcome, generation.reason].filter(Boolean).join(": "),
      }),
    });
  // "Log in now" sends the page again without the 10-minute wait (ADR 0088).
  if (generation?.outcome === "abstained" && generation.usernameTooLong)
    lines.push({
      id: "username-too-long",
      tone: "warn",
      text: t(
        "The saved username ({{length}} characters) did not fit the sign-in page's field (at most {{maxLength}} characters). Correct it in the vault, sync, then press Log in now.",
        generation.usernameTooLong,
      ),
    });
  // A recipe's page that was not sent for repair is sent on its next load.
  if (generation?.outcome === "skipped" && generation.usernameTooLong)
    lines.push({
      id: "username-too-long",
      tone: "warn",
      text: t(
        "The saved username ({{length}} characters) does not fit the sign-in page's field (at most {{maxLength}} characters). Correct it in the vault, sync, then reload the page.",
        generation.usernameTooLong,
      ),
    });
  // Another request, such as the judge's on a login's next page.
  if (status.asking && generation?.outcome !== "sent")
    lines.push({ id: "asking", tone: "busy", text: t("Waiting for an answer from the AI…") });
  // A site whose recipe starts elsewhere may still send this page. An older skip of this
  // page does not show beside its request in flight.
  if (
    status.recipe !== "page" &&
    status.page?.generationSkip &&
    !status.asking &&
    generation?.outcome !== "sent"
  )
    lines.push({
      id: "generation-skip",
      tone: "idle",
      text: t("Not sent to the AI: {{why}}.", {
        why: plain(NOT_SENT, status.page.generationSkip, t),
      }),
    });
  return lines;
}

function loginLines(status: Status, t: TFunction, now: number): StatusLine[] {
  // A refusal is kept only until a login of the tab moves on, so it came after any shown.
  const refusal: StatusLine[] = status.refused
    ? [
        {
          id: "refused",
          tone: status.refused.reason === "page-off" ? "idle" : "err",
          text: t("Pateat did not log in: {{why}}.", { why: refusalText(status.refused, t) }),
        },
      ]
    : [];
  // A sign-in form another site's page embeds is never logged in to there (ADR 0017); the
  // page does not say so by itself (ADR 0086).
  const frame: StatusLine[] = status.mismatchedFrame
    ? [
        {
          id: "frame-mismatch",
          tone: "idle",
          text: t(
            "Pateat does not log in to the sign-in form this page embeds from {{frame}}, because this page ({{page}}) does not match the vault item.",
            { frame: hostnameOf(status.mismatchedFrame.origin), page: hostnameOf(status.origin) },
          ),
        },
      ]
    : [];
  // A code the login waits for says what it waits for in place of "Logging in…" (ADR
  // 0092); a code that came and was not typed is said once, after the login's own line.
  const waiting: StatusLine[] = status.codeWait
    ? codeWaitLines(status.codeWait, now, t)
    : attemptLines(status, t);
  const notice: StatusLine[] = status.codeNotice
    ? [{ id: "code-notice", tone: "warn", text: codeNoticeText(status.codeNotice, t) }]
    : [];
  return [...waiting, ...notice, ...refusal, ...frame];
}

/**
 * What the tab waits for, or what it asks the person about: a link of another domain, or
 * whether to fill in the code of a page that may move money.
 */
function codeWaitLines(wait: CodeWaitShown, now: number, t: TFunction): StatusLine[] {
  if (wait.offer) return [{ id: "link-offer", tone: "warn", text: linkOfferText(wait.offer, t) }];
  return [
    ...(wait.fill?.arrived
      ? []
      : [{ id: "code-wait", tone: "busy", text: codeWaitText(wait, now, t) } as const]),
    ...(wait.fill
      ? [{ id: "code-fill", tone: "warn", text: codeFillText(wait.fill, t) } as const]
      : []),
  ];
}

/** An origin's hostname, as the popup names a site. */
export function hostnameOf(origin: string): string {
  const { hostname } = new URL(origin);
  return normalizeHostname(hostname) ?? hostname;
}

/** The page's verification autofill, beside the login it fills for (ADR 0035). */
function confirmLines(status: Status, t: TFunction): StatusLine[] {
  const reason = status.page?.reason ?? "";
  const registration = Object.hasOwn(REGISTRATION_FILL, reason) && REGISTRATION_FILL[reason];
  if (registration)
    return [{ id: "registration-fill", tone: registration.tone, text: t(registration.text) }];
  const code = [status.page?.reason, status.page?.notStarted].find(
    (entry) => entry !== undefined && Object.hasOwn(CONFIRM_FILL, entry),
  );
  return code
    ? [
        {
          id: "confirm-fill",
          tone: code === "confirm-fill-stopped" ? "warn" : "idle",
          text: t("Verification autofill: {{why}}.", { why: plain(CONFIRM_FILL, code, t) }),
        },
      ]
    : [];
}

function attemptLines(status: Status, t: TFunction): StatusLine[] {
  const login = status.login;
  if (!login) {
    if (status.refused) return [];
    // A verification page's autofill says how it went.
    const confirm = confirmLines(status, t);
    if (confirm.length) return confirm;
    // A refusal is the page's latest word; a sign-in input that did not start is logged
    // while the page only watches.
    const why = status.page?.state === "denied" ? status.page.reason : status.page?.notStarted;
    // A page of a site with no recipe is ordinary browsing: the recipe line says enough.
    if (!why || why === "recipe-not-found") return [];
    return [
      {
        id: "login",
        tone: "idle",
        text: t("No login started: {{why}}.", { why: plain(NOT_STARTED, why, t) }),
      },
    ];
  }
  if (login.signInFill) {
    if (login.fillExpired)
      return [
        {
          id: "login",
          tone: "idle",
          text: t(
            "Autofill stopped after {{minutes}} minutes. Reload the page or choose an account to continue.",
            { minutes: DESCRIBED_WATCH_MAX_MS / 60_000 },
          ),
        },
      ];
    // Filled with nothing left to fill: the person goes on as the line says.
    if (login.state !== "blocked" || login.fillDone)
      return [
        {
          id: "login",
          tone: "idle",
          text: t(
            "Autofill only: Pateat may fill sign-in fields and presses nothing. Continue the site's steps yourself.",
          ),
        },
      ];
    const why = plain(OUTCOMES, login.outcome ?? "cancelled", t);
    return [
      {
        id: "login",
        tone: "idle",
        text: t("Autofill stopped: {{why}}. Nothing was pressed.", { why }),
      },
    ];
  }
  if (login.state === "authenticated")
    return [
      login.unconfirmed
        ? { id: "login", tone: "warn", text: t("The login could not be confirmed.") }
        : { id: "login", tone: "ok", text: t("Logged in.") },
      ...confirmLines(status, t),
    ];
  const outcome = login.outcome ?? "";
  // What the site answered, which says more than that its form still shows, but less than a
  // failure the page showed or a window Chrome may have blocked.
  if (
    login.errorPage &&
    outcome === "unknown-submit" &&
    login.cause !== "failure-shown" &&
    !login.passkeyFormShown
  )
    return [
      {
        id: "login",
        tone: "warn",
        text: t(
          "The site answered the sign-in with an error (HTTP {{status}}), so the login could not be confirmed. Try again on the page later.",
          { status: login.errorPage },
        ),
      },
    ];
  // Said at once, and kept after the login's watch ends (ADR 0029). A refused password is
  // the usual reason, but the site did not say so.
  if (login.formShown && outcome === "unknown-submit")
    return [
      {
        id: "login",
        tone: "warn",
        text: t(
          "The login could not be confirmed: the sign-in form still showed after submitting. Check the username and password saved in the vault item.",
        ),
      },
    ];
  // Only that it may have happened: a blocked window gives an extension no event (ADR 0029
  // amendment of 2026-12-26). The site's own error, if any, may be about that window. The
  // worker says so of the page as it shows now, also while its passkey button still holds the
  // login and once that hold ended as `challenge`: the site asks for no other step then.
  const windowHint: StatusLine[] = login.passkeyFormShown
    ? [
        {
          id: "login-window",
          tone: "warn",
          text: t(
            "The passkey was sent, but the sign-in form still shows. Chrome may have blocked a window the site tried to open: if the address bar shows a blocked pop-up icon, allow pop-ups for this site there and log in again.",
          ),
        },
      ]
    : [];
  if (windowHint.length && login.cause !== "failure-shown") return windowHint;
  // A result that settled as unknown is watched as after a `challenge` (ADR 0027).
  if (login.cause === "failure-shown" && FAILURE_OUTCOMES.has(outcome))
    return [
      {
        id: "login",
        tone: "err",
        text: t(
          "The site showed an error after the sign-in. Pateat does not press sign-in again by itself; sign in on the page, or choose an account under Log in now.",
        ),
      },
      ...windowHint,
    ];
  if (login.state === "watching" || (login.state === "reconciling" && login.settled))
    return [
      {
        id: "login",
        tone: "warn",
        text:
          outcome === "challenge"
            ? t("Waiting for you to finish the site's other step, such as a code.")
            : t("The result is not known yet; the next pages are checked for it."),
      },
    ];
  if (login.state !== "blocked") return [{ id: "login", tone: "busy", text: t("Logging in…") }];
  // A login that only fills the form while the tab asks for an account ends by design
  // before anything that would press a button (ADR 0021 D); a page or person that cancelled
  // it first ends the same way, so the line names the mode rather than claiming a filled
  // form.
  if (login.fillOnly && outcome === "cancelled" && !login.cause)
    return [
      {
        id: "login",
        tone: "idle",
        text: t(
          "While this tab asks for an account, Pateat only fills the sign-in form and presses nothing; sign in when you are ready.",
        ),
      },
    ];
  const why =
    outcome === "policy-changed" && login.cause === "paused"
      ? t("automatic login of this site was paused") // ADR 0062
      : outcome
        ? plain(
            login.cause === "keypad-pressed" && outcome in KEYPAD_OUTCOMES
              ? KEYPAD_OUTCOMES
              : OUTCOMES,
            outcome,
            t,
          )
        : t("no reason was recorded");
  const lines: StatusLine[] = [
    QUIET.has(outcome)
      ? { id: "login", tone: "idle", text: t("The login stopped: {{why}}.", { why }) }
      : UNSETTLED.has(outcome)
        ? // As the icon's title says for these (ADR 0038): not a failure, only unknown.
          {
            id: "login",
            tone: "warn",
            text: t("The result of the login is not known: {{why}}.", { why }),
          }
        : { id: "login", tone: "err", text: t("The login did not succeed: {{why}}.", { why }) },
  ];
  if (RECIPE_FAILURES.has(outcome))
    lines.push({
      id: "login-recipe",
      tone: "idle",
      text: t("This recipe is not made again automatically."),
    });
  // The field holds the characters of the keys pressed before the stop, which no step
  // clears (ADR 0067).
  if (login.cause === "keypad-pressed")
    lines.push({
      id: "login-keypad",
      tone: "warn",
      text: t(
        "Pateat pressed keys on the page's software keyboard before it stopped. Reload the page before you enter the value.",
      ),
    });
  return lines;
}

/**
 * The popup's page section as lines (ADR 0038): the site's recipe and the AI's last answer
 * for it, then the tab's last login on the page, or the code it waits for at `now` (ADR
 * 0092). Codes without a plain sentence show as the log names them; no value, recipe step
 * or query ever shows.
 */
export function pageStatusLines(
  status: Status,
  t: TFunction = i18n.t.bind(i18n),
  inPrivate = false,
  now: number = Date.now(),
): StatusLine[] {
  const shown = inPrivate ? privateStatus(status) : status;
  return [...recipeLines(shown, t), ...loginLines(shown, t, now)];
}

/**
 * In a private window whose automatic login is off, a `paused` page is paused by that
 * setting, not by a pause of the site (ADR 0062), so its lines say so.
 */
function privateStatus(status: Status): Status {
  const swap = (code: string | undefined) => (code === "paused" ? "paused-private" : code);
  const { page, refused } = status;
  const swapped: Status = { ...status };
  if (page) {
    const next: NonNullable<Status["page"]> = { ...page };
    for (const key of ["reason", "notStarted", "generationSkip"] as const) {
      const code = swap(page[key]);
      if (code !== undefined) next[key] = code;
    }
    swapped.page = next;
  }
  if (refused) swapped.refused = { ...refused, reason: swap(refused.reason) ?? refused.reason };
  return swapped;
}

const ICONS = {
  idle: Info,
  busy: LoaderCircle,
  ok: CircleCheck,
  warn: TriangleAlert,
  err: CircleX,
} as const;

/**
 * The popup's "This page" section: the page's status when the worker describes the page,
 * then what else the popup offers for it, such as its personal details (ADR 0061). Without
 * `onOpenDiagnostics`, as when settings hide the page's status, it shows no log link.
 */
export function PageStatusSection({
  status,
  codeWait: hiddenCodeWait,
  inPrivate = false,
  children,
  onOpenDiagnostics,
  onStopCodeWait,
  onOpenLinkOffer,
  onFillCode,
  busy = false,
  windowPermission,
}: {
  status: Status | undefined;
  /**
   * The code the tab's login waits for while the settings hide the page's status (ADR
   * 0092): its line and Stop still show, as it is what the tab does now.
   */
  codeWait?: CodeWaitShown | undefined;
  children?: ReactNode;
  /** Stops the code the tab's login waits for (ADR 0092), offered while it waits. */
  onStopCodeWait?: (() => void) | undefined;
  /** Opens the sign-in link from another domain the person is asked about (ADR 0092). */
  onOpenLinkOffer?: ((offer: LinkOfferShown, always: boolean) => void) | undefined;
  /** Fills in the code of a page that may move money (ADR 0035 amendment of 2026-12-25). */
  onFillCode?: ((fill: CodeFillShown) => void) | undefined;
  /** Another change of the popup runs, so its controls wait. */
  busy?: boolean;
  /** The tab is in a private window whose automatic login is off (ADR 0062). */
  inPrivate?: boolean;
  onOpenDiagnostics?: (() => void) | undefined;
  /** For the way to allow a window that Chrome may have blocked (ADR 0009). */
  windowPermission?: WindowPermissionHost | undefined;
}) {
  const { t } = useTranslation(undefined, { i18n });
  const codeWait = status ? status.codeWait : hiddenCodeWait;
  // The display timer redraws the wait's minutes left as they change; the status reads
  // only give the wait and its expiry.
  const now = useCodeWaitClock(codeWait?.expires);
  const lines: StatusLine[] = status
    ? pageStatusLines(status, t, inPrivate, now)
    : codeWait
      ? codeWaitLines(codeWait, now, t)
      : [];
  return (
    <section className="popup-section" aria-labelledby="popup-page-heading">
      <h2 id="popup-page-heading">{t("This page")}</h2>
      {(status || lines.length > 0) && (
        <ul id="popup-page-status" className="popup-lines" aria-live="polite">
          {lines.map((line) => {
            const Icon = ICONS[line.tone];
            return (
              <li
                key={line.id}
                id={`popup-page-${line.id}`}
                className={`popup-line popup-line--${line.tone}`}
              >
                <Icon size={16} strokeWidth={2} aria-hidden="true" />
                <span>{line.text}</span>
              </li>
            );
          })}
        </ul>
      )}
      {windowPermission && lines.some(({ id }) => id === "login-window") && (
        <WindowPermissionLink host={windowPermission} />
      )}
      {codeWait && onStopCodeWait && (
        <Button
          id="popup-stop-code-wait"
          type="button"
          variant="outline"
          className="w-full gap-2"
          disabled={busy}
          focusableWhenDisabled={busy}
          onClick={onStopCodeWait}
        >
          <CircleStop size={16} strokeWidth={2} aria-hidden="true" />
          {t("Stop waiting")}
        </Button>
      )}
      {/* Below Stop, so an offer that comes while the popup is open never puts Open where Stop
          was: its longer line only moves Stop down. */}
      {codeWait?.offer && onOpenLinkOffer && (
        <LinkOfferActions t={t} offer={codeWait.offer} busy={busy} onOpen={onOpenLinkOffer} />
      )}
      {codeWait?.fill && onFillCode && (
        <CodeFillAction t={t} fill={codeWait.fill} busy={busy} onFill={onFillCode} />
      )}
      {children}
      {onOpenDiagnostics && (
        <div>
          <a
            id="popup-open-diagnostics"
            href="diagnostics.html"
            className="popup-link popup-link--icon"
            onClick={(event) => {
              event.preventDefault();
              onOpenDiagnostics();
            }}
          >
            <Bug size={16} strokeWidth={2} aria-hidden="true" />
            {t("Open the detailed log")}
          </a>
        </div>
      )}
    </section>
  );
}
