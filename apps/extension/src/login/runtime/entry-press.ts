import * as v from "valibot";
import {
  connectionUse,
  isSiteAllowed,
  isSiteExcluded,
  isEntryObservation,
  type LoginDocument,
  type LocalSettings,
  type LoginEntryRecipe,
  type SettingsResponse,
} from "@pateat/contracts";
import { browser } from "wxt/browser";
import {
  entryCheckResultSchema,
  entryHostsResultSchema,
  entryInspectResultSchema,
  entryPressResultSchema,
  extractResultSchema,
  ENTRY_SIGN_IN_WAIT_MS,
  LOGIN_STEP_WAIT_MS,
  stateResultSchema,
} from "../wire";
import { findLiveSiteCandidates } from "../../vault/site-candidates";
import { observedPath } from "../../observation/path";
import { linkRefusal, returnTarget } from "../entry";
import { isoTime, isoTimeMs } from "../../time";
import { siteDefaultsMark } from "../switch";
import {
  siteOf,
  documentKey,
  sameSiteAs,
  catalogItems,
  frameKey,
  acceptedObservation,
  outcomeFields,
} from "./steps";
import { switchingElsewhere } from "./hold";
import { siteHeldElsewhere as recordsSiteHeldElsewhere } from "./hold-policy";
import { type EntryPress } from "./session-schemas";
import { type EntryBlockReason, type LiveDocument, type VaultMatch } from "./types";
import { ENTRY_NEXT_PAGE_MS, ENTRY_PRESS_MS } from "./constants";
import { report, saveSession, send, spinning, spendBefore } from "./attempt";
import { quietly } from "./session-store";
import { announceIfChanged, startsFor, hiddenReads, pausedMeanwhile } from "./generation-scope";
import { type EntryGenerationOutcome } from "./report";
import { skipGeneration } from "./generation";
import { readUsernames, hideUsernames } from "./markers";
import { DocumentGone } from "./document-gone";
import { pauseOf } from "./pause";
import { heldSettings } from "./plan-2";
import { repairEntry } from "./repair-run";
import { explicitlyPicked, signInPermission } from "./page-permission";
import type { Runtime } from "./state";

/** The accounts of the tab's attempt records, ended or not. */
function recordedAccounts(rt: Runtime, tabId: number) {
  const run = rt.attempts.get(tabId);
  return [
    ...(run ? [run.metadata.account] : []),
    ...rt.persisted
      .values()
      .filter((entry) => entry.document.tabId === tabId && entry.ssoChild?.released !== true)
      .map((entry) => entry.account),
  ];
}

/** Whether the tab holds an attempt record for an origin of `site`, ended or not. */
export const siteRecorded = (rt: Runtime, tabId: number, site: string): boolean =>
  recordedAccounts(rt, tabId).some((account) => siteOf(account.origin) === site);

/**
 * Whether the tab holds an attempt record of a vault item that matches the page, or of one
 * whose vault cannot tell now: a page that returns only to the site's top may follow a
 * logout, and its login may be on another site of the item, as `live.com` for
 * `microsoft.com` (ADR 0031 amendment of 2026-12-25).
 */
const itemRecorded = (rt: Runtime, tabId: number, { items, untold }: EntryMatch): boolean =>
  recordedAccounts(rt, tabId).some(
    (account) =>
      untold(account) ||
      items.some(
        ({ connection, item }) =>
          connection.id === account.connectionId && item.id === account.itemId,
      ),
  );

/** Whether another tab's login of an origin of `site`, or its switch, holds it (ADR 0022). */
export function siteHeldElsewhere(rt: Runtime, tabId: number, site: string): boolean {
  const now = Date.now();
  return (
    switchingElsewhere(rt, tabId, site) ||
    recordsSiteHeldElsewhere(rt.persisted.values(), rt.incognitoTabs, tabId, site, now)
  );
}

/**
 * Blocks an entry recipe revision for the owner (ADR 0031, amended 2026-11-16), and whether
 * the block was stored; one that could not be, as when the device's blocks could not be
 * read, holds in this worker only.
 */
export async function blockEntry(
  rt: Runtime,
  press: EntryPress,
  reason: EntryBlockReason,
): Promise<boolean> {
  const recipe = { id: press.recipeId, revision: press.revision };
  const stored = (await rt.options.entryBlocks?.block(recipe, reason).catch(() => false)) ?? false;
  if (!stored)
    rt.unsavedBlocks.push({
      recipeId: press.recipeId,
      revision: press.revision,
      reason,
      blockedAt: isoTime(Date.now()),
    });
  return stored;
}

/** Logs one sign-in entry decision (ADR 0031). */
export function reportEntry(
  rt: Runtime,
  tabId: number,
  recipe: { origin: string; id?: string; recipeId?: string; revision: number },
  outcome: "pressed" | "refused" | "blocked",
  reason?: string,
  extra: { detail?: string; repeat?: true } = {},
): void {
  report(
    rt,
    { frameId: 0 },
    {
      type: "entry",
      tabId,
      origin: recipe.origin,
      recipeId: recipe.id ?? recipe.recipeId ?? "",
      recipeRevision: recipe.revision,
      outcome,
      ...(reason ? { reason } : {}),
      ...extra,
    },
  );
}

/**
 * Ends the check of the page after an entry press: it passed, or the recipe revision is
 * blocked on this device and a warning logged (ADR 0031). Each press is settled once.
 * `refused` is the page that blocked it, which is then refused for as long as this
 * worker runs; a page that only came too late is not.
 */
export async function settleEntry(
  rt: Runtime,
  press: EntryPress,
  verdict: EntryBlockReason | "passed",
  refused?: LoginDocument,
): Promise<void> {
  clearTimeout(rt.entryTimers.get(press.tabId));
  rt.entryTimers.delete(press.tabId);
  const latest = rt.entryPresses.get(press.tabId);
  if (latest?.pressedAt !== press.pressedAt || latest.checked) return;
  rt.entryPresses.set(press.tabId, { ...latest, checked: true });
  // Recorded before anything is awaited, so no announcement of the page slips past it.
  if (verdict !== "passed" && refused) {
    rt.entryRefused.add(documentKey(refused));
    for (const old of rt.entryRefused) {
      if (rt.entryRefused.size <= 256) break;
      rt.entryRefused.delete(old);
    }
  }
  await quietly(rt, () => saveSession(rt));
  if (verdict === "passed") return;
  const stored = await blockEntry(rt, press, verdict).catch(() => false);
  reportEntry(
    rt,
    press.tabId,
    press,
    "blocked",
    verdict,
    stored ? {} : { detail: "storage-unavailable" },
  );
}

/** Whether the check of a page after the tab's entry press is running. */
export const entryChecked = (rt: Runtime, tabId: number) =>
  rt.entryChecks.keys().some((key) => key.startsWith(`${tabId} `));

/**
 * Whether a page belongs to an entry press (ADR 0031, amended 2026-12-25): it is on the
 * pressed page's site, or one of the vault items that matched the pressed page matches it as
 * well, as Bitwarden's equivalent domains let one item match `microsoft.com` and
 * `live.com`. `unknown` when the vault of one of those items could not tell, as when it was
 * locked or signed out meanwhile; another vault that does not answer changes nothing.
 */
async function entrySite(
  rt: Runtime,
  press: EntryPress,
  url: string,
): Promise<"same" | "other" | "unknown"> {
  if (siteOf(url) === siteOf(press.origin)) return "same";
  const read = await siteCandidates(rt, url).catch(() => undefined);
  if (!read) return "unknown";
  const { scope, settings, catalog } = read;
  if (!scope.ok) return "other";
  const holds = (items: readonly { connectionId: string; itemId: string }[]) =>
    press.items.some((pressed) =>
      items.some(
        (item) => item.connectionId === pressed.connectionId && item.itemId === pressed.itemId,
      ),
    );
  if (holds(scope.candidates)) return "same";
  return press.items.some(untoldBy({ scope, settings, catalog })) ? "unknown" : "other";
}

/**
 * Checks an entry press whose next page did not announce in time (ADR 0031). A tab now on
 * another site's web page ({@link entrySite}) blocks it as `left-site`; one still on the pressed URL, or with
 * no page announced once more the step wait after a same-site move, as `no-sign-in`.
 * While a page's check runs, that check settles the press, or arms this again.
 */
export async function lateEntry(rt: Runtime, press: EntryPress, extended: boolean): Promise<void> {
  rt.entryTimers.delete(press.tabId);
  const latest = rt.entryPresses.get(press.tabId);
  if (latest?.pressedAt !== press.pressedAt || latest.checked || entryChecked(rt, press.tabId))
    return;
  const shownUrl = async () => ({ url: (await browser.tabs.get(press.tabId)).url });
  const tab = await shownUrl().catch(() => undefined);
  // The tab closed; its press goes with it.
  if (!tab) return;
  const { url } = tab;
  // A tab with no URL yet, or one that does not parse, shows nothing to judge.
  const parsed = url ? (URL.parse(url) ?? undefined) : undefined;
  const web = parsed !== undefined && /^https?:$/u.test(parsed.protocol);
  if (web) {
    const belongs = await entrySite(rt, press, parsed!.href);
    // A page that announced meanwhile settles the press, or armed this again.
    if (rt.entryTimers.has(press.tabId) || entryChecked(rt, press.tabId)) return;
    if (belongs === "other") {
      // Judged only while the tab still shows that page: a page it went on to may belong.
      const now = await shownUrl().catch(() => undefined);
      if (!now) return;
      if (now.url !== url) return lateEntry(rt, press, extended);
      return settleEntry(rt, press, "left-site");
    }
    if (belongs === "unknown") return settleEntry(rt, press, "passed");
  }
  // A page of the site that has not announced yet, as one still loading or the pressed one
  // after the worker restarted, and a tab without a URL to read get their own wait.
  const announced =
    rt.documents.get(frameKey({ tabId: press.tabId, frameId: 0 }))?.document.documentId ===
    press.documentId;
  if (!extended && (parsed === undefined || (web && (url !== press.url || !announced)))) {
    rt.entryTimers.set(
      press.tabId,
      setTimeout(() => void lateEntry(rt, press, true).catch(() => undefined), LOGIN_STEP_WAIT_MS),
    );
    return;
  }
  // The pressed document itself may have opened its form without a new URL, as when the
  // worker restarted before its check answered.
  if (await checkPressed(rt, press, 0)) return;
  return settleEntry(rt, press, "no-sign-in");
}

export function armEntryTimer(rt: Runtime, press: EntryPress): void {
  clearTimeout(rt.entryTimers.get(press.tabId));
  const due = isoTimeMs(press.pressedAt) + ENTRY_NEXT_PAGE_MS - Date.now();
  rt.entryTimers.set(
    press.tabId,
    setTimeout(() => void lateEntry(rt, press, false).catch(() => undefined), Math.max(0, due)),
  );
}

/** The key of the pressed document's own check ({@link checkPressed}) among `entryChecks`. */
const pressedKey = (press: EntryPress) => `${press.tabId} pressed ${press.documentId}`;

/**
 * Whether the document opened its sign-in in place after its entry was pressed, or shows
 * one beside or in place of its entry: the entry of its path is not pressed there again, and
 * the page is taken as any sign-in page (ADR 0031 amendment of 2026-12-25).
 */
export function entryPast(rt: Runtime, live: LiveDocument): boolean {
  const press = rt.entryPresses.get(live.document.tabId);
  return (
    live.entryPast === true ||
    (press?.opened === true && press.documentId === live.document.documentId)
  );
}

/**
 * Asks the document to announce as a new page, so what it shows by now is taken up; after
 * `startOver`, also as one whose own submitted form counts for nothing.
 */
export const announceAgain = (live: LiveDocument, startOver = false) =>
  browser.tabs
    .sendMessage(
      live.document.tabId,
      {
        version: 1,
        type: "login.reconnect",
        fresh: true,
        ...(startOver ? { startOver: true } : {}),
      },
      { documentId: live.document.documentId, frameId: live.document.frameId },
    )
    .then(
      () => undefined,
      () => undefined,
    );

/**
 * Asks the pressed document itself whether a sign-in shows without a new URL (ADR 0031
 * amendment of 2026-12-25), as JetBrains Account's email field after "Continue with email",
 * waiting for it up to `timeoutMs`, and settles the press by it: `passed`, or `sign-up` for a
 * sign-up form. A page that shows neither, or left meanwhile, settles nothing: the tab's
 * next page or the press's timer does. Whether it settled the press.
 */
async function checkPressed(rt: Runtime, press: EntryPress, timeoutMs: number): Promise<boolean> {
  const live = rt.documents.get(frameKey({ tabId: press.tabId, frameId: 0 }));
  if (live?.document.documentId !== press.documentId) return false;
  // A handler's button may have shown before the press, so it tells nothing.
  const starts = (await startsFor(rt, press.origin)).filter((start) => !start.handler);
  const parsed = v.safeParse(
    entryCheckResultSchema,
    await send(rt, live, {
      type: "login.entry.check",
      pressed: { url: press.url },
      starts,
      timeoutMs,
    }).catch(() => undefined),
  );
  const latest = rt.entryPresses.get(press.tabId);
  if (!parsed.success || latest?.pressedAt !== press.pressedAt || latest.checked) return false;
  const { signUp, signIn, start } = parsed.output;
  if (signUp) await settleEntry(rt, press, "sign-up", live.document);
  else if (signIn || start) {
    rt.entryPresses.set(press.tabId, { ...latest, opened: true });
    await settleEntry(rt, press, "passed");
    // A stored recipe's first step announces itself; any other form is offered for
    // generation or repaired as on a new page. Not awaited: that announcement waits here.
    if (!start) void announceAgain(live);
  } else return false;
  return true;
}

/**
 * Runs {@link checkPressed} right after the press. Announcements of the pressed page wait for
 * it, and the press's timer, which came due meanwhile, runs again after it.
 */
async function watchPressed(rt: Runtime, press: EntryPress): Promise<void> {
  const key = pressedKey(press);
  const check = checkPressed(rt, press, LOGIN_STEP_WAIT_MS).then(
    () => undefined,
    () => undefined,
  );
  rt.entryChecks.set(key, check);
  await check;
  if (rt.entryChecks.get(key) === check) rt.entryChecks.delete(key);
  const latest = rt.entryPresses.get(press.tabId);
  if (
    latest?.pressedAt === press.pressedAt &&
    !latest.checked &&
    !rt.entryTimers.has(press.tabId) &&
    !entryChecked(rt, press.tabId)
  )
    armEntryTimer(rt, latest);
}

/**
 * Whether the document is only a robot check in place of the site's page; undefined for one
 * that went away before it said, as a check that just passed does.
 */
async function robotChecked(rt: Runtime, live: LiveDocument): Promise<boolean | undefined> {
  const state = v.safeParse(
    stateResultSchema,
    await send(rt, live, { type: "login.state" }).catch(() => undefined),
  );
  if (!state.success) return undefined;
  if (state.output.ok) return state.output.signs.robotCheck === true;
  // A document another one replaced answers no more either.
  const { documentId } = rt.documents.get(frameKey(live.document))?.document ?? {};
  return documentId === live.document.documentId ? false : undefined;
}

/**
 * When `live` is the page after the tab's unchecked entry press (a new top document, or
 * the pressed document at another URL), checks it (ADR 0031): it must belong to the
 * press ({@link entrySite}, else `left-site`) and, within `ENTRY_SIGN_IN_WAIT_MS`, show a
 * sign-in input, an input that asks for an account identifier alone (ADR 0016), a list of
 * accounts beside a control for another one (ADR 0028) or a ready first step of a cached recipe (else `no-sign-in`), and no
 * sign-up form (else `sign-up`). A page that blocks the press is refused (`entryRefused`). A page announced
 * later than the press's wait plus that one settles the press as `no-sign-in` but
 * is not refused itself, on any site. A page that could not be asked leaves the press to a later
 * page of the tab or to its timer, armed again, so every press is settled.
 */
export async function checkAfterPress(rt: Runtime, live: LiveDocument): Promise<void> {
  const { tabId, documentId, frameId, origin: pageOrigin } = live.document;
  const press = rt.entryPresses.get(tabId);
  if (frameId !== 0 || live.topUrl !== undefined || !press || press.checked) return;
  // The pressed page still showing: its own check says what it opened, run again where the
  // worker restarted since the press.
  if (documentId === press.documentId && live.url === press.url) {
    if (!rt.pressing.has(tabId) && !rt.entryChecks.has(pressedKey(press)))
      void watchPressed(rt, press).catch(() => undefined);
    return rt.entryChecks.get(pressedKey(press));
  }
  const key = documentKey(live.document);
  const running = rt.entryChecks.get(key);
  if (running) return running;
  const check = (async (): Promise<void> => {
    // A page after the window settles the press but is never refused, on any site.
    if (Date.now() - isoTimeMs(press.pressedAt) > ENTRY_NEXT_PAGE_MS + ENTRY_SIGN_IN_WAIT_MS)
      return settleEntry(rt, press, "no-sign-in");
    const belongs = await entrySite(rt, press, live.url);
    if (belongs === "other") return settleEntry(rt, press, "left-site", live.document);
    // Neither blocked nor held back: the page goes on under its own checks.
    if (belongs === "unknown") return settleEntry(rt, press, "passed");
    const starts = await startsFor(rt, pageOrigin);
    let answer: unknown;
    try {
      answer = await send(rt, live, {
        type: "login.entry.check",
        accounts: true,
        starts,
        timeoutMs: ENTRY_SIGN_IN_WAIT_MS,
      });
    } catch {
      return;
    }
    const parsed = v.safeParse(entryCheckResultSchema, answer);
    if (!parsed.success) return;
    const { signUp, signIn, start, list } = parsed.output;
    if (signUp) return settleEntry(rt, press, "sign-up", live.document);
    // Remembered accounts beside a control for another one ask who signs in.
    const shows = signIn || start || list?.other === true;
    // A page that is only a robot check says nothing of the entry (ADR 0029 amendment of
    // 2026-12-30): the page it stands in for goes on under its own checks.
    if (!shows) {
      const robotCheck = await robotChecked(rt, live);
      if (robotCheck === undefined) return;
      return robotCheck
        ? settleEntry(rt, press, "passed")
        : settleEntry(rt, press, "no-sign-in", live.document);
    }
    // The pressed document moved to another URL of its own.
    const latest = rt.entryPresses.get(tabId);
    const opened = documentId === press.documentId && latest?.pressedAt === press.pressedAt;
    if (opened) rt.entryPresses.set(tabId, { ...latest, opened: true });
    await settleEntry(rt, press, "passed");
    // As in `checkPressed`: that document offers an identifier alone or a list of accounts
    // only as a new page. Not awaited: that announcement may wait for this one.
    if (opened && !start) void announceAgain(live);
  })();
  rt.entryChecks.set(key, check);
  try {
    await check;
  } finally {
    if (rt.entryChecks.get(key) === check) rt.entryChecks.delete(key);
    // A check that settled nothing, or that ran while the timer came due, leaves the
    // press to the timer again.
    const latest = rt.entryPresses.get(tabId);
    if (
      latest?.pressedAt === press.pressedAt &&
      !latest.checked &&
      !rt.entryTimers.has(tabId) &&
      !entryChecked(rt, tabId)
    )
      armEntryTimer(rt, latest);
  }
}

/**
 * The hosts among those the page's URL and links name that are on its site, by
 * registrable domain; the content script counts every other host as another site's.
 */
export async function hostsOnSite(rt: Runtime, live: LiveDocument): Promise<string[] | undefined> {
  const parsed = v.safeParse(
    entryHostsResultSchema,
    await send(rt, live, { type: "login.entry.hosts" }).catch(() => undefined),
  );
  if (!parsed.success) return undefined;
  const onSite = sameSiteAs(live.url);
  return parsed.output.hosts.filter((host) => {
    const url = URL.parse(`https://${host}`);
    return url !== null && onSite(url);
  });
}

type SiteCandidates = NonNullable<Awaited<ReturnType<typeof siteCandidates>>>;

/** Whether the vault of an item could not tell if it matches the URL asked for. */
const untoldBy =
  ({ scope, settings, catalog }: SiteCandidates) =>
  ({ connectionId, itemId }: { connectionId: string; itemId: string }): boolean =>
    (scope.ok &&
      (scope.unavailableConnections.some((entry) => entry.connectionId === connectionId) ||
        scope.incompleteItems.some(
          (item) => item.connectionId === connectionId && item.itemId === itemId,
        ))) ||
    connectionUse(settings, catalog, connectionId) !== "enabled" ||
    catalog.connections.some((entry) => entry.id === connectionId && entry.signedOut);

/** The items that matched a page, and whether an item's vault could not tell. */
type EntryMatch = VaultMatch & { untold: ReturnType<typeof untoldBy> };

/** What the vaults answer for a URL, with the settings and catalog they were asked under. */
async function siteCandidates(rt: Runtime, url: string) {
  if (!rt.uris) return undefined;
  const read = await rt.settings.handle({ version: 1, type: "settings.get" });
  if (!read.ok) return undefined;
  const { catalog } = read;
  const { settings } = read.snapshot;
  const scope = await findLiveSiteCandidates({ settings, catalog, url, match: rt.uris });
  return { scope, settings, catalog };
}

/**
 * The vault items whose URI matches the page, which needs an unlocked vault, with the
 * settings they were matched under; no field is read. `undefined` without a vault, or
 * when the settings could not be read.
 */
export async function vaultMatches(
  rt: Runtime,
  live: LiveDocument,
): Promise<EntryMatch | undefined> {
  const read = await siteCandidates(rt, live.url);
  if (!read) return undefined;
  const { scope, settings, catalog } = read;
  return {
    items: scope.ok ? catalogItems(catalog, scope.candidates) : [],
    settings,
    catalog,
    untold: untoldBy(read),
    ...(scope.ok && scope.unavailableConnections.length ? { unavailable: true as const } : {}),
  };
}

/**
 * Why the page may not be sent as a site's sign-in entry beyond ADR 0016's conditions
 * (ADR 0031), cheapest first: its URL no longer names a page of its site to return to; it is the
 * next page after a manual sign-in; the tab holds an attempt record for its site; or no
 * vault item matches. Otherwise the matching items, whose usernames are hidden from the
 * page sent. With `opens`, the page is one where a recipe's first step is stored (ADR 0031
 * amendment of 2026-12-25), whose URL need name no path; its own conditions hold instead.
 */
export async function entryOfferRefusal(
  rt: Runtime,
  live: LiveDocument,
  opens = false,
): Promise<{ refusal: string } | { matched: VaultMatch }> {
  const site = siteOf(live.document.origin);
  if (site === undefined) return { refusal: "no-return-target" };
  // An account switch's tab goes to the site's login page on purpose (ADR 0063).
  const switching = await switchingTab(rt, live);
  const target = returnTarget(new URL(live.url), sameSiteAs(live.url));
  if (!switching && !opens && !target) return { refusal: "no-return-target" };
  // The page right after a sign-in (ADR 0028); the document skips its own next path.
  if (rt.afterSignIn.get(live.document.tabId) === live.document.documentId)
    return { refusal: "after-sign-in" };
  if (!switching && siteRecorded(rt, live.document.tabId, site)) return { refusal: "site-record" };
  const matched = await vaultMatches(rt, live).catch(() => undefined);
  if (!matched?.items.length) return { refusal: "no-vault-match" };
  if (!switching && !opens && target === "top" && itemRecorded(rt, live.document.tabId, matched))
    return { refusal: "site-record" };
  return { matched };
}

/** Why the page may not be sent for its entry now, as within its retry window (ADR 0016), if at all. */
export async function entryClaim(rt: Runtime, live: LiveDocument): Promise<string | undefined> {
  const held = await rt.generation
    ?.available(live.document.origin, live.path, undefined, "entry")
    .catch(() => undefined);
  return held === true ? undefined : (held ?? "storage-unavailable");
}

/** Whether the document's tab has an account switch's pick for its site (ADR 0063). */
export async function switchingTab(rt: Runtime, live: LiveDocument): Promise<boolean> {
  const pick = await rt.accountPicks
    .switchFor(live.document.tabId, siteOf(live.document.origin), live.incognito === true)
    .catch(() => undefined);
  return pick !== undefined;
}

/**
 * Whether the site of `pageOrigin` asks every time (ADR 0063): an account was picked there
 * in this browser session without making it the default, and its saved defaults are still
 * those of then. A settings read that fails counts as not asking.
 */
export async function asksEveryTime(
  rt: Runtime,
  pageOrigin: string,
  incognito: boolean,
  snapshot?: Extract<SettingsResponse, { ok: true }>,
  siteDefaults?: LocalSettings["siteDefaults"],
): Promise<boolean> {
  const site = siteOf(pageOrigin);
  if (site === undefined) return false;
  let defaults = siteDefaults;
  if (!defaults) {
    // The defaults are local settings, so the vault metadata read with them may be held.
    const read = snapshot ?? (await heldSettings(rt).catch(() => undefined));
    if (!read?.ok) return false;
    defaults = read.snapshot.settings.siteDefaults;
  }
  return rt.accountPicks
    .asksEveryTime(site, incognito, siteDefaultsMark(defaults, site, siteOf))
    .catch(() => false);
}

/**
 * Sends the page as a site's sign-in entry (ADR 0031): its buttons and links, with the
 * usernames of the items that matched it hidden as on every page sent, and without slots
 * (owner 2026-10-23 11:48 UTC). A returned entry recipe is in the recipe cache by then;
 * the document announces again and its entry is pressed.
 */
export async function generateEntryFor(
  rt: Runtime,
  live: LiveDocument,
  matched: VaultMatch,
  /** For an entry recipe whose link no longer shows (ADR 0041): as for `generateFor`. */
  repair?: { recipeId: string; revision: number; done(outcome: EntryGenerationOutcome): void },
): Promise<void> {
  if (!rt.generation) return;
  const key = frameKey(live.document);
  let sent = false;
  try {
    const onSite = await hostsOnSite(rt, live);
    if (rt.documents.get(key) !== live) return;
    if (!onSite) {
      skipGeneration(rt, live, "extract-failed", "entry");
      return;
    }
    const extracted = v.safeParse(
      extractResultSchema,
      await send(rt, live, { type: "login.extract", page: "entry", onSite }),
    );
    if (rt.documents.get(key) !== live) return;
    if (!extracted.success || !extracted.output.ok) {
      skipGeneration(
        rt,
        live,
        extracted.success && !extracted.output.ok ? extracted.output.reason : "extract-failed",
        "entry",
      );
      return;
    }
    const accepted = acceptedObservation(extracted.output, {
      origin: live.document.origin,
      path: live.path,
    });
    // `not-entry` for a description with fields or accounts, which is no entry page.
    if ("detail" in accepted || !isEntryObservation(accepted.observation)) {
      const detail = "detail" in accepted ? accepted.detail : "not-entry";
      skipGeneration(rt, live, "incomplete-observation", "entry", detail);
      return;
    }
    // The matching items' usernames never reach the service, as on every page sent: a
    // signed-out page may still greet a remembered account (owner 2026-10-23 11:48 UTC).
    const usernames = await readUsernames(rt, live, hiddenReads(rt, matched));
    const hidden = hideUsernames(rt, accepted.observation, usernames, live);
    if (rt.documents.get(key) !== live) return;
    if ("reason" in hidden) {
      skipGeneration(rt, live, hidden.reason, "entry");
      if (!usernames && !repair) await announceIfChanged(rt, live, matched);
      return;
    }
    const { observation } = hidden;
    if (await pausedMeanwhile(rt, live, "entry")) return;
    const spin = spinning(rt, live.document.tabId);
    const asked = Date.now();
    const result = await rt.generation
      .generateEntry(
        {
          version: 1,
          observation,
          ...(repair ? { repair: { recipeId: repair.recipeId, revision: repair.revision } } : {}),
        },
        spin.sent(() =>
          report(rt, live.document, {
            type: "generation",
            tabId: live.document.tabId,
            origin: live.document.origin,
            outcome: "sent",
            page: "entry",
          }),
        ),
      )
      .finally(spin.stop)
      .catch((): EntryGenerationOutcome => ({ outcome: "failed", reason: "error" }));
    if (result.outcome !== "skipped") spendBefore(rt, live, Date.now() - asked, result.timing);
    sent = true;
    report(rt, live.document, {
      type: "generation",
      tabId: live.document.tabId,
      origin: live.document.origin,
      ...outcomeFields(result),
      page: "entry",
    });
    repair?.done(result);
    if (result.outcome !== "recipe" || rt.documents.get(key) !== live) return;
    await browser.tabs.sendMessage(
      live.document.tabId,
      { version: 1, type: "login.reconnect" },
      { documentId: live.document.documentId, frameId: live.document.frameId },
    );
  } catch (error) {
    if (!sent && rt.documents.get(key) === live)
      if (error instanceof DocumentGone)
        skipGeneration(rt, live, "unreachable", "entry", error.reason);
      else skipGeneration(rt, live, "exception", "entry");
  }
}

/**
 * Logs why the document's sign-in entry was not pressed; a reason the document already
 * logged is marked as a repeat, which the log keeps at debug (ADR 0019).
 */
export function refuseEntry(
  rt: Runtime,
  live: LiveDocument,
  recipe: LoginEntryRecipe,
  reason: string,
): void {
  const repeat = live.entryRefusals?.includes(reason) === true;
  if (!repeat) live.entryRefusals = [...(live.entryRefusals ?? []), reason];
  reportEntry(rt, live.document.tabId, recipe, "refused", reason, repeat ? { repeat } : {});
}

/** Why a page where a recipe's first step is stored is not taken for an entry now, if at all. */
export type OpensRefusal = () => Promise<string | undefined>;

/**
 * Why the entry may not be pressed now, from what the worker knows (ADR 0031), cheapest
 * first, or else the vault items that match the page; checked again after the page was
 * inspected.
 */
export async function entryPressRefusal(
  rt: Runtime,
  live: LiveDocument,
  recipe: LoginEntryRecipe,
  url: string,
  opens?: OpensRefusal,
): Promise<string | { matched: VaultMatch }> {
  const { tabId, frameId, origin: pageOrigin } = live.document;
  if (frameId !== 0 || live.topUrl !== undefined) return "frame";
  // The page is left by its one control already (`leaveTimedOut`).
  if (rt.documents.get(frameKey(live.document))?.timedOut === "pressed") return "timed-out";
  const blocked = await (rt.options.entryBlocks?.blocked(recipe) ?? Promise.resolve(false)).catch(
    () => undefined,
  );
  if (blocked === undefined) return "storage-unavailable";
  if (
    blocked ||
    rt.unsavedBlocks.some(
      (entry) => entry.recipeId === recipe.id && entry.revision === recipe.revision,
    )
  )
    return "blocked";
  if (observedPath(new URL(url).pathname) !== recipe.entry.path) return "page-changed";
  const cached = (await rt.recipes.entries(pageOrigin).catch(() => [])).find(
    (entry) => entry.id === recipe.id,
  );
  if (
    !cached ||
    cached.revision !== recipe.revision ||
    JSON.stringify(cached.entry) !== JSON.stringify(recipe.entry)
  )
    return "recipe-changed";
  // An account switch's tab goes to the site's login page on purpose (ADR 0063).
  const switching = await switchingTab(rt, live);
  // A page where a recipe's first step is stored needs no such path, but conditions of its
  // own (ADR 0031 amendment of 2026-12-25).
  const held = await opens?.();
  if (held) return held;
  // A manual logout that lands on the bare top page is never undone.
  const target = returnTarget(new URL(url), sameSiteAs(url));
  if (!switching && !opens && !target) return "no-return-target";
  const site = siteOf(pageOrigin);
  if (site === undefined) return "no-site";
  if (!switching && siteRecorded(rt, tabId, site)) return "site-record";
  if (siteHeldElsewhere(rt, tabId, site)) return "site-held";
  // Pateat presses nothing by itself on a paused site (ADR 0062).
  if ((await pauseOf(rt, { ...live, url })) !== undefined) return "paused";
  const last = rt.entryPresses.get(tabId);
  if (last && Date.now() - isoTimeMs(last.pressedAt) < ENTRY_PRESS_MS) return "press-limit";
  const snapshot = await rt.settings
    .handle({ version: 1, type: "settings.get" })
    .catch(() => undefined);
  if (!snapshot?.ok) return "settings-unavailable";
  const matched = await vaultMatches(rt, { ...live, url }).catch(() => undefined);
  if (!matched?.items.length) return "no-vault-match";
  if (!switching && !opens && target === "top" && itemRecorded(rt, tabId, matched))
    return "site-record";
  return { matched };
}

/**
 * Presses the page's sign-in entry (ADR 0031) after every check before the press: the
 * worker's, then the control's on the page (one shown button that submits no form, or one
 * shown `<a href>` link opening in the same tab without downloading, whose `href` is
 * `https:` on the site, leads to another page than this one, has no query key or value
 * leading to another site and is on a site that is not excluded; either with rendered
 * text), then the worker's again. The press is
 * stored before the click; it starts no login and holds nothing. Only a press the page
 * answers it clicked is taken as one and has its next page checked, or its own page for a
 * sign-in it opened in place. With `opens`, the page holds a recipe's first step.
 */
export async function pressEntry(
  rt: Runtime,
  live: LiveDocument,
  recipe: LoginEntryRecipe,
  opens?: OpensRefusal,
): Promise<void> {
  const { tabId, documentId } = live.document;
  const running = rt.pressing.get(tabId);
  // The same document announcing again leaves its press to the check already running.
  if (running === documentId) return;
  if (running !== undefined) return refuseEntry(rt, live, recipe, "in-progress");
  rt.pressing.set(tabId, documentId);
  const key = frameKey(live.document);
  // The same document announcing again keeps the press going.
  const shown = () => rt.documents.get(key)?.document.documentId === live.document.documentId;
  try {
    const pageUrl = async () => {
      const tab = await browser.tabs.get(tabId);
      return tab.url && new URL(tab.url).origin === live.document.origin ? tab.url : undefined;
    };
    let before: string | undefined;
    try {
      before = await pageUrl();
    } catch {
      if (shown()) refuseEntry(rt, live, recipe, "tab-unavailable");
      return;
    }
    if (!shown()) return;
    // The tab moved to another origin since the document announced.
    if (!before) return refuseEntry(rt, live, recipe, "page-changed");
    const early = await entryPressRefusal(rt, live, recipe, before, opens);
    if (typeof early === "string") return refuseEntry(rt, live, recipe, early);
    const inspected = v.safeParse(
      entryInspectResultSchema,
      await send(rt, live, {
        type: "login.entry.inspect",
        target: recipe.entry.target,
        timeoutMs: LOGIN_STEP_WAIT_MS,
      }).catch(() => undefined),
    );
    if (!shown()) return;
    if (!inspected.success) return refuseEntry(rt, live, recipe, "no-answer");
    const { state, refusal, href, url, shows } = inspected.output;
    // A page that shows a sign-in or a list of accounts now is that page, whatever its entry:
    // a recipe stored there starts or is repaired by itself, and any other is generated.
    if (shows) {
      if (!opens) {
        const current = rt.documents.get(key);
        if (current?.path === live.path) {
          current.entryPast = true;
          void announceAgain(current);
        }
      }
      return refuseEntry(rt, live, recipe, `${shows}-shown`);
    }
    // Without a page to return to in the URL, a signed-in page drops the entry too (ADR 0041).
    if (state === "missing" && !opens)
      void repairEntry(rt, live, recipe, inspected.output).catch(() => undefined);
    if (state !== "unique") return refuseEntry(rt, live, recipe, `target-${state}`);
    if (refusal) return refuseEntry(rt, live, recipe, refusal);
    // A button has no `href`: where it leads shows only after the press.
    const destination = href === undefined ? undefined : URL.parse(href);
    if (destination === null) return refuseEntry(rt, live, recipe, "link-off-site");
    const linkCheck = destination && linkRefusal(destination, sameSiteAs(url), new URL(url));
    if (linkCheck) return refuseEntry(rt, live, recipe, linkCheck);
    // The page's own URL, as the content script reads it, must still name the page to return to.
    if (new URL(url).origin !== live.document.origin)
      return refuseEntry(rt, live, recipe, "page-changed");
    const late = await entryPressRefusal(rt, live, recipe, url, opens);
    if (typeof late === "string") return refuseEntry(rt, live, recipe, late);
    const snapshot = await rt.settings
      .handle({ version: 1, type: "settings.get" })
      .catch(() => undefined);
    if (!snapshot?.ok) return refuseEntry(rt, live, recipe, "settings-unavailable");
    // Settings changed to fill only since the page was admitted: nothing is pressed (ADR
    // 0035), unless the person picked an account for this page in the popup.
    if (
      !explicitlyPicked(rt, live.document) &&
      signInPermission(snapshot.snapshot.settings, live).permission !== "auto"
    )
      return refuseEntry(rt, live, recipe, "sign-in-fill");
    if (destination && isSiteExcluded(snapshot.snapshot.settings, destination.href))
      return refuseEntry(rt, live, recipe, "destination-excluded");
    if (destination && !isSiteAllowed(snapshot.snapshot.settings, destination.href))
      return refuseEntry(rt, live, recipe, "destination-not-allowed");
    if (!shown()) return;
    const press: EntryPress = {
      tabId,
      origin: live.document.origin,
      recipeId: recipe.id,
      revision: recipe.revision,
      pressedAt: isoTime(Date.now()),
      documentId: live.document.documentId,
      url,
      items: late.matched.items.map(({ connection, item }) => ({
        connectionId: connection.id,
        itemId: item.id,
      })),
      timing: { ...live.timing },
    };
    // Stored first, so a restarted worker still counts the press and checks its next page.
    const previous = rt.entryPresses.get(tabId);
    rt.entryPresses.set(tabId, press);
    try {
      await saveSession(rt);
    } catch {
      if (previous) rt.entryPresses.set(tabId, previous);
      else rt.entryPresses.delete(tabId);
      return refuseEntry(rt, live, recipe, "storage-unavailable");
    }
    const pressed = v.safeParse(
      entryPressResultSchema,
      await send(rt, live, {
        type: "login.entry.press",
        target: recipe.entry.target,
        ...(href === undefined ? {} : { href }),
        url,
      }).catch(() => undefined),
    );
    if (pressed.success && !pressed.output.ok) {
      // Nothing was clicked, so the press does not count.
      if (rt.entryPresses.get(tabId) === press) {
        if (previous) rt.entryPresses.set(tabId, previous);
        else rt.entryPresses.delete(tabId);
        await quietly(rt, () => saveSession(rt));
      }
      return refuseEntry(rt, live, recipe, pressed.output.reason ?? "target-changed");
    }
    if (!pressed.success) {
      // No answer says it was clicked, so the press is not taken as one: its next
      // page is not checked. It still counts against the tab's limit, so a page that
      // never answers is not pressed again and again.
      if (rt.entryPresses.get(tabId) === press) {
        rt.entryPresses.set(tabId, { ...press, checked: true });
        await quietly(rt, () => saveSession(rt));
      }
      return refuseEntry(rt, live, recipe, "unconfirmed");
    }
    reportEntry(rt, tabId, recipe, "pressed");
    armEntryTimer(rt, press);
    void watchPressed(rt, press).catch(() => undefined);
  } finally {
    if (rt.pressing.get(tabId) === documentId) rt.pressing.delete(tabId);
  }
}
