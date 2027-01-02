import type { LoginReadiness } from "./wire";
import { watchSubmission } from "../page/code-submission";
import { retypeLastCharacter } from "../page/enter-value";
import { blurElement, focusedElement } from "../page/focus";
import { containsAcross, formOf, readingPage } from "../page/shadow";
import { disabledControl, writable } from "../page/target-state";
import { matches, pagePath, readinessMiss } from "./content-dom";
import type { ContentSession } from "./content-session";

// A page may enable its button only for a value typed while the input keeps its focus: Apple
// Account's sign-in looks 50 ms after the change whether the input still has focus, which a
// fill has taken from it by then (#2554, ADR 0010 amendment of 2026-12-30).

/**
 * How long the retyped input keeps its focus while the button stays disabled: a bound, so a page
 * that takes a value only once its input is left gets that too. More than the second Chrome
 * delays a hidden page's timers by.
 */
const KEEP_FOCUS_MS = 1_500;

/**
 * What the person does with the page, as Chrome reports it. A Tab out of another frame sends
 * this document its `keyup` alone.
 */
const personEvents = ["keydown", "keyup", "beforeinput", "input", "pointerdown"] as const;

/** Whether the person did anything in this document since the call, until `signal` ends. */
function watchPerson(signal: AbortSignal): () => boolean {
  let acted = false;
  const act = ({ isTrusted }: Event) => {
    if (isTrusted) acted = true;
  };
  for (const type of personEvents) window.addEventListener(type, act, { capture: true, signal });
  return () => acted;
}

/** The last input a fill typed an identifier into, until it is forgotten ({@link forgetTyped}). */
interface Typed {
  input: HTMLInputElement;
  value: string;
  /** Whether the page showed signs of submitting the value by itself since its typing began. */
  sent: () => boolean;
  /** Whether the person, and not the page alone, may have given the input the focus it has. */
  personFocused: () => boolean;
  /** Aborted once it is forgotten; ends its listeners. */
  forgotten: AbortController;
  /** It was typed again, which happens once a fill. */
  again: boolean;
}

/** An input that keeps its focus until the button is enabled, or `until`, when `leave` ends it. */
export interface KeptFocus {
  until: number;
  leave: () => void;
}

const lastTyped = new WeakMap<ContentSession, Typed>();

/**
 * Forgets what the last fill typed: at the next fill or click, once the click's wait ended, and
 * once the login ended or was cancelled.
 */
export function forgetTyped(context: ContentSession): void {
  lastTyped.get(context)?.forgotten.abort();
  lastTyped.delete(context);
}

/**
 * Keeps the identifier a fill is about to type last, for {@link retypeForButton}, and watches
 * from now on whether the page submits it by itself. Never for a secret.
 */
export function noteTyped(context: ContentSession, input: HTMLInputElement, value: string): void {
  forgetTyped(context);
  const forgotten = new AbortController();
  const { signal } = forgotten;
  const sent = watchSubmission(input, signal);
  // A fill leaves an input that holds its value already as it is, its focus too.
  const kept = input.value === value && focusedElement() === input;
  const acted = watchPerson(signal);
  const personFocused = () => kept || acted();
  lastTyped.set(context, { input, value, sent, personFocused, forgotten, again: false });
  context.waits.signal.addEventListener("abort", () => forgetTyped(context), { signal });
}

/**
 * Types the last character of the document's last fill again, once a fill, when the button of
 * the click step `readiness` waits for shows but is disabled, and keeps the focus in that input.
 * Only while the input holds exactly what was typed, nothing else has focus (another focused
 * input is one the person may use, and so is this one unless the page alone can have focused it,
 * as Apple Account's sign-in does with each error it shows, #2709) and the page shows no sign of
 * submitting the value by itself. Nothing to type answers at once; else until when the input
 * keeps its focus and how it is left then: not once the person acted or it holds something else.
 */
export function retypeForButton(
  context: ContentSession,
  readiness: LoginReadiness,
): Promise<KeptFocus | undefined> | undefined {
  const typed = lastTyped.get(context);
  // Read at every look, also once it was typed again: a sign counts for good once it showed.
  const submitted = typed?.sent();
  if (
    !typed ||
    typed.again ||
    submitted ||
    readiness.require !== "clickable" ||
    readiness.accounts ||
    readiness.targets.length !== 1 ||
    readingPage(() => readinessMiss(readiness)) !== "not-clickable" ||
    !disabledControl(matches(readiness.targets[0]!)[0])
  )
    return undefined;
  const { input, value, sent, personFocused, forgotten } = typed;
  const { signal } = forgotten;
  // Without a focused element the body has focus, or a dialog's own box around the input.
  const active = focusedElement();
  if (active && (active === input ? personFocused() : !containsAcross(active, input)))
    return undefined;
  typed.again = true;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter || !value || !writable(input) || input.value !== value) return undefined;
  const personActed = watchPerson(signal);
  const form = formOf(input);
  const same = () =>
    pagePath() === readiness.path && input.isConnected && formOf(input) === form && !sent();
  const goes = () => !signal.aborted && !personActed() && writable(input) && same();
  // In an unfocused window Chrome sent the page no `focus` for its own move to the input, so
  // the move is made again. Elsewhere a second `focus` could bring back the page's error.
  if (active === input && !document.hasFocus()) blurElement(input);
  return retypeLastCharacter(input, value, setter, { goes, same }).then((done) =>
    done
      ? {
          until: Date.now() + KEEP_FOCUS_MS,
          leave: () => {
            if (signal.aborted || personActed()) return;
            if (input.value !== value || focusedElement() !== input) return;
            // The typing again took back what the page made of the fill's `change`.
            if (!sent()) input.dispatchEvent(new Event("change", { bubbles: true }));
            if (focusedElement() === input) blurElement(input);
          },
        }
      : undefined,
  );
}
