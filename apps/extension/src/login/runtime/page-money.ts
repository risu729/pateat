import * as v from "valibot";
import { browser } from "wxt/browser";
import { senderDocumentOrigin } from "../../messaging/sender";
import { observedPath } from "../../observation/path";
import { pageMoneySchema } from "../wire";
import { siteOf } from "./steps";
import { pressedOn } from "./confirm-state";
import type { Runtime } from "./state";
import type { Sender } from "./types";

// Which pages a tab with a login of Pateat shows (ADR 0035 amendment of 2026-12-30): the store
// (`createPageMoney`) learns each top document that announces itself, and what the documents
// of the login's site report.

/** The top document that sent a message, as the browser names it. */
export function topPage(sender: Sender) {
  const { tab, frameId, documentId, url } = sender;
  const origin = senderDocumentOrigin(sender);
  if (
    sender.id !== browser.runtime.id ||
    tab?.id === undefined ||
    frameId !== 0 ||
    !documentId ||
    !url ||
    !origin
  )
    return undefined;
  return { tabId: tab.id, origin, documentId, path: observedPath(new URL(url).pathname) };
}

/** The sites of the tab's logins, also ended ones; a login its page signed out is forgotten. */
export function loginSites(rt: Runtime, tabId: number): Set<string | undefined> {
  const running = rt.attempts.get(tabId)?.metadata;
  const kept = [...rt.persisted.values()].filter(({ document }) => document.tabId === tabId);
  return new Set(
    [...(running ? [running] : []), ...kept].map(({ account }) => siteOf(account.origin)),
  );
}

/** A top document announces itself: it is the tab's page from now on. */
export function pageAnnounced(rt: Runtime, sender: Sender): void {
  const { pageMoney } = rt.options;
  const page = pageMoney && topPage(sender);
  if (!page) return;
  void rt.vars.loaded.then(() =>
    loginSites(rt, page.tabId).size
      ? pageMoney.announced(page.tabId, page)
      : pageMoney.removed(page.tabId),
  );
}

/** What the answer to an announcement adds: the document watches its pages for money. */
export function pageMoneyHere(rt: Runtime, sender: Sender): { pageMoney?: true } {
  const page = rt.options.pageMoney && topPage(sender);
  return page && loginSites(rt, page.tabId).has(siteOf(page.origin)) ? { pageMoney: true } : {};
}

/** Takes a document's report, or answers undefined for another message. */
export function pageMoneyMessage(
  rt: Runtime,
  message: unknown,
  sender: Sender,
): Promise<void> | undefined {
  const report = v.safeParse(pageMoneySchema, message);
  if (!report.success) return undefined;
  const { pageMoney } = rt.options;
  const page = pageMoney && topPage(sender);
  if (!page) return Promise.resolve();
  const { path, signs, pressed, back } = report.output;
  if (pressed) pressedOn(rt, page.tabId, page.origin, path);
  return rt.vars.loaded.then(() =>
    loginSites(rt, page.tabId).size
      ? pageMoney.reported(page.tabId, {
          documentId: page.documentId,
          path,
          signs,
          pressed,
          back,
        })
      : undefined,
  );
}

/** Follows the tabs that close or that Chrome replaces. */
export function installPageMoney(rt: Runtime): void {
  const { pageMoney } = rt.options;
  if (!pageMoney) return;
  browser.tabs.onRemoved.addListener((tabId) => void pageMoney.removed(tabId));
  browser.tabs.onReplaced.addListener((added, removed) => void pageMoney.replaced(added, removed));
}
