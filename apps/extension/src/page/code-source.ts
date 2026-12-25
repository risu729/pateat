import { codeSourceOf, type CodeSource } from "@pateat/contracts";
import { fieldLabel } from "../observation/extract-labels";
import {
  nearCodeDescription,
  nearCodeHeadings,
  nearCodeTexts,
} from "../observation/extract-near-text";
import { queryAll } from "./shadow";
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
 * Words, per language, that say a code approves something other than a sign-in: a transfer,
 * payment, order or withdrawal, or a change to the account. In a sentence an English verb of
 * a change counts only before a determiner, and "close" only with an account, so "the app
 * you set up", "in order to" and "do not close this window" say nothing; a heading, title or
 * button is short and names what the page is for, so there such a word counts alone
 * (`purposeActions`). A language is added here, never a site.
 */
const otherActions =
  /\b(?:transfer(?:s|ring)?|remit\w*|payments?|pay|payees?|beneficiar\w+|purchases?|withdraw\w*|transactions?|checkout|(?:send|sending)\s+(?:money|funds)|redeem\w*|(?<!\bin )orders?)\b|\b(?:(?:chang|updat|delet|remov|deactivat|disabl|enabl)(?:e|ing)|reset(?:ting)?|add(?:ing)?|turn(?:ing)?\s+o(?:n|ff))\s+(?:your|the|this|a|an|new|my)\b|\bclos(?:e|ing|ure)\s+(?:of\s+)?(?:(?:your|the|this|my)\s+)?account\b|\baccount\s+(?:deletion|closure|changes?)\b|\bapprov(?:e|ing)\s+(?:your|the|this|a|an)\s+(?!sign|log)|\bnew\s+(?:e-?mail|phone|mobile|password|address)\b|振り?込|送金|出金|決済|支払|購入|注文|取引|退会|解約|変更|再設定|削除|解除|無効化|発注|売却|申し?込|チャージ|引き?出し|(?<!(?:ログイン|サインイン)を?)承認(?!コード|番号)/iu;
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

/**
 * Whether the page of a code `field` says its code approves something other than a sign-in,
 * for a login that starts there (ADR 0049 amendment of 2026-12-24): read from the page's
 * title and first-level headings, the headings of the field's part of the page, the text of
 * the code's `button`, and the texts {@link codeFieldSource} reads. Only this flag leaves
 * the function.
 */
export function codeApprovesOther(field: HTMLElement, button?: Element): boolean {
  const page = field.ownerDocument;
  const folded = (text: string) => text.normalize("NFKC");
  const purpose = [
    page.title,
    ...queryAll(page, "h1, [role~='heading' i][aria-level='1']").map(
      (heading) => renderedText(heading, 300) ?? "",
    ),
    ...nearCodeHeadings(field),
    (button && (buttonText(button) ?? controlText(button))) ?? "",
  ].map(folded);
  return (
    purpose.some((text) => purposeActions.test(text) || otherActions.test(text)) ||
    codeFieldTexts(field, { statement: false }).some((text) =>
      otherActions.test(folded(text).replace(notYou, "$1").replace(mailSettings, " ")),
    )
  );
}
