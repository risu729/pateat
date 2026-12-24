import { isButton, modalOf, openModals } from "../page/text";
import { pressElement } from "../page/script-url-click";
import { closestAcross, formOf, inputsOf, queryAll } from "../page/shadow";
import { keyable, passwordChoice, pressable, targetCheck, writable } from "../page/target-state";
import { authenticatorChoice } from "../page/authenticator-choice";
import { unreadyForm } from "../page/fill-checks";
import { clickDestinations } from "../page/form-destination";
import { listChoice } from "../page/account-list";
import { passedCaptcha, showsCaptcha, submittedPage } from "../page/sign-in-state";
import { codePageMiss, pagePath, matches } from "./content-dom";
import type { LoginStep } from "@pateat/contracts";
import type { NativeStep } from "./content-native-step";

/** Presses a click step's element, once every check of the page around it passed. */
export async function clickStep(native: NativeStep, step: Extract<LoginStep, { kind: "click" }>) {
  const { context, command, operation, effects, fail, checks } = native;
  const { nativeCancelled, destinationRefusal, measureNext } = native;
  const waited = await checks.deferredLoad();
  if (waited) return waited;
  let element: HTMLElement | undefined;
  // A disabled button left to the person beside an unsolved CAPTCHA (ADR 0029, S4).
  let leftForCaptcha = false;
  if (command.list) {
    // A chooser's click on its list goes where the list's choice is now (ADR 0028).
    const choice = listChoice(document, command.list);
    command.list.username = "";
    command.list.others.fill("");
    element = choice.click === command.list.click ? choice.element : undefined;
    if (!element) return fail("structural-mismatch", "target-missing");
  } else {
    // A control named by its accessible name may be a link to a fragment of the page
    // only as a `password` handler's button (ADR 0048 amendment of 2026-10-19), and a
    // route step's click by that name presses a native button alone (2026-10-23). A
    // click layer is pressed only while it shows the step's text (ADR 0090).
    const named = step.target.by === "accessible-name";
    const fragment = named && command.passwordChoice === true;
    const [only, other] = matches(step.target);
    const pressed = other === undefined && pressable(only, { fragment, shows: step.shows });
    // A control the page keeps disabled beside a CAPTCHA the person has not solved is
    // left to them below, as a pressable one under it is, and never pressed even once
    // the CAPTCHA passed meanwhile (ADR 0029, S4, amendment of 2026-12-19).
    const disabled =
      !pressed &&
      other === undefined &&
      only instanceof HTMLElement &&
      (only.matches(":disabled") || only.getAttribute("aria-disabled") === "true") &&
      targetCheck(document, step.target, "clickable") === "not-clickable" &&
      showsCaptcha(document) &&
      !passedCaptcha(document);
    leftForCaptcha = disabled;
    const target = pressed || disabled ? only : undefined;
    if (!target || (named && !command.passwordChoice && !isButton(target)))
      return fail("structural-mismatch", "target-missing");
    // A `password` handler's button whose text no longer names the password, as one
    // the page rendered again with other text, is never pressed (ADR 0048).
    if (command.passwordChoice && !passwordChoice(target, { fragment }))
      return fail("structural-mismatch", "target-missing");
    // Likewise an `authenticator` handler's button whose text no longer names an
    // authenticator app's code (ADR 0081).
    if (command.authenticatorChoice && !authenticatorChoice(target))
      return fail("structural-mismatch", "target-missing");
    element = target;
  }
  // A click that submits a form sends it, through the button's own `formaction` too,
  // only to this document's origin or a destination the background allows (ADR 0051),
  // also when the element sits inside the submit button or labels it. Any other click
  // submits no form.
  const clicked = element;
  const submitRefused = await destinationRefusal(() => clickDestinations(clicked));
  if (submitRefused === "document-cancelled" || submitRefused === "operation-expired")
    return fail("cancelled", submitRefused);
  if (submitRefused) return fail("structural-mismatch", submitRefused);
  // The click's form's inputs, or the page's for an element outside a form.
  const form = isButton(element)
    ? formOf(element)
    : (closestAcross(element, "form") as HTMLFormElement | null);
  const formInputs = form
    ? inputsOf(form, document)
    : queryAll<HTMLInputElement>(document, "input");
  const fills = context.filled;
  // A button named by its text within the sign-in form is pressed only in a form this
  // attempt filled, never another's that became the only match, as when the filled
  // form's password was hidden or retyped (ADR 0072 amendment of 2026-11-17); one
  // outside every form only in the open modal dialog of an input this attempt filled
  // (amendment of 2026-12-09).
  if (
    step.target.by === "password-form-text" &&
    !(form
      ? formInputs.some((input) => fills.has(input))
      : filledInModal(element, formInputs, fills))
  )
    return fail("structural-mismatch", "target-missing");
  const choices = context.chosen;
  const passwordsBefore = context.shownBefore;
  // The next fills are checked against the next click.
  context.forgetFills();
  // A select a split date's part was chosen in must still show that option, which
  // the form-change check below cannot read (ADR 0061).
  if (
    choices.some(([select, option]) => !select.isConnected || select.selectedOptions[0] !== option)
  )
    return fail("cancelled", "field-changed");
  // A keypad field Pateat filled is read-only, and still a sign-in input of the form
  // (ADR 0067).
  const keyed = new Set(
    formInputs.filter((input) => !writable(input) && fills.has(input) && keyable(input)),
  );
  const signIn = (input: HTMLInputElement) => writable(input) || keyed.has(input);
  // The page changed the form under the fill: never send it without its values.
  if (
    unreadyForm(formInputs, {
      filled: (input) => fills.has(input),
      shownBefore: (input) => passwordsBefore?.has(input) === true,
      writable: signIn,
      submit: step.purpose === "submit",
    })
  )
    return fail("structural-mismatch", "form-changed");
  const other = checks.clickOther(element) ?? checks.deferredOther(step.purpose === "submit");
  if (other) return other;
  // The page of a login that started at its code may have changed since the code went in, as
  // while its button waited to be enabled (ADR 0049 amendment of 2026-12-24).
  if (command.codeStart) {
    const code = formInputs.find((input) => fills.has(input));
    if (!code || codePageMiss(code, element)) return fail("structural-mismatch", "code-page");
  }
  // An advance's next step is measured in this task, just before the click, and so
  // is what the page shows before it (ADR 0029).
  measureNext();
  context.submitted = submittedPage(document, formInputs.filter(signIn), keyed);
  // A CAPTCHA the page shows and that has not passed is left to the person, who
  // presses the button after solving it; the background reads the page as after a
  // click (ADR 0029, S4).
  if (!command.list && (leftForCaptcha || (showsCaptcha(document) && !passedCaptcha(document))))
    return fail("captcha");
  effects.mutated = true;
  // The page may change between the press's events, as the fill's checks allow for:
  // a press the page stopped after `pointerdown` may have acted as the click, so it is
  // answered as made; one the moving events already stopped clicked nothing.
  const pressing = () =>
    !nativeCancelled() && pagePath() === step.path && Date.now() < operation.expiresAt;
  if ((await pressElement(element, pressing)) === "missed")
    return nativeCancelled()
      ? fail("cancelled", "document-cancelled")
      : pagePath() !== step.path
        ? fail("cancelled", "page-changed")
        : Date.now() >= operation.expiresAt
          ? fail("cancelled", "operation-expired")
          : fail("structural-mismatch", "target-missing");
  return { ok: true, mutation: "possible" };
}

/**
 * Whether `element`, outside every form, sits in an open modal dialog that is also the
 * innermost around one of `inputs` this attempt filled (`modalOf`, ADR 0072 amendment of
 * 2026-12-09).
 */
function filledInModal(
  element: Element,
  inputs: readonly HTMLInputElement[],
  fills: { has: (input: HTMLInputElement) => boolean },
): boolean {
  const open = openModals(element.ownerDocument);
  const modal = modalOf(element, open);
  return (
    modal !== undefined &&
    inputs.some((input) => fills.has(input) && modalOf(input, open) === modal)
  );
}
