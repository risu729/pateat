import * as v from "valibot";
import {
  loginDocumentSchema,
  detailFieldSchema,
  detailLinkSchema,
  signInDetailSchema,
  loginTargetSchema,
  type LoginFieldTarget,
  shownQuestionSchema,
  storedQuestionSchema,
  detailSourceFieldSchema,
  detailFormatFits,
  detailFormatSchema,
  loginFieldTargetSchema,
  refusedDetailValueSchema,
} from "@pateat/contracts";
import { askReasonSchema } from "../choice-wire";
import { isoTimeSchema } from "../../time";
import { RELOGIN_LIMIT } from "./constants";

export const STORAGE_KEY = "pateat.login-attempts.v5";

/** Accounts picked in the toolbar popup, per tab; session storage survives a worker restart. */
export const PICKS_KEY = "session:pateat.login-picks.v1";

export const CHOICES_KEY = "session:pateat.login-choices.v1";

/**
 * Tabs whose login of an origin stopped after a submission and whose login form then
 * showed again on a later page, or whose watched login was abandoned (ADR 0027); they ask
 * for an account, in that tab only, and fill the page once without pressing anything
 * (ADR 0021 D).
 */
export const STOPPED_ASKS_KEY = "session:pateat.login-stopped-asks.v1";

/**
 * Tabs whose login of an origin ended at a challenge and starts again by itself when its
 * first step shows on a later page; that restarted login is not started again (ADR 0027
 * amendment of 2026-12-19).
 */
export const RESTARTS_KEY = "session:pateat.login-restarts.v1";

/**
 * Tabs whose login of an origin the site rejected; they ask for an account, and so do the
 * origin's other tabs while one asks, each filling a page once without pressing anything
 * (ADR 0021 D).
 */
export const REJECTED_ASKS_KEY = "session:pateat.login-rejected-asks.v1";

/**
 * Pages filled once while their tab asks for an account, as `${tabId} ${documentId} ${path}`,
 * and documents a rejected login keeps unfilled, as `${tabId} ${documentId}` (ADR 0021 D).
 */
export const ASK_FILLS_KEY = "session:pateat.login-ask-fills.v1";

/**
 * Why the login of each tab failed or never started, or which detail it needs, for the agent
 * of a managed browser (ADR 0093), whose page does not say it again after a worker restart.
 */
export const AGENT_PROGRESS_KEY = "session:pateat.login-agent-progress.v1";

/**
 * When automatic logins of a registrable site ended `authenticated`, by site and incognito,
 * so a site that keeps logging out again is not logged in over and over (ADR 0062).
 */
export const RELOGINS_KEY = "session:pateat.login-relogins.v1";

/**
 * Sites where a login started at a code page a short time ago, by site and incognito, so no other starts there by itself for a while (ADR 0049 amendment of
 * 2026-12-24).
 */
export const CODE_STARTS_KEY = "session:pateat.login-code-starts.v1";

/**
 * By tab: when a login last started with the account of the one that moved the tab, so two
 * sites that send the tab back and forth are not logged in to over and over (ADR 0028 amendment
 * of 2026-12-26).
 */
export const ACCOUNTS_MOVED_KEY = "session:pateat.login-accounts-moved.v1";

/**
 * When logins started that typed an account's username and pressed a page's Continue without
 * knowing where it leads, by site, item and incognito, so no more than two start by themselves
 * in a while (ADR 0092 amendment of 2026-12-25).
 */
export const IDENTIFIER_STARTS_KEY = "session:pateat.login-identifier-starts.v1";

/**
 * Refusal reasons already logged, by tab, document and path, and resumed logins already
 * logged, by tab and document, so a page that announces again after a worker restart
 * does not log the same line as news (ADR 0019).
 */
export const NOTED_KEY = "session:pateat.login-noted.v1";

/**
 * Per tab, the `detail` handler its login stopped at for want of a linked value, and the
 * links filled from the popup that wait for the tab's login to be confirmed (ADR 0061).
 */
export const DETAIL_OFFERS_KEY = "session:pateat.login-detail-offers.v1";

export const PENDING_DETAILS_KEY = "session:pateat.login-pending-details.v1";

/**
 * The fields of a birth date or phone number that a site refused when a login filled one, or
 * whose link the person removed (ADR 0061), so no later login fills one again unasked.
 */
export const REFUSED_PROPOSALS_KEY = "session:pateat.login-refused-proposals.v1";

export const CONFIG_KEY = "pateat.login-probe-origin.v1";

/**
 * Documents whose automatic SSO method offer the person cancelled, as `${tabId} ${documentId}`,
 * so a restarted worker's or the popup's re-announcement never offers it by itself again
 * (ADR 0085, amended 2026-11-18). The oldest go first.
 */
export const SSO_CANCELS_KEY = "session:pateat.login-sso-cancels.v1";

/**
 * The pages of an SSO item that told the one password input they may be classified by (ADR
 * 0035 amendment of 2026-12-25), as `${tabId} ${documentId} ${path}`: their SSO offer waits
 * from then on, also after a restart. The oldest go first.
 */
export const SSO_CLASSIFIED_KEY = "session:pateat.login-sso-classified.v1";

/**
 * The pages an SSO item's hand-off typed its Username on (ADR 0085 amendment of
 * 2026-11-28, #1847), as `${tabId} ${origin}${path}`: none of them hands off again by
 * itself, also after a restart, until a login of the tab signs in or the person's own
 * Log in now asks. The oldest go first.
 */
export const SSO_HANDOFFS_KEY = "session:pateat.login-sso-handoffs.v1";

/**
 * The sign-in methods kept for each login that has not ended (ADR 0055, amended 2026-11-18),
 * so a restarted worker that ends a login, as when its watch runs out, still names them.
 */
export const METHODS_KEY = "session:pateat.login-methods.v1";

/** Sign-in entry presses per tab, until the tab closes (ADR 0031). */
export const ENTRY_PRESSES_KEY = "session:pateat.login-entry-presses.v1";

/**
 * By tab: when Pateat last pressed the one control of a page that said its session timed out
 * (ADR 0031 amendment of 2026-12-28).
 */
export const TIMED_OUT_PRESSES_KEY = "session:pateat.login-timed-out-presses.v1";

/**
 * Per tab with an opener, its latest documents and the login that had submitted when each
 * came, until the tab closes (ADR 0022 amendment of 2026-12-26).
 */
export const OPENED_TABS_KEY = "session:pateat.login-opened-tabs.v1";

/**
 * The logins that sent a page of a tab they opened to the judge, which each may do once,
 * until they end (the same amendment).
 */
export const OPENED_JUDGED_KEY = "session:pateat.login-opened-judged.v1";

/**
 * Pages that showed a signed-in marker while nobody was known to be signed in, for
 * `SEEN_MARKER_MS` (ADR 0029 amendment of 2026-12-30). The oldest go first.
 */
export const SEEN_MARKERS_KEY = "session:pateat.login-seen-markers.v1";

export const tabIdSchema = v.pipe(v.number(), v.integer(), v.minValue(0));

/**
 * An entry of `AGENT_PROGRESS_KEY`: a login that runs reports again by itself, but not which
 * detail it needs.
 */
export const agentProgressSchema = v.strictObject({
  tabId: tabIdSchema,
  state: v.picklist(["running", "failed", "not_started"]),
  reason: v.string(),
  site: v.string(),
  /** The top document that was shown then. */
  page: v.optional(v.string()),
});

export const revisionSchema = v.pipe(v.number(), v.integer(), v.minValue(1));

/**
 * A sign-in entry press (ADR 0031), kept in session storage until its tab closes so the
 * one-press-per-10-minutes limit and the check of the next page survive a worker restart.
 * `documentId` and `url` are the pressed page's, so the same page announcing again is not
 * taken as the next one; `checked` once the next page passed or the recipe was blocked.
 */
export const entryPressSchema = v.strictObject({
  tabId: tabIdSchema,
  origin: v.string(),
  recipeId: v.string(),
  revision: revisionSchema,
  pressedAt: isoTimeSchema,
  documentId: v.string(),
  url: v.string(),
  /** The vault items that matched the pressed page, which a next page on another site must match too. */
  items: v.array(v.strictObject({ connectionId: v.string(), itemId: v.string() })),
  checked: v.optional(v.literal(true)),
  /** The pressed document itself showed the sign-in, which its entry is not pressed again for. */
  opened: v.optional(v.literal(true)),
  /**
   * The time the login after the press took on the pressed page (ADR 0019): since when
   * that page was seen, with its service and person time. The login on the next page
   * takes it over once, and it is dropped then.
   */
  timing: v.optional(
    v.strictObject({
      since: v.pipe(v.number(), v.integer(), v.minValue(0)),
      serviceMs: v.pipe(v.number(), v.integer(), v.minValue(0)),
      networkMs: v.pipe(v.number(), v.integer(), v.minValue(0)),
      personMs: v.pipe(v.number(), v.integer(), v.minValue(0)),
    }),
  ),
});

/**
 * A tab another tab opened and its latest top documents, the one it shows first. Each has the
 * opener's undecided login of its origin that had submitted when the document first announced
 * itself: only that login may end on it. One that was open before the submission has no
 * `attemptId`, also when it announces itself or shows again.
 */
export const openedTabSchema = v.strictObject({
  tabId: tabIdSchema,
  openerTabId: tabIdSchema,
  pages: v.array(v.strictObject({ documentId: v.string(), attemptId: v.optional(v.string()) })),
});

/** One such page, when it was last kept, and the recipe's markers it showed. */
export const seenMarkersSchema = v.strictObject({
  origin: v.string(),
  path: v.string(),
  incognito: v.boolean(),
  at: v.pipe(v.number(), v.integer(), v.minValue(0)),
  markers: v.array(v.string()),
});

export type SeenMarkers = v.InferOutput<typeof seenMarkersSchema>;

export type OpenedTab = v.InferOutput<typeof openedTabSchema>;

export type EntryPress = v.InferOutput<typeof entryPressSchema>;

/**
 * The times automatic logins of a registrable site ended `authenticated`, in epoch
 * milliseconds, in the browser's normal or incognito session (ADR 0062).
 */
export const reloginSchema = v.strictObject({
  site: v.string(),
  incognito: v.boolean(),
  at: v.pipe(v.array(v.pipe(v.number(), v.integer(), v.minValue(0))), v.maxLength(RELOGIN_LIMIT)),
});

export type Relogins = v.InferOutput<typeof reloginSchema>;

/** The same for the starts `IDENTIFIER_STARTS_KEY` keeps, of one vault item. */
export const identifierStartSchema = v.strictObject({
  ...reloginSchema.entries,
  connectionId: v.string(),
  itemId: v.string(),
});

export type IdentifierStarts = v.InferOutput<typeof identifierStartSchema>;

/**
 * The last login of a registrable site (its origin, without one) that started at a code
 * page, in the browser's normal or incognito session, and when it began or ended without
 * signing in (ADR 0049 amendment of 2026-12-24).
 */
export const codeStartSchema = v.strictObject({
  site: v.string(),
  incognito: v.boolean(),
  attemptId: v.string(),
  at: v.pipe(v.number(), v.integer(), v.minValue(0)),
  /** The login left its page to the person, or ended, at `at`. */
  left: v.optional(v.picklist(["watched", "ended"])),
  /** The person started it while an earlier login still held the site. */
  again: v.optional(v.literal(true)),
  /** The login typed its code on another origin of the site (ADR 0022 amendment of 2026-12-25). */
  moved: v.optional(v.literal(true)),
});

export type CodeStart = v.InferOutput<typeof codeStartSchema>;

/**
 * An entry recipe revision this worker blocked but could not store (ADR 0031). Revisions
 * only grow, also for a recipe generated again after a revocation, so a block never
 * applies to a later revision.
 */
export const entryBlockSchema = v.strictObject({
  recipeId: v.string(),
  revision: revisionSchema,
  reason: v.picklist(["left-site", "no-sign-in", "sign-up"]),
  blockedAt: isoTimeSchema,
});

export type EntryBlock = v.InferOutput<typeof entryBlockSchema>;

/**
 * An account the user picked in the toolbar popup (ADR 0021). It is used instead of the
 * saved default by the refused document it restarted and then by the attempt that
 * document started, on that login's later pages too. It is saved as the default after
 * confirmed `authenticated` only with `makeDefault`.
 */
export const pickedAccountSchema = v.strictObject({
  tabId: v.pipe(v.number(), v.integer(), v.minValue(0)),
  origin: v.string(),
  documentId: v.string(),
  /** Set once the picked login starts; until then the pick applies to `documentId` only. */
  attemptId: v.optional(v.string()),
  connectionId: v.string(),
  itemId: v.string(),
  makeDefault: v.boolean(),
  /** Explicit one-shot login: keeps no session account and never resumes a pause. */
  manual: v.optional(v.literal(true)),
  /** Identifies the pending permission that owns an unstarted manual pick and its prompt. */
  manualRequestId: v.optional(v.string()),
  /** How long the popup offered the choice before the pick: the person's time (ADR 0019). */
  waitedMs: v.pipe(v.number(), v.integer(), v.minValue(0)),
  /**
   * Chosen by the value the page set in its account input, not in the popup (ADR 0028
   * amendment of 2026-10-23): kept like a pick so the login's later pages use it too, and
   * never saved as the default.
   */
  site: v.optional(v.literal(true)),
});

export type PickedAccount = v.InferOutput<typeof pickedAccountSchema>;

/**
 * A document refused because several accounts match it, or because its tab asks for an
 * account (`ask`, ADR 0021 D, ADR 0062); the popup offers these candidates.
 */
export const pendingChoiceSchema = v.strictObject({
  document: loginDocumentSchema,
  /** When the document was first offered the choice, in epoch milliseconds (ADR 0019). */
  at: v.pipe(v.number(), v.integer(), v.minValue(0)),
  candidates: v.array(v.strictObject({ connectionId: v.string(), itemId: v.string() })),
  ask: v.optional(askReasonSchema),
  /** Refused because automatic login of the site is paused (ADR 0062). */
  paused: v.optional(v.literal(true)),
});

/**
 * A secret question the judge paired with one of the login item's custom fields (ADR 0061,
 * owner 2026-10-23): the answer input, the field, the question in its compared form, which
 * the page must show as one whole question, and as the judge copied it from the page
 * (`shown`, trimmed), for the popup only. The popup proposes it; only the owner's
 * confirmation links it.
 */
export const pairedQuestionSchema = v.strictObject({
  field: detailSourceFieldSchema.options[1],
  question: storedQuestionSchema,
  shown: shownQuestionSchema,
});

export type PairedQuestion = v.InferOutput<typeof pairedQuestionSchema> & {
  target: LoginFieldTarget;
};

/**
 * A `detail` handler that a tab's login stopped at because no linked vault field had a
 * value for it (ADR 0061); the popup proposes fields for it while the tab shows `document`.
 */
export const detailOfferSchema = v.strictObject({
  document: loginDocumentSchema,
  path: v.string(),
  attemptId: v.string(),
  /** The handler's index in the login's recipe, for the log. */
  handler: v.pipe(v.number(), v.integer(), v.minValue(0)),
  /** The login item and its site. */
  account: v.strictObject({ connectionId: v.string(), itemId: v.string(), origin: v.string() }),
  /**
   * The handler's fields Pateat fills: one in one input, which for a secret question's
   * answer may carry the judge's pairing until the owner confirms it, or one split over
   * several inputs.
   */
  fields: v.pipe(
    v.array(
      v.union([
        v.pipe(
          v.strictObject({
            detail: signInDetailSchema,
            format: v.optional(detailFormatSchema),
            target: loginFieldTargetSchema,
            paired: v.optional(pairedQuestionSchema),
          }),
          v.check(
            (entry) => detailFormatFits(entry.detail, entry.format),
            "A birth date or card expiry input has a format of its own, and no other input has one",
          ),
        ),
        detailFieldSchema.options[1],
      ]),
    ),
    v.minLength(1),
    v.maxLength(3),
  ),
  /** The handler's button, which must still show for the popup's fill. */
  target: loginTargetSchema,
});

export type DetailOffer = v.InferOutput<typeof detailOfferSchema>;

/** A link filled from the popup, saved once the tab's login `attemptId` is confirmed. */
export const pendingDetailSchema = v.strictObject({
  tabId: v.pipe(v.number(), v.integer(), v.minValue(0)),
  attemptId: v.string(),
  handler: v.pipe(v.number(), v.integer(), v.minValue(0)),
  connectionId: v.string(),
  link: detailLinkSchema,
  /**
   * Filled by the login from a field that gives the detail, without a link (ADR 0061,
   * owner 2026-11-21 10:12 UTC), rather than by the popup's Fill.
   */
  proposed: v.optional(v.literal(true)),
  /**
   * With `proposed`, for a value sent once (ADR 0061 amendment of 2026-12-30): what a refusal
   * keeps of it. Its field never becomes a link.
   */
  once: v.optional(v.omit(refusedDetailValueSchema, ["refusedAt"])),
});

export type PendingDetail = v.InferOutput<typeof pendingDetailSchema>;

/** A refused link; a secret question's answer names its question's field too. */
export const refusedDetailSchema = v.strictObject({
  ...v.omit(detailLinkSchema, ["source"]).entries,
  field: v.optional(detailLinkSchema.entries.source.entries.field),
});

export type RefusedDetail = v.InferOutput<typeof refusedDetailSchema>;

/** A tab and origin that asks for an account until a pick logs in (ADR 0021 D). */
export const askSchema = v.strictObject({
  tabId: v.pipe(v.number(), v.integer(), v.minValue(0)),
  origin: v.string(),
});

export type PendingChoice = v.InferOutput<typeof pendingChoiceSchema>;
