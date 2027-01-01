import { codeWords } from "@pateat/contracts";
import { onlyLeaves, straight, without } from "./birth-date-words";
import { mailSettings, namesMoneyMove } from "./code-source";
import { confirmsOnly, namesOtherPurpose, saysWrong } from "./identity-words";

// What the texts say of a page whose mailed one-time password is chosen, not typed
// (`choice-press.ts`, ADR 0092, third amendment of 2026-12-31). Words are added here per
// language, never for a site. A word too many leaves the button to the person; one too few may
// press one that acts.

/** More whole texts of a button that only sends, as `confirmsOnly` has them. */
const sends = /^(?:認証する|送信する|次へ進む|ok)$/iu;
/** The same during a login, whose last step such a page may be. */
const signsIn =
  /^(?:(?:認証して)?ログイン(?:する)?|(?:認証して)?サインイン(?:する)?|ログオン(?:する)?|(?:log|sign)[ -]?in)$/iu;
/** Whether a button's whole text only sends the choices, or, during a `login`, signs in. */
export const sendsChoices = (raw: string, login: boolean): boolean => {
  const text = straight(raw);
  return confirmsOnly(text) || sends.test(text) || (login && signsIn.test(text));
};

const oneTime = "(?:ワンタイム(?:パスワード|パスコード|パス|コード)|(?:認証|確認)(?:コード|番号))";
/** A button that chooses anew, or has the password mailed again, is for the same task. */
const beside = [
  /^(?:(?:選択|画像|すべて|全て)(?:を|の)?)*(?:クリア|リセット|取り?消し?|取り?消す|解除|選び直す|やり直す)(?:する)?$/iu,
  /^(?:clear|reset|undo|deselect|start over)(?: (?:all|the|my|selection|choices?|pictures?|images?))*$/iu,
  new RegExp(
    `^(?:(?:${oneTime}|メール)(?:を|の)?)?(?:再送信?|再送付|再発行|再度送信)(?:する)?$`,
    "iu",
  ),
  /^(?:re-?send|(?:send|get|request)(?= .*\bnew\b))(?: (?:an?|the|new|one-?time|code|password|passcode|e-?mail|mail))*$/iu,
];
/** Whether another button beside the choices names a purpose of its own. */
export const namesOtherTask = (raw: string): boolean => {
  const text = straight(raw);
  return namesOtherPurpose(text) && !onlyLeaves(text) && !beside.some((words) => words.test(text));
};

/** What such a page says of its password, its mail and its choices, which is no act of its own. */
const ownTask = [
  // That the password is issued, sent again or runs out.
  /(?<!(?:カード|会員証|通帳)[^。]*)再発行(?=(?:を)?(?:する|した|された|される|いただく|いただいた)?(?:と|場合|際|時)[^。]*パスワード[^。]*(?:失効|無効))/gu,
  new RegExp(
    `(?<=${oneTime}(?:(?!カード|口座|アカウント|会員)[^。、]){0,12})(?:再?発行|失効|無効)`,
    "giu",
  ),
  /(?<=(?:以前|前回|過去|これまで|古い|直前)(?:に(?:発行|送信|お送り)(?:した|された))?(?:の|、)?パスワード(?:は|が)[^。、]{0,6})(?:失効|無効)/gu,
  /(?<=有効期限(?:(?!カード|会員|契約)[^。]){0,16})(?:再発行|失効)/giu,
  /(?<=(?:期限|時間|分)(?:が|を)?(?:切れ|過ぎ|経過)[^。、]{0,6})(?:失効|無効)/giu,
  /有効期限(?:[がをの])?(?:切れ|過ぎ)(?:た|て|る|ている|ました)?/giu,
  // Where it was sent.
  /ご?登録(?:済みの?|されて?(?:いる)?|いただいて?(?:いる)?|の)?(?=(?:e-?|電子)?メール|携帯|電話|アドレス)/giu,
  /\b(?:in|by|regardless of)\s+(?:the|any)\s+order\b|\border\s+(?:does\s+not|doesn't)\s+matter\b|\bany\s+order\b/giu,
  /\b(?:do\s+not|don't|never)\s+share\b/giu,
  // Whose data changed before, and who is told where to go.
  /(?:を|が|の)?ご?変更(?:された|した|に?なった|いただいた|なさった)(?=お客(?:様|さま)|方|かた|場合)/gu,
  /\bif\s+you(?:'ve|\s+have)?\s+(?:recently\s+)?changed\s+(?:your|the)\b/giu,
  /\b(?:request|get|send)(?:ed|ing)?\s+(?:an?|the|this|another)\s+(?:new\s+)?(?:one-?time\s+)?(?:code|password|passcode|one|e-?mail)\b/giu,
  // How mail arrives.
  mailSettings,
  /(?:迷惑メール|受信|ドメイン)(?:フィルター?|拒否|許可|制限|指定(?:受信)?)?の?ご?設定/giu,
  /受信(?:できる|を許可する|可能な)よう(?:に)?、?ご?設定/giu,
  // How a choice is taken back.
  /(?:選択(?:状態|内容)?|チェック)(?:を|が|は|の)?(?:解除|取り?消し?|変更|クリア)/giu,
];
const act = "送金|振り?込み?|出金|引き?出し|決済|取引|注文|購入|利用|アクセス|ログイン";
const fraud = `(?:不正な?(?:${act})|(?:フィッシング|特殊)?詐欺(?:サイト|メール|電話)?|フィッシング(?:サイト|メール)?|なりすまし(?:サイト|メール)?|(?:偽|不審な?)の?(?:サイト|メール|SMS|電話|画面|アプリ))`;
const frauds = `${fraud}(?:(?:、|・|,|や|と|及び|および|または|による|を装った|を使った)${fraud})*(?:等|など)?`;
const care = "(?:十分に?|くれぐれも|ご|お)*(?:注意|警戒|気をつけ)(?:て)?(?:ください|下さい)?";
const scam = String.raw`(?:(?:fraudulent|unauthori[sz]ed|fake|suspicious|phishing|scam)\s+(?:(?:bank|money|wire)\s+)?(?:transfers?|payments?|transactions?|orders?|withdrawals?|purchases?|e-?mails?|(?:web)?sites?|messages?|calls?|texts?)|(?:phishing|fraud|scams?)(?:\s+(?:scams?|attacks?))?)`;
/**
 * A whole sentence that only warns against fraud. It must hold nothing else, so that one that goes
 * on to an act of the page, as "…, and confirm the transfer", is none.
 */
const warnings = [
  new RegExp(
    `^(?:【(?:重要|ご?注意|警告|お知らせ)】)?${frauds}(?:の?(?:被害|手口))?(?:に(?:は|も)?、?${care}|が(?:増加|急増|多発|発生)して(?:います|おります)(?:(?:ので)?、?${care})?)$`,
    "iu",
  ),
  new RegExp(
    String.raw`^(?:please\s+)?(?:beware|be\s+(?:aware|careful|wary)|watch\s+out|look\s+out)\s+(?:of|for)\s+${scam}(?:(?:,|\s+and|\s+or|,\s+and|,\s+or)\s+${scam})*$`,
    "iu",
  ),
];
function warnsOfFraud(text: string): boolean {
  const said = text.replace(/^(?:[\s※・●■◆!]|⚠\uFE0F?)+/u, "").replace(/[\s。.!]+$/u, "");
  return warnings.some((words) => words.test(said));
}
/**
 * What a site says of the browser's cookies, which it uses and lets one delete or set. Only the
 * words for the cookies go, and only where nothing else is named with them, so that an act in the
 * rest of the sentence, as "and delete your profile", is still read.
 */
const cookies = [
  /^(?:なお、?)?(?:(?:当|本|この)(?:サイト|ページ|サービス)(?:で)?は、?)?(?:ブラウザー?の)?(?:cookies?|クッキー)(?:の設定)?(?:は|を|の)、?(?:(?:お使いの)?ブラウザー?の設定(?:で|から|により)、?)?(?:削除|使用|利用|設定|保存|拒否|許可|変更|有効|無効)/giu,
  /^(?:(?:you\s+can|please|we|this\s+(?:web)?site)\s+)?(?:deletes?|clears?|removes?|accepts?|allows?|enables?|disables?|blocks?|uses?|manages?|changes?|stores?|sets?)\s+(?:(?:your|our|all|the)\s+)?(?:browser\s+)?cookies(?:\s+(?:settings|preferences))?(?!\s*(?:,|\/|&|and\b|or\b))/giu,
  /^(?:(?:your|our|all|the)\s+)?cookies\s+(?:can|may)\s+be\s+(?:deleted|cleared|removed|disabled|blocked|changed)\b/giu,
];
/** A text of the page without what it says of its own task; empty for a mere notice. */
export function withoutOwnTask(raw: string): string {
  const text = straight(raw);
  return warnsOfFraud(text) ? "" : without(text, ...cookies, ...ownTask);
}

/** What the step of a login is called, which on a page after it may be turned on or off. */
const secondStep =
  /(?:2|二|多)\s*(?:段階|要素)(?:の?認証)?|\b(?:two|2|multi)[\s-]?(?:factor|step)\b/giu;
/** That it is turned on or off, which no login does. */
const switchesStep = /(?:有効|無効|オン|オフ)(?:に|化)|\b(?:enabl|disabl|activat)\w*/iu;
/** {@link withoutOwnTask} of a text of a login's step. */
export const withoutLoginStep = (raw: string): string => {
  const text = withoutOwnTask(raw);
  return switchesStep.test(text) ? text : without(text, secondStep);
};

/**
 * A plain change of what the site knows of the member, which the page behind the password is for,
 * as 「お客様情報の確認・変更」. A change of one thing, as of an address, is none of these.
 */
const memberChange = [
  /(?:(?:お客(?:様|さま)|会員|ご?登録|ご?契約者|個人|基本|アカウント)(?:登録|基本)?(?:情報|内容)|プロフィール)の?(?:ご?(?:確認|照会|閲覧|表示))?(?:[・･/／、&＆と]|および|及び|または|又は)?の?ご?(?:変更|更新|編集|修正)/gu,
  /\b(?:edit|updat(?:e|ing)|chang(?:e|ing))\s+(?:(?:your|my|the)\s+)?(?:(?:member(?:ship)?|account|personal|customer)\s+(?:information|details|profile|data)|profile)\b/giu,
];
/** What may stand beside it and names nothing more. */
const onlyPage =
  /ご?(?:手続き?|メニュー|ページ|画面|サービス)|マイ|の|\b(?:view|check|see|and|or|your|my|the|page)\b|[\s・･/／、&＆]/giu;
/** A title or a section's heading of such a page, empty when it names that change alone. */
export function withoutMemberChange(raw: string): string {
  const text = straight(raw);
  const left = without(text, ...memberChange);
  return left !== text && without(left, onlyPage).trim() === "" ? "" : text;
}

const ends =
  /退会|休会|解約|脱退|削除|抹消|消去|廃止|\bwithdraw\w*|\bdelet(?:e[sd]?|ing|ion)\b|\b(?:clos(?:e|ing)|cancel(?:l?ing)?)\s+(?:your|the|this|my)\b/iu;
/**
 * Whether a text beside the page's content names a transfer, a payment, an order, a withdrawal or
 * a deletion.
 */
export const namesActBeside = (raw: string): boolean => {
  const text = withoutOwnTask(raw);
  return namesMoneyMove(text) || ends.test(text);
};
/** Whether a text with an amount says that it is paid or moved, not that one has it. */
export const namesPaid = (raw: string): boolean =>
  namesMoneyMove(straight(raw)) ||
  /合計|総額|小計|金額|請求|料金|手数料|代金|\b(?:sub)?total\b|\bamount\b|\bprice\b|\bfees?\b|\bdue\b/iu.test(
    straight(raw),
  );

/** That the password runs out, which each such page says before anything was wrong. */
const runsOut = [
  /(?:期限|時間|分)(?:が|を|は)?(?:切れ|過ぎ|経過)(?:し|す|る|た|ます|い|て)*(?:と|場合|際|時|とき|後)[^。]*/giu,
  // What will be so is not yet, but where a sentence also says what the person did.
  /(?<!(?:ました|ため|ので)[^。]*)(?:無効|失効)(?:に|と)?(?:なり|いたし|し)ます/gu,
  /\b(?:code|password|passcode)s?\s+(?:is|are)\s+(?:only\s+)?valid\b/giu,
];
/** Whether a sentence says that the choices before these were refused. */
export const saysChoicesWrong = (raw: string): boolean =>
  !warnsOfFraud(straight(raw)) && saysWrong(without(straight(raw), ...runsOut));
/** Whether an alert only says that the password was sent, or is to be chosen. */
export const saysChoicesAsked = (raw: string): boolean =>
  codeWords.test(straight(raw).replaceAll(/[^\p{L}\p{N}]+/gu, " ")) && !saysChoicesWrong(raw);

/** That the site works on the choices, or took them. */
const goesWell =
  /お待ち|(?:処理|送信|認証|確認|照合|読み?込み)(?:を?して(?:い|お)|中)|読み?込み|完了|成功|認証(?:さ|し)(?:れ)?まし|ログインしました|\b(?:please wait|loading|(?:process|verify|send|sign|check|redirect)ing|one moment|success\w*|verified|completed?|signed in)\b/iu;
/** Whether an alert after the press only says that the site works on the choices, or took them. */
export const saysChoicesGoWell = (raw: string): boolean =>
  !saysChoicesWrong(raw) && (goesWell.test(straight(raw)) || saysChoicesAsked(raw));
const choicesNamed =
  /パスワード|パスコード|コード|番号|画像|写真|絵|選択|認証|入力|照合|\b(?:verif\w*|authenticat\w*|codes?|password|passcode|pictures?|images?|selection|selected|choices?)\b/iu;
/** Whether a sentence says that the choices, or the password they are, were wrong. */
export const saysTheseWrong = (raw: string): boolean =>
  choicesNamed.test(straight(raw)) && saysChoicesWrong(raw);

/** Whether a checkbox beside the choices only asks to know the browser again. */
export const remembersBrowser = (raw: string): boolean =>
  /\b(?:remember|trust|(?:do\s+not|don't)\s+ask)\b|記憶|信頼|次回(?:から|以降)|省略/iu.test(
    straight(raw),
  );
