/** Words, per language, for the device or browser the person signs in with. */
const deviceWords =
  /端末|ブラウザ|デバイス|機器|パソコン|\b(?:devices?|browsers?|computers?|pc)\b/iu;
/** Words that have a site know it again, so that it asks for no code there. */
const trustWords =
  /登録|記憶|信頼|保存|覚え|\b(?:trust(?:ed)?|remember(?:ed)?|regist(?:er|ered|ration)|recogni[sz]ed?|saved?)\b/iu;
// Every pattern reads the text `words` left, whose words one space parts.
/** The same with a "not": 登録しない, 信頼しません, 覚えない; "Don't trust", "not remember". */
const declineWords =
  /(?:登録|記憶|信頼|保存) ?を? ?(?:希望 ?)?(?:し ?(?:ない|ません)|いたしません|せず)|覚え(?:ない|ません)|\b(?:don t|dont|do not|not|never) (?:trust|remember|register|recogni[sz]e|save)\b/iu;
/**
 * Words of another choice: the other devices, a change or removal of what is registered, mail
 * and notices, a payment, an address, an account and its terms, another way to sign in.
 */
const otherWords =
  /(?:他|ほか|別)の|以外|解除|削除|変更|停止|ログアウト|メール|メルマガ|通知|支払|決済|カード|口座|住所|届け?先|配送|電話|会員|アカウント|規約|同意|パスキー|生体|指紋|顔|(?<!ワンタイム)パスワード|\b(?:other|all|remove|delete|change|sign ?out|log ?out|e ?mails?|newsletters?|notifications?|pay|payments?|cards?|address|delivery|shipping|phone|account|terms|agree|passkeys?|biometrics?|fingerprint|face|id)\b|(?<!\bone ?time ?)\bpasswords?\b/iu;

/** The words of a text without its punctuation, one space between them. */
const words = (text: string) =>
  text
    .normalize("NFKC")
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** The first line of an option, without its note, as 「登録しない（共用の端末の場合）」 has. */
const answer = (text: string) =>
  words(
    text
      .normalize("NFKC")
      .split("\n")
      .find((line) => line.trim() !== "")
      ?.split(/[(※]/u)[0] ?? "",
  );
/**
 * Which of a choice's two options declines to have the site know this device or browser again,
 * as 「登録しない」 beside 「登録する」 under 「端末（ブラウザ）登録」, or "Don't trust this browser" beside
 * "Trust this browser" (ADR 0092 amendment of 2026-12-25). Each option must say itself whether
 * the device is registered: a bare "No" declines whatever its question asks, as to skip the
 * registration. The caption and the options, without a note after an option, must together name
 * the device, and none of the known words of another choice; one option must decline and the
 * other agree. Undefined for any other choice, which is the person's.
 */
export function trustDeclined(
  caption: string,
  options: readonly [string, string],
): 0 | 1 | undefined {
  const answers = options.map(answer);
  const all = [words(caption), ...answers].join(" ");
  if (!deviceWords.test(all) || otherWords.test(all)) return undefined;
  const [first, second] = answers.map((text) => {
    const declines = declineWords.test(text);
    // What is left of an option that declines must not agree, as 「登録しないと…なので登録する」 does.
    const left = declines ? text.replace(declineWords, " ") : text;
    const agrees = trustWords.test(left) && !/\b(?:not|never|don t)\b/iu.test(left);
    return declines === agrees ? undefined : declines ? "decline" : "agree";
  });
  if (first === "decline" && second === "agree") return 0;
  return first === "agree" && second === "decline" ? 1 : undefined;
}
