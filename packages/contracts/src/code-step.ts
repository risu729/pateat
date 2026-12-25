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

/**
 * Whether an input under a heading that asks to enter a one-time code may be the one it
 * goes in: a text, tel, number or password input that limits no length, or to one
 * character (a code split into digits) or 4 to 10, and whose `autocomplete` names no other
 * value. Wider than `isCodeField` and `judgedCodeInput`, as the heading already says what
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
      (maxLength >= 4 && maxLength <= 10)) &&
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
 * `recipe` needs (ADR 0092): its words say so, or, in a recipe that chooses on the page
 * before where its code goes (`code-destination`, amendment of 2026-12-24), they name no
 * authenticator app: ゆうちょダイレクト's page asks for the 「ワンタイムパスワード」 and says
 * nothing of the mail.
 */
export function codeWasSent(
  recipe: LoginRecipe,
  source: CodeSource | "" | undefined,
  route?: LoginRoute,
): boolean {
  return source === "sent" || (source !== "authenticator" && choosesCodeDestination(recipe, route));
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
