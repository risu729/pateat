import { formOf } from "../page/shadow";
import { keyable, writable } from "../page/target-state";
import { besideKeypad, findKeypad, keypadOpen } from "../page/keypad";
import { typeOnKeypad } from "../page/keypad-typing";
import { letterBox } from "../page/code-boxes";
import { unmarkedDigit } from "../page/code-submission";
import { inputValueMismatch } from "../page/fill-checks";
import { typeValue } from "../page/enter-value";
import { nextFrame } from "../page/frames";
import { confirmOperation, untouched } from "./sign-in-fill-page";
import { sendMessage } from "../messaging/protocol";
import { acceptsSecret } from "./inputs";
import { typeSplit } from "./content-split-identifier";
import { typeCharacters } from "./content-characters";
import { chooseFor } from "../page/choice-radio";
import { sentCodeTyped } from "./content-sent-code";
import {
  pagePath,
  matches,
  takes,
  type Control,
  isOnly,
  stillNames,
  stillAsks,
  readsSignIn,
  enter,
} from "./content-dom";
import type { NativeStep } from "./content-native-step";
import type { PhoneChoice } from "./content-phone";
import type { FillForm, FillShape, FillStep, FillValue } from "./content-fill-form";

/** One field of a fill to type. The caller ran its checks just before, in the same task. */
export interface FieldTyping {
  field: FillStep["fields"][number];
  index: number;
  input: Control;
  value: FillValue;
  /** The value is a code sent to the person (ADR 0092). */
  sentCode: boolean;
  /** Called once the last character of a code is in, just before its `input` event. */
  typed: (() => void) | undefined;
  /** Whether the page took the code although typing it stopped. */
  taken: (input: Control, stopped: string) => boolean;
  /** A code field's watch, whether the page submitted the code. */
  code: { submitted: () => boolean } | undefined;
  /** Chooses the country beside a whole phone number's input (ADR 0061). */
  phone?: PhoneChoice | undefined;
}

/** The software keyboard the page draws for a password input a person may also type in. */
function fieldKeypad(input: Control): Element | undefined {
  if (!(input instanceof HTMLInputElement) || input.type !== "password") return undefined;
  const keypad = findKeypad(document, input);
  return keypad && besideKeypad(keypad, input) ? keypad : undefined;
}

type Setter = (this: HTMLInputElement, value: string) => void;

/** Types a code one digit per input (ADR 0027), and answers its failure, if any. */
export async function typeSplitCode(
  { context, step, nativeCancelled, fail }: NativeStep,
  { form }: FillForm,
  { unmarked }: FillShape,
  split: readonly HTMLInputElement[],
  { index, value, sentCode, typed, taken, code }: FieldTyping,
  setter: Setter,
) {
  // A box that may hold letters is known by its shape alone, so one that asked for a digit
  // when the code went in must still ask for one.
  const letters = split.map((box) => letterBox(box));
  // As typed: the code is in with its last digit.
  for (const [place, digit] of split.entries()) {
    // eslint-disable-next-line no-await-in-loop
    if (place > 0) await nextFrame();
    // The page's handlers for an earlier digit may have changed this input; the
    // same checks run after each wait of the digit's own typing.
    const scope = () =>
      nativeCancelled()
        ? "document-cancelled"
        : sentCode && sentCodeTyped(context)
          ? "code-typed"
          : pagePath() !== step.path
            ? "page-changed"
            : !writable(digit) ||
                formOf(digit) !== form ||
                !(unmarked
                  ? value.secret === "otp" && unmarkedDigit(digit)
                  : digit.maxLength === 1 &&
                    letterBox(digit) === letters[place] &&
                    // A box by its own shape: the page may lock the earlier ones as they fill.
                    (letters[place]
                      ? value.secret === "otp"
                      : acceptsSecret(digit, value.secret))) ||
                inputValueMismatch(digit, value.value[place]!) !== undefined
              ? "field-changed"
              : undefined;
    const changed = scope();
    if (changed) return fail("cancelled", changed);
    context.filled.add(digit);
    // eslint-disable-next-line no-await-in-loop
    const stopped = await typeValue(digit, value.value[place]!, setter, {
      beforeInput: place === split.length - 1 ? typed : undefined,
      between: scope,
    });
    // A page that took the code with its last digit may change or clear its
    // form at once; the code watch says so first.
    if (stopped && code?.submitted()) return fail("submitted");
    if (stopped && taken(digit, stopped)) return undefined;
    // A digit the page kept out is never followed by the rest.
    if (stopped === "refused") return fail("fill-rejected", "typed-refused", index);
    if (stopped) return fail("cancelled", stopped);
  }
  return undefined;
}

/** Enters a value on the page's keypad (ADR 0067), and answers its failure, if any. */
export async function typeKeypad(
  { context, operation, step, effects, nativeCancelled, fail }: NativeStep,
  { form, keypadOf }: Pick<FillForm, "form" | "keypadOf">,
  { field, index, input, value }: FieldTyping,
  { typedFirst = false }: { typedFirst?: boolean } = {},
) {
  // One press per character on the page's keypad (ADR 0067); a stop is
  // never followed by another press. A keypad field passed `keyable`, so it is
  // an input, never a split date's select.
  const keyed = input as HTMLInputElement;
  context.filled.add(keyed);
  let pressed = false;
  const stopped = await typeOnKeypad(keyed, value.value, () => keypadOf(index), {
    // A person may type in such an input too, so it shows what its keys typed.
    exact: typedFirst,
    stop: context.waits.signal,
    // The background learns of the presses before the first one, so only a
    // page replaced after it may count as the page's own submission.
    beforePress: async () =>
      (await sendMessage("login", {
        version: 1,
        type: "login.keypad.press",
        token: context.token,
        attemptId: operation.attemptId,
        operationId: operation.operationId,
      })) === true
        ? undefined
        : ("not-authorized" as const),
    onPress: () => {
      pressed = true;
      effects.keyPressed = true;
    },
    // A keypad the page redrew is looked up again for each press; the field
    // must stay the same input.
    between: () => {
      if (nativeCancelled()) return "document-cancelled";
      if (pagePath() !== step.path) return "page-changed";
      if (!input.isConnected) return "field-gone";
      const now = matches(field.target);
      return now.length !== 1 || now[0] !== input || !keyable(input) || formOf(input) !== form
        ? "field-changed"
        : undefined;
    },
  });
  if (stopped === "refused") return fail("fill-rejected", "typed-refused", index);
  // The field was pressed to open its keypad before a key was missing, so even
  // without a key press the page may have changed (`mutated`).
  if (stopped === "key-missing" || stopped === "keypad-closed")
    // An input the page typed nothing into is refused as one that takes no keyboard, not as
    // a page its recipe does not match, since the recipe names no keypad there.
    if (typedFirst && !pressed) return fail("fill-rejected", "keypad-key-missing", index);
    else return fail("structural-mismatch", "keypad-key-missing");
  // A page that moved, or took the field out of the document, after a press may
  // have taken the characters so far as the whole value and submitted them, as
  // a PIN pad that submits at its last digit: never a cancellation that could
  // type again. A field the page only redrew or hid is no submission; the stop
  // keeps `keypad-pressed`, and the person is told to reload.
  if (pressed && (stopped === "page-changed" || stopped === "field-gone")) return fail("submitted");
  if (stopped === "field-gone") return fail("cancelled", "field-changed");
  if (stopped) return fail("cancelled", stopped);
  return undefined;
}

/**
 * Types a value into its input, a split identifier's parts or a secret's chosen
 * characters' inputs, or chooses a select's option, and answers its failure, if any.
 */
export async function typeField(
  native: NativeStep,
  { form, parts, groups, usable, accepts }: FillForm,
  { fits }: FillShape,
  fieldTyping: FieldTyping,
  characters: ReadonlyMap<Element, string[]>,
  passiveCurrent: () => boolean,
  setter: Setter,
) {
  const { context, command, operation, step, nativeCancelled, fail } = native;
  const { field, index, input, value, sentCode, typed, taken, code } = fieldTyping;
  const own = parts.get(input);
  const group = groups.get(input);
  const all = own ?? group?.members ?? [input];
  // A secret question's answer goes in only while the input asks that question (ADR 0061).
  // A `detail` handler's radio button may be what shows it, so that is checked below.
  if (!command.choose && !stillAsks(input, value.question))
    return fail("cancelled", "field-changed");
  // A `detail` handler's input is chosen by its radio button first (ADR 0061);
  // the page's handlers for that click may change the form, so the checks run
  // again.
  if (
    command.choose &&
    (!chooseFor(input) ||
      nativeCancelled() ||
      pagePath() !== step.path ||
      !isOnly(matches(field.target), input) ||
      !takes(input, value.secret) ||
      !acceptsSecret(input, value.secret) ||
      !stillAsks(input, value.question))
  )
    return fail("cancelled", "field-changed");
  if (input instanceof HTMLInputElement) context.filled.add(input);
  for (const part of own ?? group?.members ?? [])
    if (part instanceof HTMLInputElement) context.filled.add(part);
  // The code goes in now; the page's own reaction is measured from here. The
  // page may change between characters, so each one repeats the checks. A
  // split date's select gets its option instead (ADR 0061), and a split
  // identifier's parts go in one after another (ADR 0089).
  const typing = {
    beforeInput: typed,
    between: () => {
      if (nativeCancelled()) return "document-cancelled";
      if (sentCode && sentCodeTyped(context)) return "code-typed";
      if (!passiveCurrent()) return "form-changed";
      if (operation.signInFill && !untouched(window, all)) return "field-changed";
      if (pagePath() !== step.path) return "page-changed";
      if (step.kind === "fill" && step.signInPage && !readsSignIn(input, step.signInPage))
        return "not-sign-in";
      return !stillNames(field.target, input) ||
        !usable(input, index) ||
        formOf(input) !== form ||
        !accepts(input, index, value.secret) ||
        !fits(input, value) ||
        // The page's handlers for the focus or a character may change the question too.
        !stillAsks(input, value.question)
        ? "field-changed"
        : undefined;
    },
  };
  // The country goes first: its choice may change what the input takes, so the checks run again.
  if (fieldTyping.phone) {
    if (!(await fieldTyping.phone((choice) => context.chosen.push(choice))))
      return fail("cancelled", "field-changed");
    const stop = typing.between();
    if (stop) return fail("cancelled", stop);
  }
  const masked = value.secret === "password" || value.secret === "hidden";
  let keysCancelled = false;
  const stopped = await (own
    ? typeSplit(own, value.value, setter, typing, (part) => writable(part) && formOf(part) === form)
    : group
      ? typeCharacters(group, characters.get(input)!, setter, typing, context.chosen)
      : enter(
          input,
          value,
          setter,
          {
            ...typing,
            // Only a login's own whole password or Hidden value may be one the page encodes
            // as its field is left (ADR 0010 amendment of 2026-12-24).
            mayEncodeOnLeave: masked && !confirmOperation(operation),
            keysCancelled: () => {
              keysCancelled = true;
            },
          },
          (option) => context.chosen.push([input as HTMLSelectElement, option]),
        ));
  characters.get(input)?.fill("");
  // A page that keeps every key of the keyboard out of its password input takes the value
  // from the keys it draws, when it shows them (ADR 0067 amendment of 2026-12-24).
  if (
    stopped === "refused" &&
    keysCancelled &&
    command.pressKeys &&
    masked &&
    // The page may submit at its last key, before the click that would compare the account.
    !context.deferredAccount
  ) {
    const keypadOf = () => fieldKeypad(input);
    const keypad = keypadOf();
    if (keypad && keypadOpen(keypad))
      return typeKeypad(native, { form, keypadOf }, fieldTyping, { typedFirst: true });
  }
  if (stopped === "not-sign-in") return fail("structural-mismatch", stopped);
  if (stopped && code?.submitted()) return fail("submitted");
  // A value the page kept a character of out is never submitted.
  if (stopped && !taken(input, stopped)) {
    if (stopped === "refused") return fail("fill-rejected", "typed-refused", index);
    return fail("cancelled", stopped);
  }
  return undefined;
}
