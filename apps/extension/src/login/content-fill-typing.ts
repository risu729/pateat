import { formOf } from "../page/shadow";
import { keyable, writable } from "../page/target-state";
import { typeOnKeypad, typeOrPress, type KeypadStop, type KeypadUse } from "../page/keypad-typing";
import { letterBox } from "../page/code-boxes";
import { unmarkedDigit, type CodeWatch } from "../page/code-submission";
import { inputValueMismatch } from "../page/fill-checks";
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
import type { ExecutionDetail } from "./wire";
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
  code: CodeWatch | undefined;
  /** Chooses the country beside a whole phone number's input (ADR 0061). */
  phone?: PhoneChoice | undefined;
}

type Setter = (this: HTMLInputElement, value: string) => void;

/** Tells the background of the first key press, which it may refuse (ADR 0067). */
const announcePress = async ({ context, operation }: NativeStep) =>
  (await sendMessage("login", {
    version: 1,
    type: "login.keypad.press",
    token: context.token,
    attemptId: operation.attemptId,
    operationId: operation.operationId,
  })) === true
    ? undefined
    : ("not-authorized" as const);

/**
 * How a login's fill uses a software keyboard its recipe does not name, for a page that
 * cancels every key (`typeOrPress`, ADR 0067 amendments of 2026-12-24 and 2026-12-31), and
 * what a stop of the field's typing then means. The page may submit at the last key, so the
 * account a click was to compare is compared, and the background told, before the first one.
 */
function pageKeys(native: NativeStep, { index, typed, taken, code }: FieldTyping) {
  const { checks, context, effects, fail } = native;
  let refusal: ReturnType<typeof fail> | undefined;
  /** The keys are used for the field; the first press was allowed; one was pressed; the last. */
  const did = { ask: false, announce: false, press: false, end: false };
  /** For the field's input, or for one of a split code, whose last one ends it. */
  const keys = (last = true): KeypadUse<"refused" | "not-authorized"> => ({
    allowed: async () => {
      // A page that took the cancelled keys itself may have sent the code already.
      if (code?.sent()) return "refused";
      did.ask = true;
      refusal = await checks.deferredBeforeKeys();
      return refusal && "not-authorized";
    },
    beforePress: async () => {
      if (did.announce) return undefined;
      const refused = await announcePress(native);
      did.announce = !refused;
      return refused;
    },
    beforeLast: () => {
      if (!last) return;
      did.end = true;
      typed?.();
    },
    onPress: () => {
      did.press = true;
      effects.keyPressed = true;
    },
    stop: context.waits.signal,
  });
  /** The failure of a typing into `input` that stopped, or none when the page took it. */
  const failure = (
    stopped: ExecutionDetail | KeypadStop,
    input: Control,
  ): ReturnType<typeof fail> | undefined => {
    if (stopped === "not-sign-in") return fail("structural-mismatch", stopped);
    if (refusal) return refusal;
    if (stopped === "key-missing" || stopped === "keypad-closed")
      return did.press
        ? fail("structural-mismatch", "keypad-key-missing")
        : fail("fill-rejected", "keypad-key-missing", index);
    // An empty input says that the page took the value only once all of it went in.
    const whole = !did.ask || did.end;
    // A page that took the code with its last character may change or clear its form at
    // once; the code watch says so first.
    if (whole ? code?.submitted() : code?.sent()) return fail("submitted");
    if (whole && taken(input, stopped)) return undefined;
    // As in `typeKeypad`: a page that moved on after a press may have submitted the value.
    if (
      did.press &&
      stopped !== "document-cancelled" &&
      (stopped === "page-changed" || !input.isConnected)
    )
      return fail("submitted");
    // A value the page kept a character of out is never submitted.
    if (stopped === "refused") return fail("fill-rejected", "typed-refused", index);
    return fail("cancelled", stopped);
  };
  return { keys, failure };
}

/** Types a code one digit per input (ADR 0027), and answers its failure, if any. */
export async function typeSplitCode(
  native: NativeStep,
  { form }: FillForm,
  { unmarked }: FillShape,
  split: readonly HTMLInputElement[],
  fieldTyping: FieldTyping,
  setter: Setter,
) {
  const { context, step, nativeCancelled, fail } = native;
  const { value, sentCode, typed } = fieldTyping;
  const { keys, failure } = pageKeys(native, fieldTyping);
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
    const stopped = await typeOrPress(digit, value.value[place]!, setter, {
      beforeInput: place === split.length - 1 ? typed : undefined,
      between: scope,
      keys: keys(place === split.length - 1),
    });
    // A digit the page kept out is never followed by the rest.
    if (stopped) return failure(stopped, digit);
  }
  return undefined;
}

/** Enters a value on the page's keypad (ADR 0067), and answers its failure, if any. */
export async function typeKeypad(
  native: NativeStep,
  { form, keypadOf }: FillForm,
  { field, index, input, value, typed, taken }: FieldTyping,
  passiveCurrent: () => boolean,
) {
  const { context, command, operation, step, effects, nativeCancelled, fail } = native;
  // One press per character on the page's keypad (ADR 0067); a stop is
  // never followed by another press. A keypad field passed `keyable`, so it is
  // an input, never a split date's select.
  const keyed = input as HTMLInputElement;
  context.filled.add(keyed);
  let pressed = false;
  const stopped = await typeOnKeypad(keyed, value.value, () => keypadOf(index), {
    stop: context.waits.signal,
    // The background learns of the presses before the first one, so only a
    // page replaced after it may count as the page's own submission.
    beforePress: () => announcePress(native),
    beforeLast: command.goesOn && typed,
    onPress: () => {
      pressed = true;
      effects.keyPressed = true;
    },
    // A keypad the page redrew is looked up again for each press; the field
    // must stay the same input.
    between: () => {
      if (nativeCancelled()) return "document-cancelled";
      if (!passiveCurrent()) return "form-changed";
      if (operation.signInFill && !untouched(window, [input])) return "field-changed";
      if (pagePath() !== step.path) return "page-changed";
      if (!input.isConnected) return "field-gone";
      const now = matches(field.target);
      return now.length !== 1 || now[0] !== input || !keyable(input) || formOf(input) !== form
        ? "field-changed"
        : undefined;
    },
  });
  if (stopped && command.goesOn && taken(input, stopped)) return undefined;
  if (stopped === "refused") return fail("fill-rejected", "typed-refused", index);
  // The field was pressed to open its keypad before a key was missing, so even
  // without a key press the page may have changed (`mutated`).
  if (stopped === "key-missing" || stopped === "keypad-closed")
    return fail("structural-mismatch", "keypad-key-missing");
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
  const { field, index, input, value, sentCode, typed } = fieldTyping;
  const { keys, failure } = pageKeys(native, fieldTyping);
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
    // Whatever the value and its inputs are, a page that cancels every key and shows its own
    // gets the value from those (ADR 0067 amendment of 2026-12-31).
    keys: keys(),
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
          },
          (option) => context.chosen.push([input as HTMLSelectElement, option]),
        ));
  characters.get(input)?.fill("");
  return stopped && failure(stopped, input);
}
