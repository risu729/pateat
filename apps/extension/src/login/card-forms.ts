import {
  cardFormComplete,
  cardFrameFillable,
  cardFrameFillRoles,
  cardVerificationForm,
  getItemEligibility,
  isSiteAllowed,
  isSiteExcluded,
  resolvePagePermission,
  type CardFrameRole,
  type JudgedCardDocument,
  type LocalSettings,
  type SettingsResponse,
  type VaultCatalog,
} from "@pateat/contracts";
import * as v from "valibot";
import { browser, type Browser } from "wxt/browser";
import type { CardFormOutcome } from "../service/card-form";
import {
  cacheEntry,
  coveredJudgement,
  descriptionSignature,
  frameRolesByKey,
  frameRolesIn,
  pageMeaning,
  purposeStands,
  type CardFormCache,
} from "./card-form-cache";
import {
  CARD_FRAME_REPORT_MS,
  describeCardDocument,
  describeCardPage,
  type CardDescribeSend,
  type CardDescription,
  type CardFrameBinding,
  type CardFrameReports,
} from "./card-form-describe";
import {
  cardStatePage,
  type CardDocumentState,
  type CardFrameState,
  type CardJudgementState,
  type CardStateResponse,
  type CardTabState,
  type CardTabStore,
} from "./card-form-state";
import {
  cardEnsureSchema,
  cardFrameReportSchema,
  cardPageSchema,
  cardStateRequestSchema,
} from "./card-form-wire";
import type { PauseState } from "./pause";

// The worker's part of the card judgement (ADR 0035 amendment of 2026-12-11): which pages
// are sent and when, the calls it makes and joins, the judgements it keeps on the device,
// and each tab's state for the popup. Nothing here fills a page.

type Sender = Browser.runtime.MessageSender;

/**
 * Calls made for one document at most: a page that keeps changing what a judgement reads
 * of it, as one whose frames keep being replaced, is not sent without end.
 */
export const MAX_SENDS_PER_DOCUMENT = 4;

/**
 * Calls for one origin and path at most per {@link PATH_CALL_WINDOW_MS}, whatever its
 * documents: a page reloaded again and again, or one that swaps its path back and forth,
 * gets a new document each time, which {@link MAX_SENDS_PER_DOCUMENT} does not bound.
 * Counted in the worker's memory only.
 */
export const MAX_CALLS_PER_PATH = 8;
export const PATH_CALL_WINDOW_MS = 60 * 60 * 1000;
/** Origins and paths whose calls are counted at most; the one counted longest ago goes. */
const PATH_CALL_KEYS = 256;

/**
 * Looks one run makes at most: a page that keeps reporting changes while each look runs
 * ends its run after this many, answering whoever waited, and its next report starts
 * another.
 */
export const MAX_LOOKS_PER_RUN = 4;

/** Documents whose last outcome the worker keeps in memory per tab; the oldest goes. */
const DOCUMENTS_PER_TAB = 32;

/** What started a page's judgement: a hint on the page (`page`), or the popup (`popup`). */
export type CardTrigger = "page" | "popup";

/** One value-free log line of the card judgement (`card.form`). */
export type CardFormLine = {
  tabId: number;
  origin?: string | undefined;
  document?: "top" | "frame";
  trigger: CardTrigger;
  /**
   * `judged`, `abstained`, `failed`, `unavailable`, `skipped` or `not-sent` for a document
   * or a look not sent; `page` for a look's result.
   */
  outcome: string;
  reason?: string | undefined;
  /**
   * For a call `failed` with `invalid-output`: which check refused the model's answer, as
   * `parts` or `format` (`CardFormRejection`), `json`, or `schema:` and the issue.
   */
  rejection?: string | undefined;
  /** Whether the judgement came from a call or from the device's cache. */
  source?: "call" | "cache";
  /** How many card inputs it named, and how many frames the top page's judgement named. */
  details?: number;
  frames?: number;
  /** For the page's line: how many of its documents were judged or not sent. */
  documents?: number;
  /** For a top document: whether the page's filled documents make one card form. */
  complete?: boolean;
  /** How long the call took. */
  ms?: number;
};

/** The model's reasons that stop every call until the count starts again. */
const dailyLimits: ReadonlySet<string> = new Set(["card-form-limit", "daily-limit"]);

/** The next UTC midnight after `now`, when a daily count starts again. */
const nextUtcDay = (now: number) => {
  const day = new Date(now);
  return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1);
};
/** The first UTC day of the month after `now`, when a monthly count starts again. */
const nextUtcMonth = (now: number) => {
  const day = new Date(now);
  return Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1);
};

/**
 * Whether the synced vault policy lets this device use a card item (ADR 0023): an active
 * item with a card number, of any connection Pateat may use.
 */
export function hasAllowedCard(settings: LocalSettings, catalog: VaultCatalog): boolean {
  return catalog.connections.some((connection) =>
    connection.items.some(
      (item) =>
        !item.inactive &&
        item.fields.some((field) => field.id === "card.number" && !field.empty) &&
        getItemEligibility(settings, catalog, connection.id, item.id).eligible,
    ),
  );
}

/** Why a paused page is not sent (ADR 0062, ADR 0077). */
const pauseReason = (pause: PauseState) =>
  "private" in pause
    ? "private-window"
    : "unreadable" in pause
      ? "pause-unreadable"
      : "rule" in pause
        ? pause.notAllowed
          ? "site-not-allowed"
          : "site-excluded"
        : "site-paused";

type Top = { documentId: string; incognito?: boolean | undefined };
type Target = { tabId: number; frameId: number; documentId: string };
/** One look at a tab's page to make, and whoever waits for it to end. */
type Look = { top: Top | undefined; trigger: CardTrigger; waiters: (() => void)[] };

/**
 * Whether a document's last outcome stands for a description with the same inputs and
 * frames: a judgement, an abstention, or a call that gave none stands until the page
 * changes; no call was made for a `pending` one the worker lost, a `not-sent` one, or an
 * `interrupted` one, so those are sent at the next look.
 */
const stands = (judgement: CardJudgementState) =>
  judgement.outcome !== "pending" &&
  judgement.outcome !== "not-sent" &&
  !(judgement.outcome === "failed" && judgement.reason === "interrupted");

/**
 * The card judgement's runtime in the worker (ADR 0035 amendment of 2026-12-11). A page is
 * sent when a document of it shows a card hint (`card.page` from its content script) or
 * when the popup opens on it (`card.ensure`), and only while every send condition holds:
 * an allowed card item, an https top page of an allowed site that is not excluded or
 * paused, `personal-details` not `off` for its host, and a pairing or a key of the
 * device's own, all checked before the page is asked anything. The top document goes
 * first; then, once it is judged, each frame its judgement lets be filled
 * (`cardFrameFillRoles`) and whose host allows `personal-details`, judged on its own. A
 * document whose inputs and frames did not change keeps its last outcome, and one a kept
 * judgement covers is not sent: a page is judged again only when it changes. Each tab runs
 * one look at a time: a trigger while it runs makes it look once more when it ends, and
 * waits for that look.
 */
export function createCardForms(options: {
  reports: CardFrameReports;
  settings: { handle(value: unknown): Promise<SettingsResponse> };
  /** What pauses automatic login of the page (`pauseOf`, ADR 0062). */
  pause(
    live: { url: string; incognito?: boolean | undefined },
    kinds: { private?: false },
  ): Promise<PauseState | undefined>;
  /** Whether a paired service or a key of this device's own can judge (ADR 0040). */
  connected(): Promise<boolean>;
  judge(request: CardDescription["request"]): Promise<CardFormOutcome>;
  cache: CardFormCache;
  tabs: CardTabStore;
  report(line: CardFormLine): void;
  /**
   * A look at the tab's page ended with its documents judged: a page that shows a card
   * verification form may be filled by the card chosen for it (`card-verify.ts`).
   */
  judged?(tabId: number): void;
  send?: CardDescribeSend;
  /** Asks the tab's top document to report itself (`card.ask`). */
  ask?(tabId: number): Promise<unknown>;
  tab?(tabId: number): Promise<{ url?: string | undefined; incognito?: boolean } | undefined>;
  now?(): number;
  /** The bound of each wait for the page's own reports (ADR 0082). */
  boundMs?: number;
}) {
  const {
    reports,
    cache,
    tabs,
    send,
    now = Date.now,
    boundMs = CARD_FRAME_REPORT_MS,
    ask = (tabId: number) =>
      browser.tabs.sendMessage(tabId, { version: 1, type: "card.ask" }, { frameId: 0 }),
    tab = (tabId: number) => browser.tabs.get(tabId),
  } = options;
  const runs = new Map<number, { again?: Look }>();
  /** Whoever waits for the tab's looks to end (`judged`). */
  const idle = new Map<number, Set<() => void>>();
  const calls = new Map<string, Promise<CardFormOutcome>>();
  const waiters = new Map<number, Set<(top: Top) => void>>();
  /**
   * Each tab's page as of its last look or URL change, and a token replaced at each change
   * of page and dropped with the tab: a look publishes nothing once its tab's token changed.
   */
  const pages = new Map<number, string>();
  const epochs = new Map<number, object>();
  const epochOf = (tabId: number) => epochs.getOrInsertComputed(tabId, () => ({}));
  /**
   * Each tab's documents as its looks last showed them, by document ID, with the page they
   * were shown for. A look that a send condition or the description stopped shows no
   * document, so these keep each document's outcome and calls for the next look of the
   * same page: only a change of the page sends it again. Dropped with the tab's page.
   */
  const outcomes = new Map<number, Map<string, { page: string; entry: CardDocumentState }>>();
  /**
   * The documents of frames of each tab's page that its last look asked for their frame
   * elements (ADR 0035 amendment of 2026-12-18): a new frame element one of them reports
   * makes the worker look again, as the top document's does. Dropped with the tab's page.
   */
  const describing = new Map<number, { page: string; documents: Set<string> }>();
  /** When each origin and path's recent calls were made ({@link MAX_CALLS_PER_PATH}). */
  const pathCalls = new Map<string, number[]>();
  /** No call is made before this time: the daily or monthly count was reached. */
  let limitedUntil = 0;

  /** Counts a call for the origin and path, or says the path had its calls this hour. */
  function pathAllows(origin: string, path: string): boolean {
    const key = JSON.stringify([origin, path]);
    const since = now() - PATH_CALL_WINDOW_MS;
    const recent = (pathCalls.get(key) ?? []).filter((at) => at > since);
    pathCalls.delete(key);
    if (recent.length >= MAX_CALLS_PER_PATH) {
      pathCalls.set(key, recent);
      return false;
    }
    pathCalls.set(key, [...recent, now()]);
    for (const old of pathCalls.keys()) {
      if (pathCalls.size <= PATH_CALL_KEYS) break;
      pathCalls.delete(old);
    }
    return true;
  }

  /** Asks the tab's top document to report itself, and waits for that report, bounded. */
  function askTop(tabId: number): Promise<Top | undefined> {
    return new Promise((resolve) => {
      const tabWaiters = waiters.getOrInsertComputed(tabId, () => new Set());
      const done = (top?: Top) => {
        clearTimeout(timer);
        tabWaiters.delete(done);
        if (!tabWaiters.size) waiters.delete(tabId);
        resolve(top);
      };
      const timer = setTimeout(done, boundMs);
      tabWaiters.add(done);
      void (async () => {
        try {
          await ask(tabId);
        } catch {
          // No content script answered, as on a page loaded before the extension.
          done();
        }
      })();
    });
  }

  /** Why the page is not sent, or the settings to judge it under. */
  async function conditions(
    url: string,
    incognito: boolean | undefined,
    trigger: CardTrigger,
  ): Promise<{ blocked: string } | { settings: LocalSettings }> {
    if (URL.parse(url)?.protocol !== "https:") return { blocked: "not-https" };
    const response = await options.settings
      .handle({ version: 1, type: "settings.get" })
      .catch(() => undefined);
    if (!response?.ok) return { blocked: "settings-unavailable" };
    const { settings } = response.snapshot;
    const { catalog } = response;
    if (!hasAllowedCard(settings, catalog))
      return {
        blocked: catalog.connections.some((connection) => connection.state === "locked")
          ? "vault-locked"
          : "no-card",
      };
    if (isSiteExcluded(settings, url)) return { blocked: "site-excluded" };
    if (!isSiteAllowed(settings, url)) return { blocked: "site-not-allowed" };
    // The person's own popup is answered in a private window too, as their own passkey
    // request is (ADR 0062 E); a page's hint there is not sent while logins are off.
    const pause = await options
      .pause({ url, incognito }, trigger === "popup" ? { private: false } : {})
      .catch((): PauseState => ({ unreadable: true }));
    if (pause) return { blocked: pauseReason(pause) };
    if (resolvePagePermission(settings, url, "personal-details")?.permission === "off")
      return { blocked: "personal-details-off" };
    if (!(await options.connected().catch(() => false))) return { blocked: "not-connected" };
    // The daily count is no condition of the page: kept judgements still show, and
    // `judgeDocument` makes no call while it is reached.
    return { settings };
  }

  /**
   * The tab's state for the page it shows now, if any; with `documentId`, only a state of
   * that top document, as the fill reads it.
   */
  async function current(tabId: number, documentId?: string): Promise<CardTabState | undefined> {
    const state = await tabs.get(tabId);
    if (!state) return undefined;
    if (documentId !== undefined && state.top.documentId !== documentId) return undefined;
    const shown = await tab(tabId).catch(() => undefined);
    return cardStatePage(shown?.url) === state.top.page ? state : undefined;
  }

  /**
   * Judges one document, or tells why it was not: its last outcome when its inputs and
   * frames did not change (`stands`); the device's kept judgement when it covers the
   * description; else a call, joined with one for the same document and description
   * already running. When no call may be made (the daily count, `send-limit`,
   * `path-limit`), a judgement or abstention the document had stays. `started` publishes
   * the pending state before a call.
   */
  async function judgeDocument(
    context: {
      tabId: number;
      trigger: CardTrigger;
      /** The document's last outcome on this page, as the worker or the tab's state kept it. */
      before(documentId: string): CardDocumentState | undefined;
    },
    target: Target,
    request: CardDescription["request"],
    frame: string | undefined,
    started: (entry: CardDocumentState) => Promise<void>,
  ): Promise<{ entry: CardDocumentState; frames: { frame: string; role: CardFrameRole }[] }> {
    const { origin, path } = request.observation;
    const signature = descriptionSignature(request);
    const before = context.before(target.documentId);
    const sends = before?.sends ?? 0;
    const entry = (
      judgement: CardJudgementState,
      made = sends,
      roles: readonly { frame: string; role: CardFrameRole }[] = [],
    ): CardDocumentState => ({
      document: request.document,
      frameId: target.frameId,
      documentId: target.documentId,
      origin,
      path,
      ...(frame ? { frame } : {}),
      signature,
      sends: made,
      judgement,
      ...(request.document === "top" && judgement.outcome === "judged"
        ? { frameRoles: frameRolesByKey(request, roles) }
        : {}),
    });
    /**
     * A document state kept as it was, shown by the frame element that shows it now, with
     * its frames' roles in this description's IDs. A purpose read of a page that said it
     * was something else (`purposeStands`) is unclear until the page is judged again.
     */
    const keep = (kept: CardDocumentState) => ({
      entry: {
        ...kept,
        frameId: target.frameId,
        ...(frame ? { frame } : {}),
        ...(kept.judgement.outcome === "judged" && !purposeStands(kept.judgement, request)
          ? { judgement: { ...kept.judgement, purpose: "unclear" as const } }
          : {}),
      },
      frames: kept.judgement.outcome === "judged" ? frameRolesIn(request, kept.frameRoles) : [],
    });
    const line = (fields: Omit<CardFormLine, "tabId" | "trigger" | "origin" | "document">) =>
      options.report({
        tabId: context.tabId,
        trigger: context.trigger,
        origin,
        document: request.document,
        ...fields,
      });
    // The page did not change in what a judgement reads of it: it is not judged again
    // (owner: judged again only when the page changes), an `unclear` frame's page included.
    if (
      before?.signature === signature &&
      stands(before.judgement) &&
      (before.judgement.outcome !== "judged" || purposeStands(before.judgement, request))
    )
      return keep(before);
    const kept = await cache.find(request.document, origin, path).catch(() => undefined);
    const covered = kept && coveredJudgement(kept, request);
    if (covered?.outcome === "abstained") {
      line({ outcome: "abstained", reason: covered.reason, source: "cache" });
      return {
        entry: entry({ outcome: "abstained", source: "cache", reason: covered.reason }),
        frames: [],
      };
    }
    if (covered) {
      line({
        outcome: "judged",
        source: "cache",
        details: covered.details.length,
        frames: covered.frames.length,
      });
      return {
        entry: entry(
          {
            outcome: "judged",
            source: "cache",
            purpose: covered.purpose,
            meaning: covered.meaning,
            details: covered.details,
          },
          sends,
          covered.frames,
        ),
        frames: covered.frames,
      };
    }
    /** No call is made: a judgement or abstention the document had stays. */
    const notSent = (reason: string) => {
      line({ outcome: "not-sent", reason });
      return before?.judgement.outcome === "judged" || before?.judgement.outcome === "abstained"
        ? keep(before)
        : { entry: entry({ outcome: "not-sent", reason }), frames: [] };
    };
    if (now() < limitedUntil) return notSent("card-form-limit");
    if (sends >= MAX_SENDS_PER_DOCUMENT) return notSent("send-limit");
    const key = `${target.documentId} ${signature} ${pageMeaning(request)}`;
    let call = calls.get(key);
    let made = sends;
    const startedAt = now();
    if (!call) {
      if (!pathAllows(origin, path)) return notSent("path-limit");
      call = options
        .judge(request)
        .catch((): CardFormOutcome => ({ outcome: "failed", reason: "unexpected-response" }))
        .finally(() => calls.delete(key));
      calls.set(key, call);
      made += 1;
      await started(entry({ outcome: "pending" }, made));
    }
    const outcome = await call;
    const ms = now() - startedAt;
    if (outcome.outcome === "judged") {
      void cache
        .store(cacheEntry(request, { ...outcome, outcome: "judged" }, now()))
        .catch(() => undefined);
      const byId = new Map(request.observation.candidates.map((input) => [input.id, input]));
      const details = outcome.details.flatMap((detail) => {
        const candidate = byId.get(detail.candidate);
        return candidate ? [{ ...detail, target: candidate.target }] : [];
      });
      const frames = outcome.frames ?? [];
      line({
        outcome: "judged",
        source: "call",
        details: details.length,
        frames: frames.length,
        ms,
      });
      const { purpose } = outcome;
      return {
        entry: entry(
          { outcome: "judged", source: "call", purpose, meaning: pageMeaning(request), details },
          made,
          frames,
        ),
        frames,
      };
    }
    if (outcome.outcome === "abstained") {
      void cache.store(cacheEntry(request, outcome, now())).catch(() => undefined);
      line({ outcome: "abstained", reason: outcome.reason, source: "call", ms });
      return {
        entry: entry({ outcome: "abstained", source: "call", reason: outcome.reason }, made),
        frames: [],
      };
    }
    if (outcome.outcome === "unavailable" && dailyLimits.has(outcome.reason))
      limitedUntil = Math.max(limitedUntil, nextUtcDay(now()));
    if (outcome.outcome === "unavailable" && outcome.reason === "monthly-limit")
      limitedUntil = Math.max(limitedUntil, nextUtcMonth(now()));
    line({
      outcome: outcome.outcome,
      reason: outcome.reason,
      ...(outcome.outcome === "failed" && outcome.rejection
        ? { rejection: outcome.rejection }
        : {}),
      source: "call",
      ms,
    });
    return { entry: entry({ outcome: outcome.outcome, reason: outcome.reason }, made), frames: [] };
  }

  /**
   * Each bound frame with the role it is filled by, and why it is not when it is not. No
   * frame is filled, nor sent, unless the top document is judged: a `same-site` frame of
   * a page judged to show no card form is no card form either.
   */
  function frameStates(
    pageOrigin: string,
    bindings: readonly CardFrameBinding[],
    judged: readonly { frame: string; role: CardFrameRole }[],
    topJudged: boolean,
  ): CardFrameState[] {
    const roles = cardFrameFillRoles(pageOrigin, bindings, judged);
    return bindings.map((binding) => {
      const role = roles.get(binding.id);
      const named = judged.find((entry) => entry.frame === binding.id)?.role;
      const fillable = topJudged && cardFrameFillable(role);
      const reason = fillable
        ? undefined
        : !topJudged
          ? "no-role"
          : role === "unclear" || role === "unrelated"
            ? role
            : binding.origin === undefined
              ? "no-origin"
              : "no-role";
      return {
        ...binding,
        ...(named ? { judged: named } : {}),
        ...(role ? { role } : {}),
        fillable,
        ...(reason ? { reason } : {}),
      };
    });
  }

  /** The documents judged so far, each frame's with the role it is filled by. */
  const judgedDocuments = (
    documents: readonly CardDocumentState[],
    frames: readonly CardFrameState[],
  ) =>
    documents.flatMap((entry): JudgedCardDocument[] => {
      if (entry.judgement.outcome !== "judged") return [];
      const { details } = entry.judgement;
      if (entry.document === "top") return [{ document: "top", details }];
      const role = frames.find((frame) => frame.id === entry.frame)?.role;
      return [{ document: "frame", role, details }];
    });

  /**
   * Whether the page shows a card verification form (`cardVerificationForm`): with every
   * frame its judgement named, whether or not the frame's own document was judged, as a
   * payment service's frame that holds nothing yet still makes the page none.
   */
  const verifies = (documents: readonly CardDocumentState[], frames: readonly CardFrameState[]) =>
    cardVerificationForm([
      ...judgedDocuments(documents, frames),
      ...frames.flatMap(({ judged, role }): JudgedCardDocument[] =>
        [judged, role].map((named) => ({ document: "frame", role: named, details: [] })),
      ),
    ]);

  /** One look at the tab's page: what is sent, and the state it leaves for the popup. */
  async function evaluate(tabId: number, known: Top | undefined, trigger: CardTrigger) {
    const epoch = epochOf(tabId);
    const shown = await tab(tabId).catch(() => undefined);
    const page = cardStatePage(shown?.url);
    if (!shown?.url || !page) return;
    pages.set(tabId, page);
    const pageOrigin = URL.parse(shown.url)?.origin;
    const stored = await tabs.get(tabId);
    let state: CardTabState = {
      version: 1,
      top: { ...(known ? { documentId: known.documentId } : {}), page },
      trigger,
      updatedAt: now(),
      pending: false,
      documents: [],
      frames: [],
      complete: false,
      verifies: false,
    };
    const publish = async (change: Partial<CardTabState>) => {
      state = { ...state, ...change, updatedAt: now() };
      if (epochs.get(tabId) === epoch) await tabs.set(tabId, state).catch(() => undefined);
    };
    /**
     * Publishes why the page is not sent. A state of the same top document keeps the
     * documents and frames it had, so their outcomes and calls stay, but is not complete.
     */
    const blockedBy = async (reason: string, documentId?: string, origin = pageOrigin) => {
      options.report({ tabId, trigger, origin, outcome: "not-sent", reason });
      // A page's own report in a private window never replaces what the person's popup
      // found there: only the popup is answered in one (ADR 0062 E).
      if (
        reason === "private-window" &&
        trigger === "page" &&
        stored?.trigger === "popup" &&
        stored.top.page === page
      )
        return;
      const same =
        documentId !== undefined &&
        stored?.top.documentId === documentId &&
        stored.top.page === page;
      await publish({
        blocked: reason,
        ...(same ? { documents: stored.documents, frames: stored.frames } : {}),
      });
    };
    // The page is asked nothing (`card.ask`) unless every send condition holds.
    const checked = await conditions(shown.url, known?.incognito ?? shown.incognito, trigger);
    if ("blocked" in checked) return blockedBy(checked.blocked, known?.documentId);
    const top = known ?? (await askTop(tabId));
    if (!top) {
      // The top document did not report itself (`card.ask`): no content script answered,
      // as on a page loaded before the extension. The tab's state stays as it was.
      options.report({
        tabId,
        trigger,
        origin: pageOrigin,
        outcome: "not-sent",
        reason: "no-report",
      });
      return;
    }
    state = { ...state, top: { documentId: top.documentId, page } };
    const prior =
      stored?.top.documentId === top.documentId && stored.top.page === page ? stored : undefined;
    const topTarget = { tabId, frameId: 0, documentId: top.documentId };
    const described = pageOrigin
      ? await describeCardPage(
          { reports, ...(send ? { send } : {}), boundMs },
          topTarget,
          pageOrigin,
        )
      : ({ ok: false, reason: "unexpected-answer" } as const);
    if (!described.ok) return blockedBy(described.reason, top.documentId);
    const { request, frames: bindings } = described.description;
    if (request.observation.origin !== pageOrigin)
      return blockedBy("page-changed", top.documentId, request.observation.origin);
    // The frames of the page's site asked for their frame elements report new ones too.
    if (epochs.get(tabId) === epoch)
      describing.set(tabId, { page, documents: new Set(described.documents.keys()) });
    const context = {
      tabId,
      trigger,
      before: (documentId: string) => {
        const remembered = outcomes.get(tabId)?.get(documentId);
        if (remembered?.page === page) return remembered.entry;
        return prior?.documents.find((entry) => entry.documentId === documentId);
      },
    };
    const documents = new Map<string, CardDocumentState>();
    const show = (entry: CardDocumentState, change: Partial<CardTabState> = {}) => {
      documents.set(entry.documentId, entry);
      if (epochs.get(tabId) === epoch) {
        const remembered = outcomes.getOrInsertComputed(tabId, () => new Map());
        remembered.delete(entry.documentId);
        remembered.set(entry.documentId, { page, entry });
        for (const old of remembered.keys()) {
          if (remembered.size <= DOCUMENTS_PER_TAB) break;
          remembered.delete(old);
        }
      }
      return publish({
        ...change,
        documents: [...documents.values()],
        pending: [...documents.values()].some((other) => other.judgement.outcome === "pending"),
      });
    };
    const judgedTop = await judgeDocument(context, topTarget, request, undefined, show);
    const topJudged = judgedTop.entry.judgement.outcome === "judged";
    const frames = frameStates(request.observation.origin, bindings, judgedTop.frames, topJudged);
    // The top document's outcome and its frames' roles land together.
    await show(judgedTop.entry, { frames });
    /** Logs why a fillable frame is not sent; the page's line still counts it. */
    const frameNotSent = (origin: string, reason: string) =>
      options.report({ tabId, trigger, origin, document: "frame", outcome: "not-sent", reason });
    // Once the top document is judged, each frame its judgement lets be filled is judged
    // on its own (`fillable` is never true otherwise).
    await Promise.all(
      frames.map(async (frame) => {
        if (!frame.fillable || !frame.origin) return;
        const target = { tabId, frameId: frame.frameId, documentId: frame.documentId };
        // A frame of the page's site asked for its frame elements was described already.
        const own =
          described.documents.get(frame.documentId) ??
          (await describeCardDocument({ reports, ...(send ? { send } : {}), boundMs }, target));
        // A frame with nothing to judge is only logged, with why: its description's failure
        // (`no-inputs` for a frame without inputs, as one of the page's site whose card
        // inputs are in a frame inside it, which the top page's judgement covers), or
        // `frame-moved` for one that shows another origin now. The tab's state gets no
        // entry for it.
        if (!own.ok)
          return frameNotSent(frame.origin, own.reason === "nothing" ? "no-inputs" : own.reason);
        const frameRequest = own.description.request;
        if (frameRequest.observation.origin !== frame.origin)
          return frameNotSent(frame.origin, "frame-moved");
        const blocked =
          URL.parse(frame.origin)?.protocol !== "https:"
            ? "not-https"
            : resolvePagePermission(checked.settings, frame.origin, "personal-details")
                  ?.permission === "off"
              ? "personal-details-off"
              : undefined;
        if (blocked) {
          frameNotSent(frame.origin, blocked);
          await show({
            document: "frame",
            frameId: frame.frameId,
            documentId: frame.documentId,
            origin: frameRequest.observation.origin,
            path: frameRequest.observation.path,
            frame: frame.id,
            signature: descriptionSignature(frameRequest),
            sends: context.before(frame.documentId)?.sends ?? 0,
            judgement: { outcome: "not-sent", reason: blocked },
          });
          return;
        }
        const judged = await judgeDocument(context, target, frameRequest, frame.id, show);
        await show(judged.entry);
      }),
    );
    const all = [...documents.values()];
    const done = cardFormComplete(judgedDocuments(all, frames));
    options.report({
      tabId,
      trigger,
      origin: request.observation.origin,
      document: "top",
      outcome: "page",
      documents: all.length,
      frames: frames.filter((frame) => frame.fillable).length,
      complete: done,
    });
    await publish({
      documents: all,
      frames,
      pending: false,
      complete: done,
      verifies: verifies(all, frames),
    });
    if (epochs.get(tabId) === epoch) options.judged?.(tabId);
  }

  /**
   * Runs one look at the tab's page; while one runs, makes it look once more when it ends,
   * as the page may show inputs or frames it did not. The popup's trigger is not replaced
   * by a page's. The answer comes once the look made for this trigger ended (or the run
   * stopped at {@link MAX_LOOKS_PER_RUN}), never later; the popup's trigger heard during
   * the last of those looks gets one look more, so it is answered by a look of its own.
   */
  function schedule(tabId: number, top: Top | undefined, trigger: CardTrigger): Promise<void> {
    return new Promise((resolve) => {
      const running = runs.get(tabId);
      if (running) {
        const again = running.again;
        running.again = {
          top,
          trigger: again?.trigger === "popup" ? "popup" : trigger,
          waiters: [...(again?.waiters ?? []), resolve],
        };
        return;
      }
      const run: { again?: Look } = {};
      runs.set(tabId, run);
      void (async () => {
        let next: Look | undefined = { top, trigger, waiters: [resolve] };
        try {
          for (let looks = 1; next; looks += 1) {
            // oxlint-disable-next-line no-await-in-loop -- one look at the page after another
            await evaluate(tabId, next.top, next.trigger).catch(() => undefined);
            for (const waiter of next.waiters) waiter();
            next = run.again;
            delete run.again;
            const popupLook = next?.trigger === "popup" && looks === MAX_LOOKS_PER_RUN;
            if (next && looks >= MAX_LOOKS_PER_RUN && !popupLook) {
              for (const waiter of next.waiters) waiter();
              next = undefined;
            }
          }
        } finally {
          runs.delete(tabId);
          for (const waiter of next?.waiters ?? []) waiter();
          const waiting = idle.get(tabId);
          idle.delete(tabId);
          for (const waiter of waiting ?? []) waiter();
        }
      })();
    });
  }

  /** A document's `card.page`: a hint shown, a new hinted input or frame, or an answer. */
  async function pageReport(request: unknown, sender: Sender): Promise<undefined> {
    const parsed = v.safeParse(cardPageSchema, request);
    const tabId = sender.tab?.id;
    if (
      !parsed.success ||
      tabId === undefined ||
      typeof sender.frameId !== "number" ||
      typeof sender.documentId !== "string"
    )
      return undefined;
    if (sender.frameId !== 0) {
      // A frame of the page's site the last look asked for its frame elements reports a
      // new one as the top document does (ADR 0035 amendment of 2026-12-18).
      const asked = describing.get(tabId);
      if (
        parsed.output.hint ||
        (asked?.documents.has(sender.documentId) &&
          asked.page === cardStatePage(sender.tab?.url) &&
          asked.page === pages.get(tabId))
      )
        void schedule(tabId, undefined, "page");
      return undefined;
    }
    const top = { documentId: sender.documentId, incognito: sender.tab?.incognito };
    for (const waiter of [...(waiters.get(tabId) ?? [])]) waiter(top);
    if (parsed.output.asked) return undefined;
    // A top page without a hint reports only new frames, after the worker asked it.
    const stored = await tabs.get(tabId);
    if (parsed.output.hint || stored?.top.documentId === sender.documentId)
      void schedule(tabId, top, "page");
    return undefined;
  }

  return {
    /**
     * The background's `card` area: `card.frame` and `card.page` from a tab's content
     * script, `card.ensure` and `card.state` from the popup. The caller checks the sender
     * is of the right kind.
     */
    async handle(request: unknown, sender: Sender): Promise<CardStateResponse | undefined> {
      if (v.is(cardFrameReportSchema, request)) return reports.report(request, sender);
      if (v.is(cardPageSchema, request)) return pageReport(request, sender);
      const ensure = v.safeParse(cardEnsureSchema, request);
      if (ensure.success) {
        // Answered once the look this request started, or joined, ended.
        await schedule(ensure.output.tabId, undefined, "popup");
        return { version: 1, ok: true, ...withState(await current(ensure.output.tabId)) };
      }
      const read = v.safeParse(cardStateRequestSchema, request);
      if (read.success)
        return { version: 1, ok: true, ...withState(await current(read.output.tabId)) };
      return undefined;
    },
    /**
     * The tab's state for the page it shows now, only when it is of the top document
     * `documentId`, as the fill is to read it: a state another document of the same URL
     * left, as before a reload, is none. Without one, whichever it is of.
     */
    state: (tabId: number, documentId?: string) => current(tabId, documentId),
    /**
     * Settles once the looks at the document's page ended, the one that runs or, when none
     * looked at it yet, the next: its judgement stands then, or the state says that there is
     * none. `bound` ends the wait, as no look may come.
     */
    async judged(
      document: { tabId: number; frameId: number; documentId: string },
      bound: AbortSignal,
    ): Promise<void> {
      const { tabId, frameId, documentId } = document;
      const looked = async () => {
        if (runs.has(tabId)) return false;
        const state = await current(tabId);
        return (
          state !== undefined &&
          !runs.has(tabId) &&
          ([...state.documents, ...state.frames].some((entry) => entry.documentId === documentId) ||
            (frameId === 0 && state.top.documentId === documentId) ||
            (state.blocked !== undefined && state.top.documentId === undefined))
        );
      };
      while (!bound.aborted) {
        // Heard before the state is read, so a look that ends meanwhile is not missed.
        const { promise, resolve } = Promise.withResolvers<void>();
        bound.addEventListener("abort", () => resolve(), { once: true });
        idle.getOrInsertComputed(tabId, () => new Set()).add(resolve);
        // eslint-disable-next-line no-await-in-loop -- one look after another
        if (await looked()) return;
        // eslint-disable-next-line no-await-in-loop
        await promise;
      }
    },
    /**
     * The tab moved to another URL. When its page (the URL without its query and fragment)
     * changed, a look that runs publishes nothing, even when no state is kept yet, and the
     * state goes with the page it was for.
     */
    async tabUpdated(tabId: number, url: string | undefined): Promise<void> {
      const page = cardStatePage(url);
      const before = pages.get(tabId) ?? (await tabs.get(tabId))?.top.page;
      if (before === page) return;
      epochs.set(tabId, {});
      outcomes.delete(tabId);
      describing.delete(tabId);
      if (page) pages.set(tabId, page);
      else pages.delete(tabId);
      const state = await tabs.get(tabId);
      if (state && state.top.page !== page) await tabs.delete(tabId);
    },
    /** The tab closed: its state goes, and a look that runs publishes nothing. */
    async tabRemoved(tabId: number): Promise<void> {
      idle.delete(tabId);
      epochs.delete(tabId);
      pages.delete(tabId);
      outcomes.delete(tabId);
      describing.delete(tabId);
      await tabs.delete(tabId);
    },
  };
}
export type CardForms = ReturnType<typeof createCardForms>;

const withState = (state: CardTabState | undefined) => (state ? { state } : {});
