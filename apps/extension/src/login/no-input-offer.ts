import { namesPasskey } from "@pateat/contracts";
import { extractPasskeyObservation, showsPasskeyButton } from "../observation/extract";
import { observedPath } from "../observation/path";
import {
  accountEntries,
  accountEntryMiss,
  accountNames,
  besideEmails,
  holdsText,
  mayNameOtherAccount,
  otherAccountControl,
  otherAccountMiss,
  type EntryMiss,
  type OtherMiss,
} from "../page/account-list";
import { answerInput, identifierInput } from "../page/identifier-field";
import { queryAll, readingPage } from "../page/shadow";

/** Whether the page lists an account by its email, masked or not (ADR 0028). */
export const listsAccounts = (document: Document): boolean =>
  readingPage(() => accountEntries(document).length > 0 || besideEmails(document).length > 0);

/**
 * What a page offers as a list of accounts (ADR 0028): its path once it lists an account
 * by email, or else the short texts that may name one by a username that is not an email;
 * and whether it shows a control to sign in with another account.
 */
export type ListedAccounts = {
  path: string;
  names?: string[];
  other?: true;
  otherMiss?: OtherMiss;
  missed?: EntryMiss;
};

/** Whether a list holds only why a text with an `@` is not an entry, for the log. */
export const logOnly = (list: { names?: string[]; missed?: EntryMiss }): boolean =>
  list.missed !== undefined && !list.names;

/** The {@link ListedAccounts} a page shows, if any. */
export const listedAccounts = (document: Document): ListedAccounts | undefined =>
  readingPage(() => readListed(document));

function readListed(document: Document): ListedAccounts | undefined {
  const path = observedPath(document.location.pathname);
  // A list by email may be sent without an email username only for its control to sign
  // in with another account (ADR 0028).
  if (listsAccounts(document))
    return {
      path,
      ...(otherAccountMiss(document) === undefined ? { other: true as const } : {}),
    };
  const names = accountNames(document);
  // Why a shown email address is not an entry, so a list missed is logged (ADR 0028).
  const missed = accountEntryMiss(document);
  if (!names.length && !missed) return undefined;
  // A control to sign in with another account lets a list of names that name no item be
  // sent too (ADR 0028).
  const otherMiss = names.length > 0 ? otherAccountMiss(document, names) : "no-other";
  return {
    path,
    ...(names.length ? { names } : {}),
    ...(otherMiss === undefined ? { other: true as const } : {}),
    // Why no such control counts, for the log, when the words show at all.
    ...(otherMiss && otherMiss !== "no-other" ? { otherMiss } : {}),
    ...(missed ? { missed } : {}),
  };
}

/**
 * On a path where a recipe's first step is watched, the short texts that may name an
 * account beside a control to sign in with another one, of a page that lists no account by
 * email (ADR 0028 amendment of 2026-12-24); `undefined` where either is missing or the page
 * asks for an identifier or a secret answer. Read on every change of such a page, so the
 * page's words are looked at before its controls, and why no control counts is not sought as
 * {@link listedAccounts} does for its log.
 */
export const namedAccountsHere = (document: Document): string[] | undefined =>
  readingPage(() => {
    if (!mayNameOtherAccount(document)) return undefined;
    const names = accountNames(document);
    return names.length &&
      otherAccountControl(document, names) === "shown" &&
      !identifierInput(document) &&
      !answerInput(document)
      ? names
      : undefined;
  });

const sayPasskey = (value: string) => namesPasskey({ target: { by: "text", value } });

/** Whether a text, a label or an input button's value of the page names a passkey. */
const wordsNamePasskey = (document: Document): boolean =>
  holdsText(document, sayPasskey) ||
  queryAll(document, "input, [aria-label]").some(
    (element) =>
      sayPasskey(element.getAttribute("aria-label") ?? "") ||
      (element instanceof HTMLInputElement &&
        ["submit", "button"].includes(element.type) &&
        sayPasskey(element.value)),
  );

/**
 * Whether the page shows a button that signs in with a passkey by its own words, whatever
 * fields it shows beside it. Read on every change of a page whose password step waits for the
 * account (`orPasskey`), so the page's words are looked at first.
 */
export const passkeyButtonHere = (document: Document): boolean =>
  readingPage(() => wordsNamePasskey(document) && showsPasskeyButton(document));

/**
 * On a path where a recipe's first step is watched, whether the page shows only a passkey
 * sign-in: its passkey button, or a step button under a heading that names a passkey, and no
 * field to fill, a read-only one that only shows the account aside (ADR 0049 amendment of
 * 2026-12-25). Read on every change of such a page, so its words, its labels and its input
 * buttons' values are looked at first.
 */
export const passkeyPageHere = (document: Document): boolean =>
  readingPage(
    () => wordsNamePasskey(document) && extractPasskeyObservation(document, { heading: true }).ok,
  );

/**
 * What a page that shows no sign-in input is offered as once the offer wait (ADR 0057) decides:
 * offered as: one that asks for an account identifier alone (ADR 0016), a list of accounts
 * (ADR 0028) and the site's sign-in entry (ADR 0031), the two of which may go together, or
 * a page that shows a passkey button (ADR 0053). A passkey page carries the list and the
 * entry it would otherwise be offered as, so the runtime uses them when no matching item
 * holds a passkey. `undefined` when it offers nothing. `entryWanted` says the page's URL
 * names a page of its site to return to and its entry was not offered yet.
 */
export type NoInputOffer =
  | { kind: "passkey"; accounts?: ListedAccounts; entry: boolean }
  | { kind: "identifier" }
  | { kind: "list"; accounts?: ListedAccounts; entry: boolean };

export function noInputOffer(document: Document, entryWanted: boolean): NoInputOffer | undefined {
  const accounts = listedAccounts(document);
  // Only a list by email (no names, nothing missed) goes before an identifier input or a
  // passkey button. A heading or a support address beside a button reads as a list by
  // names, which goes with the passkey button instead.
  const emailList = accounts !== undefined && !accounts.names && !accounts.missed;
  // A page asking for an account identifier alone is offered as a sign-in page (ADR 0016);
  // an entry goes first unless the input is the page's only text input, so a newsletter
  // field does not hide it.
  const identifier = emailList ? undefined : identifierInput(document);
  const entry = entryWanted && identifier !== "sole";
  const offered = accounts ? { accounts, entry } : { entry };
  // A page with a passkey button and no identifier input (ADR 0053).
  if (!emailList && !identifier && extractPasskeyObservation(document).ok)
    return { kind: "passkey", ...offered };
  if (identifier && !entry) return { kind: "identifier" };
  if (accounts || entry) return { kind: "list", ...offered };
  return undefined;
}
