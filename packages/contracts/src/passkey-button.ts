import { targetValues } from "./login/targets";
import type { ObservedCandidate } from "./observation";

/**
 * Words of a button that registers, adds, sets up, turns on or manages a passkey ("Add a
 * passkey", "Set up security key", "Manage passkeys", "パスキーを登録", "パスキーを設定",
 * "パスキーを有効にする"), or of a link that helps when one is lost or does not work, or
 * that explains passkeys ("Forgot your passkey?", "Can't use your passkey?", "Don't have
 * your passkey?", "Learn more about passkeys", "パスキーを忘れた場合",
 * "パスキーを使用できない場合", "パスキーをお持ちでない方", "パスキーとは"; Logi ID,
 * 2026-11-07, [#1375](https://github.com/risu729/pateat/issues/1375)). The model is told
 * not to name a registration button; this local check also refuses all of them, and can
 * refuse a sign-in button whose text happens to match, as "Forgot password? Sign in with
 * a passkey". So are the words that remove one or name its advantages. Latin words match whole words, Japanese ones anywhere except 設定済み
 * ("already set up") and 有効な ("valid"), which describe the passkey a sign-in button
 * uses.
 */
const registration =
  /\b(?:add|register|create|set\s*up|new|enrol?l|manage|enable|turn\s*on|forgot(?:ten)?|forget|lost|reset|recover(?:y)?|trouble(?:shoot(?:ing)?)?|help|can\s?t|can\s*not|unable|don\s?t\s+have|remove|delete|not\s+working|learn\s+more|what\s+(?:is|are))\b|登録|追加|作成|設定(?!済)|有効(?!な)|管理|忘れ|紛失|なくし|無くし|リセット|復旧|できない|できません|使えない|使えません|お持ちでない|お困り|とは|について|詳しく|削除|メリット/iu;
/** Words of a sign-up, unless the same text also signs in ("Sign in or sign up"). */
const signUp = /\b(?:sign\s*up|join)\b|新規/iu;
const signIn = /\b(?:sign|log)\s*in\b|ログイン|サインイン/iu;
const registers = (text: string) =>
  registration.test(text) || (signUp.test(text) && !signIn.test(text));
/**
 * A locator value as words: `addPasskey`, `register_key` and `#set-up-key` read as
 * "add Passkey", "register key" and "set up key".
 */
const words = (value: string) =>
  value.replaceAll(/([a-z])([A-Z])/gu, "$1 $2").replaceAll(/[^\p{L}\p{N}]+/gu, " ");
/** A label as words: split at anything but letters and digits, never inside a word. */
const labelWords = (value: string) => value.replaceAll(/[^\p{L}\p{N}]+/gu, " ");
/**
 * Whether a button registers, adds, creates or sets up a passkey or security key, or
 * helps with or explains one, rather than signing in with one (ADR 0027): its label, its
 * text or its `id`, `name` or test ID locator reads so, or a host its locator looks inside
 * (ADR 0070). Shared by the generated passkey route, the passkey-only start page and the
 * judge's `passkey` handler; a button beside a password form that reads so is never that
 * form's action either (`besideForm`).
 */
export const registersPasskey = (button: Pick<ObservedCandidate, "label" | "target">) =>
  [button.label, ...targetValues(button.target)].some(
    (text) => text !== undefined && registers(words(text)),
  );

/**
 * Words that name a passkey, a security key or the device unlock a passkey uses ("Sign
 * in with a passkey", "Use security key", "Sign in with Face ID", "パスキーでログイン",
 * "指紋認証でログイン", `#passkeyLoginButton`), matched case-insensitively. Latin words
 * match whole words of a label, or whole camelCase, kebab or snake parts of a locator, so
 * "MyFido" or "Fidor" in a label never match, nor "Facebook" or "interface" for "Face
 * ID"; Japanese words match anywhere, except that セキュリティキー followed by more
 * katakana is another word, such as セキュリティキーボード ("security keyboard"). The
 * device unlock words were widened on 2026-10-19 by the owner ("broad is fine", ADR 0053).
 * "Windows Security" is the dialog Windows asks for a passkey with, which IBM's sign-in names
 * its button after (`login.ibm.com`, 2026-11-12).
 */
const passkeyWording =
  /\b(?:pass\s*keys?|security\s*keys?|webauthn|fido\d*|face\s*id|touch\s*id|windows\s*(?:hello|security)|biometrics?|fingerprints?|face\s*recognition)\b|パスキー|セキュリティー?\s*キー(?![\p{sc=Katakana}ー])|生体認証|指紋|顔\s*認証/iu;
/**
 * Whether a button's label, text or `id`, `name` or test ID locator names a passkey or a
 * security key (ADR 0027); never a host its locator looks inside (ADR 0070), which may
 * hold other buttons too. The generated passkey route and a passkey-only start page (ADR
 * 0053) keep only such a button, so a mislabelled "Sign in with Google" never becomes a
 * passkey click; the judge's `passkey` handler may use it later.
 */
export const namesPasskey = (button: Pick<ObservedCandidate, "label" | "target">) =>
  (button.label !== undefined && passkeyWording.test(labelWords(button.label))) ||
  passkeyWording.test(
    button.target.by === "text" ? labelWords(button.target.value) : words(button.target.value),
  );

/**
 * Whether an element of a page is a button that signs in with a passkey or security key, or
 * confirms a sign-in with one (ADR 0036 amendment of 2026-12-25): one whose own words name
 * one and not its registration or help. A link that leads there is not one yet.
 */
export const signsInWithPasskey = (
  element: Pick<ObservedCandidate, "role" | "label" | "target" | "overlaid">,
) =>
  element.role === "button" &&
  !element.overlaid &&
  namesPasskey(element) &&
  !registersPasskey(element);

/**
 * Words of a heading that names a passkey but asks for no sign-in with one now: an offer
 * to create one or switch to one ("Sign in faster with a passkey", "Use a passkey next
 * time?", "Go passwordless", "Introducing passkeys", "次回からパスキーでログイン"), one
 * just made ("Passkey created", "Passkey saved"), or a sign-in with one that failed or
 * cannot run ("Couldn't verify your passkey", "Passkey not supported on this device",
 * "パスキーの認証に失敗しました"). Latin words match whole words, Japanese ones anywhere.
 */
const headingRefusal =
  /\b(?:faster|quicker|easier|simpler|next\s+time|from\s+now\s+on|save[ds]?|created|introducing|try|switch|upgrade|passwordless|couldn\s?t|could\s+not|didn\s?t|did\s+not|failed|error|not\s+recogni[sz]ed|unavailable|not\s+available|unsupported|not\s+supported)\b|次回|次から|今後|簡単|すばやく|素早く|切り替え|失敗|エラー|利用できません|対応していません|作成しました/iu;
/**
 * The whole text of a button that only takes the sign-in a step on, naming no method,
 * account or other place: "Continue", "Next", "Verify", "Sign in", "続ける", "次へ",
 * "確認", "ログイン".
 */
const stepWording =
  /^(?:continue|next|verify|sign\s*in|log\s*in|proceed|ok(?:ay)?|submit|confirm|go|start|続ける|続行|次へ|進む|確認|確認する|認証|認証する|ログイン|ログインする|サインイン|サインインする|開始|はい)$/iu;

/** Whether a button's text only takes the sign-in a step on, naming no method. */
export const namesStepOnly = (text: string) =>
  stepWording.test(labelWords(text).trim().replaceAll(/\s+/gu, " "));

/**
 * Whether one of a page's headings (its first `h1` to `h3`) names a passkey or security key
 * sign-in and none that does reads as its registration, an offer to switch to one or a
 * failed one (ADR 0049 amendment of 2026-12-20): Rakuten's
 * `Continue with "Passkey"` above a plain "Continue" button.
 */
export const headingNamesPasskey = (headings: readonly string[] | undefined) => {
  const naming = (headings ?? []).filter((heading) => passkeyWording.test(labelWords(heading)));
  return (
    naming.length > 0 &&
    !naming.some((heading) => {
      const read = labelWords(heading);
      return registers(read) || headingRefusal.test(read);
    })
  );
};

/**
 * Whether a button that does not name a passkey itself is the passkey sign-in a heading
 * names (ADR 0049 amendment of 2026-12-20): `headingNamesPasskey` holds for the page, and
 * the button's label, and its text when located by text, read only as a step word such as
 * "Continue" or "Verify", so a "Use password instead", "Sign in with a different
 * account" or "Language" button beside it never is. A button located otherwise needs its
 * label.
 */
export const headingPasskeyButton = (
  button: Pick<ObservedCandidate, "label" | "target">,
  headings: readonly string[] | undefined,
) => {
  if (!headingNamesPasskey(headings) || registersPasskey(button)) return false;
  const texts = [
    button.label,
    button.target.by === "text" ? button.target.value : undefined,
  ].filter((text): text is string => text !== undefined);
  return texts.length > 0 && texts.every(namesStepOnly);
};

/** What a button names that signs in with a passkey: "a passkey", "your security key". */
const enPasskey = "(?:(?:a|your|my|the) )?(?:pass ?key|security key)";
/**
 * The whole text of a button that signs in with a passkey, in words that say nothing else:
 * "Login with Passkey", "Use your passkey", "Passkey", "パスキーでログイン".
 */
const plainPasskeyButton = new RegExp(
  `^(?:${[
    `(?:(?:sign|log) ?in|continue|verify|confirm|authenticate) (?:with|using|by) ${enPasskey}`,
    `(?:use )?${enPasskey}(?: (?:sign|log) ?in)?`,
    "(?:パスキー|セキュリティキー)(?:で(?:の)?(?:ログイン|サインイン|認証|確認|本人確認|続行|続ける)(?:する)?|を(?:使用|利用)(?:する|して(?:ログイン|サインイン)(?:する)?)|を使(?:う|って(?:ログイン|サインイン)(?:する)?)|認証|ログイン)?",
  ].join("|")})$`,
  "iu",
);
/**
 * The one button of a page that signs in with a passkey, for a judgement that names the page's
 * other ways and leaves it out (ADR 0027 amendment of 2027-01-02). The words alone decide here,
 * so they must be a {@link plainPasskeyButton}'s, not only name one: "Continue without a
 * passkey" and "Try passkey again" are none. Undefined where several buttons sign in with one,
 * and where the title or a heading that names a passkey reads as its registration, an offer or a
 * failure; the "New" of a site's own name is none of these.
 */
export const solePasskeyButton = <
  T extends Pick<ObservedCandidate, "role" | "label" | "target" | "overlaid" | "transparent">,
>(page: {
  candidates: readonly T[];
  headings?: readonly string[] | undefined;
  title?: string | undefined;
}): T | undefined => {
  const [button, ...others] = page.candidates.filter(signsInWithPasskey);
  if (!button || others.length > 0 || button.transparent) return undefined;
  const texts = [
    button.label,
    button.target.by === "text" ? button.target.value : undefined,
  ].filter((text) => text !== undefined);
  const named = [page.title ?? "", ...(page.headings ?? [])]
    .map(labelWords)
    .filter((text) => passkeyWording.test(text));
  return texts.length > 0 &&
    texts.every((text) =>
      plainPasskeyButton.test(labelWords(text).trim().replaceAll(/\s+/gu, " ")),
    ) &&
    !named.some((text) => registers(text) || headingRefusal.test(text))
    ? button
    : undefined;
};
