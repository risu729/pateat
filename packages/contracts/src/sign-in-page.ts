// The words that tell a sign-in page from one that creates an account or sets a password,
// for a sign-in page whose only password input is marked `new-password` (ADR 0018 amendment
// of 2026-12-25). Read by the service, which stores the step, and by the extension, before
// it types and before it presses. A language is added here, never a site.

/** A text as words: `NFKC`, one space for each run of anything but letters and digits. */
const spaced = (text: string) =>
  text
    .normalize("NFKC")
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Signing in to an existing account, which a page that also offers signing up still is. */
export const signInText = /\b(?:sign[ -]?in|log[ -]?in|log\s+on)\b|ログイン|サインイン/iu;
/** A page that only creates an account. */
export const creationText =
  /\b(?:sign[ -]?up|register|create\s+(?:an?\s+|your\s+|new\s+)?account)\b|新規登録|会員登録|アカウント(?:を)?作成/iu;
/**
 * Words that name a new value ("New password", "Confirm new password", "New email",
 * "新しいパスワード", "新パスワード", "変更後のパスワード"). Latin words match whole words;
 * 新 matches only where no other kanji before it makes another word, as 更新パスワード
 * ("renewal password") or 刷新.
 */
export const newWording =
  /\bnew\b|新しい|(?<!\p{sc=Han})新(?:規)?\s*(?:パスワード|メール)|変更後/iu;
/**
 * A field's text as words: `NewPassword`, `new_password` and `#new-password` read as
 * "New Password", "new password" and "new password".
 */
export const fieldWords = (value: string) =>
  value.replaceAll(/([a-z])([A-Z])/gu, "$1 $2").replaceAll(/[^\p{L}\p{N}]+/gu, " ");
/**
 * Words that name the password in use now ("Current password", "Old password",
 * "現在のパスワード", "今のパスワード", "旧パスワード").
 */
export const currentWording =
  /\b(?:current|old|existing|present)\b|現在|今の|旧\s*パスワード|これまで/iu;
/**
 * Words that make a password another secret than the account's: a transaction or transfer
 * password, a second one, or a PIN, as 「取引パスワード」 or 「第2パスワード」.
 */
export const otherSecretWording =
  /取引|振込|送金|暗証|第\s*[2-9二三]|transaction|transfer|\bsecond(?:ary)?\b|2nd|\bpin\b/iu;

/** A button's whole text that signs in, and does nothing else. */
const signInButton = new RegExp(
  `^(?:${[
    "(?:ログイン|サインイン|ログオン)(?:する)?",
    "(?:sign|log) ?(?:in|on)(?: now)?",
    "(?:sign|log) ?in to (?:your|my) account",
  ].join("|")})$`,
  "iu",
);
/**
 * Whether a button's whole text names signing in and nothing else, as 「ログイン」 and
 * "Sign in" do. 「登録してログイン」, "Sign up and log in", "Continue" and any text of another
 * language do not: what else a button may say has no end, so only known texts pass.
 */
export const namesSignInOnly = (text: string): boolean => signInButton.test(spaced(text));
/** What such a button says once it was pressed: 「ログイン中」, "Signing in…", or nothing. */
const busyButton =
  /^(?:(?:ログイン|サインイン|処理|送信|読み込み)中(?:です)?|(?:(?:しばらく|少々) ?)?お待ち ?(?:ください|下さい)|(?:logging|signing) ?(?:in|on)|loading|please wait|)$/iu;
/**
 * Whether the text of a button just pressed still names signing in alone: as before the press
 * ({@link namesSignInOnly}), or that the sign-in goes on. Only for the button that is pressed.
 */
export const namesSigningIn = (text: string): boolean =>
  namesSignInOnly(text) || busyButton.test(spaced(text));

const jaPassword = "(?:パスワード|パスコード|暗証番号)";
const enPassword = "pass ?(?:word|code|phrase)";
/** A text that names a password at all, in the languages read here. */
const passwordText = new RegExp(`${jaPassword}|\\b${enPassword}s?\\b`, "iu");
const brandId = "[\\p{L}\\p{N}][\\p{L}\\p{N} ]{0,30}? ?id";
/** A whole heading or field name that asks for the password of an existing account. */
const askedPassword = new RegExp(
  `^(?:${[
    // 「Example ID パスワード」 names the account by its brand.
    `(?:(?:ログイン|サインイン|アカウント|現在|会員|お客様|あなた|(?:ご)?登録(?:済み?)?|${brandId}) ?の? ?)?${jaPassword}(?: ?[をの] ?ご?入力(?: ?(?:欄|画面|する|します|して ?(?:ください|下さい|(?:ログイン|サインイン)(?:する|して ?(?:ください|下さい))?)))?| ?ご?入力)?(?: ?必須)?`,
    `(?:please )?(?:(?:enter|type|input|provide|use) )?(?:(?:your|the|my) )?(?:(?:account|current|existing|saved|login|log in|sign in|${brandId}) )?${enPassword}(?: (?:required|here|below))?(?: for (?:your account|this account|e ?mail))?(?: to (?:continue|(?:sign|log) ?in)(?: to your account)?)?`,
    `(?:sign|log) ?in (?:with|using) (?:(?:a|your|the|my) )?${enPassword}`,
  ].join("|")})$`,
  "iu",
);
/** Words of creating an account, or of setting a password, wherever a page says them. */
const newAccountWords = new RegExp(
  [
    creationText.source,
    // 「登録済み」 and 「ご登録のパスワード」 speak of an account that exists.
    "登録(?!済|ずみ|され|した|いただ|頂|の|中|情報|内容|番号|id\\b)|新規|入会|開設|作成|(?:つく|作)(?:る|って|ろう)|申し?込|利用を?(?:開始|始め|はじめ)|(?:はじめて|初めて)の?ご?利用|仮登録|本登録|会員に ?なる|サイン ?アップ|(?:アカウント|id) ?[のを]? ?(?:発行|取得)",
    // An address without an account, whose next step is a new one.
    "登録(?:が|は)?(?:され|して)て?(?:い|おり)?ません|(?:登録|アカウント|会員情報)(?:が|は) ?(?:見つかり|見つけられ|あり|ござい|存在し)ません",
    "\\b(?:couldn t|could not|can ?t|can not|cannot|didn t|did not|don t|do not|unable to) (?:find|locate|recogni[sz]e) (?:\\w+ ){0,3}(?:accounts?|e ?mail|address)\\b|\\b(?:no|any) (?:\\w+ ){0,2}accounts? (?:(?:was|were|is) )?(?:found|exists?|with|for|registered|associated|linked)\\b|\\baccounts? (?:\\w+ ){0,3}(?:not found|not exist|(?:doesn|don) t exist)\\b",
    `${jaPassword}\\s*(?:を|の|は)?\\s*(?:お|ご)?(?:再|初期)?(?:設定|登録(?!済)|決め|選|変更|作|考え|確認)|再入力|もう ?一度|確認用`,
    // What a new password must be made of.
    "\\d ?(?:文字|桁) ?以上|\\d ?文字 ?(?:で|の|から|まで|以内|以下)|\\d ?(?:から|ー| ) ?\\d+ ?(?:文字|桁)|含め(?:て|る ?(?:必要|こと))|安全性|強度|推測され",
    "\\b\\d+ (?:(?:or more|to \\d+|\\d+) )?(?:characters?|chars|letters)\\b",
    "\\b(?:signing|signed) up\\b|\\b(?:registering|registration|enroll?|enrollment|join|joining|subscribe|get started|activate|activation)\\b",
    "\\b(?:creat(?:e|es|ing|ion)|open|opening|set ?up|setting up|make|start) (?:\\w+ ){0,4}(?:accounts?|profile|membership|id|login)\\b",
    "\\bget (?:an?|your|my|our|the|free|one)(?: \\w+){0,2} (?:accounts?|membership|id|login)\\b",
    "\\b(?:account|profile|membership) (?:\\w+ ){0,3}(?:created|opened|activated|registered)\\b",
    `\\b(?:creat(?:e|es|ing)|choos(?:e|ing)|set|sets|setting|set ?up|pick|picking|make|making|add|adding|select|define|invent|confirm|confirming|repeat|verify|re ?enter|re ?type|reset|resetting|change|changing|update|updating|strong|secure) (?:\\w+ ){0,4}${enPassword}s?\\b`,
    `\\b${enPassword} (?:again|confirmation|strength|requirements?|must|should|creation|setup|reset)\\b`,
    "\\b(?:at least|minimum(?: of)?|between) (?:\\d+|\\w+) (?:and \\d+ )?(?:characters?|letters?|digits?)\\b|\\b(?:characters? minimum|or more characters?|characters? or more|must (?:contain|include|have|be))\\b",
  ].join("|"),
  "iu",
);
const reads = (words: RegExp, text: string) => words.test(spaced(text)) || words.test(text);
/**
 * Whether a text names creating an account, registering, or setting, choosing, repeating or
 * changing a password. A refused word alone always leaves a gap, so this only backs
 * {@link namesSignInOnly} up.
 */
export const namesNewAccount = (text: string): boolean =>
  reads(newAccountWords, text) || reads(newWording, text);
/**
 * A new password, account or person, for a text near the form that is not the field's own: what
 * else a site calls new, as in a banner of its shop, says nothing of the page.
 */
const newNear = new RegExp(
  [
    `\\bnew (?:(?!(?:and|at|by|for|from|in|of|on|to|via|with)\\b)\\w+ ){0,2}(?:${enPassword}s?|accounts?|e ?mails?|profiles?|ids?|users?|customers?|registrations?)\\b`,
    "\\bnew (?:members?(?! (?:get|earn|receive|save|enjoy)\\b)|log ?in|here|to)\\b",
    `新しい[^\\sをにでのはが、。]{0,8}(?:${jaPassword}|アカウント|メール|会員|ユーザー|お客|id)|(?<!\\p{sc=Han})新(?:規)?\\s*(?:${jaPassword}|メール)|変更後`,
  ].join("|"),
  "iu",
);
/** Whether a text around the form, not the field's own, names what {@link namesNewAccount} does. */
const namesNewAccountNear = (text: string) => reads(newAccountWords, text) || reads(newNear, text);
/**
 * What names creating an account in a title or a heading, which say what the page does, though
 * elsewhere it may speak of an account that exists, as 「登録情報」, or of a reward scheme.
 */
const pageWords = /登録 ?(?:中|情報|内容)|に ?(?:ご ?)?参加/iu;
/** Whether a title or a heading names creating an account or setting a password. */
export const titlesNewAccount = (text: string): boolean =>
  namesNewAccount(text) || reads(pageWords, text);
/** A button beside the field that leads to a new password for an account that exists. */
const recoveryButton = new RegExp(
  `^(?:${jaPassword} ?[をの]? ?(?:再設定|再発行|リセット)(?:する|は ?こちら)?|(?:reset|recover)(?: (?:your|my))? ${enPassword})$`,
  "iu",
);
/** Words of an account, or of signing in to one, which a reward scheme's offer has none of. */
const accountWords = new RegExp(
  `${signInText.source}|\\b(?:accounts?|${enPassword}s?)\\b|アカウント|${jaPassword}|会員登録|新規登録|ユーザー ?登録|利用 ?登録|サイン ?アップ`,
  "iu",
);
/**
 * Whether a text only offers to join something, as "Join for free", "Rewards Signup" and
 * 「プログラムに参加」 do beside a box that joins a reward scheme ({@link namesProgram}). One
 * that speaks of an account or of signing in to one says more.
 */
export const namesProgramOffer = (text: string): boolean =>
  /\b(?:join|joining|sign(?:ing)? ?up|enroll?(?:ing|ment)?)\b|参加|入会|加入|登録/iu.test(
    spaced(text),
  ) && !reads(accountWords, text);
/**
 * Whether the name of a box to tick is that of a reward scheme, by the one word Lenovo ID's
 * has. A newsletter's or an offer's box excuses no text beside it.
 */
export const namesProgram = (text: string): boolean => /\brewards?\b|リワード/iu.test(spaced(text));
/**
 * Whether a sentence only says what joining would bring (「登録すると特典があります」, "If you
 * join, you earn points"), as one beside a box to tick that joins a reward scheme. One that
 * speaks of signing in, an account or a password says what the page does instead.
 */
export const namesJoiningOffer = (text: string): boolean =>
  /(?:登録|入会|参加|加入)(?:する|して(?:いただく|頂く)|いただく|頂く)(?:と|ことで)|\b(?:if|when) you (?:join|register|enroll?|sign up)\b/iu.test(
    spaced(text),
  ) && !reads(accountWords, text);
/** A letter of neither Japanese nor English. */
const foreignLetter = /(?![a-z\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}])\p{L}/iu;
/**
 * Whether a text is in a language not read here, by its letters: one of neither Japanese nor
 * English, unless it is beside words that sign in or kana, as a brand's. A language written in
 * plain Latin letters or in kanji alone is not told apart by this; the page's declared one is
 * ({@link readsLanguage}).
 */
const inUnreadLanguage = (text: string) =>
  foreignLetter.test(spaced(text)) &&
  !signInText.test(text) &&
  !/[\p{sc=Hiragana}\p{sc=Katakana}]/u.test(text);
/** Whether a page that declares `lang` is in a language these words are of; none may be one. */
export const readsLanguage = (lang: string | null | undefined): boolean =>
  /^(?:ja|jp|en)?$/iu.test((lang ?? "").trim().split(/[-_]/u)[0]!);
/**
 * Whether a heading or a field's own name may stand on a sign-in page: one that names a
 * password at all does only as {@link askedPassword} has it, so "Password for your
 * membership" is refused without a word for creating anything, and so is one in a language not
 * read here, as the button's is.
 */
const mayStandAlone = (text: string) =>
  !namesNewAccount(text) &&
  !inUnreadLanguage(text) &&
  (!passwordText.test(spaced(text)) || askedPassword.test(spaced(text)));

/** What a page with one password input says, for {@link readsAsSignInPage}. */
export type SignInPageWords = {
  /** The whole text of the button that submits the password. */
  submit: string;
  title?: string | undefined;
  /** The headings over the password input, outside the site's header, navigation and footer. */
  headings: readonly string[];
  /** The main headings of the site's own header. */
  banner?: readonly string[];
  /** The password input's label and placeholder. */
  names: readonly string[];
  /** What else is said of the input and the button themselves: descriptions and titles. */
  described: readonly string[];
  /** The text around its form. */
  near: readonly string[];
  /** The texts of its form's other buttons. */
  buttons: readonly string[];
};

/**
 * Whether a page whose only password input is marked `new-password` reads as a sign-in page
 * (owner decision, 2026-12-25, ADR 0018): its submit button names signing in and nothing
 * else, and neither its title, its headings, the main one of the site's header among them, what
 * it says of the input and around it nor its form's other buttons name creating an account or
 * setting a password. A list of refused words always leaves gaps, so a stored step also keeps
 * the words it was learned with (`signInWordsSchema`). With `pressed`, the submit button was
 * just pressed and may say that the sign-in goes on.
 */
export const readsAsSignInPage = (words: SignInPageWords, pressed = false): boolean =>
  (pressed ? namesSigningIn : namesSignInOnly)(words.submit) &&
  ![words.title ?? "", ...(words.banner ?? []), ...words.headings].some(titlesNewAccount) &&
  !words.described.some(namesNewAccount) &&
  !words.near.some(namesNewAccountNear) &&
  !words.buttons.some((text) => namesNewAccount(text) && !recoveryButton.test(spaced(text))) &&
  [...words.headings, ...words.names].every(mayStandAlone);
