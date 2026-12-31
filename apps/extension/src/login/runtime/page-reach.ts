import * as v from "valibot";
import { browser } from "wxt/browser";
import { pageReachSchema } from "../wire";
import { loginHere } from "./birth-date-watch";
import { loginSites, topPage } from "./page-money";
import type { Runtime } from "./state";
import type { Sender } from "./types";

// How the pages of a tab with a login of Pateat are reached (ADR 0035 amendment of 2026-12-31):
// the store (`createPageReach`) learns each top document that announces itself, and what the
// documents of the login's site report.

/** A top document announces itself: it is the tab's page from now on. */
export function reachAnnounced(rt: Runtime, sender: Sender): void {
  const { pageReach } = rt.options;
  const page = pageReach && topPage(sender);
  if (!page) return;
  void rt.vars.loaded.then(() =>
    loginSites(rt, page.tabId).size
      ? pageReach.announced(page.tabId, page)
      : pageReach.removed(page.tabId),
  );
}

/** Takes a document's report, or answers undefined for another message. */
export function pageReachMessage(
  rt: Runtime,
  message: unknown,
  sender: Sender,
): Promise<void> | undefined {
  const report = v.safeParse(pageReachSchema, message);
  if (!report.success) return undefined;
  const { pageReach } = rt.options;
  const page = pageReach && topPage(sender);
  if (!page) return Promise.resolve();
  const said = report.output;
  return rt.vars.loaded.then(() => {
    const { tabId, documentId, origin } = page;
    if (!loginSites(rt, tabId).size) return undefined;
    const here = { documentId, path: said.path };
    if ("shown" in said) return pageReach.shown(tabId, here, said.shown);
    if ("moved" in said) return pageReach.moved(tabId, here, said.moved === "back");
    return pageReach.pressed(tabId, here, said.press, loginHere(rt, tabId, origin) === undefined);
  });
}

/** Follows the tabs that close or that Chrome replaces. */
export function installPageReach(rt: Runtime): void {
  const { pageReach } = rt.options;
  if (!pageReach) return;
  browser.tabs.onRemoved.addListener((tabId) => void pageReach.removed(tabId));
  browser.tabs.onReplaced.addListener((added, removed) => void pageReach.replaced(added, removed));
}
