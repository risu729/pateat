import { asksForCodeDestination } from "./code-step";
import {
  buttonTexts,
  confirmsSignIn,
  pageTextsOf,
  saysCall,
  sendsCode,
  spaced,
} from "./email-code";
import type { PageTexts } from "./email-code";
import type { LoginObservation, ObservedCandidate } from "./observation";

// The page of a sign-in that takes a one-time code itself and sends it only once its own button
// is pressed (ADR 0092 amendment of 2026-12-25, "a send button beside the code's input"). Read
// by the service, which learns the button, and by the extension, before it presses it. A
// language is added here, never a site.

const jaMail = "(?:e ?|電子)?メール";
const jaCode = "(?:ワンタイム(?:パスワード|パスコード|コード)|(?:認証|確認|検証)?コード|認証番号)";
const enCode =
  "(?:(?:an? |the |my |your |this )?(?:(?:one time|verification|security|login|sign in) )?(?:code|passcode)|(?:an? |the |my |your )?one time password)";
const whole = (parts: readonly string[]) => new RegExp(`^(?:${parts.join("|")})$`, "iu");

/** A button that names what brings the code instead, as 「SMS送信」 and "Text me a code" do. */
const sendsMessage = whole([
  `(?:sms|ショートメッセージ|${jaMail})(?:を|で|にて)?(?:${jaCode}を)?(?:送信|送付|送る)(?:する)?`,
  `${jaCode}(?:送信|送付)(?:する)?`,
  "send(?: me)?(?: an?| the)? (?:sms|text(?: message)?|e ?mail)(?: code)?",
  "text me(?: (?:an? |the |my )?(?:(?:one time|verification|security|login|sign in) )?(?:code|passcode))?",
]);
/**
 * Whether a button's whole text sends a one-time code on a page that takes the code itself,
 * where its own words say that one is sent: also one that only names the message, as SmartEX's
 * 「SMS送信」. Elsewhere such a button may send anything; 「送信」, 「次へ」 and "Submit" may
 * submit the empty input anywhere.
 */
export const sendsCodeHere = (text: string): boolean =>
  sendsCode(text) || sendsMessage.test(spaced(text));
/** Whether a button's text says that it sends a code again, so one was sent before. */
export const sendsCodeAgain = (text: string): boolean =>
  /再送|再度|再発行|もう(?:一|いち|1)(?:度|ど|回)|送り直|\b(?:re ?send|again|(?:send|get|request|text|e ?mail)(?: me)? another|(?:another|new) (?:code|one))\b/iu.test(
    spaced(text),
  );

/** Words of a control that may send a code, another one or to another address or number. */
const aboutSending =
  /コード|番号|ワンタイム|送[信付りるっ]|届|受け?取|受信|発行|アドレス|宛|メッセージ|メール|電話|携帯|スマホ|スマートフォン|sms|\b(?:codes?|passcodes?|passwords?(?= sent)|one time|otps?|pins?|send|sends|sent|sending|re ?send\w*|receiv\w*|deliver\w*|texts?|texting|messages?|e ?mails?|mails?|(?:tele)?phones?|mobiles?|cell|numbers?|address(?:es)?|digits?|calls?)\b/iu;
/** A button that submits the code the input holds, as 「コードを確認」 and "Verify code" do. */
const submitsCode = whole([
  `(?:ok )?(?:${jaCode}を)?(?:入力(?:して)?)?(?:認証|確認|検証|照合|次へ(?:進む)?|進む|ログイン)(?:する)?(?:して(?:次へ(?:進む)?|進む|ログイン(?:する)?))?`,
  `(?:verify|confirm|check|submit|enter|validate)(?: ${enCode})?(?: (?:and|to) (?:continue|sign in|log in))?`,
  // Alone they submit what the page takes: the one that sends the code says so.
  "送信(?:する)?|send",
]);
/** A link that only helps a person who got no code. One that may also send another is none. */
const helpsWithoutCode = whole([
  `(?:${jaCode}|sms|ショートメッセージ|${jaMail})(?:が|を)?(?:届かない|届きません|受け?取れない|受信できない)(?:場合|方|とき|時)?(?:(?:は|の)?(?:こちら|ヘルプ|faq|よくある(?:ご)?質問|対処(?:法|方法)))?`,
  `(?:help|faq|troubleshooting)(?: (?:with|for|about))? ${enCode}`,
]);
const forgetful = "(?:暗証番号|会員番号|お客(?:さま|様)番号)";
/**
 * A link to another page that names a mail, a phone or a number and does nothing with the
 * code, as a site's header or footer has. 「電話番号の変更」 is none, nor 「スマートフォン」 alone,
 * which may be where the code goes.
 */
const namesOtherPage = whole([
  `(?:${jaMail}マガジン)(?:の?(?:ご)?(?:案内|登録))?`,
  `お?電話(?:で|による)の?(?:お?問い?合わ?せ|ご?相談)(?:は?こちら)?`,
  "(?:スマートフォン|スマホ)(?:版|(?:専用)?サイト|(?:専用)?アプリ)(?:サイト)?",
  `${forgetful}(?: ?(?:と|や|または)? ?${forgetful})?を?(?:お?忘れ)の(?:方|場合)(?:は?こちら)?`,
  `(?:${jaCode}|sms認証)(?:について|とは)`,
  "contact (?:us|support) by (?:(?:tele)?phone|e ?mail)",
  "mobile (?:app|site|version)",
  "text size",
  "send (?:us )?feedback",
]);
/**
 * Words of a button or a script's link that may change where a code goes or bring it another
 * way, though it names neither. A footer's link to another page has them too, so there only
 * one that says nothing else counts, as one beside a number does.
 */
const changing = "変更|編集|音声|通話|再取得|再試行";
const enChanging = "change|edit|retry|voice|whatsapp";
const mayChange = new RegExp(`${changing}|\\b(?:${enChanging})\\b`, "iu");
const onlyChanges = whole([`(?:${changing})(?:する)?`, enChanging]);
/**
 * Whether a shown button or link, other than the one that sends the code, leaves the page to
 * the person: its text speaks of a code, of sending one, of an address or a number or of a
 * change, and does not only submit the code or, as a link to another page, only help or name a
 * page known to do nothing with it. Such a control may send another code or change where it
 * goes, in words without end, so what is harmless is listed and never what is not.
 */
export const mayAskElsewhere = (
  text: string,
  { link = false }: { link?: boolean } = {},
): boolean => {
  const folded = spaced(text);
  return (
    sendsCodeAgain(text) ||
    (link ? onlyChanges : mayChange).test(folded) ||
    (aboutSending.test(folded) &&
      !submitsCode.test(folded) &&
      !(link && (helpsWithoutCode.test(folded) || namesOtherPage.test(folded))))
  );
};

/**
 * What a sentence's purpose may be made of when it is only to sign in or to confirm who does.
 * Only a device, a code or a sign-in may be new, and 「利用を開始」 starts something else.
 */
const jaSignInPurpose =
  /ワンタイム(?:パスワード|パスコード|コード)|(?:認証|確認|検証)コード|認証番号|コード|sms|ショートメッセージ|(?:ご?本人(?:さま|様)?|お客(?:さま|様))(?:で(?:ある|ない)こと)?|(?:追加|[2二]段階|[2二]要素)?認証|ご?確認|(?:ログ|サイン)イン|安全(?:性)?|安心|セキュリティ(?:ー)?|不正(?:な)?(?:利用|アクセス|ログイン)?|防止|防ぐ|対策|なりすまし|第三者(?:による|の)|保護|強化|向上|(?:大切な)?(?:お客(?:さま|様)の)?(?:情報|アカウント)(?=[のを]?(?:お?守|保護))|お?守(?:り|る)?|サービス|サイト|端末|環境|アクセス|新しい(?=(?:ご?利用)?(?:端末|環境)|(?:ワンタイム|(?:認証|確認|検証)?コード|認証番号)|(?:ログ|サイン)イン)|異なる|いつもと|期限切れ|ご?利用|続行|続ける|続き|引き続き|手続き?|次(?:へ|の画面)?|進む|受信|受け?取(?:る|り)|入力|送信|step ?\d*|ボタン|押(?:す|し)|完了|(?<!(?:利用|サービス)(?:の?お?手続き?)?[のを]?ご?)開始|行う|行い|いただく|頂く|する|した|し|より|から|この|その|こちら|これ|ため|[のをにへはがでともご]/giu;
/**
 * What the person signs in to, as 「…に」 before ログイン: what the site calls it is no purpose.
 * Another thing named before it, with を, と or や, stays one.
 */
const jaSignInTo = /[^をとや]*(?:に|への?)(?=(?:ログ|サイン)イン)/u;
/** The words that only say how, and the name of what the person goes on to use. */
const jaUse =
  /^(?:より|安全に|安心して|引き続き)*(.+?)を(?:ご)?利用(?:いただく|頂く|する|になる|になられる)?$/u;
/** A destination before には, which then says where and no purpose. */
const jaPlace =
  /(?:番号|アドレス|メール|電話|携帯|端末|スマートフォン|宛先|先|画面|ページ|欄|下記|以下|上記|こちら|メッセージ|sms|場合|方)$/iu;
/** What ends the words that say a purpose. */
const jaPurpose =
  /ため(?!し)|(に)は|際(?:に|は)|にあたり|に当たり|前に|(?<![利専使])用の(?=ワンタイム|(?:認証|確認|検証)?コード|認証番号)/gu;
/** Verbs and what they act on, as English purposes that only sign in or confirm who does name them. */
const enSignInPurpose = new Set(
  "sign signing log logging login in into continue continuing proceed proceeding go on finish finishing complete completing verify verifying verification confirm confirming confirmation authenticate authenticating authentication identity identify it s ve re ll its is that this the a an you your yourself we us me my our be sure make making protect protecting secure securing security keep keeping safe help access accessing account use using enter entering type typing receive receiving get getting send sending have take can will few minutes arrive prevent preventing fraud unauthorized device code codes one time password passcode sms text message and or with by from via below here button press pressing click clicking tap really now next step".split(
    " ",
  ),
);
const enPurpose = /\b(to|before|so (?:that )?(?:you|we) (?:can|may)|for(?= \w+ing\b))\s+/giu;
/** What may be new when signing in, which a password is not. */
const enNew =
  /\bnew (?=(?:device|code|one[ -]time|sign(?:ing)?[ -]?in|log(?:ging)?[ -]?in)\b(?! password))/giu;
/** What follows a "to" that says where something goes, or applies, and no purpose. */
const enPlace =
  /^(?:(?:text )?messages\b|(?:the|an?|your|you|my|our|this|that|it|us|me|e-?mail|phone|mobile|sms)\b|[^a-z])/iu;
/** What a sentence says after its purpose, where no comma parts the two, or its next purpose. */
const enRest =
  /\b(?:please|enter|type|press|click|tap|(?:we|you)(?:'ll| will| need| must| can| should| are|'re|'ve)|we (?:just )?sen[dt]|to|before)\b.*$/iu;
/** Whatever the site calls itself is no purpose, as in "Log in to Example" or its host name. */
const enSignInTo =
  /\b((?:[Ss]ign|[Ll]og)(?:g?ing)? ?[Ii]n) ?(?:in)?to (?=\p{Lu}|[a-z\d-]+(?:\.[a-z\d-]+)+)(?:[a-z\d-]+(?:\.[a-z\d-]+)+)?/gu;

/** Whether a line's words go on in the next one: it ends with a word that needs more. */
const goesOn = (line: string) =>
  /[のをにへはがでと、]$|\b(?:to|your|the|an?|for|of|and|or|can|before|my|our)$/iu.test(line);

/** The parts a name may be of a title, as its words and what separators part. */
const partsOf = (text: string) =>
  text
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((part) => part !== "");
/** Whether one of the page's own names is `name`, or holds it as whole parts of its own. */
const isNamed = (name: string, names: readonly string[]) => {
  const wanted = partsOf(name).join("").toLowerCase();
  return names.some((text) => {
    const parts = partsOf(text.toLowerCase());
    return parts.some((_, from) =>
      parts.some((_part, to) => to >= from && parts.slice(from, to + 1).join("") === wanted),
    );
  });
};

function otherPurposeIn(sentence: string, names: readonly string[]): boolean {
  const japanese = sentence.replaceAll(/[\s「」『』（）()【】・]+/gu, "");
  let from = 0;
  for (const purpose of japanese.matchAll(jaPurpose)) {
    const [phrase] = japanese.slice(from, purpose.index).split(/[、,]/u).slice(-1);
    from = purpose.index + purpose[0].length;
    if (purpose[1] && jaPlace.test(phrase!)) continue;
    const used = jaUse.exec(phrase!)?.[1];
    if (used !== undefined && isNamed(used, names)) continue;
    if (/\p{L}/u.test(phrase!.replace(jaSignInTo, "").replaceAll(jaSignInPurpose, ""))) return true;
  }
  const english = sentence.replaceAll("\u2019", "'").replaceAll(enSignInTo, "$1 | ");
  for (const lead of english.matchAll(enPurpose)) {
    const [phrase] = english.slice(lead.index + lead[0].length).split(/[.,:;|]/u);
    if (/^to$/iu.test(lead[1]!) && enPlace.test(phrase!)) continue;
    const rest = phrase!.search(enRest);
    const purpose = rest === -1 ? phrase! : phrase!.slice(0, rest);
    const words =
      purpose
        .replaceAll(enNew, " ")
        .toLowerCase()
        .match(/\p{L}+/gu) ?? [];
    if (words.some((word) => !enSignInPurpose.has(word))) return true;
  }
  return false;
}
/**
 * Whether a line of a page says what the code or the step is for, and that is anything else
 * than signing in or confirming who does, as 「カード番号を表示するには」 and "To view your card
 * number" do. What a page may do with a code has no end, so what signing in is made of is
 * listed. A sentence may go on in the next line. 「…をご利用いただくには」 only signs in where
 * `names`, the page's title and the name its site gives itself, hold what is used.
 */
export const statesOtherPurpose = (
  lines: readonly string[],
  names: readonly string[] = [],
): boolean =>
  lines
    .flatMap((line, at) => {
      const text = line.normalize("NFKC").trim();
      const next = lines[at + 1]?.normalize("NFKC").trim();
      return next !== undefined && goesOn(text) ? [text, `${text} ${next}`] : [text];
    })
    .some((text) =>
      // A dot inside a host name ends no sentence.
      text.split(/[。?!※]|\.(?![a-z\d])/iu).some((sentence) => otherPurposeIn(sentence, names)),
    );

/**
 * Whether the judged page's `button` does not send the code its only field `code` takes:
 * checked before the service learns a `code-destination` handler with a field. No other
 * candidate takes a value or is ticked, no text says that a code was sent, that a call tells it
 * or that the page does something else than confirm the sign-in, no heading asks where the code
 * goes, this button sends a code ({@link sendsCodeHere}), and no other button or link may send
 * one or change where it goes ({@link mayAskElsewhere}). The description holds only a few of
 * the page's texts and controls, so the sentence that says where the code goes is the
 * extension's to find before it presses.
 */
export function ownCodeDestinationRefusal(
  page: Pick<LoginObservation, "candidates" | "headings" | "title" | "nearButtons" | "nearCode">,
  button: ObservedCandidate,
  code: ObservedCandidate,
): boolean {
  const actions = page.candidates.filter(({ role }) => role === "button" || role === "link");
  const own = buttonTexts(button);
  const texts: PageTexts = {
    ...pageTextsOf(page),
    near: [
      ...(page.nearButtons ?? []),
      ...(page.nearCode ?? []),
      ...[code.label, code.placeholder, code.description].filter((text) => text !== undefined),
    ],
  };
  return (
    button.role !== "button" ||
    button.overlaid === true ||
    button.transparent === true ||
    own.length === 0 ||
    !own.every(sendsCodeHere) ||
    actions.some(
      (candidate) =>
        candidate !== button &&
        buttonTexts(candidate).some((text) =>
          mayAskElsewhere(text, { link: candidate.role === "link" }),
        ),
    ) ||
    page.candidates.some((candidate) => candidate !== code && !actions.includes(candidate)) ||
    asksForCodeDestination(page.headings ?? [], page.title) ||
    !confirmsSignIn(texts) ||
    saysCall(texts) ||
    statesOtherPurpose(
      [texts.title ?? "", ...(texts.headings ?? []), ...texts.near],
      [texts.title ?? ""],
    )
  );
}
