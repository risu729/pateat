// What a card issuer's page answers to a card verification form Pateat filled (ADR 0035
// amendment of 2026-12-25). Only that it was submitted, and that it was refused, leave here.
import { sendMessage } from "../messaging/protocol";
import { sendingControls } from "../page/card-payment";
import {
  emptiedFill,
  fillBaseline,
  fillRejection,
  type FillBaseline,
  type FilledControl,
} from "../page/fill-checks";
import { submitsForm } from "../page/form-destination";
import { nextFrame } from "../page/frames";
import { formOf } from "../page/shadow";
import { choosable, codeMarked, writable } from "../page/target-state";
import type { CardFillCommand, CardFillInput, CardFillSubmitted } from "./card-fill-wire";
import { type Located, untouched } from "./content-card-controls";

/** The submission of a filled card verification form, as `watchFilled` follows it. */
export type SubmissionWatch = {
  /** Whether the values were submitted as Pateat put them in. */
  submitted(): boolean;
  /** Reads the page's answer in place: tells the worker, once, that it refused the values. */
  read(): void;
};

/**
 * Follows the submission of a filled card verification form until `signal` ends it. The
 * person submits it, Pateat never does: by the form's own `submit`, by a press of a button
 * that sends the inputs (`sendingControls`; only of the form's submit buttons where there is
 * one, as another may only show the code), or by Enter in an input. A `submit` event the
 * page's script made up counts only once the person pressed something in the page, as a
 * script that sends the form from a button of its own may make one up. The worker is told once
 * (`card.fill.submitted`), and from then on the values are not taken back. Values the
 * person edited are no longer the card's: `end` is called and nothing is told.
 *
 * After that the page refused the values in place (`card.fill.refused`) when it emptied an
 * input, marked one itself as invalid, or put empty inputs in their place, and for an
 * emptied or replaced one still asks for every input of the form. An alert or a
 * status says nothing here, as it may tell of the page's progress. A page may empty its
 * inputs as it sends them, so inputs already empty at the first frame after the submission
 * are no answer. Once the page is being left, the next one tells; a page whose script moved
 * on to another path without the form is told once (`card.fill.left`), and the watch ends, as
 * it does once the person edits a value (`card.fill.edited`): what they send next is theirs.
 */
export function watchSubmission(
  view: Window,
  command: CardFillCommand,
  form: {
    controls: readonly Located[];
    inputs: readonly FilledControl[];
    find(input: CardFillInput): Located | undefined;
    /** Whether the person edited a filled input; `before` an edit that begins now. */
    edited(before?: boolean): boolean;
    end(): void;
  },
  signal: AbortSignal,
): SubmissionWatch {
  const { document } = view;
  const { inputs } = form;
  /** The page as it stood at the submission. */
  let sent: FillBaseline | undefined;
  /** The page emptied an input as it sent them; undefined until that is read. */
  let cleared: boolean | undefined;
  /** Whether each filled input looked like a one-time code's as Pateat filled it. */
  const lookedLikeCode = form.controls.map(
    (control) => control.kind === "input" && codeMarked(control.element),
  );
  /** The path the values were sent from. */
  let sentFrom = "";
  const tell = (type: CardFillSubmitted["type"]) =>
    void sendMessage("card", { version: 1, type, fillId: command.fillId }).catch(() => undefined);
  /**
   * The page still shows every input of the form: one it reuses or shows for something else,
   * as for a mailed code once it accepted the card, asks for no card again. An input that
   * looked like a code's from the start, as a "Card verification code", still does.
   */
  const asksAgain = () =>
    command.inputs.every((input, at) => {
      const now = form.find(input);
      if (!now || now.kind === "radios") return now !== undefined;
      if (now.kind === "select") return choosable(now.element);
      return writable(now.element) && (lookedLikeCode[at] || !codeMarked(now.element));
    });
  /**
   * The page or the browser marks an input itself as invalid. Being emptied, which makes a
   * required one invalid too, is read by {@link emptied}.
   */
  const marked = (at: FillBaseline) =>
    inputs.some((input, index) => {
      const answer = fillRejection(
        [input],
        { ...at, inputs: [at.inputs[index]!] },
        { statuses: false },
      );
      return answer?.fieldIndex !== undefined && answer.detail !== "input-value-missing";
    });
  const emptied = () =>
    sent !== undefined && emptiedFill(inputs, sent, (input) => writable(input)) !== undefined;
  const replaced = () =>
    command.inputs.some((input, at) => {
      const now = form.find(input);
      return (
        now !== undefined &&
        now.kind !== "radios" &&
        now.element !== form.controls[at]!.element &&
        untouched(now)
      );
    });
  const read = (event?: Event) => {
    if (!sent || cleared === undefined || signal.aborted) return;
    if (
      view.location.pathname !== sentFrom &&
      form.controls.every((control) => !control.element.isConnected) &&
      command.inputs.every((input) => !form.find(input))
    ) {
      tell("card.fill.left");
      return form.end();
    }
    // Emptied by the person, it is no answer of the site's: their editing is read first.
    if (form.edited(event?.type === "beforeinput")) {
      tell("card.fill.edited");
      return form.end();
    }
    if (marked(sent) || (((!cleared && emptied()) || replaced()) && asksAgain())) {
      tell("card.fill.refused");
      form.end();
    }
  };
  const submitted = () => {
    if (sent) return;
    if (form.edited()) return form.end();
    sent = fillBaseline(inputs);
    sentFrom = view.location.pathname;
    tell("card.fill.submitted");
    const first = () => {
      cleared = emptied();
      read();
    };
    void nextFrame(view).then(first, first);
  };
  const options = { capture: true, signal };
  /** The person pressed something in the page, by itself no submission. */
  let pressed = false;
  const owner = formOf(inputs[0]!);
  (owner ?? document).addEventListener(
    "submit",
    (event) => {
      if (event.isTrusted || pressed) submitted();
    },
    options,
  );
  document.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted) return;
      pressed = true;
      const path = event.composedPath();
      const buttons = sendingControls(inputs);
      const submitters = buttons.filter(
        (button) => submitsForm(button) && formOf(button) === owner,
      );
      if ((submitters.length ? submitters : buttons).some((button) => path.includes(button)))
        submitted();
    },
    options,
  );
  document.addEventListener(
    "keydown",
    (event) => {
      const [target] = event.composedPath();
      if (
        event.isTrusted &&
        event.key === "Enter" &&
        !event.isComposing &&
        inputs.some((input) => input === target)
      )
        submitted();
    },
    options,
  );
  // An emptied input is read before the person types into it again.
  for (const type of ["focusin", "beforeinput"]) document.addEventListener(type, read, options);
  view.addEventListener("beforeunload", () => sent && form.end(), { signal });
  return { submitted: () => sent !== undefined, read };
}
