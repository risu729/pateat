import { headingNamesPasskey } from "@pateat/contracts";
import { inContent, wholeText } from "./birth-date-parts";
import { onlyLeaves, straight } from "./birth-date-words";
import { asksBeside, labelsOf, ownerOf, shownButtons, shownFields } from "./form-ask";
import { identityContent, identityHindrance, identityWords, wordsMiss } from "./identity-page";
import { saysConfirming } from "./identity-words";
import { presenceMiss } from "./presence";
import { queryAll, readingPage } from "./shadow";
import { overlaid } from "./sign-in-layer";
import { disabledControl } from "./target-state";
import { visible } from "./targets";

// A page after the login that only confirms who the person is by their passkey, once its one
// button is pressed (ADR 0035 amendment of 2026-12-31 on passkey pages; owner, 2026-12-31 13:16
// UTC: the press and the passkey's answer are Pateat's). It is read as the page that asks for a
// password or a secret answer is (`identity-page.ts`), but it asks for nothing to type, so it has
// to name a passkey. How it was reached is the tab's record (`login/page-reach.ts`).

/** A button that offers another way than the passkey, or shows which there are. */
const otherWay =
  /^(?:(?:see|show|view|more|other|all)\s+(?:(?:more|other|all|sign-?in|verification)\s+)*(?:options?|ways?|methods?)|(?:try|use|choose|verify|confirm)\s+(?:it\s+)?(?:(?:in|with|using)\s+)?(?:another|a\s+different|other)\s+(?:way|method|option)s?|use\s+(?:(?:a|your|my)\s+)?password(?:\s+instead)?|(?:他|別|ほか)の(?:本人)?(?:確認|認証)?(?:の)?(?:方法|手段|オプション)(?:を(?:選ぶ|選択(?:する)?|試す|使う|使用(?:する)?|表示(?:する)?|見る)|で(?:本人)?(?:確認|認証)(?:する)?)?|パスワードで(?:本人)?(?:確認|認証)(?:する)?)$/iu;
/** A button that leads back to a page of the site, which may be named. */
const leadsBack = /^(?:go\s+back|(?:go\s+)?back\s+to\s+.{1,40}|[^。]{1,20}(?:へ|に)戻る)$/iu;
const leaves = (raw: string): boolean =>
  onlyLeaves(raw) || otherWay.test(straight(raw)) || leadsBack.test(straight(raw));

/**
 * The passkey in a button's text, with the words that say it is what is used, and what may stand
 * beside it, or alone: that the person is confirmed, or that the page goes on. Any other verb, as
 * in "Sign with passkey" or 「パスキーで送信する」, acts. 「送信」 alone may send a code, as
 * nothing here is typed to be sent.
 */
const byPasskey =
  /\s*\b(?:(?:with|using|by|via)\s+)?(?:(?:a|your|my|the)\s+)?pass\s?key\b|パスキー(?:で|を(?:使って|使用して|利用して))?/iu;
const asksOnly =
  /^(?:verify(?:\s+(?:now|(?:your\s+)?identity|(?:that\s+)?it'?s\s+(?:really\s+)?(?:you|me)|me))?|confirm(?:\s+(?:your\s+)?identity)?|authenticate|continue|next|proceed|ok|(?:本人)?(?:確認|認証)(?:する)?|再認証(?:する)?|確認して続ける|続ける|続行(?:する)?|次へ(?:進む)?|進む)$/iu;
const usesIt =
  /^(?:use|sign\s?in|log\s?in|ログイン(?:する)?|サインイン(?:する)?|を?(?:使う|使用(?:する)?|利用(?:する)?))$/iu;
function asksForPasskey(raw: string): boolean {
  const text = straight(raw);
  const rest = text.replace(byPasskey, "").trim();
  return asksOnly.test(rest) || (rest !== text && (rest === "" || usesIt.test(rest)));
}
/** What such a button says somewhere: any other is not read further, as a page may have many. */
const mayAsk =
  /verify|confirm|authenticat|continue|next|proceed|ok|pass\s?key|パスキー|確認|認証|続|次へ|進む/iu;

/**
 * Another way to confirm the person, which the button may start, as by sending a code. "Question
 * mark" is only the name of a help icon.
 */
const anotherMethod =
  /\b(?:codes?|otp|sms|texts?|messages?|push|e-?mails?|calls?|cards?|notifications?|one[\s-]?time|links?|photos?|questions?(?![\s-]?marks?\b)|will\s+be\s+sent)\b|コード|番号を(?:お|ご)?送|送信され|(?:認証|確認|暗証)番号|メール|メッセージ|sms|電話|カード|通知|ワンタイム|リンク|撮影|質問/iu;
const passkeyWords = /\bpass\s?keys?\b|パスキー/iu;
/** A passkey that is only one of the ways, so that the button may start another. */
const amongOthers =
  /\b(?:also|too|instead|as\s+well|or|either|alternatively|if\s+you\s+(?:have|prefer))\b|パスキー(?:で)?も|パスキー[^。]{0,8}(?:こともでき|場合)|(?:か|または|又は|もしくは|あるいは)[、\s]*パスキー|パスキー[^。]{0,6}(?:または|又は|もしくは|あるいは)/iu;
/** A sentence that says the passkey is what is used, where no heading or button names it. */
const usesPasskey =
  /\b(?:with|using|use|for|by)\s+(?:(?:a|your|my|the)\s+)?pass\s?key\b|パスキー(?:で|による|を(?:ご)?(?:使|利用|用い)|認証)/iu;
/** What says that the page offers to make or to begin using a passkey. */
const offersOne =
  /\b(?:get\s+(?:a|your)\s+(?:new\s+)?pass\s?key|generat(?:e|es|ed|ing)|will\s+be\s+(?:stored|saved)|(?:store|save|keep)\s+(?:a|your|the)|start(?:s|ing)?\s+using|instead\s+of\s+(?:a\s+|your\s+)?passwords?|no\s+longer\s+need|more\s+secure|goodbye|recommend\w*)\b|^\W*protect\s+your\s+account|使い始め|(?:始|はじ)めましょう|ご案内|おすすめ|お勧め|(?:使|利用)[^。]{0,4}ようにな|対応しました|保存(?:し|され)ます/iu;
/**
 * What says only which passkey is used, or that this comes first: "saved" and "get started" name
 * another purpose elsewhere.
 */
const plainly =
  /\s+(?:that\s+(?:is|you)\s+)?(?:saved|stored)\s+(?:on|in)\s+(?:this|your)\s+(?:device|phone|computer|browser)\b|\bto\s+get\s+started,?\s*|(?:(?:この|お使いの)?(?:端末|デバイス|ブラウザ(?:ー)?)に)?保存(?:されて(?:いる|います)|済みの?|した)/giu;
/** A link that declines what the page offers, so that the page is no check of who the person is. */
const declines =
  /^(?:not\s+(?:right\s+)?now|(?:maybe|ask\s+me|(?:i'll\s+)?do\s+(?:it|this))\s+later|later|skip(?:\s+.{1,20})?|no,?\s+(?:thanks?|thank\s+you)|dismiss|(?:remind\s+me|don't\s+ask)\b.{0,20}|continue\s+without\b.{0,20}|(?:(?:また)?(?:あと|後)(?:で|に)|また今度|スキップ|利用しない|今は.{1,10}|今回は.{1,10})(?:する|設定(?:する)?)?|パスキーを(?:使わ|利用し|設定し)(?:ない|ず).{0,10})$/iu;

/** What the page tells of the time that is left, as it counts down. */
const timeLeft =
  /\b(?:minutes?|mins?|seconds?|secs?)\b.*\b(?:remain(?:s|ing)?|left)\b|\b(?:expires?|remaining|left)\b.*(?:\b(?:minutes?|mins?|seconds?|secs?)\b|\p{Nd}+:\p{Nd}{2})|(?:残り(?:時間)?|有効期限|制限時間)[^。]{0,8}\p{Nd}+\s*[分秒:]|\p{Nd}+\s*秒[^。]{0,6}(?:以内|残)/iu;

/** Such a page: its one button, and what it says, by which one reading is told from the next. */
export interface PasskeyPage {
  button: HTMLElement;
  /** Without its digits, as a time that counts down changes nothing of it. */
  said: string;
}

/**
 * Whether the page asks for a passkey and nothing else: its `names`, as headings, the title and
 * the button, or a sentence of the `body` say that one is used, none is made, changed, offered or
 * said to have failed, and no other way is named that the button may start.
 */
const asksByPasskey = (names: string[], body: string[]): boolean => {
  const texts = [...names, ...body].map(straight);
  return (
    headingNamesPasskey(texts) &&
    (names.some((text) => passkeyWords.test(text)) ||
      body.some((text) => usesPasskey.test(straight(text)))) &&
    !texts.some(
      (text) =>
        anotherMethod.test(text) ||
        (passkeyWords.test(text) && (amongOthers.test(text) || offersOne.test(text))),
    )
  );
};
/** The parts of a title up to the page's own name: what follows it is the site's. */
const pageTitles = (titles: string[]): string[] =>
  titles.slice(0, titles.findIndex((part) => saysConfirming(part)) + 1 || titles.length);

/**
 * The page that only confirms who the person is by their passkey, or undefined: a page in no
 * dialog that asks for nothing else, whose heading or title says that it confirms the person,
 * that names a passkey ({@link asksByPasskey}), and has one button that can be pressed and only
 * asks for it. Everything else that keeps a page with a field from being one counts here too
 * (`wordsMiss`, `identityHindrance`).
 */
export function passkeyPage(document: Document): PasskeyPage | undefined {
  return readingPage(() => {
    const shown = shownButtons(document, mayAsk);
    const [asking, ...more] = shown.flatMap((button) => {
      const names = labelsOf(button);
      const content = names.length && names.every(asksForPasskey) && identityContent(button);
      return content ? [{ button, content }] : [];
    });
    if (!asking || more.length) return undefined;
    const { button, content } = asking;
    if (
      shownButtons(document).some(
        (other) =>
          other !== button &&
          inContent(content, other) &&
          !(labelsOf(other).length && labelsOf(other).every(leaves)),
      ) ||
      queryAll<HTMLElement>(content.root, "a").some(
        (link) =>
          inContent(content, link) && declines.test(straight(link.textContent)) && visible(link),
      ) ||
      disabledControl(button) ||
      presenceMiss(button) !== undefined ||
      overlaid(button)
    )
      return undefined;
    const fields = shownFields(document);
    if (fields.some((field) => inContent(content, field)) || asksBeside(fields, [], content))
      return undefined;
    const form = ownerOf(button) as HTMLFormElement | null;
    const read = identityWords(button, form, content);
    const words = read && { ...read, body: read.body.map((text) => text.replaceAll(plainly, "")) };
    if (
      !words ||
      !asksByPasskey(
        [...words.heads, ...pageTitles(words.titles), ...labelsOf(button)],
        words.body,
      ) ||
      wordsMiss(words, form, button) !== undefined ||
      identityHindrance(content, content.root, [], (text) => timeLeft.test(text)) !== undefined
    )
      return undefined;
    return { button, said: wholeText(content).replaceAll(/\p{Nd}+/gu, "#") };
  });
}
