import type * as v from "valibot";
import { sendMessage } from "../messaging/protocol";
import { amongChoices, chooseHere, pageChoices } from "../page/choice-code";
import { choiceRefusals } from "../page/choice-press";
import { createChoicePress, watchRefused, type Choose } from "./content-choice-press";
import { lookOnChange, pagePath } from "./content-dom";
import type { choiceCodeResultSchema } from "./wire";

type Chosen = v.InferOutput<typeof choiceCodeResultSchema>;
/** How often one document tells of choices: a page that keeps changing them is left alone. */
const MAX_TOLD = 10;

/**
 * Watches a top document for the pictures or checkboxes a mailed one-time password is chosen
 * from (ADR 0092 amendment of 2026-12-31), once the worker's answer to its announcement asks
 * for it (`answered`): it tells their names, and that they are gone or that something was chosen
 * meanwhile, and chooses the ones the worker names. It presses the page's one button after them
 * where the worker says so (`createChoicePress`), and nothing else. Choices that the person
 * clicked among, or that were chosen for them, are not told of again in this document.
 */
export function createChoiceCode(
  context: { token: string; readonly cancelled: boolean },
  { top = window.top === window }: { top?: boolean | undefined } = {},
) {
  let watching: { later: () => void; stop: () => void } | undefined;
  let told: { path: string; message: string } | undefined;
  /** The worker started again and knows no choices, so the same are told once more. */
  let again = false;
  let working = false;
  let touched = false;
  let count = 0;
  /** Ends the look for an error after the press. */
  let sent: AbortController | undefined;
  /** The choices of a path that are the person's now. */
  const over = new Map<string, string>();

  const tell = (path: string, extra: { names?: string[]; chosen?: true; last?: true }) =>
    void sendMessage("login", {
      version: 1,
      type: "login.document.choice-code",
      token: context.token,
      path,
      ...extra,
    }).catch(() => undefined);
  const leave = (chosen: boolean) => {
    if (!told) return;
    if (chosen) over.set(told.path, told.message);
    tell(told.path, chosen ? { chosen: true } : {});
    told = undefined;
  };

  function look(): void {
    if (context.cancelled) return stop();
    if (working) return;
    const path = pagePath();
    const choices = pageChoices(document);
    const message = choices && JSON.stringify(choices.names);
    if (told && (told.path !== path || told.message !== message || choices?.started))
      leave(told.path === path && choices?.started === true);
    if (!choices || message === undefined || choices.started) return;
    if ((told && !again) || over.get(path) === message) return;
    if (!told) {
      if (count >= MAX_TOLD) return;
      count += 1;
    }
    again = false;
    told = { path, message };
    tell(path, { names: choices.names });
  }
  /** A page may mark a chosen picture by its look alone, so the person's own click tells it. */
  function clicked(event: MouseEvent): void {
    const [target] = event.composedPath();
    if (!event.isTrusted || !(target instanceof Element) || !amongChoices(document, target)) return;
    touched = true;
    const names = pageChoices(document)?.names;
    if (names) over.set(pagePath(), JSON.stringify(names));
    leave(true);
  }
  const listen = () => document.addEventListener("click", clicked, { capture: true });
  // The person may choose before the worker answered.
  if (top) listen();
  function stop(): void {
    document.removeEventListener("click", clicked, { capture: true });
    watching?.stop();
    watching = undefined;
    sent?.abort();
  }
  return {
    /** Takes the worker's answer to the document's announcement. */
    answered(asked: true | undefined): void {
      if (!top) return;
      if (!asked) return stop();
      again = true;
      listen();
      watching ??= lookOnChange(document, look);
      watching.later();
    },
    /** Chooses what the mail named, while the page still shows what was told of. */
    async choose(command: Choose): Promise<Chosen> {
      const { path, names, chosen } = command;
      const message = JSON.stringify(names);
      const stands = () => !context.cancelled && !touched && pagePath() === path;
      if (working || over.get(path) === message) return { ok: false };
      touched = false;
      if (!stands()) return { ok: false };
      working = true;
      const before = command.press ? choiceRefusals(document) : new Map<string, string>();
      const press = createChoicePress(context, command, () => tell(path, { last: true }));
      try {
        const ok = await chooseHere(document, names, chosen, stands, press?.clicks);
        const result = press ? await press.after(ok) : { ok };
        if (result.press?.ok) {
          sent?.abort();
          sent = new AbortController();
          watchRefused(context, command, before, sent.signal);
        }
        return result;
      } finally {
        press?.stop();
        working = false;
        over.set(path, message);
        told = undefined;
      }
    },
    stop,
  };
}
