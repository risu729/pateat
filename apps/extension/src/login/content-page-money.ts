import { pageMovesMoney } from "../page/money";
import { sendMessage } from "../messaging/protocol";
import { lookOnChange, pagePath } from "./content-dom";

/**
 * Tells the worker whether each page this top document shows may move money
 * (`pageMovesMoney`), once the answer to its announcement asks for it (`answered`), as in a tab
 * where a login ran: the page after it is not verified for the person (ADR 0035 amendment of
 * 2026-12-30). Each path is reported when first looked at, and once more when it shows money
 * after all; only the path and this flag are sent. A document the browser shows again, as when
 * the person goes back, says so whether or not it was asked. It goes on after the document's
 * login was cancelled, as the tab's pages still count.
 */
export function createPageMoneyWatch(top = window.top === window) {
  let reported: { path: string; money: boolean } | undefined;
  let watching: { later: () => void; stop: () => void } | undefined;
  let listening: AbortController | undefined;

  function look(back = false): void {
    const path = pagePath();
    const known = reported?.path === path ? reported : undefined;
    if (known?.money && !back) return;
    const money = known?.money === true || pageMovesMoney(document);
    if (known && known.money === money && !back) return;
    reported = { path, money };
    void sendMessage("login", {
      version: 1,
      type: "login.document.page-money",
      path,
      money,
      ...(back ? { back } : {}),
    }).catch(() => undefined);
  }
  const restored = new AbortController();
  if (top)
    addEventListener("pageshow", (event) => event.persisted && look(true), {
      signal: restored.signal,
    });
  return {
    /** Takes the worker's answer to the document's announcement. */
    answered(asked: true | undefined): void {
      if (!asked || !top || watching || restored.signal.aborted) return;
      watching = lookOnChange(document, () => look());
      const { later } = watching;
      listening = new AbortController();
      const { signal } = listening;
      addEventListener("popstate", later, { signal });
      (globalThis as unknown as { navigation?: EventTarget }).navigation?.addEventListener(
        "currententrychange",
        later,
        { signal },
      );
      later();
    },
    stop(): void {
      restored.abort();
      listening?.abort();
      watching?.stop();
    },
  };
}
