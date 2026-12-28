// The content script's side of a site's sign-in entry (ADR 0031): what the page's links
// name, whether a link may be pressed, and whether the page after the press is a sign-up
// form. Which hosts are on the page's site is the worker's answer; nothing here reads a
// public suffix list.
import type { LoginTarget } from "@pateat/contracts";
import { namedHosts } from "../login/entry";
import { visible } from "./code-submission";
import { autocompleteTokens, findTargets } from "./targets";
import { closestAcross, formOf, queryAll } from "./shadow";
import {
  collapseText,
  isButton,
  isScriptButton,
  isScriptLink,
  opensHere,
  renderedText,
  shown,
} from "./text";

/** Hosts the worker is asked about at most; a link to any other counts as off-site. */
export const MAX_ENTRY_HOSTS = 256;
const textLimit = 480;

/** The link's parsed `href`, or nothing for a link whose `href` does not parse. */
export function linkUrl(link: HTMLAnchorElement): URL | undefined {
  return URL.parse(link.href) ?? undefined;
}

/**
 * The hosts the page's URL and its links name: each navigating `<a href>` link's host and
 * the hosts its query values and the page's name, at most {@link MAX_ENTRY_HOSTS}.
 */
export function entryHosts(document: Document): string[] {
  const links = queryAll(document, "a[href]").flatMap((link) => {
    const url = link instanceof HTMLAnchorElement && !isScriptLink(link) && linkUrl(link);
    return url ? [url] : [];
  });
  return namedHosts(new URL(document.location.href), links, MAX_ENTRY_HOSTS);
}

/**
 * Text a control renders itself, collapsed: an image's `alt` does not count, so a link
 * that shows only an icon has none (ADR 0031).
 */
export function renderedControlText(element: HTMLElement): string | undefined {
  const raw =
    element instanceof HTMLInputElement
      ? element.type === "image"
        ? ""
        : element.value
      : (renderedText(element, textLimit) ?? "");
  const text = collapseText(raw);
  return text || undefined;
}

/** Why an element may not be pressed as a site's sign-in entry, before its `href` is read. */
export type EntryElementRefusal =
  | "not-link"
  | "script-link"
  | "hidden"
  | "no-text"
  | "new-window"
  | "download";

/**
 * Whether an element covers some area: its own box, or else the union of its descendants'
 * boxes, since a link whose only child floats or is positioned absolutely has an empty
 * box of its own in Chromium while the child shows and takes the click.
 */
function hasBox(element: Element): boolean {
  const own = element.getBoundingClientRect();
  if (own.width > 0 && own.height > 0) return true;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const child of queryAll(element, "*"))
    for (const rect of child.getClientRects()) {
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    }
  return right - left > 0 && bottom - top > 0;
}

/**
 * Whether an element may be pressed as an entry, apart from where its `href` leads: only a
 * shown `<a href>` link that follows its `href` (never a button or a script link) with a
 * box of some size and rendered text, that opens in the same tab (no `target` of its own
 * or from the document's `<base target>`, other than `_self`) and downloads nothing, so a
 * press never opens a tab or window or saves a file.
 */
export function entryElementRefusal(element: Element): EntryElementRefusal | undefined {
  if (!(element instanceof HTMLAnchorElement) || !element.hasAttribute("href")) return "not-link";
  // Read before `isScriptLink`, whose guard narrows a link that is not one to `never`.
  const here = opensHere(element);
  const download = element.hasAttribute("download");
  const boxed = hasBox(element);
  if (isScriptLink(element)) return "script-link";
  if (!shown(element) || !visible(element) || !boxed) return "hidden";
  if (!renderedControlText(element)) return "no-text";
  if (!here) return "new-window";
  if (download) return "download";
  return undefined;
}

/**
 * Whether an element is a button for a sign-in entry: a native one, or a control only
 * scripts make clickable, as the observation describes both. It names no destination.
 */
const isEntryButton = (element: Element): boolean => isButton(element) || isScriptButton(element);

/** Where a link leads, as the browser resolved it; nothing for a button. */
export const entryHref = (element: Element): string | undefined =>
  element instanceof HTMLAnchorElement && !isScriptButton(element) ? element.href : undefined;

/** Why a link or button may not be pressed as a site's sign-in entry. */
export type EntryRefusal = EntryElementRefusal | "submits" | "disabled";

/** Whether a script link's `href` resolves to a web page other than the document's. */
function leavesPage(link: HTMLAnchorElement): boolean {
  const url = linkUrl(link);
  if (!link.hasAttribute("href") || !url || !/^https?:$/u.test(url.protocol)) return false;
  const page = new URL(link.ownerDocument.location.href);
  url.hash = "";
  page.hash = "";
  return url.href !== page.href;
}

/**
 * Whether a link ({@link entryElementRefusal}) or a button may be pressed as an entry (ADR
 * 0031, amended 2026-12-25): a button must be outside every link, enabled and shown with a
 * box and rendered text, and must not submit or reset a form, whose data the press would
 * send. Where a button leads cannot be read, so only the page after the press tells.
 */
export function entryRefusal(element: Element): EntryRefusal | undefined {
  if (!isEntryButton(element)) return entryElementRefusal(element);
  if (isButton(element)) {
    // The click would follow the link around it, whose `href` nobody checked.
    if (closestAcross(element, "a[href]")) return "not-link";
    // In a shadow tree, the form around its host: a component submits it by script.
    if (formOf(element) && element.type !== "button") return "submits";
  } else {
    // A script control in a form mostly submits it, as `javascript:document.f.submit()`.
    if (closestAcross(element, "form")) return "submits";
    // An `href="#"` that a `<base href>` resolves to another page leads there.
    if (element instanceof HTMLAnchorElement && leavesPage(element)) return "script-link";
  }
  if (element.matches(":disabled") || closestAcross(element, "[aria-disabled='true' i]"))
    return "disabled";
  if (!shown(element) || !visible(element) || !hasBox(element)) return "hidden";
  if (!renderedControlText(element)) return "no-text";
  if (element instanceof HTMLAnchorElement) {
    if (!opensHere(element)) return "new-window";
    if (element.hasAttribute("download")) return "download";
  }
  return undefined;
}

const packed = (text: string | null): string => (text ?? "").replace(/\s+/gu, "");

/**
 * Whether what the target names is in the page though the target finds no single control that
 * shows, as a header's button that an open dialog hid from assistive technology. Words are
 * compared without spaces, since a hidden control tells none of its line breaks.
 */
export const entryInPage = (document: Document, target: LoginTarget): boolean =>
  target.by === "text"
    ? queryAll(document, "button, input, a, [role=button]").some(
        (element) =>
          packed(element.textContent).includes(packed(target.value)) ||
          packed(element.getAttribute("aria-label")) === packed(target.value) ||
          (element instanceof HTMLInputElement && packed(element.value) === packed(target.value)),
      )
    : findTargets(document, target, { hidden: true }).length > 0;

/**
 * A sign-up form on the page after the press (ADR 0031): a shown `new-password` input
 * beside a second shown password input in the same form, or two or more shown password
 * inputs in one form. Inputs outside any form count as one form.
 */
export function showsSignUp(document: Document): boolean {
  const inputs = queryAll<HTMLInputElement>(document, "input").filter(visible);
  const forms = new Set(inputs.map(formOf));
  return [...forms].some((form) => {
    const own = inputs.filter((input) => formOf(input) === form);
    const passwords = own.filter((input) => input.type === "password");
    const fresh = own.filter((input) => autocompleteTokens(input).includes("new-password"));
    return (
      passwords.length >= 2 ||
      fresh.some((input) => passwords.some((password) => password !== input))
    );
  });
}
