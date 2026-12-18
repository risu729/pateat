import { loginFieldSource, type VaultConnectionMetadata } from "@pateat/contracts";
import { browser } from "wxt/browser";
import { loginUsernameFieldId } from "../vault";
import type { AdmitStartContext } from "./admit-context";
import type { Runtime } from "./state";
import type { Choice } from "./types";

// The `sent` route (ADR 0092, delivery 8): an item with a username and neither a password
// nor a passkey types its username on the start page and presses the button that makes
// the site send a code or a sign-in link, tried after every other route.

/**
 * Whether a new login on this page may take the `sent` route: each press makes the site
 * send a mail, so only a page the person opened does: the tab's top document, shown in its
 * window (`shownTab`), and that window focused (`windowFocused`, checked once the route is
 * chosen), never a resumed login, an automatic re-login after a logout (ADR
 * 0062 A), a paused site, a later step's start (ADR 0049) or an account chooser's login
 * (ADR 0028); `planFor` also keeps it from a login that only fills.
 */
export function sentRouteAllowed(ctx: AdmitStartContext, shownTab: boolean): boolean {
  return sentRouteMiss(ctx, shownTab) === undefined;
}

/** Why `sentRouteAllowed` refuses this login, for the log, or undefined when it allows it. */
export function sentRouteMiss(ctx: AdmitStartContext, shownTab: boolean): string | undefined {
  if (!shownTab) return "tab-not-shown";
  if (ctx.document.frameId !== 0) return "frame";
  if (ctx.relogin === true) return "relogin";
  if (ctx.previous !== undefined) return "resumed";
  if (ctx.paused) return "paused";
  if (ctx.later !== undefined) return "later-start";
  if (ctx.chooser !== undefined) return "chooser";
  return undefined;
}

/**
 * Whether the plan's `username` slot reads a field of the item that the account may fill
 * and that holds a value, directly or through a Linked field, from the catalog's value-free
 * `empty` flags. No value is read.
 */
export function usernameHeld(
  connection: Pick<VaultConnectionMetadata, "items">,
  account: { itemId: string; fieldIds: readonly string[] },
  slots: readonly { slot: string; fieldId: string }[],
): boolean {
  const item = connection.items.find((entry) => entry.id === account.itemId);
  const fieldId = slots.find((entry) => entry.slot === "username")?.fieldId;
  if (!item || !fieldId || !account.fieldIds.includes(fieldId)) return false;
  const source = loginFieldSource(item, fieldId);
  return item.fields.some((field) => field.id === source && field.empty !== true);
}

/**
 * Whether the item's built-in username, the one a recipe without the `sent` route would
 * type on it, is a field the account may fill that holds a value, from the catalog's
 * value-free `empty` flags (ADR 0092, delivery 8). No value is read.
 */
export function defaultUsernameHeld(
  connection: Pick<VaultConnectionMetadata, "provider" | "items">,
  account: { itemId: string; fieldIds: readonly string[] },
): boolean {
  const fieldId = loginUsernameFieldId(connection, account.itemId);
  const item = connection.items.find((entry) => entry.id === account.itemId);
  return (
    fieldId !== undefined &&
    account.fieldIds.includes(fieldId) &&
    item?.fields.some((field) => field.id === fieldId && field.empty !== true) === true
  );
}

/**
 * Whether the account was picked in the popup for this very page (`pick`, **Log in now**
 * included), whose open popup holds the window's focus, so the focused-window check is
 * skipped (ADR 0092 amendment of 2026-12-12); never a pick carried on from an earlier
 * login (`attemptId`), as one past an account switch.
 */
export function pickedForPage(chosen: Pick<Choice, "source" | "pick"> | undefined): boolean {
  return chosen?.source === "pick" && chosen.pick?.attemptId === undefined;
}

/**
 * Whether the tab is still the one its window shows and that window is the focused one, so
 * a window restored at startup or left behind another never sends a mail (ADR 0092,
 * delivery 8). False when either cannot be read.
 */
export async function windowFocused(tabId: number): Promise<boolean> {
  const tab = await browser.tabs.get(tabId).catch(() => undefined);
  if (!tab?.active || tab.windowId === undefined) return false;
  const window = await browser.windows.get(tab.windowId).catch(() => undefined);
  return window?.focused === true;
}

/** The `sent` route's refusals a page gets only because its tab or window was not in view. */
const outOfView = new Set(["sent-not-taken:tab-not-shown", "sent-not-taken:window-unfocused"]);

/**
 * Asks the top document of `tabId` to announce again when its last login was refused
 * only because its tab was not the one its window showed, or its window was not the
 * focused one (`outOfView`), now that the person brought it into view (ADR 0092
 * amendment of 2026-12-18): the login then starts as it would have on a page opened in
 * view, under every other check again. Nothing waits; the browser's tab and window events
 * call it.
 */
export function retryShownSent(rt: Runtime, tabId: number): void {
  for (const live of rt.documents.values())
    if (
      live.document.tabId === tabId &&
      live.document.frameId === 0 &&
      live.state === "denied" &&
      live.reason === "no-route" &&
      live.refusal !== undefined &&
      outOfView.has(live.refusal)
    )
      void browser.tabs
        .sendMessage(
          tabId,
          { version: 1, type: "login.reconnect" },
          { frameId: 0, documentId: live.document.documentId },
        )
        .catch(() => undefined);
}

/** {@link retryShownSent} for the tab the window that just took the focus shows. */
export async function retryFocusedSent(rt: Runtime, windowId: number): Promise<void> {
  if (windowId === browser.windows.WINDOW_ID_NONE) return;
  const tabs = await browser.tabs.query({ active: true, windowId }).catch(() => []);
  for (const tab of tabs) if (tab.id !== undefined) retryShownSent(rt, tab.id);
}
