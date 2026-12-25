import type * as v from "valibot";
import {
  buttonsBeside,
  confirmCodeField,
  pressAsksForCode,
  pressSendsCode,
  showsCodeField,
  showsTypedCode,
  type ConfirmCodeField,
} from "../page/confirm-code";
import { pageShowsAmount } from "../page/amount";
import { codeApprovesOther } from "../page/code-source";
import { formOf } from "../page/shadow";
import { isButton, isScriptButton } from "../page/text";
import { sendMessage } from "../messaging/protocol";
import type { CodeFieldMessage, commandSchema, readySchema } from "./wire";
import { lookOnChange, pagePath, submitButton } from "./content-dom";

type Armed = NonNullable<v.InferOutput<typeof readySchema>["codes"]>;
type Execute = Extract<v.InferOutput<typeof commandSchema>, { type: "login.execute" }>;

/**
 * Why a code sent to the person must not go into `input` of a page after the login now (ADR
 * 0035 amendment of 2026-12-25), read in the task that types it: the page no longer shows this
 * one empty code field, or, without the person's press in the popup (`auto`), it may move
 * money. Undefined when it may go in.
 */
export function confirmCodeMiss(
  input: Element,
  asked: NonNullable<Execute["confirmCode"]>,
): "code-not-sent" | "code-page" | undefined {
  const field = confirmCodeField(document);
  if (field?.input !== input) return "code-not-sent";
  return field.money && asked === "auto" ? "code-page" : undefined;
}

/** Whether `field`'s page is more than a sign-in's, as a login that starts there reads it. */
const asksOther = (field: HTMLInputElement) =>
  pageShowsAmount(document) ||
  [undefined, ...buttonsBeside(field)].some((button) => codeApprovesOther(field, button));

const fieldMessage = (
  { input, target, length, sent, money }: ConfirmCodeField,
  from: string | undefined,
): NonNullable<CodeFieldMessage["field"]> => ({
  target,
  ...(length === undefined ? {} : { length }),
  ...(sent ? { sent } : {}),
  ...(money ? { money } : {}),
  ...(money || asksOther(input) ? { other: true as const } : {}),
  ...(from === undefined ? {} : { from }),
});

/**
 * Watches a page after the login for a code sent to the person (ADR 0035 amendment of
 * 2026-12-25), once the worker's answer to the document's announcement allows it (`answered`),
 * in the tab's top document alone: it says when the page shows a code's empty field and when it
 * shows none any more, and that the person pressed a button that may lead to one. Only trusted
 * clicks and Enter count, and nothing here clicks, presses or holds anything.
 */
export function createConfirmCode(
  context: { token: string; readonly cancelled: boolean },
  { top = window.top === window }: { top?: boolean | undefined } = {},
) {
  let armed: (Armed & { path: string }) | undefined;
  let watching: { later: () => void; stop: () => void } | undefined;
  let listening: AbortController | undefined;
  // The field last reported, as its message, and the path it was reported on.
  let reported: { path: string; message: string } | undefined;
  // The worker may not know the reported field: it restarted, or a press replaced its wait.
  let forgotten = false;
  // The path of the person's last press in this document, which a field shown in place came of.
  let pressed: string | undefined;
  // The paths whose first press of any button was reported (`known`).
  const known = new Set<string>();

  const tell = (message: Record<string, unknown>) =>
    void sendMessage("login", { version: 1, token: context.token, ...message }).catch(
      () => undefined,
    );
  function look(): void {
    if (context.cancelled) return stop();
    const path = pagePath();
    if (reported && (reported.path !== path || !showsCodeField(document))) {
      tell({ type: "login.document.code-field", path: reported.path });
      reported = undefined;
    }
    // A field being filled, by the person or Pateat, stays the one reported.
    const field = confirmCodeField(document);
    if (!field) return;
    const now = fieldMessage(field, pressed);
    const message = JSON.stringify(now);
    if (reported?.message === message && !forgotten) return;
    reported = { path, message };
    forgotten = false;
    tell({ type: "login.document.code-field", path, field: now });
  }
  function press(control: HTMLElement | undefined): void {
    if (context.cancelled) return;
    const path = pagePath();
    const leads = armed?.leads === true && armed.path === path && !known.has(path);
    pressed = path;
    // A form's button beside a code typed in sends that code, unless its name asks for one.
    const typed = control !== undefined && submitButton(control) && showsTypedCode(document);
    if (control && pressSendsCode(control) && (!typed || pressAsksForCode(control))) {
      tell({ type: "login.document.code-press", path });
      // The field that stands already is the next code's too.
      forgotten = true;
      watching?.later();
    } else if (leads) {
      known.add(path);
      tell({ type: "login.document.code-press", path, known: true });
    }
  }
  const onClick = (event: MouseEvent) => {
    if (!event.isTrusted) return;
    const control = event
      .composedPath()
      .find(
        (target): target is HTMLElement =>
          target instanceof HTMLElement &&
          (isButton(target) || isScriptButton(target) || target instanceof HTMLAnchorElement),
      );
    // A link counts only when it names a code and sending it.
    if (!control || (control instanceof HTMLAnchorElement && !pressSendsCode(control))) return;
    press(control);
  };
  const onKey = (event: KeyboardEvent) => {
    if (!event.isTrusted || event.key !== "Enter" || event.isComposing) return;
    const [target] = event.composedPath();
    // The browser clicks the form's submit button itself, which `onClick` hears; a form
    // without one, or a page that listens for the key, gives no click.
    if (target instanceof HTMLInputElement && !isButton(target) && !submitsByClick(target))
      press(undefined);
  };
  function start(): void {
    if (watching || context.cancelled) return;
    watching = lookOnChange(document, look);
    listening = new AbortController();
    const options = { capture: true, signal: listening.signal };
    document.addEventListener("click", onClick, options);
    document.addEventListener("keydown", onKey, options);
    watching.later();
  }
  function stop(): void {
    watching?.stop();
    watching = undefined;
    listening?.abort();
    listening = undefined;
    reported = undefined;
  }
  return {
    /** Takes the worker's answer to the document announced on `path`. */
    answered(codes: Armed | undefined, path: string | undefined): void {
      if (!top) return;
      if (!codes || path === undefined) {
        armed = undefined;
        stop();
        return;
      }
      armed = { ...codes, path };
      // A restarted worker has the page announce itself; a known field changes nothing.
      forgotten = true;
      if (watching) watching.later();
      else start();
    },
    stop,
  };
}

/** Whether Enter in `input` has the browser click a submit button of its form. */
function submitsByClick(input: HTMLInputElement): boolean {
  const form = formOf(input);
  return form !== null && [...form.elements].some((element) => submitButton(element));
}
