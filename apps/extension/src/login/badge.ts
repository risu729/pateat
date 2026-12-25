// The toolbar badge tells, per tab, what Pateat is doing or just did there (ADR 0038): a
// waiting account choice, a model request in flight, a code it waits for (ADR 0092), what
// the card shortcut's last press did (ADR 0035), and how the last login ended; below them,
// how many vault items match the site (ADR 0021). It also keeps the tab's last login and
// model request for the popup's page section.
import * as v from "valibot";
import type { TFunction } from "i18next";
import { browser } from "wxt/browser";
import { localClock } from "../time";
import {
  asksPerson,
  CODE_WAIT_TEXT,
  codeWaitTitle,
  LINK_OFFER_TEXT,
  type BadgeCodeWait,
} from "./badge-code-wait";
import { pauseSite, type PauseState } from "./pause";
import {
  nextPageStatus,
  pageStatusSchema,
  withErrorPage,
  withFormShown,
  type PageStatus,
} from "./badge-status";
import { i18n } from "../i18n";
import type { LoginReport } from "./runtime/report";
import type { SiteCountState } from "./site-count";
import { type BadgeResult, badgeResult } from "./badge-result";
import {
  type BadgeDetails,
  type BadgeCardNotice,
  type Shown,
  type Choice,
  STYLES,
  PAUSED_TEXT,
  RESULT_TEXT,
  CARD_MARKS,
  resultTitle,
  choiceTitle,
  countBadge,
} from "./badge-text";

export { NOTICE_MS, type BadgeResult, badgeResult } from "./badge-result";

export { type BadgeDetails, type BadgeCardNotice, PAUSED_TEXT, countBadge } from "./badge-text";

export const LOGIN_BADGE_KEY = "session:pateat.login-badge.v1";

/** A braille spinner; each frame shows for `BUSY_FRAME_MS`. */
export const BUSY_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;

export const BUSY_FRAME_MS = 100;

/**
 * A spin ends on its own after this long: longer than the transport's 90-second inference
 * timeout, so a stop that never arrives cannot leave the badge spinning.
 */
export const BUSY_LIMIT_MS = 2 * 60 * 1000;

type Stored = v.InferOutput<typeof storedSchema>;

/** Writes the given fields of a tab's badge and tooltip with `chrome.action`. */
export function setActionBadge(details: BadgeDetails): Promise<void> {
  const { tabId, text, color, textColor, title } = details;
  return Promise.all([
    text === undefined ? undefined : browser.action.setBadgeText({ tabId, text }),
    color === undefined ? undefined : browser.action.setBadgeBackgroundColor({ tabId, color }),
    textColor === undefined
      ? undefined
      : browser.action.setBadgeTextColor({ tabId, color: textColor }),
    title === undefined ? undefined : browser.action.setTitle({ tabId, title }),
  ]).then(() => undefined);
}

/** A badge that keeps nothing across worker restarts, for a runtime given none. */
export function memoryBadgeStorage() {
  let value: unknown;
  return {
    getValue: async () => value,
    setValue: async (next: unknown) => {
      value = next;
    },
  };
}

export type LoginBadge = ReturnType<typeof createLoginBadge>;

export function createLoginBadge(deps: {
  setBadge: (details: BadgeDetails) => Promise<void>;
  storage: { getValue(): Promise<unknown>; setValue(value: unknown): Promise<void> };
  now?: () => number;
  /** Translates the tooltips into the extension's language, read at each draw. */
  t?: TFunction;
}) {
  const now = deps.now ?? Date.now;
  const t: TFunction = deps.t ?? i18n.t.bind(i18n);
  const choices = new Map<number, Choice>();
  // Each tab's tooltip key, translated when drawn.
  const notes = new Map<number, string>();
  // The pause of each tab's site (ADR 0062), and the timers that redraw when one ends.
  const pauses = new Map<number, PauseState>();
  const pauseTimers = new Map<number, ReturnType<typeof setTimeout>>();
  // The code each tab's login waits for (ADR 0092), in memory only: a restarted worker
  // holds no wait. Each goes by itself at its expiry, a bound, as the login ends with it.
  const codeWaits = new Map<number, BadgeCodeWait>();
  const codeWaitTimers = new Map<number, ReturnType<typeof setTimeout>>();
  // The card shortcut's notice of each tab, and the timers that end them (ADR 0035).
  const cards = new Map<number, BadgeCardNotice>();
  const cardTimers = new Map<number, ReturnType<typeof setTimeout>>();
  const results = new Map<number, BadgeResult>();
  // Each tab's site count, for the origin it was counted for (ADR 0021).
  const counts = new Map<number, { origin: string; state: SiteCountState }>();
  // Spins in flight; a tab spins while one names it. A replaced tab's spins move with it.
  const spins = new Set<{ tabId: number }>();
  // Each tab's last attempt state and outcome, so a report that changes neither is ignored.
  const lastAttempt = new Map<number, string>();
  // What each tab shows, as written; only changed fields are written again.
  const shown = new Map<number, Shown>();
  // Each tab's last write, so writes for one tab land in order, and the tabs whose next
  // write has not started.
  const writes = new Map<number, Promise<void>>();
  const waiting = new Set<number>();
  const expiries = new Map<number, ReturnType<typeof setTimeout>>();
  // Each tab's top page origin at its last load.
  const tops = new Map<number, string>();
  // Tabs whose result changed since the worker started, which a restore leaves alone.
  const touched = new Set<number>();
  const statuses = new Map<number, PageStatus>();
  // Tabs whose page status changed since the worker started, which a restore leaves alone.
  const recorded = new Set<number>();
  let frame = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let saved: Promise<void> = Promise.resolve();

  const spinning = (tabId: number) => [...spins].some((spin) => spin.tabId === tabId);
  function wanted(tabId: number): Shown {
    const choice = choices.get(tabId);
    if (choice)
      return {
        text: String(choice.count),
        ...STYLES.choice,
        title: choiceTitle(choice, pauses.get(tabId), t),
      };
    if (spinning(tabId))
      return { text: BUSY_FRAMES[frame] ?? "", ...STYLES.busy, title: t("Pateat: asking the AI…") };
    // A code wait shows below them and over the rest: its login runs, so a pause or an
    // earlier result is not what the tab does now (ADR 0092).
    const codeWait = codeWaits.get(tabId);
    if (codeWait && codeWait.expires > now())
      return {
        text: asksPerson(codeWait) ? LINK_OFFER_TEXT : CODE_WAIT_TEXT,
        // A link or a code the person is asked about waits for them, as an account choice does.
        ...(asksPerson(codeWait) ? STYLES.choice : STYLES.waiting),
        title: codeWaitTitle(codeWait, t),
      };
    // The card shortcut's last press shows below them: a login waits on the person there.
    const card = cards.get(tabId);
    if (card && card.until > now()) return { ...CARD_MARKS[card.mark], title: card.title(t) };
    // A waiting choice, a running model request and a code wait show over a pause (ADR
    // 0062).
    const paused = pauses.get(tabId);
    if (paused && (!("until" in paused) || paused.until > now()))
      return {
        text: PAUSED_TEXT,
        ...STYLES.paused,
        title:
          "private" in paused
            ? t("Pateat: automatic login is off in private windows.")
            : "unreadable" in paused
              ? t("Pateat: the paused sites could not be read, so automatic login is paused.")
              : "until" in paused
                ? t("Pateat: automatic login is paused on this site until {{time}}.", {
                    time: localClock(paused.until),
                  })
                : paused.notAllowed
                  ? t("Pateat: automatic login is paused here, as this is not an allowed site.")
                  : t("Pateat: automatic login is paused on this site until turned back on."),
      };
    const result = results.get(tabId);
    if (result && (result.until === undefined || result.until > now()))
      return {
        text: RESULT_TEXT[result.kind],
        ...STYLES[result.kind],
        title: resultTitle(result, t),
      };
    const note = notes.get(tabId);
    const count = counts.get(tabId);
    const counted = count && countBadge(count.state, t);
    if (counted?.text !== undefined && counted.color && counted.textColor)
      return {
        text: counted.text,
        color: counted.color,
        textColor: counted.textColor,
        title: note ? t(note) : counted.title,
      };
    // Colours stay as they were; Chrome shows none without text.
    const last = shown.get(tabId);
    return {
      text: "",
      color: last?.color ?? STYLES.choice.color,
      textColor: last?.textColor ?? STYLES.choice.textColor,
      title: note ? t(note) : (counted?.title ?? t("Pateat")),
    };
  }
  function draw(tabId: number): void {
    // A write still waiting reads the tab's state when it runs, so it covers this one.
    if (waiting.has(tabId)) return;
    waiting.add(tabId);
    const write = (writes.get(tabId) ?? Promise.resolve())
      .then(() => land(tabId))
      .finally(() => {
        if (writes.get(tabId) === write) writes.delete(tabId);
      });
    writes.set(tabId, write);
  }
  async function land(tabId: number): Promise<void> {
    waiting.delete(tabId);
    // Compared with what landed, so a failed write's fields are sent again.
    const next = wanted(tabId);
    const last = shown.get(tabId);
    const details: BadgeDetails = { tabId };
    for (const key of ["text", "color", "textColor", "title"] as const)
      if (last?.[key] !== next[key]) details[key] = next[key];
    if (Object.keys(details).length === 1) return;
    shown.set(tabId, next);
    try {
      await deps.setBadge(details);
    } catch {
      // A closed tab refuses; Chrome drops its badge with it.
      if (shown.get(tabId) === next) shown.delete(tabId);
    }
  }
  function save(): void {
    const value: Stored = {
      results: [...results],
      // Spinning tabs and those that wait for a code, which a restarted worker draws again.
      busy: [...new Set([...[...spins].map((spin) => spin.tabId), ...codeWaits.keys()])],
      statuses: [...statuses],
    };
    saved = saved.then(() => deps.storage.setValue(value)).catch(() => undefined);
  }
  function expire(tabId: number): void {
    clearTimeout(expiries.get(tabId));
    expiries.delete(tabId);
    const until = results.get(tabId)?.until;
    if (until === undefined) return;
    expiries.set(
      tabId,
      setTimeout(
        () => {
          expiries.delete(tabId);
          if (results.get(tabId)?.until !== until) return;
          results.delete(tabId);
          save();
          draw(tabId);
        },
        Math.max(0, until - now()),
      ),
    );
  }
  /** Sets or clears the tab's result; true when that saved. */
  function setResult(tabId: number, result: BadgeResult | undefined): boolean {
    touched.add(tabId);
    if (result) results.set(tabId, result);
    else if (!results.delete(tabId)) return false;
    expire(tabId);
    save();
    draw(tabId);
    return true;
  }
  /**
   * Keeps what a report tells the popup about the tab's login or model request; true when
   * that changed, for the caller to save.
   */
  function record(report: LoginReport): boolean {
    const before = statuses.get(report.tabId);
    const next = nextPageStatus(before, report, tops.get(report.tabId) ?? report.origin);
    if (!next) return false;
    recorded.add(report.tabId);
    if (JSON.stringify(next) === JSON.stringify(before)) return false;
    statuses.set(report.tabId, next);
    return true;
  }
  /** Drops the tab's result and page status; true when either was there. */
  function dropResult(tabId: number): boolean {
    recorded.add(tabId);
    clearTimeout(expiries.get(tabId));
    expiries.delete(tabId);
    const status = statuses.delete(tabId);
    return results.delete(tabId) || status;
  }
  function tick(): void {
    if (!spins.size) {
      clearInterval(timer);
      timer = undefined;
      return;
    }
    frame = (frame + 1) % BUSY_FRAMES.length;
    // A tab whose last frame has not landed skips this one rather than queueing it.
    for (const tabId of new Set([...spins].map((spin) => spin.tabId)))
      if (!writes.has(tabId)) draw(tabId);
  }
  function setPause(tabId: number, pause: PauseState | undefined): boolean {
    clearTimeout(pauseTimers.get(tabId));
    pauseTimers.delete(tabId);
    const until = pause && "until" in pause ? pause.until : undefined;
    const live = pause !== undefined && (until === undefined || until > now());
    const before = pauses.get(tabId);
    const changed = live ? JSON.stringify(before) !== JSON.stringify(pause) : before !== undefined;
    if (live) {
      pauses.set(tabId, pause);
      // A pause of a chosen length ends by itself; the badge is drawn again then.
      if (until !== undefined)
        pauseTimers.set(
          tabId,
          setTimeout(() => {
            pauseTimers.delete(tabId);
            if (pauses.get(tabId) !== pause) return;
            pauses.delete(tabId);
            draw(tabId);
          }, until - now()),
        );
    } else pauses.delete(tabId);
    return changed;
  }
  /** Sets or drops the tab's code wait; true when that changed it. */
  function setCodeWait(tabId: number, wait: BadgeCodeWait | undefined): boolean {
    const before = codeWaits.get(tabId);
    if (JSON.stringify(before) === JSON.stringify(wait)) return false;
    clearTimeout(codeWaitTimers.get(tabId));
    codeWaitTimers.delete(tabId);
    if (!wait) {
      codeWaits.delete(tabId);
      return true;
    }
    codeWaits.set(tabId, wait);
    codeWaitTimers.set(
      tabId,
      setTimeout(
        () => {
          codeWaitTimers.delete(tabId);
          if (codeWaits.get(tabId) !== wait) return;
          codeWaits.delete(tabId);
          save();
          draw(tabId);
        },
        Math.max(0, wait.expires - now()),
      ),
    );
    return true;
  }
  /** Sets or drops the tab's card notice; true when one was there or is now. */
  function setCard(tabId: number, notice: BadgeCardNotice | undefined): boolean {
    clearTimeout(cardTimers.get(tabId));
    cardTimers.delete(tabId);
    const had = cards.delete(tabId);
    if (!notice) return had;
    cards.set(tabId, notice);
    cardTimers.set(
      tabId,
      setTimeout(
        () => {
          cardTimers.delete(tabId);
          if (cards.get(tabId) !== notice) return;
          cards.delete(tabId);
          draw(tabId);
        },
        Math.max(0, notice.until - now()),
      ),
    );
    return true;
  }
  function forget(tabId: number): void {
    touched.add(tabId);
    tops.delete(tabId);
    setPause(tabId, undefined);
    setCodeWait(tabId, undefined);
    setCard(tabId, undefined);
    choices.delete(tabId);
    notes.delete(tabId);
    counts.delete(tabId);
    lastAttempt.delete(tabId);
    shown.delete(tabId);
    for (const spin of spins) if (spin.tabId === tabId) spins.delete(spin);
    if (dropResult(tabId)) save();
  }

  return {
    /** The account choice a tab waits on (ADR 0021), or none. */
    choice(tabId: number, choice: Choice | undefined): void {
      if (choice) choices.set(tabId, choice);
      else if (!choices.delete(tabId)) return;
      draw(tabId);
    },
    /**
     * The pause of the tab's site (ADR 0062), or undefined when its site is not paused; the
     * badge shows a gray `II` while it runs.
     */
    paused(tabId: number, pause: PauseState | undefined): void {
      // A tab not drawn since the worker started may still show the `II` of a pause that
      // ended while the worker was stopped, so it is drawn whatever changed.
      if (setPause(tabId, pause) || !shown.has(tabId)) draw(tabId);
    },
    /**
     * The code the tab's login waits for (ADR 0092), or undefined once the wait ended: an
     * envelope on blue, below a waiting choice and a spin and over everything else.
     */
    codeWait(tabId: number, wait: BadgeCodeWait | undefined): void {
      if (!setCodeWait(tabId, wait)) return;
      save();
      draw(tabId);
    },
    /**
     * What the card shortcut's last press in the tab did (ADR 0035), or undefined once the
     * card runtime ends it: below a waiting choice, a spin and a code wait, over the rest.
     * A tab not drawn since the worker started may still show a notice that ended while
     * the worker was stopped, so it is drawn whatever changed.
     */
    card(tabId: number, notice: BadgeCardNotice | undefined): void {
      if (setCard(tabId, notice) || !shown.has(tabId)) draw(tabId);
    },
    /**
     * A tooltip for a tab that shows no badge, such as why its login is held, as a catalog
     * key that is translated when drawn.
     */
    note(tabId: number, title: string | undefined): void {
      if (title) notes.set(tabId, title);
      else if (!notes.delete(tabId)) return;
      draw(tabId);
    },
    /**
     * The site count of the tab's page (ADR 0021), shown when nothing above it is. A count
     * for another origin than the tab's last loaded page is dropped.
     */
    count(tabId: number, origin: string, state: SiteCountState | undefined): void {
      const top = tops.get(tabId);
      if (top !== undefined && top !== origin) return;
      const before = counts.get(tabId);
      if (state) counts.set(tabId, { origin, state });
      else if (!counts.delete(tabId)) return;
      if (JSON.stringify(before) === JSON.stringify(counts.get(tabId))) return;
      draw(tabId);
    },
    /**
     * Spins the tab's badge until the returned stop is called, or for `BUSY_LIMIT_MS`;
     * overlapping spins of one tab end with the last.
     */
    spin(tabId: number): () => void {
      const spin = { tabId };
      const first = !spinning(tabId);
      spins.add(spin);
      if (first) {
        save();
        draw(tabId);
      }
      timer ??= setInterval(tick, BUSY_FRAME_MS);
      const limit = setTimeout(stop, BUSY_LIMIT_MS);
      function stop(): void {
        if (!spins.delete(spin)) return;
        clearTimeout(limit);
        if (spinning(spin.tabId)) return;
        save();
        draw(spin.tabId);
      }
      return stop;
    },
    /** Reads a log report for how a login ended (ADR 0038). */
    observe(report: LoginReport): void {
      if (report.type === "attempt" && !report.repeat) {
        const key = `${report.state} ${report.outcome ?? ""} ${report.settled ?? ""} ${report.unconfirmed ?? ""}`;
        if (lastAttempt.get(report.tabId) === key) return;
        lastAttempt.set(report.tabId, key);
      }
      if (report.type === "start") lastAttempt.delete(report.tabId);
      const recordedNow = record(report);
      const result = badgeResult(report, now());
      let savedNow = false;
      if (result === "clear") savedNow = setResult(report.tabId, undefined);
      else if (result)
        savedNow = setResult(report.tabId, {
          ...result,
          origin: tops.get(report.tabId) ?? report.origin,
        });
      if (recordedNow && !savedNow) save();
    },
    /**
     * A page or frame of the tab loaded or committed: Chrome may have reset the tab's
     * badge, so it is written again. When the top page's origin changed since the last
     * load, the result, tooltip and choice of the page before no longer apply, and its
     * pause once the site changed. `url` is the top page's, absent for a page Pateat cannot
     * read, which counts as another origin.
     */
    loaded(tabId: number, url?: string): void {
      const origin = (url ? URL.parse(url)?.origin : undefined) ?? "unreadable";
      const before = tops.get(tabId);
      tops.set(tabId, origin);
      if (counts.get(tabId)?.origin !== origin) counts.delete(tabId);
      if (before !== undefined && before !== origin) {
        choices.delete(tabId);
        notes.delete(tabId);
        setCard(tabId, undefined);
        // A pause covers the whole site (ADR 0062); another site's pause, if any, is set
        // again once the runtime reads it.
        if (pauseSite(before) !== pauseSite(origin)) setPause(tabId, undefined);
        // A restore still reading the stored results must not bring back this tab's.
        touched.add(tabId);
        if (dropResult(tabId)) save();
      }
      shown.delete(tabId);
      // A tab with nothing to show keeps the empty badge Chrome reset it to, unless a write
      // still in flight could land on the new page after that reset.
      if (
        choices.has(tabId) ||
        pauses.has(tabId) ||
        codeWaits.has(tabId) ||
        cards.has(tabId) ||
        notes.has(tabId) ||
        counts.has(tabId) ||
        results.has(tabId) ||
        spinning(tabId) ||
        writes.has(tabId)
      )
        draw(tabId);
    },
    removed(tabId: number): void {
      forget(tabId);
    },
    /** The extension's language changed: every tab's tooltip is written again. */
    relabel(): void {
      for (const tabId of shown.keys()) draw(tabId);
    },
    /** The tab's last login and model request, for the popup's page section. */
    status(tabId: number): PageStatus | undefined {
      return statuses.get(tabId);
    },
    /** Whether the page the tab's last login was read on shows only its sign-in form. */
    formShown(tabId: number, formShown: boolean): void {
      const status = statuses.get(tabId);
      if (!status?.login || (status.login.formShown ?? false) === formShown) return;
      statuses.set(tabId, withFormShown(status, status.login, formShown));
      recorded.add(tabId);
      save();
    },
    /** The HTTP status of the error page the site answered the tab's last login with. */
    errorPage(tabId: number, errorPage: number | undefined): void {
      const status = statuses.get(tabId);
      if (!status?.login || status.login.errorPage === errorPage) return;
      statuses.set(tabId, withErrorPage(status, status.login, errorPage));
      recorded.add(tabId);
      save();
    },
    /** Whether a model request for the tab's page is in flight, as its spin shows. */
    asking(tabId: number): boolean {
      return spinning(tabId);
    },
    /** Chrome gave a tab a new ID (`tabs.onReplaced`); its badge moves with it. */
    replaced(added: number, removed: number): void {
      if (added === removed) return;
      const choice = choices.get(removed);
      const paused = pauses.get(removed);
      const codeWait = codeWaits.get(removed);
      const card = cards.get(removed);
      const note = notes.get(removed);
      const count = counts.get(removed);
      const result = results.get(removed);
      const status = statuses.get(removed);
      const top = tops.get(removed);
      const moved = [...spins].filter((spin) => spin.tabId === removed);
      forget(removed);
      touched.add(added);
      recorded.add(added);
      if (top !== undefined) tops.set(added, top);
      if (status) statuses.set(added, status);
      if (choice) choices.set(added, choice);
      setPause(added, paused);
      setCodeWait(added, codeWait);
      setCard(added, card);
      if (note) notes.set(added, note);
      if (count) counts.set(added, count);
      for (const spin of moved) {
        spin.tabId = added;
        spins.add(spin);
      }
      if (result) {
        results.set(added, result);
        expire(added);
      }
      save();
      draw(added);
    },
    /**
     * Rewrites the badges a stopped worker left: results still due, and spins and code
     * waits that died with it. Run once at worker start.
     */
    async restore(): Promise<void> {
      let stored: unknown;
      try {
        stored = await deps.storage.getValue();
      } catch {
        return;
      }
      const value = parseStored(stored);
      if (!value) return;
      for (const [tabId, result] of value.results) {
        // A tab that already loaded a page of another origin since the start has moved on.
        const top = tops.get(tabId);
        if (touched.has(tabId) || (top !== undefined && top !== result.origin)) continue;
        if (result.until !== undefined && result.until <= now()) continue;
        results.set(tabId, result);
        // The next load compares with the page the result was set on.
        tops.set(tabId, result.origin);
        expire(tabId);
      }
      for (const [tabId, status] of value.statuses) {
        const top = tops.get(tabId);
        if (recorded.has(tabId) || (top !== undefined && top !== status.origin)) continue;
        statuses.set(tabId, status);
        tops.set(tabId, status.origin);
      }
      for (const tabId of new Set([...value.busy, ...value.results.map(([id]) => id)])) draw(tabId);
      save();
    },
  };
}

const storedSchema = v.object({
  results: v.array(
    v.tuple([
      v.pipe(v.number(), v.integer()),
      v.object({
        kind: v.picklist(["failed", "succeeded", "unsettled"]),
        origin: v.string(),
        reason: v.string(),
        until: v.exactOptional(v.number()),
      }),
    ]),
  ),
  busy: v.array(v.pipe(v.number(), v.integer())),
  statuses: v.array(v.tuple([v.pipe(v.number(), v.integer()), pageStatusSchema])),
});

function parseStored(value: unknown): Stored | undefined {
  const parsed = v.safeParse(storedSchema, value);
  return parsed.success ? parsed.output : undefined;
}
