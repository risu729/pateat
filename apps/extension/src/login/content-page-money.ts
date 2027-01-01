import { moneySigns } from "../page/money";
import { mergeSigns, type MoneySigns } from "../page/money-signs";
import { sendMessage } from "../messaging/protocol";
import { lookOnChange, pagePath } from "./content-dom";

/**
 * Tells the worker what each page this top document shows says of money (`moneySigns`), once
 * the worker asks for it (`answered`), at once (`login.pages.watch`) or in its answer to the
 * document's announcement, as in a tab where a login ran: a
 * passkey asked for again after the login is not answered where money may move (ADR 0035
 * amendment of 2026-12-30). Each path is reported when first looked at, again when it shows more, and once
 * more when something is pressed on it; only the path, the signs and that flag are sent. A
 * document the browser shows again, as when the person goes back, says so whether or not it
 * was asked. It goes on after the document's login was cancelled, as the tab's pages still
 * count.
 */
export function createPageMoneyWatch(top = window.top === window) {
  let reported: { path: string; signs: MoneySigns; pressed: boolean } | undefined;
  let watching: { later: () => void; stop: () => void } | undefined;
  let listening: AbortController | undefined;

  function report(signs: MoneySigns, pressed: boolean, back = false): void {
    const path = pagePath();
    reported = { path, signs, pressed };
    void sendMessage("login", {
      version: 1,
      type: "login.document.page-money",
      path,
      signs,
      ...(pressed ? { pressed } : {}),
      ...(back ? { back } : {}),
    }).catch(() => undefined);
  }
  function look(back = false): void {
    const known = reported?.path === pagePath() ? reported : undefined;
    // Nothing the page shows later says more.
    if (known?.signs.amount === "asked" && !back) return;
    const read = moneySigns(document);
    const signs = known ? mergeSigns(known.signs, read) : read;
    if (known && !back && JSON.stringify(known.signs) === JSON.stringify(signs)) return;
    report(signs, !back && known?.pressed === true, back);
  }
  /** The person or an agent's tool pressed something, before the page acts on it. */
  function press(event: Event): void {
    if (!event.isTrusted) return;
    const known = reported?.path === pagePath() ? reported : undefined;
    if (!known?.pressed) report(known?.signs ?? moneySigns(document), true);
  }
  const restored = new AbortController();
  if (top)
    addEventListener("pageshow", (event) => event.persisted && look(true), {
      signal: restored.signal,
    });
  return {
    /** Takes whether the worker asks for it. */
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
      for (const type of ["click", "keydown"])
        addEventListener(type, press, { signal, capture: true, passive: true });
      later();
    },
    stop(): void {
      restored.abort();
      listening?.abort();
      watching?.stop();
    },
  };
}
