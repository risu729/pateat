import { fieldWords, namesSecretAnswer, newWording, otherSecretWording } from "@pateat/contracts";
import {
  conditions,
  has,
  otherPurpose as otherThanConfirming,
  straight,
  without,
} from "./birth-date-words";
import { namesMoneyMove, saysRefused } from "./code-source";
import { changeWording, registerWording } from "./registration-page";

// What the texts of a page say that only confirms who the person is, by a password or a secret
// answer (`identity-page.ts`, ADR 0035 amendment of 2026-12-31). Words are added here per
// language, never for a site. A word too many here leaves a page to the person; one too few may
// press a button that acts.

/** Words that end, delete or take something back, wherever they stand. */
const endWords =
  /削除|退会|解約|脱退|廃止|閉鎖|停止|中止|抹消|破棄|キャンセル|取り?消|無効化|解除|\b(?:delet|eras|remov|clos(?:e|ing|ure)|cancel|deactivat|terminat|disabl|suspend|unsubscrib|withdr[ae]w|leav(?:e|ing)\s+(?:the|this|our|your)\b)\w*/iu;
/** The same in an address, written in Latin letters. */
const endAddressWords =
  /\b(?:taikai|kaiyaku|sakujo|haishi|torikeshi|furikomi|soukin|shukkin|ch(?:u|uu|yu|yuu)mon|kounyu)\b/iu;
const changeAddressWords = /\b(?:henkou?|touroku|settei|kosh?in)\b/iu;
/** Words that keep, set or carry out something. */
const settingWords =
  /設定|保存|確定|実行|適用|\b(?:settings?|preferences?|sav(?:e|es|ed|ing)|set(?:ting)?[ -]?up|appl(?:y|ies|ied|ying))\b/iu;
/** What {@link changeWording} and {@link namesMoneyMove} name, once it is done. */
const doneWords =
  /\b(?:change[sd]|update[sd]|edit(?:s|ed)|modifi(?:es|ed|cations?)|renew(?:s|ed|ing)|registers|transferred|paid|pays|paying|ordered|ordering|bought|purchas(?:ed|ing))\b/iu;
/** Points, coins and the like for something else, which a site also names among its offers. */
const exchangeWords = /交換|\b(?:exchang(?:e|ing)|redeem\w*)\b/iu;
/** Turning a second factor on or off, which such a page may be for, asks for the password too. */
const secondFactorWords =
  /(?:2|二|多)\s*(?:段階|要素)|\b(?:two|2|multi)[\s-]?(?:factor|step)\b|\b[2m]fa\b|\bauthenticator\b/iu;
/** What names the value that the site holds, not that the page registers or sets one. */
const held = [
  /(?:新規|会員|ユーザー?|利用|ご)*登録(?:の)?(?:時|際)(?:に|の)?/giu,
  /ご?(?:登録|設定)(?:済み?の?|され(?:て(?:いる|います)|た)|いただい(?:た|ている)|して(?:いる|います|いただいた|ある)|した)/giu,
  /ご?(?:登録|設定)の(?=ログイン|パスワード|暗証|秘密|ひみつ|質問|答|こたえ|回答|合い?言葉|第)/giu,
  /\b(?:you|we)(?:'ve|\s+have)?\s+(?:registered|chose|created|set(?:\s+up)?)\b/giu,
  // Who forgot the value is told where to go, whatever the page is for.
  /お?忘れ(?:の(?:方|場合)|に?なった(?:方|場合)|た(?:方|場合))?(?:は)?|\bforg(?:e|o)t(?:ten)?\b/giu,
];
/** What a shop's or a point site's own slogan says: an order is named by other words. */
const shopping = /お?買い?物|ショッピング/giu;
const plain = (text: string) => without(straight(text), ...held, shopping);

/**
 * Whether a text names an act beside confirming who the person is: a transfer, an order, a
 * deletion, leaving a membership, a cancellation, a change, an update, a registration or a
 * setting.
 */
export function namesAct(raw: string): boolean {
  const text = plain(raw);
  return (
    [endWords, settingWords, changeWording, registerWording, doneWords].some((words) =>
      has(words, text),
    ) || namesMoneyMove(text)
  );
}
/**
 * The same of a text that names what the page is for, as a heading, the page's own part of its
 * title or a button: there any other purpose counts, as sharing or exporting something.
 */
export function namesOtherPurpose(raw: string): boolean {
  const text = plain(raw);
  return (
    namesAct(raw) ||
    otherThanConfirming(text) ||
    [exchangeWords, secondFactorWords, newWording].some((words) => has(words, text))
  );
}
/**
 * Whether a link's or an address's words lead to an end, a payment or an order. A link that
 * changes or registers something says nothing against the page that confirms the person first.
 */
export function namesEnding(raw: string): boolean {
  const text = plain(raw);
  return has(endWords, text) || namesMoneyMove(text);
}

/** The words of an address's path; its query may name another page. */
function pathWords({ pathname }: URL): string {
  try {
    return fieldWords(decodeURIComponent(pathname));
  } catch {
    // It is no encoded text: its words are read as they stand.
    return fieldWords(pathname);
  }
}
/** {@link namesEnding} of an address. */
export const leadsToEnding = (address: URL): boolean => {
  const words = pathWords(address);
  return namesEnding(words) || has(endAddressWords, words);
};
/** {@link namesAct} of an address. */
export const leadsToAct = (address: URL): boolean =>
  leadsToEnding(address) ||
  namesAct(pathWords(address)) ||
  has(changeAddressWords, pathWords(address));

/** What a page goes through once more before it acts, as an order's 「ご注文内容の確認」. */
const reviewed =
  /内容|情報|事項|条件|規約|届け|配送|契約|残高|明細|履歴|状況|商品|カート|金額|料金|日程|住所|氏名|名前|メール|アドレス|電話/u;
const confirmsIt =
  /(?:の|を)\s*(?:ご|再)?確認(?:する|します|画面|ページ|のお願い|をお願い(?:いた|致)?します|が必要です)?$/u;
const confirmsWords = [
  /本人(?:様|さま)?(?:で(?:ある)?こと)?(?:の|を)?ご?(?:確認|認証)/u,
  /(?:パスワード|パスコード|暗証番号|合い?言葉)の?ご?(?:再)?確認$/u,
  // English words of a page that asks for a value again before it goes on.
  /\b(?:re-?)?(?:confirm|verify|reaffirm|validate|enter)\b(?:\s+(?:your|the|account|current|login|that))*\s+(?:password|passcode|passphrase|identity|access|authentication|it(?:'s|\s+is)\s+(?:really\s+)?you|who\s+you\s+are|yourself|(?:secret|security)\s+(?:answer|question))\b/iu,
  /\b(?:password|identity|security|access)\s+(?:confirmation|verification|check)\b|\bre-?authenticat(?:e|ion)\b/iu,
  /^(?:authentication|verification)(?:\s+(?:required|needed))?$/iu,
];
/** An authentication, but of an address or a device, or by a code. */
const authenticates = /認証(?!\s*(?:コード|番号|キー|アプリ|方式|方法|メール|局))/u;
const authenticatesOther =
  /(?:メール|アドレス|sms|電話(?:番号)?|コード|番号|端末|デバイス|機器)\s*の?認証/iu;

/**
 * Whether a heading, or a part of a title, says that the page confirms who the person is: 本人確認,
 * 〜の確認 of anything but what an act goes through once more, 認証, "Confirm access". "Enter your
 * password" alone does not, as a sign-in says so too.
 */
export function saysConfirming(raw: string): boolean {
  const text = straight(raw).replace(/[。.!！]$/u, "");
  if (/^(?:please\s+)?enter\b/iu.test(text)) return false;
  return (
    has(confirmsWords[0]!, text) ||
    confirmsWords.slice(1).some((words) => has(words, text)) ||
    (has(confirmsIt, text) && !has(reviewed, text)) ||
    (has(authenticates, text) && !has(authenticatesOther, text))
  );
}

/** The whole text of a button that only confirms or goes on. 「確定」 and 「保存」 do more. */
export const confirmsOnly = (raw: string): boolean =>
  /^(?:確認(?:する)?|確認して続ける|認証|再認証|本人確認|次へ|続ける|送信|confirm(?: password)?|verify|continue|submit|send)$/iu.test(
    straight(raw),
  );

/** A frequent reason such a page gives, which no error is. */
const securityReason =
  /不正(?:な)?(?:利用|アクセス|ログイン|使用)(?:の)?(?:を)?(?:防止|防ぐ|対策|防護)?/giu;
/** Asks for the value once more, as each such page does; "Try again" follows an error. */
const onceMore =
  /(?:もう\s*[一1]\s*度|再度|再)(?=[^。]*(?:入力|確認|認証))|\b(?<!\btry\s)(?<!\btrying\s)again\b/giu;
/** Whether a sentence says that a value was refused, or that few attempts are left. */
export function saysWrong(raw: string): boolean {
  const text = without(straight(raw), conditions, securityReason, onceMore);
  return saysRefused(text) || /\block(?:ed|out)\b|ロック/iu.test(text);
}

const passwordWords =
  /パスワード|パスコード|\bpass\s?(?:word|code|phrase|wd)s?\b|\bpasswd\b|\bpwd\b/iu;
/** Whether a text names a password. */
export const namesPassword = (text: string): boolean =>
  [straight(text), fieldWords(text)].some((said) => has(passwordWords, said));

/** Secrets that are not the account's password, each under a name of its own. */
const secrets = new Map<string, RegExp>([
  ["transaction", /取引|transaction/iu],
  ["transfer", /振込|送金|transfer/iu],
  ["pin", /暗証|\bpin\b/iu],
  ["second", /第\s*[2二]|\bsecond(?:ary)?\b|2nd|\bpass(?:word|wd|code)?\s*0?2\b/iu],
  ["third", /第\s*[3-9三]|\bpass(?:word|wd|code)?\s*0?[3-9]\b/iu],
  ["master", /マスター|\bmaster\b|\bvault\b/iu],
  [
    "code",
    /(?:認証|確認|セキュリティ)\s*(?:コード|番号)|ワンタイム|\bone[\s-]?time\b|\bt?otp\b|\bcv[vc]\b|\b(?:security|verification)\s+code\b/iu,
  ],
]);
/** Which secrets a text names beside a plain password or a secret answer. */
export const secretsNamed = (text: string): string[] =>
  [...secrets].flatMap(([name, words]) =>
    [straight(text), fieldWords(text)].some((said) => has(words, said)) ? [name] : [],
  );
/** Whether a text names a secret other than the password a login types. */
export const namesOtherSecret = (text: string): boolean =>
  secretsNamed(text).length > 0 ||
  namesSecretAnswer(text) ||
  [straight(text), fieldWords(text)].some(
    (said) => has(otherSecretWording, said) || has(newWording, said),
  );

/** A name as two texts of one thing are compared: 「第二パスワード」 is 「第2パスワード」. */
export const sameName = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("第二", "第2")
    .replaceAll(/答え|回答|解答|コタエ/gu, "こたえ")
    .replaceAll("ひみつ", "秘密")
    .replaceAll(/[^\p{L}\p{N}]+/gu, "");
