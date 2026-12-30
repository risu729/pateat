import type { CodeSource } from "./authenticator-choice";
import type { LoginRecipe, LoginRoute } from "./login/route-schema";
import type { LoginObservation, ObservedCandidate } from "./observation";

/**
 * Words, per language, that name a one-time code: Japanese ワンタイムパスワード,
 * ワンタイムコード, 認証コード, 認証番号, 確認コード and 検証コード, also with a space inside;
 * English "one-time" with `code`, `password`, `passcode` or `PIN`, optionally past
 * "security", "verification" or "login", then "verification", "authentication", "sign-in"
 * or "login" with `code`, and `OTP`, as whole words. "Security code" and 「セキュリティ
 * コード」, which a card has too, and "confirmation code", which an order has too, say
 * nothing. A language is added here, never a site.
 */
export const codeWords =
  /ワンタイム\s*(?:パスワード|パスコード|コード)|(?:認証|確認|検証)\s*コード|認証\s*番号|\b(?:one\s*time\s+(?:(?:security|verification|login)\s+)?(?:codes?|passwords?|passcodes?|pins?)|(?:verification|authentication|sign\s*in|log\s*in)\s+codes?|otps?)\b/iu;
/**
 * Words of what else a field may take: an address, a phone or other number, a name, a PIN or a
 * password; and whose lasting code it is, as in お客様認証コード. 認証番号 and "login code" are
 * among them, as a bank or a shop also gives a member one.
 */
const otherFieldWords =
  /メール|アドレス|電話|携帯|番号|アカウント|ユーザ|会員|客様|客さま|顧客|契約者|利用者|企業|会社|代理店|氏名|ログイン名|暗証|(?<!ワンタイム\s?)パス(?:ワード|コード)|\b(?:e\s*mails?|(?:tele)?phone|mobile|user\s*names?|users?|members?|customers?|clients?|company|address|accounts?|(?:user|login)?ids?|numbers?|names?|(?:log|sign)\s*in|(?<!one\s+time\s+(?:(?:security|verification)\s+)?)(?:pins?|passwords?|passcodes?))\b/iu;
/**
 * Whether an input's own texts, its label and its placeholder, name a one-time code as what it
 * takes: one of them does, as 「認証コード」 and "Enter your verification code" do (ADR 0029
 * amendment of 2026-12-25), and none names anything else, as
 * 「認証コードを受け取るメールアドレス」 and "Password or one-time code" do.
 */
export function namesCodeInput(texts: readonly string[]): boolean {
  const spaced = texts.map((text) => text.normalize("NFKC").replaceAll(/[^\p{L}\p{N}]+/gu, " "));
  return (
    spaced.some((text) => codeWords.test(text)) &&
    !spaced.some((text) => otherFieldWords.test(text) || sendWords.test(text))
  );
}
/**
 * The names a page's code gives an input for a one-time code, as `authCode`, `auth_cd`,
 * `verificationCode`, `ninshoCode`, `smsCode`, `otp` and `oneTimePassword`: the name ends with
 * them, so `authCodeMail` is none. "Security code", "confirm password" and "mail code", which
 * may be a postal code, say nothing.
 */
const codeNames =
  /\b(?:(?:auth(?:entication)?|verif(?:y|ication)|confirm(?:ation)?|nin(?:sh|sy)ou?|kakunin|one ?time|sms) ?(?:code|cd)|one ?time ?(?:pass(?:word|code)?|pwd|pin)|otp)(?: (?:input|field|text|txt|value))?$/u;
/** Names of what else a short number may be: a postal or stock code, a search, a date. */
const otherNames =
  /\b(?:stock|meigara|symbol|ticker|zip|postal|postcode|post|yubin|coupon|promo|campaign|voucher|gift|invit(?:e|ation)|referral|booking|reserv(?:e|ation)|search|query|keyword|tel|phone|mobile|fax|birth(?:day|date)?|year|month|day|age|amount|price|qty|quantity|branch|shop|store|item|product|order|member|customer|account|card)\b/u;
/** A `name` or `id` as words: `authCode1` as "auth code". */
const nameWords = (name: string) =>
  name
    .replaceAll(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .toLowerCase()
    .replaceAll(/[^a-z]+/gu, " ")
    .trim();
/**
 * Whether an input's `name` or `id` names a one-time code (ADR 0035 amendment of 2026-12-25).
 * The page's code says it, not its words, so a caller also reads those (`namesOtherValue`).
 */
export const namedAsCode = (names: readonly string[]): boolean =>
  names.some((name) => codeNames.test(nameWords(name)));
/** Whether an input's `name` or `id` names another short number, as `stockCode` does. */
export const namedAsOther = (names: readonly string[]): boolean =>
  !namedAsCode(names) && names.some((name) => otherNames.test(nameWords(name)));

/**
 * Words of a number or code that is no one-time code, whatever stands beside them: a postal,
 * coupon, invitation, booking or stock code, a PIN, a birth date, a password agreed on, a
 * table of random numbers, a name's reading, an amount, or one that a member, a customer, an
 * account, an order or a phone has. A language is added here, never a site.
 */
const otherCodeWords =
  /郵便|〒|クーポン|優待|キャンペーン|プロモ|ギフト|招待|紹介|予約|銘柄|証券\s*コード|検索|暗証|生年月日|合言葉|乱数|マイナンバー|フリガナ|ふりがな|金額|数量|個数|(?:会員|客様|客さま|顧客|契約者?|利用者|口座|支店|店舗?|注文|受付|商品)\s*(?:認証|確認)?\s*(?:番号|コード|ID)|(?:電話|携帯)\s*番号|\b(?:zip|postal|post\s*codes?|coupons?|promo(?:tion(?:al)?)?|vouchers?|gift|invit(?:e|ation)|referral|booking|reservation|search|amounts?|quantity|birth(?:day|date)?|(?:member(?:ship)?|customer|client|account|order|reference|branch|product|item|stock)\s+(?:numbers?|no|ids?|codes?)|(?:(?:tele)?phone|mobile)\s+(?:numbers?|no))\b/iu;
/** A code of a booking, an order or a member, though its words may be a one-time code's too. */
const heldCode =
  /(?:予約|注文|クーポン|招待|会員|客様|客さま|顧客|契約者?|利用者)\s*(?:認証|確認|検証)\s*コード|\b(?:booking|reservation|order|coupon|invitation|member(?:ship)?|customer)\s+(?:confirmation|verification|authentication)\s+codes?\b/iu;
/**
 * Words of how a code came, which name no value to type: 「Eメールの認証コード」, "to your
 * email". It reads a text whose words stand one space apart, as {@link valueWords} makes it.
 */
const cameBy =
  /(?:E ?)?(?:メール|SMS|電話|携帯) ?(?:アドレス|電話)? ?(?:番号)? ?(?:で|に|へ|宛|から|の(?= ?(?:ワンタイム|認証|確認|検証)))|(?:電話|携帯) ?(?=(?:認証|確認|検証) ?(?:番号|コード))|\b(?:by|via|in|from|to|on) (?:(?:your|the|an?|my) )?(?:e ?mails?(?: address)?|inbox|texts?|sms|(?:mobile )?phone(?: number)?|mobile(?: number)?)\b|\b(?:e ?mail|sms|text|phone|mobile) (?=(?:verification|authentication|confirmation|one ?time|codes?)\b)/giu;
/** 番号 or "number" alone, or with its digits: any code is one. */
const plainNumber =
  /(?<=桁)番号|(?<![\p{Script=Han}\p{Script=Katakana}]\s?)番号|\b(?:digit|the)\s+numbers?\b/giu;
const everyCodeWord = new RegExp(codeWords.source, "giu");
/** A sentence, which says something of the page and names a field only by asking to fill it. */
const statement = /[。!?！？]|\.\s*$|(?:ください|下さい|ました|ます|ません)\s*$/u;
const asksToFill = /記入|入力|\b(?:enter|type|input|fill)\b/iu;
/**
 * What a label says it takes, without how a code came: nothing for a sentence that asks for
 * no value, and only whose code it is for one that names a one-time code.
 */
function valueWords(text: string): string {
  const said = text
    .normalize("NFKC")
    .replaceAll(/[^\p{L}\p{N}〒]+/gu, " ")
    .replaceAll(cameBy, " ");
  if (!statement.test(text)) return said;
  return asksToFill.test(said) && !codeWords.test(said) ? said : (heldCode.exec(said)?.[0] ?? "");
}
/**
 * Whether a text that labels an input names a number or code that is no one-time code
 * ({@link otherCodeWords}), as 「郵便番号」, 「クーポンコード」 and "Booking reference" do.
 */
export const namesOtherCode = (text: string): boolean => {
  const said = valueWords(text);
  return otherCodeWords.test(said) || heldCode.test(said);
};
/**
 * Whether a text that labels an input, by itself or by layout, names anything but a one-time
 * code (ADR 0035 amendment of 2026-12-25): another code, or an address, a name or another
 * field, also beside a code's words, as 「認証コードを受け取るメールアドレス」 does. How the
 * code came is not such a value, nor is what a sentence says that names the code.
 */
export const namesOtherValue = (text: string): boolean =>
  namesOtherCode(text) ||
  otherFieldWords.test(
    valueWords(text).replaceAll(everyCodeWord, " ").replaceAll(plainNumber, " "),
  );
/**
 * What a label of a code's input says beside a code's words that names no value: what any code
 * is called, the check it is for, how it is written, that it came, and that it is asked for.
 */
const formatWords =
  /(?:認証|確認|検証|照合|セキュリティ)\s*(?:コード|番号|キー)|パス\s*コード|コード|番号|(?:本人|(?:[二2]\s*段階|多?要素))?\s*(?:確認|認証)|半角|全角|英字|数字|英数字?|文字|記号|\p{N}+\s*(?:桁|けた|ケタ)|桁|以内|以上|以下|ハイフン|スペース|空白|なし|不要|のみ|必須|任意|例|入力欄?|記入|記載|受信|受け?取|送[付信]|お?届け?|お?送り?|ご|ください|下さい|した|して|され|いた|する|ありません|\b(?:security|confirmation|pass|codes?|passcodes?|digits?|numbers?|characters?|letters?|alphanumeric|numeric|only|required|optional|enter|type|input|please|here|sent|received|we|you|your|the|an?|it|this|that|in|of|to|from|for|below|above|with|without|spaces?|hyphens?|eg|e g|x+)\b/giu;
/** What is left of such a label then: digits and particles. */
const nothingElse = /^[\p{N}\s〒のをにでへとがはもまでたて]*$/u;
/**
 * Whether a text that labels an input lets it take a one-time code: it names one, or nothing at
 * all beside its format or how it came, as 「半角数字」, "6 digits" and
 * 「メールでお送りした6桁の数字」 do. An input whose `name` alone says a code
 * ({@link namedAsCode}) takes none beside any other label, whatever that names.
 */
export function allowsCode(text: string): boolean {
  if (codeWords.test(text.normalize("NFKC").replaceAll(/[^\p{L}\p{N}]+/gu, " "))) return true;
  return nothingElse.test(valueWords(text).replaceAll(formatWords, " "));
}

/** A picture's characters, as a CAPTCHA asks for them; "reCAPTCHA" in a footer's notice is none. */
const pictureWords = /画像|\b(?:images?|pictures?)\b/iu;
/** What shows a sent or an app's code, not a picture's: "shown on your token". */
export const onDevice = String.raw`(?!\s+(?:on|in|by)\s+(?:[\w-]+\s+){0,3}?(?:tokens?|devices?|phones?|smartphones?|mobile|tablet|watch|authenticator|apps?|fob|reader|sms|e-?mail|messages?)\b)`;
const pictureCode = new RegExp(
  [
    String.raw`画像[^。\n]{0,20}?(?:コード|番号|認証|文字|数字)|(?:コード|番号|文字|数字)[^。\n]{0,20}?画像`,
    // What a phone or an app shows is a sent code's: 「SMSに表示された数字」.
    String.raw`(?<!(?:SMS|メール|メッセージ|アプリ|電話|携帯|スマートフォン|スマホ|端末|デバイス|機器|認証器|トークン)(?:の?画面)?[にで上]\s*)(?:表示され(?:た|ている)|見え(?:る|ている))\s*(?:文字|英字|英数字|数字|ひらがな)`,
    String.raw`\b(?:codes?|characters?|letters?|digits?|numbers?|text)\b[^.\n]{0,40}?\b(?:images?|pictures?)\b`,
    String.raw`\b(?:images?|pictures?)\b[^.\n]{0,40}?\b(?:codes?|characters?|letters?|digits?|numbers?|text)\b`,
    String.raw`\b(?:characters|letters)\s+(?:(?:that|as)\s+)?(?:you\s+see|(?:are\s+)?(?:shown|displayed))\b${onDevice}`,
    String.raw`\b[ck]aptcha\b|キャプチャ(?:コード|認証|の文字)`,
  ].join("|"),
  "iu",
);
/** Whether a text of a page asks for the code or the characters that a picture shows. */
export const asksForPicture = (text: string): boolean => pictureCode.test(text.normalize("NFKC"));
/**
 * What a site says of its texts and pictures alike, as in the notice
 * 「画像・文字等の無断転載を禁じます」 or the control 「画像と文字のサイズ変更」.
 */
const usageNotice =
  /無断|転載|複製|著作権|禁[じ止]|©|画像(?:・[^。\n]{0,12}?|\s*(?:[、やと]|及び|および|または|又は)\s*)文字|文字(?:・[^。\n]{0,12}?|\s*(?:[、やと]|及び|および|または|又は)\s*)画像|\b(?:copyright|rights|copying|reproduc\w*|images\s+(?:and|or)\s+text|text\s+(?:and|or)\s+images|images,[^.\n]{0,30}?\btext|text,[^.\n]{0,30}?\bimages)\b/iu;
/**
 * Whether a page's text, its blocks on lines of their own, asks for a picture's characters in
 * one sentence, as `asks` reads it. What two blocks say together is not one's, nor is a
 * footer's notice.
 */
export const pageAsksForPicture = (
  text: string,
  asks: (sentence: string) => boolean = asksForPicture,
): boolean =>
  text
    .normalize("NFKC")
    .split(/[\n。.!?]/u)
    .some((sentence) => asks(sentence) && !usageNotice.test(sentence));
/** Whether a text that labels an input, or its `name` or `id`, ties it to a picture. */
export const labelsPicture = (text: string): boolean =>
  asksForPicture(text) || pictureWords.test(text.normalize("NFKC"));
export const namedAsPicture = (names: readonly string[]): boolean =>
  names.some((name) => /[ck]aptcha|\b(?:image|img|picture|gazou?)\b/u.test(nameWords(name)));
/** Words that ask to type it in: 入力; `enter`, `type` or `input`. */
const enterWords = /入力|\b(?:enter|type|input)\b/iu;
/** Words that say it is sent: 送付, 送信, 送り, 送る, 受取, 受け取, 受信 or 通知; and theirs. */
const sendWords =
  /送[付信りる]|受け?取|受信|通知|\b(?:send|sent|sending|receive|get|deliver|delivery)\b/iu;
/**
 * Words that ask to choose: 選択, 選ん, 選び or 選ぶ; `choose`, `select`, `pick`, `where`, or
 * `how` in a question to the person ("How would you like to get …"). A bare `how`, as "How
 * to get your code", explains.
 */
const chooseWords =
  /選[択んびぶ]|\b(?:choose|select|pick|where|how\s+(?:would|do|should|can)\s+(?:you|we))\b/iu;
/** Words that make it another task: changing, setting up, applying for or explaining it. */
export const otherTaskWords =
  /変更|設定|申し?込|発行|停止|解除|案内|について|とは|入力方法|ヘルプ|\b(?:changes?|changing|set\s*up|setup|settings?|manage|enable|disable|preferences|about|learn)\b/iu;

/**
 * What a page's heading asks the person to do with a one-time code (ADR 0029 amendment of
 * 2026-12-24): `enter` it, as 「ワンタイムパスワードの入力」 and "Enter your verification
 * code" do, or choose where it is sent (`destination`), as
 * 「ワンタイムパスワード送付用メールアドレス選択」 and "Choose where to get your
 * verification code" do. Undefined for a text that names no one-time code, only names it,
 * or names another task with it, as 「ワンタイムパスワードの送付先変更」 does.
 */
export function codeHeading(text: string): "enter" | "destination" | undefined {
  const spaced = text.normalize("NFKC").replaceAll(/[^\p{L}\p{N}]+/gu, " ");
  if (!codeWords.test(spaced) || otherTaskWords.test(spaced)) return undefined;
  if (sendWords.test(spaced) && chooseWords.test(spaced)) return "destination";
  return enterWords.test(spaced) ? "enter" : undefined;
}

/** Words of a page or question about a payment, an order or the account, not a sign-in. */
export const otherPurposeWords =
  /振り?込|送金|出金|入金|決済|支払|購入|注文|取引|解約|退会|申し?込|変更|\b(?:transfers?|payments?|pay|purchases?|orders?|withdraw\w*|transactions?|checkout|chang(?:e|ing)|updat(?:e|ing))\b/iu;

/**
 * Whether a page asks where to send a one-time code of a sign-in, as its headings say, and
 * neither they nor its title name a payment, an order or a change to the account (ADR 0092
 * amendment of 2026-12-24). Read by the service, which learns the page's button, and by the
 * extension, before it presses it.
 */
export function asksForCodeDestination(headings: readonly string[], title = ""): boolean {
  return (
    headings.some((heading) => codeHeading(heading) === "destination") &&
    ![title, ...headings].some((text) => otherPurposeWords.test(text.normalize("NFKC")))
  );
}

/** A button's whole text with its punctuation, arrows and spacing gone. */
const label = (text: string) =>
  text
    .normalize("NFKC")
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** 「コードを送信」 and "Send one-time password" without what they send. */
const sendsLabel = String.raw`(?:(?:ワンタイム(?:パスワード|パスコード|コード)|(?:認証|確認|検証)?コード|認証番号)を)?(?:送信|送付|送る|受け取る)(?:する)?|send(?: me)?(?: (?:a|an|the|my))?(?: (?:one time|verification))?(?: (?:code|password|passcode))?`;
const goesOnLabel = new RegExp(
  `^(?:次へ(?:進む)?|次に進む|進む|続ける|続行(?:する)?|next|continue|submit|get(?: (?:a|the|my))? code|${sendsLabel})$`,
  "iu",
);
const declinesLabel = /^(?:いいえ|キャンセル|取消|取り消し|戻る|閉じる|no|cancel|back|close)$/iu;
const agreesLabel = new RegExp(`^(?:はい|ok|yes|continue|${sendsLabel})$`, "iu");

/**
 * Whether a button's whole text only goes on from a page that asks where to send a code, as
 * 「次へ」, "Continue" and "Send code" do: never one that goes back, signs out, cancels or
 * offers another way. A language is added here, never a site.
 */
export const goesOnToCode = (text: string) => goesOnLabel.test(label(text));
/** 「再送信」 and "Resend" as the sending they repeat. */
const againWords = /もう一度|再度|再(?=送)|\bre\s?(?=send\b)|\bagain\b/giu;
const onlySendsLabel = new RegExp(`^(?:${sendsLabel})$`, "iu");
const anyCode = /コード|\bcodes?\b/iu;
/** Words of a code that did not come, or of how to get one: such a control explains. */
const notComing = /受け?取れ|ない|ません|\b(?:didn|don|not|never|no|how|why)\b/iu;
/**
 * Whether a control's text names a one-time code and sending it, as 「認証コードを送信する」,
 * 「SMSで認証コードを受け取る」 and "Resend code" do (ADR 0035 amendment of 2026-12-25).
 * Wider than `goesOnToCode`, which takes whole labels and 「次へ」 alone, as nothing is
 * pressed by it: Pateat only waits for the code beside the person's own press. Never one
 * that asks to type the code in, says it did not come, or changes where it goes.
 */
export function sendsCodeLabel(text: string): boolean {
  const said = label(text)
    .replaceAll(/再送(?![信付るり])/gu, "送信")
    .replaceAll(againWords, "")
    .trim();
  if (otherTaskWords.test(said) || enterWords.test(said) || notComing.test(said)) return false;
  return (
    (codeWords.test(said) && sendWords.test(said)) ||
    (anyCode.test(said) && onlySendsLabel.test(said))
  );
}
/** Words of a code the site is to send, another one or at all: 新しい, 受け取る, "new" or "get". */
const askedCode = /新しい|別の|受け?取|\b(?:new|another|get|receive)\b/iu;
/**
 * Whether such a text asks the site for a code, as 「認証コードを再送する」 and "Send a new
 * verification code" do: 「認証コードを送信する」 may also send the one that was typed in.
 */
export const asksForCodeLabel = (text: string): boolean =>
  sendsCodeLabel(text) && (askedCode.test(label(text)) || label(text).search(againWords) !== -1);
/** Whether a button's whole text agrees to a question, as 「はい」, "OK" and "Send" do. */
export const agreesToSend = (text: string) => agreesLabel.test(label(text));
/** Whether a button's whole text declines a question, as 「いいえ」 and "Cancel" do. */
export const declinesToSend = (text: string) => declinesLabel.test(label(text));

const backWords =
  /戻る|もどる|戻って|キャンセル|取り?消|閉じる|中止|やめる|ログアウト|サインアウト|^(?:いいえ|no)$|\b(?:back|cancel|close|quit|(?:log|sign)\s*(?:out|off))\b/iu;
/**
 * Whether a button's text says that it leaves a page's task, as 「前の画面に戻る」, "Cancel" and
 * "Sign out" do: wider than {@link declinesToSend}, as nothing is pressed by it.
 */
export const goesBackLabel = (text: string) => backWords.test(label(text));

/**
 * Whether an input under a heading that asks to enter a one-time code may be the one it
 * goes in: a text, tel, number or password input that limits no length, or to one
 * character (a code split into digits) or 4 to 10, or a tel input's to more, and whose
 * `autocomplete` names no other value. Wider than `isCodeField` and `judgedCodeInput`, as the heading already says what
 * the page asks for; nothing is filled by it.
 */
export function mayHoldCode(
  input: Pick<ObservedCandidate, "role" | "maxLength" | "autocomplete">,
): boolean {
  const { role, maxLength, autocomplete } = input;
  return (
    ["text", "tel", "number", "password"].includes(role) &&
    // A number input's `maxlength` limits nothing.
    (role === "number" ||
      maxLength === undefined ||
      maxLength === 1 ||
      (maxLength >= 4 && (maxLength <= 10 || role === "tel"))) &&
    (autocomplete === undefined || autocomplete === "off" || autocomplete === "one-time-code")
  );
}

/**
 * Whether a page asks for the one-time code step of a sign-in, as its headings say
 * ({@link codeHeading}): one asks where to send the code, or one asks to enter it on a
 * page with an input it may go in (`hasCodeInput`). Such a page is not signed in, whatever
 * signed-in marker it shows: ゆうちょダイレクト shows its 「ログアウト」 link on both. The
 * title does not count: a single-page app may keep the code page's once signed in.
 */
export function asksForCode(
  headings: readonly string[],
  /** Read only when a heading asks to enter the code. */
  hasCodeInput: () => boolean,
): boolean {
  const asked = new Set(headings.map(codeHeading));
  return asked.has("destination") || (asked.has("enter") && hasCodeInput());
}

/** {@link asksForCode} for a described page, as the service reads the one it judges. */
export function observationAsksForCode(observation: LoginObservation): boolean {
  return asksForCode(observation.headings ?? [], () => observation.candidates.some(mayHoldCode));
}

/**
 * Whether the code a page asks for was sent to the person, as a `sent-code` handler of
 * `recipe` needs (ADR 0092): its words say so, or they name no authenticator app in a recipe
 * that chooses on the page before where its code goes (`code-destination`, amendment of
 * 2026-12-24) or that knows a page whose mailed link comes first (`link`, amendment of
 * 2026-12-25). ゆうちょダイレクト's page asks for the 「ワンタイムパスワード」 and says nothing
 * of the mail, and Beem's asks for the "6-digit code" of an SMS it does not name.
 */
export function codeWasSent(
  recipe: LoginRecipe,
  source: CodeSource | "" | undefined,
  route?: LoginRoute,
): boolean {
  return (
    source === "sent" ||
    (source !== "authenticator" &&
      (choosesCodeDestination(recipe, route) ||
        (recipe.handlers ?? []).some((handler) => handler.kind === "link")))
  );
}
/**
 * Whether the recipe chooses on a page of its own where its code goes, or that it is mailed
 * (`email-code`, amendment of 2026-12-25, which only a login on the `sent` route enters), for
 * {@link codeWasSent}. A button on the page that takes the code itself says nothing of any
 * other page.
 */
export const choosesCodeDestination = (recipe: LoginRecipe, route?: LoginRoute) =>
  (recipe.handlers ?? []).some(
    (handler) =>
      (handler.kind === "code-destination" && !handler.field) ||
      (handler.kind === "email-code" && route === "sent"),
  );
