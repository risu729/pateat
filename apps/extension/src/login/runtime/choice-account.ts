import {
  sameLoginDocument,
  type LoginAttemptMetadata,
  type LoginDocument,
} from "@pateat/contracts";
import { registrableSite } from "@pateat/contracts/site";
import { terminal } from "./attempt-state";
import {
  confirmCodeAccount,
  confirmCodePage,
  confirmPageNow,
  eligibleItem,
  type ConfirmCodePage,
} from "./confirm-code-account";
import { tabAttempt } from "./hold";
import type { Runtime } from "./state";
import { frameKey } from "./steps";
import type { LiveDocument } from "./types";

// Whose one-time password a page has chosen, during a login or after one (`choice-code.ts`, ADR
// 0092 amendment of 2026-12-31). Read again before each step.

/** The login that runs or is watched in the tab, or undefined once it ended. */
export function loginHere(rt: Runtime, tabId: number): LoginAttemptMetadata | undefined {
  const login = tabAttempt(rt, tabId);
  return login && !terminal(login) ? login : undefined;
}

/** The page's account, and the login it is known by. */
export type ChoiceAccount = {
  page: ConfirmCodePage;
  account: { connectionId: string; itemId: string };
  /** The login that stopped at the page. */
  during?: LoginAttemptMetadata;
  /** Of a page after a login: that confirmed login's ID, when the account is known by one. */
  after?: string;
};

/**
 * The page and account whose password `live` has chosen, read anew each time: the account of
 * the login that stopped there, or, without one, that of a page after a login by the rules of
 * a typed code (`confirmCodeAccount`). Both need the settings to let Pateat fill such pages.
 */
export async function accountHere(
  rt: Runtime,
  live: LiveDocument,
): Promise<ChoiceAccount | undefined> {
  const login = loginHere(rt, live.document.tabId);
  if (!login) {
    const page = await confirmCodePage(rt, live);
    const found = page && (await confirmCodeAccount(rt, page));
    if (!found) return undefined;
    const { account, proof } = found;
    return { page, account, ...(proof ? { after: proof.id } : {}) };
  }
  const { origin, tabId } = live.document;
  const flow = rt.sso.flows.get(tabId);
  if (
    registrableSite(login.account.origin) !== registrableSite(origin) ||
    login.ssoChild ||
    (flow !== undefined && flow.ended !== true)
  )
    return undefined;
  const page = await confirmPageNow(rt, live);
  const { connectionId, itemId } = login.account;
  if (!page || !(await eligibleItem(rt, page, { origin, connectionId, itemId }))) return undefined;
  const now = loginHere(rt, tabId);
  return now?.id === login.id
    ? { page, account: { connectionId, itemId }, during: now }
    : undefined;
}

/** The document that `shown` was told of, while the tab shows it. */
export function choiceDocument(rt: Runtime, shown: { document: LoginDocument; token: string }) {
  const live = rt.documents.get(frameKey(shown.document));
  return live?.token === shown.token && sameLoginDocument(live.document, shown.document)
    ? live
    : undefined;
}
