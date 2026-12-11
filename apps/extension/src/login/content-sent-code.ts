import type * as v from "valibot";
import { sendMessage } from "../messaging/protocol";
import type { commandSchema } from "./wire";
import type { Respond } from "./content-command";
import type { ContentSession } from "./content-session";
import { matches, pagePath } from "./content-dom";

type Command = v.InferOutput<typeof commandSchema>;
type Watch = Extract<Command, { type: "login.sent-code.watch" }>;

/** Each document's running `login.sent-code.watch`, ended by `stopSentCodeWatch`. */
const watches = new WeakMap<ContentSession, AbortController>();

/** Ends the document's watch of a sent code's input, if one runs. */
export function stopSentCodeWatch(context: ContentSession): void {
  watches.get(context)?.abort();
  watches.delete(context);
}

/**
 * Watches the code input a login waits to type a code sent to the person into (ADR 0092),
 * and says once, without any value, when the person types into it or into another input of
 * its form: a trusted `beforeinput`, `input` or `paste` event. Pateat's own fill sends no
 * trusted event, and the worker stops the watch before it fills anyway. Answers `ok: false`
 * when the page is no longer on `path` or the input is not there alone.
 */
export function watchSentCode(context: ContentSession, command: Watch, respond: Respond): void {
  stopSentCodeWatch(context);
  const found = context.cancelled || pagePath() !== command.path ? [] : matches(command.target);
  const field = found.length === 1 ? found[0] : undefined;
  if (!(field instanceof HTMLInputElement)) {
    respond({ ok: false });
    return;
  }
  const watching = new AbortController();
  watches.set(context, watching);
  const stop = () => {
    clearTimeout(timer);
    watching.abort();
    if (watches.get(context) === watching) watches.delete(context);
  };
  const timer = setTimeout(stop, command.timeoutMs);
  // A code split over one input per digit is typed into its other inputs too.
  const ownInput = (target: EventTarget | null) =>
    target === field ||
    (target instanceof HTMLInputElement && field.form !== null && target.form === field.form);
  const typed = (event: Event) => {
    if (!event.isTrusted || !ownInput(event.target)) return;
    stop();
    void sendMessage("login", {
      version: 1,
      type: "login.document.code-typed",
      token: context.token,
    }).catch(() => undefined);
  };
  const options = { capture: true, signal: watching.signal };
  for (const type of ["beforeinput", "input", "paste"])
    document.addEventListener(type, typed, options);
  context.waits.signal.addEventListener("abort", stop, { signal: watching.signal });
  respond({ ok: true });
}
