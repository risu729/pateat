// A link that a sign-in page shows beside its own login form for signing in with another
// account, as JRE POINT's 「JRE IDでログイン」 (#2262): it lies outside the form, opens a new
// tab, and the page also writes about registering. The owner chose on 2026-12-25 that an
// SSO entry may be such a link, opened in the same tab (ADR 0026 and ADR 0085, amendments
// of that day).

import { visible } from "./code-submission";
import { queryAll } from "./shadow";
import { isScriptLink, linkTarget, linkText } from "./text";
import { autocompleteTokens } from "./targets";

const registers = /登録|作成|新規/u;

/**
 * Whether the page signs in to an existing account with a password: its title or an `h1` says
 * so and none of them registers, and it shows exactly one password input, not marked
 * `new-password`.
 */
export function isPasswordSignIn(document: Document): boolean {
  const names = [
    document.title,
    ...queryAll<HTMLElement>(document, "h1")
      .filter(visible)
      .map((heading) => heading.textContent ?? ""),
  ].map((name) => name.normalize("NFKC"));
  if (!names.some((name) => /ログイン/u.test(name)) || names.some((name) => registers.test(name)))
    return false;
  const passwords = queryAll<HTMLInputElement>(document, "input").filter(
    (input) => input.type === "password" && visible(input),
  );
  return passwords.length === 1 && !autocompleteTokens(passwords[0]!).includes("new-password");
}

/** Where a press of a link shows its page, as far as Pateat may open it in the same tab. */
export type LinkContext = "same-tab" | "new-tab";

/**
 * The context `link` opens in: its own tab, or a new tab that gets no handle on this page,
 * as `target="_blank"` does without `rel="opener"`. None for a named window, a download or
 * a new tab that may talk to this page.
 */
export function linkContext(link: HTMLAnchorElement): LinkContext | undefined {
  if (link.hasAttribute("download")) return undefined;
  const target = (linkTarget(link) ?? "").trim().toLowerCase();
  if (target === "" || target === "_self") return "same-tab";
  return target === "_blank" && !link.relList.contains("opener") ? "new-tab" : undefined;
}

/**
 * Whether `element` is a link whose own text ends in 「ログイン」, as 「JRE IDでログイン」, and
 * names no registration and grants nothing, that opens in this tab or in a new one (`linkContext`).
 */
export function isSignInLink(element: Element): element is HTMLAnchorElement {
  if (!(element instanceof HTMLAnchorElement) || isScriptLink(element)) return false;
  const text = linkText(element)?.normalize("NFKC");
  return (
    text !== undefined &&
    /ログイン$/u.test(text) &&
    !registers.test(text) &&
    !/同意|許可|承認|承諾|合意|共有|権限/u.test(text) &&
    linkContext(element) !== undefined
  );
}
