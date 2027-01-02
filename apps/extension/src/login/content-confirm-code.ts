import type * as v from "valibot";
import {
  buttonsBeside,
  confirmCodeField,
  emptyCodeField,
  pressAsksForCode,
  pressGoesBack,
  pressSendsCode,
  showsCodeField,
  showsTypedCode,
  type ConfirmCodeField,
} from "../page/confirm-code";
import { pageShowsAmount } from "../page/amount";
import { codeApprovesOther, codeFieldSource, codeResetsPassword } from "../page/code-source";
import { closestAcross, formOf } from "../page/shadow";
import { isButton, isScriptButton } from "../page/text";
import { sendMessage } from "../messaging/protocol";
import type { CodeFieldMessage, readySchema } from "./wire";
import { codeStartKind, lookOnChange, matches, pagePath, submitButton } from "./content-dom";

type Armed = NonNullable<v.InferOutput<typeof readySchema>["codes"]>;

/**
 * Why a code sent to the person must not go into `input` of a page after the login now (ADR
 * 0035 amendment of 2026-12-25), read in the task that types it: the page no longer shows this
 * one empty code field. Undefined when it may go in.
 */
export const confirmCodeMiss = (input: Element): "code-not-sent" | undefined =>
  confirmCodeField(document)?.input === input ? undefined : "code-not-sent";

/**
 * Why an authenticator app's code must not go into `input` of a page after the login now (ADR
 * 0035 amendment of 2026-12-31), read in the task that types it: the page says its code was sent
 * to the person, or one is awaited for a field that names no such app. With `reset`, the page no
 * longer resets a password, or shows another field than this one empty one for the app's code.
 */
export function appCodeMiss(
  input: HTMLInputElement,
  { awaited, reset }: { awaited?: true | undefined; reset?: true | undefined },
): "code-sent" | "code-page" | undefined {
  if (reset) {
    const field = emptyCodeField(document);
    return field?.app && field.input === input && codeResetsPassword(input, buttonsBeside(input))
      ? undefined
      : "code-page";
  }
  const source = codeFieldSource(input);
  return source === "sent" || (awaited && source !== "authenticator") ? "code-sent" : undefined;
}

/**
 * Whether `field`'s page is more than a sign-in's, as a login that starts there reads it. Of
 * several buttons beside the field none is known to be the code's, so one that opens an account
 * says nothing: a login that starts there reads its own button (`codePageMiss`).
 */
function asksOther(field: HTMLInputElement): boolean {
  const buttons = buttonsBeside(field);
  const beside = buttons.length > 1;
  return (
    pageShowsAmount(document) ||
    codeApprovesOther(field) ||
    buttons.some((button) => codeApprovesOther(field, button, { beside }))
  );
}

/**
 * What the worker is told of the field; nothing of one for an authenticator app's code where no
 * login could start, but on a page that resets a password (`reset`), where none ever does.
 */
function fieldMessage(
  { input, target, length, sent, money, app }: ConfirmCodeField,
  from: string | undefined,
): CodeFieldMessage["field"] {
  const other = money || asksOther(input);
  const reset = app && codeResetsPassword(input, buttonsBeside(input));
  const start = other || reset ? undefined : codeStartKind(target);
  if (app && !start && !reset) return undefined;
  return {
    target,
    ...(length === undefined ? {} : { length }),
    ...(sent ? { sent } : {}),
    ...(other ? { other } : {}),
    ...(reset ? { reset } : {}),
    ...(from === undefined ? {} : { from }),
    ...(start ? { start } : {}),
  };
}

/**
 * Whether the page is about to go on by itself: it says so, as a page between two others does,
 * whose `<meta http-equiv="refresh">` names the next one.
 */
const goesOn = () => document.querySelector("meta[http-equiv='refresh' i][content*='url' i]");

/**
 * Watches a page after the login for a code sent to the person (ADR 0035 amendment of
 * 2026-12-25), once the worker's answer to the document's announcement allows it (`answered`),
 * in the tab's top document alone: it says when the page shows a code's empty field, when it
 * shows none any more or the person pressed something beside none, and that they pressed a
 * button that may lead to one.
 * A press that names sending a code is reported from the start on, as the page may go on at
 * once: the worker decides whether it may have a code. Only trusted clicks and Enter count, and
 * nothing here clicks, presses or holds anything.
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
  // The person pressed a button or link of this document, or Enter in it.
  let acted = false;
  // The paths whose first press that may lead to a code was reported (`known`).
  const known = new Set<string>();
  // The paths where it said that the person pressed something beside no code's field.
  const without = new Set<string>();

  /**
   * The document's `age`, unless the person pressed something in it: its page may then speak of
   * a code sent since, while an earlier one is still on its way.
   */
  const age = () => (top && !acted ? { age: Math.max(0, Math.floor(performance.now())) } : {});
  const tell = (message: Record<string, unknown>) =>
    void sendMessage("login", { version: 1, token: context.token, ...message }).catch(
      () => undefined,
    );
  /**
   * Says once that the person pressed something on a page that shows no code's field. That it
   * shows none is no sign by itself: one that is drawn after a header's links, or that goes on
   * by itself, may still ask for a code.
   */
  function settle(path: string): void {
    if (!watching || without.has(path) || goesOn() || showsCodeField(document)) return;
    without.add(path);
    tell({ type: "login.document.code-field", path, settled: true });
  }
  function look(): void {
    if (context.cancelled) return stop();
    const path = pagePath();
    if (reported && (reported.path !== path || !showsCodeField(document))) {
      tell({ type: "login.document.code-field", path: reported.path });
      reported = undefined;
    }
    // A field being filled, by the person or Pateat, stays the one reported.
    const field = emptyCodeField(document);
    const now = field && fieldMessage(field, pressed);
    if (!now) return;
    const message = JSON.stringify(now);
    if (reported?.message === message && !forgotten) return;
    reported = { path, message };
    forgotten = false;
    tell({ type: "login.document.code-field", path, field: now });
  }
  /** The elements that the page's verification recipes fill and press. */
  const recipeParts = () => armed?.sends?.flatMap((target) => matches(target)) ?? [];
  /**
   * Whether the first press of `control`, or Enter in `input`, may lead to a code page: any on
   * a page that led to one before, and on a verification page one that sends its form on, but
   * never one that goes back.
   */
  function mayLead(control: HTMLElement | undefined, input: HTMLInputElement | undefined): boolean {
    if (!armed || armed.path !== pagePath() || known.has(armed.path)) return false;
    const parts = recipeParts();
    if (control && parts.includes(control)) return true;
    if (control && pressGoesBack(control)) return false;
    if (armed.leads) return true;
    if (input && parts.includes(input)) return true;
    const from = control ? submitButton(control) && formOf(control) : input && formOf(input);
    return Boolean(from) && parts.some((part) => partForm(part) === from);
  }
  function press(control: HTMLElement | undefined, input?: HTMLInputElement): void {
    const path = pagePath();
    const leads = mayLead(control, input);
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
      without.clear();
      tell({ type: "login.document.code-press", path, known: true });
    }
  }
  const onClick = (event: MouseEvent) => {
    if (!event.isTrusted || context.cancelled) return;
    const control = event
      .composedPath()
      .find(
        (target): target is HTMLElement =>
          target instanceof HTMLElement &&
          (isButton(target) || isScriptButton(target) || target instanceof HTMLAnchorElement),
      );
    if (!control) return;
    acted = true;
    // A link counts only when it names a code and sending it, or a recipe presses it.
    if (
      !(control instanceof HTMLAnchorElement) ||
      pressSendsCode(control) ||
      recipeParts().includes(control)
    )
      press(control);
    settle(pagePath());
  };
  const onKey = (event: KeyboardEvent) => {
    if (!event.isTrusted || event.key !== "Enter" || event.isComposing || context.cancelled) return;
    acted = true;
    const [target] = event.composedPath();
    // The browser clicks the form's submit button itself, which `onClick` hears; a form
    // without one, or a page that listens for the key, gives no click.
    if (target instanceof HTMLInputElement && !isButton(target) && !submitsByClick(target)) {
      press(undefined, target);
      settle(pagePath());
    }
  };
  function listen(): void {
    if (listening || !top || context.cancelled) return;
    listening = new AbortController();
    const options = { capture: true, signal: listening.signal };
    document.addEventListener("click", onClick, options);
    document.addEventListener("keydown", onKey, options);
  }
  function start(): void {
    listen();
    if (watching || context.cancelled) return;
    watching = lookOnChange(document, look);
    watching.later();
  }
  function stop(): void {
    watching?.stop();
    watching = undefined;
    listening?.abort();
    listening = undefined;
    reported = undefined;
  }
  listen();
  return {
    age,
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

/** The form an element a recipe names belongs to. */
const partForm = (part: Element) =>
  part instanceof HTMLInputElement || part instanceof HTMLButtonElement
    ? formOf(part)
    : closestAcross(part, "form");

/** Whether Enter in `input` has the browser click a submit button of its form. */
function submitsByClick(input: HTMLInputElement): boolean {
  const form = formOf(input);
  return form !== null && [...form.elements].some((element) => submitButton(element));
}
