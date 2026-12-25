import { SENT_CODE_HANDLER_SLOT, type LoginStep } from "@pateat/contracts";
import { formOf } from "../page/shadow";
import { codeMarked, keyable, writable } from "../page/target-state";
import { besideKeypad, locateKeypad } from "../page/keypad";
import { splitCodeInputs, unmarkedDigit } from "../page/code-submission";
import { inputValueMismatch } from "../page/fill-checks";
import { presence } from "../observation/extract";
import { takesConfirmCode } from "../page/confirm-code";
import { acceptsSecret } from "./inputs";
import { splitFieldParts, splitFits, withParts } from "./content-split-identifier";
import { characterFields, characterTakes, fieldAccepts } from "./content-characters";
import { signInSlot } from "./wire";
import type { ExecuteCommand } from "./content-command";
import { sentCodeLetters } from "./content-sent-code";
import { matches, stillAsks, takes, type Control, fitsControl } from "./content-dom";
import type { NativeStep } from "./content-native-step";

/** A step that fills one form's fields. */
export type FillStep = Extract<LoginStep, { kind: "fill" }>;

/** One value a fill's command carries. */
export type FillValue = ExecuteCommand["values"][number];

/**
 * Makes a Hidden field's value the answer to a secret question where `input` takes no Hidden
 * value but may take such an answer, and asks the question the field is named after (ADR 0061
 * amendment of 2026-12-25). The question stays with the value, so the typing checks it again;
 * any other Hidden value keeps ADR 0013's rule and names no question.
 */
export function answerValue(input: Control, value: FillValue): void {
  if (value.secret !== "hidden" || value.question === undefined) return;
  const answer = value.value.trim();
  if (
    answer &&
    !acceptsSecret(input, "hidden") &&
    acceptsSecret(input, "answer") &&
    stillAsks(input, value.question)
  ) {
    value.secret = "answer";
    value.value = answer;
  } else delete value.question;
}

/**
 * The inputs a fill's values go into, read from the page in one task: one form's (or only
 * inputs outside any form), each taking its own value, with a split identifier's parts,
 * a secret's chosen characters and each field's keypad. Any mismatch is `refused` before
 * anything is filled.
 */
export function fillForm({ command, operation, fail }: NativeStep, step: FillStep) {
  // Resolve every target first so a partial/ambiguous mapping never causes partial fill.
  const inputs = step.fields.map((field) => {
    const found = matches(field.target);
    return found.length === 1 ? found[0] : undefined;
  });
  // A field entered on the page's keypad may be read-only (ADR 0067); a split
  // date's part may be a select (ADR 0061); every other value goes into an input.
  const secretOf = (index: number) =>
    command.values.find((entry) => entry.slot === step.fields[index]!.slot)?.secret;
  // A username or password never goes into a code input (issue #1413). A secret's
  // chosen characters go into inputs or selects (ADR 0091).
  const usable = (input: Element | undefined, index: number) =>
    (step.fields[index]!.keypad
      ? keyable(input)
      : step.fields[index]!.characters
        ? characterTakes(input)
        : takes(input, secretOf(index))) &&
    !(signInSlot(step.fields[index]!.slot) && codeMarked(input)) &&
    !(operation.signInFill && codeMarked(input));
  if (inputs.some((input, index) => !usable(input, index)))
    return { refused: fail("structural-mismatch", "target-missing") };
  // The other parts of an identifier split over several inputs, found from the first,
  // each as the recipe says (ADR 0089).
  const parts = splitFieldParts(step.fields, inputs);
  if (!parts) return { refused: fail("structural-mismatch", "split-mismatch") };
  // And a secret's chosen characters, with the positions the page names (ADR 0091).
  const groups = characterFields(step.fields, inputs);
  if (!groups) return { refused: fail("structural-mismatch", "characters-mismatch") };
  const accepts = (input: Control, index: number, secret: ReturnType<typeof secretOf>) =>
    fieldAccepts(step.fields[index]!, input, secret) ||
    // After the login the page may name a longer input a code's (ADR 0035, 2026-12-25).
    (command.confirmCode !== undefined &&
      secret === "otp" &&
      input instanceof HTMLInputElement &&
      takesConfirmCode(input));
  // Each field's keypad, which holds the keys, shown or not yet.
  const keypadOf = (index: number) => {
    const field = step.fields[index]!;
    const input = inputs[index] as HTMLInputElement;
    const keypad = field.keypad && locateKeypad(document, field.keypad, input);
    return keypad && besideKeypad(keypad, input) ? keypad : undefined;
  };
  const keypads = step.fields.map((field, index) =>
    field.keypad ? (keypadOf(index) ?? null) : undefined,
  );
  if (keypads.includes(null)) return { refused: fail("structural-mismatch", "keypad-missing") };
  // A split code's digits and an effectful fill's event never go through a keypad.
  if (keypads.some(Boolean) && (command.code || step.effect !== "prepare"))
    return { refused: fail("structural-mismatch", "unsupported-input") };
  if (
    command.values.length !== step.fields.length ||
    step.fields.some(
      (field) => command.values.filter((entry) => entry.slot === field.slot).length !== 1,
    )
  )
    return { refused: fail("structural-mismatch", "unexpected-values") };
  // Each field has its own input: two locators that name one input would leave only
  // the second value in it, and the form would be sent with the wrong value.
  if (new Set(inputs).size !== inputs.length)
    return { refused: fail("structural-mismatch", "fields-shared") };
  // One step fills one form (or only inputs outside any form), and secrets only fit their inputs.
  const writableInputs = inputs as Control[];
  const form = formOf(writableInputs[0]!);
  if (writableInputs.some((input) => formOf(input) !== form))
    return { refused: fail("structural-mismatch", "fields-split") };
  // Every input the values go in, a split identifier's parts included (ADR 0089).
  const checked = withParts(writableInputs, [...parts, ...groups.entries()]);
  return {
    refused: undefined,
    inputs: writableInputs,
    form,
    parts,
    groups,
    checked,
    usable,
    accepts,
    keypads,
    keypadOf,
  };
}

/** What `fillForm` found. */
export type FillForm = Extract<ReturnType<typeof fillForm>, { refused: undefined }>;

/**
 * How a fill's values go into its inputs, read from the page in one task: a `totp`
 * handler's code whole or one digit per input, and whether every value fits (ADR 0010).
 */
export function fillShape(
  { command, fail }: NativeStep,
  step: FillStep,
  { inputs: writableInputs, parts, groups }: FillForm,
) {
  // A `totp` handler without a button types its code as the submission: the page
  // submits it once it is in (ADR 0027 amendment of 2026-10-23).
  const buttonless =
    command.code !== undefined &&
    command.code.submit === undefined &&
    step.effect === "submit" &&
    step.fields.length === 1;
  // A `totp` handler's code split into one input per digit goes in one digit per
  // input (ADR 0027, owner decision 2026-10-12 19:21 UTC). An input the page's
  // description leaves out, as a honeypot hidden from assistive technology, moved
  // off the screen, transparent or tiny, is not counted, as the service never saw it
  // (ADR 0027 amendment of 2026-11-07).
  const codeStep =
    command.code !== undefined &&
    (step.effect === "prepare" || buttonless) &&
    step.fields.length === 1;
  const described = (input: HTMLInputElement) => writable(input) && presence(input) === "visible";
  const split = codeStep
    ? splitCodeInputs(
        writableInputs[0] as HTMLInputElement,
        command.values[0]!.value.length,
        described,
      )
    : undefined;
  // Nor is a code typed whole into the first of inputs that would split a code once
  // the form's other inputs are left out, or that split a code of another length, as
  // the item's code for a site that asks for more or fewer digits: that input keeps
  // one digit.
  if (
    codeStep &&
    !split &&
    [4, 5, 6, 7, 8].some((length) =>
      splitCodeInputs(
        writableInputs[0] as HTMLInputElement,
        length,
        (input) => described(input) && unmarkedDigit(input),
      ),
    )
  )
    return { refused: fail("value-mismatch") };
  // Nor into a code named by its boxes unless every one of them takes a character, as while
  // the page locks another.
  const target = step.fields[0]?.target;
  if (codeStep && target?.by === "code-boxes" && split?.length !== Number(target.value))
    return { refused: fail("value-mismatch") };
  // Which shape its digits keep is decided once, from its inputs as found: one-digit
  // inputs the TOTP fill rule takes, or the shape without `maxlength`.
  const unmarked =
    split !== undefined &&
    !split.every((digit) => digit.maxLength === 1 && acceptsSecret(digit, "otp"));
  const fits = (input: Control, value: (typeof command.values)[number]) =>
    split
      ? split.every((digit, index) => inputValueMismatch(digit, value.value[index]!) === undefined)
      : parts.has(input)
        ? splitFits(parts.get(input)!, value.value)
        : groups.has(input) || fitsControl(input, value);
  // A sent code with a letter goes only into inputs that take letters (ADR 0092).
  const sentValue = command.values.find((entry) => entry.slot === SENT_CODE_HANDLER_SLOT);
  const letters =
    sentValue && step.fields.length === 1
      ? sentCodeLetters(
          split ??
            (writableInputs as Control[]).filter((input) => input instanceof HTMLInputElement),
          sentValue.value,
        )
      : undefined;
  if (letters) return { refused: fail("value-mismatch", letters) };
  // Every value must fit its input before anything is filled (ADR 0010).
  if (
    step.fields.some(
      (field, index) =>
        !fits(
          writableInputs[index]!,
          command.values.find((entry) => entry.slot === field.slot)!,
        ),
    )
  )
    return { refused: fail("value-mismatch") };
  return { refused: undefined, buttonless, split, unmarked, fits };
}

/** What `fillShape` found. */
export type FillShape = Extract<ReturnType<typeof fillShape>, { refused: undefined }>;
