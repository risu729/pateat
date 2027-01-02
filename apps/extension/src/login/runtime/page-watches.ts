import { browser } from "wxt/browser";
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
  askPages(rt, sender, token);
}

/**
 * Has a page of the login's site say at once what it shows and how the next one is reached. The
 * answer to its announcement asks for the same (`pageMoneyHere`), but may take as long as the
 * page's own check, and the person, or the page itself, can go on before that.
 */
function askPages(rt: Runtime, sender: Sender, token: string): void {
  if (!rt.options.pageMoney) return;
  const { tab, documentId } = sender;
  const tabId = tab?.id;
  if (tabId === undefined || documentId === undefined) return;
  void rt.vars.loaded
    .then(() =>
      pageMoneyHere(rt, sender).pageMoney
        ? browser.tabs.sendMessage(
            tabId,
            { version: 1, type: "login.pages.watch", token },
            { frameId: 0, documentId },
          )
        : undefined,
    )
    .catch(() => undefined);
}

/** What the answer to its announcement asks it to watch. */
export async function watchesHere(rt: Runtime, sender: Sender, token: string) {
  const { reset, ...watched }: Awaited<ReturnType<typeof confirmCodesHere>> =
    await confirmCodesHere(rt, sender, token).catch(() => ({}));
  // A page that may only reset a password gets no other code.
  const codes = reset ? undefined : watched;
  return {
    ...watched,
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
