// The pause of automatic login (ADR 0062): the person stops, for a length they choose, what Pateat starts
// by itself on a registrable site, in all of its tabs. Normal and incognito windows share
// `storage.session` in spanning mode but not cookies, so each keeps its own pause.
import * as v from "valibot";
import { domainKey } from "@risu729/recludat-provider";
import {
  isSiteAllowed,
  isSiteExcluded,
  isSupportedSite,
  type LocalSettings,
} from "@pateat/contracts";
import type { TrustedRecord } from "../storage";
import { isoTime, isoTimeMs, isoTimeSchema } from "../time";
import { PAUSE_LENGTHS, pauseLengthSchema, type PauseLength } from "./choice-wire";

export { PAUSE_LENGTHS, type PauseLength } from "./choice-wire";

/** Paused sites, until the browser closes; never sent to the service or other devices. */
export const LOGIN_PAUSES_KEY = "session:pateat.login-pauses.v1";

/**
 * The normal windows' pauses once more in `storage.local`: Chrome clears session storage when
 * the extension is reloaded or updated, which ends no pause (ADR 0062 amendment of
 * 2026-12-26). Incognito windows' sites are never written to disk.
 */
export const LOGIN_PAUSES_COPY_KEY = "pateat.login-pauses-copy.v1";

/** Pauses kept at most; the one that ends first goes first. */
const MAX_PAUSES = 256;

const pauseSchema = v.strictObject({
  /** The registrable domain, as Bitwarden's Domain match compares it. */
  site: v.pipe(v.string(), v.minLength(1), v.maxLength(253)),
  incognito: v.boolean(),
  /** The length the person chose, for the log; `until` decides when it ends. */
  length: pauseLengthSchema,
  until: isoTimeSchema,
});
type Pause = v.InferOutput<typeof pauseSchema>;
const storedSchema = v.pipe(v.array(pauseSchema), v.maxLength(MAX_PAUSES));

/** The registrable domain of an origin or URL, or undefined for one without a site. */
export function pauseSite(value: string | URL): string | undefined {
  const url = typeof value === "string" ? URL.parse(value) : value;
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) return undefined;
  // Keep domain matching failures separate from an invalid URL.
  try {
    return domainKey(url) || undefined;
  } catch {
    return undefined;
  }
}

/** What pauses automatic login of a page (ADR 0062). */
export type PauseState =
  /** A pause of a length the person chose, until then, in epoch milliseconds. */
  | { readonly until: number }
  /**
   * An exclusion rule of the settings covers the site, or, with `notAllowed`, the allowed
   * sites leave it out (ADR 0077): paused until the settings change.
   */
  | { readonly rule: true; readonly notAllowed?: true }
  /**
   * The page is in a private window, where automatic login is off until the setting is
   * turned on (ADR 0062).
   */
  | { readonly private: true }
  /**
   * The paused sites could not be read, so every site counts as paused until they can be
   * (ADR 0062): failing safe, Pateat starts nothing by itself meanwhile.
   */
  | { readonly unreadable: true };

type SiteRules = Pick<LocalSettings, "excludedSites" | "allowedSites" | "allowedSitesEnabled">;

/** The allowed sites as the pausing settings carry them, left out while empty and off. */
export function allowlistOf(settings: Pick<LocalSettings, "allowedSites" | "allowedSitesEnabled">) {
  return {
    ...(settings.allowedSites?.length ? { allowedSites: settings.allowedSites } : {}),
    ...(settings.allowedSitesEnabled ? { allowedSitesEnabled: true } : {}),
  };
}

/**
 * Whether a rule of the settings pauses automatic login on the page until it changes
 * (ADR 0062): an exclusion rule covers it, or the allowed sites are on and leave it out
 * (ADR 0077). A page Pateat does not run on is not paused.
 */
export function pausedByRule(settings: SiteRules, url: string): boolean {
  return pausingRule(settings, url) !== undefined;
}

/** Which rule pauses the page, an exclusion before the allowed sites, if any. */
export function pausingRule(
  settings: SiteRules,
  url: string,
): "excluded" | "not-allowed" | undefined {
  if (!isSupportedSite(url)) return undefined;
  if (isSiteExcluded(settings, url)) return "excluded";
  return isSiteAllowed(settings, url) ? undefined : "not-allowed";
}

/**
 * Whether a page of a private window is paused because automatic login is off in private
 * windows, the default (ADR 0062). A window whose kind is not known is not counted.
 */
export function pausedInPrivate(
  settings: Pick<LocalSettings, "loginInPrivateWindows">,
  incognito: boolean | undefined,
): boolean {
  return incognito === true && settings.loginInPrivateWindows !== true;
}

export type LoginPauses = ReturnType<typeof createLoginPauses>;

/**
 * The paused sites, read once from session storage so a pause survives a worker restart.
 * A pause ends by itself once its time has passed: every check compares the time, so no
 * alarm is needed. Writes land in order; a failed write leaves the memory as it was. A store
 * that could not be read is read again before any check or write, and nothing is written
 * until it was read, so a failed read never drops the pauses it holds. `incognito` is
 * `undefined` when the window kind is not known: either kind's pause then counts.
 *
 * `copy` brings back the pauses of normal windows after Chrome cleared the session storage
 * with the extension's reload; `browserStarted` drops them after a browser start.
 */
export function createLoginPauses(
  store: { getValue(): Promise<unknown>; setValue(value: unknown): Promise<void> },
  now: () => number = Date.now,
  copy?: Pick<TrustedRecord<Pause[]>, "read" | "write" | "clear">,
) {
  const pauses = new Map<string, Pause>();
  const key = (site: string, incognito: boolean) => `${incognito ? "incognito" : "normal"} ${site}`;
  /** The pauses `copy` brought back, until it is known whether the browser just started. */
  const restored = new Set<Pause>();
  /** What `copy` holds of pauses that still run, for a session storage without a value. */
  async function restore(): Promise<Pause[]> {
    const copied = await copy?.read();
    const parsed = v.safeParse(storedSchema, copied);
    const running = parsed.success
      ? parsed.output.filter((entry) => !entry.incognito && isoTimeMs(entry.until) > now())
      : [];
    // The next worker of this browser session then reads them from there.
    if (running.length) await store.setValue(running).catch(() => undefined);
    else if (copied !== undefined) await copy?.clear().catch(() => undefined);
    return running;
  }
  /** Reads the store into memory; false when it could not be read. */
  async function read(): Promise<boolean> {
    let stored: unknown;
    try {
      stored = await store.getValue();
      if (stored === null || stored === undefined) {
        const running = await restore();
        pauses.clear();
        for (const entry of running) {
          pauses.set(key(entry.site, entry.incognito), entry);
          restored.add(entry);
        }
        return true;
      }
    } catch {
      return false;
    }
    // Damaged contents hold no pause; the next write replaces them.
    const parsed = v.safeParse(storedSchema, stored);
    pauses.clear();
    if (parsed.success)
      for (const entry of parsed.output) pauses.set(key(entry.site, entry.incognito), entry);
    return true;
  }
  let reading = read();
  /** Whether the store was read, reading it again after a failed read. */
  async function ready(): Promise<boolean> {
    if (await reading) return true;
    reading = read();
    return reading;
  }
  let writes: Promise<unknown> = Promise.resolve();
  /** Stores the pauses that still run, changed by `edit`; memory changes once stored. */
  async function save(edit: (draft: Map<string, Pause>) => void): Promise<void> {
    if (!(await ready())) throw new Error("The paused sites could not be read");
    const draft = new Map(pauses);
    edit(draft);
    const at = now();
    for (const [entryKey, entry] of draft) if (isoTimeMs(entry.until) <= at) draft.delete(entryKey);
    const kept = [...draft.values()]
      .toSorted((a, b) => isoTimeMs(b.until) - isoTimeMs(a.until))
      .slice(0, MAX_PAUSES);
    await store.setValue(kept);
    pauses.clear();
    for (const entry of kept) pauses.set(key(entry.site, entry.incognito), entry);
    // Without the copy a pause still runs until the extension is reloaded.
    // An old one must not bring back a pause that was resumed.
    await copy
      ?.write(kept.filter((entry) => !entry.incognito))
      .catch(() => copy.clear())
      .catch(() => undefined);
  }
  /** Saves after the writes before it, in order. */
  function commit(edit: (draft: Map<string, Pause>) => void): Promise<void> {
    const write = writes.then(() => save(edit));
    writes = write.catch(() => undefined);
    return write;
  }
  /** The end of the pauses from before the browser started, while it is written. */
  let starting: Promise<unknown> = Promise.resolve();
  async function endRestored(): Promise<string[]> {
    if (!(await ready())) {
      await copy?.clear();
      return [];
    }
    const ended = [...pauses].filter(([, entry]) => restored.has(entry));
    if (ended.length)
      await commit((draft) => {
        for (const [entryKey, entry] of ended)
          if (draft.get(entryKey) === entry) draft.delete(entryKey);
      });
    // Kept until the write landed: after a failed one they run to their own end.
    restored.clear();
    return ended.map(([, entry]) => entry.site);
  }
  const kinds = (incognito: boolean | undefined) =>
    incognito === undefined ? [false, true] : [incognito];
  /** When the site's pause ends, in epoch milliseconds, while it runs. */
  function untilFor(site: string | undefined, incognito: boolean): number | undefined {
    if (site === undefined) return undefined;
    const entry = pauses.get(key(site, incognito));
    if (!entry) return undefined;
    const until = isoTimeMs(entry.until);
    return until > now() ? until : undefined;
  }
  return {
    /**
     * When the pause covering a page ends, while it runs: the latest end among the sites of
     * `urls`, such as a frame's own URL and its tab's (a frame is paused when either is).
     * Throws when the store cannot be read.
     */
    async until(urls: readonly (string | URL | undefined)[], incognito: boolean | undefined) {
      await starting;
      if (!(await ready())) throw new Error("The paused sites could not be read");
      const ends = urls.flatMap((url) =>
        kinds(incognito).flatMap((kind) => {
          const until = url === undefined ? undefined : untilFor(pauseSite(url), kind);
          return until === undefined ? [] : [until];
        }),
      );
      return ends.length ? Math.max(...ends) : undefined;
    },
    /**
     * Pauses the site of `url` for the chosen length from now, replacing a running pause of
     * it; its end, or undefined for no site.
     */
    async pause(
      url: string | URL,
      incognito: boolean,
      length: PauseLength,
    ): Promise<number | undefined> {
      const site = pauseSite(url);
      if (site === undefined) return undefined;
      const until = now() + PAUSE_LENGTHS[length];
      await commit((draft) =>
        draft.set(key(site, incognito), { site, incognito, length, until: isoTime(until) }),
      );
      return until;
    },
    /**
     * Ends every pause of the incognito windows, as when the last of them closed: the
     * browser drops their session, so their pauses end with it (ADR 0062).
     */
    async clearIncognito(): Promise<void> {
      if (!(await ready())) throw new Error("The paused sites could not be read");
      if (![...pauses.values()].some((entry) => entry.incognito)) return;
      await commit((draft) => {
        for (const [entryKey, entry] of draft) if (entry.incognito) draft.delete(entryKey);
      });
    },
    /**
     * The browser just started, which ends the pauses of the time before (ADR 0062): those
     * the copy brought back go, and one set since stays. Checks wait for it. Returns the
     * sites whose pause ended.
     */
    browserStarted(): Promise<string[]> {
      const ending = endRestored();
      starting = ending.catch(() => undefined);
      return ending;
    },
    /**
     * Ends the pause of the site of `url`, of either window kind when `incognito` is not
     * known; true when one was running.
     */
    async resume(url: string | URL, incognito: boolean | undefined): Promise<boolean> {
      const site = pauseSite(url);
      if (!(await ready())) throw new Error("The paused sites could not be read");
      const running =
        site === undefined
          ? []
          : kinds(incognito).filter((kind) => untilFor(site, kind) !== undefined);
      if (site === undefined || !running.length) return false;
      await commit((draft) => {
        for (const kind of running) draft.delete(key(site, kind));
      });
      return true;
    },
  };
}
