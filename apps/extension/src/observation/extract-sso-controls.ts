import { MAX_HINTS, MAX_SSO_CONTROLS, type SsoControls } from "../login/sso-operation-wire";
import { queryAll, readingPage } from "../page/shadow";
import { visible } from "../page/code-submission";
import { buttonText, controlName, isButton, isScriptButton, linkText } from "../page/text";

const NAME_LENGTH = 128;
/** How a control without a text or name of its own, as one shown as a picture, is named inside. */
const hintsOf = (element: Element) =>
  [
    ...["id", "name", "data-testid", "data-test", "title"].map((name) =>
      element.getAttribute(name),
    ),
    ...queryAll(element, "img[alt],svg[aria-label],[title]").flatMap((image) => [
      image.getAttribute("alt"),
      image.getAttribute("aria-label"),
      image.getAttribute("title"),
    ]),
    ...queryAll(element, "svg title").map((title) => title.textContent),
    ...element.classList,
  ]
    .flatMap((words) => words?.trim().slice(0, NAME_LENGTH) || [])
    .slice(0, MAX_HINTS);

/**
 * Every button and link the page shows, wherever it is, with the names it goes by: a login
 * observation leaves out what lies away from the login form, so it cannot say that a page
 * lacks a way to sign in (ADR 0085, second amendment of 2026-12-25). The names stay on the
 * device. `complete` is false when the page shows more than `MAX_SSO_CONTROLS`.
 */
export function extractSsoControls(document: Document = globalThis.document): SsoControls {
  return readingPage(() => {
    const shown: HTMLElement[] = [];
    for (const element of queryAll<HTMLElement>(document, "a,button,input,[role],[tabindex]")) {
      if (
        (element.matches("a[href]") || isButton(element) || isScriptButton(element)) &&
        visible(element)
      )
        shown.push(element);
      if (shown.length > MAX_SSO_CONTROLS) break;
    }
    return {
      ok: true,
      complete: shown.length <= MAX_SSO_CONTROLS,
      controls: shown.slice(0, MAX_SSO_CONTROLS).map((element) => {
        const text = buttonText(element) ?? linkText(element);
        const named = controlName(element) ?? element.getAttribute("aria-label")?.trim();
        const label = (text ?? named)?.slice(0, NAME_LENGTH);
        const hints = label ? [] : hintsOf(element);
        return {
          role:
            element.matches("a[href]") && !isScriptButton(element)
              ? ("link" as const)
              : ("button" as const),
          ...(label ? { label } : {}),
          ...(named && named !== label ? { name: named.slice(0, NAME_LENGTH) } : {}),
          ...(hints.length ? { hints } : {}),
        };
      }),
    };
  });
}
