export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const LOG_RETENTION_MS = 14 * 24 * HOUR_MS;
export const DEBUG_RETENTION_MS = 24 * HOUR_MS;
export const DEBUG_LOGGING_MS = 24 * HOUR_MS;
/**
 * In development and testing builds, debug logging once turned on stays on until it is
 * turned off rather than for {@link DEBUG_LOGGING_MS}, so the detail of a login that goes
 * wrong is there (owner, 2026-10-18). A release build (`PATEAT_RELEASE=true` at build
 * time) leaves it off, and reads a stored {@link DEBUG_UNTIL_TURNED_OFF} as off.
 */
export const DEBUG_STAYS_ON = PATEAT_DEBUG_STAYS_ON;
/** The stored deadline of debug logging that stays on until it is turned off. */
export const DEBUG_UNTIL_TURNED_OFF = 8_640_000_000_000_000;
/**
 * `debug` and `info` entries kept at most; the oldest `debug` entries go first. About 14
 * days at an estimated 1,000 a day on a testing day (ADR 0019).
 */
export const LOG_ENTRY_LIMIT = 14_000;
/** `warn` and `error` entries have their own allowance, so routine entries cannot evict them. */
export const LOG_PROBLEM_LIMIT = 1_000;
export const PRUNE_EVERY_WRITES = 500;
/**
 * Events other than `debug` and a login attempt's state changes caused by a web page, per
 * tab and origin; a login writes 6 to 8.
 */
export const PAGE_EVENTS_PER_MINUTE = 30;
/**
 * A login attempt's state changes (`login.attempt` other than `debug`) per tab and origin,
 * counted on their own so a long login still logs how it ended; one attempt writes a few.
 */
export const PAGE_ATTEMPT_EVENTS_PER_MINUTE = 60;
/**
 * `debug` events caused by a web page, per tab and origin, counted on their own. One
 * login with a second factor writes over 20 step lines in its first 15 seconds
 * (app.notion.com, 2026-11-04), so debug logging keeps a few logins' detail a minute.
 */
export const PAGE_DEBUG_EVENTS_PER_MINUTE = 120;
export const MAX_FIELD_LENGTH = 512;
export const TRUNCATED = "[truncated]";

/**
 * How a field is checked and recorded:
 * - `code`: a Pateat state or reason code.
 * - `name`: an `Error` class name.
 * - `count`, `time`: non-negative integers.
 * - `flag`: a boolean.
 * - `revision`: a build revision or version.
 * - `recipe`: a recipe ID from the service.
 * - `origin`, `rpId`: recorded in full only for sites the settings or recipes name.
 * - `connection`, `item`: always pseudonyms.
 * - `stack`: extension script positions such as `background.js:12:345`.
 * - `url`: a page URL's path with its query's and fragment's parameter names but no values,
 *   kept only when the entry's `origin` is the URL's own and is recorded in full
 *   (ADR 0019); cut at the field length.
 */
export type FieldKind =
  | "code"
  | "name"
  | "count"
  | "time"
  | "flag"
  | "revision"
  | "recipe"
  | "origin"
  | "rpId"
  | "connection"
  | "item"
  | "stack"
  | "url";

export type EventDefinition = { level: LogLevel; fields: Readonly<Record<string, FieldKind>> };

/**
 * Fields every event a page caused records besides its own: the Chrome tab ID, so two tabs
 * of one site can be told apart (ADR 0019, amended 2026-10-19). Chrome numbers tabs within
 * a browser session; the number says nothing about the page.
 */
export const PAGE_FIELDS: Readonly<Record<string, FieldKind>> = { tab: "count" };

export const LOG_EVENTS = {
  "runtime.started": { level: "debug", fields: { build: "revision" } },
  "runtime.updated": {
    level: "info",
    fields: { previousBuild: "revision", build: "revision", version: "revision" },
  },
  "vault.state": {
    level: "info",
    fields: {
      connection: "connection",
      state: "code",
      previous: "code",
      providerSession: "code",
      synced: "flag",
    },
  },
  // On crypto-failed, `check` names the strict decryption check that refused an item,
  // `item` its pseudonym and `revised` its server revision date.
  "vault.sync": {
    level: "info",
    fields: {
      connection: "connection",
      outcome: "code",
      check: "code",
      item: "item",
      revised: "time",
    },
  },
  "vault.sign-in": {
    level: "info",
    fields: { step: "code", outcome: "code", check: "code", item: "item", revised: "time" },
  },
  "vault.check": {
    level: "info",
    fields: {
      connection: "connection",
      outcome: "code",
      cause: "code",
      status: "count",
      check: "code",
      item: "item",
      revised: "time",
      // What held a deferred replacement, for how long and whether past the two-minute
      // limit, how many pages held the vault and for how long the earliest had, and why a
      // check was skipped while a found change waits (#1819).
      blockedBy: "code",
      deferredMs: "count",
      overLimit: "flag",
      holders: "count",
      heldMs: "count",
      reason: "code",
      pending: "flag",
    },
  },
  // The vault timeout locked or logged out the vaults (ADR 0075).
  "vault.timeout": { level: "info", fields: { trigger: "code", action: "code", outcome: "code" } },
  "vault.refresh": {
    level: "info",
    fields: { connection: "connection", outcome: "code", cause: "code", status: "count" },
  },
  "service.sync": {
    level: "info",
    fields: {
      outcome: "code",
      scope: "code",
      added: "count",
      updated: "count",
      removed: "count",
      // Changes left out because this build cannot read them (#959).
      unreadable: "count",
      // The run's requests added up (ADR 0019, amended 2026-10-18).
      roundTripMs: "count",
      serverMs: "count",
      networkMs: "count",
    },
  },
  // A first login's result code sent to the service (ADR 0019, amended 2026-10-18).
  "service.outcome": {
    level: "info",
    fields: { recipe: "recipe", recipeRevision: "count", branch: "code", result: "code" },
  },
  // A login's result and times sent to the service (ADR 0055).
  "service.login": {
    level: "info",
    fields: { recipe: "recipe", recipeRevision: "count", branch: "code", result: "code" },
  },
  // A login that started on a recipe revision, sent so the recipe is kept (ADR 0058).
  "service.use": {
    level: "info",
    fields: { recipe: "recipe", recipeRevision: "count", layout: "code", result: "code" },
  },
  // A sign-in Pateat makes, sent so the site's notice of it is closed (ADR 0095).
  "service.sign-in": { level: "info", fields: { origin: "origin", result: "code" } },
  // Warning and error lines sent to the service (ADR 0066). Never `warn`, so a
  // failed send is not itself a line to send.
  "service.problems": { level: "info", fields: { lines: "count", result: "code" } },
  "settings.changed": { level: "info", fields: { source: "code", revision: "count" } },
  // A list of the page's accounts for the popup (ADR 0080). Kept on the device.
  "settings.popup-accounts": {
    level: "info",
    fields: { outcome: "code", waitMs: "count", searchMs: "count" },
  },
  "login.attempt": {
    level: "info",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      route: "code",
      variant: "count",
      state: "code",
      step: "count",
      steps: "count",
      operation: "code",
      effect: "code",
      handler: "count",
      outcome: "code",
      cause: "code",
      fieldIndex: "count",
      reason: "code",
      settled: "flag",
      unconfirmed: "flag",
      // A completion its document's sign-in form corrected (ADR 0029, amended 2026-11-03).
      corrected: "flag",
      // Nothing submitted yet, in the document the login began in (ADR 0066).
      unsubmitted: "flag",
      // A fill-only login of a tab that asks (ADR 0062 B), whose lines stay local (ADR 0066).
      fillOnly: "flag",
      fillMode: "code",
      fillExpired: "flag",
      fillDone: "flag",
      permissionSource: "code",
      routeChange: "code",
      layout: "code",
      layoutFrom: "code",
      stop: "code",
      // The sign-in methods a login that ended used and its item holds, and why it did not
      // use a better one (ADR 0055, amended 2026-11-18). Kept on the device: the problems
      // contract leaves them out, as a service deployed before them refuses such a line,
      // and the login record and `login.route` already carry them.
      used: "code",
      held: "code",
      why: "code",
      // The IdP's own login inside an SSO flow, logged on the device only (ADR 0026,
      // amendment of 2026-11-18).
      ssoChild: "flag",
      // How long a login that ended took (ADR 0019, amended 2026-10-18).
      totalMs: "count",
      serviceMs: "count",
      networkMs: "count",
      personMs: "count",
      pageMs: "count",
      otherMs: "count",
      // Where the login's own time went, kept on the device (ADR 0019, amended 2026-11-03).
      beforeShownMs: "count",
      startMs: "count",
      awaitMs: "count",
      saveMs: "count",
      statusMs: "count",
      checkMs: "count",
      vaultMs: "count",
      commandMs: "count",
      url: "url",
    },
  },
  // A login that did not use a passkey or SSO method its item holds, for a reason that may
  // be a bug (ADR 0066, amendment of 2026-11-18).
  "login.route": {
    level: "warn",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      layout: "code",
      route: "code",
      used: "code",
      held: "code",
      why: "code",
      outcome: "code",
    },
  },
  "login.entry": {
    level: "info",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      outcome: "code",
      reason: "code",
      detail: "code",
      url: "url",
    },
  },
  // An account switch from the popup (ADR 0063): its start, each logout click, and its end.
  "login.switch": {
    level: "info",
    fields: {
      origin: "origin",
      stage: "code",
      outcome: "code",
      reason: "code",
      detail: "code",
      purpose: "code",
      source: "code",
      learned: "flag",
      clicks: "count",
      recipe: "recipe",
      recipeRevision: "count",
      makeDefault: "flag",
      url: "url",
    },
  },
  // The site's pop-ups allowed during one press of Pateat's login (ADR 0009 amendment of
  // 2026-12-26). Kept on the device: it says what Chrome did, not what a page did.
  "login.windows": {
    level: "info",
    fields: { origin: "origin", outcome: "code", reason: "code", url: "url" },
  },
  // Why the page of a tab that a login's tab opened did not complete the login (ADR 0022
  // amendment of 2026-12-26). Kept on the device: the login's own lines say how it went.
  "login.opened-tab": {
    level: "info",
    fields: { origin: "origin", reason: "code", url: "url" },
  },
  // The one control of a page that only says its session timed out (ADR 0031 amendment of
  // 2026-12-28). Kept on the device: the page it leads to says how its login went.
  "login.timed-out": {
    level: "info",
    fields: { origin: "origin", outcome: "code", reason: "code", url: "url" },
  },
  // A page after the login that asks only for the birth date (ADR 0035 amendment of
  // 2026-12-31): how it ended, never anything of the date. Kept on the device.
  "login.birth-date": {
    level: "info",
    fields: { origin: "origin", outcome: "code", reason: "code", url: "url" },
  },
  // A verification page after the login, asked whether it only confirms the person (ADR 0035
  // amendment of 2026-12-31): whether its button was pressed or why not, never a text of the
  // page. Kept on the device.
  "login.identity-page": {
    level: "info",
    fields: { origin: "origin", outcome: "code", reason: "code", url: "url" },
  },
  // Pictures or checkboxes that a mail named were chosen (ADR 0092, third amendment of
  // 2026-12-31): whether their button was pressed or why not, never a text of the page. Kept on
  // the device.
  "login.choice-press": {
    level: "info",
    fields: { origin: "origin", outcome: "code", reason: "code", url: "url" },
  },
  "login.code-wait": {
    level: "info",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      outcome: "code",
      channel: "code",
      via: "code",
      reason: "code",
      waitedMs: "count",
      url: "url",
    },
  },
  "login.handler": {
    level: "info",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      handler: "count",
      kind: "code",
      outcome: "code",
      steps: "count",
      why: "code",
      url: "url",
    },
  },
  "login.state": {
    level: "info",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      route: "code",
      decision: "code",
      // An error page after the submission (ADR 0029, amended 2026-12-25), kept on the device.
      errorStatus: "count",
      s1: "flag",
      s2: "flag",
      s3: "flag",
      s4: "flag",
      s5: "flag",
      f1: "flag",
      f2: "flag",
      e1: "flag",
      e2: "flag",
      e3: "flag",
      // A marker the page showed before the login (ADR 0029, amended 2026-12-30), kept on the
      // device.
      e1Seen: "flag",
      reshown: "flag",
      reshownMiss: "code",
      alertMiss: "code",
      advanceBefore: "code",
      advanceAfter: "code",
      advanceWhy: "code",
      advancePath: "code",
      settled: "flag",
      url: "url",
    },
  },
  "login.move": {
    level: "info",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      route: "code",
      reason: "code",
      frame: "flag",
      kept: "flag",
      url: "url",
    },
  },
  "login.moved-code": {
    level: "info",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      outcome: "code",
      reason: "code",
      url: "url",
    },
  },
  "login.refused": {
    level: "info",
    fields: {
      origin: "origin",
      reason: "code",
      detail: "code",
      candidates: "count",
      // For `not-started` with `confirm-unsupported`: the recipe generated as a
      // verification that starts on the page, and its kind (ADR 0035); with
      // `first-step-missing`, the recipe whose first step missed.
      recipe: "recipe",
      recipeRevision: "count",
      pageKind: "code",
      permissionSource: "code",
      // For `confirm-fill` and how its fill ended (`confirm-filled`, `confirm-fill-kept`,
      // `confirm-fill-stopped`): `login`, `pick`, `shown` or `only`, whose account fills,
      // never the account (ADR 0035, amended 2026-11-17, 2026-11-22 and 2026-12-10).
      accountSource: "code",
      // For `confirm-fill-stopped`: where the fill stopped; and for a fill's rows logged at
      // its end because the page never reported its first step shown, `unshown`, without
      // the page's fields (ADR 0035, #1761).
      stoppedAt: "code",
      unshown: "flag",
      // For `registration-filled` and `registration-fill-stopped`, which keeps the line on
      // the device (ADR 0018 amendment of 2026-12-30).
      registrationFill: "flag",
      // Also for `confirm-unsupported`, for the evaluation of page kinds: whether an amount
      // shows in the form, ADR 0029's E1 and E2, and the tab's previous page (ADR 0035).
      amount: "flag",
      e1: "flag",
      e2: "flag",
      previousUrl: "url",
      // For `not-started`: the later steps watched on the page's path, how many start with
      // their password alone, and the furthest check they reached (ADR 0049).
      laterSteps: "count",
      laterPartial: "count",
      laterMiss: "code",
      // For `first-step-missing`: `identifier` when a first step that types a password and
      // no identifier showed on a form that also asks for one (ADR 0049).
      startMiss: "code",
      // For `no-recipe-on-path`: why the page was not sent for generation (ADR 0066
      // amendment of 2026-12-30).
      unsent: "code",
      frame: "flag",
      url: "url",
    },
  },
  // The tab left a page logged `confirm-unsupported`: whether the person submitted its
  // form, and for a page without E1 or E2 whether the next page shows E1 (ADR 0035).
  "login.confirm-left": {
    level: "info",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      pageKind: "code",
      personSubmitted: "flag",
      nextE1: "flag",
      url: "url",
    },
  },
  "login.start": {
    level: "info",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      // The layout the login runs, and how many it chose among (ADR 0060).
      layout: "code",
      layouts: "count",
      route: "code",
      variant: "count",
      account: "code",
      candidates: "count",
      item: "item",
      ssoMiss: "code",
      fillOnly: "flag",
      fillMode: "code",
      fillExpired: "flag",
      permissionSource: "code",
      startStep: "count",
      startPartial: "flag",
      startHandler: "count",
      list: "code",
      listUsername: "code",
      listEntries: "count",
      listMasked: "count",
      listSameDomain: "count",
      listFits: "count",
      listEntryMiss: "code",
      listBeside: "count",
      listNamed: "count",
      listOther: "code",
      listContinue: "code",
      url: "url",
    },
  },
  // A tab that asked for an account closed; other tabs that asked only because the site
  // rejected its login stop asking (ADR 0021 D).
  "login.ask-ended": {
    level: "info",
    fields: { origin: "origin", ask: "code", cause: "code", elsewhere: "flag" },
  },
  "login.choice": { level: "info", fields: { origin: "origin", outcome: "code", url: "url" } },
  // Automatic login of a site paused or resumed in the popup, or ended by a picked login
  // that authenticated (ADR 0062).
  "login.pause": {
    level: "info",
    fields: { origin: "origin", action: "code", length: "code", incognito: "flag", url: "url" },
  },
  "login.popup": {
    level: "info",
    fields: {
      origin: "origin",
      choice: "code",
      candidates: "count",
      ask: "code",
      paused: "flag",
      held: "flag",
      rejectedElsewhere: "flag",
      frame: "flag",
      recordState: "code",
      recordOutcome: "code",
      pageReason: "code",
      url: "url",
    },
  },
  // The popup's list for a card detail and the cards it leaves out, by why (ADR 0061
  // amendment of 2026-12-24); counts only, kept local.
  "login.detail-offer": {
    level: "info",
    fields: {
      origin: "origin",
      detail: "code",
      listed: "count",
      otherAccount: "count",
      noValue: "count",
      notUsed: "count",
      review: "count",
      vaultStale: "count",
      more: "count",
    },
  },
  "login.exception": {
    level: "warn",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      route: "code",
      state: "code",
      step: "count",
      unsubmitted: "flag",
      fillOnly: "flag",
      fillMode: "code",
      fillExpired: "flag",
      permissionSource: "code",
      name: "name",
      message: "code",
      stack: "stack",
      url: "url",
    },
  },
  "recipe.generate": {
    level: "info",
    fields: {
      origin: "origin",
      outcome: "code",
      reason: "code",
      check: "code",
      detail: "code",
      path: "code",
      recipe: "recipe",
      baseRevision: "count",
      takenOver: "flag",
      // Why a returned recipe was not taken over (ADR 0027, amended 2026-10-19).
      notTakenOver: "code",
      // `accounts` for a list of accounts (ADR 0028), `entry` for a sign-in entry (ADR 0031),
      // `other` for a form on a chooser's path sent as its `other` branch (ADR 0028),
      // `repair` for a stale recipe's start page (ADR 0041).
      page: "code",
      // A returned route recipe's page kind, and the `signedIn` hint a recipe's first page
      // was sent with (ADR 0035).
      pageKind: "code",
      signedIn: "flag",
      // The page registers an account (ADR 0018 amendment of 2026-12-30).
      registrationPage: "flag",
      // How long the request took (ADR 0019, amended 2026-10-18).
      roundTripMs: "count",
      serverMs: "count",
      networkMs: "count",
      tokenMs: "count",
      modelMs: "count",
      url: "url",
    },
  },
  "recipe.judge": {
    level: "info",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      route: "code",
      verdict: "code",
      reason: "code",
      takenOver: "flag",
      watched: "flag",
      // A code page no login runs on (ADR 0049, amended 2026-12-25), kept on the device.
      codePage: "flag",
      // A page judged afresh for this login, keeping nothing (ADR 0029, amended 2026-12-10).
      // Kept on the device: the problems contract leaves it out.
      rejudge: "flag",
      // The page the `sent` route's press hid its form on (ADR 0029, amended 2026-12-24),
      // kept on the device too.
      addressOnly: "flag",
      completed: "flag",
      disabledLeftOut: "flag",
      notCompleted: "code",
      // Why a page with nothing to describe did not complete the login (ADR 0029).
      emptyMiss: "code",
      moved: "flag",
      // `password` for the page of a login's stop before its item's missing password (ADR 0036).
      stop: "code",
      // A page that still shows the sign-in form beside another form (ADR 0061).
      beside: "flag",
      // How long the request took (ADR 0019, amended 2026-10-18).
      roundTripMs: "count",
      serverMs: "count",
      networkMs: "count",
      tokenMs: "count",
      modelMs: "count",
      url: "url",
    },
  },
  // A generated recipe's page that missed its elements (ADR 0041).
  "recipe.repair": {
    level: "info",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      outcome: "code",
      reason: "code",
      url: "url",
    },
  },
  // A recipe the chosen item cannot run, whose start page is sent for repair (ADR 0058 A,
  // amended by ADR 0041).
  "recipe.unfit": {
    level: "info",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      route: "code",
      outcome: "code",
      reason: "code",
      detail: "code",
      url: "url",
    },
  },
  // A repeat login's signed-in page sample (ADR 0029): codes only, never the page.
  "recipe.sample": {
    level: "info",
    fields: {
      origin: "origin",
      recipe: "recipe",
      recipeRevision: "count",
      route: "code",
      outcome: "code",
      reason: "code",
      url: "url",
    },
  },
  "passkey.request": {
    level: "info",
    fields: {
      origin: "origin",
      rpId: "rpId",
      outcome: "code",
      reason: "code",
      allowCredentials: "count",
      stored: "count",
      accepted: "count",
      siteDefault: "count",
      siteDefaultAccepted: "count",
      siteDefaultItem: "code",
      complete: "flag",
      chooser: "code",
      defaultUnset: "flag",
      mediation: "code",
      uiMode: "code",
      duringLogin: "flag",
      movedLogin: "flag",
      reverification: "flag",
      namedCredential: "flag",
      pageAccount: "code",
      paused: "flag",
      answerFailed: "code",
      cause: "code",
      invalid: "code",
      invalidLength: "count",
    },
  },
  // A checked `navigator.credentials.create` request (ADR 0007): never a credential ID.
  "passkey.create": {
    level: "info",
    fields: {
      origin: "origin",
      rpId: "rpId",
      outcome: "code",
      reason: "code",
      mediation: "code",
      excludeCredentials: "count",
      listed: "flag",
      sinceSignIn: "count",
      unconfirmed: "flag",
    },
  },
  // A payment page's card judgement (ADR 0035 amendment of 2026-12-11): one line per
  // document judged or not sent, and one per page with what it came to. No value, no
  // card digit and no page text.
  "card.form": {
    level: "info",
    fields: {
      origin: "origin",
      document: "code",
      trigger: "code",
      outcome: "code",
      reason: "code",
      // For `invalid-output`: the check that refused the model's answer, as `parts`.
      rejection: "code",
      source: "code",
      details: "count",
      frames: "count",
      documents: "count",
      complete: "flag",
      ms: "time",
    },
  },
  // The popup's or the keyboard shortcut's card fill (ADR 0035 amendment of 2026-12-11):
  // one line per document it filled or could not, and one for the fill, or for a press of
  // the shortcut that opened the popup. A card verification form's automatic fill has
  // `via: auto`, and a site that refused its values one line of its own (`refused`;
  // amendment of 2026-12-25). Where no person chose its card, `by` says what did, and a
  // `picked` or `not-picked` line how the choice ended. `bank` says whether a paying bank
  // account's last digits went in, or why not. The details are named, never a value, a card
  // digit or the card's name; a document that filled nothing names where it stopped, the
  // input by its detail, the check, the document around a frame that refused it (`around`:
  // `top` or `frame-1` and deeper; ADR 0035 amendment of 2026-12-19) and how many inputs it
  // had begun to write.
  "card.fill": {
    level: "info",
    fields: {
      origin: "origin",
      document: "code",
      outcome: "code",
      reason: "code",
      details: "code",
      stage: "code",
      input: "code",
      check: "code",
      around: "code",
      typed: "count",
      documents: "count",
      frames: "count",
      bank: "code",
      reprompt: "flag",
      ms: "time",
      via: "code",
      by: "code",
    },
  },
  "error.unhandled": {
    level: "error",
    fields: { source: "code", name: "name", message: "code", stack: "stack" },
  },
  "log.dropped": {
    level: "warn",
    fields: { origin: "origin", dropped: "code", count: "count" },
  },
  "log.debug": { level: "info", fields: { enabled: "flag", until: "time" } },
} as const satisfies Record<string, EventDefinition>;
export type LogEventName = keyof typeof LOG_EVENTS;
export type FieldValue = string | number | boolean;
export type LogFields<E extends LogEventName> = {
  [K in keyof (typeof LOG_EVENTS)[E]["fields"]]?: FieldValue | undefined;
};

/**
 * Error messages kept in `error.unhandled`. Any other message may quote input, such as
 * a page's text in a parse error, so only these codes thrown by Pateat itself are kept.
 */
export const KNOWN_ERROR_CODES: ReadonlySet<string> = new Set([
  "immutable-configuration",
  "invalid-configuration",
  "invalid-request",
  "passkey-stale",
  "passkey-unavailable",
  "revision-conflict",
  "storage-corrupt",
  "storage-failed",
  "vault-unavailable",
]);
