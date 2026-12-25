// The hosts a sign-in page's own terms and privacy links lead to, which name who runs the site
// (ADR 0092 amendment of 2026-12-25). Only host names leave the page: which of them count is the
// worker's answer, as nothing here reads a public suffix list.
import { linkUrl } from "./entry";
import { closestAcross, flatContains, queryAll } from "./shadow";
import { renderedText, shown } from "./text";

/** Hosts of each kind the worker's answer schema takes; a page with more names nobody. */
export const MAX_TERMS_HOSTS = 256;
/** How much of a link's text is read: the name of a page of terms is a few words. */
const textLimit = 200;

const TERMS =
  /\b(?:terms|privacy|conditions)\b|規約|プライバシー|個人情報(?:保護|の取り?扱い|取扱)/iu;
/** Links a person who is not the site may have written, as the site marks them or shows them. */
const WRITTEN_BY_USERS =
  "article, [role=article], [role=feed], [role=comment], [role=log], blockquote";
const USER_REL = /^(?:ugc|nofollow|sponsored)$/iu;
const DIALOG = "dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]";
const TYPED = "input:is(:not([type]), [type=email], [type=text], [type=tel], [type=password])";

/**
 * Where the page signs in: the last shown dialog that renders an input to type into, whose
 * links alone are then read, since the page behind it may be anyone's writing; else the
 * document.
 */
function signInScope(document: Document): Document | Element {
  const inputs = queryAll(document, TYPED).filter((input) => shown(input));
  const dialogs = queryAll(document, DIALOG).filter(
    (dialog) => shown(dialog) && inputs.some((input) => flatContains(dialog, input)),
  );
  return dialogs.at(-1) ?? document;
}

/** The hosts of the page's terms and privacy links, once each. */
export type TermsHosts = {
  /** Of https links the site itself wrote. */
  hosts: string[];
  /**
   * Of the others: links a user may have written, that are not https or that run a script (the
   * page's own host). They name nobody, but speak against an operator they do not lead to.
   */
  doubted: string[];
};

/** Reads the shown links whose own text or label is about terms or privacy. */
export function termsHosts(document: Document): TermsHosts {
  const scope = signInScope(document);
  const hosts = new Set<string>();
  const doubted = new Set<string>();
  for (const link of queryAll(document, "a[href]")) {
    if (!shown(link) || !(link instanceof HTMLAnchorElement) || !flatContains(scope, link))
      continue;
    const text = `${renderedText(link, textLimit) ?? ""} ${link.getAttribute("aria-label") ?? ""}`;
    if (!TERMS.test(text)) continue;
    const url = linkUrl(link);
    const host = url?.hostname || document.location.hostname;
    const own =
      url?.protocol === "https:" &&
      !closestAcross(link, WRITTEN_BY_USERS) &&
      !link.rel.split(/\s+/u).some((rel) => USER_REL.test(rel));
    (own ? hosts : doubted).add(host);
  }
  return hosts.size > MAX_TERMS_HOSTS || doubted.size > MAX_TERMS_HOSTS
    ? { hosts: [], doubted: [] }
    : { hosts: [...hosts], doubted: [...doubted] };
}
