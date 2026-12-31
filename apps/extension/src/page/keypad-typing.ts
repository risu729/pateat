// Typing a value on a page's software keyboard (ADR 0067), one press per
// character on the key that shows it (`keysFor` in `keypad.ts`).

import { gap, rewrittenInPlace, typeValue, type TypingOptions } from "./enter-value";
import { focusElement } from "./focus";
import { nextFrame } from "./frames";
import {
  forgetKeypadEntry,
  keyLabel,
  keypadFor,
  keypadOpen,
  keypadReaches,
  keypadSwitch,
  keysFor,
  noteKeypadEntry,
  pressable,
  sharesKeypad,
  writableKeypad,
} from "./keypad";
import { pageChange } from "./page-change";
import { pressElement } from "./script-url-click";

/**
 * How long a keypad that opens when its field is pressed may take to show its keys. They
 * are looked for again at each change of the page (`pageChange`, ADR 0082).
 */
export const KEYPAD_OPEN_MS = 2_000;
/**
 * How long a press may take to show its character in the field. The field is read again
 * at each frame the page renders, as a keypad's script may write it with no event or DOM
 * change, and at each change of a hidden page, which renders no frame (ADR 0082).
 */
export const KEYPAD_PRESS_MS = 1_000;

/** Why typing on a keypad stopped, besides the caller's own causes. */
export type KeypadStop =
  /** The keypad showed no key, even after its field was pressed. */
  | "keypad-closed"
  /** A character of the value has no key, or several, so nothing more is pressed. */
  | "key-missing"
  /** The field held characters before, or did not show one more after a press. */
  | "refused";

const valueProperty = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");

/** What `input` holds, whatever the page made of its `value`. */
const heldBy = (input: HTMLInputElement): string =>
  valueProperty?.get ? valueProperty.get.call(input) : input.value;

/** What a caller of {@link typeOnKeypad} adds. */
interface KeypadTyping<Cause extends string> {
  between?: (() => Cause | undefined) | undefined;
  beforePress?: (() => Promise<Cause | undefined>) | undefined;
  beforeLast?: (() => void) | undefined;
  onPress?: (() => void) | undefined;
  openMs?: number;
  pressMs?: number;
  exact?: boolean | undefined;
  /** Ends a wait for the page at once, so `between` can say why. */
  stop?: AbortSignal | undefined;
}

/**
 * Types `value` into `input` on the page's keypad, which `keypad` looks up again before
 * each use, one press of the key that shows each character, as a person would. A field that already holds characters is
 * refused at once: no key, such as a clear key, is ever pressed but the value's own. The
 * field is focused first, and pressed when the keypad shows no key, as one that opens on
 * focus or click, or when another read-only input shares it (`sharesKeypad`), so no key goes
 * into that one; its keys must show within {@link KEYPAD_OPEN_MS}. Before the first
 * press, every character must have exactly one key a person can press (`keysFor`), else
 * nothing is typed. On a keypad that shows its digits, capitals and small letters
 * apart, the control that shows a character's kind is pressed for it (`keypadSwitch`); each
 * kind the value needs is shown once before the first key is pressed, so a character no part
 * has stops the typing while the field is still empty. The keypad and each key are looked up again just before its press,
 * since some keypads shuffle or redraw their keys after each one, and the typing stops at
 * the first character without exactly one key. After each press, the field must come to
 * hold one more character, masked or not, within {@link KEYPAD_PRESS_MS}, read after the
 * page's pause (`gap`) and then at each frame; more characters, or none in time, stop the typing as
 * `refused`: a keypad
 * that ignored the press, as one that checks `isTrusted` would, or that keeps the value
 * elsewhere, is never submitted with a value Pateat cannot see. Nothing is ever pressed
 * again after a stop. With `exact`, for a field a person could also type in, it must hold
 * just the characters pressed so far, as the page may mask or upper-case them
 * (`rewrittenInPlace`). Each press stops before its click when the key no longer shows its
 * character or cannot be pressed, as a keypad that relabels its keys on `pointerdown`.
 * `between` runs after each wait, as `typeValue`'s does, `beforePress` once just before
 * the first key press, which a cause it gives prevents, `beforeLast` just before the last
 * one, and `onPress` after each press that reached its key's `pointerdown`. Resolves to the cause when the typing stopped,
 * else `undefined`.
 */
export async function typeOnKeypad<Cause extends string>(
  input: HTMLInputElement,
  value: string,
  keypad: () => Element | undefined,
  options: KeypadTyping<Cause> = {},
): Promise<Cause | KeypadStop | undefined> {
  if (heldBy(input) !== "") return "refused";
  // Before a mode of the keypad changes, which may take its digits away for a while.
  if (input.readOnly) noteKeypadEntry(input);
  try {
    return await pressCharacters(input, value, keypad, options);
  } finally {
    if (heldBy(input) === "") forgetKeypadEntry(input);
  }
}

/** {@link typeOnKeypad} for a field that is empty. */
async function pressCharacters<Cause extends string>(
  input: HTMLInputElement,
  value: string,
  keypad: () => Element | undefined,
  {
    between,
    beforePress,
    beforeLast,
    onPress,
    openMs = KEYPAD_OPEN_MS,
    pressMs = KEYPAD_PRESS_MS,
    exact = false,
    stop,
  }: KeypadTyping<Cause>,
): Promise<Cause | KeypadStop | undefined> {
  const current = () => heldBy(input);
  const characters = [...value];
  const open = () => {
    const container = keypad();
    return container !== undefined && keypadOpen(container);
  };
  focusElement(input);
  if (sharesKeypad(input) && open()) {
    await pressElement(input, () => between?.() === undefined);
    const cause = between?.();
    if (cause) return cause;
  }
  if (!open()) {
    const pressed = await pressElement(input, () => between?.() === undefined);
    const cause = between?.();
    if (cause) return cause;
    if (pressed !== "clicked") return "keypad-closed";
    const until = Date.now() + openMs;
    while (!open() && Date.now() < until) {
      // eslint-disable-next-line no-await-in-loop
      await pageChange(input.ownerDocument, until, stop);
      const stopped = between?.();
      if (stopped) return stopped;
    }
    if (!open()) return "keypad-closed";
  }
  /** The keypad's one key for `character`, once the control that shows its kind is pressed. */
  const keyFor = async (character: string): Promise<HTMLElement | Cause | "key-missing"> => {
    const only = () => {
      const container = keypad();
      const keys = container ? keysFor(container, character) : [];
      return keys.length === 1 ? keys[0] : undefined;
    };
    const key = only();
    if (key) return key;
    const container = keypad();
    const control = container && keypadSwitch(container, character);
    if (!control) return "key-missing";
    const pressed = await pressElement(
      control,
      () => between?.() === undefined && pressable(control),
    );
    const cause = between?.();
    if (cause) return cause;
    if (pressed !== "clicked") return "key-missing";
    const until = Date.now() + openMs;
    for (;;) {
      const found = only();
      if (found) return found;
      if (Date.now() >= until) return "key-missing";
      // eslint-disable-next-line no-await-in-loop
      await pageChange(input.ownerDocument, until, stop);
      const stopped = between?.();
      if (stopped) return stopped;
    }
  };
  const shown = keypad();
  if (!shown || !keypadReaches(shown, value)) return "key-missing";
  // One character of each kind the keypad does not show now brings its part out.
  const checked = new Set(characters.filter((character) => keysFor(shown, character).length === 1));
  for (const character of characters) {
    if (checked.has(character)) continue;
    // eslint-disable-next-line no-await-in-loop
    const key = await keyFor(character);
    if (typeof key === "string") return key;
    const part = keypad();
    for (const other of characters)
      if (part && keysFor(part, other).length === 1) checked.add(other);
    if (!checked.has(character) || current() !== "") return "key-missing";
  }
  // The caller may still refuse, as when the background no longer holds the operation.
  const refused = await beforePress?.();
  if (refused) return refused;
  const settled = between?.();
  if (settled) return settled;
  for (const [index, character] of characters.entries()) {
    // eslint-disable-next-line no-await-in-loop
    const key = await keyFor(character);
    if (typeof key === "string") return key;
    if (index === characters.length - 1) beforeLast?.();
    // eslint-disable-next-line no-await-in-loop
    const pressed = await pressElement(
      key,
      () => between?.() === undefined && keyLabel(key) === character && pressable(key),
    );
    // A press stopped after `pointerdown` may have typed already.
    if (pressed !== "missed") onPress?.();
    const cause = between?.();
    if (cause) return cause;
    if (pressed !== "clicked") return "refused";
    const until = Date.now() + pressMs;
    // The page's own pause first, then its frames; a hidden page, which renders none, is
    // read at its changes, so a hidden tab never spins for the wait.
    for (let wait = 0; ; wait++) {
      // eslint-disable-next-line no-await-in-loop
      await (wait === 0
        ? gap()
        : input.ownerDocument.hidden
          ? pageChange(input.ownerDocument, until, stop)
          : nextFrame());
      const stopped = between?.();
      if (stopped) return stopped;
      const held = current();
      const { length } = [...held];
      if (exact && !rewrittenInPlace(held, characters.slice(0, length).join(""))) return "refused";
      if (length === index + 1) break;
      if (length > index + 1 || Date.now() >= until) return "refused";
    }
  }
  return undefined;
}

/** What a caller of {@link typeOrPress} adds for the page's software keyboard. */
export interface KeypadUse<Cause extends string> {
  /** Runs before anything of the keyboard is pressed; a cause it gives prevents that. */
  allowed?: (() => Promise<Cause | undefined>) | undefined;
  /** As {@link typeOnKeypad}'s. */
  beforePress?: (() => Promise<Cause | undefined>) | undefined;
  beforeLast?: (() => void) | undefined;
  onPress?: (() => void) | undefined;
  /** Ends a wait for the page at once. */
  stop?: AbortSignal | undefined;
}

/**
 * Types `value` into `input` (`typeValue`), and, when the page cancelled every key and left
 * the input empty, presses the keys of the software keyboard the page shows for it
 * (`writableKeypad`, ADR 0067 amendments of 2026-12-24 and 2026-12-31). A read-only input,
 * which a caller takes only with its keypad (`writable`), gets its value from the keys alone. Every way Pateat puts
 * a value into an input goes through here, whatever the value and the input's type. Without
 * such a keyboard the value stays `refused`.
 */
export async function typeOrPress<Cause extends string>(
  input: HTMLInputElement,
  value: string,
  setter: (this: HTMLInputElement, value: string) => void,
  {
    keys = {},
    ...typing
  }: Omit<TypingOptions<Cause>, "keysCancelled"> & {
    keys?: KeypadUse<Cause> | undefined;
  } = {},
): Promise<Cause | KeypadStop | undefined> {
  const { allowed, ...pressing } = keys;
  /** The value goes in by the keys of `keypad`, once the caller allows that. */
  const press = async (keypad: () => Element | undefined, exact: boolean) => {
    const refused = (await allowed?.()) ?? typing.between?.();
    if (refused) return refused;
    return typeOnKeypad(input, value, keypad, { ...pressing, between: typing.between, exact });
  };
  // Its page takes no typing, so no key of the keyboard is sent.
  if (input.readOnly) return press(() => keypadFor(input), false);
  let keysCancelled = false;
  const stopped = await typeValue(input, value, setter, {
    ...typing,
    keysCancelled: () => {
      keysCancelled = true;
    },
  });
  if (stopped !== "refused" || !keysCancelled || !writableKeypad(input)) return stopped;
  return press(() => writableKeypad(input), true);
}
