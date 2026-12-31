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

/** Words that end, delete, stop or take something back, or give it away, wherever they stand. */
const endWords = new RegExp(
  [
    "削除|退会|休会|解約|脱退|廃止|閉鎖|休止|停止|中止|終了|抹消|消去|破棄|初期化|凍結|失効|無効化|解除",
    "キャンセル|取り?消|取り?下げ|撤回|辞退|元に(?:は)?戻[せすりし]|脱会|中断|消滅|喪失|消え(?:ます|る|て)|オーダー|入札|課金|引き?落と?し|オフに|失い(?:ます)|失われ|譲渡|返金|返品|返却|移管|名義|出品|投票|申告|無くなり|なくなり|(?:全|すべての)[^。]{0,6}ログアウト",
    String.raw`\b(?:delet|eras|remov|clos(?:e|ing|ure)|cancel|deactivat|terminat|disabl|suspend|unsubscrib|withdr[ae]w|revok|wip(?:e|ing)|purg|unlink|disconnect|export|undo|irreversibl|permanent|regenerat|publish|paus|refund|archiv|discard|freez|frozen|bids?\b|bidding)\w*`,
    String.raw`\b(?:turn(?:s|ed|ing)?|switch(?:ed|ing)?)\s+(?:\w+\s+){0,4}?off\b`,
    String.raw`\b(?:leav(?:e|ing)|end(?:s|ing)?)\s+(?:the|this|our|your|my)\b|\blos(?:e|ing)\s+(?:access|all|your)\b`,
    String.raw`\bauthori[sz](?:e|es|ing)\s+(?:\w+\s+){0,3}?(?:apps?|applications?|access)\b|\bgrant(?:s|ing)?\s+(?:\w+\s+){0,2}?access\b`,
    String.raw`\b(?:not|cannot|can't)\s+be\s+reversed\b|\bno\s+longer\s+be\b|\b(?:be|is|are)\s+lost\b|\b(?:is|are)\s+final\b`,
    String.raw`\bstop(?:s|ping)?\s+(?:the|this|our|your|my)\b|\b(?:plan|membership|subscription|trial|service)s?\s+(?:will\s+)?ends?\b`,
    String.raw`\b(?:replac|lodg)(?:e|es|ed|ing)\b|\bfunds\b|\blogged\s+out\s+(?:on|of|from)\s+all\b|\b(?:be|is|are)\s+gone\b|\blinks?\s+your\b`,
    String.raw`\bmak(?:e|ing)\s+(?:\w+\s+){1,4}?public\b|\bsign(?:s|ing)?\s+out\s+(?:of\s+all|everywhere)\b`,
  ].join("|"),
  "iu",
);
/** The same in an address, written in Latin letters. */
const endAddressWords =
  /\b(?:taikai|ky(?:u|uu)kai|kaiyaku|sakujo|haishi|torikeshi|furikomi|soukin|shukkin|ch(?:u|uu|yu|yuu)mon|kounyu)\b/iu;
const changeAddressWords = /\b(?:henkou?|touroku|settei|kosh?in)\b/iu;
/**
 * Words that grant, begin or move something. A site's own links name some of these after a login
 * too, as 「ご契約内容」, so a link with one leads to no end.
 */
const actWords = new RegExp(
  [
    "エクスポート|書き出し|加入|紐[付づ]け|承認|許可|公開|アップグレード|ダウングレード|延長|リボ(?!ン|ルバ)|購読|契約|発行|移行|統合(?!id)|提出",
    "ポイント(?:を|の)?ご?(?:利用|使用|使[いうっ])|(?:アプリ(?:ケーション)?|サービス)の?認証",
    String.raw`\b(?:approv(?:e|es|ing|al)|upgrad\w*|downgrad\w*)\b|\bswitch(?:es|ing)?\s+(?:[\w-]+\s+){0,3}?plans?\b`,
    String.raw`\ballow(?:s|ing)?\s+(?:\S+\s+){0,6}?access\b|\bconfirm\s+access\s+(?:to|for)\b`,
  ].join("|"),
  "iu",
);
/** Words that keep, set or carry out something. */
const settingWords =
  /設定|保存|確定|実行|適用|切り?替|引き?[換替]え|換金|\b(?:settings?|preferences?|sav(?:e|es|ed|ing)|set(?:ting)?[ -]?up|appl(?:y|ies|ied|ying))\b/iu;
/** What {@link changeWording} and {@link namesMoneyMove} name, once it is done. */
const doneWords =
  /\b(?:change[sd]|update[sd]|edit(?:s|ed)|modifi(?:es|ed|cations?)|renew(?:s|ed|ing)|registers|transferred|paid|pays|paying|ordered|ordering|bought|purchas(?:ed|ing)|subscrib\w*)\b|\bsend(?:ing)?\s+[\d.]+/iu;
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
/** Fixed phrases with such a word that say nothing of an act. */
const fixedPhrases = [
  /許可(?:なく|なし(?:に|で)?|の?ない|されていない)/gu,
  /ご?契約者(?:様|さま)?|ご?契約(?:中|時|いただいて(?:いる|おります))の?/gu,
  /ご?加入(?:者|時|中|いただいて(?:いる|おります))の?/gu,
  /発行(?:され(?:た|ている)|済み?の?|時の?|した)/gu,
  /(?:次の|別の)?(?:画面|ページ)(?:へ|に)移行/gu,
  /非公開|公開(?:され(?:ることはあり)?ません|しません|することはありません)/gu,
  /\ballow(?:s|ing)?\s+you\s+(?:to\s+)?access\b/giu,
  /追加の(?:本人)?(?:確認|認証)/gu,
  /\barea\s+of\s+(?:the|this|our)\s+application\b/giu,
];
/**
 * What such a page says of itself or its site beside words of another purpose, each with the part
 * (`told`) that says it: that a session ends, or after some time without a press, and that the
 * site offers its service safely.
 */
const sessionEnd = [
  /(?:セッション|ログイン状態)(?:は|が|の)?[^。、]{0,12}?(?<told>終了|無効|失効|切れ|切断)/gu,
  /(?:操作が(?:ない|なかった|無い|行われ(?:ない|なかった))|無操作)[^。]*?(?<told>終了|無効|失効|切断)/gu,
];
const safeService = /安[全心][^。、]{0,12}?サービス(?:を|の)?ご?(?<told>提供)/gu;
/** What ends or is offered there may be the membership or the data, which is an act. */
const notOnlyThat = /会員|アカウント|サービス|契約|利用|継続|情報|データ|第三者|外部|企業/u;
/** Takes such a phrase out, unless what is left of it beside `told` names an act itself. */
const withoutHarmless = (text: string, words: RegExp, beside: RegExp): string =>
  text.replaceAll(words, (phrase: string, ...found: unknown[]) => {
    const { told } = found.at(-1) as { told: string };
    const left = phrase.slice(0, phrase.lastIndexOf(told));
    return anyPurpose(left) || beside.test(left) ? phrase : " ";
  });
const withoutSessionEnd = (text: string): string =>
  sessionEnd.reduce((left, words) => withoutHarmless(left, words, notOnlyThat), text);
/** What a shop's or a point site's own slogan says: an order is named by other words. */
const shopping = /お?買い?物|ショッピング/giu;
const plain = (text: string) =>
  withoutHarmless(
    withoutSessionEnd(
      // "Won't" is no prize.
      without(straight(text).replaceAll(/\bwon't\b/giu, "will not"), ...held, ...fixedPhrases),
    ),
    safeService,
    /会員|アカウント|契約|情報|データ|第三者|外部|企業/u,
  );

function acts(text: string): boolean {
  return (
    [endWords, actWords, settingWords, changeWording, registerWording, doneWords].some((words) =>
      has(words, text),
    ) || namesMoneyMove(text)
  );
}
const purposes = (text: string) =>
  acts(text) || otherThanConfirming(text) || has(secondFactorWords, text);
const anyPurpose = (text: string) =>
  purposes(text) || [exchangeWords, newWording].some((words) => has(words, text));

/**
 * Whether a text that names what the page is for, as a heading, the page's own part of its title
 * or a button, names anything beside confirming who the person is: a transfer, an order, a
 * deletion, leaving a membership, a cancellation, a change, an update, a registration, a
 * setting, a purchase, or sharing or exporting something.
 */
export function namesOtherPurpose(raw: string): boolean {
  const text = plain(raw);
  return anyPurpose(text) || text.search(shopping) !== -1;
}
/** The same of a sentence of the page's body, where a shop may name itself. */
export const bodyNamesOtherPurpose = (raw: string): boolean =>
  anyPurpose(without(plain(raw), shopping));
/**
 * The same of a title's part after the page's own name, as a site's slogan: a point site's says
 * there what its points are exchanged for.
 */
export const sloganNamesOtherPurpose = (raw: string): boolean =>
  purposes(without(plain(raw), shopping));
/**
 * Whether a link's or an address's words lead to an end, a payment or an order. A link that
 * changes or registers something says nothing against the page that confirms the person first.
 */
export function namesEnding(raw: string): boolean {
  const text = plain(raw);
  return has(endWords, text) || namesMoneyMove(text);
}
/** Whether a link's text gives up an end that the page is a step of, as 「退会をやめる」. */
export function leavesEnding(raw: string): boolean {
  const text = straight(raw);
  const left = text.replace(
    /(?:を|は|の)?(?:取りやめ|や[めん])(?:る|ます)?$|(?:を|の)?中止(?:する|します)?$|^(?:cancel|stop|abort|quit)\s+/iu,
    "",
  );
  return left !== text && namesEnding(left);
}
/** {@link namesEnding} of the words in an address, or of a value that only a script reads. */
export function codeNamesEnding(raw: string): boolean {
  const words = fieldWords(raw);
  return namesEnding(words) || has(endAddressWords, words);
}

/**
 * The words of an address's path, and of its fragment, which is the path of some pages; its
 * query may name another page.
 */
function pathWords({ pathname, hash }: URL): string {
  try {
    return fieldWords(decodeURIComponent(pathname + hash));
  } catch {
    // It is no encoded text: its words are read as they stand.
    return fieldWords(pathname + hash);
  }
}
/** {@link namesEnding} of an address. */
export const leadsToEnding = (address: URL): boolean => codeNamesEnding(pathWords(address));
/** Whether an address names any act beside confirming who the person is. */
export const leadsToAct = (address: URL): boolean =>
  leadsToEnding(address) ||
  acts(plain(pathWords(address))) ||
  has(changeAddressWords, pathWords(address));

/** What a page goes through once more before it acts, or asks in a survey. */
const reviewed =
  /内容|情報|事項|条件|規約|届け|配送|契約|残高|明細|履歴|状況|商品|カート|金額|料金|日程|住所|氏名|名前|メール|アドレス|電話|アンケート|調査|診断|書類/u;
/** What stands before 「の確認」 on a page that confirms who the person is, and nothing else does. */
const confirmedNoun =
  /(?:パスワード|パスコード|暗証(?:番号)?|秘密|ひみつ|こたえ|答え?|回答|質問|合い?言葉|本人(?:様|さま)?)(?:の?(?:ご|再)?入力)?$/u;
const confirmsIt =
  /\s*(?:の|を)\s*(?:ご|再)?確認(?:する|します|画面|ページ|のお願い|をお願い(?:いた|致)?します|が必要です)?$/u;
const confirmsWords = [
  /本人(?:様|さま)?(?:で(?:ある)?こと)?(?:の|を)?ご?(?:確認|認証)(?!書類|資料|証|コード|番号)/u,
  /(?:パスワード|パスコード|暗証番号|合い?言葉)の?ご?(?:再)?確認$/u,
  // English words of a page that asks for a value again before it goes on.
  /\b(?:re-?)?(?:confirm|verify|reaffirm|validate|enter)\b(?:\s+(?:your|the|account|current|login|that))*\s+(?:password|passcode|passphrase|identity|access(?!\s+(?:to|for)\b)|authentication|it(?:'s|\s+is)\s+(?:really\s+)?you|who\s+you\s+are|yourself|(?:secret|security)\s+(?:answer|question))\b/iu,
  /\b(?:password|identity|security|access)\s+(?:confirmation|verification|check)\b|\bre-?authenticat(?:e|ion)\b/iu,
  /^(?:authentication|verification)(?:\s+(?:required|needed))?$/iu,
];
/** An authentication, but of an address, a device, an age or a payment, or by a code. */
const authenticates = /認証(?!\s*(?:コード|番号|キー|アプリ|方式|方法|メール|局))/u;
const authenticatesOther =
  /(?:メール|アドレス|sms|電話(?:番号)?|コード|番号|端末|デバイス|機器|年齢|カード|口座|決済|アプリ(?:ケーション)?|サービス|サイト|3d(?:セキュア)?|法人|資格)\s*の?認証/iu;

function confirmsNoun(text: string, name: string | undefined): boolean {
  const at = text.search(confirmsIt);
  if (at === -1) return false;
  const noun = text.slice(0, at);
  if (name !== undefined && sameName(name).length > 1 && sameName(noun) === sameName(name))
    return true;
  return has(confirmedNoun, noun) && !has(reviewed, noun);
}

/**
 * Whether a heading, or a part of a title, says that the page confirms who the person is: 本人確認,
 * the 確認 of a password, a secret answer or the like, or of the vault field `name` that the page
 * is about, 認証, "Confirm access". The 確認 of anything else, as an order or a refund, is what an
 * act goes through once more. "Enter your password" alone does not say it, as a sign-in says so
 * too.
 */
export function saysConfirming(raw: string, name?: string): boolean {
  const text = straight(raw).replace(/[。.!！]$/u, "");
  if (/^(?:please\s+)?enter\b/iu.test(text)) return false;
  return (
    has(confirmsWords[0]!, text) ||
    confirmsWords.slice(1).some((words) => has(words, text)) ||
    confirmsNoun(text, name) ||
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
/** Words of one clause, which says nothing that already happened, as 「失敗しました」 does. */
const clause = "(?:(?!ました|ません|ています)[^。、()\\s])*?";
/** What a page warns of before anything was wrong: that the account is locked once it is. */
const lockWarning = new RegExp(
  [
    `${clause}(?:間違|誤|失敗|違)${clause}(?:と|ば|場合)(?:(?!ました|ません)[^。()])*?ロック(?:され(?:ます|る)|(?:いた)?します|する|がかか(?:ります|る))`,
    String.raw`\b(?:will|may|can)\s+be\s+(?:temporarily\s+)?locked(?:\s+out)?\s+(?:if|after|when)\b[^.()]*`,
    String.raw`\b(?:if|after|when)\b[^.()]*\b(?:will|may|can)\s+be\s+(?:temporarily\s+)?locked(?:\s+out)?`,
  ].join("|"),
  "giu",
);
const fewLeft = /(?:あと|残り)\s*(?:\d+|[一二三四五])\s*回/u;
/** Whether a sentence says that a value was refused, or that few attempts are left. */
export function saysWrong(raw: string): boolean {
  const said = straight(raw);
  if (has(fewLeft, said)) return true;
  const text = without(withoutSessionEnd(said), lockWarning, conditions, securityReason, onceMore);
  return (
    saysRefused(text) ||
    /\block(?:ed|out)\b|(?<!画面)ロック|見つかりません|入力(?:内容|項目)?を(?:ご|再)?確認(?:して)?(?:くだ|下)さい|\bnot\s+found\b/iu.test(
      text,
    )
  );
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
/** A text as it stands and as a name's words. Someone else, 第三者, is no third password. */
const spellings = (text: string): string[] => {
  const own = text.replaceAll("第三者", " ");
  return [straight(own), fieldWords(own)];
};
/** Which secrets a text names beside a plain password or a secret answer. */
export const secretsNamed = (text: string): string[] =>
  [...secrets].flatMap(([name, words]) =>
    spellings(text).some((said) => has(words, said)) ? [name] : [],
  );
/** Whether a text names a secret other than the password a login types. */
export const namesOtherSecret = (text: string): boolean =>
  secretsNamed(text).length > 0 ||
  namesSecretAnswer(text) ||
  spellings(text).some((said) => has(otherSecretWording, said) || has(newWording, said));

/** A name as two texts of one thing are compared: 「第二パスワード」 is 「第2パスワード」. */
export const sameName = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("第二", "第2")
    .replaceAll(/答え|回答|解答|コタエ/gu, "こたえ")
    .replaceAll("ひみつ", "秘密")
    .replaceAll(/[^\p{L}\p{N}]+/gu, "");
