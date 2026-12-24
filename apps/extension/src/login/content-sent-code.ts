import type * as v from "valibot";
import { sendMessage } from "../messaging/protocol";
import { codeFieldSource } from "../page/code-source";
import { splitCodeOf } from "../page/code-submission";
import { formOf, shadowRoots } from "../page/shadow";
import { textInput, writable } from "../page/target-state";
import type { commandSchema } from "./wire";
import type { Respond } from "./content-command";
import type { ContentSession } from "./content-session";
import { matches, pagePath } from "./content-dom";

type Command = v.InferOutput<typeof commandSchema>;
type Watch = Extract<Command, { type: "login.sent-code.watch" }>;

/**
 * Each document's watch of a sent code's input: whether the person typed during it, kept
 * after its listeners stopped, so a fill of the code that the worker sent before it heard
 * of the typing is refused here (`sentCodeRefusal`). Never a value.
 */
type SentCodeWatch = { listening: AbortController; typed: boolean; anyInput: boolean };
const watches = new WeakMap<ContentSession, SentCodeWatch>();

/**
 * Ends the document's watch of a sent code's input, and forgets it: the login ended, or left
 * the page to the person (`left`), which a watch of any input outlasts: it runs in a page
 * that is theirs.
 */
export function stopSentCodeWatch(context: ContentSession, left = false): void {
  if (left && watches.get(context)?.anyInput) return;
  watches.get(context)?.listening.abort();
  watches.delete(context);
}

/**
 * Watches the code input a login waits to type a code sent to the person into (ADR 0092),
 * and says once, without any value, when the person types into it, into another text input
 * of its form or, for a code split over inputs outside any form, into another of them: a
 * trusted `beforeinput`, `input` or `paste` event, read where it began, inside a shadow
 * root too, with the input found again at each event, as a page may render it anew.
 * Pateat's own typing sends no trusted event. Without a target it watches every text input
 * of the document, wherever it goes: the page after the person chose where the code goes,
 * whose input may not be known yet (ADR 0092 amendment of 2026-12-24). Answers `ok: false` when the page is no
 * longer on `path` or the input is not there alone.
 */
export function watchSentCode(context: ContentSession, command: Watch, respond: Respond): void {
  stopSentCodeWatch(context);
  const { target } = command;
  const here = !context.cancelled && pagePath() === command.path;
  const found = here && target ? matches(target) : [];
  const field = found.length === 1 ? found[0] : undefined;
  if (!here || (target && !(field instanceof HTMLInputElement))) {
    respond({ ok: false });
    return;
  }
  const watch: SentCodeWatch = {
    listening: new AbortController(),
    typed: false,
    anyInput: target === undefined,
  };
  watches.set(context, watch);
  const { signal } = watch.listening;
  const observer = new MutationObserver(() => attach());
  const stop = () => {
    clearTimeout(timer);
    observer.disconnect();
    watch.listening.abort();
  };
  const timer = setTimeout(stop, command.timeoutMs);
  const codeInput = () => {
    const now = target ? matches(target) : [];
    const [input] = now.length === 1 ? now : [field];
    return input instanceof HTMLInputElement ? input : undefined;
  };
  const ownInput = (origin: EventTarget | undefined) => {
    if (!(origin instanceof HTMLInputElement) || !textInput(origin)) return false;
    const code = codeInput();
    if (!code) return true;
    if (origin === code || origin === field) return true;
    const form = formOf(code);
    if (form) return formOf(origin) === form;
    // A code split over one input per digit outside any form is typed into the others too.
    return splitCodeOf(code, writable)?.includes(origin) === true;
  };
  const typed = (event: Event) => {
    if (watch.typed || !event.isTrusted || !ownInput(event.composedPath()[0])) return;
    watch.typed = true;
    stop();
    void sendMessage("login", {
      version: 1,
      type: "login.document.code-typed",
      token: context.token,
    }).catch(() => undefined);
  };
  const listen = (tree: Document | ShadowRoot) => {
    for (const type of ["beforeinput", "input", "paste"])
      tree.addEventListener(type, typed, { capture: true, signal });
  };
  // A closed shadow root hides where an event began from a listener outside it, so each
  // root gets its own, as the record of the person's own edits does (`fill-edits.ts`).
  const roots = new WeakSet<ShadowRoot>();
  const attach = () => {
    if (signal.aborted) return;
    for (const root of shadowRoots(document))
      if (!roots.has(root)) {
        roots.add(root);
        listen(root);
      }
  };
  listen(document);
  attach();
  observer.observe(document, { childList: true, subtree: true });
  document.addEventListener("focusin", attach, { capture: true, signal });
  context.waits.signal.addEventListener("abort", stop, { signal });
  respond({ ok: true });
}

/** Whether the person typed into the sent code's inputs during the document's watch. */
export const sentCodeTyped = (context: ContentSession) => watches.get(context)?.typed === true;

/**
 * Why a code sent to the person must not go into `input` now (ADR 0092), read in the task
 * that types it: no watch of the person's typing ran in this document (`code-unwatched`),
 * the person typed during it or the input holds a value (`code-typed`), or the page's words
 * no longer say a code was sent, as after the person switched it to an authenticator app's
 * code in place (`code-not-sent`); with `chosen`, only words that name an authenticator app
 * refuse it (ADR 0092 amendment of 2026-12-24). Undefined when it may go in. Never keeps a value.
 */
export function sentCodeRefusal(
  context: ContentSession,
  input: Element,
  /** Where its code goes was chosen on the page before (`destinationChosen`). */
  chosen: boolean,
): "code-unwatched" | "code-typed" | "code-not-sent" | undefined {
  const watch = watches.get(context);
  if (!watch) return "code-unwatched";
  if (watch.typed) return "code-typed";
  if (!(input instanceof HTMLInputElement)) return "code-not-sent";
  const source = codeFieldSource(input);
  if (chosen ? source === "authenticator" : source !== "sent") return "code-not-sent";
  return input.value === "" ? undefined : "code-typed";
}

/** Strings of `length` digits a digits-only `pattern` takes: all zeros, and counting up. */
const digitStrings = (length: number) => [
  "0".repeat(length),
  Array.from({ length }, (_, index) => String((index + 1) % 10)).join(""),
];

/**
 * Whether `input` takes digits only: a number or tel input, `inputmode="numeric"`,
 * `"decimal"` or `"tel"`, or a `pattern` that refuses `characters` but takes a string of
 * as many digits (read as the browser reads it, whole and with the `v` flag; a pattern
 * that does not compile is ignored, as the browser does). A pattern that refuses digits of
 * that length too refuses something other than letters: the fill's own checks answer it as
 * for any value a page's pattern refuses (`fill-rejected`, `input-pattern-mismatch`).
 */
function digitsOnly(input: HTMLInputElement, characters: string): boolean {
  if (input.type === "number" || input.type === "tel") return true;
  const mode = input.getAttribute("inputmode")?.trim().toLowerCase();
  if (mode === "numeric" || mode === "decimal" || mode === "tel") return true;
  const pattern = input.getAttribute("pattern");
  if (pattern === null) return false;
  let compiled: RegExp;
  try {
    compiled = new RegExp(`^(?:${pattern})$`, "v");
  } catch {
    return false;
  }
  return (
    !compiled.test(characters) &&
    digitStrings([...characters].length).some((digits) => compiled.test(digits))
  );
}

/**
 * A code sent to the person that holds a letter goes only into inputs that take letters
 * (owner, 2026-12-11 10:50 UTC: codes with letters are typed too): `code-letters` when its
 * input, or for a split code the input of any of its characters, takes digits only
 * (`digitsOnly`), so the page is left to the person rather than given part of a code.
 * Undefined for a code of digits, or one its inputs take. Never keeps a value.
 */
export function sentCodeLetters(
  inputs: readonly HTMLInputElement[],
  code: string,
): "code-letters" | undefined {
  if (!/[^0-9]/u.test(code)) return undefined;
  const refused =
    inputs.length > 1
      ? inputs.some((input, index) => digitsOnly(input, code[index] ?? ""))
      : inputs.some((input) => digitsOnly(input, code));
  return refused ? "code-letters" : undefined;
}
