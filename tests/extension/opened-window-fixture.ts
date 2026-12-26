import { html } from "./login-html";

/**
 * A site that posts its sign-in form to a named window and leaves the form shown, as SBI VC
 * Trade's trader login does (ADR 0022 amendment of 2026-12-26): `/single?window`, whose form
 * `/board` answers with the signed-in page.
 */
export function openedWindowPage(url: URL): string | undefined {
  if (url.pathname === "/board")
    return html('<h1>Synthetic board</h1><p id="authenticated">Authenticated</p>');
  if (url.pathname !== "/single" || !url.searchParams.has("window")) return undefined;
  return html(
    '<h1>Synthetic sign-in</h1><form method="post" action="/board" target="SYNTHETIC_BOARD"><label>Password<input id="password" type="password"></label><button id="login">Log in</button></form>',
    `document.querySelector('form').addEventListener('submit', () => {
      sessionStorage.setItem('submitClicks', String(Number(sessionStorage.getItem('submitClicks') || 0) + 1));
    });`,
  );
}
