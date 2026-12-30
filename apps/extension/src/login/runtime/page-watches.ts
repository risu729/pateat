import { codeAskedMessage } from "./code-asked";
import { confirmCodeAnnounced, confirmCodeMessage, confirmCodesHere } from "./confirm-code";
import { pageAnnounced, pageMoneyHere, pageMoneyMessage } from "./page-money";
import type { Runtime } from "./state";
import type { Sender } from "./types";

// What the tab's top document watches of a page after a login: a code sent to the person
// (`confirm-code.ts`, `code-asked.ts`) and whether the page may move money (`page-money.ts`).

/** A document announces itself, before anything of its admission is waited for. */
export function watchAnnounced(rt: Runtime, sender: Sender, token: string): void {
  confirmCodeAnnounced(rt, sender, token);
  pageAnnounced(rt, sender);
}

/** What the answer to its announcement asks it to watch. */
export async function watchesHere(rt: Runtime, sender: Sender, token: string) {
  return {
    ...(await confirmCodesHere(rt, sender, token).catch(() => undefined)),
    ...pageMoneyHere(rt, sender),
  };
}

/** Works on what such a watch says, or answers undefined for another message. */
export const watchMessage = (
  rt: Runtime,
  message: unknown,
  sender: Sender,
): Promise<void> | undefined =>
  confirmCodeMessage(rt, message, sender) ??
  codeAskedMessage(rt, message, sender) ??
  pageMoneyMessage(rt, message, sender);
