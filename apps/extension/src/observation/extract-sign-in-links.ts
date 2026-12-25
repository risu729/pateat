import { isLoginTarget, type LoginTarget } from "@pateat/contracts";
import { MAX_SIGN_IN_LINKS } from "../login/sso-operation-wire";
import { visible } from "../page/code-submission";
import { queryAll, readingPage } from "../page/shadow";
import { isPasswordSignIn, isSignInLink } from "../page/sign-in-link";
import { linkText } from "../page/text";
import { locate, locatorIndex } from "./extract-locators";
import { observedText } from "./extract-text";
import { redactsPath } from "./path";

/**
 * The sign-in links of a page that asks for one password (`isSignInLink`), such as
 * 「JRE IDでログイン」 below JRE POINT's login form, wherever they are, in document order: a login
 * observation leaves out a link outside every form (`readLogin`), and only an SSO entry is
 * looked for among these (ADR 0085, amendment of 2026-12-25). A link that no locator names
 * alone, or whose text redaction changes, is left out.
 */
export function extractSignInLinks(
  document: Document = globalThis.document,
): { target: LoginTarget; label: string }[] {
  return readingPage(() => {
    if (!isPasswordSignIn(document)) return [];
    const index = locatorIndex(document);
    const tokens = redactsPath(document.location.pathname);
    return queryAll<HTMLElement>(document, "a[href]")
      .filter((link) => visible(link) && isSignInLink(link))
      .flatMap((link) => {
        const label = linkText(link)!;
        const target = locate(link, index, { tokens, links: true, roles: true, lasting: true });
        return target && isLoginTarget(target) && observedText(label) === label
          ? [{ target, label }]
          : [];
      })
      .slice(0, MAX_SIGN_IN_LINKS);
  });
}
