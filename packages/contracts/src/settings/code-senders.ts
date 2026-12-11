import * as v from "valibot";
import { siteKey } from "../site-key";
import { instantSchema, normalizeHostname, parseInstant } from "./schema-primitives";

// The learned senders and keywords of codes sent to the person (ADR 0092): a synced owner
// list, and the shapes a code wait sends of it.

const IPV4 = /^[\d.]+$/u;

/**
 * A page's registrable domain by the Public Suffix List with its private section, in
 * lowercase, such as `luma.com` or `foo.vercel.app`; never an IP address or `localhost`.
 */
export const codeSiteSchema = v.pipe(
  v.string(),
  v.maxLength(253),
  v.check((site) => site.includes(".") && !IPV4.test(site) && siteKey(`https://${site}`) === site),
);

/**
 * A mail sender: the authenticated domain fumi offers (the From domain with an aligned
 * DKIM signature), as a lowercase host name with no trailing dot, such as `anthropic.com`
 * or `mail.example.com`; never an IP address or a bare public suffix.
 */
export const codeEmailSenderSchema = v.pipe(
  v.string(),
  v.maxLength(253),
  v.check(
    (sender) =>
      sender.includes(".") &&
      !IPV4.test(sender) &&
      normalizeHostname(sender) === sender &&
      siteKey(`https://${sender}`) !== undefined,
    "Use a lowercase domain name",
  ),
);

/** Characters of an SMS sender: a phone number or an alphanumeric sender ID. */
export const MAX_CODE_SMS_SENDER = 32;

/**
 * An SMS sender as the phone reported it, such as `SMBC` or `+81 3 0000 0000`: trimmed,
 * without control characters, compared ignoring letter case.
 */
export const codeSmsSenderSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(MAX_CODE_SMS_SENDER),
  v.check(
    (sender) => sender === sender.trim() && !/\p{Cc}/u.test(sender),
    "Use a trimmed sender without control characters",
  ),
);

/** One sender learned for a site, and when; nothing of the source's text or code. */
export const codeSenderSchema = v.variant("channel", [
  v.strictObject({
    site: codeSiteSchema,
    channel: v.literal("email"),
    sender: codeEmailSenderSchema,
    learnedAt: instantSchema,
  }),
  v.strictObject({
    site: codeSiteSchema,
    channel: v.literal("sms"),
    sender: codeSmsSenderSchema,
    learnedAt: instantSchema,
  }),
]);
export type CodeSender = v.InferOutput<typeof codeSenderSchema>;

/** Characters a learned keyword has at most. */
export const MAX_CODE_KEYWORD = 40;
/** Keywords one model answer gives, and one sealed value carries, at most. */
export const MAX_CODE_SOURCE_KEYWORDS = 3;

/** A character of Chinese, Japanese or Korean writing, which has no spaces between words. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]/u;
const HIRAGANA = /\p{Script=Hiragana}/u;

/**
 * Generic words of sign-in mail and SMS that name no site, in lower case after NFKC: a
 * keyword that is one of them is never learned, whatever the model said (ADR 0092, Learned
 * senders and keywords). A word in lower-case Latin letters alone is never learned anyway
 * (`codeKeywordAllowed`), so the list holds the words a text writes capitalized, such as
 * `Your`, `OTP` or `Google Play`, and those of other writing.
 */
export const CODE_KEYWORD_STOP_WORDS: ReadonlySet<string> = new Set([
  "code",
  "codes",
  "verification",
  "verification code",
  "verify",
  "authentication",
  "authentication code",
  "auth",
  "one-time",
  "one time",
  "one-time code",
  "one-time password",
  "passcode",
  "password",
  "otp",
  "pin",
  "sms",
  "mfa",
  "2fa",
  "2-step",
  "two-step",
  "two-factor",
  "login",
  "log in",
  "log-in",
  "sign in",
  "sign-in",
  "signin",
  "sign up",
  "sign-up",
  "signup",
  "security",
  "security code",
  "secure",
  "account",
  "your account",
  "your",
  "you",
  "the",
  "for",
  "and",
  "use",
  "this",
  "here",
  "hello",
  "dear",
  "welcome",
  "thanks",
  "thank you",
  "please",
  "enter",
  "request",
  "requested",
  "minute",
  "minutes",
  "mins",
  "expire",
  "expires",
  "expired",
  "expiry",
  "valid",
  "within",
  "do not share",
  "don't share",
  "never share",
  "do not reply",
  "reply",
  "stop",
  "help",
  "contact",
  "app store",
  "google play",
  "mail",
  "email",
  "e-mail",
  "message",
  "text",
  "notice",
  "notification",
  "alert",
  "warning",
  "noreply",
  "no-reply",
  "support",
  "info",
  "information",
  "service",
  "team",
  "customer",
  "member",
  "user",
  "confirm",
  "confirmation",
  "access",
  "online",
  "bank",
  "card",
  "official",
  "important",
  "認証",
  "認証コード",
  "認証番号",
  "本人認証",
  "二段階認証",
  "2段階認証",
  "確認",
  "確認コード",
  "確認番号",
  "コード",
  "ログイン",
  "サインイン",
  "パスワード",
  "ワンタイム",
  "ワンタイムパスワード",
  "ワンタイムコード",
  "パスコード",
  "セキュリティ",
  "セキュリティコード",
  "本人確認",
  "お知らせ",
  "ご案内",
  "通知",
  "メール",
  "メッセージ",
  "ショートメッセージ",
  "アプリ",
  "サイト",
  "会員",
  "会員様",
  "お客様",
  "お客さま",
  "番号",
  "銀行",
  "カード",
  "公式",
  "重要",
  "サービス",
  "アカウント",
  "ご利用",
  "有効",
  "有効期限",
  "以内",
  "入力",
  "送信",
  "送信専用",
  "返信不要",
  "第三者",
  "他人",
]);

/** A keyword as it is kept and compared: NFKC, each run of whitespace one space, trimmed. */
export const normalizeCodeKeyword = (keyword: string): string =>
  keyword.normalize("NFKC").replaceAll(/\s+/gu, " ").trim();

/**
 * Whether `keyword` has the shape of a learned keyword, as the synced list, a wait and a
 * sealed value check it (ADR 0092, Learned senders and keywords): already normalized
 * (`normalizeCodeKeyword`), 2 to 40 characters, no control character, no `[code]` or
 * `[link]` mask, and at least one letter, so never only digits. Whether a word is worth
 * learning is `codeKeywordAllowed`'s, checked only when one is learned, so a rule that
 * changes later never makes a synced list or a wait unreadable.
 */
export function codeKeywordShaped(keyword: string): boolean {
  const characters = [...keyword].length;
  const lower = keyword.toLowerCase();
  return (
    keyword === normalizeCodeKeyword(keyword) &&
    characters >= 2 &&
    characters <= MAX_CODE_KEYWORD &&
    !/\p{Cc}/u.test(keyword) &&
    !lower.includes("[code]") &&
    !lower.includes("[link]") &&
    /\p{L}/u.test(keyword)
  );
}

/**
 * Whether a word is shaped like a name rather than a generic word: it holds an upper-case
 * Latin letter (`SMBC`, `Luma`), a digit (`LINE2`), a dot between two characters
 * (`smbc.co.jp`) or a letter of another writing than Latin (`三井住友銀行`).
 */
const NAME_SHAPE = /(?=\p{Script=Latin})\p{Lu}|\p{N}|.\..|(?!\p{Script=Latin})\p{L}/su;

/**
 * Whether `keyword`, already normalized (`normalizeCodeKeyword`), may be learned as a word
 * that names a site (ADR 0092, Learned senders and keywords): shaped as a keyword
 * (`codeKeywordShaped`), at least 3 characters, or 2 for one with Chinese, Japanese or
 * Korean writing, since a match always needs a word boundary on both sides
 * (`codeKeywordIn`); shaped like a name (`NAME_SHAPE`), so never a word in lower-case Latin
 * letters alone; and not a generic word (`CODE_KEYWORD_STOP_WORDS`). Checked only when a
 * keyword is learned, never when a stored or sent one is read.
 */
export function codeKeywordAllowed(keyword: string): boolean {
  return (
    codeKeywordShaped(keyword) &&
    [...keyword].length >= (CJK.test(keyword) ? 2 : 3) &&
    NAME_SHAPE.test(keyword) &&
    !CODE_KEYWORD_STOP_WORDS.has(keyword.toLowerCase())
  );
}

/** A word of a mail or SMS that names a site, such as `SMBC`, `三井住友銀行` or `Luma`. */
export const codeKeywordSchema = v.pipe(
  v.string(),
  v.maxLength(MAX_CODE_KEYWORD * 2),
  v.check(codeKeywordShaped, "Use a keyword of 2 to 40 characters with a letter"),
);

/** One keyword learned for a site and a channel, and when. */
export const codeKeywordEntrySchema = v.strictObject({
  site: codeSiteSchema,
  channel: v.picklist(["email", "sms"]),
  keyword: codeKeywordSchema,
  learnedAt: instantSchema,
});
export type CodeKeyword = v.InferOutput<typeof codeKeywordEntrySchema>;

/** An entry of the owner's learned list: a sender, or a keyword (ADR 0092). */
export const learnedCodeEntrySchema = v.union([codeSenderSchema, codeKeywordEntrySchema]);
export type LearnedCodeEntry = CodeSender | CodeKeyword;

/** Whether a learned entry is a keyword rather than a sender. */
export const isCodeKeyword = (entry: LearnedCodeEntry): entry is CodeKeyword => "keyword" in entry;

/**
 * Whether `character`, next to a keyword whose character at that end is `edge`, carries
 * the keyword's word on: a letter, digit or combining mark of any writing (Latin, Han,
 * Katakana, the long-vowel mark `ー`), except Hiragana, which Japanese writes after a name
 * as its particles (`SMBCからの`) unless the keyword's own end is Hiragana too. Whitespace,
 * punctuation (the dot of a domain included), brackets such as `【】「」『』（）[]` and
 * symbols end a word, as do the start and end of the text.
 */
const continuesWord = (character: string | undefined, edge: string | undefined) =>
  character !== undefined &&
  /[\p{L}\p{N}\p{M}]/u.test(character) &&
  (!HIRAGANA.test(character) || (edge !== undefined && HIRAGANA.test(edge)));

/**
 * Whether `text` holds `keyword`, both read after NFKC and ignoring letter case (ADR 0092,
 * Learned senders and keywords): as a whole word, with a word boundary on both sides
 * (`continuesWord`), for a keyword of Latin and of Chinese, Japanese or Korean writing
 * alike. So `SMBC` is in `【SMBC】`, `SMBCからのお知らせ` and `smbc.co.jp`, but not in
 * `SMBCX` or `【SMBC日興証券】`, and `楽天` is not in `【楽天銀行】`.
 */
export function codeKeywordIn(text: string, keyword: string): boolean {
  const haystack = normalizeCodeKeyword(text).toLowerCase();
  const needle = normalizeCodeKeyword(keyword).toLowerCase();
  if (needle === "") return false;
  const ends = [...needle];
  const [first, last] = [ends[0], ends.at(-1)];
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    const before = [...haystack.slice(Math.max(0, at - 2), at)].at(-1);
    const after = [...haystack.slice(at + needle.length, at + needle.length + 2)][0];
    if (!continuesWord(before, first) && !continuesWord(after, last)) return true;
  }
  return false;
}

/**
 * At most this many learned senders and keywords together; past it the oldest learned one
 * goes (ADR 0092).
 */
export const MAX_CODE_SENDERS = 300;
/**
 * At most this many UTF-8 bytes of the list's JSON, so it never pushes the 120 KiB settings
 * document over its cap: 300 usual entries take about 30 KiB, long names fewer entries.
 */
export const MAX_CODE_SENDERS_BYTES = 32 * 1024;

const listBytes = (entries: readonly LearnedCodeEntry[]) =>
  new TextEncoder().encode(JSON.stringify(entries)).length;

/**
 * The key of a learned entry: one entry per site, channel and sender, compared as the match
 * compares it, trimmed and ignoring letter case; and one per site, channel and keyword,
 * compared after NFKC and ignoring letter case. A keyword's key never equals a sender's.
 */
export const codeSenderKey = (
  entry:
    | Pick<CodeSender, "site" | "channel" | "sender">
    | Pick<CodeKeyword, "site" | "channel" | "keyword">,
): string =>
  "keyword" in entry
    ? JSON.stringify([
        entry.site,
        entry.channel,
        "keyword",
        normalizeCodeKeyword(entry.keyword).toLowerCase(),
      ])
    : JSON.stringify([entry.site, entry.channel, entry.sender.trim().toLowerCase()]);

export const codeSendersSchema = v.pipe(
  v.array(learnedCodeEntrySchema),
  v.maxLength(MAX_CODE_SENDERS),
  v.check(
    (entries) => new Set(entries.map(codeSenderKey)).size === entries.length,
    "Duplicate code senders",
  ),
  v.check((entries) => listBytes(entries) <= MAX_CODE_SENDERS_BYTES, "Too many code senders"),
);

/**
 * `entries` cut to `MAX_CODE_SENDERS` entries and `MAX_CODE_SENDERS_BYTES` by dropping the
 * oldest learned ones, senders and keywords alike, in their order. Among entries learned
 * at the same instant the one with the smaller key goes first, so every device keeps the
 * same ones.
 */
export function newestCodeSenders<Entry extends LearnedCodeEntry>(
  entries: readonly Entry[],
): Entry[] {
  if (entries.length <= MAX_CODE_SENDERS && listBytes(entries) <= MAX_CODE_SENDERS_BYTES)
    return [...entries];
  const learned = (entry: Entry) => parseInstant(entry.learnedAt) ?? -1n;
  // Sorted on a copy: packages that read the contracts compile without ES2023's toSorted.
  const oldestFirst = [...entries].sort((left, right) => {
    const [a, b] = [learned(left), learned(right)];
    if (a !== b) return a < b ? -1 : 1;
    return codeSenderKey(left) < codeSenderKey(right) ? -1 : 1;
  });
  const dropped = new Set(oldestFirst.slice(0, Math.max(0, entries.length - MAX_CODE_SENDERS)));
  let kept = entries.filter((entry) => !dropped.has(entry));
  for (const entry of oldestFirst) {
    if (listBytes(kept) <= MAX_CODE_SENDERS_BYTES) break;
    if (dropped.has(entry)) continue;
    dropped.add(entry);
    kept = kept.filter((known) => known !== entry);
  }
  return kept;
}

/**
 * An entry as it is kept: an email sender in lower case, an SMS sender trimmed, a keyword
 * normalized.
 */
function keptEntry(entry: LearnedCodeEntry): LearnedCodeEntry {
  if (isCodeKeyword(entry)) return { ...entry, keyword: normalizeCodeKeyword(entry.keyword) };
  return entry.channel === "email"
    ? { ...entry, sender: entry.sender.toLowerCase() }
    : { ...entry, sender: entry.sender.trim() };
}

/**
 * The list with `entry` learned: an entry of the same key (`codeSenderKey`) is replaced in
 * place, so only its `learnedAt` and the keyword's letter case change, and otherwise `entry`
 * is added at the end. Past `MAX_CODE_SENDERS` the oldest learned entry goes. An email
 * sender is kept in lower case, an SMS sender trimmed and a keyword normalized
 * (`normalizeCodeKeyword`).
 */
export function learnCodeSender(
  list: readonly LearnedCodeEntry[],
  entry: LearnedCodeEntry,
): LearnedCodeEntry[] {
  const learned = keptEntry(entry);
  const key = codeSenderKey(learned);
  const index = list.findIndex((known) => codeSenderKey(known) === key);
  const next = [...list];
  if (index === -1) next.push(learned);
  else next[index] = learned;
  return newestCodeSenders(next);
}
