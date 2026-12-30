import type { LoginTarget } from "@pateat/contracts";
import { clickElement, submitForm } from "../page/script-url-click";
import { containsAcross, formOf, inputsOf, queryAll } from "../page/shadow";
import { writable } from "../page/target-state";
import { unreadyForm } from "../page/fill-checks";
import { clickDestinations, formDestinations } from "../page/form-destination";
import { nodeProperty } from "../page/form-native";
import { submittedPage, unsolvedCaptcha } from "../page/sign-in-state";
import { pictureCheck } from "../page/picture-check";
import { pagePath, matches, shownSubmit, submitButton } from "./content-dom";
import type { NativeStep } from "./content-native-step";
import { watchResponses } from "./content-responses";

/**
 * Submits the form of `target`, the field the fill just before typed last, as pressing
 * Enter there does (ADR 0064): a click on the form's default button, its first submit
 * button in tree order, or `requestSubmit()` when it has none, as the official
 * auto-submit falls back to. Enter on a disabled default button submits nothing, and
 * a default button that showed when a fill began (`submitsBefore`), which the
 * generation could have named, or one only associated with the form from outside it,
 * is never pressed; one that was transparent then, or while the page still loaded, is
 * pressed only while it does not show, as SmartEX's under the drawing its script lays
 * over it (#2039). A page still loading is waited for first (`deferredLoad`), since a
 * form whose button it does not show may take a submit only once its scripts ran at
 * `load`, as SmartEX's does. The page's own validation must pass, and the checks of a
 * click run first: the destination (ADR 0051), the form still holding its fills, and a
 * CAPTCHA left to the person, who then presses Enter or the button.
 */
export async function pressEnter(native: NativeStep, target: LoginTarget, submit: boolean) {
  const { context, command, step, effects, fail, checks, destinationRefusal, measureNext } = native;
  const waited = await checks.deferredLoad(true);
  if (waited) return waited;
  const found = matches(target);
  const field = found.length === 1 ? found[0] : undefined;
  const form = writable(field) ? formOf(field) : null;
  if (!writable(field) || !context.filled.has(field) || !form)
    return fail("structural-mismatch", "target-missing");
  // The first submit button of the form (`formOf`, a component's across its host) in
  // composed order; `form.elements` leaves out image inputs and components' buttons.
  const defaultButton = () =>
    queryAll(document, "button, input").find(
      (element): element is HTMLButtonElement | HTMLInputElement =>
        submitButton(element) && formOf(element) === form,
    );
  const button = defaultButton();
  if (
    button &&
    (button.matches(":disabled") ||
      context.submitsBefore.get(button) ||
      (context.submitsBefore.has(button) && shownSubmit(button)) ||
      !containsAcross(form, button))
  )
    return fail("structural-mismatch", "target-missing");
  // A form whose picture's characters are still missing is left to the person below, also where
  // the page requires them (ADR 0029 amendment of 2026-12-30).
  const leftForPicture = pictureCheck(inputsOf(form, document)) === "empty";
  // Named controls hide a form's own members, inherited ones too (`form-native.ts`).
  if (
    !leftForPicture &&
    !Element.prototype.hasAttribute.call(form, "novalidate") &&
    !button?.formNoValidate &&
    !HTMLFormElement.prototype.checkValidity.call(form)
  )
    return fail("fill-rejected", "form-invalid");
  const refused = await destinationRefusal(() =>
    button ? clickDestinations(button) : formDestinations(field, "fill"),
  );
  if (refused === "document-cancelled" || refused === "operation-expired")
    return fail("cancelled", refused);
  if (refused) return fail("structural-mismatch", refused);
  if (pagePath() !== step.path) return fail("cancelled", "page-changed");
  // The page may have changed the form while the background answered.
  if (
    !nodeProperty(form, "isConnected") ||
    formOf(field) !== form ||
    defaultButton() !== button ||
    button?.matches(":disabled")
  )
    return fail("structural-mismatch", "form-changed");
  const formInputs = inputsOf(form, document);
  const fills = context.filled;
  const passwordsBefore = context.shownBefore;
  context.filled = new WeakSet();
  context.shownBefore = undefined;
  if (
    unreadyForm(formInputs, {
      filled: (input) => fills.has(input),
      shownBefore: (input) => passwordsBefore?.has(input) === true,
      writable,
      submit,
    })
  )
    return fail("structural-mismatch", "form-changed");
  const other = checks.deferredOther(submit);
  if (other) return other;
  measureNext();
  context.submitted = submittedPage(document, formInputs.filter(writable));
  if (leftForPicture || unsolvedCaptcha(document, formInputs)) return fail("captcha");
  effects.mutated = true;
  if (command.responses) watchResponses(context, command.responses, button ?? field);
  if (button) clickElement(button);
  else submitForm(form);
  return { ok: true, mutation: "possible" } as const;
}
