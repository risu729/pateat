import {
  getItemEligibility,
  itemAsksForMasterPassword,
  type LoginAttemptMetadata,
  type SettingsResponse,
} from "@pateat/contracts";
import { registrableSite } from "@pateat/contracts/site";
import { browser } from "wxt/browser";
import { observedPath } from "../../observation/path";
import { idle, terminal } from "./attempt-state";
import { confirmScopeKey, hasConfirmAuthentication } from "./confirm-state";
import { shownConfirmAccount } from "./confirm-shown";
import { probeMode } from "./constants";
import { confirmRecipeOn, generationSlotsFor } from "./generation-scope";
import { recordFor, switchingElsewhere, tabAttempt } from "./hold";
import { manualPending } from "./manual-scope";
import { markerProofs, showsMarkers } from "./markers";
import { pagePermission } from "./page-permission";
import { pauseOf } from "./pause";
import { liveScope } from "./plan";
import { frameKey, siteOf } from "./steps";
import type { Runtime } from "./state";
import { documentSettings } from "./plan-2";
import type { LiveDocument } from "./types";

// Whose code a page after the login takes, and whether Pateat may type one there at all
// (ADR 0035 amendment of 2026-12-25). Read again before each step of the wait.

/** The account a page after the login is known to be signed in with, and why. */
export type ConfirmCodeAccount = {
  account: { origin: string; connectionId: string; itemId: string };
  /**
   * `login`, the tab's confirmed login of the page's origin; `site`, that of another origin
   * of its site; or, in a tab without a login of the origin, `shown`, the one matching
   * account whose username the page shows, or `only`, the page's only matching account; or
   * `start`, the one a login would use that starts on the page (ADR 0049).
   */
  source: "login" | "site" | "shown" | "only" | "start";
  /** For `login` and `site`: the login's record. */
  proof?: { id: string; origin: string };
  /** For `only`: the `confirmScopeKey` it was last found with; another has it found anew. */
  scopeKey?: string;
  /** For `only`: the page shows an account that is not this one's username. */
  other?: true;
};

/** A document as the tab shows it now, whose URL may have changed in place. */
export type ConfirmCodePage = {
  live: LiveDocument;
  snapshot: Extract<SettingsResponse, { ok: true }>;
};

/**
 * Whether the tab may wait for a code after a login on the page of `live`, its top document:
 * no login, SSO flow or account switch at work there, and state that can be read. A page may
 * replace the document meanwhile, as the person's press beside which a wait starts does. With
 * `reset`, a login there that only waits for its result does not count ({@link resetCodePage}).
 */
export function confirmCodeTabFree(rt: Runtime, live: LiveDocument, reset = false): boolean {
  const { tabId, frameId, origin } = live.document;
  return (
    rt.codeWaits !== undefined &&
    frameId === 0 &&
    live.topUrl === undefined &&
    rt.confirmFill.healthy &&
    rt.vars.storageHealthy &&
    !manualPending(rt, live) &&
    !tabWorksOnLogin(rt, tabId, origin, live.incognito, reset)
  );
}

/**
 * Whether a login, an SSO flow, a pick from the popup or an account switch is at work in the
 * tab or on the site of `origin`, so the account of the tab's last login may not stay its own.
 * With `reset`, a login without a step left to run (`idle`) is none.
 */
export function tabWorksOnLogin(
  rt: Runtime,
  tabId: number,
  origin: string,
  incognito: boolean | undefined,
  reset = false,
): boolean {
  const running = tabAttempt(rt, tabId);
  const flow = rt.sso.flows.get(tabId);
  const site = siteOf(origin);
  return (
    (running !== undefined && !terminal(running) && !(reset && idle(running))) ||
    (flow !== undefined && flow.ended !== true) ||
    rt.manualStarts.get(tabId)?.pick !== undefined ||
    rt.switchesRunning.has(tabId) ||
    switchingElsewhere(rt, tabId, site) ||
    rt.accountPicks.switchingHere(tabId, site, incognito)
  );
}

/** Whether Pateat may wait for a code in this document, which is still the tab's. */
export const confirmCodeMayRun = (rt: Runtime, live: LiveDocument, reset = false): boolean =>
  rt.documents.get(frameKey(live.document))?.document.documentId === live.document.documentId &&
  confirmCodeTabFree(rt, live, reset);

/** The page of `live` at `url`, when the settings let Pateat type a code sent to the person there. */
async function pageAt(
  rt: Runtime,
  live: LiveDocument,
  url: URL,
  mayRun: () => boolean,
  read: () => Promise<SettingsResponse> = () =>
    rt.settings.handle({ version: 1, type: "settings.get" }),
): Promise<ConfirmCodePage | undefined> {
  const now: LiveDocument =
    url.href === live.url ? live : { ...live, url: url.href, path: observedPath(url.pathname) };
  if (now !== live) delete now.uriMatch;
  const admitted =
    (probeMode && url.origin === rt.vars.origin) ||
    (await rt.sites?.admission(url).catch(() => "settings-unavailable")) === "admitted";
  if (!admitted || (await pauseOf(rt, now))) return undefined;
  const snapshot = await read().catch(() => undefined);
  if (!snapshot?.ok || !mayRun()) return undefined;
  return pagePermission(snapshot.snapshot.settings, now.url, "confirm").permission === "fill"
    ? { live: now, snapshot }
    : undefined;
}

/** The URL the tab shows, or is known to go to, as the browser says it now. */
async function urlOf(tabId: number): Promise<URL | null> {
  const tab = await browser.tabs.get(tabId).catch(() => undefined);
  return tab?.url === undefined ? null : URL.parse(tab.url);
}

/**
 * The page the document shows now, when it is of a site Pateat may read, neither paused nor
 * excluded, whose pages after the login the settings let it fill (`confirm: fill`); `mayRun`
 * is asked again once that is known.
 */
export async function confirmPageNow(
  rt: Runtime,
  live: LiveDocument,
  mayRun: () => boolean = () => shownStill(rt, live)() !== undefined,
  read?: () => Promise<SettingsResponse>,
): Promise<ConfirmCodePage | undefined> {
  const url = await urlOf(live.document.tabId);
  if (!url || url.origin !== live.document.origin) return undefined;
  return pageAt(rt, live, url, mayRun, read);
}

/**
 * The same, when Pateat may type a code there: nothing else of it works in the tab. `read`
 * replaces the new read of the settings and the vault, for a caller that types nothing.
 */
export async function confirmCodePage(
  rt: Runtime,
  live: LiveDocument,
  read?: () => Promise<SettingsResponse>,
): Promise<ConfirmCodePage | undefined> {
  if (!confirmCodeMayRun(rt, live)) return undefined;
  await rt.confirmFill.loaded;
  return confirmPageNow(rt, live, () => confirmCodeMayRun(rt, live), read);
}

/**
 * {@link confirmCodePage} of a page that may reset a password (ADR 0035 amendment of 2027-01-02),
 * also in a tab whose login only waits for its result: a reset often follows one that failed.
 */
export async function resetCodePage(
  rt: Runtime,
  live: LiveDocument,
  read?: () => Promise<SettingsResponse>,
): Promise<ConfirmCodePage | undefined> {
  if (!confirmCodeMayRun(rt, live, true)) return undefined;
  await rt.confirmFill.loaded;
  return confirmPageNow(rt, live, () => confirmCodeMayRun(rt, live, true), read);
}

/** The tab's top document as the worker knows it, or `live` while it knows none. */
export const confirmCodeTop = (rt: Runtime, live: LiveDocument): LiveDocument =>
  rt.documents.get(frameKey({ tabId: live.document.tabId, frameId: 0 })) ?? live;

/**
 * The page the person pressed a button on, on `path` of `live`, though its document may be gone
 * by now, as the press leads on: the same rules hold for it, by the URL it had there, while the
 * tab shows a page of its site. The page that asks for the code is checked on its own before
 * anything is typed. Undefined also when that URL is not known.
 */
export async function confirmCodePressedPage(
  rt: Runtime,
  live: LiveDocument,
  path: string,
): Promise<ConfirmCodePage | undefined> {
  await rt.vars.loaded;
  await rt.vars.sessionLoaded;
  await rt.confirmFill.loaded;
  const mayRun = () => confirmCodeTabFree(rt, confirmCodeTop(rt, live));
  if (!mayRun()) return undefined;
  const { tabId, origin } = live.document;
  const shown = await urlOf(tabId);
  const site = registrableSite(origin);
  if (!shown || site === undefined || registrableSite(shown.origin) !== site) return undefined;
  const url = [shown, URL.parse(live.url)].find(
    (known) => known?.origin === origin && observedPath(known.pathname) === path,
  );
  return url ? pageAt(rt, live, url, mayRun) : undefined;
}

/** The tab's confirmed logins of the page's origin, or else of other origins of its site. */
export function provenLogins(rt: Runtime, live: LiveDocument): LoginAttemptMetadata[] {
  const { tabId, origin } = live.document;
  const own = recordFor(rt, tabId, origin);
  if (own) return hasConfirmAuthentication(rt, own) ? [own] : [];
  const site = registrableSite(origin);
  if (site === undefined) return [];
  const origins = new Set(
    rt.confirmFill.proofs
      .filter((proof) => proof.tabId === tabId && registrableSite(proof.origin) === site)
      .map((proof) => proof.origin),
  );
  return [...origins].flatMap((other) => {
    const record = recordFor(rt, tabId, other);
    return record && hasConfirmAuthentication(rt, record) ? [record] : [];
  });
}

/**
 * The item's authority on the page now, or undefined when the vault, the settings or the
 * item's URIs no longer give it, or it asks for the master password, which no wait asks for,
 * unless the login already holds it (`verified`).
 */
export async function eligibleItem(
  rt: Runtime,
  { live, snapshot }: ConfirmCodePage,
  account: ConfirmCodeAccount["account"],
  verified = false,
) {
  const scoped = await liveScope(rt, snapshot, live, account);
  if ("reason" in scoped) return undefined;
  const connection = scoped.catalog.connections.find((entry) => entry.id === account.connectionId);
  const item = connection?.items.find((entry) => entry.id === account.itemId);
  const { settings } = snapshot.snapshot;
  const use = getItemEligibility(settings, scoped.catalog, account.connectionId, account.itemId);
  if (
    !connection ||
    !item ||
    !use.eligible ||
    !item.allowedOrigins.includes(live.document.origin) ||
    (connection.state !== undefined && !["ready", "review-required"].includes(connection.state)) ||
    connection.quarantinedItemIds?.includes(item.id) ||
    (connection.provider === "bitwarden" && !connection.snapshotId) ||
    (!verified && itemAsksForMasterPassword(settings, item, live.url))
  )
    return undefined;
  return { connection, item, fieldIds: use.fieldIds };
}

/** The document's live record, while the tab shows it. */
const shownStill =
  (rt: Runtime, { document }: LiveDocument) =>
  () => {
    const shown = rt.documents.get(frameKey(document));
    return shown?.document.documentId === document.documentId ? shown : undefined;
  };

/**
 * The account a page after the login takes a code for, the first that holds: the tab's
 * confirmed login of the origin; that of another origin of its site, as a bank that signs in
 * on a host of its own, when its item matches this page too; or, with no login of the origin
 * in the tab, the account the page shows, or its only matching account when the page also
 * shows a signed-in marker or is known to ask for a confirmation. Undefined for any other
 * page, whose code is the person's.
 */
export async function confirmCodeAccount(
  rt: Runtime,
  page: ConfirmCodePage,
): Promise<ConfirmCodeAccount | undefined> {
  const { live } = page;
  const { tabId, origin } = live.document;
  const [login, ...others] = provenLogins(rt, live);
  const sameItem = others.every(
    ({ account }) =>
      account.connectionId === login!.account.connectionId &&
      account.itemId === login!.account.itemId,
  );
  if (login && sameItem) {
    const { connectionId, itemId } = login.account;
    const found: ConfirmCodeAccount = {
      account: { origin, connectionId, itemId },
      source: login.account.origin === origin ? "login" : "site",
      proof: { id: login.id, origin: login.account.origin },
    };
    if (await eligibleItem(rt, page, found.account)) return found;
  }
  if (recordFor(rt, tabId, origin)) return undefined;
  const here = shownStill(rt, live);
  const shown = await shownConfirmAccount(rt, live, here);
  if (!shown || recordFor(rt, tabId, origin)) return undefined;
  if (shown.source === "only") {
    const known =
      (await confirmRecipeOn(rt, origin, live.path)) !== undefined ||
      (await showsMarkers(rt, live, await markerProofs(rt, origin, origin)));
    if (!known || !here()) return undefined;
  }
  return (await eligibleItem(rt, page, shown.account)) ? shown : undefined;
}

/** Whether an item of the vault matches the page, by the metadata read since it announced. */
export async function mayHaveItem(rt: Runtime, { live }: ConfirmCodePage): Promise<boolean> {
  const scope = await generationSlotsFor(rt, live, undefined, false, undefined, () =>
    documentSettings(rt, live),
  ).catch(() => undefined);
  return scope !== undefined && scope.items.length > 0;
}

/**
 * Whether a page may have such an account, without asking the page or the vault for one. In a
 * managed browser this uses the metadata read since the document announced (ADR 0093): the
 * account is found anew before a code is asked for or typed.
 */
export async function mayHaveCodeAccount(rt: Runtime, page: ConfirmCodePage): Promise<boolean> {
  const { live } = page;
  if (provenLogins(rt, live).length) return true;
  if (recordFor(rt, live.document.tabId, live.document.origin)) return false;
  return mayHaveItem(rt, page);
}

/**
 * Whether the account is still the page's only matching one. The settings or a vault that
 * changed since may have added another, or changed nothing of the page: it is found anew
 * then, and must be the same item.
 */
async function onlyStill(
  rt: Runtime,
  { live, snapshot }: ConfirmCodePage,
  found: ConfirmCodeAccount,
): Promise<boolean> {
  if (found.scopeKey === confirmScopeKey(snapshot)) return true;
  const again = await shownConfirmAccount(rt, live, shownStill(rt, live));
  if (
    again?.account.connectionId !== found.account.connectionId ||
    again.account.itemId !== found.account.itemId
  )
    return false;
  // None when the page shows its username by now: the next read looks again.
  if (again.scopeKey === undefined) delete found.scopeKey;
  else found.scopeKey = again.scopeKey;
  return true;
}

/**
 * The page and item a wait's account still has there, read anew before anything is typed: the
 * login that proved it is still the tab's, or the tab still has none of the origin.
 */
export async function confirmCodeCurrent(
  rt: Runtime,
  live: LiveDocument,
  found: ConfirmCodeAccount,
) {
  const page = await confirmCodePage(rt, live);
  if (!page) return undefined;
  const { tabId, origin } = live.document;
  if (found.proof) {
    const record = recordFor(rt, tabId, found.proof.origin);
    if (record?.id !== found.proof.id || !hasConfirmAuthentication(rt, record)) return undefined;
    if (found.source === "site" && recordFor(rt, tabId, origin)) return undefined;
  } else {
    if (found.source === "only" && !(await onlyStill(rt, page, found))) return undefined;
    if (recordFor(rt, tabId, origin)) return undefined;
  }
  const item = await eligibleItem(rt, page, found.account);
  return item && confirmCodeMayRun(rt, live) ? { ...page, ...item } : undefined;
}
