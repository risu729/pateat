import { codeSourceOf, codeWords, type CodeSource } from "@pateat/contracts";
import { fieldLabel } from "../observation/extract-labels";
import {
  nearCodeDescription,
  nearCodeHeadings,
  nearCodeTexts,
} from "../observation/extract-near-text";
import { queryAll } from "./shadow";
import { autocompleteTokens } from "./targets";
import { buttonText, controlText, readBehindModal, renderedText } from "./text";

/**
 * Where the code `field` takes comes from, as its page's words say (`codeSourceOf`, ADR
 * 0027 amendment of 2026-11-17): read from the texts the judged page carries near a code
 * field (`nearCodeTexts`, each kept whatever its length), the text its `aria-describedby`
 * names without links, buttons and other controls (`nearCodeDescription`), the headings
 * of the field's part of the page (`nearCodeHeadings`), and the field's own label
 * (`fieldLabel`, whose addresses read `[email]`) and placeholder, as the service reads a
 * judged page's (`judgedCodeSource`): Zenn's sentence 「…に確認コードが送信されました。」 is
 * its input's label only (ADR 0092 amendment of 2026-12-18). Only the class leaves this
 * function: the texts are never sent or logged. A login that starts at a code page reads
 * neither a sentence that stands beside other elements nor one far from the field
 * (`statement` false): what such a page says its code approves may stand in the texts left
 * out ({@link codeApprovesOther}).
 */
export function codeFieldSource(
  field: HTMLElement,
  options: { statement?: boolean } = {},
): CodeSource | undefined {
  return codeSourceOf(codeFieldTexts(field, options));
}

/** The texts {@link codeFieldSource} reads. */
function codeFieldTexts(field: HTMLElement, options: { statement?: boolean }): string[] {
  const description = nearCodeDescription(field);
  const input =
    field instanceof HTMLInputElement || field instanceof HTMLSelectElement ? field : undefined;
  const label = input && fieldLabel(input);
  const placeholder = field instanceof HTMLInputElement ? field.placeholder : "";
  const said = [
    ...(description ? [description] : []),
    ...nearCodeHeadings(field),
    ...(label ? [label] : []),
    ...(placeholder ? [placeholder] : []),
  ];
  return [...nearCodeTexts(field, (text) => text, { ...options, said }), ...said];
}

/** Whether the texts {@link codeFieldSource} reads name a one-time code ({@link codeWords}). */
export const namesCodeNear = (field: HTMLElement): boolean =>
  autocompleteTokens(field).includes("one-time-code") ||
  codeFieldTexts(field, {}).some((text) =>
    codeWords.test(text.normalize("NFKC").replaceAll(/[^\p{L}\p{N}]+/gu, " ")),
  );

/**
 * Words, per language, that say a code was refused, or ask for the right one. A page that says so
 * without them is read as the next one, so they are many and short: a page wrongly read as
 * refusing is only left to the person. Read with straight apostrophes and one space between
 * words; Japanese phrases without any. A language is added here, never a site.
 */
const refusedWords =
  /\b(?:incorrect|invalid|wrong|expired|mismatch|unrecogni[sz]ed|unsuccessful|rejected|denied|declined|failed|failure|errors?|again|unable to|not able to|already (?:been )?used|been used|too many|attempts? (?:left|remaining)|(?:a|the) (?:valid|correct|right) (?:code|one)|(?:not|no longer|isn't|wasn't) (?:(?:appear|seem) to be )?(?:(?:a|the) )?(?:correct|valid|right|active|accepted|found|recogni[sz]ed)|(?:doesn't|didn't|does not|did not|do not|don't) (?:match|work|recogni[sz]e)|(?:couldn't|could not|can't|cannot) (?:be )?(?:verif|validat|confirm|recogni[sz]e|accept))/iu;
const refusedPhrases =
  /誤り|誤って|間違|違います|違って|異なり|異なって|合っていません|正しくあり|正しくない|正しい.{0,12}入力|有効な.{0,12}入力|有効ではあり|無効|不正|エラー|一致し(?:ない|ません|ていません|ておりません)|期限が?(?:切れ|過ぎ)|期限を過ぎ|使用済|失敗|できません|できない|もう一度|再度|再入力|やり直/u;
/** How much of the page a refusal is looked for in; a longer page is taken as refusing. */
const refusalLimit = 20_000;

/**
 * Whether the page of a code `field` says that a code was refused: the field is marked invalid,
 * or any text of the page, also behind an open dialog, says so, wherever the page writes it.
 * Words that only advise what to do when a code does not work count too. Only this flag leaves
 * the function.
 */
export function codeRefused(field: HTMLInputElement): boolean {
  const { ownerDocument: document } = field;
  if (field.getAttribute("aria-invalid")?.trim().toLowerCase() === "true") return true;
  if (field.validity.customError) return true;
  const text = readBehindModal(document, () => renderedText(document.body, refusalLimit)) ?? "";
  const words = text.normalize("NFKC").replaceAll("\u2019", "'").replaceAll(/\s+/gu, " ");
  return (
    text.length > refusalLimit ||
    refusedWords.test(words) ||
    refusedPhrases.test(words.replaceAll(" ", ""))
  );
}

/**
 * Words, per language, that say a code, or a card's number, moves money: a transfer, payment,
 * order, application, withdrawal, incoming payment, refund, direct debit or sale. "In order
 * to" says nothing, nor does 振替 of a day off, a train or a lesson made up for. A language is added here, never a site.
 */
const moneyActions =
  /\b(?:transfer(?:s|ring)?|remit\w*|payments?|pay|payees?|beneficiar\w+|purchases?|withdraw\w*|transactions?|checkout|(?:send|sending|wire|wiring)\s+(?:(?:the|your|my)\s+)?(?:money|funds)|redeem\w*|(?<!\bin )orders?)\b|振り?込|振り?替(?!え?(?:休|出勤|輸送|予約|レッスン|授業|受講))|払い?込|払い?戻|送金|出金|入金|買い?付|決済|支払|購入|注文|取引|発注|売却|申し?込|チャージ|引き?出し/iu;
/**
 * Words of buying, selling, saving, giving and exchanging, which the sign-in page of a shop, a
 * broker or a charity says of the site itself: only {@link codeMovesMoney} reads them. An
 * exchange counts only with what is exchanged, as "Exchange" is also a product's name. 振替予約
 * is a bank's scheduled transfer as well as a lesson's new date, so it counts here alone.
 */
const saleWords =
  /\b(?:sell(?:ing)?|sales?|buy(?:ing)?|trad(?:es?|ing)|deposit(?:s|ing)?|donat(?:es?|ing|ions?))\b|売[りる買]|買[いう]|積み?立|つみたて|寄[付附]|両替|振り?替え?予約/iu;
const exchangeWords =
  /\b(?:currency|foreign|crypto(?:currency)?|money)\s+exchange\b|\bexchang(?:es?|ing)\s+(?:[\w.,]+\s+){0,3}?(?:currenc(?:y|ies)|crypto\w*|bitcoins?|ether(?:eum)?|coins?|money|cash|funds|shares?|stocks?|assets?|dollars?|yen|euros?|pounds?|usd|eur|gbp|jpy|btc|eth|usdt)\b/iu;
/**
 * Words, per language, that say a code approves another change than a sign-in, to the
 * account. In a sentence an English verb of a change counts only before a determiner, and
 * "close" only with an account, so "the app you set up" and "do not close this window" say
 * nothing; a heading, title or button is short and names what the page is for, so there such
 * a word counts alone (`purposeActions`). A language is added here, never a site.
 */
const changeActions =
  /\b(?:(?:chang|updat|delet|remov|deactivat|disabl|enabl)(?:e|ing)|reset(?:ting)?|add(?:ing)?|turn(?:ing)?\s+o(?:n|ff))\s+(?:your|the|this|a|an|new|my)\b|\bclos(?:e|ing|ure)\s+(?:of\s+)?(?:(?:your|the|this|my)\s+)?account\b|\baccount\s+(?:deletion|closure|changes?)\b|\bapprov(?:e|ing)\s+(?:your|the|this|a|an)\s+(?!sign|log)|\bnew\s+(?:e-?mail|phone|mobile|password|address)\b|退会|解約|変更|再設定|削除|解除|無効化|(?<!(?:ログイン|サインイン)を?)承認(?!コード|番号)/iu;
const purposeActions =
  /\b(?:chang(?:e|ing)|updat(?:e|ing)|delet(?:e|ing|ion)|remov(?:e|ing|al)|clos(?:e|ing|ure)|deactivat(?:e|ion|ing)|disabl(?:e|ing)|enabl(?:e|ing)|reset(?:ting)?|add(?:ing)?|cancel(?:lation)?|recover(?:y|ing)?)\b/iu;
/**
 * Advice for a code the person did not ask for, as "If this wasn't you, change your
 * password": what follows its clause says nothing of what the code is for
 * (`notYou`), nor does advice on mail filters for a code that does not arrive
 * (`mailSettings`).
 */
const mailSettings =
  /(?:迷惑メール(?:設定|フィルタ|対策|防止)?|受信(?:設定|拒否|制限)|ドメイン指定(?:受信)?)[ー」』]*[のをご\s]*(?:設定[」』のをご\s]*)?(?:解除|変更)/gu;
const notYou =
  /(\bif\b[^.]{0,60}\b(?:wasn['\u2019]?t you|was not you|(?:didn['\u2019]?t|did not) (?:request|ask|try|sign|make))\b[^.]{0,80})\b(?:chang|updat|reset)\w*\s+your\s+password\b/giu;

const folded = (text: string) => text.normalize("NFKC");
/**
 * The texts that say what the page of `field` is for: its title and first-level headings, the
 * headings of the field's part of the page and the text of its `button`.
 */
function purposeTexts(field: HTMLElement, button: Element | undefined): string[] {
  const page = field.ownerDocument;
  return [
    page.title,
    ...queryAll(page, "h1, [role~='heading' i][aria-level='1']").map(
      (heading) => renderedText(heading, 300) ?? "",
    ),
    ...nearCodeHeadings(field),
    (button && (buttonText(button) ?? controlText(button))) ?? "",
  ].map(folded);
}
/** The texts near `field` that say what its value is for, without advice of no concern. */
const statementTexts = (field: HTMLElement): string[] =>
  codeFieldTexts(field, { statement: false }).map((text) =>
    folded(text).replace(notYou, "$1").replace(mailSettings, " "),
  );

/**
 * Whether the page of a code `field` says its code approves something other than a sign-in,
 * for a login that starts there (ADR 0049 amendment of 2026-12-24): read from the page's
 * title and first-level headings, the headings of the field's part of the page, the text of
 * the code's `button`, and the texts {@link codeFieldSource} reads. Only this flag leaves
 * the function.
 */
export function codeApprovesOther(field: HTMLElement, button?: Element): boolean {
  const approves = (text: string) => moneyActions.test(text) || changeActions.test(text);
  return (
    purposeTexts(field, button).some((text) => purposeActions.test(text) || approves(text)) ||
    statementTexts(field).some(approves)
  );
}

/**
 * Whether the page of `field` names a transfer, a payment, an order, a withdrawal, a deposit,
 * a sale, a donation or an exchange in the texts {@link codeApprovesOther} reads (ADR 0035 amendment of 2026-12-25). Words of a
 * change, as 変更, 削除 and "change", do not count. An amount without such words is
 * `pageShowsAmount`'s. Only this flag leaves the function.
 */
export function codeMovesMoney(field: HTMLElement, button?: Element): boolean {
  return [...purposeTexts(field, button), ...statementTexts(field)].some(
    (text) => moneyActions.test(text) || saleWords.test(text) || exchangeWords.test(text),
  );
}
