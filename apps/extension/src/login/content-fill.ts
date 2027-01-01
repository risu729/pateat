import { SENT_CODE_HANDLER_SLOT } from "@pateat/contracts";
import { comparableAccounts, fillShowsOther, formAccounts, pageShowsOther } from "../page/accounts";
import { formOf, queryAll } from "../page/shadow";
import { writable } from "../page/target-state";
import { keypadOpen, keypadReaches } from "../page/keypad";
import { visible, watchCodeSubmission } from "../page/code-submission";
import { fillBaseline } from "../page/fill-checks";
import { formDestinations, passiveDestinations } from "../page/form-destination";
import { nextFrame } from "../page/frames";
import { claimFill, fillEditsReady, noteFillWrite } from "../page/fill-edits";
import {
  onlyAccountOther,
  shownAccountGone,
  destinationWatch,
  passiveKeeps,
  passiveRecheck,
  registrationGone,
  confirmOperation,
} from "./sign-in-fill-page";
import { settled } from "../page/quiet";
import { submittedPage } from "../page/sign-in-state";
import { declineTrust } from "../page/trust-choice";
import { maskedSecret } from "./inputs";
import { askCharacters } from "./content-characters";
import { sentCodeRefusal } from "./content-sent-code";
import { appCodeMiss, confirmCodeMiss } from "./content-confirm-code";
import {
  codeFillMiss,
  codePageMiss,
  pagePath,
  accountWaitMs,
  accountReserveMs,
  matches,
  isOnly,
  stillNames,
  submitButton,
  shownSubmit,
  accountQuietMs,
  readsSignIn,
  type Control,
} from "./content-dom";
import type { NativeStep } from "./content-native-step";
import { answerValue, fillForm, fillShape, type FillStep } from "./content-fill-form";
import { typeField, typeKeypad, typeSplitCode } from "./content-fill-typing";
import { settleCode, settleFill } from "./content-fill-settle";
import { forgetTyped, noteTyped } from "./content-retype";
import { phonesFor } from "./content-phone";

/** Runs a fill step: its checks, its typing, and the page's answer to the values. */
export async function fillStep(native: NativeStep, step: FillStep) {
  const { context, command, operation, answered, effects, fail, checks } = native;
  const { nativeCancelled, authorize, destinationRefusal, measureNext } = native;
  // A fill compared with the shown account, while the page shows nothing to compare
  // with, is compared just before its click instead when the background says one
  // follows (`accountAtPress`), so an account the page shows after its fields is
  // compared too (Duolingo, 2026-10-23); any other such fill, whose page may submit
  // without that click, waits for the page to settle (`accountQuietMs`).
  // A secret answer on a page after a login counts as the Hidden field it mostly is.
  const masked = command.values.some(
    ({ secret }) => maskedSecret(secret) || (secret === "answer" && confirmOperation(operation)),
  );
  let deferLater = false;
  if (command.account) {
    const first = step.fields[0] ? matches(step.fields[0].target) : [];
    const form =
      first.length === 1 && first[0] instanceof HTMLInputElement ? formOf(first[0]) : null;
    const targets = step.fields.flatMap((field) => matches(field.target));
    const comparable = comparableAccounts(
      formAccounts(document, form, targets),
      command.account.username,
      { masked },
    );
    if (comparable?.length === 0 && command.accountAtPress) deferLater = true;
    else if (comparable?.length === 0) {
      await settled(
        document,
        accountQuietMs,
        Math.min(Date.now() + accountWaitMs, operation.expiresAt - accountReserveMs),
      );
      if (nativeCancelled()) return fail("cancelled", "document-cancelled");
      if (Date.now() >= operation.expiresAt) return fail("cancelled", "operation-expired");
      if (step.path !== pagePath()) return fail("cancelled", "page-changed");
    }
  }
  const found = fillForm(native, step);
  if (found.refused) return found.refused;
  const { inputs, form, parts, groups, checked, usable, accepts, keypads } = found;
  for (const [index, field] of step.fields.entries())
    answerValue(
      inputs[index]!,
      command.values.find((entry) => entry.slot === field.slot)!,
    );
  // The form sends its values only to this document's origin, or to a destination
  // the background allows (ADR 0051); a passive fill's, through any submitter too, and so
  // a code's after the login, which only the person sends (ADR 0035, 2026-12-25).
  const passive = operation.signInFill === true || command.confirmCode !== undefined;
  const fillDestinations = () =>
    passive ? passiveDestinations(inputs) : formDestinations(inputs[0]!, "fill");
  const passiveCurrent = destinationWatch(
    { signInFill: passive },
    fillDestinations,
    checked.inputs,
  );
  const destinationMiss = async () => {
    const refused = await destinationRefusal(fillDestinations);
    if (!refused) return undefined;
    return refused === "document-cancelled" || refused === "operation-expired"
      ? fail("cancelled", refused)
      : fail("structural-mismatch", refused);
  };
  const elsewhere = await destinationMiss();
  if (elsewhere) return elsewhere;
  if (
    step.fields.some(
      (field, index) =>
        !accepts(
          inputs[index]!,
          index,
          command.values.find((entry) => entry.slot === field.slot)!.secret,
        ),
    )
  )
    return fail("structural-mismatch", "secret-refused");
  // A whole phone number is written as its input takes it, or fills nothing (ADR 0061).
  const phones = phonesFor(
    inputs,
    step.fields.map((field) => command.values.find((entry) => entry.slot === field.slot)!),
  );
  if (!phones) return fail("value-mismatch", "phone-country");
  // A secret goes only to the account the page shows, when it shows one (owner
  // decision, 2026-10-11). The comparison stays in this content script. A page that
  // showed no identifier yet is compared just before the next click instead
  // (`deferredAccount`, ADR 0049 amendment of 2026-11-03).
  if (
    shownAccountGone(document, operation, command) ||
    onlyAccountOther(document, operation, command, masked)
  )
    return fail("wrong-account");
  if (command.account) {
    if (deferLater) {
      const earlier = context.deferredAccount;
      if (earlier) earlier.username = "";
      context.deferredAccount = {
        username: command.account.username,
        masked,
        form,
        inputs: [...(earlier?.inputs ?? []), ...checked.inputs],
        ...(command.accountSwitch ? { accountSwitch: command.accountSwitch } : {}),
        ...(command.otherSwitch ? { otherSwitch: true as const } : {}),
      };
      command.account.username = "";
    } else {
      const fill = { form, inputs: checked.inputs, username: command.account.username, masked };
      const other =
        fillShowsOther(document, fill) ||
        // A page that may send itself leaves no time to see whose it is.
        ((command.codeStart ?? command.confirmCode ?? command.appCode ?? command.goesOn) !==
          undefined &&
          pageShowsOther(document, fill.username, { masked }));
      command.account.username = fill.username = "";
      if (other) return checks.otherAccount(command);
    }
  }
  const shape = fillShape(native, step, found);
  if (shape.refused) return shape.refused;
  const { buttonless, split, fits } = shape;
  // Only the characters at the positions the page names now, from the background; none
  // fills nothing (ADR 0091).
  const characters = await askCharacters(groups, answered, context.token, operation);
  if (!(characters instanceof Map)) return fail("value-mismatch", characters.detail);
  // A keypad that already shows its keys must show exactly one for each character of
  // its value before anything is typed, in any field (ADR 0067). One that
  // opens when its field is pressed is checked once it opens.
  if (
    step.fields.some((field, index) => {
      const keypad = keypads[index];
      const value = command.values.find((entry) => entry.slot === field.slot)!.value;
      return keypad && keypadOpen(keypad) && !keypadReaches(keypad, value);
    })
  )
    return fail("value-mismatch", "keypad-key-missing");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) return fail("structural-mismatch", "unsupported-input");
  // Why a field must not be filled now, read in the task that writes to the page.
  const fieldMiss = (index: number): ReturnType<typeof fail> | undefined => {
    const field = step.fields[index]!;
    const input = inputs[index]!;
    const value = command.values.find((entry) => entry.slot === field.slot)!;
    if (
      nativeCancelled() ||
      pagePath() !== step.path ||
      // Every field is looked up once more before the first value goes in; what is typed may
      // then change what the form says (`stillNames`).
      !(effects.mutated
        ? stillNames(field.target, input)
        : step.fields.every((other, at) => isOnly(matches(other.target), inputs[at]!))) ||
      !usable(input, index) ||
      formOf(input) !== form ||
      !accepts(input, index, value.secret) ||
      !fits(input, value)
    )
      return fail(
        "cancelled",
        nativeCancelled()
          ? "document-cancelled"
          : pagePath() !== step.path
            ? "page-changed"
            : "field-changed",
      );
    if (step.signInPage && !readsSignIn(input, step.signInPage))
      return fail("structural-mismatch", "not-sign-in");
    // A code sent to the person goes only into its empty input, on a page that still
    // says it was sent, while the person typed nothing there, read in the task that
    // types it (ADR 0092).
    const refused =
      field.slot === SENT_CODE_HANDLER_SLOT
        ? sentCodeRefusal(context, input, (command.codeChosen ?? command.confirmCode) !== undefined)
        : undefined;
    if (refused) return fail("value-mismatch", refused);
    // After the login, the page is read as when its field was found: it still shows this
    // field alone (ADR 0035 amendment of 2026-12-25).
    const confirmMiss = command.confirmCode && confirmCodeMiss(input);
    if (confirmMiss) return fail("value-mismatch", confirmMiss);
    const appMiss =
      command.appCode && input instanceof HTMLInputElement && appCodeMiss(input, command.appCode);
    if (appMiss) return fail("value-mismatch", appMiss);
    // A login that started at this page types only what it could start for now: the page
    // may have changed while the code was awaited (ADR 0049 amendment of 2026-12-24).
    const startMiss =
      command.codeStart && input instanceof HTMLInputElement
        ? codeFillMiss(input, command.codeStart, command.code?.submit)
        : undefined;
    if (startMiss) return fail("value-mismatch", startMiss);
    // The person's own steps led here, so the page may ask for the code of something else
    // than the sign-in (ADR 0092 amendment of 2026-12-24).
    const codeButton = command.code?.submit;
    if (
      command.codeChosen === "person" &&
      input instanceof HTMLInputElement &&
      codePageMiss(input, codeButton && matches(codeButton)[0])
    )
      return fail("value-mismatch", "code-page");
    return undefined;
  };
  // A code's page may also ask whether to know this browser again: it is answered before the
  // code's watch starts. Once the page took the choice, the form's destination and the field are
  // checked again (ADR 0092 amendment of 2026-12-25). After the login the choice stays the
  // person's, who sends the form.
  if (command.code && !command.confirmCode && inputs[0] instanceof HTMLInputElement) {
    const miss = fieldMiss(0);
    if (miss) return miss;
    // The choice puts no value in: a page that then fails a check took no code.
    if (declineTrust(inputs[0])) {
      await nextFrame();
      const moved = await destinationMiss();
      if (moved) return moved;
    }
  }
  // Messages already shown are not the page's answer to this fill.
  const baseline = step.effect === "prepare" ? fillBaseline(split ?? checked.inputs) : undefined;
  // A code field fills alone; its watch starts before the code goes in (ADR 0027).
  const code =
    command.code?.submit && step.effect === "prepare" && step.fields.length === 1
      ? watchCodeSubmission(
          inputs[0] as HTMLInputElement,
          step.fields[0]!.target,
          command.code.submit,
          step.path,
        )
      : undefined;
  if (command.code && !code && !buttonless && !command.confirmCode)
    return fail("structural-mismatch", "code-watch-failed");
  // Once the code's last character went in, the page has it: a page that then disables,
  // clears or removes the input, or leaves the path, has taken the code. A character the
  // page kept out of an input it still shows as it was refuses the code as before.
  let codeIn = false;
  const lastIn = () => {
    codeIn = true;
  };
  const goesOn = command.confirmCode ?? command.goesOn;
  const taken = (input: Control, stopped: string) =>
    codeIn &&
    (stopped !== "refused" || !input.isConnected || !writable(input) || input.value === "");
  let retypable = false;
  try {
    if (passive) {
      const stop = await passiveRecheck(authorize, passiveCurrent);
      if (stop) return fail("cancelled", stop);
      if (operation.signInFill && !fillEditsReady(window))
        return fail("cancelled", "document-cancelled");
      if (registrationGone(document, operation, inputs)) return fail("cancelled", "field-changed");
    }
    for (const [index, field] of step.fields.entries()) {
      const input = inputs[index]!;
      // A preparing fill lets the page's handlers for the previous field run first.
      // eslint-disable-next-line no-await-in-loop
      if (index > 0 && step.effect === "prepare") await nextFrame();
      // Each mutation repeats scope/connected checks; events and the wait between
      // fields may change the page.
      const value = command.values.find((entry) => entry.slot === field.slot)!;
      if (!passiveCurrent()) return fail("cancelled", "form-changed");
      const miss = fieldMiss(index);
      if (miss) return miss;
      const sentCode = field.slot === SENT_CODE_HANDLER_SLOT;
      const own = parts.get(input);
      const group = groups.get(input);
      const all = own ?? group?.members ?? split ?? [input];
      if (
        operation.signInFill &&
        passiveKeeps(window, operation, all, value.secret, () =>
          claimFill(window, input, operation.attemptId, operation.stepIndex, field.slot),
        )
      ) {
        value.value = "";
        continue;
      }
      // An advance's next step is measured in this task, just before its first input,
      // and so is what the page shows before an effect (ADR 0029).
      if (index === 0) {
        measureNext();
        if (step.effect !== "prepare")
          context.submitted = submittedPage(
            document,
            checked.inputs.filter((entry) => entry instanceof HTMLInputElement),
          );
      }
      // Mark uncertainty before calling into DOM/page code, including a throwing setter.
      effects.mutated = true;
      for (const part of all) noteFillWrite(window, part);
      if (
        !context.shownBefore &&
        (!context.submitsTaken || checked.inputs.every((other) => !other.value))
      ) {
        for (const other of queryAll(document, "button, input"))
          if (submitButton(other) && visible(other) && !context.submitsBefore.get(other))
            context.submitsBefore.set(
              other,
              document.readyState === "complete" && shownSubmit(other),
            );
        context.submitsTaken = true;
      }
      context.shownBefore ??= new WeakSet(
        queryAll<HTMLInputElement>(document, "input").filter(
          (other) => other.type === "password" && writable(other),
        ),
      );
      // Only an identifier is ever typed again, and only one the page can't take as complete
      // by its length: a page may submit a whole value by itself (`retypeForButton`).
      if (
        index === step.fields.length - 1 &&
        step.effect === "prepare" &&
        !passive &&
        !command.code &&
        !sentCode &&
        !value.secret &&
        !own &&
        !group &&
        input instanceof HTMLInputElement &&
        !(input.maxLength >= 0 && value.value.length >= input.maxLength)
      )
        noteTyped(context, input, value.value);
      const phone = phones.get(input);
      // Of several fields, only the last one's end says that the page has them all.
      const whole = buttonless || (goesOn && index === step.fields.length - 1);
      const typed = whole ? lastIn : code?.typed;
      const typing = { field, index, input, value, sentCode, typed, taken, code, phone };
      let failed: ReturnType<typeof fail> | undefined;
      if (split) {
        // eslint-disable-next-line no-await-in-loop
        failed = await typeSplitCode(native, found, shape, split, typing, setter);
      } else if (keypads[index]) {
        // eslint-disable-next-line no-await-in-loop
        failed = await typeKeypad(native, found, typing, passiveCurrent);
      } else if (step.effect === "prepare" || buttonless) {
        // eslint-disable-next-line no-await-in-loop
        failed = await typeField(native, found, shape, typing, characters, passiveCurrent, setter);
      } else {
        // An advance or a submission through the page's own event gets that one event
        // alone, with no focus, keys or blur that could run its effect again.
        if (!(input instanceof HTMLInputElement))
          return fail("structural-mismatch", "unsupported-input");
        context.filled.add(input);
        setter.call(input, value.value);
        input.dispatchEvent(new Event(step.event!, { bubbles: true }));
      }
      if (failed) return failed;
      value.value = "";
    }
    // A fill that submits through its own event ends what the next click checks.
    if (step.effect !== "prepare") context.forgetFills();
    if (code && baseline) return await settleCode(native, found, shape, code, baseline);
    // A page after the login that took the code may leave or send its form by itself: that is
    // no refusal of what was typed (ADR 0035 amendments of 2026-12-25 and 2026-12-31).
    if (baseline && !(goesOn && codeIn)) {
      const failed = await settleFill(native, found, baseline);
      if (failed) return failed;
      // What was typed may have made the page show another form's words.
      if (step.signInPage && !readsSignIn(inputs[0], step.signInPage))
        return fail("structural-mismatch", "not-sign-in");
    }
    retypable = !effects.keyPressed;
    // Only a confirmation fill reads `mutation` on success (confirm-fill.ts).
    return { ok: true, mutation: effects.mutated ? "possible" : "none" };
  } finally {
    code?.stop();
    if (!retypable) forgetTyped(context);
  }
}
