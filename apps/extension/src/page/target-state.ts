import {
  isLoginTarget,
  isStepTarget,
  namesCodeInput,
  namesOtherValue,
  namesPasskey,
  namesPasswordChoice,
  namesPasswordControl,
  namesStepOnly,
  type LoginMarkerTarget,
} from "@pateat/contracts";
import { boxInput, codeInput } from "../login/inputs";
import type { TargetCheck, TargetRequirement, TargetState } from "../login/wire";
import { presence, presenceMiss } from "../observation/extract";
import { authenticatorChoice } from "./authenticator-choice";
import { codeDestination } from "./code-destination";
import { ownCodeDestination, saysCodeSentAlready } from "./own-code-destination";
import { emailCodeChoice } from "./email-code-choice";
import { codeFieldSource, codeRefused } from "./code-source";
import { fillWrote } from "./fill-edits";
import { takesCharacters } from "./keypad";
import { isClickLayer, showsStep } from "./overlaid-control";
import { ownLabel } from "../observation/extract-labels";
import { headsPasskeyButton } from "../observation/extract-passkey";
import { visible } from "./code-submission";
import { characterMember } from "./chosen-characters";
import { coveredByPanel } from "./sign-in-layer";
import { autocompleteTokens, findTargets } from "./targets";
import { closestAcross, flatContains, queryAll } from "./shadow";
import { dialogOf, openModals, shown as rendered } from "./text";
import {
  controlContent,
  controlName,
  controlText,
  isButton,
  isFragmentButton,
  isScriptButton,
} from "./text";

/** An input of a kind Pateat fills, whether or not it is shown or can be written now. */
export function textInput(element: Element | undefined): element is HTMLInputElement {
  return (
    element instanceof HTMLInputElement &&
    !["hidden", "file", "submit", "button", "image", "reset", "checkbox", "radio"].includes(
      element.type,
    )
  );
}
/**
 * An input of a kind Pateat fills that is no one-time code's ({@link codeMarked}): a code
 * input is a handler's field (ADR 0027), never a route's sign-in field, even when the locator
 * that named the identifier input finds it alone after the page swapped its view in place, as
 * JetBrains Account's code input shares the email input's `data-test` (issue #1413).
 */
function signInInput(element: Element | undefined): element is HTMLInputElement {
  return textInput(element) && !codeMarked(element);
}
/**
 * An input marked `autocomplete="one-time-code"` (issue #1413), or, without `autocomplete`,
 * one whose own label or placeholder names a one-time code (`namesCodeInput`), as Visit Japan
 * Web's 「認証コード」 input, which has the ID of its email input (ADR 0029 amendment of
 * 2026-12-25). It never takes the account's username or password.
 */
export function codeMarked(element: Element | undefined): boolean {
  if (!(element instanceof HTMLInputElement)) return false;
  const tokens = autocompleteTokens(element);
  if (tokens.includes("one-time-code")) return true;
  return (
    ["text", "tel", "number"].includes(element.type) &&
    tokens.every((token) => token === "off") &&
    namesCodeInput([ownLabel(element), element.placeholder])
  );
}
/**
 * Whether an input takes a one-time code by its own words, marks or length. One known only by its
 * length is none where its label or placeholder names another value, as "ZIP code" does.
 */
export const takesCode = (element: Element): element is HTMLInputElement =>
  element instanceof HTMLInputElement &&
  (codeMarked(element) ||
    ((codeInput(element) || boxInput(element)) &&
      ![ownLabel(element), element.placeholder].some((text) => text && namesOtherValue(text))));
/**
 * Whether a panel that asks for a one-time code is drawn over `element`: what a click at its
 * centre lands on lies in a part of the page that does not hold `element` and shows a writable
 * code input ({@link takesCode}). Lenovo ID keeps
 * its password form rendered and lays such a panel over it (ADR 0029 amendment of 2026-12-31).
 */
export function behindCodePanel(element: Element): boolean {
  return coveredByPanel(element, (panel) =>
    queryAll<HTMLInputElement>(panel, "input").some(
      (input) => takesCode(input) && countsAsCode(input),
    ),
  );
}
/**
 * What S3 asks of a code's input besides its kind (`shownCodeInputs`): one S3 does not count must
 * not hide the sign-in form, or a page with neither would read as signed in.
 */
const countsAsCode = (input: HTMLInputElement) =>
  writable(input) && (input.maxLength !== 0 || input.type === "number") && !characterMember(input);
/**
 * A shown input of a kind Pateat fills that is not disabled, nor read-only but for one entered
 * on the page's software keyboard (`takesCharacters`, ADR 0067).
 * `:disabled` includes a disabled fieldset, with the browser's first-legend exception.
 */
export function writable(element: Element | undefined): element is HTMLInputElement {
  return (
    textInput(element) &&
    visible(element) &&
    !element.matches(":disabled") &&
    takesCharacters(element)
  );
}
/**
 * A shown single-choice select that is not disabled, nor inside a disabled fieldset: the
 * only select Pateat sets, for a split birth date's or card expiry date's part (ADR 0061).
 */
export function choosable(element: Element | undefined): element is HTMLSelectElement {
  return (
    element instanceof HTMLSelectElement &&
    !element.multiple &&
    visible(element) &&
    !element.matches(":disabled")
  );
}
/** A writable input or a choosable select, as a `detail` handler's fill takes. */
export function settable(element: Element | undefined): boolean {
  return writable(element) || choosable(element);
}
/**
 * Whether the one element `target` matches can never become what a fill's `require`
 * (`writable` or `settable`) asks for, whatever the page does next: it is no input of a
 * kind Pateat fills, nor a select for `settable`, as the "Create an account" link that a
 * per-load Ember ID a recipe learned names on another load (#1847). A disabled, read-only
 * or not yet shown input may still become writable, so it is not one.
 */
export function otherKind(
  document: Document,
  target: LoginMarkerTarget,
  require: TargetRequirement | undefined,
): boolean {
  if (require !== "writable" && require !== "settable") return false;
  const found = findTargets(document, target);
  if (found.length !== 1) return false;
  const [element] = found;
  return !textInput(element) && !(require === "settable" && element instanceof HTMLSelectElement);
}
/**
 * A shown enabled input of a kind Pateat fills, read-only or not: a field entered on the
 * page's software keyboard (ADR 0067), which pages keep read-only.
 */
export function keyable(element: Element | undefined): element is HTMLInputElement {
  return textInput(element) && visible(element) && !element.matches(":disabled");
}
/** A control the page keeps disabled, natively or by `aria-disabled`. */
export function disabledControl(element: Element | undefined): element is HTMLElement {
  return (
    element instanceof HTMLElement &&
    (element.matches(":disabled") || element.getAttribute("aria-disabled") === "true")
  );
}
/**
 * A {@link clickable} element a route step's click may press: a click layer only while it
 * shows the step's `shows`, and anything else only for a step without it (ADR 0090).
 */
export function pressable(
  element: Element | undefined,
  { fragment, shows }: { fragment: boolean; shows: string | undefined },
): element is HTMLElement {
  return clickable(element, { fragment }) && showsStep(element, shows);
}
/**
 * A shown enabled button, or a shown script button or click layer (ADR 0090, which the
 * executor presses only while it shows its step's text) that is not `aria-disabled`, neither
 * `inert` nor inside an `inert` element, which takes no click until the page lifts it, as
 * a submit control kept inert until its fields are filled (#853); with
 * `fragment`, which a target named by its accessible name sets, also such a link to a
 * fragment of its own document ({@link isFragmentButton}, ADR 0048 amendment of
 * 2026-10-19).
 */
export function clickable(
  element: Element | undefined,
  { fragment = false }: { fragment?: boolean } = {},
): element is HTMLElement {
  if (element === undefined || closestAcross(element, "[inert]")) return false;
  if (isButton(element)) return visible(element) && !element.matches(":disabled");
  return (
    element instanceof HTMLElement &&
    (isScriptButton(element) || isClickLayer(element) || (fragment && isFragmentButton(element))) &&
    visible(element) &&
    element.getAttribute("aria-disabled") !== "true"
  );
}
/**
 * A {@link clickable} button that the page does not mark as disabled or at work: a native one may
 * say so by `aria-disabled` or `aria-busy` alone (ADR 0036 amendment of 2027-01-02).
 */
export const idleButton = (
  element: Element | undefined,
  options: { fragment?: boolean } = {},
): element is HTMLElement =>
  clickable(element, options) &&
  !disabledControl(element) &&
  !closestAcross(element, '[aria-busy="true"]');
/**
 * A shown control that names the password as the way to confirm the sign-in (ADR 0048):
 * a button or a script button, or with `fragment` as {@link clickable} takes it a link to a
 * fragment of its own document, whose accessible name and all the text it holds
 * ({@link controlContent}, hidden text too) pass `namesPasswordControl` (its 2026-10-19
 * amendment), so a text too long to read in full refuses it. Without an accessible name,
 * its visible text must name the password itself (`namesPasswordChoice`).
 */
export function passwordChoice(
  element: Element | undefined,
  { fragment = false }: { fragment?: boolean } = {},
): boolean {
  if (
    !(element instanceof HTMLElement) ||
    !visible(element) ||
    !(isButton(element) || isScriptButton(element) || (fragment && isFragmentButton(element)))
  )
    return false;
  const name = controlName(element);
  if (name !== undefined) return namesPasswordControl(name, controlContent(element));
  const text = controlText(element);
  return text !== undefined && namesPasswordChoice(text);
}
/**
 * Whether `element` sits in a closed dialog: its nearest dialog container in the flat tree
 * ({@link dialogOf}) is not shown or is marked `aria-modal="false"`, as ANA's sign-in
 * dialog once the page closed it (ADR 0029 amendments of 2026-12-09 and 2026-12-10,
 * #1674). An element outside every dialog is not.
 */
function inClosedDialog(element: Element): boolean {
  const dialog = dialogOf(element);
  return (
    dialog !== undefined &&
    (!rendered(dialog) ||
      Element.prototype.getAttribute.call(dialog, "aria-modal")?.trim().toLowerCase() === "false")
  );
}
/**
 * Whether `element` sits in a closed dialog ({@link inClosedDialog}) while another modal
 * dialog is open: an open modal dialog ({@link openModals}) that does not hold it in the
 * flat tree shows. The page asks the person something in front of the sign-in dialog it
 * closed, as ANA's confirmation of the sign-in does (ADR 0029 amendment of 2026-12-09,
 * #1674), so it is asked to report once that modal closes (amendment of 2026-12-10). A
 * form hidden outside a dialog, as one a page hides after a failure while a consent dialog
 * stays open, is not.
 */
function closedBehindModal(element: Element): boolean {
  return (
    inClosedDialog(element) &&
    openModals(element.ownerDocument).some((modal) => !flatContains(modal, element))
  );
}
/** What a code's destination page misses for its control, or `ok` ({@link codeDestination}). */
function destinationCheck(document: Document, target: LoginMarkerTarget): TargetCheck {
  if (!isStepTarget(target)) return "unusable";
  const page = codeDestination(document, target);
  return page === undefined ? "not-clickable" : "miss" in page ? page.miss : "ok";
}
/** The same for a page that takes the code itself ({@link ownCodeDestination}). */
function ownDestinationCheck(document: Document, target: LoginMarkerTarget): TargetCheck {
  if (!isStepTarget(target)) return "unusable";
  const page = ownCodeDestination(document, target);
  return page === undefined ? "not-clickable" : "miss" in page ? page.miss : "ok";
}
/** Whether a target must be the button of a mailed code, by either rule. */
const takesMailedCode = (require: TargetRequirement | undefined) =>
  require === "email-code-choice" || require === "email-code-choice-strict";
/** The same for the button of a mailed code ({@link emailCodeChoice}). */
function emailChoiceCheck(
  document: Document,
  target: LoginMarkerTarget,
  require: TargetRequirement | undefined,
): TargetCheck {
  const page = emailCodeChoice(document, target, {
    strict: require === "email-code-choice-strict",
  });
  return page === undefined ? "unusable" : "miss" in page ? page.miss : "ok";
}
/** What a field about to be filled must be. */
const filling: ReadonlySet<TargetRequirement | undefined> = new Set([
  "writable",
  "described-writable",
  "settable",
] as const);
/**
 * The elements a target names for `require`: a code destination's control may be a link. A
 * field located by its sign-in form needs the form's words only to be filled. Any other check
 * asks whether the form is still there, and a failed sign-in adds a message beside the field
 * or renames the button, so it takes whatever the form says; one that counts an input shown
 * or not (`input`, `input-unless-…`) takes hidden ones too.
 */
const lookedUp = (
  document: Document,
  target: LoginMarkerTarget,
  require: TargetRequirement | undefined,
  options: { links?: boolean; hidden?: boolean },
) =>
  findTargets(document, target, {
    ...options,
    ...(require === "code-destination" || require === "shown-control" ? { links: true } : {}),
    ...(target.by === "password-form-field" && !filling.has(require)
      ? { anyWords: true, hidden: options.hidden === true || require?.startsWith("input") === true }
      : {}),
  });
/** Whether a target names its element by its accessible name, which a fragment link may be. */
const byName = (target: LoginMarkerTarget) => target.by === "accessible-name";
/** The input types one does not type text into. */
export const untyped: ReadonlySet<string> = new Set([
  "checkbox",
  "radio",
  "range",
  "color",
  "file",
  "submit",
  "button",
  "reset",
  "image",
  "hidden",
]);
/**
 * Whether the page shows a visible input to type text in other than `own`, password and
 * code inputs included, or a visible textarea, either writable now.
 */
export function typesText(own: readonly HTMLInputElement[] = []): boolean {
  const shown = (element: HTMLElement) => presence(element) === "visible";
  return (
    queryAll<HTMLInputElement>(document, "input").some(
      (input) =>
        !own.includes(input) && !untyped.has(input.type) && writable(input) && shown(input),
    ) ||
    queryAll<HTMLTextAreaElement>(document, "textarea").some(
      (area) => !area.readOnly && !area.matches(":disabled") && shown(area),
    )
  );
}

/** A field of the page's own search, which no step of a sign-in fills. */
const searches = (input: HTMLInputElement) =>
  input.type === "search" || input.closest("search, [role=search], [role=searchbox]") !== null;

/** A field that only shows a value already known, as JAL's passkey page shows the account. */
const showsValue = (field: HTMLInputElement) =>
  field.type !== "password" && field.value !== "" && !writable(field);

/**
 * Whether the page shows a field to type text in, one not writable yet too: neither its
 * search nor a field that only shows a value.
 */
const showsField = () =>
  queryAll<HTMLInputElement | HTMLTextAreaElement>(document, "input, textarea").some(
    (field) =>
      !(field instanceof HTMLInputElement && (untyped.has(field.type) || searches(field))) &&
      !(field instanceof HTMLInputElement && showsValue(field)) &&
      presence(field) === "visible",
  );

/**
 * Whether a recipe's passkey button may be pressed beside what the page shows (ADR 0036
 * amendment of 2026-12-25): it shows, and it is not a bare step button, as "Continue",
 * beside a field to type in. A button learned under a heading that names a passkey (ADR
 * 0049), as "ログイン" under JAL's 「パスキーで会員ログイン」, also submits the number and
 * password pages of the same path.
 */
function passkeyControl(element: Element | undefined, target: LoginMarkerTarget): boolean {
  if (!(element instanceof HTMLElement) || !visible(element)) return false;
  const named = isLoginTarget(target) && namesPasskey({ label: controlName(element), target });
  return named || !namesStepOnly(controlText(element) ?? "") || !showsField();
}

/**
 * One target's state in `document`: `unique` when it matches one element that is what
 * `require` asks for (a shown writable input, a shown enabled button, any shown element, an
 * input of a kind Pateat fills other than a code input, or such an input shown and not behind
 * a panel that asks for a code, {@link behindCodePanel}; with
 * `described-writable` or `described-clickable`, a writable input or a clickable button
 * that is also visible as the page's description reads it; with `password-choice`, a shown
 * control that names the password choice, {@link passwordChoice}, ADR 0048; with
 * `input-unless-modal`, such an input shown or not, unless it is not shown and sits in a
 * closed dialog while another modal dialog is open ({@link closedBehindModal}); with
 * `input-unless-closed-dialog`, such an input shown or not, unless it is not shown and
 * sits in a closed dialog ({@link inClosedDialog}), as the judge gate reads a page with no
 * sign (ADR 0029 amendment of 2026-12-10); with
 * `totp-code`, a writable input whose page does not say its code was sent,
 * {@link codeFieldSource}, ADR 0027 amendment of 2026-11-17; with `watched-totp-code`, an
 * empty writable input whose page names an authenticator app, same amendment; with
 * `next-app-code`, one whose page also says of no code that it was refused ({@link codeRefused}),
 * ADR 0027 amendment of 2026-12-25; with `next-code`, an empty writable input whose page says
 * neither that its code was sent nor that one was refused, its amendment of 2026-12-27; with
 * `sent-code`, an empty writable input whose page says its code was sent, ADR 0092; with
 * `chosen-code`, one whose page names no authenticator app; with `code-destination`, the
 * control of a page that asks where to send a code and offers one address or number,
 * {@link codeDestination}, ADR 0092 amendment of 2026-12-24; with `own-code-destination`, the
 * button of a page that takes the code itself and sends it only then,
 * {@link ownCodeDestination}, and with `stated-code`, a `chosen-code` input whose page says it
 * sent the code, both of its amendment of 2026-12-25; with `shown-control`, any shown
 * element, a link too; with `passkey-button`, a shown one but a bare step button beside a
 * field to type in, {@link passkeyControl}, ADR 0036 amendment of 2026-12-25; with
 * `passkey-heading-button`, the step button of a page whose heading names the passkey sign-in,
 * {@link headsPasskeyButton}, ADR 0049 amendment of 2026-12-26; with `idle-button`, a clickable
 * button the page does not say is at work, {@link idleButton}; with `filled`,
 * a shown input that holds what Pateat wrote there, {@link fillWrote}, ADR 0041 amendment of
 * 2026-12-25);
 * without it, or with `present`, any one element counts. A target named by its accessible name may
 * be a link to a fragment of its own document, which counts as clickable. `links` and
 * `hidden` are {@link findTargets}'s options.
 */
export function targetState(
  document: Document,
  target: LoginMarkerTarget,
  require?: TargetRequirement,
  options: { links?: boolean; hidden?: boolean } = {},
): TargetState {
  const found = lookedUp(document, target, require, options);
  if (found.length !== 1) return found.length === 0 ? "missing" : "ambiguous";
  const [element] = found;
  const shown = element instanceof HTMLElement && visible(element);
  // Not hidden from assistive technology, transparent (unless fading in), tiny, moved
  // before the page's start or cut off by an element of no size around it, as a password
  // input an email form keeps for the browser.
  const described = () => element instanceof HTMLElement && presence(element) === "visible";
  const fragment = byName(target);
  return (require === "writable" && !writable(element)) ||
    (require === "settable" && !settable(element)) ||
    (require === "clickable" && !clickable(element, { fragment })) ||
    (require === "idle-button" && !idleButton(element, { fragment })) ||
    (require === "described-writable" && !(writable(element) && described())) ||
    (require === "described-clickable" && !(clickable(element, { fragment }) && described())) ||
    (require === "shown" && !shown) ||
    (require === "input" && !signInInput(element)) ||
    (require === "shown-input" && !(signInInput(element) && shown && !behindCodePanel(element))) ||
    (require === "input-unless-modal" &&
      !(signInInput(element) && (shown || !closedBehindModal(element)))) ||
    (require === "input-unless-closed-dialog" &&
      !(signInInput(element) && (shown || !inClosedDialog(element)))) ||
    (require === "password-choice" && !passwordChoice(element, { fragment })) ||
    (require === "authenticator-choice" && !authenticatorChoice(element)) ||
    (takesMailedCode(require) && emailChoiceCheck(document, target, require) !== "ok") ||
    (require === "passkey-button" && !passkeyControl(element, target)) ||
    (require === "passkey-heading-button" && !headsPasskeyButton(document, element!)) ||
    (require === "totp-code" && !(writable(element) && codeFieldSource(element) !== "sent")) ||
    ((require === "watched-totp-code" || require === "next-app-code") &&
      !(
        writable(element) &&
        element.value === "" &&
        codeFieldSource(element) === "authenticator" &&
        !(require === "next-app-code" && codeRefused(element))
      )) ||
    (require === "next-code" &&
      !(
        writable(element) &&
        element.value === "" &&
        codeFieldSource(element) !== "sent" &&
        !codeRefused(element)
      )) ||
    (require === "sent-code" &&
      !(writable(element) && element.value === "" && codeFieldSource(element) === "sent")) ||
    ((require === "chosen-code" || require === "stated-code") &&
      !(
        writable(element) &&
        element.value === "" &&
        codeFieldSource(element) !== "authenticator" &&
        !(require === "stated-code" && !saysCodeSentAlready(document))
      )) ||
    (require === "shown-control" && !shown) ||
    (require === "filled" && !(shown && fillWrote(window, element))) ||
    (require === "code-destination" && destinationCheck(document, target) !== "ok") ||
    (require === "own-code-destination" && ownDestinationCheck(document, target) !== "ok")
    ? "unusable"
    : "unique";
}
/**
 * The check that decided {@link targetState} for one target, for the log only (ADR 0019):
 * `ok` when it is `unique`, `missing`, `matches-N` for several elements (9 standing for 9
 * or more), or why the one element is `unusable`: for an input or button requirement, an
 * element the content script's visibility check does not see, under a `hidden` attribute
 * (`hidden-attr`) or not rendered otherwise (`not-rendered`), then one it sees that is
 * disabled, read-only or no such control (`not-writable`, `not-clickable`); then, for a
 * `described-…` requirement, the first reason the page's description does not see it
 * ({@link presenceMiss}); for `totp-code`, a writable input whose page says its code was
 * sent (`code-sent`); for `watched-totp-code` and `next-app-code`, one whose page says so, one whose page
 * names no authenticator app (`code-unnamed`) or one that holds a value (`code-typed`), and for
 * the latter one whose page says a code was refused (`code-refused`); for `next-code`, a value
 * first, then that refusal, then a page that says its code was sent; for
 * `sent-code`, one whose page does not say its code was sent (`code-not-sent`) or that holds
 * a value (`code-typed`), and for `chosen-code` one whose page names an authenticator app or
 * that holds a value; for `code-destination`, why the page is not one whose code Pateat sends
 * (`code-task`, `code-beside`, `code-destinations`), and so for `email-code-choice`, whose button
 * is not chosen, and for `own-code-destination`, also
 * when it sent one (`code-sent`) or its input holds a value (`code-typed`). Never any text or
 * value of the page.
 */
export function targetCheck(
  document: Document,
  target: LoginMarkerTarget,
  require?: TargetRequirement,
  options: { links?: boolean; hidden?: boolean } = {},
): TargetCheck {
  const found = lookedUp(document, target, require, options);
  if (found.length === 0) return "missing";
  if (found.length > 1) return `matches-${Math.min(found.length, 9)}` as TargetCheck;
  if (targetState(document, target, require, options) === "unique") return "ok";
  const [element] = found;
  const fragment = byName(target);
  const writing =
    require === "writable" ||
    require === "described-writable" ||
    require === "settable" ||
    require === "totp-code" ||
    require === "watched-totp-code" ||
    require === "next-app-code" ||
    require === "next-code" ||
    require === "sent-code" ||
    require === "chosen-code" ||
    require === "stated-code";
  const clicking =
    require === "clickable" || require === "idle-button" || require === "described-clickable";
  if (require === "code-destination" && element instanceof HTMLElement && visible(element))
    return destinationCheck(document, target);
  if (require === "own-code-destination" && element instanceof HTMLElement && visible(element))
    return ownDestinationCheck(document, target);
  if (takesMailedCode(require) && element instanceof HTMLElement && visible(element))
    return emailChoiceCheck(document, target, require);
  // The input and button tests require the content script's visibility first: an element
  // it does not see is named by why, apart from one that shows but takes no input.
  if ((writing || clicking) && element instanceof HTMLElement && !visible(element))
    return closestAcross(element, "[hidden]") ? "hidden-attr" : "not-rendered";
  if (writing && !(require === "settable" ? settable(element) : writable(element)))
    return "not-writable";
  if (clicking && !clickable(element, { fragment })) return "not-clickable";
  if (require === "totp-code") return "code-sent";
  if (
    (require === "watched-totp-code" || require === "next-app-code") &&
    element instanceof HTMLInputElement
  ) {
    const source = codeFieldSource(element);
    if (source !== "authenticator") return source === "sent" ? "code-sent" : "code-unnamed";
    if (element.value !== "") return "code-typed";
    return require === "next-app-code" && codeRefused(element) ? "code-refused" : "unusable";
  }
  if (require === "next-code" && element instanceof HTMLInputElement) {
    if (element.value !== "") return "code-typed";
    return codeRefused(element) ? "code-refused" : "code-sent";
  }
  if (require === "sent-code" && element instanceof HTMLInputElement)
    return codeFieldSource(element) === "sent" ? "code-typed" : "code-not-sent";
  if (require === "chosen-code" && element instanceof HTMLInputElement)
    return codeFieldSource(element) === "authenticator" ? "code-not-sent" : "code-typed";
  if (require === "stated-code" && element instanceof HTMLInputElement)
    return element.value === "" ? "code-not-sent" : "code-typed";
  if (
    (require === "described-writable" || require === "described-clickable") &&
    element instanceof HTMLElement
  )
    return presenceMiss(element) ?? "unusable";
  return "unusable";
}
