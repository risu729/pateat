// Whether a dialog asks only whether to stay signed in on this browser (ADR 0092 amendment of
// 2026-12-25). Every sentence of it must be one of those below, matched whole: what a dialog
// may ask besides has no end, so a list of refused words would always miss one, and known words
// alone combine into other questions. A language is added here, never a site.

const signIn = "(?:ログイン|サインイン)";
const device = "(?:端末|ブラウザー?|デバイス|パソコン|コンピューター?|pc)";
const here = `(?:この|お使いの|ご利用の|ご利用中の)?${device}`;
const time = "(?:最大|約)?\\d{1,3}(?:日|時間|週間|[かヶケ]月)(?:間)?";
/** Staying signed in, without what is done about it. */
const state = `${signIn}(?:したまま|のまま|状態)`;
const keeps = "(?:保持|維持|保存|継続)";
const from = "(?:次回(?:から|以降)?(?:は)?)?";
const stays = `${from}(?:${here}(?:で|に)(?:は)?)?(?:${time})?(?:${state}(?:に(?:する|しておく)?|(?:を)?${keeps}(?:する)?)|自動(?:的に)?${signIn}(?:する)?)`;
const asks = `(?:${state}(?:にし|を${keeps}し)|自動(?:的に)?${signIn}し)ますか`;

const enDevice = "(?:computer|device|browser)";
const enFor = "(?: for (?:up to )?\\d{1,3} (?:hours?|days?|weeks?|months?))?";
const enOn = `(?: on (?:this|my) ${enDevice})?`;
const enStays = `(?:(?:keep me|stay|remain) (?:logged|signed) ?in|remember me)${enOn}${enFor}`;

/** The whole label of the box, so that ticked means staying signed in and unticked does not. */
const labelPattern = new RegExp(`^(?:${stays}|${enStays})$`, "iu");
const unticks = "チェックを(?:外して|はずして|入れないで|付けないで|つけないで)(?:ください|下さい)";
/** What such a dialog says, each sentence whole. */
const sentencePattern = new RegExp(
  `^(?:${[
    stays,
    asks,
    `(?:${stays})?(?:の)?(?:設定)?(?:の)?(?:ご)?確認`,
    // How long it lasts, and what the box does.
    `(?:${here}(?:で|では|に))?(?:${time})?${signIn}状態が(?:${time})?${keeps}(?:され|し)ます`,
    `(?:チェックを(?:入れる|付ける|つける)と)?${from}${signIn}を省略(?:でき|し)ます`,
    `(?:共用|共有|公共)の${device}(?:を(?:お使い|ご?利用|使用)の場合|で|では|の場合)(?:は)?${unticks}`,
    enStays,
    `(?:do you want|would you like) to (?:stay|remain) (?:logged|signed) ?in${enOn}${enFor}`,
    `confirm(?:ation)?(?: ${enStays})?`,
    `you(?: will|'ll) (?:stay|remain) (?:logged|signed) ?in${enFor}(?: (?:on|in) (?:this ${enDevice}|the ${enDevice} you are using))?`,
    `do not (?:select|check|tick) this(?: box)? (?:if you are using|on) a (?:shared|public) ${enDevice}`,
  ].join("|")})$`,
  "iu",
);

/** `text` in one line without marks, and without the spaces that only part Japanese text. */
const joined = (text: string) =>
  text
    .replaceAll(/[^\p{L}\p{N}\p{S}']+/gu, " ")
    .replaceAll(/(?<=[^ -~]) | (?=[^ -~])/gu, "")
    .trim();
const folded = (text: string) => text.normalize("NFKC").replaceAll("\u2019", "'");

/** Whether a checkbox's whole label is staying signed in, as 「ログインしたままにする」 is. */
export const namesStayingSignedIn = (label: string): boolean =>
  labelPattern.test(joined(folded(label)));

/**
 * Whether a dialog's text, without its buttons, is made of the sentences above alone and names
 * staying signed in, as 国立国会図書館サーチ's 「「ログインしたままにする」設定の確認」 does. Any
 * other text is the person's to answer.
 */
export function asksOnlyToStaySignedIn(text: string): boolean {
  const sentences = folded(text)
    .split(/[\n。.!?※]/u)
    .map(joined)
    .filter((sentence) => sentence !== "");
  return (
    sentences.some((sentence) => sentencePattern.test(sentence) && namesStay.test(sentence)) &&
    sentences.every((sentence) => sentencePattern.test(sentence))
  );
}
const namesStay =
  /(?:ログイン|サインイン)(?:したまま|のまま|状態|しますか)|自動(?:的に)?(?:ログイン|サインイン)|(?:logged|signed) ?in|remember me/iu;

/**
 * Whether a button's whole text only closes a dialog, as 「閉じる」, "Cancel" and "×" do. Never
 * 「いいえ」 or "No": beside those the other button says yes to the question.
 */
export const onlyCloses = (text: string): boolean =>
  /^(?:[×✕✖] ?)?(?:閉じる|キャンセル|取消|取り消し|戻る|close|cancel|back)$|^[×✕✖]$/iu.test(
    folded(text).trim(),
  );
/** Whether a link's whole text only names a page of help. */
export const onlyHelps = (text: string): boolean =>
  /^(?:(?:ログイン(?:機能)?(?:の)? ?)?ヘルプ(?:ページ)?(?:へのリンク)?|(?:login function )?(?:link to )?help(?: page)?)$/iu.test(
    folded(text).trim(),
  );
/**
 * Whether a button's whole text is signing in, as 「ログイン」 is: 「はい」, "OK", "Confirm" or
 * "Next" beside the question would agree to it.
 */
export const onlySignsIn = (text: string): boolean =>
  /^(?:(?:ログイン|サインイン)(?:する)?|(?:log|sign) ?in)$/iu.test(folded(text).trim());
