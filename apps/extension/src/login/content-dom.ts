import {
  sameLoginTarget,
  sameSignInWords,
  type LoginMarkerTarget,
  type LoginTarget,
  type SignInWords,
  type StartHandlerKind,
} from "@pateat/contracts";
import { acceptsSecret } from "./inputs";
import { identifierAsked, identifierInput } from "../page/identifier-field";
import { codeShowsAmount, pageShowsAmount } from "../page/amount";
import { codeApprovesOther, codeFieldSource } from "../page/code-source";
import { splitCodeOf } from "../page/code-submission";
import { autocompleteTokens, findTargets, visible } from "../page/targets";
import { closestAcross, formOf, queryAll, readingPage, shadowRoots } from "../page/shadow";
import { openModals, readOwnInert } from "../page/text";
import {
  choosable,
  clickable,
  codeMarked,
  keyable,
  targetCheck,
  targetState,
  typesText,
  untyped,
  writable,
} from "../page/target-state";
import { chooseOption, optionFor, type WantedOption } from "../page/select-option";
import { inputValueMismatch } from "../page/fill-checks";
import { passwordFormPlace } from "../page/password-form-field";
import { signInPage, type PressedButton, type SignInPage } from "../page/sign-in-page";
import { fillEditsReady, fillWrote } from "../page/fill-edits";
import { typeOrPress, type KeypadStop } from "../page/keypad-typing";
import { nextFrame } from "../page/frames";
import { pageWatch } from "../page/quiet";
import { extractSignedInObservation, presence } from "../observation/extract";
import {
  accountSwitchControls,
  clickableSwitch,
  entryLike,
  listControls,
} from "../page/account-list";
import { listsAccounts, passkeyButtonHere } from "./no-input-offer";
import { observedPath } from "../observation/path";
import { askedQuestion, type AskedQuestion } from "../page/question";
import type { LoginReadiness, AwaitMiss, LaterMiss, LoginSecretKind } from "./wire";

/**
 * This page's path as observations and recipes carry it, each token-like segment replaced
 * (`observedPath`, ADR 0039): every path this script reports, or compares with a step's,
 * reads this, so a step on `/[id]/login` runs on the same page of any tenant.
 */
export const pagePath = () => observedPath(location.pathname);
/** The page's URL without its fragment, which changes no page. */
export const pageUrl = () => location.href.split("#")[0]!;
/** This document's URL as its announcement carries it: a frame's alone (`helloSchema`). */
export const frameUrl = () => (window.top === window ? {} : { url: location.href });
/** Fixed locators deliberately reject duplicates rather than taking the first match. */
export function matches(target: LoginMarkerTarget, links = false): Element[] {
  return findTargets(document, target, { links });
}
/**
 * The elements `target` names, or for a field located by its sign-in form, that form's fields
 * whatever it says now (ADR 0037 amendment of 2026-12-25): whether the form is still shown.
 */
export const stillShown = (target: LoginMarkerTarget) =>
  findTargets(document, target, { anyWords: true });
/**
 * Whether `target` still names `input` alone once the fill has begun. The page may answer what
 * is typed with a hint, a "Show" button or another text on its button, so of a field located by
 * its sign-in form only the place, marks and shape must stay; its words were compared just
 * before the first value went in.
 */
export const stillNames = (target: LoginTarget, input: Element) =>
  target.by === "password-form-field"
    ? passwordFormPlace(input) === target.value
    : isOnly(matches(target), input);
/** A button that submits its form: `<button type=submit>` or `<input type=submit|image>`. */
export function submitButton(element: Element): element is HTMLButtonElement | HTMLInputElement {
  return (
    (element instanceof HTMLButtonElement && element.type === "submit") ||
    (element instanceof HTMLInputElement && (element.type === "submit" || element.type === "image"))
  );
}
/**
 * Whether the page shows a submit button as the description reads one for the generation
 * (`describe`): not transparent, tiny or hidden from assistive technology, while one the
 * page keeps `inert` itself counts (#853).
 */
export const shownSubmit = (button: HTMLElement) =>
  readOwnInert(button, () => presence(button)) === "visible";
/**
 * Whether `input` still asks the secret question the fill names, when it names one (ADR
 * 0061): its field's name, or the question the owner confirmed for that field as one whole
 * question beside it. A split date's select asks none.
 */
export const stillAsks = (input: Control, question: AskedQuestion | undefined) =>
  question === undefined ||
  (input instanceof HTMLInputElement && askedQuestion(input, [question]) === 0);
/** An input a fill types into, or a select a split date's part sets (ADR 0061). */
export type Control = HTMLInputElement | HTMLSelectElement;
/**
 * Empties inputs a fill typed into, with the page's `input` and `change` events, as when
 * the account check it left to the click found another account (ADR 0049).
 */
export function clearTyped(inputs: Control[]): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) return;
  for (const input of inputs)
    if (input instanceof HTMLInputElement && input.isConnected && input.value !== "") {
      setter.call(input, "");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
}
/**
 * Whether `element` may take a value of `secret` now: a writable input, or, for a split
 * birth date's or card expiry date's part only (ADR 0061), a choosable select.
 */
export const takes = (element: Element | undefined, secret: LoginSecretKind | undefined) =>
  writable(element) || (secret === "date-part" && choosable(element));
/** A fill value as the content script checks it against its input (ADR 0010, ADR 0061). */
type FitValue = WantedOption & { group?: number | undefined };
/**
 * Whether `value` fits `control` before anything is filled (ADR 0010): an input's type and
 * declared lengths, and for a card number's or PIN's digit group a `maxlength` of exactly
 * the group's; a select needs one option that says the number (`optionFor`, ADR 0061).
 */
export function fitsControl(control: Control, value: FitValue) {
  if (control instanceof HTMLSelectElement) return optionFor(control, value) !== undefined;
  return (
    inputValueMismatch(control, value.value) === undefined &&
    (value.group === undefined || control.maxLength === value.group)
  );
}
/**
 * Puts `value` into `control` as a person would: types it into an input (`typeOrPress`), or
 * chooses a select's one option that says it (ADR 0061), never one by its position, and
 * passes it to `chosen`. A select whose choice the page's handlers undid is `refused`.
 */
export async function enter<Cause extends string>(
  control: Control,
  value: FitValue,
  setter: (this: HTMLInputElement, value: string) => void,
  options: Parameters<typeof typeOrPress<Cause>>[3],
  chosen?: (option: HTMLOptionElement) => void,
): Promise<Cause | KeypadStop | undefined> {
  if (control instanceof HTMLInputElement)
    return typeOrPress(control, value.value, setter, options);
  options?.beforeInput?.();
  const option = optionFor(control, value);
  if (!option || !chooseOption(control, option)) return "refused";
  chosen?.(option);
  return undefined;
}
/**
 * How a page's control for another account is found: the recipe's account switch alone,
 * when it can be clicked (`switchable`), else with `otherSwitch` the page's own (ADR 0078).
 * A text names a link, or only without one a `role="button"` element or pointer tab stop,
 * which the description names by its text too.
 */
export function switchFinder(switches: {
  accountSwitch?: LoginTarget | undefined;
  otherSwitch?: true | undefined;
}): (() => Element[]) | undefined {
  const target = switches.accountSwitch;
  if (target)
    return () => {
      const links = findTargets(document, target, { links: true });
      const named = links.length ? links : findTargets(document, target);
      return named.length === 1 && switchable(named[0]) ? named : [];
    };
  return switches.otherSwitch ? () => accountSwitchControls(document) : undefined;
}
export const isOnly = (found: readonly Element[], element: Element) =>
  found.length === 1 && found[0] === element;
/** How long after a `wrong-account` result its account switch may still be clicked. */
export const switchTimeoutMs = 10_000;
/**
 * Whether a recipe's account switch may be clicked: by the same rule as the page's own
 * control for another account and a list's (ADR 0078), whatever its element type.
 */
export function switchable(element: Element | undefined): element is HTMLElement {
  return element !== undefined && entryLike(element) && clickableSwitch(element);
}
/** Whether a step's elements are ready now: the path matches and each target is unique and usable. */
export const ready = (readiness: LoginReadiness) => readingPage(() => readyNow(readiness));
function readyNow(readiness: LoginReadiness): boolean {
  if (pagePath() !== readiness.path || readiness.barred) return false;
  // A chooser's list (ADR 0028): one of its buttons, or an account it lists by email.
  if (readiness.accounts)
    return (
      !showsSignIn() &&
      (readiness.targets.some(
        (target) =>
          listControls(document, target, "other").length === 1 ||
          listControls(document, target, "continue").length === 1,
      ) ||
        listsAccounts(document))
    );
  const miss = stepMiss(readiness);
  return (
    miss === undefined ||
    (miss === "identifier" &&
      readiness.orPasskey !== undefined &&
      showsPasskeyInstead(readiness.orPasskey))
  );
}
/**
 * Whether the page shows a passkey button a login may press instead of typing (`orPasskey`): a
 * known one, read as the login reads it before the press, or one it may learn.
 */
const showsPasskeyInstead = ({ known, learn }: NonNullable<LoginReadiness["orPasskey"]>) =>
  known.some(
    (target) =>
      targetState(document, target, "clickable") === "unique" &&
      targetState(document, target, "passkey-button") === "unique",
  ) ||
  (learn === true && passkeyButtonHere(document));
/**
 * Why a step is not ready now, for the log when its wait runs out (`AwaitMiss`): another
 * path, the first target's check that failed, or what else a later step's page shows. A
 * field entered on the page's keypad, which may be read-only (ADR 0067), counts as ready
 * once it shows; a chooser's list is not explained.
 */
export function readinessMiss(readiness: LoginReadiness): AwaitMiss | undefined {
  if (pagePath() !== readiness.path) return "path";
  if (readiness.accounts) return undefined;
  // A step's page that asks for a password and no longer reads as a sign-in page says so,
  // whatever became of its field or button (ADR 0018 amendment of 2026-12-25).
  if (readiness.signInPage && asksPassword()) {
    const turned = signInAt(readiness.signInPage);
    if (turned === "not-sign-in") return turned;
  }
  for (const target of readiness.targets) {
    if (
      readiness.keypad?.some((other) => sameLoginTarget(other, target)) &&
      matches(target).length === 1 &&
      keyable(matches(target)[0])
    )
      continue;
    const check = targetCheck(document, target, readiness.require);
    if (check !== "ok") return check;
  }
  const miss = stepMiss(readiness);
  return miss === "target" ? undefined : miss;
}
/**
 * Why a step on this path is not ready (`LaterMiss`): a target that matches no unique
 * usable element, a username or password target on a code input, or for a later step (ADR 0049) the page's other identifier input, what
 * else the page asks for beside a password started alone, or for a step of a login that types
 * no identifier (`alone`) the identifier its form asks for.
 */
export function stepMiss(readiness: LoginReadiness): LaterMiss | undefined {
  const usable = readiness.targets.every((target) => {
    if (
      readiness.require === "code-destination" ||
      readiness.require === "own-code-destination" ||
      readiness.require === "chosen-code"
    )
      return targetState(document, target, readiness.require) === "unique";
    const found = matches(target);
    if (found.length !== 1) return false;
    // A field entered on the page's keypad may be read-only (ADR 0067).
    if (readiness.require === "writable")
      return readiness.keypad?.some((other) => sameLoginTarget(other, target))
        ? keyable(found[0])
        : writable(found[0]);
    if (readiness.require === "settable") return writable(found[0]) || choosable(found[0]);
    // A control named by its accessible name may be a link to a fragment of its page.
    if (readiness.require === "clickable")
      return clickable(found[0], { fragment: target.by === "accessible-name" });
    return true;
  });
  if (!usable) return "target";
  // The page of a code the login had sent, as its handler is entered (ADR 0092).
  if (readiness.require === "chosen-code") {
    const { button, noSignIn = [] } = readiness;
    if (button && targetState(document, button, "shown") !== "unique") return "target";
    return noSignIn.some((field) => targetState(document, field, "shown-input") === "unique")
      ? "absent"
      : undefined;
  }
  // Such a step's page may have become one that creates an account (ADR 0018).
  if (readiness.signInPage) {
    const page = signInAt(readiness.signInPage);
    if (typeof page === "string") return page;
    const [element] = matches(readiness.targets[0]!);
    if (element !== page.input && element !== page.button) return "not-sign-in";
  }
  // A username or password never goes into a code input (issue #1413).
  if (readiness.signIn?.some((target) => codeMarked(matches(target)[0]))) return "code-input";
  // A later step is no start while the page also asks for an identifier the step does not
  // fill, as a form for another account with its own email input (ADR 0049).
  if (readiness.later && credentialInputs(readiness.targets).identifier) return "identifier";
  // A `passkey` handler starts no login while the page shows a field to type text in, as
  // a code page beside its Verify button does (ADR 0049 amendment of 2026-12-19).
  // One whose button also takes the recipe's own form a step on starts one only on a page
  // that reads as the passkey's (amendment of 2026-12-26).
  if (readiness.handler === "passkey") {
    if (typesText()) return "text-input";
    return readiness.stepButton &&
      readiness.targets.some(
        (target) => targetState(document, target, "passkey-heading-button") !== "unique",
      )
      ? "target"
      : undefined;
  }
  if (readiness.handler) return codeStartMiss(readiness, readiness.handler);
  const miss = readiness.absent && passwordAloneMiss(readiness.targets, readiness.absent);
  if (miss || !readiness.alone) return miss;
  // A login that types no identifier is no start while the password's form asks for one, as
  // for a layout learned on a page that remembered the account (#2342).
  const fields = readiness.targets.flatMap((target) => matches(target));
  return identifierAsked(document, fields) ? "identifier" : undefined;
}
const asksPassword = () =>
  queryAll<HTMLInputElement>(document, "input").some(
    (input) => input.type === "password" && visible(input),
  );
/**
 * The page of a step marked `signInPage` (ADR 0018 amendment of 2026-12-25) while it reads as
 * a sign-in page and says exactly what it did when the step was learned (`learned`); else
 * `not-sign-in` when it reads as none, or `other-words`. `pressed` is the button being pressed.
 */
export function signInAt(
  learned: SignInWords,
  pressed?: Element,
): SignInPage | "not-sign-in" | "other-words" {
  const press: PressedButton | undefined = pressed && { button: pressed, words: learned };
  const page = readingPage(() => signInPage(document, press));
  if (!page) return "not-sign-in";
  return sameSignInWords(page.words, learned) ? page : "other-words";
}
/** Whether `element` is the password input of such a page. */
export function readsSignIn(element: Element | undefined, learned: SignInWords): boolean {
  const page = signInAt(learned);
  return typeof page !== "string" && element === page.input;
}
/**
 * Whether what `input` holds is what this attempt typed there: it was filled, and no trusted
 * event shows that the person edited it since (`fillWrote`). Without a record of their edits,
 * as in a document open before the extension was, the fill alone counts.
 */
const ownFill = (input: HTMLInputElement, filled: WeakSet<HTMLInputElement>) =>
  filled.has(input) && (!fillEditsReady(window) || fillWrote(window, input));
/**
 * Why `button` must not be pressed with the password this attempt typed into such a page:
 * `not-sign-in` when the page no longer reads as learned, or `field-changed` when its input no
 * longer holds what went in.
 */
export function signInRefusal(
  button: Element,
  learned: SignInWords,
  filled: WeakSet<HTMLInputElement>,
): "not-sign-in" | "field-changed" | undefined {
  const page = signInAt(learned, button);
  if (typeof page === "string" || button !== page.button) return "not-sign-in";
  return ownFill(page.input, filled) && page.input.value !== "" ? undefined : "field-changed";
}
/**
 * Empties the inputs this attempt typed a password into once the page of a step marked
 * `signInPage` no longer reads as learned, but one the person edited since, so the password is
 * never left on a page that creates an account. `pressed` is the button of a press that ended.
 * Returns whether the page still reads as learned.
 */
export function clearOffSignIn(
  learned: SignInWords,
  filled: WeakSet<HTMLInputElement>,
  pressed?: Element,
): boolean {
  if (typeof signInAt(learned, pressed) !== "string") return true;
  clearTyped(
    queryAll<HTMLInputElement>(document, "input").filter((input) => ownFill(input, filled)),
  );
  return false;
}
/**
 * Why no login starts at a code handler whose field is usable (ADR 0049 amendment of
 * 2026-12-24): `code`, an input of the field holds something, as a code the person types, or
 * the page's words do not say where this handler's code comes from; `target`, its button
 * does not show; and what {@link codePageMiss} says of the page around the field.
 */
function codeStartMiss(
  { targets, button }: Pick<LoginReadiness, "targets" | "button">,
  kind: Exclude<StartHandlerKind, "passkey">,
): "code" | "target" | CodePageMiss | undefined {
  const field = targets[0] && matches(targets[0])[0];
  if (!(field instanceof HTMLInputElement)) return "target";
  // A field the code's fill would refuse starts nothing.
  // An input the page's description leaves out, as a transparent honeypot, is not counted.
  const split = splitCodeOf(field, (input) => writable(input) && presence(input) === "visible");
  const target = targets[0]!;
  if (
    target.by === "code-boxes"
      ? split?.length !== Number(target.value)
      : !acceptsSecret(field, "otp")
  )
    return "code";
  const inputs = split ?? [field];
  if (inputs.some((input) => input.value !== "")) return "code";
  if (codeFieldSource(field, { statement: false }) !== (kind === "totp" ? "authenticator" : "sent"))
    return "code";
  if (button && targetState(document, button, "shown") !== "unique") return "target";
  return codePageMiss(field, button && matches(button)[0]);
}
/**
 * The kind of code handler a login could start at for the code field `target`, were it known
 * (ADR 0049 amendment of 2026-12-25), or undefined.
 */
export const codeStartKind = (
  target: LoginReadiness["targets"][number],
): Exclude<StartHandlerKind, "passkey"> | undefined =>
  (["sent-code", "totp"] as const).find(
    (kind) => codeStartMiss({ targets: [target] }, kind) === undefined,
  );
/** How a login came to type the code it starts with (`codeStart` of `login.execute`). */
type CodeStartKind = Exclude<StartHandlerKind, "passkey"> | "moved-totp" | "step-totp";
/** Why the code of a login that started at `field` must not go in now, as a fixed code. */
export function codeFillMiss(
  field: HTMLInputElement,
  kind: CodeStartKind,
  button?: LoginTarget,
): "code-typed" | "code-not-sent" | "code-sent" | "code-unnamed" | "code-page" | undefined {
  const inputs = splitCodeOf(field, writable) ?? [field];
  if (inputs.some((input) => input.value !== "")) return "code-typed";
  if (kind === "moved-totp" || kind === "step-totp") {
    // The password led here, or the page was learned as asking for the app's code, so one that
    // names no source asks for it, as after any step; one that says it sent the code never does
    // (ADR 0022 amendment of 2026-12-25).
    if (codeFieldSource(field) === "sent") return "code-sent";
  } else if (
    codeFieldSource(field, { statement: false }) !== (kind === "totp" ? "authenticator" : "sent")
  )
    return kind === "totp" ? "code-unnamed" : "code-not-sent";
  return codePageMiss(field, button && matches(button)[0], kind) ? "code-page" : undefined;
}
export type CodePageMiss = "text-input" | "approval" | "amount";
/**
 * What makes the page of a code `field` more than a sign-in's, so that a login that starts
 * there types and presses nothing (ADR 0049 amendment of 2026-12-24): `text-input`, it asks
 * for something else too; `approval`, its words say the code approves something else, as a
 * transfer or a changed address; `amount`, it shows an amount, as a payment to confirm.
 * Read again just before the code goes in and before its button is pressed, since the code
 * may come minutes after the start. For `moved-totp`, the login's own password just led to the
 * page, so an amount counts only in the code's own form, the headings and the words at the
 * field, not elsewhere, as an advert's (`codeShowsAmount`, ADR 0022 amendment of 2026-12-26).
 * For `step-totp` too, whose form was also learned with the page's other inputs, so those do
 * not count.
 */
export function codePageMiss(
  field: HTMLInputElement,
  button?: Element,
  kind?: CodeStartKind,
): CodePageMiss | undefined {
  if (kind !== "step-totp" && typesText(splitCodeOf(field, writable) ?? [field]))
    return "text-input";
  if (codeApprovesOther(field, button)) return "approval";
  return (
    kind === "moved-totp" || kind === "step-totp"
      ? codeShowsAmount(field)
      : pageShowsAmount(document)
  )
    ? "amount"
    : undefined;
}
/**
 * What a login could start at on the page now: `step`, a first or later step or a list, or
 * the kind of the handler that shows alone (ADR 0049). A step that names an element of a
 * code handler that shows does not count: the page's words say the input takes a code, so
 * another layout's step on the same input is not what it asks for, as on JAL, where one
 * layout has a `totp` step on the mailed code's input (#2063).
 */
export function shownStart(
  starts: readonly LoginReadiness[],
): "step" | StartHandlerKind | undefined {
  const shown = starts.filter(ready);
  const code = shown.find((entry) => entry.handler && entry.handler !== "passkey");
  // An email-first page may use the same locators and say it will send a code: it asks for
  // the account.
  const own =
    code && !identifierInput(document)
      ? [...code.targets, ...(code.button ? [code.button] : [])].flatMap((target) =>
          matches(target),
        )
      : [];
  const step = shown.some(
    (entry) =>
      !entry.handler &&
      !entry.targets.some((target) => matches(target).some((element) => own.includes(element))),
  );
  return step ? "step" : (code ?? shown[0])?.handler;
}
/**
 * Whether a recipe's final `advance` click waits on a button the page keeps from clicks
 * beside a password input that opened in its form (ADR 0018 amendment of 2026-11-03): its
 * one target shows but takes no click, and a visible writable password input that is no
 * new password or one-time code shares the button's form (outside any form, the page
 * outside forms). Its page may then be sent to replace the click.
 */
export function revealsPassword(readiness: LoginReadiness): boolean {
  const [target] = readiness.targets;
  if (pagePath() !== readiness.path || readiness.targets.length !== 1 || !target) return false;
  if (targetCheck(document, target, "clickable") !== "not-clickable") return false;
  const button = matches(target)[0]!;
  const form =
    button instanceof HTMLButtonElement || button instanceof HTMLInputElement
      ? formOf(button)
      : (closestAcross(button, "form") as HTMLFormElement | null);
  return queryAll<HTMLInputElement>(document, "input").some((input) => {
    const tokens = autocompleteTokens(input);
    return (
      input.type === "password" &&
      formOf(input) === form &&
      writable(input) &&
      presence(input) === "visible" &&
      !tokens.includes("new-password") &&
      !tokens.includes("one-time-code")
    );
  });
}
/** Input types a person types an account identifier or a code into. */
const textTypes = new Set(["text", "email", "tel", "number", "url"]);
/**
 * What a page that shows a later step's password input also asks for beside the password,
 * so the step may not start with its password alone (ADR 0049): `absent`, one of the
 * targets the step drops shows writable; `form-input`, another visible writable text input
 * shares the password input's form; `new-password`, the password input or another input of
 * its form (of the page outside forms, without one) is marked `new-password`, as on a
 * sign-up or password change form.
 */
function passwordAloneMiss(
  targets: readonly LoginTarget[],
  absent: readonly LoginTarget[],
): "absent" | "form-input" | "new-password" | undefined {
  const shown = (element: Element) => writable(element) && presence(element) === "visible";
  if (absent.some((target) => stillShown(target).some(shown))) return "absent";
  const own = new Set(
    targets
      .flatMap((target) => matches(target))
      .filter((element) => element instanceof HTMLInputElement),
  );
  // A password input outside any form counts every input outside a form as its form.
  const forms = new Set([...own].map(formOf));
  const newPassword = (input: HTMLInputElement) =>
    autocompleteTokens(input).includes("new-password");
  let miss: "form-input" | "new-password" | undefined;
  for (const input of queryAll<HTMLInputElement>(document, "input")) {
    const form = formOf(input);
    if (own.has(input) ? newPassword(input) : forms.has(form) && newPassword(input))
      return "new-password";
    // Outside a form, another text input, as a page's search box, tells nothing.
    if (
      !own.has(input) &&
      form !== null &&
      forms.has(form) &&
      textTypes.has(input.type) &&
      shown(input)
    )
      miss = "form-input";
  }
  return miss;
}
/**
 * Whether the page shows a visible password input, or one marked for a username or a
 * one-time code: the only pages without a recipe that may be sent for generation
 * (ADR 0016). A read-only one counts beside a software keyboard (`writable`, ADR 0067).
 */
export function showsSignIn(): boolean {
  return queryAll<HTMLInputElement>(document, "input").some((input) => {
    const tokens = autocompleteTokens(input);
    return (
      (input.type === "password" ||
        tokens.includes("username") ||
        tokens.includes("one-time-code")) &&
      writable(input)
    );
  });
}
/** Whether the signed-in extractor finds nothing to describe (`no-candidates`). */
export function describesNothing(): boolean {
  try {
    return (
      (extractSignedInObservation(document) as { reason?: unknown }).reason === "no-candidates"
    );
  } catch {
    // A page the extractor cannot read is not reported as describing something.
    return true;
  }
}
/**
 * Whether the signed-in extractor finds nothing to describe and the page shows no click
 * layer only either (`layersOnly`, ADR 0029 amendment of 2026-11-28): a judged page that
 * described nothing is reported once it shows either.
 */
export function describesNothingYet(): boolean {
  try {
    const result = extractSignedInObservation(document) as {
      reason?: unknown;
      layersOnly?: unknown;
    };
    return result.reason === "no-candidates" && result.layersOnly !== true;
  } catch {
    return true;
  }
}
/**
 * Whether every one of `modals`, the page's open modal dialogs when a watch began, is still
 * open ({@link openModals}): a watched login's page read again once one closes, as ANA's
 * confirmation of the sign-in in front of its closed sign-in dialog (ADR 0029 amendment of
 * 2026-12-10, #1674). None open never waits.
 */
export function modalsStillOpen(modals: readonly HTMLElement[]): boolean {
  const open = openModals(document);
  return modals.length > 0 && modals.every((modal) => open.includes(modal));
}
/**
 * Whether the page shows nothing yet, as a page still rendering in place (ADR 0026,
 * amendment of 2026-11-20): no visible text, in its own tree or its shadow trees, and
 * nothing the signed-in extractor would describe, as an icon control with only a label.
 */
export function showsNothing(): boolean {
  if ((document.body?.innerText ?? "").trim()) return false;
  const text = (root: ShadowRoot) =>
    Array.from(root.children).some(
      (child) => child instanceof HTMLElement && child.innerText.trim() !== "",
    );
  if (shadowRoots(document).some(text)) return false;
  return describesNothing();
}
/**
 * The sign-in inputs the page shows that a generated recipe can continue on after its final
 * `advance` step (ADR 0018), other than the inputs the recipe's own `targets` each find
 * alone: `password`, a visible writable password input; `identifier`, a visible writable
 * email input or one marked for a username or an email address; `signInIdentifier`, such an
 * input that is the page's only one to type into or has a password input in its form. Visible as the page's description reads it, so an input
 * hidden from assistive technology, transparent, tiny or moved before the page's start, as
 * a password input kept on an email form for the browser to fill, never counts. An input marked
 * `new-password` or `one-time-code`, and every input of a form that holds one, never
 * counts: a sign-up, password change or code form is not a sign-in page to continue on,
 * and a code page is judged instead (ADR 0027). Apart from these, `newPassword` says that the
 * page's only field is a password input marked `new-password` while the page reads as a
 * sign-in page, which only a login that typed its username just before goes on at (ADR 0018
 * amendment of 2026-12-25).
 */
export function credentialInputs(targets: readonly LoginMarkerTarget[]): {
  password: boolean;
  identifier: boolean;
  signInIdentifier: boolean;
  newPassword?: true;
} {
  // A target names the recipe's field only when it finds that one element alone, as a step
  // fills it: a test attribute an identifier input shares with the password input added
  // beside it names neither (issue #1413).
  const own = new Set(
    targets.flatMap((target) => {
      const found = matches(target);
      return found.length === 1 ? found : [];
    }),
  );
  const other = (input: HTMLInputElement) =>
    autocompleteTokens(input).some(
      (token) => token === "new-password" || token === "one-time-code",
    );
  const all = queryAll<HTMLInputElement>(document, "input");
  // A form's inputs include those tied to it by a `form` attribute and those in the shadow
  // trees of its components (ADR 0070).
  const otherForms = new Set(all.filter(other).map(formOf));
  const inputs = all.filter((input) => {
    if (own.has(input) || !writable(input) || presence(input) !== "visible" || other(input))
      return false;
    const form = formOf(input);
    return !(form && otherForms.has(form));
  });
  const names = (input: HTMLInputElement) =>
    input.type === "email" ||
    autocompleteTokens(input).some((token) => token === "username" || token === "email");
  const passwords = inputs.filter((input) => input.type === "password");
  const typed = inputs.filter((input) => !untyped.has(input.type));
  return {
    password: passwords.length > 0,
    identifier: inputs.some(names),
    // An identifier input that is the page's only input to type into, or that has a
    // password input in its form, asks for the account: one beside other inputs, as a
    // newsletter or invite field on a signed-in page, does not.
    signInIdentifier: inputs.some(
      (input) =>
        names(input) &&
        (typed.length === 1 || passwords.some((password) => formOf(password) === formOf(input))),
    ),
    ...(signInPage(document) ? { newPassword: true as const } : {}),
  };
}
export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/**
 * Resolves once the window loads, `signal` aborts or `limitMs` passed, whichever comes
 * first: the timer only bounds the wait for the `load` signal (ADR 0082).
 */
export function loadOrLimit(signal: AbortSignal, limitMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(loadTimer);
      removeEventListener("load", done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const loadTimer = setTimeout(done, limitMs);
    addEventListener("load", done);
    signal.addEventListener("abort", done);
  });
}
/**
 * How often at most the page watch checks a page that keeps changing (ADR 0082). A set
 * time that bounds the watch's work, not a wait for the page: the first change after a
 * quiet spell is checked at the next frame.
 */
export const checkGapMs = 100;
/**
 * How long a preparing fill waits for the page's own input handlers before checking that
 * the page accepted the values (ADR 0010). A set time still to be replaced (ADR 0082): a
 * page validator debounced by 100 ms or more would show its error only after a click.
 */
export const fillSettleMs = 500;
/**
 * What a first-visit page without a sign-in input is gets decided once its DOM has had no
 * change for `offerQuietMs`, or `offerWaitMs` after the wait began while it keeps changing
 * (ADR 0057). A sign-in input is still offered until `LOGIN_STEP_WAIT_MS` (ADR 0016).
 */
export const offerQuietMs = 1000;
export const offerWaitMs = 5000;
/**
 * A fill compared with the account the page shows, while the page shows no identifier
 * to compare with, waits until the document has loaded and its DOM has had no change for
 * `accountQuietMs`, or `accountWaitMs` while it keeps changing: Duolingo's sign-in shows its remembered account's address after the password
 * field (2026-10-23), and a check before it would pass. It ends `accountReserveMs` before
 * the operation expires, so a page that keeps changing is still compared and filled.
 */
export const accountQuietMs = 1000;
export const accountWaitMs = 5000;
export const accountReserveMs = 2000;
/**
 * How long the choice among several accounts waits at most for a page to be quiet when it
 * shows no address beside its password yet (ADR 0028 amendment of 2026-12-25): less than a
 * page's own passkey request waits for a login to start (`REQUEST_START_WAIT_MS`).
 */
export const siteAccountWaitMs = 2000;

/**
 * Calls `look` at the page's next frame after a DOM change in `document` or in a shadow
 * tree an earlier look found (ADR 0070), however many changes come before it and at most
 * once per `checkGapMs` (ADR 0082). `later` asks for a look as a change does; after
 * `stop`, no look runs.
 */
export function lookOnChange(
  document: Document,
  look: () => void,
): { later: () => void; stop: () => void } {
  let pending = false;
  let stopped = false;
  let lookedAt = Number.NEGATIVE_INFINITY;
  const observed = new WeakSet<ShadowRoot>();
  const run = () => {
    pending = false;
    if (stopped) return;
    lookedAt = Date.now();
    // Shadow trees attached since the last look are watched too.
    for (const root of shadowRoots(document))
      if (!observed.has(root)) {
        observed.add(root);
        changes.observe(root, pageWatch);
      }
    look();
  };
  const later = () => {
    if (pending || stopped) return;
    pending = true;
    const gap = lookedAt + checkGapMs - Date.now();
    if (gap <= 0) void nextFrame().then(run);
    else setTimeout(() => void nextFrame().then(run), gap);
  };
  const changes = new MutationObserver(later);
  changes.observe(document, pageWatch);
  return {
    later,
    stop: () => {
      stopped = true;
      changes.disconnect();
    },
  };
}
