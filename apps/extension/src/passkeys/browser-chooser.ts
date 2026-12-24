import { browser } from "wxt/browser";
import { keepAlive } from "../service/keep-alive";
import { CHOOSER_PAGE, createPasskeyChooser } from "./chooser";

/** ADR 0021: one Pateat window to choose among several matching passkeys. */
export const createBrowserPasskeyChooser = () =>
  createPasskeyChooser({
    pageUrl: browser.runtime.getURL(CHOOSER_PAGE),
    createWindow: (options) => browser.windows.create(options),
    removeWindow: (windowId) => browser.windows.remove(windowId),
    async tabWindowBounds(tabId) {
      const tab = await browser.tabs.get(tabId);
      return browser.windows.get(tab.windowId);
    },
    async focusTab(tabId) {
      const tab = await browser.tabs.get(tabId);
      await browser.windows.update(tab.windowId, { focused: true });
    },
    onWindowRemoved: (listener) => browser.windows.onRemoved.addListener(listener),
    onTabRemoved: (listener) => browser.tabs.onRemoved.addListener(listener),
    keepAlive,
  });
