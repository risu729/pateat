import type { TFunction } from "i18next";
import * as v from "valibot";
import {
  codeFillResponseSchema,
  codeNoticeSchema,
  codeWaitShownSchema,
  codeWaitStopResponseSchema,
  linkOfferOpenResponseSchema,
  type CodeFillRequest,
  type CodeFillResponse,
  type CodeWaitStopResponse,
  type LinkOfferOpenRequest,
  type LinkOfferOpenResponse,
} from "./code-wait-wire";

/** The lengths the person chooses from when pausing (ADR 0062), in milliseconds. */
export const PAUSE_LENGTHS = { "10m": 10 * 60_000, "1h": 60 * 60_000 } as const;
export type PauseLength = keyof typeof PAUSE_LENGTHS;
export const pauseLengthSchema = v.picklist(Object.keys(PAUSE_LENGTHS) as [PauseLength]);

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(120));
const tabId = v.pipe(v.number(), v.integer(), v.minValue(0));

/**
 * Why a tab asks for an account instead of logging in (ADR 0021 D, ADR 0062): the site did
 * not accept its last login (`rejected`) or another tab's that still asks
 * (`rejected-elsewhere`), or this tab's own login stopped after a submission or its watch
 * ended before it signed in (`stopped-login`), or the site refused this password of an item
 * that also signs in with SSO (`password-refused`, ADR 0085); these four fill the page once
 * with the one account to use, pressing nothing. Or two automatic logins of the site ended signed in
 * within 10 minutes (`relogin-limit`), or an account was picked for the site in this
 * browser session without making it the default (`one-time-pick`, ADR 0063); these two
 * fill nothing.
 */
export const askReasonSchema = v.picklist([
  "rejected",
  "rejected-elsewhere",
  "stopped-login",
  "password-refused",
  "relogin-limit",
  "one-time-pick",
]);
export type AskReason = v.InferOutput<typeof askReasonSchema>;
/**
 * The toolbar popup's line saying why it asks for an account (ADR 0021), in its language;
 * the icon's title says the same (`choiceTitle` in `badge-text.ts`). A paused site, or a private
 * window while automatic login is off there (`private`), says so instead (ADR 0062).
 */
export function choiceReason(
  ask: AskReason | undefined,
  matches: number,
  t: TFunction,
  paused: boolean | "private" = false,
): string {
  // A paused site asks with any matching account, also with one (ADR 0062). In a private
  // window the pause is the private-window setting.
  if (paused === "private") return t("Automatic login is off in private windows.");
  if (paused) return t("Automatic login is paused on this site.");
  if (ask === undefined) return t("matchingAccounts", { count: matches });
  return t(
    {
      rejected: "The last login in this tab did not go through.",
      "rejected-elsewhere": "A login in another tab did not go through.",
      "stopped-login": "The last login on this site stopped in this tab.",
      "password-refused":
        "This site did not accept this item's password before, so Pateat only fills it. Choose the account to log in with it.",
      "relogin-limit":
        "Pateat logged in to this site twice in the last 10 minutes, so it waits for you to choose.",
      "one-time-pick":
        "You chose an account here without making it the default, so Pateat asks each time until an account is made the default.",
    }[ask],
  );
}
/** The toolbar popup asks which accounts the refused login in a tab could use (ADR 0021). */
export const choiceRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.choice.get"),
  tabId,
});
/** The popup's pick: restart that document's login with this account. */
export const pickRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.choice.pick"),
  tabId,
  documentId: id,
  connectionId: id,
  itemId: id,
  /** Save it as the site default once the login is confirmed `authenticated`. */
  makeDefault: v.boolean(),
});
/**
 * The popup asks again for the master password a tab's login waits for: the window did not
 * open by itself, as for a tab that was in the background, or it was closed.
 */
export const repromptRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.reprompt.ask"),
  tabId,
});
/**
 * The popup saved the site default for the tab's site (ADR 0021, amended 2026-11-04): the
 * tab's page announces again as a new page, so a login with that account starts now.
 */
export const defaultChosenRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.default.chosen"),
  tabId,
});
export const defaultChosenResponseSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true) }),
  v.strictObject({
    ok: v.literal(false),
    reason: v.picklist(["no-page", "no-default", "login-running"]),
  }),
]);
export type DefaultChosenResponse = v.InferOutput<typeof defaultChosenResponseSchema>;
export const repromptResponseSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true) }),
  v.strictObject({
    ok: v.literal(false),
    reason: v.picklist(["not-waiting", "unavailable", "closed", "document-gone"]),
  }),
]);
export type RepromptResponse = v.InferOutput<typeof repromptResponseSchema>;
export const choiceResponseSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    origin: v.string(),
    documentId: id,
    /** Several match, or (`ask`) any one while the tab asks, with the saved default first. */
    candidates: v.pipe(
      v.array(v.strictObject({ connectionId: id, itemId: id })),
      v.minLength(1),
      v.maxLength(100),
    ),
    /** The tab asks for an account (ADR 0021 D, ADR 0062), and why. */
    ask: v.optional(askReasonSchema),
    /**
     * Automatic login of the page's site is paused (ADR 0062): any matching account, also
     * the saved default or the only match, is offered, and a pick logs in once.
     */
    paused: v.optional(v.literal(true)),
    /** Another tab's login holds the site, so a pick cannot start yet (ADR 0022). */
    held: v.optional(v.literal(true)),
    /**
     * The site rejected another tab's login and that tab still asks, so the popup chooses
     * no account for this tab either (ADR 0021).
     */
    rejectedElsewhere: v.optional(v.literal(true)),
    /**
     * The login waits in a frame of the tab's page, whose own origin `origin` is, as a
     * sign-in form another host of the site embeds (ADR 0086): a pick and its default are
     * for that origin, as every login there is (ADR 0017).
     */
    frame: v.optional(v.literal(true)),
  }),
  v.strictObject({ ok: v.literal(false), reason: v.literal("no-choice") }),
]);
export const pickResponseSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true) }),
  v.strictObject({
    ok: v.literal(false),
    reason: v.picklist([
      "no-choice",
      "not-a-candidate",
      "document-gone",
      "not-started",
      "origin-busy",
      // A paused site's pick of an item with no password, only a passkey (ADR 0062).
      "paused-no-password",
    ]),
  }),
]);
/**
 * The toolbar popup's message for a pick that started no login, in its language. A picked
 * account becomes the default only once its login succeeds (ADR 0021), so with
 * `makeDefault` it says that nothing was saved. Each case is one whole sentence to translate.
 * `inPrivate` is a private window whose automatic login is off (ADR 0062).
 */
export function pickFailure(
  reason: Extract<v.InferOutput<typeof pickResponseSchema>, { ok: false }>["reason"],
  name: string,
  makeDefault: boolean,
  t: TFunction,
  inPrivate = false,
): string {
  if (reason === "document-gone")
    return makeDefault
      ? t(
          "The page changed, so nothing was started. {{name}} was not made the default. Reload it to choose again.",
          { name },
        )
      : t("The page changed, so nothing was started. Reload it to choose again.");
  if (reason === "origin-busy")
    return makeDefault
      ? t(
          "Another tab's login to this site is running or did not succeed, so Pateat did not log in here. {{name}} was not made the default. Close that tab, or wait up to 10 minutes, then choose again.",
          { name },
        )
      : t(
          "Another tab's login to this site is running or did not succeed, so Pateat did not log in here. Close that tab, or wait up to 10 minutes, then choose again.",
        );
  // In a private window the page's own passkey request is answered as in a normal window
  // with automatic login running, but Pateat's window cannot open there (ADR 0062 E).
  if (reason === "paused-no-password" && inPrivate)
    return makeDefault
      ? t(
          "Automatic login is off in private windows, and {{name}} has no password, so Pateat did not log in. {{name}} was not made the default. To sign in with its passkey, use the page's own passkey sign-in button; Pateat logs in there when {{name}} is this site's only passkey or its default.",
          { name },
        )
      : t(
          "Automatic login is off in private windows, and {{name}} has no password, so Pateat did not log in. To sign in with its passkey, use the page's own passkey sign-in button; Pateat logs in there when {{name}} is this site's only passkey or its default.",
          { name },
        );
  if (reason === "paused-no-password")
    return makeDefault
      ? t(
          "Automatic login is paused on this site, and {{name}} has no password, so Pateat did not log in. {{name}} was not made the default. To sign in with its passkey, use the page's own passkey sign-in button and choose {{name}} in Pateat's window.",
          { name },
        )
      : t(
          "Automatic login is paused on this site, and {{name}} has no password, so Pateat did not log in. To sign in with its passkey, use the page's own passkey sign-in button and choose {{name}} in Pateat's window.",
          { name },
        );
  if (reason === "not-started")
    return makeDefault
      ? t(
          "Pateat could not log in with {{name}} on this page. {{name}} was not made the default. Reload the page to choose again.",
          { name },
        )
      : t("Pateat could not log in with {{name}} on this page. Reload the page to choose again.", {
          name,
        });
  return makeDefault
    ? t("This page no longer waits for an account choice. {{name}} was not made the default.", {
        name,
      })
    : t("This page no longer waits for an account choice.");
}
/**
 * The popup's account switch (ADR 0063): log the tab out of its site, then log in on the
 * site's next login page in that tab with this account.
 */
export const switchRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.switch.start"),
  tabId,
  connectionId: id,
  itemId: id,
  /** Save it as the site default once the login is confirmed `authenticated`. */
  makeDefault: v.boolean(),
});
/**
 * Why a switch did not start: the tab shows no page Pateat watches (`no-page`), its page
 * waits for an account choice, a switch or a login runs in the tab, another tab's login or
 * switch holds the site (`site-held`), the settings could not be read, the account does not
 * match the page, or no paired service can tell how to log out (`unavailable`). A paused or
 * excluded site still switches: the switch is the person's pick.
 */
export const switchRefusalSchema = v.picklist([
  "no-page",
  "choice-waiting",
  "in-progress",
  "tab-busy",
  "site-held",
  "settings-unavailable",
  "not-a-candidate",
  "unavailable",
]);
export type SwitchRefusal = v.InferOutput<typeof switchRefusalSchema>;
export const switchResponseSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true) }),
  v.strictObject({ ok: v.literal(false), reason: switchRefusalSchema }),
]);
export type SwitchRequest = Omit<v.InferOutput<typeof switchRequestSchema>, "version" | "type">;
export type SwitchResponse = v.InferOutput<typeof switchResponseSchema>;
/** The toolbar popup's message for a switch that did not start. */
export function switchRefusal(reason: SwitchRefusal, name: string, t: TFunction): string {
  if (reason === "not-a-candidate") return t("{{name}} does not match this page.", { name });
  return t(
    {
      "no-page": "Pateat is not running on this page yet. Reload it, then try again.",
      "choice-waiting": "This page waits for an account choice. Choose the account there.",
      "in-progress": "An account switch is already running in this tab.",
      "tab-busy": "A login is running in this tab. Wait for it to end, then try again.",
      "site-held":
        "Another tab's login or account switch on this site is running or waits for a code. Finish or close it, then try again.",
      "settings-unavailable": "Pateat settings could not be read. Try again.",
      unavailable: "Pateat needs its service to find how to log out. Pair it in the settings.",
    }[reason],
  );
}
/**
 * The popup's line for the tab's account switch: logging out, signed out and waiting for
 * the site's login page, or why it stopped.
 */
export function switchStatus(
  state: "running" | "signed-out" | "failed",
  reason: string | undefined,
  name: string,
  t: TFunction,
): string {
  if (state === "running") return t("Logging out to switch to {{name}}…", { name });
  if (state === "signed-out")
    return t("Logged out. Pateat logs in with {{name}} on this site's login page in this tab.", {
      name,
    });
  if (reason === "no-logout-control")
    return t(
      "Pateat found no way to log out on this page, so it did not switch to {{name}}. Log out yourself, then choose the account.",
      { name },
    );
  if (reason === "unsafe-control")
    return t(
      "The only control Pateat found to log out may also log out other devices or close the account, so it did not switch to {{name}}. Log out yourself, then choose the account.",
      { name },
    );
  if (reason === "interrupted")
    return t(
      "Pateat stopped while logging out, so it did not switch to {{name}}. Check whether you are logged out, then choose the account.",
      { name },
    );
  if (reason === "still-signed-in")
    return t(
      "The site still shows you logged in after 3 tries, so Pateat did not switch to {{name}}. Log out yourself, then choose the account.",
      { name },
    );
  return t(
    "Pateat could not log out to switch to {{name}}. Log out yourself, then choose the account.",
    { name },
  );
}
/** The toolbar popup asks what Pateat did on a tab's page (ADR 0038). */
export const statusRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.status.get"),
  tabId,
  /**
   * The origin of the page the popup shows, which a notice of a code that was not typed
   * must share its site with to be given (ADR 0092); without it none is.
   */
  pageOrigin: v.optional(v.pipe(v.string(), v.maxLength(2048))),
});
/** A state, outcome or reason as the log names it. */
const code = v.pipe(v.string(), v.maxLength(200));
export const statusResponseSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    /** The tab's top page origin. */
    origin: v.string(),
    /**
     * Whether the origin has a recipe: one that starts on the top page's path, as a sign-in
     * page, a list of accounts or a sign-in entry (`page`), only on other paths, or none.
     */
    recipe: v.picklist(["page", "other-paths", "none"]),
    /** A model request for the tab's page is in flight, while the badge spins. */
    asking: v.optional(v.literal(true)),
    /**
     * The top page as the worker last saw it: watching for a recipe's first step, sent for
     * generation, or refused with a reason; why its sign-in input did not start a login,
     * and why it was last not sent for generation.
     */
    page: v.optional(
      v.strictObject({
        state: v.optional(code),
        reason: v.optional(code),
        notStarted: v.optional(code),
        generationSkip: v.optional(code),
      }),
    ),
    /**
     * The tab's last login on this origin's page: `started`, then its state and outcome;
     * `settled` while it is `reconciling` with a result that settled as unknown, which is
     * watched from the next page on (ADR 0027); `fillOnly` for a login that only fills the
     * form while the tab asks for an account and never presses anything (ADR 0021 D);
     * `formShown` when the page after a password login's submission still showed its
     * sign-in form (ADR 0029), `passkeyFormShown` when the document Pateat's passkey went
     * to still showed it, and `errorPage` the HTTP status of an error page the site answered
     * a login's submission with.
     */
    login: v.optional(
      v.strictObject({
        state: code,
        outcome: v.optional(code),
        cause: v.optional(code),
        formShown: v.optional(v.literal(true)),
        passkeyFormShown: v.optional(v.literal(true)),
        errorPage: v.optional(v.pipe(v.number(), v.integer(), v.minValue(400), v.maxValue(599))),
        unconfirmed: v.optional(v.literal(true)),
        fillOnly: v.optional(v.literal(true)),
        signInFill: v.optional(v.literal(true)),
        fillExpired: v.optional(v.literal(true)),
        fillDone: v.optional(v.literal(true)),
        settled: v.optional(v.literal(true)),
      }),
    ),
    /**
     * A refusal on this origin's page that the badge shows as a failure, such as `no-route`
     * for a vault item with neither a password nor a passkey, until the next login starts.
     */
    refused: v.optional(v.strictObject({ reason: code, detail: v.optional(code) })),
    /**
     * The account of the tab's last login on this site that signed in, which the popup
     * marks as used in this tab (ADR 0063).
     */
    used: v.optional(v.strictObject({ connectionId: id, itemId: id })),
    /** The tab's account switch (ADR 0063): logging out, signed out, or why it stopped. */
    switch: v.optional(
      v.strictObject({
        state: v.picklist(["running", "signed-out", "failed"]),
        reason: v.optional(code),
        connectionId: id,
        itemId: id,
      }),
    ),
    /** Automatic login of the tab's site is paused until then, in epoch ms (ADR 0062). */
    pause: v.optional(v.strictObject({ until: v.pipe(v.number(), v.integer(), v.minValue(0)) })),
    /**
     * A sign-in form in a frame of the page that is not logged in to because only the
     * frame's URL matches its vault item, not the tab's (`frame-top-mismatch`, ADR 0017,
     * ADR 0086): the frame's origin.
     */
    mismatchedFrame: v.optional(v.strictObject({ origin: v.string() })),
    /**
     * The code the tab's running login waits for, sent to the person by email or SMS (ADR
     * 0092): its channel and when the wait ends. Never the code.
     */
    codeWait: v.optional(codeWaitShownSchema),
    /**
     * A code that came for a login on this page's site and was not typed (ADR 0092), given
     * once: the worker drops it once a popup asked. Never the code, its sender or recipient.
     */
    codeNotice: v.optional(codeNoticeSchema),
    /** The tab's last page sent for generation on this origin's page, and what came back. */
    generation: v.optional(
      v.strictObject({
        outcome: code,
        reason: v.optional(code),
        page: v.optional(v.picklist(["accounts", "entry", "continuation", "repair"])),
        /** The saved username was too long for the page's account fields: lengths only. */
        usernameTooLong: v.optional(
          v.strictObject({
            length: v.pipe(v.number(), v.integer(), v.minValue(1)),
            maxLength: v.pipe(v.number(), v.integer(), v.minValue(1)),
          }),
        ),
        /** The AI made no recipe of a page that registers an account. */
        registrationPage: v.optional(v.literal(true)),
      }),
    ),
  }),
  v.strictObject({ ok: v.literal(false), reason: v.literal("no-page") }),
]);
/**
 * The popup pauses automatic login of the tab's site for the length the person chose, or
 * resumes it (ADR 0062); the pause covers the registrable site in every tab of the tab's
 * window kind.
 */
export const pauseRequestSchema = v.variant("paused", [
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.pause.set"),
    tabId,
    paused: v.literal(true),
    length: pauseLengthSchema,
  }),
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.pause.set"),
    tabId,
    paused: v.literal(false),
  }),
]);
/**
 * The popup asks whether the tab's site has a timed pause (ADR 0062), as the page status
 * says, also while the settings hide the page section and its status is never asked for.
 */
export const pauseStateRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.pause.get"),
  tabId,
});
/** What the popup asks for: a pause of a chosen length, or its end. */
export type PauseChange = { paused: true; length: PauseLength } | { paused: false };
export const pauseResponseSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    /** While paused: when the pause ends, in epoch milliseconds. */
    until: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
    /**
     * The code the tab's login waits for (ADR 0092), so the popup offers to stop it also
     * while the settings hide the page section; only `login.pause.get` sends it.
     */
    codeWait: v.optional(codeWaitShownSchema),
  }),
  v.strictObject({ ok: v.literal(false), reason: v.picklist(["no-site", "storage-unavailable"]) }),
]);
export type ChoiceResponse = v.InferOutput<typeof choiceResponseSchema>;
export type PauseResponse = v.InferOutput<typeof pauseResponseSchema>;
export type StatusResponse = v.InferOutput<typeof statusResponseSchema>;
export type PickRequest = Omit<v.InferOutput<typeof pickRequestSchema>, "version" | "type">;
export type PickResponse = v.InferOutput<typeof pickResponseSchema>;

/** What the popup may ask the background about a refused login and the tab's page. */
export interface ChoiceClient {
  get(tabId: number): Promise<ChoiceResponse>;
  pick(request: PickRequest): Promise<PickResponse>;
  /** What Pateat did on the tab's page, for the popup's page section (ADR 0038). */
  status(tabId: number, pageOrigin: string): Promise<StatusResponse>;
  /** Logs the tab out of its site and in again with another account (ADR 0063). */
  switchTo(request: SwitchRequest): Promise<SwitchResponse>;
  /** Pauses automatic login of the tab's site, or resumes it (ADR 0062). */
  pause(tabId: number, change: PauseChange): Promise<PauseResponse>;
  /** When the tab's site's timed pause ends, if it has one (ADR 0062). */
  pauseState(tabId: number): Promise<PauseResponse>;
  /** Opens the master password window again for the tab's waiting login. */
  reprompt(tabId: number): Promise<RepromptResponse>;
  /** Starts the tab's login with the site default the popup just saved. */
  defaultChosen(tabId: number): Promise<DefaultChosenResponse>;
  /** Stops the code the tab's login waits for (ADR 0092); the page is left to the person. */
  stopCodeWait(tabId: number): Promise<CodeWaitStopResponse>;
  /** The person's press on a sign-in link from another domain (ADR 0092). */
  openLinkOffer(
    request: Omit<LinkOfferOpenRequest, "version" | "type">,
  ): Promise<LinkOfferOpenResponse>;
  /** The person's press on **Fill the code** (ADR 0035 amendment of 2026-12-25). */
  fillCode(request: Omit<CodeFillRequest, "version" | "type">): Promise<CodeFillResponse>;
}

export function createChoiceClient(send: (message: unknown) => Promise<unknown>): ChoiceClient {
  return {
    get: async (tab) =>
      v.parse(
        choiceResponseSchema,
        await send({ version: 1, type: "login.choice.get", tabId: tab }),
      ),
    pick: async (request) =>
      v.parse(
        pickResponseSchema,
        await send({ version: 1, type: "login.choice.pick", ...request }),
      ),
    status: async (tab, pageOrigin) =>
      v.parse(
        statusResponseSchema,
        await send({ version: 1, type: "login.status.get", tabId: tab, pageOrigin }),
      ),
    switchTo: async (request) =>
      v.parse(
        switchResponseSchema,
        await send({ version: 1, type: "login.switch.start", ...request }),
      ),
    pause: async (tab, change) =>
      v.parse(
        pauseResponseSchema,
        await send({ version: 1, type: "login.pause.set", tabId: tab, ...change }),
      ),
    pauseState: async (tab) =>
      v.parse(pauseResponseSchema, await send({ version: 1, type: "login.pause.get", tabId: tab })),
    reprompt: async (tab) =>
      v.parse(
        repromptResponseSchema,
        await send({ version: 1, type: "login.reprompt.ask", tabId: tab }),
      ),
    defaultChosen: async (tab) =>
      v.parse(
        defaultChosenResponseSchema,
        await send({ version: 1, type: "login.default.chosen", tabId: tab }),
      ),
    stopCodeWait: async (tab) =>
      v.parse(
        codeWaitStopResponseSchema,
        await send({ version: 1, type: "login.code-wait.stop", tabId: tab }),
      ),
    openLinkOffer: async (request) =>
      v.parse(
        linkOfferOpenResponseSchema,
        await send({ version: 1, type: "login.link-offer.open", ...request }),
      ),
    fillCode: async (request) =>
      v.parse(
        codeFillResponseSchema,
        await send({ version: 1, type: "login.code-wait.fill", ...request }),
      ),
  };
}
