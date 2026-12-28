// The popup on a page that a restarted worker does not know yet (ADR 0035, amended
// 2026-11-17; ADR 0085, amended 2026-11-18; ADR 0088, amended 2026-12-28): the
// worker keeps the documents it admitted in memory only, and asks only the tabs of sites
// with a saved default or a login record to announce again (`index.ts`).
import { browser } from "wxt/browser";
import { frameKey } from "./steps";
import type { Runtime } from "./state";

/** The bound on the popup offer's wait for an unknown page's announcement. */
export const UNKNOWN_PAGE_ANNOUNCE_MS = 1500;

/** Waits for `work` until `until` at most, whatever it settles as. */
async function within(work: Promise<unknown>, until: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work.catch(() => undefined),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(resolve, Math.max(0, until - Date.now()), undefined);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** What a `login.reconnect` settles as where no content script of this extension runs. */
const NO_RECEIVER = Symbol("no-receiver");
/** And where the page went away before it answered, or the send failed otherwise. */
const NO_ANSWER = Symbol("no-answer");

/** Keeps a tab's `login.reconnect` send in `rt.reconnects` while it is in flight. */
export function trackReconnect(
  rt: Runtime,
  tabId: number,
  send: Promise<unknown>,
): Promise<unknown> {
  const sent = send.catch((error: unknown) =>
    String(error).includes("Receiving end does not exist") ? NO_RECEIVER : NO_ANSWER,
  );
  rt.reconnects.tabs.set(tabId, sent);
  void sent.finally(() => {
    if (rt.reconnects.tabs.get(tabId) === sent) rt.reconnects.tabs.delete(tabId);
  });
  return sent;
}

/**
 * Asks the tab's top document to announce again when the worker knows none, so the popup can
 * offer **Fill** or **Log in now** there, and a login, an account choice or an SSO method offer
 * the restarted worker lost is offered again (ADR 0085, amended 2026-11-18). On a paused site,
 * where **Log in now** works too, the announcement starts nothing by itself (ADR 0088, amended
 * 2026-12-28). An automatic offer the person cancelled on that document stays cancelled
 * (`SSO_CANCELS_KEY`). A reconnect already in flight for the tab, the restarted worker's
 * own or another offer's, is waited for instead of sending another. A frame's page, such
 * as a 3-D Secure frame, is not asked.
 *
 * Answers why the page is still unknown, where the popup can say more than that no form was found:
 * - `page-pending`: it has not answered within `UNKNOWN_PAGE_ANNOUNCE_MS`, as while its scripts
 *   keep it busy, a dialog blocks it or its admission waits for a vault update, or it still
 *   loads or was left while it was asked. The popup asks again while it is open.
 * - `document-gone`: no content script of this extension runs in the loaded page. It was opened
 *   before the extension was reloaded or updated, so only a reload of the page helps.
 * - `no-site-access`: Chrome does not let Pateat read the site.
 */
export async function announceUnknownPage(
  rt: Runtime,
  tabId: number,
  url: string,
): Promise<"page-pending" | "document-gone" | "no-site-access" | undefined> {
  const known = () => rt.documents.has(frameKey({ tabId, frameId: 0 }));
  const page = URL.parse(url);
  if (known() || !page) return undefined;
  const until = Date.now() + UNKNOWN_PAGE_ANNOUNCE_MS;
  await within(rt.reconnects.sent.promise, until);
  const sending = rt.reconnects.tabs.get(tabId);
  if (sending) await within(sending, until);
  // The restarted worker's own request goes to every frame, so its answer may be a frame's:
  // only this one, or the page's announcement, tells that the top page answered.
  let asked = false;
  let answer: unknown;
  if (!known() && !rt.admitting.has(`${tabId}:0`) && Date.now() < until) {
    asked = true;
    answer = await within(
      rt.reconnects.tabs.get(tabId) ??
        trackReconnect(
          rt,
          tabId,
          browser.tabs.sendMessage(tabId, { version: 1, type: "login.reconnect" }, { frameId: 0 }),
        ),
      until,
    );
  }
  const admission = rt.admitting.get(`${tabId}:0`);
  if (admission) await within(admission, until);
  if (known()) return undefined;
  const site = await rt.sites?.admission(page).catch(() => undefined);
  if (site === "no-site-access") return site;
  if (site !== "admitted") return undefined;
  if (!(asked || admission) || rt.admitting.has(`${tabId}:0`) || rt.reconnects.tabs.has(tabId))
    return "page-pending";
  if (answer !== NO_RECEIVER && answer !== NO_ANSWER) return undefined;
  const tab = await browser.tabs.get(tabId).catch(() => undefined);
  if (!tab) return undefined;
  return answer === NO_RECEIVER && tab.url === url && tab.status !== "loading"
    ? "document-gone"
    : "page-pending";
}
