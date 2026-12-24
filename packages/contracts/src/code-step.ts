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
