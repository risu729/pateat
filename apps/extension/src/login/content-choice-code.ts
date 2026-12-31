import type * as v from "valibot";
import { sendMessage } from "../messaging/protocol";
import { chooseHere, pageChoices } from "../page/choice-code";
import { lookOnChange, pagePath } from "./content-dom";
import type { commandSchema } from "./wire";

type Choose = Extract<v.InferOutput<typeof commandSchema>, { type: "login.choice-code.choose" }>;

/**
 * Watches a top document for the pictures or checkboxes a mailed one-time password is chosen
 * from (ADR 0092 amendment of 2026-12-31), once the worker's answer to its announcement asks
 * for it (`answered`): it tells their names, and that they are gone or that something was chosen
 * meanwhile, and chooses the ones the worker names. It presses nothing else. A path whose
 * choices went is not told of again in this document: what is chosen there is the person's.
 */
export function createChoiceCode(
  context: { token: string; readonly cancelled: boolean },
  { top = window.top === window }: { top?: boolean | undefined } = {},
) {
  let watching: { later: () => void; stop: () => void } | undefined;
  let told: { path: string; message: string } | undefined;
  let working = false;
  const over = new Set<string>();

  const tell = (path: string, choices?: NonNullable<ReturnType<typeof pageChoices>>) =>
    void sendMessage("login", {
      version: 1,
      type: "login.document.choice-code",
      token: context.token,
      path,
      ...(choices ? { names: choices.names } : {}),
    }).catch(() => undefined);

  function look(): void {
    if (context.cancelled) return stop();
    if (working) return;
    const path = pagePath();
    const found = over.has(path) ? undefined : pageChoices(document);
    // Where money may move, the choice is the person's from the start.
    const choices = found?.money ? undefined : found;
    const message = choices && JSON.stringify(choices.names);
    if (told && (told.path !== path || !choices)) {
      over.add(told.path);
      tell(told.path);
      told = undefined;
    }
    if (!choices || message === undefined || told?.message === message) return;
    told = { path, message };
    tell(path, choices);
  }
  function stop(): void {
    watching?.stop();
    watching = undefined;
  }
  return {
    /** Takes the worker's answer to the document's announcement. */
    answered(asked: true | undefined): void {
      if (!top) return;
      if (!asked) return stop();
      // A worker that started again has the page announce itself and knows no choices.
      told = undefined;
      watching ??= lookOnChange(document, look);
      watching.later();
    },
    /** Chooses what the mail named, while the page still shows what was told of. */
    async choose({ path, names, chosen }: Choose): Promise<{ ok: boolean }> {
      const stands = () => !context.cancelled && pagePath() === path;
      if (working || !stands()) return { ok: false };
      working = true;
      try {
        return { ok: await chooseHere(document, names, chosen, stands) };
      } finally {
        working = false;
        over.add(path);
        told = undefined;
      }
    },
    stop,
  };
}
