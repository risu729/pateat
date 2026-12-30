import { visible } from "./code-submission";
import { queryAll } from "./shadow";

// A page that is only a robot check (ADR 0029 amendment of 2026-12-30): Cloudflare answers a
// request for the site's page with its own challenge page at the same URL, runs its check
// there, and loads the site's page once the check passed.

/**
 * The options Cloudflare's challenge page sets inline before it loads its check. Neither a
 * site's own Turnstile widget nor the script Cloudflare adds to ordinary pages ("JavaScript
 * detections", `__CF$cv$params`) sets them in the page.
 */
const challengeOptions = /\b_cf_chl_opt\s*=(?!=)/u;
/** The script of that page's check; an ordinary page's one is under `…/scripts/jsd/`. */
const challengeScript = /^\/cdn-cgi\/challenge-platform\/(?:[^?#]+\/)?orchestrate\//u;

/** Input types that ask for nothing typed; the check may show a button or box of its own. */
const untyped = new Set(["hidden", "checkbox", "radio", "submit", "button", "reset", "image"]);

/**
 * Whether the page is only a robot check that stands in for the site's page: Cloudflare's
 * challenge page, told by its own scripts and not by its words, that shows nothing to type or
 * pick in. A page of the site with a CAPTCHA in its form is none.
 */
export function robotCheckPage(document: Document): boolean {
  const challenged = [...document.scripts].some((script) =>
    script.src
      ? challengeScript.test(URL.parse(script.src)?.pathname ?? "")
      : challengeOptions.test(script.textContent),
  );
  return (
    challenged &&
    !queryAll<HTMLElement>(document, "input, select, textarea").some(
      (control) =>
        !(control instanceof HTMLInputElement && untyped.has(control.type)) && visible(control),
    )
  );
}
