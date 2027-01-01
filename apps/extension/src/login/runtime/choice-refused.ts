import * as v from "valibot";
import type { LoginDocument } from "@pateat/contracts";
import { choiceRefusedSchema } from "../wire";
import { report } from "./attempt";
import { claimChoice, settleChoice, type ChoiceKey } from "./choice-claims";
import type { ChoiceClaim } from "./confirm-state";
import type { Runtime } from "./state";
import { frameKey } from "./steps";
import type { LiveDocument, Sender } from "./types";

// Whether the site took the choices that Pateat sent (ADR 0092, third amendment of 2026-12-31).
// It refused them when it shows choices again right after, shows an error, or has the tab sign in
// again: then no later login of the browser session presses there, as for a page that only
// confirms the person (`identity-press.ts`).

/** The press a tab made last, in memory only, until its page is known to have taken it or not. */
export type ChoicePressed = {
  id: string;
  claim: ChoiceClaim;
  origin: string;
  documentId: string;
  /** The page itself said that they were wrong, which no later page takes back. */
  sure?: true;
  /** The first page the tab showed after it under another path, or then that of the press again. */
  next?: { documentId: string; path: string };
};

function log(rt: Runtime, document: LoginDocument, reason: string): void {
  const { tabId, origin } = document;
  report(rt, document, { type: "choice-press", tabId, origin, outcome: "shown-again", reason });
}

/**
 * The site refused them. A later page may say that it took them after all where only an `alert`
 * showed in place; after an `error` there it only tells whether choices show again.
 */
function refuse(rt: Runtime, pressed: ChoicePressed, document: LoginDocument, reason: string) {
  if (reason === "error") pressed.sure = true;
  else if (reason !== "alert") rt.choicePresses.delete(document.tabId);
  log(rt, document, reason);
  return settleChoice(rt, pressed.claim, "refused");
}

/**
 * The tab's top document announced itself, `signIn` when it shows a sign-in. The first one at
 * another path took the choices, unless it asks to sign in or shows choices again
 * ({@link choicesAgain}).
 */
export function choicePressMoved(
  rt: Runtime,
  { document, path }: LiveDocument,
  signIn: boolean,
): void {
  const { tabId, documentId, origin } = document;
  const pressed = rt.choicePresses.get(tabId);
  if (!pressed) return;
  const { claim, next } = pressed;
  const back = origin === pressed.origin && path === claim.path;
  const same = next?.documentId === documentId && next.path === path;
  if (signIn && (same || !next) && !(back && pressed.documentId === documentId)) {
    void refuse(rt, pressed, document, "signed-out");
    return;
  }
  if (same || (!next && back)) return;
  if (next && !back) {
    rt.choicePresses.delete(tabId);
    return;
  }
  // One page in between, as one that only says they were wrong, may lead back to the choices.
  pressed.next = { documentId, path };
  if (!next && !pressed.sure) void settleChoice(rt, claim, "passed");
}

/**
 * The page of `key` shows choices: right after a press of the same login the site refused the
 * ones it got, for both paths. A restarted worker knows only what the session's record says.
 */
export async function choicesAgain(
  rt: Runtime,
  { document }: LiveDocument,
  key: ChoiceKey,
): Promise<void> {
  const pressed = rt.choicePresses.get(document.tabId);
  if (pressed?.claim.login === key.login && pressed.claim.account === key.account) {
    await refuse(rt, pressed, document, "choices");
    if (key.path === pressed.claim.path) return;
    await claimChoice(rt, key, true);
    return;
  }
  const claim = rt.confirmFill.choices.find(
    (entry) =>
      entry.state === "sent" &&
      entry.login === key.login &&
      entry.account === key.account &&
      entry.path === key.path,
  );
  if (!claim) return;
  log(rt, document, "choices");
  await settleChoice(rt, claim, "refused");
}

/** `login` failed, or its site signed the tab out of it, right after its choices were sent. */
export function choiceLoginRefused(
  rt: Runtime,
  login: string,
  document: LoginDocument,
  reason: "signed-out" | "failure-shown",
): void {
  const pressed = rt.choicePresses.get(document.tabId);
  if (pressed?.claim.login === login) void refuse(rt, pressed, document, reason);
}

/** Works on a page's word that it refused the choices in place, or answers undefined. */
export function choiceRefusedMessage(
  rt: Runtime,
  message: unknown,
  sender: Sender,
): Promise<void> | undefined {
  const told = v.safeParse(choiceRefusedSchema, message);
  if (!told.success) return undefined;
  const { token, pressId, alert } = told.output;
  const tabId = sender.tab?.id;
  const live = tabId === undefined ? undefined : rt.documents.get(frameKey({ tabId, frameId: 0 }));
  const pressed = tabId === undefined ? undefined : rt.choicePresses.get(tabId);
  if (
    pressed?.id === pressId &&
    live?.token === token &&
    live.document.documentId === sender.documentId &&
    pressed.documentId === sender.documentId
  )
    return refuse(rt, pressed, live.document, alert ? "alert" : "error");
  return Promise.resolve();
}
