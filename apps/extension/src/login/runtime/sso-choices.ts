import * as v from "valibot";
import { browser, type Browser } from "wxt/browser";
import { observedPath } from "../../observation/path";
import { ssoCancelRequestSchema, ssoChooseRequestSchema, ssoGetRequestSchema } from "../sso-wire";
import { terminal } from "./attempt-state";
import { trackReconnect } from "./confirm-announce";
import { tabAttempt } from "./hold";
import type { AdmitContext } from "./admit-context";
import type { Runtime } from "./state";
import { frameKey } from "./steps";

/**
 * The popup's SSO method choice messages (ADR 0085), or undefined for any other message.
 * The sender is checked by the caller.
 */
export function ssoPopupMessage(rt: Runtime, message: unknown): Promise<unknown> | undefined {
  const get = v.safeParse(ssoGetRequestSchema, message);
  if (get.success) return Promise.resolve(rt.ssoChoices?.get(get.output.tabId) ?? { ok: true });
  const choose = v.safeParse(ssoChooseRequestSchema, message);
  if (choose.success)
    return Promise.resolve(
      rt.ssoChoices?.choose(choose.output) ?? { ok: false, reason: "unavailable" },
    );
  const cancel = v.safeParse(ssoCancelRequestSchema, message);
  if (cancel.success)
    return Promise.resolve(
      rt.ssoChoices?.cancel(cancel.output.tabId, cancel.output.offerId) ?? {
        ok: false,
        reason: "offer-gone",
      },
    );
  return undefined;
}

/**
 * The tab's address changed. Only another origin or path of its top page withdraws a
 * method offer; a new query or fragment keeps it. A top document that stays the tab's
 * while its URL moves to another path of its origin is marked (`tabMoved`), so the
 * announcement whose offer this ends has it announce again (`reannounceMoved`, #1847).
 */
export function ssoTabLoaded(rt: Runtime, tab: Pick<Browser.tabs.Tab, "id" | "url">): void {
  if (tab.id === undefined || !rt.ssoChoices) return;
  const top = rt.documents.get(frameKey({ tabId: tab.id, frameId: 0 }));
  const url = URL.parse(tab.url ?? "");
  if (top && url && url.origin === top.document.origin && observedPath(url.pathname) === top.path)
    return;
  // Only a same-document URL change keeps the origin; another origin is a new document,
  // which announces itself.
  if (top && url?.origin === top.document.origin) top.tabMoved = true;
  rt.ssoChoices.documentChanged({ tabId: tab.id, frameId: 0 }, "page-changed");
}

/**
 * Asks a top document marked `tabMoved` to announce again once its automatic SSO method
 * offer ended for that move, after its refusal is logged, so it is admitted afresh at
 * the path it now shows (#1847): the page's own policy refusal leaves its content script
 * waiting for a load that a single-page site's routing never brings. Only while the
 * document is still the tab's and no SSO flow, method choice, login or one-time request
 * runs in the tab. One request per mark: the announcement it brings is a new, unmarked
 * object, so only another URL change asks again.
 */
export function reannounceMoved(rt: Runtime, ctx: AdmitContext): void {
  const { live } = ctx;
  const { tabId, frameId, documentId } = live.document;
  if (!live.tabMoved || ctx.manual || frameId !== 0 || rt.documents.get(ctx.key) !== live) return;
  const attempt = tabAttempt(rt, tabId);
  if (
    rt.sso.flows.has(tabId) ||
    rt.sso.native.has(tabId) ||
    rt.manualStarts.has(tabId) ||
    (attempt && !terminal(attempt))
  )
    return;
  delete live.tabMoved;
  // A document the tab really left cannot answer.
  void trackReconnect(
    rt,
    tabId,
    browser.tabs.sendMessage(
      tabId,
      { version: 1, type: "login.reconnect" },
      { frameId: 0, documentId },
    ),
  );
}
