import { ssoScope } from "./sso-scope";
import { installSsoLifecycle, ssoVaultChanged } from "./sso/flow";
import * as v from "valibot";
import {
  parseAttemptMetadata,
  recoverLoginAttempt,
  type LocalSettings,
  type SettingsChangeCause,
} from "@pateat/contracts";
import { browser, type Browser } from "wxt/browser";
import { storage } from "wxt/utils/storage";
import { configureSchema } from "../wire";
import { DEMO_PROBE_ACCOUNT } from "../dummy";
import { allowlistOf } from "../pause";
import { armSiteWait, dropKept, quietly } from "./session-store";
import { endLostSiteWaits, endSiteWaits } from "./site-wait";
import {
  PICKS_KEY,
  AGENT_PROGRESS_KEY,
  CHOICES_KEY,
  STOPPED_ASKS_KEY,
  RESTARTS_KEY,
  SSO_CANCELS_KEY,
  SSO_CLASSIFIED_KEY,
  SSO_HANDOFFS_KEY,
  REJECTED_ASKS_KEY,
  ASK_FILLS_KEY,
  ENTRY_PRESSES_KEY,
  NOTED_KEY,
  RELOGINS_KEY,
  OPENED_TABS_KEY,
  OPENED_JUDGED_KEY,
  SEEN_MARKERS_KEY,
  seenMarkersSchema,
  openedTabSchema,
  ACCOUNTS_MOVED_KEY,
  TIMED_OUT_PRESSES_KEY,
  CODE_STARTS_KEY,
  IDENTIFIER_STARTS_KEY,
  identifierStartSchema,
  DETAIL_OFFERS_KEY,
  PENDING_DETAILS_KEY,
  REFUSED_PROPOSALS_KEY,
  pickedAccountSchema,
  pendingChoiceSchema,
  agentProgressSchema,
  askSchema,
  reloginSchema,
  codeStartSchema,
  entryPressSchema,
  detailOfferSchema,
  pendingDetailSchema,
} from "./session-schemas";
import { choiceBadge, recordKey, reloginKey } from "./steps";
import { armEntryTimer, asksEveryTime } from "./entry-press";
import { probeMode } from "./constants";
import { pausesOfLastBrowser, pausingSettings, showTabPause, pauseOf } from "./pause";
import { frameLeftInPlace, movedLogin } from "./moves";
import { moveOpenedTab } from "./opened-tab";
import { seenKey } from "./seen-markers";
import { ssoTabLoaded } from "./sso-choices";
import {
  forgetTab,
  reportClosed,
  incognitoClosed,
  active,
  handle,
  settingsChanged,
  choiceDefaults,
  loginAccount,
} from "./messages";
import { saveSession } from "./attempt";
import { loadMethods, restoreMethods } from "./methods";
import { terminal } from "./attempt-state";
import { BINDING_REVIEWS_KEY, bindingReviewStateSchema } from "./binding-review-state";
import { agentPageLeft, dropAgentPage, tellAgent, tellOpenTabs } from "./agent-account";
import { clearChoice, revive } from "./choice";
import { type Sender } from "./types";
import { endManual } from "./manual-scope";
import { linkOfferMoved } from "./link-offer";
import { watchBirthDate } from "./birth-date-watch";
import { confirmCodeLeft, recheckConfirmCodes } from "./confirm-code";
import { removeLeftoverCodes } from "./sent-code-shown";
import { identifierStartKey } from "./identifier-start";
import { reloginLimited } from "./relogin";
import {
  passkeyReverification,
  passkeyAsked,
  passkeyRequested,
  passkeyAnswered,
  conditionalRequest,
} from "./passkey";
import { decideReverification, leftLogin } from "./passkey-reverify";
import { installPageMoney } from "./page-money";
import { installPageReach } from "./page-reach";
import { passkeyAnsweredStep } from "./passkey-answered-step";
import { openedElsewhere } from "./passkey-unasked";
import type { PageRead, ReverificationPage } from "../../passkeys/runtime-shared";
import type { Runtime } from "./state";
import { explicitlyPicked, pagePermission, signInPermission } from "./page-permission";
import { createRuntimeState } from "./state";
import { moveConfirmTab } from "./confirm-state";
import { installLoginWindows, reviewWindows, withdrawWindowsPermission } from "./login-windows";
import { createCardLogin } from "./card-account";
import { trackReconnect } from "./confirm-announce";
import type { SettingsRuntime, LoginRuntimeOptions } from "./deps";

export { LOGIN_SITE_WAIT_ALARM, LOGIN_WINDOWS_ALARM } from "./constants";

/**
 * Coordinator is packaged production code. Production admits only `sites` documents and
 * uses `recipes`; the loopback probe adapter and its controls exist only in the probe build.
 * Account metadata comes from each live settings read; values come from `fields` per fill.
 */
export function createLoginRuntime(settings: SettingsRuntime, options: LoginRuntimeOptions) {
  const rt = createRuntimeState(settings, options);
  rt.birthDates.look = (tabId) => watchBirthDate(rt, tabId);
  startRuntime(rt);
  /**
   * The site count's way to the vault (ADR 0021): the same vault-replacement hold an
   * admission takes, and each crypto job run only while no login runs and no page is being
   * admitted, checked again before each job.
   */
  const siteCount = {
    hold: async (): Promise<() => void> =>
      (await rt.options.vault?.enter(false)) ?? (() => undefined),
    async step<T>(job: () => Promise<T>): Promise<{ value: T } | undefined> {
      if (rt.admitting.size > 0 || (await active(rt)) || rt.admitting.size > 0) return undefined;
      const run = job();
      rt.vars.counting = run;
      try {
        return { value: await run };
      } finally {
        if (rt.vars.counting === run) rt.vars.counting = undefined;
      }
    },
  };
  return {
    async passkeyPagePermission(input: {
      tabId: number;
      origin: string;
      documentId: string;
      conditional: boolean;
      userActivation: boolean;
      allowCredentials: boolean;
      /** The bridge decides the request as a re-verification itself (`decideReverification`). */
      reverification?: true;
    }): Promise<string | undefined> {
      await rt.vars.loaded;
      await rt.vars.sessionLoaded;
      const sso = rt.sso.flows.get(input.tabId);
      if (sso) {
        if (input.origin !== sso.selected.origin) return "sso-in-progress";
        await rt.admitting.get(`${input.tabId}:0`);
        const child = rt.attempts.get(input.tabId);
        if (
          !child ||
          child.metadata.id !== sso.childId ||
          child.live.document.documentId !== input.documentId ||
          !(await ssoScope(rt, sso, child.live))?.()
        )
          return "sso-child-not-ready";
      }
      const snapshot = await settings.handle({ version: 1, type: "settings.get" });
      if (!snapshot.ok) return "settings-unavailable";
      if (
        input.reverification ||
        (input.allowCredentials &&
          !input.conditional &&
          (await passkeyReverification(rt, input.tabId, input.origin, input.documentId)))
      ) {
        const confirm = pagePermission(snapshot.snapshot.settings, input.origin, "confirm");
        if (confirm.permission !== "fill") return "confirm-off";
        return input.reverification ? undefined : "confirm-fill";
      }
      if (input.userActivation && !input.conditional) return undefined;
      if (explicitlyPicked(rt, input)) return undefined;
      // A frame's request follows the rule of its tab's site too, as its logins do.
      const topUrl = await browser.tabs.get(input.tabId).then(
        (tab) => tab.url,
        () => undefined,
      );
      const permission = signInPermission(snapshot.snapshot.settings, {
        url: input.origin,
        ...(topUrl ? { topUrl } : {}),
      });
      if (permission.permission !== "auto") return "sign-in-fill";
      return undefined;
    },
    handle: (message: unknown, sender: Sender) => handle(rt, message, sender),
    /** Local chooser seam for the SSO coordinator; it never executes a login. */
    ssoChoices: rt.ssoChoices,
    /**
     * Ends the SSO flows and withdraws the SSO offers whose vaults really changed; a status
     * read keeps them.
     */
    vaultStateMayChange: async () => {
      await recheckConfirmCodes(rt, "vault");
      await ssoVaultChanged(rt);
      await rt.ssoChoices?.vaultStateMayChange();
    },
    /**
     * What pauses automatic login of a page (ADR 0062), as a payment page's card judgement
     * reads it before sending the page (ADR 0035 amendment of 2026-12-11).
     */
    pauseOf: (
      live: { url: string; incognito?: boolean | undefined },
      kinds: { private?: false } = {},
    ) => pauseOf(rt, live, kinds),
    /**
     * Whose login a card verification form belongs to, and the card kept for it (ADR 0035
     * amendment of 2026-12-25).
     */
    card: createCardLogin(rt),
    settingsChanged: (source: "synced" | "saved", cause?: SettingsChangeCause) =>
      settingsChanged(rt, source, cause),
    siteCount,
    /** A site default was saved outside the settings page, as by the passkey chooser. */
    siteDefaultSaved: () => void choiceDefaults(rt),
    active: () => active(rt),
    /** The settings page takes back the permission for a login's windows (ADR 0009). */
    withdrawWindows: () => withdrawWindowsPermission(rt),
    /** The time of the pop-ups a press was allowed may be over (`windowsEnd`, ADR 0009). */
    windowsDue: () => reviewWindows(rt),
    /**
     * The site-wait alarm fired (`siteWait`): ends the logins whose wait for the site ran
     * out and sets the alarm for the next one (ADR 0022, amended 2026-11-03).
     */
    siteWaitDue: () => endSiteWaits(rt),
    loginAccount: (tabId: number, siteOrigin: string, documentId?: string) =>
      loginAccount(rt, tabId, siteOrigin, documentId),
    /** A login of the tab that moved to the requesting page (ADR 0036, 2026-11-17 D). */
    movedLogin: (tabId: number, pageOrigin: string, documentId: string) =>
      movedLogin(rt, tabId, pageOrigin, documentId),
    passkeyReverification: (
      tabId: number,
      siteOrigin: string,
      documentId?: string,
      named?: boolean,
    ) => passkeyReverification(rt, tabId, siteOrigin, documentId, named),
    /** Whose passkey answers a re-verification, or why none does (ADR 0035, 2026-12-30). */
    decideReverification: (page: ReverificationPage) => decideReverification(rt, page),
    /** Whether a login's request comes from where money may move, after a press since the login. */
    leftLogin: (tabId: number, siteOrigin: string, documentId: string, page: PageRead) =>
      leftLogin(rt, tabId, siteOrigin, documentId, page),
    passkeyAsked: (tabId: number, siteOrigin: string, prompts: boolean, documentId?: string) =>
      passkeyAsked(rt, tabId, siteOrigin, prompts, documentId),
    passkeyRequested: (tabId: number, siteOrigin: string) =>
      passkeyRequested(rt, tabId, siteOrigin),
    passkeyAnswered: (
      tabId: number,
      siteOrigin: string,
      rpId: string,
      item?: { connectionId: string; itemId: string },
      facts?: { silent?: true; incognito: boolean; documentId?: string },
    ) => {
      passkeyAnswered(rt, tabId, siteOrigin, rpId, item, facts);
      // A failure to save the step ends that login elsewhere; the answer stays as it is.
      void passkeyAnsweredStep(rt, tabId, siteOrigin).catch(() => undefined);
    },
    conditionalRequest: (input: {
      tabId: number;
      origin: string;
      documentId: string;
      signal: AbortSignal;
      /** Whether the tab is incognito, as the request's sender says (ADR 0062). */
      incognito?: boolean;
      /** The page's own path as it asked, unchecked (ADR 0034). */
      path?: string;
      /** The request names its credentials (ADR 0034 amendment of 2026-11-17). */
      namesCredentials?: boolean;
    }) => conditionalRequest(rt, input),
    /**
     * Whether a passkey request of the origin treats the saved default as unset (ADR 0063):
     * `paused` while automatic login of its site is paused in the window kind of its tab
     * (ADR 0062), else true when Pateat logged in to its site twice in 10 minutes (the
     * relogin guard) or its site asks every time after a pick that did not make its account
     * the default. Automatic login being off in private windows does not count: the person's
     * own request there is answered as in any window (ADR 0062 E).
     */
    defaultUnset: async (
      pageOrigin: string,
      incognito: boolean,
      /**
       * The settings as the caller already read them, such as the passkey runtime's copy
       * read ahead of requests, so the request need not wait for the settings store.
       */
      readAhead?: Pick<
        LocalSettings,
        | "excludedSites"
        | "allowedSites"
        | "allowedSitesEnabled"
        | "loginInPrivateWindows"
        | "siteDefaults"
      >,
    ): Promise<boolean | "paused"> => {
      // Read at once, so a passkey request waits for the slowest read only.
      const [pausedBy, limited, asking] = await Promise.all([
        pauseOf(
          rt,
          { url: pageOrigin, incognito },
          {
            private: false,
            ...(readAhead
              ? {
                  policy: {
                    excludedSites: readAhead.excludedSites,
                    ...allowlistOf(readAhead),
                    ...(readAhead.loginInPrivateWindows ? { loginInPrivateWindows: true } : {}),
                  },
                }
              : {}),
          },
        ),
        rt.vars.sessionLoaded.then(() => reloginLimited(rt, pageOrigin, incognito)),
        asksEveryTime(rt, pageOrigin, incognito, undefined, readAhead?.siteDefaults),
      ]);
      if (pausedBy !== undefined) return "paused";
      return limited || asking;
    },
    /**
     * A tab's page changed: a framed login whose frame went away ends on the tab's page
     * (`frameLeftInPlace`, ADR 0086), and a page of a paused site shows `II` on its badge
     * (ADR 0062).
     */
    tabLoaded: (tab: Browser.tabs.Tab) => {
      ssoTabLoaded(rt, tab);
      void frameLeftInPlace(rt, tab).catch(() => undefined);
      return showTabPause(rt, tab).catch(() => undefined);
    },
  };
}

function startRuntime(rt: Runtime) {
  // What a stopped worker kept of its logins' sign-in methods, before this one writes.
  loadMethods(rt);
  // Picks and waiting choices outlive a worker restart, as the tab's badge does. Every
  // change to them happens after this load.
  rt.vars.sessionRead = quietly(rt, async () => {
    const items = await storage.getItems([
      BINDING_REVIEWS_KEY,
      PICKS_KEY,
      CHOICES_KEY,
      AGENT_PROGRESS_KEY,
      STOPPED_ASKS_KEY,
      RESTARTS_KEY,
      REJECTED_ASKS_KEY,
      ASK_FILLS_KEY,
      SSO_CANCELS_KEY,
      SSO_CLASSIFIED_KEY,
      SSO_HANDOFFS_KEY,
      ENTRY_PRESSES_KEY,
      NOTED_KEY,
      RELOGINS_KEY,
      OPENED_TABS_KEY,
      OPENED_JUDGED_KEY,
      SEEN_MARKERS_KEY,
      CODE_STARTS_KEY,
      ACCOUNTS_MOVED_KEY,
      TIMED_OUT_PRESSES_KEY,
      IDENTIFIER_STARTS_KEY,
      DETAIL_OFFERS_KEY,
      PENDING_DETAILS_KEY,
      REFUSED_PROPOSALS_KEY,
    ]);
    const stored = Object.fromEntries(items.map(({ key, value }) => [key, value]));
    const repairs = v.safeParse(
      v.pipe(v.array(bindingReviewStateSchema), v.maxLength(256)),
      stored[BINDING_REVIEWS_KEY] ?? [],
    );
    if (repairs.success)
      for (const entry of repairs.output) rt.bindingReviews.set(entry.document.tabId, entry);
    const picks = v.safeParse(v.array(pickedAccountSchema), stored[PICKS_KEY] ?? []);
    if (picks.success) for (const entry of picks.output) rt.picked.set(entry.tabId, entry);
    const choices = v.safeParse(v.array(pendingChoiceSchema), stored[CHOICES_KEY] ?? []);
    if (choices.success)
      for (const entry of choices.output) {
        rt.pending.set(entry.document.tabId, entry);
        // Chrome kept the tab's badge; the badge learns the choice it shows again.
        rt.badge.choice(
          entry.document.tabId,
          choiceBadge(entry.candidates, entry.ask, entry.paused),
        );
      }
    const progress = v.safeParse(v.array(agentProgressSchema), stored[AGENT_PROGRESS_KEY] ?? []);
    // A page that reported again meanwhile knows better.
    if (progress.success)
      for (const { tabId, page, ...entry } of progress.output)
        if (!rt.agentProgress.has(tabId)) rt.agentProgress.set(tabId, { ...entry, page });
    const stopped = v.safeParse(v.array(askSchema), stored[STOPPED_ASKS_KEY] ?? []);
    if (stopped.success)
      for (const entry of stopped.output) rt.stoppedAsks.add(recordKey(entry.tabId, entry.origin));
    const restarts = v.safeParse(v.array(askSchema), stored[RESTARTS_KEY] ?? []);
    if (restarts.success)
      for (const entry of restarts.output) rt.restarts.add(recordKey(entry.tabId, entry.origin));
    const rejected = v.safeParse(v.array(askSchema), stored[REJECTED_ASKS_KEY] ?? []);
    if (rejected.success)
      for (const entry of rejected.output)
        rt.rejectedAsks.add(recordKey(entry.tabId, entry.origin));
    const filled = v.safeParse(
      v.pipe(v.array(v.string()), v.maxLength(256)),
      stored[ASK_FILLS_KEY] ?? [],
    );
    if (filled.success) for (const entry of filled.output) rt.askFills.add(entry);
    const cancels = v.safeParse(
      v.pipe(v.array(v.string()), v.maxLength(256)),
      stored[SSO_CANCELS_KEY] ?? [],
    );
    if (cancels.success) for (const entry of cancels.output) rt.ssoCancels.add(entry);
    const classified = v.safeParse(
      v.pipe(v.array(v.string()), v.maxLength(256)),
      stored[SSO_CLASSIFIED_KEY] ?? [],
    );
    if (classified.success) for (const entry of classified.output) rt.ssoClassified.add(entry);
    const handoffs = v.safeParse(
      v.pipe(
        v.array(v.tuple([v.string(), v.pipe(v.string(), v.maxLength(256))])),
        v.maxLength(256),
      ),
      stored[SSO_HANDOFFS_KEY] ?? [],
    );
    if (handoffs.success) for (const [key, why] of handoffs.output) rt.ssoHandoffs.set(key, why);
    const counted = v.safeParse(
      v.pipe(v.array(reloginSchema), v.maxLength(256)),
      stored[RELOGINS_KEY] ?? [],
    );
    if (counted.success)
      for (const entry of counted.output)
        rt.relogins.set(reloginKey(entry.site, entry.incognito), entry);
    const opened = v.safeParse(v.array(openedTabSchema), stored[OPENED_TABS_KEY] ?? []);
    if (opened.success) for (const entry of opened.output) rt.openedTabs.set(entry.tabId, entry);
    const judged = v.safeParse(v.array(v.string()), stored[OPENED_JUDGED_KEY] ?? []);
    if (judged.success) for (const id of judged.output) rt.openedJudged.add(id);
    const seen = v.safeParse(v.array(seenMarkersSchema), stored[SEEN_MARKERS_KEY] ?? []);
    if (seen.success) for (const entry of seen.output) rt.seenMarkers.set(seenKey(entry), entry);
    const codes = v.safeParse(
      v.pipe(v.array(codeStartSchema), v.maxLength(256)),
      stored[CODE_STARTS_KEY] ?? [],
    );
    if (codes.success)
      for (const entry of codes.output)
        rt.codeStarts.set(reloginKey(entry.site, entry.incognito), entry);
    const handed = v.safeParse(
      v.array(v.tuple([v.number(), v.number()])),
      stored[ACCOUNTS_MOVED_KEY] ?? [],
    );
    if (handed.success) for (const [tabId, at] of handed.output) rt.accountsMoved.set(tabId, at);
    const timedOut = v.safeParse(
      v.array(v.tuple([v.number(), v.number()])),
      stored[TIMED_OUT_PRESSES_KEY] ?? [],
    );
    if (timedOut.success)
      for (const [tabId, at] of timedOut.output) rt.timedOutPresses.set(tabId, at);
    const identifiers = v.safeParse(
      v.pipe(v.array(identifierStartSchema), v.maxLength(256)),
      stored[IDENTIFIER_STARTS_KEY] ?? [],
    );
    if (identifiers.success)
      for (const entry of identifiers.output)
        rt.identifierStarts.set(identifierStartKey(entry), entry);
    const logged = v.safeParse(
      v.pipe(v.array(v.tuple([v.string(), v.array(v.string())])), v.maxLength(256)),
      stored[NOTED_KEY] ?? [],
    );
    // Every note waits for this load.
    if (logged.success)
      for (const [key, reasons] of logged.output) rt.noted.set(key, new Set(reasons));
    const presses = v.safeParse(
      v.pipe(v.array(entryPressSchema), v.maxLength(256)),
      stored[ENTRY_PRESSES_KEY] ?? [],
    );
    if (presses.success)
      for (const entry of presses.output) {
        rt.entryPresses.set(entry.tabId, entry);
        // A press whose next page was not checked before a restart is checked in time.
        if (!entry.checked) armEntryTimer(rt, entry);
      }
    const offers = v.safeParse(
      v.pipe(v.array(detailOfferSchema), v.maxLength(256)),
      stored[DETAIL_OFFERS_KEY] ?? [],
    );
    if (offers.success)
      for (const entry of offers.output) rt.detailOffers.set(entry.document.tabId, entry);
    const kept = v.safeParse(
      v.pipe(v.array(pendingDetailSchema), v.maxLength(1024)),
      stored[PENDING_DETAILS_KEY] ?? [],
    );
    if (kept.success)
      for (const entry of kept.output)
        rt.pendingDetails.set(entry.tabId, [...(rt.pendingDetails.get(entry.tabId) ?? []), entry]);
    const refused = v.safeParse(
      v.pipe(v.array(v.pipe(v.string(), v.maxLength(4096))), v.maxLength(256)),
      stored[REFUSED_PROPOSALS_KEY] ?? [],
    );
    if (refused.success) for (const entry of refused.output) rt.refusedProposals.add(entry);
  });

  // An account switch whose worker stopped while it logged out ended with it: its pick is
  // dropped and the popup says so. One that had signed out still waits for the login page
  // (ADR 0063).
  rt.vars.sessionLoaded = rt.vars.sessionRead.then(() =>
    quietly(rt, async () => {
      const { interrupted, signedOut } = await rt.accountPicks.restored();
      for (const pick of interrupted)
        rt.switchStates.set(pick.tabId, {
          state: "failed",
          reason: "interrupted",
          connectionId: pick.connectionId,
          itemId: pick.itemId,
        });
      for (const pick of signedOut)
        rt.switchStates.set(pick.tabId, {
          state: "signed-out",
          connectionId: pick.connectionId,
          itemId: pick.itemId,
        });
    }),
  );

  rt.vars.loaded = (async () => {
    try {
      const [config, stored] = await Promise.all([rt.probeConfig.read(), rt.attemptRecords.read()]);
      if (probeMode && config !== undefined) {
        const parsed = v.parse(configureSchema, {
          version: 1,
          type: "login.probe.configure",
          ...(config as object),
        });
        rt.vars.origin = parsed.origin;
        rt.vars.account = parsed.account ?? DEMO_PROBE_ACCOUNT;
        rt.vars.probePasskey = parsed.passkey;
        rt.vars.probeTotp = parsed.totp === true;
        rt.vars.probeNoPassword = parsed.password === "empty";
        rt.vars.probeStepWaitMs = parsed.stepWaitMs;
      }
      if (stored === undefined) return;
      if (!Array.isArray(stored) || stored.length > 100) throw new Error("Invalid attempt store");
      for (const entry of stored) {
        const metadata = recoverLoginAttempt(parseAttemptMetadata(entry));
        const key = recordKey(metadata.document.tabId, metadata.account.origin);
        if (rt.persisted.has(key)) throw new Error("Duplicate attempt scope");
        rt.persisted.set(key, metadata);
      }
      // Complete startup reconciliation before accepting any hello or checking
      // ownership. Closing a tab can wake a worker whose in-memory map is empty.
      const openTabs = await browser.tabs.query({});
      for (const tab of openTabs)
        if (tab.id !== undefined && !rt.incognitoTabs.has(tab.id))
          rt.incognitoTabs.set(tab.id, tab.incognito);
      const liveIds = new Set(openTabs.map((tab) => tab.id));
      for (const [key, metadata] of rt.persisted)
        if (
          !liveIds.has(metadata.document.tabId) &&
          !rt.replacedTabs.has(metadata.document.tabId)
        ) {
          rt.persisted.delete(key);
          dropKept(rt, metadata.id);
          // Its tab closed while the worker was stopped (ADR 0019, amended 2026-11-04).
          reportClosed(rt, metadata);
        }
      // The sign-in methods of the logins left that have not ended, before any of them
      // ends (ADR 0055).
      await restoreMethods(
        rt,
        new Set(
          [...rt.persisted.values()].filter((entry) => !terminal(entry)).map((entry) => entry.id),
        ),
      );
      // A wait for the site that ran out while the worker was stopped ends when it ran out
      // (ADR 0022, amended 2026-11-03): its bound was kept in memory only.
      endLostSiteWaits(
        rt,
        new Map(
          openTabs.flatMap((tab) => (tab.id === undefined ? [] : [[tab.id, { url: tab.url }]])),
        ),
      );
      await rt.attemptRecords.write([...rt.persisted.values()]);
      armSiteWait(rt);
    } catch {
      rt.vars.storageHealthy = false;
    }
  })();

  rt.vars.policyRead = (async () => {
    rt.vars.appliedPolicy ??= await pausingSettings(rt);
  })();

  // A stopped worker's waits for a sent code can no longer be opened (ADR 0092).
  void removeLeftoverCodes(rt);

  installSsoLifecycle(rt);
  installLoginWindows(rt);
  installPageMoney(rt);
  installPageReach(rt);
  browser.tabs.onRemoved.addListener((tabId) => forgetTab(rt, tabId, true));
  // A tab or popup window opened meanwhile may ask for the passkey itself (ADR 0034). Chrome
  // names no opener for a popup window, so one counts for each tab with a login.
  browser.tabs.onCreated?.addListener((tab) => {
    if (tab.id !== undefined) rt.createdTabs.set(tab.id, Date.now());
    if (tab.openerTabId !== undefined) openedElsewhere(rt, tab.openerTabId);
  });
  browser.windows?.onCreated?.addListener((opened) => {
    if (opened.type === "popup") for (const tabId of rt.attempts.keys()) openedElsewhere(rt, tabId);
  });

  // A top-level navigation ends a pending one-time request at once (ADR 0088). Checked
  // only when the page next reported, a page restored from the back/forward cache with its
  // old document and URL would revive it. A login that already started is not affected.
  browser.tabs.onUpdated.addListener((tabId, change) => {
    const request = rt.manualStarts.get(tabId);
    if (request?.pick && change.url !== undefined && change.url !== request.topUrl)
      endManual(rt, tabId, "page-changed", request);
    // So does the offer of a sign-in link from another domain (ADR 0092).
    if (change.url !== undefined) linkOfferMoved(rt, tabId, { url: change.url });
    if (change.url !== undefined) confirmCodeLeft(rt, tabId, change.url);
    // Nobody opens the popup of a managed browser, which would drop a choice whose page is
    // gone, so the agent would be told of it for good, as of a login that failed (ADR 0093).
    const { url } = change;
    if (rt.options.agentAccounts && url !== undefined)
      void (async () => {
        await rt.vars.sessionLoaded;
        if (!agentPageLeft(rt, tabId, url)) return;
        dropAgentPage(rt, tabId);
        if (rt.pending.has(tabId)) clearChoice(rt, tabId);
        else await tellAgent(rt, tabId);
      })();
  });

  browser.windows?.onRemoved?.addListener(() => void incognitoClosed(rt));
  // A pause outlives the extension's reload, not the browser (ADR 0062).
  browser.runtime.onStartup?.addListener(() => void pausesOfLastBrowser(rt).catch(() => undefined));

  // Chrome gives a tab a new ID when it discards it to save memory. It is the same tab to
  // the user: what the tab did moves to the new ID, and the gone page is forgotten as on
  // a close (ADR 0021). The event may be what starts the worker.
  browser.tabs.onReplaced.addListener((added, removed) => {
    if (added === removed) return;
    rt.replacedTabs.add(removed);
    // An account switch's pick and state go with the tab, as to a prerendered sign-in page
    // (ADR 0063); moved before `forgetTab` below ends the gone tab's.
    void rt.accountPicks.moveSwitch(removed, added).catch(() => undefined);
    const switching = rt.switchStates.get(removed);
    if (switching) rt.switchStates.set(added, switching);
    // A switch still logging out goes on in the new tab.
    const driven = rt.switchTabs.get(removed);
    if (driven) {
      driven.id = added;
      rt.switchTabs.delete(removed);
      rt.switchTabs.set(added, driven);
    }
    if (rt.switchesRunning.delete(removed)) rt.switchesRunning.add(added);
    linkOfferMoved(rt, removed);
    const created = rt.createdTabs.get(removed);
    if (created !== undefined) rt.createdTabs.set(added, created);
    // A login's wait for a sent code goes with its tab, so its badge is cleared there
    // (ADR 0092), also once its login no longer runs in it.
    for (const wait of rt.sentCodes.values()) if (wait.tabId === removed) wait.tabId = added;
    const incognito = rt.incognitoTabs.get(removed);
    if (incognito !== undefined && !rt.incognitoTabs.has(added))
      rt.incognitoTabs.set(added, incognito);
    const moved = (key: string) =>
      key.startsWith(`${removed} `) ? `${added}${key.slice(String(removed).length)}` : key;
    void rt.vars.sessionLoaded.then(async () => {
      let changed = false;
      for (const keys of [rt.stoppedAsks, rt.rejectedAsks, rt.restarts])
        for (const key of [...keys])
          if (moved(key) !== key) {
            keys.delete(key);
            keys.add(moved(key));
            changed = true;
          }
      const press = rt.entryPresses.get(removed);
      if (press) {
        const kept = { ...press, tabId: added };
        rt.entryPresses.delete(removed);
        rt.entryPresses.set(added, kept);
        if (!kept.checked) armEntryTimer(rt, kept);
        changed = true;
      }
      if (moveOpenedTab(rt, removed, added)) changed = true;
      const handed = rt.accountsMoved.get(removed);
      if (handed !== undefined) {
        rt.accountsMoved.delete(removed);
        rt.accountsMoved.set(added, handed);
        changed = true;
      }
      const timedOut = rt.timedOutPresses.get(removed);
      if (timedOut !== undefined) {
        rt.timedOutPresses.delete(removed);
        rt.timedOutPresses.set(added, timedOut);
        changed = true;
      }
      // A pick that started its login stays with that login; one for the gone page does not.
      const pick = rt.picked.get(removed);
      if (pick?.attemptId !== undefined) {
        rt.picked.delete(removed);
        rt.picked.set(added, { ...pick, tabId: added });
        changed = true;
      }
      if (changed) await quietly(rt, () => saveSession(rt));
      return undefined;
    });
    rt.vars.storageQueue = rt.vars.storageQueue
      .then(async () => {
        await rt.vars.loaded;
        let changed = false;
        for (const [key, metadata] of [...rt.persisted])
          if (metadata.document.tabId === removed) {
            rt.persisted.delete(key);
            rt.persisted.set(recordKey(added, metadata.account.origin), {
              ...metadata,
              document: { ...metadata.document, tabId: added },
            });
            changed = true;
          }
        rt.replacedTabs.delete(removed);
        if (changed) await rt.attemptRecords.write([...rt.persisted.values()]);
        return undefined;
      })
      .catch(() => {
        rt.vars.storageHealthy = false;
      });
    // The discarded page was not left: it loads again in the new tab and is logged there.
    rt.confirmVisits.delete(removed);
    // The tab's confirmed logins move with their records (ADR 0035 delivery 3).
    moveConfirmTab(rt, removed, added);
    forgetTab(rt, removed);
  });

  // Pauses outlive a worker restart, and so does `II` on the badge of each tab of a paused
  // site, until its pause ends (ADR 0062).
  void browser.tabs
    .query({})
    .then((tabs) => Promise.all(tabs.map((tab: Browser.tabs.Tab) => showTabPause(rt, tab))))
    .catch(() => undefined);

  void tellOpenTabs(rt).catch(() => undefined);

  // A worker restart does not reinstall content scripts. Rebind browser-provided
  // document identity before reconciling, without restoring pending side effects.
  void rt.vars.loaded
    .then(async () => {
      if (!rt.vars.storageHealthy) return undefined;
      const patterns = [
        ...(probeMode ? [`${rt.vars.origin}/*`] : []),
        ...(rt.sites ? (await rt.sites.origins()).map((entry) => `${entry}/*`) : []),
        // An automatically chosen account has no saved default until it authenticates.
        ...rt.persisted.values().map((entry) => `${entry.account.origin}/*`),
      ];
      const tabs = patterns.length ? await browser.tabs.query({ url: patterns }) : [];
      // A frame's attempt lives in a tab whose own URL may be on another origin.
      const tabIds = new Set([
        ...tabs.flatMap((tab) => (tab.id === undefined ? [] : [tab.id])),
        ...rt.persisted.values().map((entry) => entry.document.tabId),
      ]);
      for (const tabId of tabIds)
        void trackReconnect(
          rt,
          tabId,
          browser.tabs
            // Every frame announces again; a frame inside the page may hold the attempt.
            .sendMessage(tabId, { version: 1, type: "login.reconnect" }),
        );
      rt.reconnects.sent.resolve();
      await rt.vars.sessionLoaded;
      for (const waiting of rt.pending.values())
        if (!tabIds.has(waiting.document.tabId)) void revive(rt, waiting);
      return undefined;
    })
    .catch(() => undefined)
    // A popup offer waits for these sends, so it never sends the same request again.
    .finally(() => rt.reconnects.sent.resolve());
}
