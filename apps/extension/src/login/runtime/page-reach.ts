import * as v from "valibot";
import { browser } from "wxt/browser";
import { pageReachSchema } from "../wire";
import { loginHere } from "./birth-date-watch";
import { confirmPageNow } from "./confirm-code-account";
import { generationSlotsFor } from "./generation-scope";
import { loginSites, topPage } from "./page-money";
import { documentSettings } from "./plan-2";
import type { Runtime } from "./state";
import { frameKey, siteOf } from "./steps";
import type { LiveDocument, Sender } from "./types";

// How the pages of a tab are reached, with a login of Pateat (ADR 0035 amendment of 2026-12-31)
// or without one, on the pages that an item of the vault matches (amendment of 2027-01-01): the
// store (`createPageReach`) learns each top document that announces itself, and what the
// documents of such pages report.

/**
 * The document each tab showed last and its site, in memory only. What is pressed on a page comes before the page
 * it leads to, so a worker that restarted meanwhile knows it again by then.
 */
type ShownSite = { documentId: string; site: string | undefined };
const shownSites = new WeakMap<Runtime, Map<number, ShownSite>>();
function sitesOf(rt: Runtime): Map<number, ShownSite> {
  const sites = shownSites.get(rt) ?? new Map<number, ShownSite>();
  shownSites.set(rt, sites);
  return sites;
}

/** A top document announces itself: it is the tab's page from now on. */
export function reachAnnounced(rt: Runtime, sender: Sender): void {
  const { pageReach } = rt.options;
  const page = pageReach && topPage(sender);
  if (!page) return;
  const { tabId } = page;
  const site = siteOf(page.origin);
  const near = site !== undefined && sitesOf(rt).get(tabId)?.site === site;
  sitesOf(rt).set(tabId, { documentId: page.documentId, site });
  void rt.vars.loaded.then(() => {
    const sites = loginSites(rt, tabId);
    return pageReach.announced(tabId, page, sites.has(site) ? undefined : { near });
  });
}

/**
 * Whether the page is one that a confirmation fill may fill without a login in the tab, by the
 * settings and a vault item that matches it. Nothing of the page or the item is read.
 */
async function mayFill(rt: Runtime, live: LiveDocument): Promise<boolean> {
  const read = () => documentSettings(rt, live);
  const page = await confirmPageNow(rt, live, undefined, read);
  if (!page) return false;
  const scope = await generationSlotsFor(rt, page.live, undefined, false, undefined, read);
  return scope !== undefined && scope.items.length > 0;
}

/**
 * What the answer to an announcement adds: the document says how its pages are reached. `fits`
 * when another watch found already that {@link mayFill} holds.
 */
export async function pageReachHere(
  rt: Runtime,
  sender: Sender,
  token: string,
  fits: boolean,
): Promise<{ pageReach?: true }> {
  const { pageReach } = rt.options;
  const page = pageReach && topPage(sender);
  if (!page) return {};
  const { tabId, documentId, origin } = page;
  if (loginSites(rt, tabId).has(siteOf(origin))) return { pageReach: true };
  const live = rt.documents.get(frameKey({ tabId, frameId: 0 }));
  const known = live?.token === token && live.document.documentId === documentId;
  if (known && (fits || (await mayFill(rt, live).catch(() => false)))) {
    await pageReach.began(tabId, page);
    return { pageReach: true };
  }
  // A tab with a login of another site keeps what it knows of the pages before.
  if (!loginSites(rt, tabId).size) await pageReach.ended(tabId, documentId);
  return {};
}

/** Takes a document's report, or answers undefined for another message. */
export function pageReachMessage(
  rt: Runtime,
  message: unknown,
  sender: Sender,
): Promise<void> | undefined {
  const report = v.safeParse(pageReachSchema, message);
  if (!report.success) return undefined;
  const { pageReach, pageMoney } = rt.options;
  const page = pageReach && topPage(sender);
  if (!page) return Promise.resolve();
  const said = report.output;
  // One that the tab left may speak late. Only a document the browser shows again is the tab's
  // page without announcing itself.
  const last =
    sitesOf(rt).get(page.tabId)?.documentId ??
    rt.documents.get(frameKey({ tabId: page.tabId, frameId: 0 }))?.document.documentId;
  const again = "shown" in said && said.shown === "back";
  if (again || last === undefined || last === page.documentId)
    sitesOf(rt).set(page.tabId, { documentId: page.documentId, site: siteOf(page.origin) });
  return rt.vars.loaded.then(() => {
    const { tabId, documentId, origin } = page;
    const here = { documentId, path: said.path };
    if ("shown" in said) {
      const sites = loginSites(rt, tabId);
      // It has no answer to come that would forget it (`pageReachHere`).
      if (again && !said.followed && !sites.size) return pageReach.removed(tabId);
      return pageReach.shown(tabId, here, said.shown, !sites.has(siteOf(origin)));
    }
    // Also of a page whose login or item is gone by now: a press there still led on.
    if ("moved" in said) return pageReach.moved(tabId, here, said.moved === "back");
    // Not waited for: what the tab tells next must not overtake this press.
    void pageMoney?.followed(tabId, here, said.press === "link");
    return pageReach.pressed(tabId, here, said.press, loginHere(rt, tabId, origin) === undefined);
  });
}

/** Follows the tabs that close or that Chrome replaces. */
export function installPageReach(rt: Runtime): void {
  const { pageReach } = rt.options;
  if (!pageReach) return;
  browser.tabs.onRemoved.addListener((tabId) => {
    sitesOf(rt).delete(tabId);
    void pageReach.removed(tabId);
  });
  browser.tabs.onReplaced.addListener((added, removed) => {
    sitesOf(rt).delete(removed);
    void pageReach.replaced(added, removed);
  });
}
