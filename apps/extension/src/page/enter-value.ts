// How a preparing fill puts a value into an input (architecture: background execution).
// A page that reads a field only on a key, on its blur or when focus moves on sees a value
// set with the native setter and only `input` and `change` events as never entered: on
// 2026-10-13 a bank page showed its required-field error under filled fields. The same
// page's React inputs kept their state empty when the whole value came in one
// `insertReplacementText` input, and took it when typed a character at a time, so the
// value is typed as a keyboard would type it. Its characters are one task apart, as fast
// as the page's handlers allow (owner decision, 2026-10-13).

import { blurElement, focusElement, focusedElement, followFocus } from "./focus";
import { nextTask } from "./frames";
import { widthFolded } from "./text";

const valueProperty = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");

/** Characters typed with Shift on a US layout. */
const shifted = /^[A-Z~!@#$%^&*()_+{}|:"<>?]$/u;

/**
 * The physical key and Chrome's `keyCode` of each digit and symbol on a US layout, unshifted and
 * shifted: `@` is Shift and the 2 key (`Digit2`, 50), `;` and `:` are `Semicolon` (186).
 */
const symbolKeys: ReadonlyMap<string, readonly [code: string, keyCode: number]> = new Map(
  (
    [
      ["`~", "Backquote", 192],
      ["-_", "Minus", 189],
      ["=+", "Equal", 187],
      ["[{", "BracketLeft", 219],
      ["]}", "BracketRight", 221],
      ["\\|", "Backslash", 220],
      [";:", "Semicolon", 186],
      ["'\"", "Quote", 222],
      [",<", "Comma", 188],
      [".>", "Period", 190],
      ["/?", "Slash", 191],
      ["1!", "Digit1", 49],
      ["2@", "Digit2", 50],
      ["3#", "Digit3", 51],
      ["4$", "Digit4", 52],
      ["5%", "Digit5", 53],
      ["6^", "Digit6", 54],
      ["7&", "Digit7", 55],
      ["8*", "Digit8", 56],
      ["9(", "Digit9", 57],
      ["0)", "Digit0", 48],
    ] as const
  ).flatMap(([pair, code, keyCode]) =>
    [...pair].map((character) => [character, [code, keyCode]] as const),
  ),
);

/** The key a keyboard reports for `character`, as far as a US layout names one. */
function keyOf(character: string): KeyboardEventInit {
  const upper = character.toUpperCase();
  const [code, keyCode] = /^[A-Za-z]$/u.test(character)
    ? [`Key${upper}`, upper.charCodeAt(0)]
    : character === " "
      ? ["Space", 32]
      : (symbolKeys.get(character) ?? ["", 0]);
  return {
    key: character,
    code,
    keyCode,
    which: keyCode,
    shiftKey: shifted.test(character),
    bubbles: true,
    cancelable: true,
    composed: true,
  };
}

/**
 * How long the typing waits after a value's characters on a shown page, so the page's
 * handlers for them, their microtasks and short timers run first: a masked field may write
 * a key it cancelled from a 10 ms timer. A set time still to be replaced (ADR 0082), once
 * a signal says the timers the page's handlers set have run. Bitwarden's autofill waits 20
 * ms between actions.
 */
const VALUE_GAP_MS = 25;

/**
 * Waits for the page after a value's characters: {@link VALUE_GAP_MS} on a shown page, or
 * one task on a hidden one.
 */
export function gap(): Promise<void> {
  if (!document.hidden) return new Promise((resolve) => setTimeout(resolve, VALUE_GAP_MS));
  return nextTask();
}

/**
 * Whether removing only ASCII spaces and hyphens inserted between two of `value`'s
 * characters from `held` leaves exactly `value`. Every original character, its own
 * separators included, must remain in order. A separator before the first or after the
 * last character groups nothing and could change the value, as a leading hyphen makes a
 * number negative. Compare the raw characters, whole code points, so width folding
 * cannot admit another inserted separator and none can split a surrogate pair.
 */
function withInsertedSeparators(held: string, value: string): boolean {
  const typed = [...value];
  // `matched[i]`: the held characters read so far can be the first `i` typed characters
  // with insertions. A held separator may be either typed or inserted, so all are tracked.
  let matched = typed.map((_, i) => i === 0).concat(typed.length === 0);
  for (const character of held) {
    const inserted = character === " " || character === "-";
    matched = matched.map(
      (_, i) =>
        (i > 0 && matched[i - 1] === true && typed[i - 1] === character) ||
        (inserted && i > 0 && i < typed.length && matched[i] === true),
    );
  }
  return matched[typed.length] === true;
}

/**
 * Characters a page writes in place of a typed one to hide it: the asterisks, including
 * the full-width and mathematical ones, the bullets and circles, and the middle dots,
 * including the Japanese and half-width katakana ones.
 */
const maskSymbols = new Set(["*", "＊", "∗", "•", "●", "○", "◦", "·", "∙", "・", "･"]);

/**
 * Whether `held` is `value` with characters at the same positions changed only in case,
 * between full-width and half-width (see {@link widthFolded}), or into a mask symbol (see
 * {@link maskSymbols}), as a page that hides or normalizes each character it is typed does
 * (owner decision, 2026-11-08 06:57 UTC, issue 1368). Any other substitution, such as
 * `1234` into `1235`, and any reordering, such as `1234` into `1243`, is a changed value.
 * Characters are compared as whole code points.
 */
export function rewrittenInPlace(held: string, value: string): boolean {
  const kept = [...held];
  const typed = [...value];
  return (
    kept.length === typed.length &&
    kept.every((character, i) => {
      if (maskSymbols.has(character)) return true;
      // Lower case only: `ı` and `i` share the upper case `I` but are different letters.
      return widthFolded(character).toLowerCase() === widthFolded(typed[i]!).toLowerCase();
    })
  );
}

/**
 * Watches whether `input` still held exactly `value` when it was first left after
 * `arm`, which each call starts anew: the page's own handlers may rewrite it from then on.
 * A capture listener on the window reads it, before the page's own `blur` and `focusout`
 * handlers (but not those the page put on the window's capture phase first, whose rewrite
 * then counts as made before the input was left), for Chrome's events and for those
 * `focus.ts` sends. An event that stays inside a shadow root, as when focus goes to another
 * element of it, does not reach the window, and one from a closed root names only its host
 * there, so the input's own shadow root is listened to as well. A `blur` a page's script
 * sends to an input that keeps focus leaves nothing; Chrome's own, as its window loses
 * focus, does.
 */
function watchLeaving(input: HTMLInputElement, value: string, current: () => string) {
  let exact: boolean | undefined;
  let armed = false;
  const left = (event: Event) => {
    if (!armed || exact !== undefined || event.composedPath()[0] !== input) return;
    if (!event.isTrusted && focusedElement() === input) return;
    exact = current() === value;
  };
  const root = input.getRootNode();
  const targets = root instanceof ShadowRoot ? [window, root] : [window];
  for (const target of targets) target.addEventListener("blur", left, true);
  return {
    arm: () => {
      armed = true;
      exact = undefined;
    },
    /** Whether the input was left since `arm`, holding exactly `value`. */
    leftExact: () => exact === true,
    stop: () => {
      for (const target of targets) target.removeEventListener("blur", left, true);
    },
  };
}

type Setter = (this: HTMLInputElement, value: string) => void;

/** What `input` holds, read past anything the page put on the element itself. */
const heldValue = (input: HTMLInputElement): string =>
  valueProperty?.get ? valueProperty.get.call(input) : input.value;

/** Deletes text from `input`, leaving `rest`, unless the page cancels it; whether it did. */
function deleteText(input: HTMLInputElement, setter: Setter, rest: string): boolean {
  const deletion = { bubbles: true, composed: true, inputType: "deleteContentBackward" };
  if (!input.dispatchEvent(new InputEvent("beforeinput", { ...deletion, cancelable: true })))
    return false;
  setter.call(input, rest);
  input.dispatchEvent(new InputEvent("input", deletion));
  return true;
}

/**
 * Sends `character` as a keyboard does, its value put in by `insert` just before the `input`
 * event, or `keptOut` called when the page cancelled it, and `follow` after each of the page's
 * turns (see {@link followFocus}). Whether the page let the `keydown` through.
 */
function sendCharacter(
  input: HTMLInputElement,
  character: string,
  { insert, keptOut, follow }: Record<"insert" | "keptOut" | "follow", () => void>,
): boolean {
  const key = keyOf(character);
  const codePoint = character.codePointAt(0)!;
  const control = codePoint < 0x20 || codePoint === 0x7f;
  const text = { bubbles: true, composed: true, inputType: "insertText", data: character };
  const down = input.dispatchEvent(new KeyboardEvent("keydown", key));
  const inserted =
    down &&
    (control ||
      input.dispatchEvent(
        new KeyboardEvent("keypress", {
          ...key,
          charCode: codePoint,
          keyCode: codePoint,
          which: codePoint,
        }),
      )) &&
    input.dispatchEvent(new InputEvent("beforeinput", { ...text, cancelable: true }));
  if (inserted) {
    insert();
    input.dispatchEvent(new InputEvent("input", text));
    follow();
  } else keptOut();
  input.dispatchEvent(new KeyboardEvent("keyup", key));
  follow();
  return down;
}

/** What a caller of {@link typeValue} may add to it. */
export interface TypingOptions<Cause extends string> {
  beforeInput?: (() => void) | undefined;
  between?: (() => Cause | undefined) | undefined;
  /**
   * The page may replace the value by another of the same length once its password input is
   * left: only for a login's whole password or Hidden value (ADR 0010 amendment of
   * 2026-12-24).
   */
  mayEncodeOnLeave?: boolean | undefined;
  /**
   * Called before the typing stops as `refused` when the page cancelled the `keydown` of
   * every character and the input stayed empty, as one that takes its characters only from
   * the page's software keyboard does (ADR 0067 amendment of 2026-12-24).
   */
  keysCancelled?: (() => void) | undefined;
}

/**
 * Types `value` into `input` as a person would: focus (which blurs the field focused
 * before) without scrolling; a field that already holds text is cleared first, as by
 * selecting it all and deleting; then each character as a keyboard sends it, `keydown`,
 * `keypress` (none for a control character), `beforeinput`, the character appended
 * through the native `setter` (so a framework that tracks the value, such as React, sees
 * a change) and an `input` event of type `insertText`, then `keyup`; then `change` and
 * blur. Characters are one task apart. Key events carry Shift for the characters a US
 * layout types with it. A number input gets the characters typed so far rather than its
 * current value, which the browser empties while it is not yet a number, such as `1.`. A
 * page that cancels a character's `keydown`, `keypress` or `beforeinput` keeps it out,
 * as a browser does. After the last character the page gets a pause to write cancelled
 * characters itself; then the typing stops with `refused`, without `change` or blur, so
 * a value the page changed is never submitted, when the field does not hold `value`
 * after a cancelled event, or holds a value of another length, as when the page's own
 * handlers dropped a character it does not allow. A value of the same length is kept when
 * no key was cancelled and each character only changed case or width or became a mask
 * symbol, as a page that masks or upper-cases what is typed leaves it (see
 * {@link rewrittenInPlace}); another substitution or a reordering, such as `1234` into
 * `1235`, is refused. One the page rewrote between full-width and half-width characters
 * is kept whatever its length and after a cancelled key too (owner decision, 2026-10-18
 * 02:07 UTC; see {@link widthFolded}). A value changed only by inserting ASCII spaces
 * (U+0020) and hyphen-minus (U+002D) is kept too: removing only the inserted characters
 * must give exactly `value`, preserving its own separators and every original character
 * in order (owner decision, 2026-11-07 03:45 UTC; ADR 0010), when each sits between two of its characters and the input is not a number input.
 * These exceptions require the held value, including inserted separators, to fit the
 * field's `maxlength`. Other inserted characters get no exception. After `change` and
 * blur the page gets another pause and the same checks apply, unless the page emptied
 * the field, as a form that switches to other fields does; the caller's checks see to
 * that. A page that cancels the clearing `beforeinput` and does not clear the
 * field itself within such a pause refuses the value before any character is typed.
 * After each such wait, as between characters (see {@link gap} and {@link nextTask}), it
 * calls `between`, which stops the typing with its cause when the page is no longer the
 * one to type into. A stopped typing leaves the characters typed so far in the field.
 * `beforeInput` runs once the last character is in, just before its `input` event. A
 * page that moved focus elsewhere meanwhile keeps it, and gets the events Chrome did not
 * send for that move (see {@link followFocus}): `blur` only leaves the input when it still
 * has focus. A field that already holds `value`, as a password field the page or
 * an earlier fill filled does behind its mask, is left as it is: no focus, no key and no
 * event, and `beforeInput` runs at once (owner decision, 2026-10-18).
 *
 * With `mayEncodeOnLeave`, an input of type `password` may also hold any other value of
 * the same number of code points, as a bank's page that encodes a password as its field is
 * left leaves it (owner decision, 2026-12-24 14:37 UTC, issue 1325): only when no key was
 * cancelled and the input held exactly `value` as it was first left after the last
 * character, by the page or by Pateat (see {@link watchLeaving}). Both checks take it, as
 * a page may leave the field in its last `keyup`; one that changes the value again after
 * the first is refused. A rewrite before the field is left stays refused. Such an input
 * that already holds `value` is not left as it is, since the page may not have encoded it:
 * it gets focus, then blur, and the last check, and `beforeInput` runs just before the
 * blur; when the focus made the page change the value, or leaving it made the page empty the
 * field, it is typed as any other.
 *
 * Resolves to the cause when the typing stopped, else `undefined`.
 */
export async function typeValue<Cause extends string>(
  input: HTMLInputElement,
  value: string,
  setter: Setter,
  options: TypingOptions<Cause> = {},
): Promise<Cause | "refused" | undefined> {
  const current = () => heldValue(input);
  const leaving =
    options.mayEncodeOnLeave && input.type === "password"
      ? watchLeaving(input, value, current)
      : undefined;
  try {
    return await typeWatched(input, value, setter, options, current, leaving);
  } finally {
    leaving?.stop();
  }
}

/** Types as {@link typeValue} says, while it watches the input being left (`leaving`). */
async function typeWatched<Cause extends string>(
  input: HTMLInputElement,
  value: string,
  setter: Setter,
  { beforeInput, between, keysCancelled }: TypingOptions<Cause>,
  current: () => string,
  leaving: ReturnType<typeof watchLeaving> | undefined,
): Promise<Cause | "refused" | undefined> {
  const prefilled = current() === value;
  /** Runs `beforeInput` once, also when a value kept at first has to be typed after all. */
  let pending = beforeInput;
  const announce = () => {
    const run = pending;
    pending = undefined;
    run?.();
  };
  if (prefilled && !leaving) {
    announce();
    return undefined;
  }
  let refused = false;
  /** What the input held at the check after its last character. */
  let entered: string | undefined;
  const kept = (held: string, cancelledKey: boolean) =>
    widthFolded(held) === widthFolded(value) ||
    // A number input holds no grouping, so a hyphen there only changes the number, as
    // `1e5` to `1e-5`.
    (input.type !== "number" && withInsertedSeparators(held, value)) ||
    (!cancelledKey && rewrittenInPlace(held, value));
  const encoded = (held: string) =>
    leaving?.leftExact() === true &&
    input.type === "password" &&
    !refused &&
    [...held].length === [...value].length;
  const settled = (cancelledKey: boolean, cleared: boolean) => {
    const cause = between?.();
    if (cause) return cause;
    const held = current();
    // A rewrite that made the value longer than the field allows is one a person's typing
    // could not have left in it.
    if (input.type !== "number" && input.maxLength >= 0 && held.length > input.maxLength)
      return "refused";
    if (cleared && held === "") return undefined;
    const before = entered ?? held;
    entered = held;
    // A value the page encoded is taken once: any change after it is refused.
    return (kept(held, cancelledKey) && (before === held || kept(before, false))) ||
      (encoded(held) && (before === held || before === value))
      ? undefined
      : "refused";
  };
  /** Leaves the input, unless the page moved focus on, and checks what it then holds. */
  const leave = async () => {
    if (focusedElement() === input) {
      blurElement(input);
      follow = followFocus();
    }
    // A page's change or blur handler may rewrite the value it holds, as a framework that
    // sets the state it last rendered does. One that empties the field, as a form switching
    // to another set of fields does, is left to the checks before the click.
    await gap();
    follow();
    return settled(false, true);
  };
  if (prefilled) leaving?.arm();
  focusElement(input);
  let follow = followFocus();
  if (prefilled) {
    // The page may clear the field once focus reaches it, in its handlers or just after.
    await gap();
    follow();
    const cause = between?.();
    if (cause) return cause;
    if (current() === value || leaving?.leftExact()) {
      announce();
      const left = await leave();
      if (left || current() !== "") return left;
      // The page emptied it as it was left, as a framework whose state never got a value the
      // browser restored does: typed as any other then.
      entered = undefined;
      focusElement(input);
      follow = followFocus();
    }
  }
  if (current() !== "") {
    if (deleteText(input, setter, "")) follow();
    else {
      // The page may clear the field itself, as a framework does once its handlers ran.
      await gap();
      follow();
      const cause = between?.();
      if (cause) return cause;
      if (current() !== "") return "refused";
    }
  }
  const characters = [...value];
  let typed = "";
  /** How many characters' `keydown` the page cancelled. */
  let cancelled = 0;
  for (const [index, character] of characters.entries()) {
    if (index > 0) {
      // eslint-disable-next-line no-await-in-loop
      await nextTask();
      follow();
      const cause = between?.();
      if (cause) return cause;
    }
    const last = index === characters.length - 1;
    const down = sendCharacter(input, character, {
      insert: () => {
        typed += character;
        setter.call(input, input.type === "number" ? typed : current() + character);
        if (last) {
          leaving?.arm();
          announce();
        }
      },
      keptOut: () => {
        refused = true;
        if (last) announce();
      },
      follow,
    });
    if (!down) cancelled++;
  }
  // A page that types a cancelled key itself, as a framework does, may write it only once
  // its handlers' microtasks and short timers ran, and one that strips a character it does
  // not allow from the field cancels nothing.
  await gap();
  follow();
  const stopped = settled(refused, false);
  if (stopped === "refused" && cancelled === characters.length && current() === "")
    keysCancelled?.();
  if (stopped) return stopped;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  follow();
  return leave();
}

/** What a caller of {@link retypeLastCharacter} checks as the page and the person act. */
interface RetypeChecks {
  /** Whether the typing may go on, asked after each of the page's turns. */
  goes: () => boolean;
  /** Whether `input` is still the one that was typed into, for putting its value back. */
  same: () => boolean;
}

/**
 * Focuses `input`, which still holds the `value` typed into it, and types its last character
 * again, keeping the focus there, for a page that takes a value only while its input has focus
 * (ADR 0010 amendment of 2026-12-30). The character is deleted first, as with Backspace: an
 * `input` event without a changed value tells a framework such as React nothing. The input ends
 * with `value` again: when the page emptied it on focus or kept the deletion or the character
 * out, `value` is put back with one `input` event, once the page had its pause to write it
 * itself. Whether it was typed: not when the input took no focus, which is left as it is, nor
 * once `goes` says no. Nothing is written then but the deleted character, and that only into
 * the same input (`same`) while it holds the rest of the value alone.
 */
export async function retypeLastCharacter(
  input: HTMLInputElement,
  value: string,
  setter: Setter,
  { goes, same }: RetypeChecks,
): Promise<boolean> {
  if (!focusElement(input)) return false;
  const follow = followFocus();
  const last = [...value].at(-1)!;
  const rest = value.slice(0, -last.length);
  const putBack = () => {
    setter.call(input, value);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
    follow();
  };
  let deleted = false;
  const stopped = () => {
    if (goes()) return false;
    if (deleted && same() && heldValue(input) === rest) putBack();
    return true;
  };
  if (stopped()) return false;
  if (heldValue(input) === value && deleteText(input, setter, rest)) {
    deleted = true;
    follow();
    await nextTask();
    follow();
    if (stopped()) return false;
    if (heldValue(input) === rest)
      sendCharacter(input, last, {
        insert: () => setter.call(input, value),
        keptOut: () => undefined,
        follow,
      });
  }
  if (heldValue(input) !== value) {
    await gap();
    follow();
    if (stopped()) return false;
    if (heldValue(input) !== value) putBack();
  }
  return true;
}
