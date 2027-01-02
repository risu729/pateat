// The words of a page that gives back access to an account whose password is lost. Such a page
// often shows the sign-in form's own username input and button, so only its words tell the two
// apart (#2668). A language is added here, never a site.

const its = String.raw`(?:(?:your|my|the|an?)\s+)?(?:[\w-]+\s+)?`;
/**
 * Words, per language, that name resetting, recovering or having forgotten a password or an
 * account: "Reset your password", "Forgotten your password?", "Account recovery",
 * 「パスワードの再設定」, 「パスワードをお忘れの方」.
 */
const resetWords = new RegExp(
  [
    String.raw`\b(?:reset(?:ting)?|recover(?:ing)?|restor(?:e|ing)|forg[eo]t(?:ten)?|lost)\s+${its}(?:passwords?|passcode|account|user\s?names?|user\s?id|login\s?id)\b`,
    String.raw`\b(?:passwords?|account)\s+(?:reset|recovery|reminder|assistance)\b`,
    "パスワード.{0,6}(?:再設定|再発行|初期化|リセット|忘れ|紛失)",
    "(?:アカウント|ID|ユーザー名).{0,4}(?:復旧|回復|復元|忘れ|再通知)",
  ].join("|"),
  "iu",
);
/** Names a sign-in, but for what a password or an ID is called, as in 「ログインパスワードの再設定」. */
const signInWords =
  /\b(?:sign|log)(?:ning|ging)?[ -]?(?:in|on)\b(?!\s+(?:password|id)s?\b)|(?:ログイン|ログオン|サインイン)(?!用?の?(?:パスワード|ID))/iu;
const separators = /[|–—·•:›»]|\s-\s/u;

const folded = (text: string) => text.normalize("NFKC").replaceAll(/\s+/gu, " ").trim();
const resets = (text: string) => resetWords.test(text) && !signInWords.test(text);

/**
 * Whether a page's title and headings say that it resets a password or recovers an account
 * rather than signs in: a part of the title says so without naming a sign-in, or a heading does
 * while neither the title nor another heading names one. So a sign-in page titled "Log in" whose
 * box below the form is headed "Forgot your password?" is none.
 */
export function namesPasswordReset(
  title: string | undefined,
  headings: readonly string[] = [],
): boolean {
  const whole = folded(title ?? "");
  if (whole.split(separators).some(resets)) return true;
  const heads = headings.map(folded);
  return heads.some(resets) && ![whole, ...heads].some((text) => signInWords.test(text));
}
