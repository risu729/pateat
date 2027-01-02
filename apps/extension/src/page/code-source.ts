import { codeSourceOf, codeWords, namesPasswordReset, type CodeSource } from "@pateat/contracts";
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
/**
 * Sentences that hold such words and say nothing of a code: whether the browser is asked again,
 * and what a person does who cannot use the app. They are taken out first, but
 * for the words between, which may be another element's, as an error after a checkbox.
 */
const harmlessWords =
  /\b(?:don't|do not|won't|will not|not|never|stop) (?:be )?(?:ask|show|prompt|remind|requir)(?:e|ed|ing)?\b((?:(?!\b(?:try|enter|please|send|sign)\b)[^.!?]){0,40}?)\bagain\b|\b(?:unable|not able) to (?:use|access|open|find) (?:your|the|this|my|an) (?:[\p{L}-]+ ){0,2}?(?:app|application|device|phone)\b(?! code)/giu;
const harmlessPhrases = /(?:使用|利用|アクセス|お使いに?)(?:が|は)?できない(?:場合|方|とき|時)/gu;
/** How much of the page a refusal is looked for in; a longer page is taken as refusing. */
const refusalLimit = 20_000;

/**
 * Whether the page of a code `field` says that a code was refused: the field is marked invalid,
 * or any text of the page, also behind an open dialog, says so, wherever the page writes it.
 * Words that only advise what to do when a code does not work count too. Only this flag leaves
 * the function.
 */
export const codeRefused = (field: HTMLInputElement): boolean =>
  anyCodeRefused(field.ownerDocument, [field]);

/** {@link codeRefused} of any of these inputs of one page, whose text is read once. */
export function anyCodeRefused(document: Document, fields: readonly HTMLInputElement[]): boolean {
  if (
    fields.some(
      (field) =>
        field.getAttribute("aria-invalid")?.trim().toLowerCase() === "true" ||
        field.validity.customError,
    )
  )
    return true;
  const text = readBehindModal(document, () => renderedText(document.body, refusalLimit)) ?? "";
  return text.length > refusalLimit || saysRefused(text);
}
/** Whether a text says that what was typed was refused, or asks for it once more. */
export function saysRefused(text: string): boolean {
  const words = text.normalize("NFKC").replaceAll("\u2019", "'").replaceAll(/\s+/gu, " ");
  return (
    refusedWords.test(words.replaceAll(harmlessWords, " $1 ")) ||
    refusedPhrases.test(words.replaceAll(" ", "").replaceAll(harmlessPhrases, ""))
  );
}

/**
 * Words, per language, that say a code, or a card's number, moves money: a transfer, payment,
 * order, application, withdrawal, incoming payment, refund, direct debit or sale. "In order
 * to", "in any order" and "the order does not matter" say nothing, nor does 振替 of a day off, a train or a lesson made up for. A language is added here, never a site.
 */
const moneyActions =
  /\b(?:transfer(?:s|ring)?|remit\w*|payments?|pay|payees?|beneficiar\w+|purchases?|withdraw\w*|transactions?|checkout|(?:send|sending|wire|wiring)\s+(?:(?:the|your|my)\s+)?(?:money|funds)|redeem\w*|(?<!\bin (?:any )?)orders?(?!\s+(?:does\s+not|doesn['\u{2019}]t)\s+matter))\b|振り?込|振り?替(?!え?(?:休|出勤|輸送|予約|レッスン|授業|受講))|払い?込|払い?戻|送金|出金|入金|買い?付|決済|支払|購入|注文|取引|発注|売却|申し?込|チャージ|引き?出し/iu;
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
/** What an English purpose names: its determiners, as in "register your new phone". */
const its = String.raw`(?:(?:your|the|this|a|an|new|my|another)\s+)`;
/**
 * What follows 登録, 作成 or 設定 where it only describes something, as 登録済み,
 * 「登録されたメールアドレス」 and 「ご登録の電話番号」 do.
 */
const described = String.raw`(?!され|済|した|時|後|中|に|情報|いただ|しな|して(?:い|お|あ|な)|は?こちら|(?:の際に?|で)ご?(?:入力|使用|利用|設定|登録)(?:し(?!ま|て)|され|いただ)|の?(?:メール(?!認証)|電話|携帯|住所|アドレス|番号)|[がは](?:な|無|あ|お?済|必要な))`;
const words = (...parts: string[]) => new RegExp(parts.join("|"), "iu");
/**
 * Words, per language, that say a code opens an account (ADR 0049 amendment of 2026-12-25).
 * They count nowhere beside a sign-in's ({@link signInWords}), as in "Log in or sign up". A
 * language is added here, never a site.
 */
const openingWords = words(
  String.raw`\bsign(?:ing)?[ -]?up\b|\bcreat(?:e|ing)\s+(?:${its}|free\s+|personal\s+)+(?:[\w-]+\s+)?(?:account|profile|id)\b`,
  String.raw`\bcreate\s+account\b|\bnew\s+account\b|\bopen(?:ing)?\s+(?:an?|your)\s+(?:new\s+)?account\b`,
  String.raw`\baccount\s+(?:creation|registration|opening)\b|\bregistration\s+(?:form|code|confirmation|verification)\b`,
  String.raw`\b(?:complet|finish|continu|confirm|finali[sz]|verif)\w*\s+${its}?(?:[\w-]+\s+)?registration\b`,
  `(?:会員|新規|無料|(?<![基日])本|仮|ユーザー?|利用者|アカウント|メンバー)の?(?:新規|会員|アカウント|ユーザー?)?[のを]?(?:新規)?ご?(?:登録|作成|開設)${described}`,
  `(?:入会|口座[のを]?開設)${described}|登録[のを]?(?:完了|続行|続け|手続)`,
);
const signInWords = /\b(?:sign|log)(?:ning|ging)?[ -]?(?:in|on)\b|ログイン|サインイン|ログオン/iu;
/**
 * Words, per language, that say a code registers, links or authorizes something, exports
 * data, confirms a booking or sets up an authenticator (ADR 0049 amendment of 2026-12-25).
 */
const grantWords = words(
  String.raw`\bregister(?:ing)?\s+${its}+(?!${its}|(?:device|browser|computer)\b)\w`,
  String.raw`\b(?:link|connect|merg)(?:e|ing)?\s+${its}+(?:[\w-]+\s+){0,2}?(?:accounts?|profile|phone|number|e-?mail|card|bank|wallet|apps?|service|device|tv)\b`,
  String.raw`\b(?:link|connect|merge)\s+accounts?\b|\baccounts?\s+link(?:ing|age)\b`,
  String.raw`\bauthori[sz](?:e|ing)\s+${its}*(?:[\w-]+\s+){0,2}?(?:devices?|apps?|applications?|clients?|tv|connection)\b`,
  String.raw`\bactivat(?:e|ing)\s+${its}+\w|\bpair(?:ing)?\s+${its}+(?:[\w-]+\s+)?(?:device|phone|tv|app)\b`,
  String.raw`\b(?:device|card)\s+(?:authori[sz]ation|activation|registration|pairing|linking|enrol+ment)\b`,
  String.raw`\bexport(?:ing)?\s+(?:your|my|all|the|account|personal)\b|\b(?:data|account)\s+export\b`,
  String.raw`\bdownload(?:ing)?\s+(?:${its}|all\s+|personal\s+)+(?:[\w-]+\s+){0,2}?(?:data|information|archive|history|records?|statements?|files?|backup|vault|documents?)\b`,
  String.raw`\b(?:confirm|complet|finali[sz]|finish|verify|mak|plac|request)(?:e|ing)?\s+${its}*(?:[\w-]+\s+)?(?:bookings?|reservations?|appointments?)\b`,
  String.raw`\b(?:booking|reservation|appointment)s?\s+(?:confirmation|request|verification)\b|\bbook(?:ing)?\s+(?:your|an?)\s+\w`,
  String.raw`(?<!\b(?:you|you['\u2019]ve|not|already|have|haven['\u2019]t)\s)\bset(?:ting)?[\s-]?up\s+${its}*(?:[\w-]+\s+){0,2}?(?:authenticat\w+|verification|two|2|2fa|mfa|multi|totp|account|phone|device|security|password|pin)\b`,
  String.raw`\b(?:authenticator|authentication|verification|2fa|mfa|totp|passkey|security|account)\s+(?:app\s+)?set-?up\b|\b(?:mfa|2fa|factor|authenticator)\s+enrol+ment\b|\benrol+(?:ing)?\s+(?:your|this|an?|in)\s`,
  String.raw`\bturn(?:ing)?\s+on\s+${its}*(?:two|2|2fa|mfa|multi|authenticat\w+|totp)\b`,
  String.raw`\bscan(?:ning)?\s+(?:the|this|a)\s+(?:qr|bar)[ -]?code\b(?![^.]*\b(?:sign|log)(?:ning|ging)?[ -]?(?:in|on)\b)|\bset-?up\s+key\b`,
  `(?:電話番号|携帯(?:電話|番号)?|メール(?:アドレス)?|カード|口座|認証アプリ|認証器|生体認証|連絡先|住所)(?:情報|番号)?[のを]?(?:新規)?ご?(?:登録|追加)${described}`,
  `(?:アカウント|ID|会員|サービス|口座|アプリ|端末|デバイス|カード|ポイント)(?:情報)?(?:との|[のをと])?(?:連携|統合|紐[付づ]け|ひも[付づ]け)${described}|連携[のを]?(?:開始|設定|許可|手続|する)`,
  "(?:端末|デバイス|機器|アプリ|テレビ)[のを]?(?:接続|アクセス)?[のを]?(?:許可|認可|ペアリング|有効化)|(?:端末|デバイス|機器|テレビ)[のを]?接続|アクセス[のを]?(?:許可|認可)",
  "エクスポート|(?:データ|個人情報|明細|履歴|ファイル|書類)[のを]?(?:一括)?(?:ダウンロード|出力|書き?出し)",
  "(?<!振り?替え?)予約(?:内容|手続き?)?[のを]?(?:確認|確定|完了|手続|登録|申請|する|します)",
  `(?:(?:[二2]|多)(?:段階|要素)認証|認証(?:アプリ|器|方法)|ワンタイムパス(?:ワード)?|(?:SMS|電話|メール)認証|パスワード|生体認証|セキュリティ|アカウント)[のを]?(?:初期|新規)?設定${described}|初期設定${described}|セットアップ${described}`,
  "認証[のを]?有効(?:に(?:する|します)|化(?!され|済))",
  "QRコードを.{0,12}(?:スキャン|読み?取|読み?込)(?![^。]{0,200}(?:ログイン|サインイン))",
);
/**
 * Such words that only a heading, a title or the code's own button says of the code: text at
 * the field may offer to register or remember the device, or a passkey, after a sign-in, or
 * say what the code gives access to.
 */
const grantTitles = words(
  String.raw`\bregister(?:ing)?\s+${its}+(?:device|browser|computer)\b`,
  String.raw`\bauthori[sz](?:e|ing)\s+(?!${its}?(?:sign|log)|(?:with|by|via|using|and|or)\b)\w`,
  String.raw`\bset(?:ting)?[\s-]?up\s+${its}*passkeys?\b|\ballow(?:ing)?\s+${its}*access\b`,
  String.raw`\b(?:link|connect|activate)\s+(?:devices?|apps?|phone|card|bank|tv)\b`,
  String.raw`\bdownload\s+(?:data|archive|history|records?|statements?|documents?)\b`,
  String.raw`\bforg[eo]t(?:ten)?\s+${its}?password\b`,
  `(?:端末|デバイス|機器|パスキー)[のを]?ご?(?:登録|追加|設定)${described}`,
  String.raw`(?<![A-Za-z])[A-Za-z]{2,}\s?(?:との|[のをと])?連携(?!会社|企業|で)${described}`,
  "予約フォーム|パスワード[のを]?(?:再発行|初期化|お?忘れ)",
);
/** One of the parts of a title, or a button, that says no more than this. */
const grantAlone =
  /^(?:regist(?:er|ration)|join(?:\s.+)?|set-?\s?up|activat(?:e|ion)|enrol(?:l|ment)?|pair|export|book|ご?登録(?:する|を?完了(?:する)?)?|連携(?:する)?|ご?予約)$/iu;
/**
 * What a sign-in's page offers to someone who has no account. A sentence that names a code
 * offers nothing: it says what the code does.
 */
const noAccount =
  /(?:\b(?:(?:don['\u2019]?t|do not) (?:yet )?have an?\b[^.?]{0,100}\baccount|no account(?:\s+yet)?\s*(?=\?)|not (?:yet )?(?:an? )?(?:member|registered|user|customer)\b[^.?]{0,100}(?=\?)|new (?:to|here)\b[^.?]{0,100}|new (?:user|customer|member)s?\s*(?=\?))[.?]?|(?:登録|アカウント)[^。]{0,8}(?:お済み(?:で|に)な|まだ|お持ちでな))[^.。]{0,200}/giu;
/** What it says of the address or number given when the account was opened. */
const givenBack =
  /\b(?:used|provided|gave|entered|chose|set\s+up|registered)\s+(?:to|when|for|at|during|while)\s+(?:sign\w*[ -]?up|creat\w+|regist\w+)[^.]{0,200}/giu;

/** Whether a text says that the code opens an account, or grants something else. */
function grants(text: string): boolean {
  const said = text
    .replace(noAccount, (offer) => (/\bcode\b|コード/iu.test(offer) ? offer : " "))
    .replace(givenBack, " ");
  return grantWords.test(said) || (openingWords.test(said) && !signInWords.test(said));
}
/** The same of a title, a heading or a button, which names what the page is for. */
const titleGrants = (text: string): boolean =>
  grants(text) ||
  grantTitles.test(text) ||
  (!signInWords.test(text) &&
    text.split(/[|–—·•:›»]|\s-\s/u).some((part) => grantAlone.test(part.trim())));
/**
 * Advice for a code the person did not ask for, as "If this wasn't you, change your
 * password": what follows its clause says nothing of what the code is for
 * (`notYou`), nor does advice on mail filters for a code that does not arrive
 * (`mailSettings`).
 */
export const mailSettings =
  /(?:迷惑メール(?:設定|フィルタ|対策|防止)?|受信(?:設定|拒否|制限)|ドメイン指定(?:受信)?)[ー」』]*[のをご\s]*(?:設定[」』のをご\s]*)?(?:解除|変更)/gu;
const notYou =
  /(\bif\b[^.]{0,60}\b(?:wasn['\u2019]?t you|was not you|(?:didn['\u2019]?t|did not) (?:request|ask|try|sign|make))\b[^.]{0,80})\b(?:chang|updat|reset)\w*\s+your\s+password\b/giu;

const folded = (text: string) => text.normalize("NFKC");
/** The page's first-level headings. */
const pageHeadings = (page: Document): string[] =>
  queryAll(page, "h1, [role~='heading' i][aria-level='1']").map(
    (heading) => renderedText(heading, 300) ?? "",
  );
/**
 * The texts that say what the page of `field` is for: its title and first-level headings, and
 * the headings of the field's part of the page.
 */
function titleTexts(field: HTMLElement): string[] {
  const page = field.ownerDocument;
  return [page.title, ...pageHeadings(page), ...nearCodeHeadings(field)].map(folded);
}
/** {@link titleTexts} and the text of the `button`. */
const purposeTexts = (field: HTMLElement, button: Element | undefined): string[] => [
  ...titleTexts(field),
  ...(button ? [folded(buttonText(button) ?? controlText(button) ?? "")] : []),
];
/** The texts near `field` that say what its value is for, without advice of no concern. */
const statementTexts = (field: HTMLElement): string[] =>
  codeFieldTexts(field, { statement: false }).map((text) =>
    folded(text).replace(notYou, "$1").replace(mailSettings, " "),
  );

/**
 * Whether the page of a code `field` says its code approves something other than a sign-in,
 * for a login that starts there (ADR 0049 amendment of 2026-12-24): read from the page's
 * title and first-level headings, the headings of the field's part of the page, the text of
 * the code's `button`, and the texts {@link codeFieldSource} reads. Since the amendment of
 * 2026-12-25 that is also a code that opens an account, registers, links or authorizes
 * something, exports data, confirms a booking or sets up an authenticator. Links are not
 * read, so one to another page says nothing. With `beside`, `button` only stands beside the
 * field, as **Create an account** or **Change email** may beside a sign-in's code, and says
 * nothing but that money moves. `plain` takes out of the texts near the field what they say of
 * the code itself. Only this flag leaves the function.
 */
export function codeApprovesOther(
  field: HTMLElement,
  button?: Element,
  {
    beside = false,
    plain = (text) => text,
  }: { beside?: boolean; plain?: (text: string) => string } = {},
): boolean {
  const approves = (text: string) => moneyActions.test(text) || changeActions.test(text);
  return (
    purposeTexts(field, button).some((text) => moneyActions.test(text)) ||
    purposeTexts(field, beside ? undefined : button).some(
      (text) => purposeActions.test(text) || approves(text) || titleGrants(text),
    ) ||
    statementTexts(field)
      .map(plain)
      .some((text) => approves(text) || grants(text))
  );
}

/**
 * The texts {@link codeApprovesOther} reads of a code `field`: the page's title and first-level
 * headings, the headings of the field's part of the page and the words near the field.
 */
export const codePurposeTexts = (field: HTMLElement): string[] => [
  ...titleTexts(field),
  ...statementTexts(field),
];

/**
 * Whether the page of a code `field` resets a password or recovers an account, by its title and
 * first-level headings (ADR 0035 amendment of 2027-01-02), and its words neither open an account
 * nor set up what the code comes from, as an authenticator app. A heading of a part of the page,
 * as "Forgot your password?" beside a sign-in's code, says nothing of the page, and nor does a
 * first-level one in these words beside one of `buttons` that signs in. Only this flag leaves
 * the function.
 */
export function codeResetsPassword(field: HTMLElement, buttons: readonly Element[] = []): boolean {
  return (
    namesPasswordReset({
      title: field.ownerDocument.title,
      headings: pageHeadings(field.ownerDocument),
      buttons: buttons.map((button) => buttonText(button) ?? controlText(button) ?? ""),
    }) && !codePurposeTexts(field).some(grants)
  );
}

/**
 * Whether the page of `field` names a transfer, a payment, an order, a withdrawal, a deposit,
 * a sale, a donation or an exchange in the texts {@link codeApprovesOther} reads (ADR 0035 amendment of 2026-12-25). Words of a
 * change, as 変更, 削除 and "change", do not count. An amount without such words is
 * `pageShowsAmount`'s. Only this flag leaves the function.
 */
export function codeMovesMoney(field: HTMLElement, button?: Element): boolean {
  return [...purposeTexts(field, button), ...statementTexts(field)].some(namesMoneyMove);
}

/** Whether a text names one of the money's moves {@link codeMovesMoney} lists. */
export function namesMoneyMove(text: string): boolean {
  const said = folded(text);
  return moneyActions.test(said) || saleWords.test(said) || exchangeWords.test(said);
}
