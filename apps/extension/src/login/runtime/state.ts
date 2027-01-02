import {
  type LoginAccount,
  type LoginAttemptMetadata,
  type LoginDocument,
  type RefusedDetailValue,
} from "@pateat/contracts";
import { frameKey } from "./steps";
import { createSsoState } from "./sso-state";
import { createSsoChoiceController } from "../sso-choice";
import { createLoginWindows } from "./login-windows";
import type { BirthDateWork, SubmittedBirthDate, WaitingBirthDate } from "./confirm-birth-date";
import type { IdentityPressed } from "./identity-press";
import { createConfirmState } from "./confirm-state";
import { sessionValue, trustedRecord } from "../../storage";
import { CODE_PAGES_KEY, createCodePages } from "./code-pages";
import type { ChoiceCodeWait } from "./choice-code";
import type { ChoicePressed } from "./choice-refused";
import { createConfirmCodeState } from "./confirm-code-wait";
import type { TabProgress } from "../agent-progress";
import { createLoginBadge, memoryBadgeStorage, setActionBadge } from "../badge";
import { DEFAULT_PROBE_ORIGIN, DEMO_PROBE_ACCOUNT, type ProbeAccount } from "../dummy";
import { createLoginPauses, LOGIN_PAUSES_COPY_KEY, LOGIN_PAUSES_KEY } from "../pause";
import { CODE_NOTICES_KEY, createCodeNotices } from "../code-notices";
import type { RefusedPassword } from "./refused-passwords";
import type { PausingSettings } from "../sites";
import { createAccountPicks } from "../switch";
import { noLoginRecipes } from "./deps";
import {
  type LiveDocument,
  type Execution,
  type KeypadPress,
  type ParkedRequest,
  type ChoicePasskeys,
  type ConfirmVisit,
} from "./types";
import { type GenerationOutcome } from "./report";
import {
  type PickedAccount,
  type PendingChoice,
  type CodeStart,
  type IdentifierStarts,
  type Relogins,
  type EntryPress,
  type EntryBlock,
  type OpenedTab,
  type SeenMarkers,
  type DetailOffer,
  type PendingDetail,
  type RefusedDetail,
  STORAGE_KEY,
  CONFIG_KEY,
} from "./session-schemas";

import type { SettingsRuntime, LoginRuntimeOptions } from "./deps";
import type { DetailFillGrant } from "./detail-popup";
import type { BindingReviewState } from "./binding-review-state";
import type { ManualStart } from "./manual-scope";
import type { MovedAccount } from "./moved-account";
import type { MovedCodePage } from "./moved-code";
import type { PersonStep } from "./types";
import type { SentCodeWait } from "./sent-code";

export function createRuntimeState(settings: SettingsRuntime, options: LoginRuntimeOptions) {
  const { fields, usernames, sites, recipes = noLoginRecipes, uris, generation, repairs } = options;

  /** Account switches' and the browser session's picks (ADR 0063). */
  const accountPicks = createAccountPicks();

  const badge =
    options.badge ?? createLoginBadge({ setBadge: setActionBadge, storage: memoryBadgeStorage() });

  const pauses =
    options.pauses ??
    createLoginPauses(
      sessionValue(LOGIN_PAUSES_KEY),
      Date.now,
      trustedRecord(LOGIN_PAUSES_COPY_KEY),
    );

  let origin = DEFAULT_PROBE_ORIGIN;

  let account: ProbeAccount = DEMO_PROBE_ACCOUNT;

  let probePasskey: "discoverable" | "second-factor" | undefined = undefined;

  let probeTotp = false;

  let probeNoPassword = false;

  // The probe's own step wait; undefined, as always in production, for the full one.
  let probeStepWaitMs: number | undefined = undefined;

  const documents = new Map<string, LiveDocument>();
  const ssoChoices =
    options.sso &&
    createSsoChoiceController({
      source: options.sso,
      readSettings: () => settings.handle({ version: 1, type: "settings.get" }),
      // Saved at once and uploaded like an account choice (ADR 0085).
      ...(settings.update ? { updateSettings: settings.update } : {}),
      currentDocument: (document) => {
        const live = documents.get(frameKey(document));
        return live?.document.documentId === document.documentId &&
          live.document.origin === document.origin
          ? live.path
          : undefined;
      },
    });

  /**
   * By attempt ID, the login's wait for a code sent to the person (ADR 0092) and, once it
   * came, the code until it is typed. Kept in memory only, as the wait's key is: a
   * restarted worker has none, and its `sent-code` handler is left to the person.
   */
  const sentCodes = new Map<string, SentCodeWait>();
  /**
   * The registrations under way of waits that no page asked for yet, by login ID
   * (`awaitFirstCode`): the login's code page waits for its own.
   */
  const firstCodes = new Map<string, { site: string; done: Promise<unknown> }>();
  const codeNotices = options.codeNotices ?? createCodeNotices(sessionValue(CODE_NOTICES_KEY));

  /** Pending popup fills only; no values, persistence or authority after their reply. */
  const detailFills = new Map<string, DetailFillGrant>();

  const attempts = new Map<number, Execution>();

  /**
   * The keypad fill of each attempt whose page told of its first key press, by attempt ID
   * (ADR 0067), until the fill stops or the next operation answers. Kept in memory only:
   * after a worker restart a replaced page is not taken as the keypad's own submission.
   */
  const keypadPresses = new Map<string, KeypadPress>();

  /**
   * By tab, page and fields: the last fill that pressed a software keyboard's keys for them
   * and when (`mayPressKeys`). Kept in memory only: a page that sends the value at its last
   * key and asks again does so at once.
   */
  const pressedFields = new Map<string, { operationId: string; at: number }>();

  /**
   * By attempt ID, the secrets of the chosen characters fields (ADR 0091) of the fill
   * operation being delivered, by slot, which the page asks the characters of at its
   * positions (`login.characters`) instead of getting the value. Each is given once and
   * dropped once the operation answers. Kept in memory only.
   */
  const chosenSecrets = new Map<string, { operationId: string; values: Map<string, string> }>();

  /**
   * By attempt ID, the document each new login of this worker began in; a resumed or
   * recovered one has none, so it never counts as unsubmitted (ADR 0066).
   */
  const begunIn = new Map<string, string>();

  // ADR 0029's sign-in state reads these, kept in memory only and never stored.
  /**
   * By tab: when the attempt last delivered an effect step, the document it ran in, whether
   * the step submits (`submit`), whether it asks for a passkey itself (the `passkey` route,
   * or a `passkey` handler's click; `request` for its own step only, so S5 counts its
   * request only while no answer of Pateat's followed it), and the first other top
   * document of the
   * tab announced after it, within `SITE_MOVE_MS` (`next`). After a password step's
   * submission, that first new document alone is read for a sign-in form shown again
   * (ADR 0029). `code`: when the attempt last submitted a TOTP code, or may have, as the
   * code's click or a code fill the page may submit by itself, which lets a move to
   * another site stand for its result (ADR 0022).
   */
  const effects = new Map<
    number,
    {
      attemptId: string;
      at: number;
      document: LoginDocument;
      submits: boolean;
      passkey: boolean;
      /**
       * The step itself asks for a passkey: the `passkey` route's own step or a `passkey`
       * handler's click, not a later handler's step on that route.
       */
      request: boolean;
      /**
       * When this attempt's latest step that asked for a passkey was delivered, kept by the
       * later steps of a handler after it, which Pateat's answer must follow to count as the
       * attempt's sent credential (ADR 0029, ADR 0065, amended 2026-11-08).
       */
      requestAt?: number;
      /**
       * The path of the page a passkey was answered on at a stop just past the plan's last
       * step, which later documents of the tab read too (`answeredHere`, ADR 0036).
       */
      stopPath?: string | undefined;
      /** The step's tab opened a tab, or a page in one it had opened, since the step. */
      openedTab?: true;
      next?: string;
      code?: number;
    }
  >();

  /**
   * By tab: the attempt that filled the item's password into its page and whether a
   * submitting step followed (`submitted`), so a passkey answered after that is a second
   * factor rather than the sign-in itself (ADR 0022).
   */
  const passwordFills = new Map<
    number,
    {
      attemptId: string;
      submitted: boolean;
      /** The last submitting step's time. */
      at?: number;
      /** The time of the step that sent the password, which a later submitting step keeps. */
      sentAt?: number;
      /** The refusals the password's submission ended, unless nothing was pressed (ADR 0085). */
      forgot?: { operationId: string; entries: Promise<RefusedPassword[]> };
    }
  >();

  /**
   * By tab: when the site last answered the attempt with its sign-in form again in a new
   * document (`noteFormAgain`), after which a quiet page of another site is no result of the
   * steps before (ADR 0022 amendment of 2026-12-30).
   */
  const formsAgain = new Map<number, { attemptId: string; at: number }>();

  /** By tab: the URL of the document the attempt's first fill ran in, for E3. */
  const signInUrls = new Map<number, { attemptId: string; url: string }>();

  /**
   * By tab: the attempt that pressed, or was about to press, a stay-signed-in question
   * (ADR 0065 amendment of 2026-11-22), which presses at most one, in any document. Kept in
   * memory only: a worker restart forgets it, so an attempt that outlives one may press once
   * more, at most once per restart.
   */
  const stayPresses = new Map<number, string>();

  /** By tab and origin: the last passkey request of the top document, outside conditional mediation. */
  const passkeyRequests = new Map<string, number>();

  /**
   * By tab and origin: the last passkey request of the top document in whatever way (`at`),
   * and the last that may show a prompt, so not a conditional one but also one the bridge
   * left to the browser unread (`promptAt`); ADR 0034 amendment of 2026-12-25. `documentId` is
   * the document of the last one.
   */
  const passkeyAsks = new Map<
    string,
    { at: number; promptAt?: number; documentId?: string | undefined }
  >();

  /**
   * By tab and origin: the last assertion the passkey bridge returned, its RP ID, the
   * document it went to, the vault item it was signed with and, when no login of the tab's
   * origin ran, the top document it signed in, else that login (`attemptId`) until
   * the answer served one of its buttons (`passkey-answered-step.ts`).
   */
  const passkeyAnswers = new Map<
    string,
    {
      at: number;
      rpId: string;
      documentId?: string;
      item?: { connectionId: string; itemId: string };
      signedIn?: string;
      attemptId?: string;
    }
  >();

  /**
   * By tab and origin: the person's latest own sign-in step in the tab's top document (ADR
   * 0034 amendment of 2026-11-17), and the next top document of the origin in the tab after
   * it. Kept in memory only; one named passkey answer uses it up.
   */
  const personSteps = new Map<string, PersonStep>();

  /**
   * By tab: the page of another origin of the site that a top-level attempt's tab moved to
   * and that asked for a passkey, while the attempt waits for the tab's next top page (ADR
   * 0022): a passkey answered there with the attempt's own item lets that page complete it.
   */
  const passkeyPages = new Map<
    number,
    { attemptId: string; document: LoginDocument; requestedAt: number }
  >();

  /**
   * By tab: the page of another origin of the site that asks for the authenticator app's
   * code once a top-level attempt sent its password, while it holds the attempt (ADR 0022
   * amendment of 2026-12-25). Kept in memory only: a restarted worker types no code there.
   */
  const movedCodes = new Map<number, MovedCodePage>();

  /** By tab: the account of the login that just moved it to another origin. Memory only. */
  const movedAccounts = new Map<number, MovedAccount>();

  /** By tab: when the control of a timed-out page was last pressed (`TIMED_OUT_PRESSES_KEY`). */
  const timedOutPresses = new Map<number, number>();

  /** By tab: when a login last started with such an account (`ACCOUNTS_MOVED_KEY`). */
  const accountsMoved = new Map<number, number>();

  /**
   * By tab: the check of a move to another origin after a passkey answer, a password
   * submission or a second factor, while its new top page is read (ADR 0022).
   */
  const siteMoves = new Map<number, Promise<boolean>>();

  /**
   * By tab: frames of a moved attempt's new page refused while its top page decides the
   * move (ADR 0022), asked to announce again once that page ended the attempt.
   */
  const movedFrames = new Map<number, { attemptId: string; frames: LoginDocument[] }>();

  /**
   * By attempt: the judgement of the page `live` its tab moved to (ADR 0022), until the
   * attempt ends, so the same document announcing again waits for it, or takes what it said,
   * rather than sending the page twice.
   */
  const moveJudgements = new Map<string, { live: LiveDocument; verdict: Promise<boolean> }>();

  /**
   * By tab: the `password` login in a frame whose frame went away with its page, by a new
   * top document or by a URL change in place, as a single-page site's route after a
   * sign-in in a frame (ADR 0086), until a hello of the tab's top page ends that login on
   * its page. An entry reads only for the tab's current login: one of a login that ended
   * another way, or whose frame announced again, is dropped at a top hello while that
   * login still holds the tab, else when the tab closes or another entry replaces it.
   */
  const leftFrames = new Map<number, string>();

  /**
   * By tab: its top pages and the logins of the tab that opened it (ADR 0022 amendment of
   * 2026-12-26), kept in session storage until the tab closes.
   */
  const openedTabs = new Map<number, OpenedTab>();

  /** When each tab was created, while this worker runs and the tab is open. */
  const createdTabs = new Map<number, number>();

  /** The logins that sent a page of a tab they opened to the judge, until they end. */
  const openedJudged = new Set<string>();

  /** By page and cookies: the markers it showed to nobody known (`SEEN_MARKERS_KEY`). */
  const seenMarkers = new Map<string, SeenMarkers>();

  /**
   * By tab, document and path: the reading of an opened tab's page for its opener's login
   * while it runs, so the page announcing again waits for it.
   */
  const openedReadings = new Map<string, Promise<void>>();

  /** Top documents' own conditional passkey requests, waiting for their login (ADR 0034). */
  const parkedRequests = new Set<ParkedRequest>();

  /**
   * By the request's signal: the path its tab showed when it first came, kept when the
   * request waits again after a failed answer (ADR 0034 amendment of 2026-11-17).
   */
  const requestPaths = new WeakMap<AbortSignal, { path?: string }>();

  /** By tab: its popup choice outside an ask and whether it offers a passkey (ADR 0034). */
  const choicePasskeys = new Map<number, ChoicePasskeys>();

  let reviewTimer: ReturnType<typeof setInterval> | undefined = undefined;

  /**
   * The continuation each attempt asked for and the step it was asked for, by attempt ID
   * (ADR 0018): a later document of the login may use the answer. Kept in memory only, so
   * after a worker restart only the recipe cache can bring it.
   */
  const continuations = new Map<
    string,
    { operationId: string; answer: Promise<GenerationOutcome> }
  >();

  /** By `recordKey`, in the order they were last written. */
  const persisted = new Map<string, LoginAttemptMetadata>();

  /**
   * Tabs Chrome replaced, by their old ID: their records move to the new ID once loaded,
   * so the startup check keeps them although their old ID is no longer open.
   */
  const replacedTabs = new Set<number>();

  const picked = new Map<number, PickedAccount>();

  /** One explicit, page-scoped login request and its last popup result per tab. */
  const manualStarts = new Map<number, ManualStart>();

  /** Tabs whose account switch is logging out (ADR 0063). */
  const switchesRunning = new Set<number>();

  /**
   * The tab each running switch drives, by its current ID: Chrome may replace the tab
   * meanwhile (`tabs.onReplaced`), and the switch goes on in the new one.
   */
  const switchTabs = new Map<number, { id: number }>();

  /** Each tab's last account switch, as the popup shows it (ADR 0063). */
  const switchStates = new Map<
    number,
    {
      state: "running" | "signed-out" | "failed";
      reason?: string;
      connectionId: string;
      itemId: string;
    }
  >();

  /**
   * A master password typed for a re-prompt item, by tab and document: the document's next
   * login with that item starts once, within `REPROMPT_GRANT_MS`. Kept in memory only, so a
   * restarted worker asks again.
   */
  const repromptGrants = new Map<
    string,
    { connectionId: string; itemId: string; at: number; manualRequestId?: string }
  >();

  /**
   * Logins that hold the master password, by attempt ID, with its vault account: typed in
   * the chooser window before the login started, or before it read a personal detail from
   * another re-prompt item (ADR 0061, owner 2026-10-23 21:50 UTC). Such a login reads that
   * account's re-prompt items without asking again. Kept in memory only, so a restarted
   * worker asks again.
   */
  const repromptTyped = new Map<string, string>();

  /**
   * The chooser window asking for the master password, by tab and document: for a login's
   * own item (`login`) or before a detail's read (`detail`), with the vault account it
   * checks the password for. A second ask for the document waits for its answer.
   */
  const passwordAsks = new Map<
    string,
    {
      kind: "login" | "detail";
      connectionId: string;
      answer: Promise<{ answer: "verified" | "closed" | "unavailable"; aborted: boolean }>;
      manualRequestId?: string;
    }
  >();

  /** The login each tab's top document refused for the master password, for the popup. */
  const repromptWaiting = new Map<
    number,
    { document: LoginDocument; account: LoginAccount; pick?: PickedAccount }
  >();

  /** Windows asking, by tab and document, so a document announcing again opens no second. */
  const repromptAsking = new Map<string, AbortController>();

  const pending = new Map<number, PendingChoice>();
  const bindingReviews = new Map<number, BindingReviewState>();
  /** Overrides being persisted cannot authorize an announcement that arrives meanwhile. */
  const bindingActivating = new Set<number>();

  /**
   * Reasons already logged, by tab, document and path, and resumed logins already logged,
   * by tab and document; stored with the asks.
   */
  const noted = new Map<string, Set<string>>();

  /**
   * By `recordKey`: tabs that ask after their own login stopped once it submitted, or after
   * their watched login was abandoned.
   */
  const stoppedAsks = new Set<string>();

  /** By `recordKey`: tabs that ask because the site rejected their login of the origin. */
  const rejectedAsks = new Set<string>();

  /**
   * By `recordKey`: tabs whose login ended at a challenge; their next login of the origin
   * is that login started again, which does not start again itself (ADR 0027).
   */
  const restarts = new Set<string>();

  /**
   * Documents filled once while their tab asks, each as `tabId documentId path`, so neither
   * a re-announcement nor a restarted worker fills over what the user typed (ADR 0021 D); a
   * whole document, as `tabId documentId`, that showed the site's rejection of a login is
   * never filled again. The oldest go first.
   */
  const askFills = new Set<string>();
  /** Documents whose automatic SSO method offer the person cancelled (`SSO_CANCELS_KEY`). */
  const ssoCancels = new Set<string>();
  /** Pages that told the password input they may be classified by (`SSO_CLASSIFIED_KEY`). */
  const ssoClassified = new Set<string>();
  /**
   * The pages a hand-off typed on or was refused on, by tab, origin and path, with why
   * (`fenceHandoff`, `SSO_HANDOFFS_KEY`).
   */
  const ssoHandoffs = new Map<string, string>();

  /**
   * By `reloginKey`: when automatic logins of a site ended `authenticated` in the last
   * `RELOGIN_WINDOW_MS`, the oldest first (ADR 0062).
   */
  const relogins = new Map<string, Relogins>();

  /**
   * By `reloginKey`: the site's last login that started at a code page,
   * the oldest first (ADR 0049 amendment of 2026-12-24).
   */
  const codeStarts = new Map<string, CodeStart>();

  /**
   * By site, incognito and item: when its last automatic logins that end with a page's
   * Continue began, the oldest first (ADR 0092 amendment of 2026-12-25).
   */
  const identifierStarts = new Map<string, IdentifierStarts>();

  /** By tab: its sign-in entry press, kept until the tab closes (ADR 0031). */
  const entryPresses = new Map<number, EntryPress>();

  /** By tab: the document whose sign-in entry is being checked and pressed now (ADR 0031). */
  const pressing = new Map<number, string>();

  /**
   * By `${tabId} ${documentId}`: the check of a page after an entry press while it runs, so
   * the same document announcing again waits for it.
   */
  const entryChecks = new Map<string, Promise<void>>();

  /** By tab: when an entry press with no next page so far is checked. */
  const entryTimers = new Map<number, ReturnType<typeof setTimeout>>();

  /**
   * Pages after an entry press that blocked its recipe, as `${tabId} ${documentId}`: they
   * are never sent for generation and start no login (ADR 0031). The oldest go first.
   */
  const entryRefused = new Set<string>();

  /**
   * Blocks this worker could not store, because the device's blocks or its pairing could
   * not be read or written; they hold until the worker stops (ADR 0031).
   */
  const unsavedBlocks: EntryBlock[] = [];

  /** By tab: the `detail` handler its login stopped at for want of a link (ADR 0061). */
  const detailOffers = new Map<number, DetailOffer>();

  /** The offers the person pressed the popup's **Fill** for, whose login enters nothing then. */
  const personFills = new WeakSet<DetailOffer>();

  /**
   * The popup's last card guess for an offer's input (ADR 0061), by attempt, document and
   * input: its key (the settings revision, vault snapshot, candidates and a digest of the
   * page's answer), the item IDs in order and whether it selects; never a digit.
   */
  const cardGuesses = new Map<
    string,
    { key: string; vault: string; order: string[]; preselect: boolean }
  >();

  /** By tab: links filled from the popup, saved once its login is confirmed (ADR 0061). */
  const pendingDetails = new Map<number, PendingDetail[]>();

  /** Refused links not removed yet, by site, login item and detail (ADR 0061). */
  const refusedDetails = new Map<string, RefusedDetail>();

  /** Refused values that the settings may not hold yet, by `refusedDetailKey` (ADR 0061). */
  const refusedValues = new Map<string, RefusedDetailValue>();

  /**
   * The fields of a birth date or phone number that a site refused when a login filled one,
   * or whose link the person removed (`proposalKey`, ADR 0061), so no later login in this
   * browser session fills one again unasked; the popup still offers it.
   */
  const refusedProposals = new Set<string>();

  /**
   * The popup's last read of an offer's birth date or phone number candidates (ADR 0061),
   * by attempt, document and detail: its key (the settings revision, vault snapshot and
   * candidates) and what each candidate shows, by item and field.
   */
  const shownDetails = new Map<string, { key: string; shown: Map<string, string> }>();

  /** Account choices being saved; each bumps the policy revision (ADR 0022). */
  const savingChoices = new Set<Promise<void>>();

  /** Counts account choices saved or attempted, so a new login sees a bump it missed. */
  let remembered = 0;

  // Attempts and the probe configuration are trusted-only device records.
  const attemptRecords = trustedRecord<LoginAttemptMetadata[]>(STORAGE_KEY);

  const probeConfig = trustedRecord<object>(CONFIG_KEY);

  let storageQueue: Promise<void> = Promise.resolve();

  let storageHealthy = true;

  let checkpoint: "before-delivery" | "before-ack" | undefined = undefined;

  let armed: "before-delivery" | "before-ack" | "intent-write-failure" | undefined = undefined;

  let armTimer: ReturnType<typeof setTimeout> | undefined = undefined;

  let releaseCheckpoint: (() => void) | undefined = undefined;

  /**
   * By tab: whether it is in an incognito window, as Chrome reported it. Incognito windows
   * keep their own cookies, so a tab there never shares a site's session with a tab
   * outside them, and neither holds the other back (owner, 2026-10-23).
   */
  const incognitoTabs = new Map<number, boolean>();

  const hellos = new Map<string, number>();

  /**
   * Per tab, the document that last signed in, by submitting a form with a password input
   * or a `one-time-code` input or by getting Pateat's passkey answer, whatever the sign-in method (owner,
   * 2026-11-08), and the tab's next document of that origin when it loads within a minute
   * of it:
   * the page right after a sign-in, which is never sent as a list of accounts (ADR 0028).
   * A later load, such as a reload after a logout in a single-page app, is not one. Kept
   * in memory only.
   */
  const signInSubmits = new Map<number, { origin: string; documentId: string; at: number }>();

  const afterSignIn = new Map<number, string>();

  /**
   * Per tab, its page on whose path a recipe generated as `confirm` or `unclear` starts
   * (ADR 0035), until the tab leaves it: kept in memory only, so a worker restart loses it.
   */
  const confirmVisits = new Map<number, ConfirmVisit>();

  /** The latest announcement of each frame while it is admitted, by the same key. */
  const admitting = new Map<string, Promise<unknown>>();

  /** The site count's crypto job in flight (ADR 0021), which an admission waits for. */
  let counting: Promise<unknown> | undefined = undefined;

  const reviving = new Map<number, Promise<void>>();

  /**
   * The `login.reconnect` sends in flight by tab: a restarted worker's own to each tab it
   * asks to announce again, and the popup offer's to a page the worker does not know.
   * `sent` settles once the restarted worker sent its own, or found none to send.
   */
  const reconnects = {
    sent: Promise.withResolvers<void>(),
    tabs: new Map<number, Promise<unknown>>(),
  };

  /** By tab: the popup's last logged answer, so an open popup asking each second logs once. */
  const popupAnswers = new Map<number, string>();
  /** By tab: the popup's last logged card lists of a `detail` handler (`detail-offer`). */
  const cardListLogs = new Map<number, string>();

  /** Reasons a password variant does not fit the item; any other refusal stops the plan. */
  const variantRefusals = new Set([
    "binding-not-found",
    "binding-slots-mismatch",
    "binding-field-excluded",
    "field-missing",
    "field-ambiguous",
    "field-count-changed",
    "sso-field",
    "totp-field-mismatch",
    "no-route",
  ]);

  /**
   * Consecutive answers that make a document try its start again, by frame and document.
   * The content script tries a start `START_TRIES` times, about half a second apart, and
   * then waits until its form goes; the worker counts the answers to log the page giving up.
   */
  const startTries = new Map<string, { count: number; at: number }>();

  /**
   * The pausing settings last applied (ADR 0062): the exclusion rules and automatic login
   * in private windows, so a settings change can tell what moved.
   */
  let appliedPolicy: PausingSettings | undefined = undefined;

  /**
   * The page of each tab that the agent of a managed browser was told of, and what it was
   * last told (ADR 0093).
   */
  const agentTold = new Map<number, { page: string | undefined; key?: string }>();
  /**
   * How the sign-in of each such tab goes while it waits for no account; `page` is the top
   * document that was shown then, and `asked` the document that was sent to the model, or
   * for a page that waits for the answer about another one like it, their `pageKey`.
   */
  const agentProgress = new Map<
    number,
    TabProgress & { site: string; page: string | undefined; asked?: string | undefined }
  >();
  /** The `pageKey` of each page that this worker asks the model about now. */
  const agentAsks = new Set<string>();
  return {
    agentTold,
    agentProgress,
    agentAsks,
    settings,
    options,
    fields,
    usernames,
    sites,
    recipes,
    uris,
    generation,
    repairs,
    accountPicks,
    badge,
    pauses,
    documents,
    ssoChoices,
    sso: createSsoState(),
    attempts,
    keypadPresses,
    pressedFields,
    chosenSecrets,
    begunIn,
    effects,
    passwordFills,
    formsAgain,
    signInUrls,
    stayPresses,
    passkeyRequests,
    passkeyAsks,
    passkeyAnswers,
    personSteps,
    passkeyPages,
    movedCodes,
    movedAccounts,
    accountsMoved,
    timedOutPresses,
    siteMoves,
    moveJudgements,
    leftFrames,
    openedTabs,
    createdTabs,
    openedJudged,
    seenMarkers,
    openedReadings,
    movedFrames,
    parkedRequests,
    requestPaths,
    choicePasskeys,
    continuations,
    persisted,
    replacedTabs,
    picked,
    manualStarts,
    switchesRunning,
    switchTabs,
    switchStates,
    repromptGrants,
    repromptTyped,
    passwordAsks,
    repromptWaiting,
    repromptAsking,
    pending,
    bindingReviews,
    bindingActivating,
    noted,
    stoppedAsks,
    rejectedAsks,
    restarts,
    askFills,
    ssoCancels,
    ssoClassified,
    ssoHandoffs,
    relogins,
    codeStarts,
    identifierStarts,
    entryPresses,
    pressing,
    entryChecks,
    entryTimers,
    entryRefused,
    unsavedBlocks,
    detailOffers,
    detailFills,
    personFills,
    cardGuesses,
    pendingDetails,
    refusedDetails,
    refusedValues,
    refusedProposals,
    shownDetails,
    savingChoices,
    attemptRecords,
    sentCodes,
    firstCodes,
    confirmCodes: createConfirmCodeState(),
    /** By tab, the wait of a page to choose a mailed password on (`choice-code.ts`). */
    choiceCodes: new Map<number, ChoiceCodeWait>(),
    /** By tab, the last press of the button beside such choices (`choice-refused.ts`). */
    choicePresses: new Map<number, ChoicePressed>(),
    birthDates: {
      /** By tab, the fill of a page that asks only for the birth date (ADR 0035). */
      work: new Map<number, BirthDateWork>(),
      /** By tab, the last such page that was submitted, until the tab shows another path. */
      submitted: new Map<number, SubmittedBirthDate>(),
      /**
       * By tab, the page that got no date, or no press of its passkey button, for a reason that
       * may pass (`birthDatesChanged`).
       */
      waiting: new Map<number, WaitingBirthDate>(),
      /** Has the tab's page looked at again; set as the runtime starts (`watchBirthDate`). */
      look: (_tabId: number): void => undefined,
    },
    /** By tab, the last page that only confirms the person whose button was pressed (ADR 0035). */
    identityPresses: new Map<number, IdentityPressed>(),
    /** By tab, Pateat's last press on a page that then asks for the passkey (`passkey-page.ts`). */
    passkeyPresses: new Map<number, { documentId: string; path: string; at: number }>(),
    codePages: createCodePages(trustedRecord(CODE_PAGES_KEY)),
    codeNotices,
    codeWaits: options.codeWaits,
    confirmFill: createConfirmState(),
    loginWindows: createLoginWindows(),
    probeConfig,
    incognitoTabs,
    hellos,
    signInSubmits,
    afterSignIn,
    confirmVisits,
    admitting,
    reviving,
    reconnects,
    popupAnswers,
    cardListLogs,
    variantRefusals,
    startTries,
    vars: {
      origin,
      account,
      probePasskey,
      probeTotp,
      probeNoPassword,
      probeStepWaitMs,
      reviewTimer,
      remembered,
      storageQueue,
      storageHealthy,
      checkpoint,
      armed,
      armTimer,
      releaseCheckpoint,
      counting,
      appliedPolicy,
      // Chrome may retain an alarm from the previous worker; first synchronize it.
      siteWaitAt: Number.NaN,
      siteWaitAwake: false,
      captchaWaits: 0,
      sessionRead: undefined!,
      sessionLoaded: undefined!,
      loaded: undefined!,
      policyRead: undefined!,
    } as {
      origin: string;
      account: ProbeAccount;
      probePasskey: "discoverable" | "second-factor" | undefined;
      probeTotp: boolean;
      /** The synthetic item holds no password (`password: "empty"`, ADR 0092). */
      probeNoPassword: boolean;
      probeStepWaitMs: number | undefined;
      reviewTimer: ReturnType<typeof setInterval> | undefined;
      remembered: number;
      storageQueue: Promise<void>;
      storageHealthy: boolean;
      checkpoint: "before-delivery" | "before-ack" | undefined;
      armed: "before-delivery" | "before-ack" | "intent-write-failure" | undefined;
      armTimer: ReturnType<typeof setTimeout> | undefined;
      releaseCheckpoint: (() => void) | undefined;
      counting: Promise<unknown> | undefined;
      appliedPolicy: PausingSettings | undefined;
      /** When the site-wait alarm was last set for, as `armSiteWait` set it. */
      siteWaitAt: number | undefined;
      /** Whether `keepAwake` was last told that a login waits for the site. */
      siteWaitAwake: boolean;
      /**
       * How many logins wait in the page for the person's CAPTCHA (`captchaSettles`): the
       * worker is kept up meanwhile, as no read of the page resets its idle timeout.
       */
      captchaWaits: number;
      sessionRead: Promise<void>;
      sessionLoaded: Promise<void>;
      loaded: Promise<void>;
      policyRead: Promise<void>;
    },
  };
}

export type Runtime = ReturnType<typeof createRuntimeState>;
