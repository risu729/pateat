import type { CodeSource } from "./authenticator-choice";
import type { LoginRecipe } from "./login/route-schema";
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
const codeWords =
  /ワンタイム\s*(?:パスワード|パスコード|コード)|(?:認証|確認|検証)\s*コード|認証\s*番号|\b(?:one\s*time\s+(?:(?:security|verification|login)\s+)?(?:codes?|passwords?|passcodes?|pins?)|(?:verification|authentication|sign\s*in|log\s*in)\s+codes?|otps?)\b/iu;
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
const otherTaskWords =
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
const otherPurposeWords =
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
/** Whether a button's whole text agrees to a question, as 「はい」, "OK" and "Send" do. */
export const agreesToSend = (text: string) => agreesLabel.test(label(text));
/** Whether a button's whole text declines a question, as 「いいえ」 and "Cancel" do. */
export const declinesToSend = (text: string) => declinesLabel.test(label(text));

/** Words of a failure, or of another thing to agree to than sending a code. */
const otherQuestionWords =
  /失敗|エラー|上限|超え|無効|中止|中断|取り?消|削除|ログアウト|サインアウト|ログオフ|登録(?!の|済|され|してい|いただ|メール|アドレス|電話)|\b(?:errors?|fail\w*|unable|limit|invalid|too\s+many|stop\w*|delet\w*|remov\w*|regist(?:er|ration)|(?:log|sign)\s*(?:out|off))\b/iu;
/** Words that make a sentence say a code was not sent, or was sent already. */
const notNowWords =
  /ません|ない|なかっ|しました|されました|ました|\bnot\b|\bcannot\b|n['']t\b|\b(?:was|were|been|have|has|already|again)\b|再度|もう一度/iu;
/** A question that only asks to agree to what the sentences before it say. */
const bareQuestion =
  /^(?:(?:これ|以上|上記)で)?よろしい(?:でしょうか|ですか)$|^(?:is (?:that|this) (?:ok|okay|correct)|ok|okay|continue|proceed|do you want to continue|would you like to continue)$/iu;
/** An email address, masked or not, whatever words it is made of. */
const addressPattern = /[\w.*•●…%+-]+@[\w.*•●…-]+/gu;

/**
 * Whether a dialog's text asks whether to send a one-time code, and nothing else, as
 * 「以下のメールアドレスにワンタイムパスワードをお送りします。よろしいですか？」 does (ADR 0092
 * amendment of 2026-12-24): one of its sentences says the code is sent, now and not
 * already, naming no other task; each question in it is such a sentence or only asks
 * whether that is all right; and nothing in it names a failure, a payment, an order, a
 * change, a deletion or a sign-out. A text it does not know is not one: the person answers.
 */
export function asksToSendCode(text: string): boolean {
  const folded = text.normalize("NFKC").replaceAll(addressPattern, " ");
  if (otherQuestionWords.test(folded) || otherPurposeWords.test(folded)) return false;
  const sentences = [...folded.matchAll(/([^。.?!\n]+)([。.?!\n]|$)/gu)].map(([, words, end]) => {
    const spaced = words!.replaceAll(/[^\p{L}\p{N}'']+/gu, " ").trim();
    const aboutCode = codeWords.test(spaced);
    return {
      asks: end === "?" || /よろしい/u.test(spaced),
      bare: bareQuestion.test(spaced),
      sends: aboutCode && sendWords.test(spaced) && !otherTaskWords.test(spaced),
      notNow: (aboutCode || sendWords.test(spaced)) && notNowWords.test(spaced),
    };
  });
  return (
    sentences.some(({ sends }) => sends) &&
    sentences.some(({ asks }) => asks) &&
    sentences.every(({ asks, bare, sends, notNow }) => !notNow && (!asks || bare || sends))
  );
}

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
export function codeWasSent(recipe: LoginRecipe, source: CodeSource | "" | undefined): boolean {
  return source === "sent" || (source !== "authenticator" && choosesCodeDestination(recipe));
}
/** Whether the recipe chooses on a page of its own where its code goes ({@link codeWasSent}). */
export const choosesCodeDestination = (recipe: LoginRecipe) =>
  (recipe.handlers ?? []).some((handler) => handler.kind === "code-destination");

/**
 * Whether the page does not ask where to send a sign-in's one-time code, or its button or
 * link does not only go on (ADR 0092 amendment of 2026-12-24): checked on the judged page
 * before the service learns a `code-destination` handler. The button's label and its text
 * locator, whichever it has, must both go on ({@link goesOnToCode}), and the page must take
 * no code itself.
 */
export function codeDestinationRefusal(
  page: Pick<LoginObservation, "candidates" | "headings" | "title">,
  button: ObservedCandidate,
): boolean {
  if ((button.role !== "button" && button.role !== "link") || button.overlaid) return true;
  const texts = [
    button.label,
    button.target.by === "text" ? button.target.value : undefined,
  ].filter((text) => text !== undefined);
  return (
    !asksForCodeDestination(page.headings ?? [], page.title) ||
    texts.length === 0 ||
    !texts.every(goesOnToCode) ||
    page.candidates.some((candidate) =>
      ["text", "tel", "number", "password", "email", "select"].includes(candidate.role),
    )
  );
}
