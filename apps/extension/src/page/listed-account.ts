import { accountEntries, besideEmails, listControlText } from "./account-list";
import { shownAccounts } from "./accounts";
import { composedParent, containsAcross, queryAll, readingPage } from "./shadow";
import { renderedText, shown } from "./text";

/**
 * The only words of a row that is an action and no account, as "Use another account" or
 * 「別のアカウントを追加」. A row with any other word or a digit may be an account.
 */
const actionWords =
  /^(?:use|sign|log|login|in|into|out|with|to|using|or|an?|the|this|another|other|different|new|add|create|remove|switch|choose|select|from|device|browser|accounts?|profiles?)$/u;
const actionParts =
  /別の|他の|ほかの|新しい|この|アカウント|プロフィール|ログイン|サインイン|使用|利用|使う|追加|削除|作成|選択|切り替える|切り替え|切替|端末|する|から|[をにでのへと]/gu;
/** A row naming an action is a short label, not a paragraph. */
const actionTextLimit = 64;
/** Controls whose text may be an account, clickable or not. */
const controls =
  "button, a, label, summary, [tabindex]:not([tabindex^='-']), [aria-disabled], " +
  "[role='button' i], [role='link' i], [role='option' i], [role='menuitem' i], " +
  "[role='radio' i], [role='listitem' i]";
/** A link to write mail names no account of the list. */
const mailLink = "a[href^='mailto:' i]";
const controlTextLimit = 4096;
/** The `@` of an address, also after a space its layout adds, but not of a `@handle`. */
const addressSigns = /(?<=\S)[@＠﹫](?=\S)|[@＠﹫](?=\S+\.\S)/gu;
/** An address of which only the part after such a character would be read, as `o'a@…`. */
const cutAddress = /[!#$&''/=?^`{|}~][\w.%+-]*[@＠﹫]/u;

/**
 * The one account the page lists, by its unmasked address (ADR 0028 amendment of 2026-12-25):
 * none when it lists another one too, masked or beside buttons, the same address twice, as a
 * work and a personal account of one address, one in a control that cannot be clicked, or a
 * row like it that shows no address, as one with a phone number.
 */
export const onlyListedAccount = (document: Document): string | undefined =>
  readingPage(() => {
    const entries = accountEntries(document);
    const rows = [
      ...entries.map((entry) => entry.accounts),
      ...besideEmails(document).map((account) => shownAccounts(account.text)),
    ];
    const [row] = rows;
    const [address] = row ?? [];
    if (!row || !address || rows.length > 1 || /[*●•]/u.test(address)) return undefined;
    const same = (account: string) => account.toLowerCase() === address.toLowerCase();
    if (!row.every(same) || !controlAddresses(document).every(same)) return undefined;
    const [entry] = entries;
    return entry && hasOtherRow(document, entry.element) ? undefined : address;
  });

/**
 * The addresses and masked accounts in the page's controls, disabled ones included, and an
 * empty name for each address that cannot be read, as one split over elements.
 */
function controlAddresses(document: Document): string[] {
  return queryAll(document, controls).flatMap((element) => {
    if (element.matches(mailLink) || !shown(element)) return [];
    const read = (everyElement: boolean) =>
      renderedText(element, controlTextLimit, { everyElement, skip: mailLink }) ?? "";
    // A name directly before its address joins it unless every element ends a word.
    const accounts = shownAccounts(read(true));
    const text = read(false);
    const signs = text.match(addressSigns)?.length ?? 0;
    const unread =
      cutAddress.test(text) || signs > accounts.filter((account) => account.includes("@")).length;
    return unread ? [...accounts, ""] : accounts;
  });
}

/** Whether the page shows another row built as `row` is, clickable or not, that is no action. */
function hasOtherRow(document: Document, row: HTMLElement): boolean {
  return queryAll(document, row.localName).some((peer) => {
    if (containsAcross(row, peer) || containsAcross(peer, row) || !shown(peer)) return false;
    if (peer.getAttribute("role") !== row.getAttribute("role") || !builtAlike(row, peer))
      return false;
    const text = listControlText(peer);
    return text !== "" && !namesAction(text);
  });
}

function namesAction(text: string): boolean {
  if (text.length > actionTextLimit) return false;
  const folded = text.normalize("NFKC").toLowerCase();
  if (!/\b(?:accounts?|profiles?)\b|アカウント|プロフィール/u.test(folded)) return false;
  return (
    folded
      .replace(actionParts, " ")
      .match(/[\p{L}\p{N}]+/gu)
      ?.every((word) => actionWords.test(word)) ?? true
  );
}

/** Whether two elements are equally deep under one ancestor, through the same elements. */
function builtAlike(row: Element, peer: Element): boolean {
  let [left, right]: (Element | null)[] = [row, peer];
  while (left && right && left !== right) {
    if (left.localName !== right.localName) return false;
    left = composedParent(left);
    right = composedParent(right);
  }
  return left !== null && left === right;
}
