import type { LoginHostChain, LoginMarkerTarget } from "@pateat/contracts";
import { codeBoxesOf } from "./code-boxes";
import {
  buttonText,
  controlName,
  fieldName,
  hasNativeButton,
  isButton,
  isRoleButton,
  isScriptButton,
  isScriptLink,
  linkText,
  modalOf,
  scriptControls,
} from "./text";
import { elementProperty } from "./form-native";
import { untiedFields } from "./untied-label";
import { passwordFormFields } from "./password-form-field";
import { signInDialogs } from "./sign-in-layer";
import { isShadowRoot } from "./node-kind";
import { closestAcross, formOf, inputsOf, queryAll, shadowRootOf, treeOf } from "./shadow";

const attributes = {
  id: "id",
  name: "name",
  "test-id": "data-testid",
  "data-test": "data-test",
} as const;
/** Every element an `accessible-name` locator may name ({@link isNamedControl}). */
export const namedControls = `button, input, a, ${scriptControls}`;

/**
 * A link's path on its document's own origin (ADR 0029): none for a script link, a link
 * to another origin, or one whose `href` is empty or only a fragment (`#top`).
 */
export function linkPath(element: Element): string | undefined {
  if (
    !(element instanceof HTMLAnchorElement) ||
    isScriptButton(element) ||
    element.origin !== element.ownerDocument.location?.origin
  )
    return undefined;
  const href = element.getAttribute("href")?.trim();
  return href === undefined || href === "" || href.startsWith("#") ? undefined : element.pathname;
}

/** The `<a href>` links of `document` whose {@link linkPath} is `path`. */
export function linksTo(document: Document, path: string): HTMLAnchorElement[] {
  return queryAll(document, "a[href]").filter(
    (link): link is HTMLAnchorElement => linkPath(link) === path,
  );
}

/**
 * The input's `autocomplete` attribute tokens, lowercased. Read from the attribute, as
 * Chromium's `autocomplete` property is empty for a token list that is not a valid
 * autofill detail, such as `off one-time-code`.
 */
export const autocompleteTokens = (input: Pick<Element, "getAttribute">) =>
  (input.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/u).filter(Boolean);

/**
 * Whether the element is rendered and not hidden by its own or an ancestor's style.
 * Content the browser skips with `content-visibility: hidden`, as inside a closed
 * `<details>` or under `hidden="until-found"`, still has a box but counts as hidden;
 * content that `content-visibility: auto` skips off screen counts as shown.
 */
export function visible(element: HTMLElement): boolean {
  const style = getComputedStyle(element);
  return (
    element.isConnected &&
    !element.hidden &&
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    element.getClientRects().length > 0 &&
    element.checkVisibility()
  );
}

/**
 * Of several elements one attribute or `autocomplete` locator names, only the
 * {@link visible} ones, as a hidden copy of a form that shares its fields' names (owner,
 * 2026-10-22, #832); without `hidden`, which a signed-in marker and the elements it needs
 * missing ask for (ADR 0029), since those count hidden elements. One element is kept as it
 * is, so a step's element the page has not shown yet is still found hidden.
 */
const shownAmong = (found: Element[], hidden: boolean) =>
  hidden || found.length < 2
    ? found
    : found.filter((element) => element instanceof HTMLElement && visible(element));

/**
 * Every element a locator names. Attribute locators compare the attribute string, so a
 * value never becomes a selector; an `autocomplete` locator matches inputs whose
 * attribute holds the token. Text locators compare {@link buttonText}: native buttons
 * first, and only when none carries the text, even hidden, links that run a script
 * ({@link isScriptLink}), so a script link never makes a native button's locator
 * ambiguous. When no native or script-link button has the text, a lookup without `links`
 * compares other `role="button"` elements ({@link isRoleButton}), such as a login form's
 * `<div>` submit, and one with `links` compares other links' {@link linkText} instead (an
 * account switch or a completion marker is often a link), so a widget elsewhere on the
 * page never stands in for a link; only an account switch that names no link is looked up
 * without `links` too (`switchFinder`). A `label` locator matches the shown fillable inputs
 * whose {@link fieldName} equals the value (ADR 0037), or an `untied` one those that
 * {@link untiedFields} names by it; a hidden input never does. An
 * `accessible-name` locator matches the shown controls, buttons, script buttons and links
 * to a fragment of their own document, whose {@link controlName} equals the value (ADR
 * 0048 amendment of 2026-10-19), never a field and never a hidden control. A
 * `password-form-text` locator matches the shown native buttons whose {@link buttonText}
 * equals the value and whose form holds a shown password input not marked `new-password`
 * ({@link signInForm}, ADR 0072 amendment of 2026-11-17), or, for a button outside every
 * form, whose innermost open dialog ({@link signInDialogs}) holds such an input outside every
 * form ({@link signInModals}, ADR 0072 amendment of 2026-12-09), never a button behind it. When an
 * attribute or `autocomplete` locator names several elements, only the visible ones count,
 * unless `hidden` asks for every one (`shownAmong`, ADR 0037). A
 * signed-in marker's `href` locator matches the links whose {@link linkPath} equals the
 * value, whatever their query or fragment (ADR 0029). Every locator looks in the
 * document and in every shadow tree in it, open or closed, so an ID or name counts once
 * for the whole page (ADR 0070); one with `within` looks only in the shadow tree of the
 * hosts it names ({@link hostScopes}). A `password-form-field` locator matches the page's one
 * password input, or the one text input of its form, while the form reads as the locator says,
 * or with `anyWords` or `hidden` whatever it says ({@link passwordFormFields}). A `code-boxes`
 * locator matches the first input of each code split into that many inputs
 * ({@link codeBoxesOf}). Callers reject anything but exactly one match rather than taking the
 * first.
 */
export function findTargets(
  document: Document,
  target: LoginMarkerTarget,
  {
    links = false,
    hidden = false,
    anyWords = false,
  }: { links?: boolean; hidden?: boolean; anyWords?: boolean } = {},
): Element[] {
  if (target.by === "href") return linksTo(document, target.value);
  if (target.by === "text") {
    const elements = queryAll(document, "button, input, a");
    const named = elements.filter((element) => buttonText(element) === target.value);
    const linkMatches = () =>
      elements.filter((element) => !isScriptLink(element) && linkText(element) === target.value);
    const native = named.filter(isButton);
    if (native.length > 0) return native;
    // Only script buttons remain; a hidden native button with the text holds them back.
    if (hasNativeButton(document, target.value)) return links ? linkMatches() : [];
    if (named.length > 0) return named;
    if (links) return linkMatches();
    return queryAll(document, scriptControls).filter(
      (element) => isRoleButton(element) && buttonText(element) === target.value,
    );
  }
  if (target.by === "password-form-name")
    return shownAmong(
      queryAll(document, "[name]").filter(
        (element) =>
          element.getAttribute("name") === target.value && signInForm(formAround(element), hidden),
      ),
      hidden,
    );
  // Shown native buttons only, as `buttonText` reads none of a hidden one.
  if (target.by === "password-form-text") {
    const named = queryAll(document, "button, input").filter(
      (element): element is HTMLButtonElement | HTMLInputElement =>
        isButton(element) && buttonText(element) === target.value,
    );
    const open = named.some((element) => formOf(element) === null) ? signInDialogs(document) : [];
    const modals = signInModals(document, open, hidden);
    return named.filter((element) => {
      const form = formOf(element);
      if (form) return signInForm(form, hidden);
      const modal = modalOf(element, open);
      return modal !== undefined && modals.has(modal);
    });
  }
  if (target.by === "password-form-field")
    return passwordFormFields(document, target, { hidden, anyWords });
  if (target.by === "code-boxes") return codeBoxesOf(document, Number(target.value));
  if (target.by === "accessible-name")
    return queryAll(document, namedControls).filter(
      (element) => controlName(element) === target.value,
    );
  if (!target.within) return findIn(document, target, hidden);
  const { within } = target;
  return shownAmong(
    hostScopes(document, within).flatMap((scope) => findIn(scope, target, true)),
    hidden,
  );
}

/** A locator that may look inside the hosts its `within` names. */
type ScopedTarget = Exclude<
  LoginMarkerTarget,
  {
    by:
      | "href"
      | "text"
      | "accessible-name"
      | "password-form-name"
      | "password-form-text"
      | "password-form-field"
      | "code-boxes";
  }
>;

/**
 * The shadow trees a locator's `within` names (ADR 0070): the shadow tree of each element
 * whose attribute equals the first host's value among the page's elements, then of each
 * that equals the next one's among those trees' elements, and so on. A host that names
 * several elements gives each one's tree, so the locator counts its element in all of
 * them and is ambiguous rather than taking the first.
 */
export function hostScopes(document: Document, within: LoginHostChain): ShadowRoot[] {
  let scopes: (Document | ShadowRoot)[] = [document];
  for (const host of within) {
    const attribute = attributes[host.by];
    scopes = scopes.flatMap((scope) =>
      queryAll(scope, `[${attribute}]`).flatMap((element) =>
        element.getAttribute(attribute) === host.value ? (shadowRootOf(element) ?? []) : [],
      ),
    );
  }
  return scopes as ShadowRoot[];
}

/** The elements an attribute, `autocomplete` or `label` locator names under `scope`. */
function findIn(scope: Document | ShadowRoot, target: ScopedTarget, hidden: boolean): Element[] {
  if (target.by === "label" && target.untied) {
    if (!isShadowRoot(scope)) return untiedFields(scope, target.value);
    const named = untiedFields(scope.ownerDocument, target.value);
    return named.filter((field) => treeOf(field) === scope);
  }
  if (target.by === "label")
    return queryAll(scope, "input").filter((input) => fieldName(input) === target.value);
  if (target.by === "autocomplete")
    return shownAmong(
      queryAll(scope, "input[autocomplete]").filter((input) =>
        autocompleteTokens(input).includes(target.value),
      ),
      hidden,
    );
  const attribute = attributes[target.by];
  return shownAmong(
    queryAll(scope, `[${attribute}]`).filter(
      (element) => element.getAttribute(attribute) === target.value,
    ),
    hidden,
  );
}

/**
 * A control's form ({@link formOf}, across its hosts), or the nearest `<form>` around
 * another element, shadow boundaries included.
 */
const formAround = (element: Element): HTMLFormElement | null =>
  element instanceof HTMLInputElement ||
  element instanceof HTMLButtonElement ||
  element instanceof HTMLSelectElement ||
  element instanceof HTMLTextAreaElement
    ? formOf(element)
    : (closestAcross(element, "form") as HTMLFormElement | null);

/**
 * The modals of `open` that hold, as the innermost around it ({@link modalOf}), a shown
 * password input outside every form not marked `new-password`, as a password re-check
 * over a settings page does (#1666): the modals a `password-form-text` locator also looks
 * in, for a button outside every form; with `hidden`, a hidden password counts too.
 */
function signInModals(
  document: Document,
  open: readonly HTMLElement[],
  hidden: boolean,
): Set<HTMLElement> {
  if (!open.length) return new Set();
  return new Set(
    queryAll<HTMLInputElement>(document, "input").flatMap((input) =>
      input.type === "password" &&
      formOf(input) === null &&
      !autocompleteTokens(input).includes("new-password") &&
      (hidden || visible(input))
        ? (modalOf(input, open) ?? [])
        : [],
    ),
  );
}

/**
 * Whether `form` holds a shown password input not marked `new-password`, the form a
 * `password-form-name` or `password-form-text` locator looks in (ADR 0072 and its
 * amendment of 2026-11-17); with `hidden`, a hidden one counts
 * too, so a signed-in marker's missing elements (ADR 0029) still see a hidden form's copy.
 */
function signInForm(form: HTMLFormElement | null, hidden: boolean): boolean {
  return (
    form !== null &&
    inputsOf(form, elementProperty(form, "ownerDocument")).some(
      (element) =>
        element.type === "password" &&
        !autocompleteTokens(element).includes("new-password") &&
        (hidden || visible(element)),
    )
  );
}
