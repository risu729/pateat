import {
  cardFormComplete,
  cardFrameFillable,
  cardFrameFillRoles,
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
  type CardFormCache,
} from "./card-form-cache";
import {
  CARD_FRAME_REPORT_MS,
  describeCardDocument,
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

/** What started a page's judgement: a hint on the page (`page`), or the popup (`popup`). */
export type CardTrigger = "page" | "popup";

/** One value-free log line of the card judgement (`card.form`). */
export type CardFormLine = {
  tabId: number;
  origin?: string | undefined;
  document?: "top" | "frame";
  trigger: CardTrigger;
  /** `judged`, `abstained`, `failed`, `unavailable`, `skipped` or `not-sent`. */
  outcome: string;
  reason?: string | undefined;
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

/**
 * The card judgement's runtime in the worker (ADR 0035 amendment of 2026-12-11). A page is
 * sent when a document of it shows a card hint (`card.page` from its content script) or
 * when the popup opens on it (`card.ensure`), and only while every send condition holds:
 * an allowed card item, an https top page of an allowed site that is not excluded or
 * paused, `personal-details` not `off` for its host, and a pairing or a key of the
 * device's own. The top document goes first; then each frame its judgement lets be filled
 * (`cardFrameFillRoles`) and whose host allows `personal-details`, judged on its own. A
 * document a kept judgement covers is not sent; one whose call gave no judgement is sent
 * again only once the page shows other inputs or frames. Each tab runs one judgement at a
 * time: a trigger while it runs joins it, and makes it look again once it ends when the
 * trigger was a page change.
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
  const runs = new Map<
    number,
    { done: Promise<void>; again?: { top: Top | undefined; trigger: CardTrigger } }
  >();
  const calls = new Map<string, Promise<CardFormOutcome>>();
  const waiters = new Map<number, Set<(top: Top) => void>>();
  /** Each tab's changes of page; a run publishes nothing once its tab changed. */
  const epochs = new Map<number, number>();
  /** No call is made before this time: the daily or monthly count was reached. */
  let limitedUntil = 0;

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
    if (now() < limitedUntil) return { blocked: "card-form-limit" };
    return { settings };
  }

  /** The tab's state for the page it shows now, if any. */
  async function current(tabId: number): Promise<CardTabState | undefined> {
    const state = await tabs.get(tabId);
    if (!state) return undefined;
    const shown = await tab(tabId).catch(() => undefined);
    return cardStatePage(shown?.url) === state.top.page ? state : undefined;
  }

  /**
   * Judges one document, or tells why it was not: the device's kept judgement when it
   * covers the description; the last outcome when the description is unchanged and that
   * call gave no judgement; else a call, joined with one for the same document and
   * description already running. `started` publishes the pending state before a call.
   */
  async function judgeDocument(
    context: { tabId: number; trigger: CardTrigger; prior: CardTabState | undefined },
    target: Target,
    request: CardDescription["request"],
    frame: string | undefined,
    started: (entry: CardDocumentState) => Promise<void>,
  ): Promise<{ entry: CardDocumentState; frames: { frame: string; role: CardFrameRole }[] }> {
    const { origin, path } = request.observation;
    const signature = descriptionSignature(request);
    const before = context.prior?.documents.find((entry) => entry.documentId === target.documentId);
    const sends = before?.sends ?? 0;
    const entry = (judgement: CardJudgementState, made = sends): CardDocumentState => ({
      document: request.document,
      frameId: target.frameId,
      documentId: target.documentId,
      origin,
      path,
      ...(frame ? { frame } : {}),
      signature,
      sends: made,
      judgement,
    });
    const line = (fields: Omit<CardFormLine, "tabId" | "trigger" | "origin" | "document">) =>
      options.report({
        tabId: context.tabId,
        trigger: context.trigger,
        origin,
        document: request.document,
        ...fields,
      });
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
        entry: entry({ outcome: "judged", source: "cache", details: covered.details }),
        frames: covered.frames,
      };
    }
    // A call that gave no judgement is not made again for the same inputs and frames.
    if (
      before?.signature === signature &&
      before.judgement.outcome !== "judged" &&
      before.judgement.outcome !== "pending"
    )
      return { entry: before, frames: [] };
    if (now() < limitedUntil) {
      line({ outcome: "not-sent", reason: "card-form-limit" });
      return {
        entry: entry({ outcome: "unavailable", reason: "card-form-limit" }),
        frames: [],
      };
    }
    if (sends >= MAX_SENDS_PER_DOCUMENT) {
      line({ outcome: "not-sent", reason: "send-limit" });
      return { entry: entry({ outcome: "not-sent", reason: "send-limit" }), frames: [] };
    }
    const key = `${target.documentId} ${signature}`;
    let call = calls.get(key);
    let made = sends;
    const startedAt = now();
    if (!call) {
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
      line({
        outcome: "judged",
        source: "call",
        details: details.length,
        frames: outcome.frames?.length ?? 0,
        ms,
      });
      return {
        entry: entry({ outcome: "judged", source: "call", details }, made),
        frames: outcome.frames ?? [],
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
    line({ outcome: outcome.outcome, reason: outcome.reason, source: "call", ms });
    return { entry: entry({ outcome: outcome.outcome, reason: outcome.reason }, made), frames: [] };
  }

  /** Each bound frame with the role it is filled by, and why it is not when it is not. */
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
      const fillable = cardFrameFillable(role);
      const reason = fillable
        ? undefined
        : role === "unclear" || role === "unrelated"
          ? role
          : topJudged && binding.origin === undefined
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

  /** Whether the documents judged so far make one card form (`cardFormComplete`). */
  function complete(documents: readonly CardDocumentState[], frames: readonly CardFrameState[]) {
    return cardFormComplete(
      documents.flatMap((entry): JudgedCardDocument[] => {
        if (entry.judgement.outcome !== "judged") return [];
        const { details } = entry.judgement;
        if (entry.document === "top") return [{ document: "top", details }];
        const role = frames.find((frame) => frame.id === entry.frame)?.role;
        return [{ document: "frame", role, details }];
      }),
    );
  }

  /** One look at the tab's page: what is sent, and the state it leaves for the popup. */
  async function evaluate(tabId: number, known: Top | undefined, trigger: CardTrigger) {
    const epoch = epochs.get(tabId) ?? 0;
    const shown = await tab(tabId).catch(() => undefined);
    const page = cardStatePage(shown?.url);
    if (!shown?.url || !page) return;
    const top = known ?? (await askTop(tabId));
    if (!top) return;
    const stored = await tabs.get(tabId);
    const prior =
      stored?.top.documentId === top.documentId && stored.top.page === page ? stored : undefined;
    let state: CardTabState = {
      version: 1,
      top: { documentId: top.documentId, page },
      trigger,
      updatedAt: now(),
      pending: false,
      documents: [],
      frames: [],
      complete: false,
    };
    const publish = async (change: Partial<CardTabState>) => {
      state = { ...state, ...change, updatedAt: now() };
      if ((epochs.get(tabId) ?? 0) === epoch) await tabs.set(tabId, state).catch(() => undefined);
    };
    const blockedBy = async (reason: string, origin?: string) => {
      options.report({ tabId, trigger, origin, outcome: "not-sent", reason });
      await publish({ blocked: reason });
    };
    const checked = await conditions(shown.url, top.incognito ?? shown.incognito, trigger);
    if ("blocked" in checked) return blockedBy(checked.blocked, URL.parse(shown.url)?.origin);
    const topTarget = { tabId, frameId: 0, documentId: top.documentId };
    const described = await describeCardDocument(
      { reports, ...(send ? { send } : {}), boundMs },
      topTarget,
    );
    if (!described.ok) return blockedBy(described.reason, URL.parse(shown.url)?.origin);
    const { request, frames: bindings } = described.description;
    if (request.observation.origin !== URL.parse(shown.url)?.origin)
      return blockedBy("page-changed", request.observation.origin);
    const context = { tabId, trigger, prior };
    const documents = new Map<string, CardDocumentState>();
    const show = (entry: CardDocumentState) => {
      documents.set(entry.documentId, entry);
      return publish({
        documents: [...documents.values()],
        pending: [...documents.values()].some((other) => other.judgement.outcome === "pending"),
      });
    };
    const judgedTop = await judgeDocument(context, topTarget, request, undefined, show);
    const topJudged = judgedTop.entry.judgement.outcome === "judged";
    const frames = frameStates(request.observation.origin, bindings, judgedTop.frames, topJudged);
    await show(judgedTop.entry);
    await publish({ frames });
    // Each frame the top page's judgement lets be filled is judged on its own.
    await Promise.all(
      frames.map(async (frame) => {
        if (!frame.fillable || !frame.origin) return;
        const target = { tabId, frameId: frame.frameId, documentId: frame.documentId };
        const own = await describeCardDocument(
          { reports, ...(send ? { send } : {}), boundMs },
          target,
        );
        const frameRequest = own.ok ? own.description.request : undefined;
        // A frame without inputs, or one that moved to another origin, has nothing to judge.
        if (!frameRequest || frameRequest.observation.origin !== frame.origin) return;
        const blocked =
          URL.parse(frame.origin)?.protocol !== "https:"
            ? "not-https"
            : resolvePagePermission(checked.settings, frame.origin, "personal-details")
                  ?.permission === "off"
              ? "personal-details-off"
              : undefined;
        if (blocked) {
          options.report({
            tabId,
            trigger,
            origin: frame.origin,
            document: "frame",
            outcome: "not-sent",
            reason: blocked,
          });
          await show({
            document: "frame",
            frameId: frame.frameId,
            documentId: frame.documentId,
            origin: frameRequest.observation.origin,
            path: frameRequest.observation.path,
            frame: frame.id,
            signature: descriptionSignature(frameRequest),
            sends: 0,
            judgement: { outcome: "not-sent", reason: blocked },
          });
          return;
        }
        const judged = await judgeDocument(context, target, frameRequest, frame.id, show);
        await show(judged.entry);
      }),
    );
    const all = [...documents.values()];
    const done = complete(all, frames);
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
    await publish({ documents: all, frames, pending: false, complete: done });
  }

  /**
   * Runs one look at the tab's page, or joins the one running; a page change while it runs
   * makes it look once more when it ends, as the page may show inputs or frames it did not.
   */
  function schedule(tabId: number, top: Top | undefined, trigger: CardTrigger): Promise<void> {
    const running = runs.get(tabId);
    if (running) {
      if (trigger === "page") running.again = { top, trigger };
      return running.done;
    }
    const run: { done: Promise<void>; again?: { top: Top | undefined; trigger: CardTrigger } } = {
      done: Promise.resolve(),
    };
    run.done = (async () => {
      try {
        let next: { top: Top | undefined; trigger: CardTrigger } | undefined = { top, trigger };
        while (next) {
          // oxlint-disable-next-line no-await-in-loop -- one look at the page after another
          await evaluate(tabId, next.top, next.trigger).catch(() => undefined);
          next = run.again;
          delete run.again;
        }
      } finally {
        runs.delete(tabId);
      }
    })();
    runs.set(tabId, run);
    return run.done;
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
      if (parsed.output.hint) void schedule(tabId, undefined, "page");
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
        await schedule(ensure.output.tabId, undefined, "popup");
        return { version: 1, ok: true, ...withState(await current(ensure.output.tabId)) };
      }
      const read = v.safeParse(cardStateRequestSchema, request);
      if (read.success)
        return { version: 1, ok: true, ...withState(await current(read.output.tabId)) };
      return undefined;
    },
    /** The tab moved to another URL: its state goes with the page it was for. */
    async tabUpdated(tabId: number, url: string | undefined): Promise<void> {
      const state = await tabs.get(tabId);
      if (!state || state.top.page === cardStatePage(url)) return;
      epochs.set(tabId, (epochs.get(tabId) ?? 0) + 1);
      await tabs.delete(tabId);
    },
    /** The tab closed. */
    async tabRemoved(tabId: number): Promise<void> {
      epochs.set(tabId, (epochs.get(tabId) ?? 0) + 1);
      await tabs.delete(tabId);
    },
  };
}
export type CardForms = ReturnType<typeof createCardForms>;

const withState = (state: CardTabState | undefined) => (state ? { state } : {});
