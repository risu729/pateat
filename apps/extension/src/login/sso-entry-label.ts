import { parse } from "tldts";

/**
 * Which provider entry of a broker page names the mapped IdP, for a URL-form SSO method's
 * first visit (ADR 0085, amendment of 2026-11-18: SSO starts automatically on the login
 * page). Only local data names the IdP: the mapped IdP item's name, and the registrable
 * labels of the mapped origin and of the item's own URIs. Nothing is sent anywhere.
 */

const JAPANESE_GENERIC = ["ログイン", "サインイン", "アカウント"];
/**
 * Words that name a way to sign in rather than a provider: a name made only of them
 * names none, so an IdP item called "SSO" never picks "Sign in with SSO".
 */
const GENERIC = new Set([
  ...JAPANESE_GENERIC,
  "a",
  "account",
  "accounts",
  "an",
  "and",
  "auth",
  "company",
  "continue",
  "email",
  "enterprise",
  "id",
  "identity",
  "idp",
  "in",
  "log",
  "login",
  "my",
  "next",
  "oauth",
  "oidc",
  "on",
  "or",
  "provider",
  "saml",
  "school",
  "sign",
  "signin",
  "single",
  "sso",
  "the",
  "to",
  "use",
  "via",
  "with",
  "work",
  "your",
]);
/**
 * Words of an entry that signs in on the device itself, as a passkey or Windows Hello
 * does, rather than at a provider: such an entry is never pressed by its label, even
 * where it names the IdP, as `Windows Hello` names `login.windows.net`.
 */
const AUTHENTICATOR = new Set([
  "biometric",
  "biometrics",
  "face",
  "fido",
  "fido2",
  "fingerprint",
  "hello",
  "passkey",
  "passkeys",
  "security",
  "touch",
  "webauthn",
]);
/** The same in Japanese, where no space sets the word apart. */
const JAPANESE_AUTHENTICATOR = /パスキー|生体認証|指紋|顔認証/u;
/**
 * The fewest letters of a word that names the IdP by itself, and of a registrable label
 * that may begin a longer entry word, as `ibm` begins `IBMid`: a one- or two-letter name
 * such as `X` appears in too many labels.
 */
const NAME_MIN = 3;

/** The words of a visible label: NFKC, lower case, split at anything not a letter or digit. */
export function labelWords(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

const JAPANESE = "[\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Han}ー]";
const LATIN = "[\\p{Script=Latin}\\p{N}]";
const SCRIPT_CHANGE = new RegExp(`(?<=${LATIN})(?=${JAPANESE})|(?<=${JAPANESE})(?=${LATIN})`, "u");
/**
 * {@link labelWords} with each word also split where Latin letters and Japanese meet, as
 * Japanese writes no space there: 「JRE IDでログイン」 reads `jre`, `id`, `でログイン`.
 */
const scriptWords = (text: string) => labelWords(text).flatMap((word) => word.split(SCRIPT_CHANGE));

export type IdpNames = {
  /** Word sequences that name the IdP, matched whole and in order. */
  names: string[][];
  /** Registrable labels without their suffix, as `github` or `microsoftonline`. */
  labels: string[];
};

const registrable = (url: string) => {
  const host = URL.parse(url)?.hostname;
  return host ? (parse(host).domainWithoutSuffix ?? undefined) : undefined;
};
const specific = (words: string[]) =>
  words.some((word) => !GENERIC.has(word) && [...word].length >= NAME_MIN);

/**
 * The names of the IdP at `origin`, from its item's name and URIs. The page's own site's
 * registrable label is left out, from the labels and from the item name's words alike:
 * the page names its own site everywhere.
 */
export function idpNames(input: {
  origin: string;
  pageOrigin: string;
  itemName?: string | undefined;
  uris?: readonly string[];
}): IdpNames {
  const own = registrable(input.pageOrigin);
  const ownWords = new Set(own ? labelWords(own) : []);
  const names: string[][] = [];
  const itemName = input.itemName ?? "";
  // An item called 「Googleアカウント」 is named by `google` alone, as in 「Googleでログイン」.
  const split = scriptWords(itemName).filter((word) => !JAPANESE_GENERIC.includes(word));
  for (const words of [labelWords(itemName), split]) {
    const item = words.filter((word) => !ownWords.has(word));
    if (item.length && specific(item)) names.push(item);
  }
  const labels = new Set<string>();
  for (const url of [input.origin, ...(input.uris ?? [])]) {
    const label = registrable(url);
    if (!label || label === own) continue;
    const words = labelWords(label);
    if (!specific(words)) continue;
    names.push(words);
    if (words.length === 1) labels.add(words[0]!);
  }
  return { names, labels: [...labels] };
}

/**
 * Whether a bracket method's label is, as a whole, the registrable label of the origin of a
 * saved account, as `GitHub` is of `https://github.com` (owner, 2026-12-25, ADR 0085,
 * #2052). Never by an item's name or a part of the label; nor for the page's own site, a
 * short or generic word, a page other than HTTPS on its own port, or a host below a suffix
 * whose names anyone may register, as `github.io`.
 */
export function labelIsOrigin(label: string, origin: string, pageOrigin: string): boolean {
  const host = URL.parse(origin);
  if (
    host?.protocol !== "https:" ||
    host.port ||
    parse(origin, { allowPrivateDomains: true }).isPrivate
  )
    return false;
  const site = joinedWords(registrable(origin) ?? "");
  return (
    site !== "" &&
    site === joinedWords(label) &&
    specific([site]) &&
    site !== joinedWords(registrable(pageOrigin) ?? "")
  );
}

/**
 * Whether a bracket label begins the registrable label of an HTTPS origin, or is all of it;
 * never one of a shared suffix, as `[GitHub]` of `https://someone.github.io`.
 */
export function labelBeginsOrigin(label: string, origin: string): boolean {
  const name = joinedWords(label);
  return (
    URL.parse(origin)?.protocol === "https:" &&
    !parse(origin, { allowPrivateDomains: true }).isPrivate &&
    specific([name]) &&
    joinedWords(registrable(origin) ?? "").startsWith(name)
  );
}

const contains = (words: string[], name: string[]) =>
  name.length > 0 &&
  words.some((_, start) => name.every((word, offset) => words[start + offset] === word));
/**
 * A registrable label that begins a longer word of the entry, as `ibm` begins `IBMid`.
 * Never the other way: `Amazon` begins `amazoncognito` and `Microsoft` begins
 * `microsoftonline`, and both name other things than those IdPs.
 */
const prefixed = (word: string, label: string) =>
  !GENERIC.has(word) && word !== label && word.startsWith(label) && [...label].length >= NAME_MIN;

/**
 * What may follow the IdP's name in a Japanese label that signs in with it, as 「アカウントで
 * ログイン」: nothing between them that turns it into another thing, as in 「JRE IDをお忘れの方」,
 * 「JRE IDをお持ちでない方はログイン」 or 「Google以外でログイン」.
 */
const SIGNS_IN_WITH =
  /^(?:アカウント|id)?(?:(?:で|を使って|を使用して|を利用して)?(?:ログイン|サインイン|続ける|続行))?$/u;
/**
 * Whether the label signs in with the IdP: it begins with its name, split from the Japanese
 * after it, and {@link SIGNS_IN_WITH} alone follows, so 「WebメールにJRE IDでログイン」 does not.
 */
export function signsInWithIdp(label: string, idp: IdpNames): boolean {
  const words = scriptWords(label);
  const ends = (after: number) => SIGNS_IN_WITH.test(words.slice(after).join(""));
  return (
    idp.names.some((name) => contains(words.slice(0, name.length), name) && ends(name.length)) ||
    (idp.labels.some((entry) => prefixed(words[0] ?? "", entry)) && ends(1))
  );
}

/** Whether an entry's visible label names the IdP, by any of the rules. */
export function labelNamesIdp(label: string, idp: IdpNames): boolean {
  const words = labelWords(label);
  return (
    idp.names.some((name) => contains(words, name)) ||
    words.some((word) => idp.labels.some((entry) => prefixed(word, entry))) ||
    signsInWithIdp(label, idp)
  );
}

/**
 * The one entry whose label names the IdP. None, or more than one entry named by any
 * rule, gives none: the person chooses then, as before. `others` are the labels of the
 * page's other observed entries, which are never pressed, as a link or an entry that
 * failed its inspection: one of them that names the IdP gives none too. An entry that
 * signs in on the device itself is never the one.
 */
export function labeledEntry<Entry extends { label: string }>(
  entries: readonly Entry[],
  idp: IdpNames,
  others: readonly string[] = [],
): Entry | undefined {
  const named = entries.filter((entry) => labelNamesIdp(entry.label, idp));
  if (named.length !== 1 || others.some((label) => labelNamesIdp(label, idp))) return undefined;
  const [{ label }] = named as [Entry];
  return JAPANESE_AUTHENTICATOR.test(label.normalize("NFKC")) ||
    scriptWords(label).some((word) => AUTHENTICATOR.has(word))
    ? undefined
    : named[0];
}

/** Words of a control that signs in, on the page of a login. */
const SIGNS_IN_HERE =
  /\b(?:sign[ -]?in|log[ -]?in|continue)\b|ログイン|サインイン|ログオン|続ける|登录|登入|로그인/iu;
/** Words of a control that manages an account already signed in, or ends its session. */
const SIGNED_IN =
  /\b(?:sign[ -]?out|log[ -]?(?:out|off)|disconnect|unlink|remove|revoke|import)\b|ログアウト|サインアウト|ログオフ|解除/iu;
/**
 * Whether the `texts` of a page's controls say that it is one to sign in at: one signs in,
 * and none signs out or manages a connected account. A provider's button may say only its
 * name, as Findy's "GitHub", and so may one of a signed-in account's settings.
 */
export const signInPage = (texts: readonly string[]) =>
  texts.some((text) => SIGNS_IN_HERE.test(text.normalize("NFKC"))) &&
  !texts.some((text) => SIGNED_IN.test(text.normalize("NFKC")));

/** Words that make a control a way to sign in, whatever else it says. */
const SIGNS_IN =
  /\b(?:sign(?:ing)?[ -]?in|log(?:ging)?[ -]?(?:in|on)|continue|authenticate|oauth2?|sso|anmelden|einloggen|connecter|connexion|iniciar sesi[oó]n|entrar|accedi|inloggen)\b|ログイン|サインイン|ログオン|続ける|続行|連携|登录|登入|로그인/iu;
/** Words of a control that registers, unless it says that it signs in too. */
const REGISTERS = /\b(?:sign[ -]?up|register|create)\b|登録|作成/iu;
/** Words of a control that informs or leads elsewhere, whatever else it says. */
const INFORMS =
  /\b(?:terms|policy|privacy|help|learn|forgot|download|get it on|play|store|maps|reviews|follow|share)\b|規約|ポリシー|ヘルプ|忘れ|ダウンロード/iu;

/**
 * What a control's text, or how it is named inside, says of the provider (`idp`'s names, or
 * the bracket `label` of the item's own method): it `offers` to sign in with it, as
 * "Continue with Google", 「Googleでログイン」 or `btnGoogleLogin`; it only `names` it, as
 * "Google" or words this does not know; or nothing, as "Get it on Google Play", "Sign up
 * with Google" or any text without the name. A name of one or two letters, as `X`, counts
 * only beside words of a sign-in: an `X` alone closes a dialog.
 */
export function signInOffer(
  text: string,
  label: string,
  idp: IdpNames | undefined,
): "offers" | "names" | undefined {
  const plain = text.normalize("NFKC");
  // `btnGoogleLogin` holds three words, "GitHub" one.
  return wordsOffer(plain, label, idp) ?? wordsOffer(casedWords(plain), casedWords(label), idp);
}
const casedWords = (text: string) => text.replaceAll(/(\p{Ll})(\p{Lu})/gu, "$1 $2");
function wordsOffer(spaced: string, label: string, idp: IdpNames | undefined) {
  const words = scriptWords(spaced);
  const signsIn = SIGNS_IN.test(words.join(" ")) || SIGNS_IN.test(spaced);
  // Japanese writes the name and what follows as one word.
  const japanese = joinedJapanese(label);
  const at = (name: string[]) =>
    words.findIndex((_, start) => name.every((word, place) => words[start + place] === word));
  const name = [labelWords(label), scriptWords(label), ...(idp?.names ?? [])].find(
    (entry) => entry.length > 0 && (signsIn || entry.join("").length >= NAME_MIN) && at(entry) >= 0,
  );
  if (
    !name &&
    !(japanese && joinedWords(spaced).includes(japanese)) &&
    !(signsIn && words.some((word) => idp?.labels.some((entry) => prefixed(word, entry))))
  )
    return undefined;
  // What it says beside the name: "Google Play Games" as the provider's own name says nothing.
  const beside = name
    ? words.toSpliced(at(name), name.length).join(" ")
    : spaced.replaceAll(label.normalize("NFKC"), " ");
  const informs = INFORMS.test(beside);
  if (!signsIn) return informs || REGISTERS.test(beside) ? undefined : ("names" as const);
  // "Continue with Google. By continuing you agree to our Terms" may do either.
  return informs ? ("names" as const) : ("offers" as const);
}
const joinedWords = (text: string) => labelWords(text).join("");
/** A label with Japanese in it as one run of letters, or nothing for any other. */
const joinedJapanese = (label: string) =>
  new RegExp(JAPANESE, "u").test(label) ? joinedWords(label) : undefined;
