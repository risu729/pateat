// The words of a page that gives back access to an account whose password is lost. Such a page
// often shows the sign-in form's own username input and button, so only its words tell the two
// apart (#2668). A language is added here, never a site.

const its = String.raw`(?:(?:your|my|the|an?)\s+)?(?:[\w-]+\s+)?`;
const lost = String.raw`(?:(?:log[ -]?in|sign[ -]?in|user|member|customer|account)\s?)?(?:passwords?|passcode|pin|accounts?|names?|ids?|log[ -]?in|e-?mail(?:\s+address)?|details|credentials)`;
/**
 * Words, per language, that name resetting, recovering or having forgotten a password or an
 * account: "Reset your password", "Forgotten your password?", "Forgot ID/Password", "Account
 * recovery", 「パスワードの再設定」, 「パスワードをお忘れの方」.
 */
const resetWords = new RegExp(
  [
    String.raw`\b(?:reset(?:ting)?|recover(?:ing)?|restor(?:e|ing)|retriev(?:e|ing)|forg[eo]t(?:ten)?|lost)\s+${its}${lost}\b`,
    String.raw`\bfind\s+your\s+(?:account|e-?mail(?:\s+address)?)\s*(?:$|[^\s\w'\u2019])`,
    String.raw`\b(?:passwords?|account)\s+(?:reset|recovery|retrieval|reminder|assistance)\b`,
    "(?:パスワード|暗証番号).{0,6}(?:再設定|再発行|再登録|再通知|初期化|リセット|忘れ|紛失)",
    "(?:アカウント|(?<![A-Za-z])ID|ユーザー名).{0,4}(?:復旧|回復|復元|忘れ|再通知)",
  ].join("|"),
  "iu",
);
/** Of these, what a box below a sign-in form is headed as well. */
const forgotWords = /\b(?:forg[eo]t(?:ten)?|lost)\b|忘れ|紛失/iu;
const signInWords =
  /\b(?:sign(?:ing)?|log(?:ging)?)[ -]?(?:in(?:to)?|on)\b|ログイン|ログオン|サインイン/iu;
/**
 * What a page that resets a password says of signing in: that it does not work, the way back to
 * it, what the reset is for, and what a password or an ID is called, as in
 * 「ログインパスワードの再設定」.
 */
const aboutSignIn = new RegExp(
  [
    String.raw`\b(?:can['\u2019]?t|cannot|can not|unable to|not able to|couldn['\u2019]?t|(?:trouble|problems?|issues?|help)(?: with)?)\s+(?:sign|log)(?:ning|ing|ging)?[ -]?(?:in(?:to)?|on)\b`,
    String.raw`\b(?:back|return|go back)\s+to\s+(?:the\s+)?(?:sign|log)(?:ing|ging)?[ -]?(?:in|on)\b`,
    "(?:ログイン|サインイン)(?:が|に)?(?:(?:でき|出来)(?:ない|ません)|(?:で)?お?困り)|(?:ログイン|サインイン)(?:画面|ページ)?(?:に|へ)(?:戻る|もどる)",
  ].join("|"),
  "giu",
);
const forSignIn = new RegExp(
  [
    String.raw`\b(?:to|and|then)\s+(?:sign|log)[ -]?(?:in(?:to)?|on)\b`,
    String.raw`\b(?:sign|log)[ -]?(?:in|on)(?=\s+(?:passwords?|ids?|details|credentials)\b)`,
    String.raw`(?<=\b(?:forgot|forgotten|reset|recover)\s(?:(?:your|my)\s)?)(?:sign|log)[ -]?in\b`,
    "(?:ログイン|ログオン|サインイン)(?=用?の?(?:パスワード|ID))",
  ].join("|"),
  "giu",
);
const separators = /[|–—·•:›»]|\s-\s/u;

const folded = (text: string) => text.normalize("NFKC").replaceAll(/\s+/gu, " ").trim();
const resets = (text: string) =>
  resetWords.test(text) &&
  !signInWords.test(text.replaceAll(aboutSignIn, " ").replaceAll(forSignIn, " "));
const onlyForgot = (text: string) =>
  forgotWords.test(text) && !resetWords.test(text.replaceAll(new RegExp(forgotWords, "giu"), " "));
const signsIn = (text: string) => signInWords.test(text.replaceAll(aboutSignIn, " "));

/**
 * Whether a page's title and headings say that it resets a password or recovers an account
 * rather than signs in: a part of the title says so without naming a sign-in, or a heading does
 * while no other heading names one. The title alone may name one then, as Google's "Account
 * recovery" is titled "Sign in - Google Accounts", but not together with one of the `buttons`.
 * A heading that only speaks of a forgotten password is excused by either. So a sign-in page
 * titled "Log in", or whose button says so, is none though a box below the form is headed
 * "Forgot your password?".
 */
export function namesPasswordReset({
  title = "",
  headings = [],
  buttons = [],
}: {
  title?: string | undefined;
  headings?: readonly string[] | undefined;
  buttons?: readonly string[] | undefined;
}): boolean {
  const whole = folded(title);
  if (whole.split(separators).some(resets)) return true;
  const heads = headings.map(folded);
  const named = heads.filter(resets);
  const forSigning = (text: string) => signsIn(text) && !resets(text);
  const titled = forSigning(whole);
  const sends = buttons.map(folded).some(forSigning);
  const excused = named.every(onlyForgot) ? titled || sends : titled && sends;
  return named.length > 0 && !excused && !heads.some(forSigning);
}
