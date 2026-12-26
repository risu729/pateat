import { html } from "./login-html";

/**
 * A site that posts its sign-in form to a named window and leaves the form shown, as SBI VC
 * Trade's trader login does (ADR 0022 amendment of 2026-12-26): `/single?window`, whose form
 * `/board` answers with the signed-in page. With `?window=later` a script of the page opens the
 * window once the site answered, as after a passkey: Chrome's pop-up blocker then stops it,
 * which it does not for a window that the press itself opens from a content script. With
 * `?window=slow` the form is hidden meanwhile, the answer takes 4.5 seconds, longer than the
 * login waits before it settles, and the site opens a popup window 100 ms before that one.
 * `/opens-alone` opens a window by itself and says in its title whether Chrome blocked it.
 */
export function openedWindowPage(url: URL): string | undefined {
  if (url.pathname === "/board")
    return html('<h1>Synthetic board</h1><p id="authenticated">Authenticated</p>');
  if (url.pathname === "/news") return html("<h1>Synthetic news</h1>");
  if (url.pathname === "/opens-alone")
    return html(
      "<h1>Synthetic page</h1>",
      `document.title = window.open('/board', 'SYNTHETIC_ALONE') ? 'opened' : 'blocked';`,
    );
  if (url.pathname !== "/single" || !url.searchParams.has("window")) return undefined;
  const how = url.searchParams.get("window");
  const slow = how === "slow";
  const later = slow || how === "later";
  return html(
    '<h1>Synthetic sign-in</h1><form method="post" action="/board" target="SYNTHETIC_BOARD"><label>Password<input id="password" type="password"></label><button id="login">Log in</button></form>',
    `document.querySelector('form').addEventListener('submit', async (event) => {
      sessionStorage.setItem('submitClicks', String(Number(sessionStorage.getItem('submitClicks') || 0) + 1));
      if (!${later}) return;
      event.preventDefault();
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      if (${slow}) {
        event.target.hidden = true;
        await wait(4500);
      }
      await fetch('/board');
      if (${slow}) {
        window.open('/news', 'SYNTHETIC_NEWS', 'popup');
        await wait(100);
      }
      if (window.open('about:blank', 'SYNTHETIC_BOARD')) document.querySelector('form').submit();
    });`,
  );
}
