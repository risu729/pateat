import { choiceCodeMessage, choicesHere } from "./choice-code";
import { choicePressMessage } from "./choice-press";
import { choiceRefusedMessage } from "./choice-refused";
import { birthDateMessage } from "./confirm-birth-date";
import { codeAskedMessage } from "./code-asked";
import { confirmCodeAnnounced, confirmCodeMessage, confirmCodesHere } from "./confirm-code";
import { identityMessage } from "./identity-authorize";
import { pageAnnounced, pageMoneyHere, pageMoneyMessage } from "./page-money";
import { pageReachHere, pageReachMessage, reachAnnounced } from "./page-reach";
import { passkeyPageMessage } from "./passkey-page";
import type { Runtime } from "./state";
import type { Sender } from "./types";

// What the tab's top document watches of a page after a login: a code sent to the person
// (`confirm-code.ts`, `code-asked.ts`), also one to choose (`choice-code.ts`, `choice-press.ts`),
// whether the page may move money (`page-money.ts`), how it was reached (`page-reach.ts`), one
// that asks only for the birth date (`confirm-birth-date.ts`) and one that only confirms who the
// person is by another value (`identity-press.ts`) or by their passkey (`passkey-page.ts`).

/** A document announces itself, before anything of its admission is waited for. */
export function watchAnnounced(rt: Runtime, sender: Sender, token: string): void {
  confirmCodeAnnounced(rt, sender, token);
  pageAnnounced(rt, sender);
  reachAnnounced(rt, sender);
}

/** What the answer to its announcement asks it to watch. */
export async function watchesHere(rt: Runtime, sender: Sender, token: string) {
  const codes = await confirmCodesHere(rt, sender, token).catch(() => undefined);
  return {
    ...codes,
    ...(await choicesHere(rt, sender, token, codes?.codes !== undefined).catch(() => undefined)),
    ...pageMoneyHere(rt, sender),
    // A page that may get such a code is one that may be filled.
    ...(await pageReachHere(rt, sender, token, codes !== undefined && "codes" in codes).catch(
      () => undefined,
    )),
  };
}

/** Works on what such a watch says, or answers undefined for another message. */
export const watchMessage = (
  rt: Runtime,
  message: unknown,
  sender: Sender,
): Promise<boolean | void> | undefined =>
  confirmCodeMessage(rt, message, sender) ??
  codeAskedMessage(rt, message, sender) ??
  choiceCodeMessage(rt, message, sender) ??
  choicePressMessage(rt, message, sender) ??
  choiceRefusedMessage(rt, message, sender) ??
  pageMoneyMessage(rt, message, sender) ??
  pageReachMessage(rt, message, sender) ??
  identityMessage(rt, message, sender) ??
  passkeyPageMessage(rt, message, sender) ??
  birthDateMessage(rt, message, sender);
