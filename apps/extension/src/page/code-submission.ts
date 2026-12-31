import { observedAutocompleteTokens, SPLIT_CODE_LENGTH, type LoginTarget } from "@pateat/contracts";
import { acceptsSecret } from "../login/inputs";
import { characterMember } from "./chosen-characters";
import { observedPath } from "../observation/path";
import { autocompleteTokens, findTargets, visible } from "./targets";
import { nodeProperty } from "./form-native";
import { isHtmlElement, isNode, isShadowRoot } from "./node-kind";
import {
  closestAcross,
  containsAcross,
  formOf,
  inputsOf,
  queryAll,
  readingPage,
  treeOf,
} from "./shadow";

export { visible };

/** The input types a page's description shows as fill fields (observation/extract-controls.ts). */
const describedTypes = new Set(["text", "email", "tel", "number", "password"]);
/**
 * Whether the page's description shows the input as a fill field by its type: one of
 * `describedTypes` that takes a character, so not one with a `maxlength` of 0 but a number
 * input, whose `maxlength` the browser ignores (ADR 0027 amendment of 2026-11-22).
 */
export const describedField = (input: HTMLInputElement) =>
  describedTypes.has(input.type) && (input.maxLength !== 0 || input.type === "number");
/** The input's `autocomplete` as the page's description shows it (`autocomplete`). */
export const describedAutocomplete = (input: HTMLInputElement) => {
  const tokens = autocompleteTokens(input);
  if (tokens.length === 1 && tokens[0] === "off") return "off";
  return observedAutocompleteTokens.find((token) => tokens.includes(token));
};
/**
 * Whether the page's description shows no `maxlength` for the input: none or past 1024,
 * or any on a number input, whose length it leaves out (and the browser ignores). An input
 * with a `maxlength` of 0 is no field there (`describedField`).
 */
export const noDescribedLimit = (input: HTMLInputElement) =>
  input.type === "number" || input.maxLength < 0 || input.maxLength > 1024;
/**
 * A digit input of a code split into inputs that declare no `maxlength` (ADR 0027
 * amendment of 2026-11-04), read as the page's description shows it, so the service's
 * `splitCodeInputs` never keeps a split the fill would not take (ADR 0027 amendment of
 * 2026-11-07): a text input with `inputmode="numeric"`, or a tel or number input, that
 * shows no `maxlength` or 1, and whose `autocomplete` the description shows as none,
 * `off` or `one-time-code`, so a phone number's or birth date's part is never one.
 */
export const unmarkedDigit = (input: HTMLInputElement) =>
  (noDescribedLimit(input) || input.maxLength === 1) &&
  [undefined, "off", "one-time-code"].includes(describedAutocomplete(input)) &&
  (input.type === "tel" ||
    input.type === "number" ||
    (input.type === "text" && input.getAttribute("inputmode")?.trim().toLowerCase() === "numeric"));

/**
 * The inputs of a code split into one input per digit that starts at `first` (ADR 0027,
 * owner decision 2026-10-12 19:21 UTC), in page order, when there are `length` of them and
 * `first` is the first:
 *
 * - 4 to 8 (`SPLIT_CODE_LENGTH`): the inputs of its form, or of no form when it has none,
 *   that `usable` accepts, the TOTP fill rule accepts and that take one character
 *   (`maxlength` 1), whether digits only or letters too (`boxInput`, ADR 0027 amendment
 *   of 2026-12-25); or
 * - 6 to 8, when `first` shows no `maxlength` (ADR 0027 amendment of 2026-11-04, Notion's six
 *   inputs): every input of its form that the page's description shows as a fill field
 *   and that `usable` accepts, when each of them is an `unmarkedDigit` (ADR 0027
 *   amendment of 2026-11-07: a search, date or other input the description leaves out
 *   takes no digit and is not counted), whether or not `first` is marked
 *   `autocomplete="one-time-code"` (ADR 0027 amendment of 2026-12-11, SNAR's six
 *   inputs, none marked). Such a digit takes a code's digit only as one of these inputs,
 *   never on its own.
 *
 * A `totp` or `sent-code` handler's code goes into them one digit per input.
 */
export function splitCodeInputs(
  first: HTMLInputElement,
  length: number,
  usable: (input: HTMLInputElement) => boolean,
): HTMLInputElement[] | undefined {
  return readingPage(() => readSplit(first, length, usable));
}

function readSplit(
  first: HTMLInputElement,
  length: number,
  usable: (input: HTMLInputElement) => boolean,
): HTMLInputElement[] | undefined {
  if (length < SPLIT_CODE_LENGTH.sent || length > SPLIT_CODE_LENGTH.max) return undefined;
  // An input of a secret's chosen characters is no digit of a code (ADR 0091).
  const inputs = inputsOf(formOf(first), first.ownerDocument).filter(
    (input) => !characterMember(input),
  );
  if (first.maxLength === 1) {
    const digits = inputs.filter(
      (input) => input.maxLength === 1 && acceptsSecret(input, "otp") && usable(input),
    );
    if (digits[0] === first && digits.length === length) return digits;
  }
  if (!noDescribedLimit(first) || length < SPLIT_CODE_LENGTH.totp) return undefined;
  const typed = inputs.filter((input) => describedField(input) && usable(input));
  return typed[0] === first && typed.length === length && typed.every(unmarkedDigit)
    ? typed
    : undefined;
}

/**
 * The inputs of the code split into one input per digit that `input` is one of
 * ({@link splitCodeInputs}, counting the inputs `usable` accepts), or undefined.
 */
export function splitCodeOf(
  input: HTMLInputElement,
  usable: (input: HTMLInputElement) => boolean,
): HTMLInputElement[] | undefined {
  return readingPage(() => readSplitOf(input, usable));
}

function readSplitOf(
  input: HTMLInputElement,
  usable: (input: HTMLInputElement) => boolean,
): HTMLInputElement[] | undefined {
  const inputs = inputsOf(formOf(input), input.ownerDocument).filter(
    (other) => !characterMember(other),
  );
  const digits = inputs.filter(
    (other) => other.maxLength === 1 && acceptsSecret(other, "otp") && usable(other),
  );
  const marked = digits[0] && splitCodeInputs(digits[0], digits.length, usable);
  if (marked?.includes(input)) return marked;
  const typed = inputs.filter((other) => describedField(other) && usable(other));
  const unmarked = typed[0] && splitCodeInputs(typed[0], typed.length, usable);
  return unmarked?.includes(input) ? unmarked : undefined;
}

/**
 * How long a `totp` handler's code fill watches for the page submitting the code by itself
 * before its button may be clicked (ADR 0027). A code input that submits on its last digit
 * usually shows it at once (a submit event, a navigation, a disabled or busy form or
 * button); 2 seconds also covers one that verifies first and then moves on.
 */
export const CODE_SETTLE_MS = 2_000;
/**
 * How soon a Verify button disabled until the code is typed must be enabled once it is
 * in; the page's own handlers run at once or within a render. One still disabled after
 * this is checking the code itself (ADR 0027).
 */
export const CODE_ENABLE_MS = 500;
const busySelector = '[aria-busy="true"], [role="progressbar"], progress';

/**
 * A `submit` event that may be only the page's own check of its field, as a form library sends
 * once the field is left (ADR 0027 amendment of 2026-12-26): its button does not show and asks
 * for no validation. Whether the page kept the form back and took the button away again shows
 * only once the code that sent the event is done ({@link onlyChecked}).
 */
const mayOnlyCheck = ({ submitter }: SubmitEvent) =>
  isHtmlElement(submitter) && submitter.hasAttribute("formnovalidate") && !visible(submitter);

/** Whether such an event sent nothing: the page cancelled it and its button is gone. */
const onlyChecked = ({ defaultPrevented, submitter }: SubmitEvent) =>
  defaultPrevented && submitter?.isConnected === false;

/** Whether `form` is busy, or shows a busy indicator other than those of `before`. */
const busyForm = (form: HTMLFormElement, before: ReadonlySet<Element>) =>
  // Through the prototypes, as the form's named controls hide its own members.
  Element.prototype.getAttribute.call(form, "aria-busy") === "true" ||
  Element.prototype.getAttribute.call(form, "aria-disabled") === "true" ||
  queryAll(form, busySelector).some(
    (element) =>
      !before.has(element) &&
      isHtmlElement(element) &&
      element.checkVisibility({ visibilityProperty: true }),
  );

/**
 * Listens until `signal` is aborted for a submit event of `input`'s form, unless the page only
 * checked its field with it ({@link mayOnlyCheck}), and for the document starting to unload or
 * navigate. Answers whether one came.
 */
function watchSubmitEvents(input: HTMLInputElement, signal: AbortSignal): () => boolean {
  const page = input.ownerDocument;
  const form = formOf(input);
  let event = false;
  const mark = () => {
    event = true;
  };
  /** Submit events of the form that are signs unless they turn out as {@link onlyChecked}. */
  const checks: SubmitEvent[] = [];
  const readChecks = () => {
    if (!checks.splice(0).every(onlyChecked)) event = true;
  };
  const onSubmit = (submitted: Event) => {
    const { target } = submitted;
    if (target !== form && !(isNode(target) && containsAcross(target, input))) return;
    if (submitted instanceof SubmitEvent && mayOnlyCheck(submitted)) {
      checks.push(submitted);
      // Once the page's own code that sent it is done, and before it renders anything later.
      queueMicrotask(readChecks);
    } else event = true;
  };
  const navigation = (page.defaultView as { navigation?: EventTarget } | null)?.navigation;
  page.addEventListener("submit", onSubmit, { capture: true, signal });
  // A form in a shadow tree submits there only, as `submit` does not cross its boundary.
  const inputTree = treeOf(input);
  if (isShadowRoot(inputTree))
    inputTree.addEventListener("submit", onSubmit, { capture: true, signal });
  page.defaultView?.addEventListener("beforeunload", mark, { capture: true, signal });
  page.defaultView?.addEventListener("pagehide", mark, { capture: true, signal });
  navigation?.addEventListener("navigate", mark, { signal });
  return () => {
    readChecks();
    return event;
  };
}

/**
 * Watches from now until `signal` is aborted for signs that the page submits the value typed
 * into `input` by itself, where its button is not known: those of {@link watchCodeSubmission}
 * that need no button. Answers whether one showed, at this look or an earlier one.
 */
export function watchSubmission(input: HTMLInputElement, signal: AbortSignal): () => boolean {
  const form = formOf(input);
  const before = new Set(form ? queryAll(form, busySelector) : []);
  const sent = watchSubmitEvents(input, signal);
  let busy = false;
  return () => {
    busy ||= form !== null && busyForm(form, before);
    return sent() || busy;
  };
}

/** The watch of {@link watchCodeSubmission}. */
export interface CodeWatch {
  typed: () => void;
  sent: () => boolean;
  submitted: () => boolean;
  stop: () => void;
}

/**
 * Watches the page for signs that it submits a code by itself, from before the code is
 * typed (ADR 0027): a submit event of the field's form, unless the page only checked its field
 * with it ({@link mayOnlyCheck}), the document starting to unload or
 * navigate, the field or form disabled, read-only, removed or replaced, the field cleared,
 * the submit button gone, hidden, busy after it was idle or disabled after it was enabled,
 * or a new busy indicator in the form. A button the page renders again at the same
 * locator, still shown and enabled, and a status message alone, such as a digit counter or
 * "Looks good", are not signs. A button still disabled `CODE_ENABLE_MS` after the code went
 * in is a sign too: a page that keeps Verify disabled with the code typed is checking the
 * code itself, and may enable Verify again only to take another code. So the button is
 * clicked only when, after the code went in, it was enabled within `CODE_ENABLE_MS` and
 * stayed enabled and idle since, with no other sign.
 *
 * The button's states come from a mutation observer, whose callbacks run as microtasks,
 * and from the old values its records carry, so neither a late poll in a background tab,
 * whose timers Chrome throttles, or on a busy page, nor an enable that lasts only until the
 * page disables the button again to check the code, is missed. Polling reads the rest and
 * stands in for the observer. `typed` marks the code going in, just before its input event
 * (for a split code, its last digit's) or at once for a field that already holds it, from
 * when the button's states and the busy indicators are read afresh, and again at each later
 * call, as when the page kept the typed code out and its own keys enter it (ADR 0067);
 * `submitted` reads the page; `sent` reads only what an empty field says nothing of: a
 * submit event, the document leaving or the form busy; `stop` disconnects the observer and removes the listeners.
 */
export function watchCodeSubmission(
  input: HTMLInputElement,
  field: LoginTarget,
  submit: LoginTarget,
  path: string,
  now: () => number = () => performance.now(),
): CodeWatch {
  const page = input.ownerDocument;
  const matches = (target: LoginTarget) => findTargets(page, target);
  const form = formOf(input);
  // One the page's own keys enter is read-only all along (ADR 0067).
  const lockedBefore = input.readOnly;
  let typedAt: number | undefined;
  /** When the button was first seen enabled once the code went in. */
  let enabledAt: number | undefined;
  // A button disabled until the code is typed counts as disabled by the page only once it
  // was enabled; one busy from the start never counts as newly busy.
  let enabledSeen = false;
  let idleSeen = false;
  /** The button went disabled after it was enabled, or busy after it was idle. */
  let changed = false;
  /** Feeds one state of the button, now or just before a recorded change, in order. */
  const see = (enabled: boolean, busy: boolean) => {
    if (enabled) {
      enabledSeen = true;
      if (typedAt !== undefined) enabledAt ??= now();
    } else if (enabledSeen) changed = true;
    if (!busy) idleSeen = true;
    else if (idleSeen) changed = true;
  };
  const isEnabled = (element: Element) =>
    !element.matches(":disabled") && element.getAttribute("aria-disabled") !== "true";
  const isBusy = (element: Element) => element.getAttribute("aria-busy") === "true";
  const button = () => {
    const found = matches(submit);
    return found.length === 1 ? found[0]! : undefined;
  };
  const current = button();
  if (current) see(isEnabled(current), isBusy(current));
  /** Feeds recorded changes in order, then the button's state now. */
  const feed = (records: readonly MutationRecord[]) => {
    const watched = button();
    if (!watched) return;
    // Each change's old value is the button's state just before it, so an enable the page
    // undid within the same task still counts as seen.
    for (const record of records) {
      if (record.type !== "attributes" || record.target !== watched) continue;
      const old = record.oldValue;
      if (record.attributeName === "disabled")
        see(old === null && watched.getAttribute("aria-disabled") !== "true", isBusy(watched));
      else if (record.attributeName === "aria-disabled")
        see(old !== "true" && !watched.hasAttribute("disabled"), isBusy(watched));
      else if (record.attributeName === "aria-busy") see(isEnabled(watched), old === "true");
    }
    see(isEnabled(watched), isBusy(watched));
  };
  const observer = new MutationObserver(feed);
  const watchOptions = {
    subtree: true,
    childList: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ["disabled", "aria-disabled", "aria-busy"],
  };
  // The button may sit outside the form, joined to it by its `form` attribute or not at
  // all; then the whole document is watched. A button in a shadow tree is watched there
  // too, which an observer of the document does not see into (ADR 0070).
  observer.observe(
    current && form && containsAcross(form, current) ? form : page.documentElement,
    watchOptions,
  );
  const buttonTree = current && treeOf(current);
  if (isShadowRoot(buttonTree)) observer.observe(buttonTree, watchOptions);
  let checked = false;
  const busyBefore = new Set(form ? queryAll(form, busySelector) : []);
  const controller = new AbortController();
  const sent = watchSubmitEvents(input, controller.signal);
  return {
    typed: () => {
      // What the page did while the earlier digits of a split code went in answers a
      // partial code, such as Verify disabled until the code is whole, not a submission:
      // the button's states and the busy indicators count from the last digit.
      feed(observer.takeRecords());
      changed = false;
      enabledSeen = false;
      idleSeen = false;
      const shown = button();
      if (shown) see(isEnabled(shown), isBusy(shown));
      if (form) for (const element of queryAll(form, busySelector)) busyBefore.add(element);
      enabledAt = undefined;
      checked = false;
      typedAt = now();
    },
    sent: () =>
      sent() ||
      observedPath(page.location.pathname) !== path ||
      (form !== null && busyForm(form, busyBefore)),
    submitted: () => {
      const at = now();
      const typed = typedAt ?? at;
      const first = !checked;
      checked = true;
      // `path` is a step's, as observations carry it (ADR 0039).
      if (sent() || observedPath(page.location.pathname) !== path) return true;
      const fields = matches(field);
      if (fields.length !== 1 || fields[0] !== input || !input.isConnected) return true;
      if (
        input.matches(":disabled") ||
        (input.readOnly && !lockedBefore) ||
        closestAcross(input, "[inert]")
      )
        return true;
      if (input.value === "") return true;
      if (
        form &&
        // Through the prototype, as the form's named controls hide its own members.
        (!nodeProperty(form, "isConnected") || busyForm(form, busyBefore))
      )
        return true;
      const buttons = matches(submit);
      if (buttons.length === 0) return true;
      // Several matches leave the click step to refuse the button.
      if (buttons.length > 1) return false;
      const shown = buttons[0]!;
      if (!isHtmlElement(shown) || !visible(shown)) return true;
      // Enabled at the first check after the code went in, however late it runs.
      if (first && isEnabled(shown)) enabledAt ??= typed;
      // Changes not yet delivered to the observer come first, so states stay in order.
      feed(observer.takeRecords());
      see(isEnabled(shown), isBusy(shown));
      if (changed) return true;
      const inTime = enabledAt !== undefined && enabledAt - typed <= CODE_ENABLE_MS;
      return !inTime && at - typed > CODE_ENABLE_MS;
    },
    stop: () => {
      observer.disconnect();
      controller.abort();
    },
  };
}
