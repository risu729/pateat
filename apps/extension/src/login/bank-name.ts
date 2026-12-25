// Whether a vault item's name is the bank that the text of one input names (ADR 0035
// amendment of 2026-12-25). The name must stand there as a whole: a page that names a longer
// one, as 三井住友信託銀行, does not name 三井住友, and where that cannot be told nothing is
// filled. The words below are of a language, never of a site or a bank.

/** The fewest letters an item's name must have. */
const MIN_NAME_LETTERS = 3;

/**
 * Words that name no bank by themselves: a name made only of these, as 銀行, 総合口座通帳,
 * 給与口座, メインバンク or "Joint account", says whose or what account it is, which a text may
 * say of any bank.
 */
const genericWords = new RegExp(
  [
    "信用金庫|信用組合|労働金庫|農業協同組合|金融機関|信託|信金|信組|労金|農協|漁協|銀行|金庫",
    "総合|普通|通常|当座|定期|貯金|預金|口座|通帳|記号|番号|支店|本店|店番|名義|残高",
    "お?支払い?|引き?落(?:と?し)?|振替|振込|クレジット|デビット|キャッシュ|カード|会員|本人|登録|利用",
    "指定|届け?|有効期限|セキュリティ|コード|暗証|入力|必須|任意|半角|全角|数字|記載|裏面|現在|確認",
    "ネット|オンライン|ログイン|地方|都市|メイン|サブ|プライマリー?|バンキング|バンク|マイ|アカウント",
    "客[様さ]ま?|家族|家計|夫婦|共同|共有|共通|個人|法人|事業|会社|仕事|自分|私|妻|夫|父|母|子ども|子供|こども",
    "ファミリー|プライベート|パーソナル|ビジネス|給与|給料|年金|生活費?|貯蓄|積立|受取|入金|出金|専用|用",
    "新規|新|旧|予備|その他|名前|氏名|情報|詳細|サービス|サイト|ページ|アプリ|の|お|ご|様",
    "bank(?:ing)?|accounts?|savings|checking|current|deposit|passbook|credit|debit|cash|card",
    "number|digits?|last|four|online|internet|login|security|code|payment|expiry|date|my|the|your",
    "main|primary|secondary|joint|shared|personal|private|family|household|business|company|corporate",
    "salary|payroll|pension|spending|bills?|customer|client|member|user|owner|husband|wife|spouse|kids?",
    "default|other|details?|info(?:rmation)?|website|mobile|app|our|and|for|of",
  ].join("|"),
  "gu",
);

/** Latin words that may stand right before a bank's name without being part of it. */
const wordsBefore = new Set(
  "a an and at by enter for from in into is my of on or our the their this to use using with your".split(
    " ",
  ),
);
/** Latin words that may stand right after one. */
const wordsAfter = new Set(
  "account accounts acct and as at checking current deposit for from in is no number of on or passbook savings that the to which you your".split(
    " ",
  ),
);

/** A run of hiragana right before a name that ends another word: a particle or a verb. */
const particleBefore =
  /^(?:[のはがをにでとやもへ]|.*(?:の|を|して|から|より|まで|では|には|または|および|もしくは|あるいは|した|れた|った|する|いる|ある|れる|なる|ない))$/u;
/** What may follow a name in Japanese: a particle, or a word of the account it holds. */
const partAfter =
  /^(?:[のはがをにでとやもへ]|から|より|まで|または|又は|および|及び|もしくは|など|等|総合|普通|通常|口座|貯金|預金|通帳|記号|番号|本支?店|支店)/u;
/** What makes a name longer also across a space. */
const longerAfter =
  /^(?:銀行|信託|信用|信金|信組|組合|金庫|カード|証券|保険|ネット|ダイレクト|グループ|ホールディングス)/u;
/** Words that say a sentence names a bank it does not mean. */
const negations =
  /以外|除[くき]|ません|できない|不可|対象外|ではな|でない|\b(?:not|no longer|cannot|except|excluding|excludes?|other than|unless|without)\b|n['']t\b/u;

/** NFKC, lower case, format characters gone and white space as one space. */
export const fold = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll(/\p{Cf}/gu, "")
    .replaceAll(/\s+/gu, " ")
    .trim();

/** The sentences of `texts`, folded, without those that say what is not meant ({@link negations}). */
export const sentencesOf = (texts: readonly string[]): string[] =>
  texts.flatMap((text) =>
    // The end of a sentence, or of a line's note.
    fold(text)
      .split(/[。!?※]|\. /u)
      .filter((sentence) => !negations.test(sentence)),
  );

/** Whether what stands before a name in its text is no part of a longer name. */
function endsBefore(before: string): boolean {
  if (/[&+] ?$|[-‐–_''.]$/u.test(before)) return false;
  const latin = /([\p{Script=Latin}\p{N}]+)( ?)$/u.exec(before);
  if (latin) return latin[2] === " " && wordsBefore.has(latin[1]!);
  if (!/[\p{L}\p{M}]$/u.test(before)) return true;
  const hiragana = /\p{Script=Hiragana}+$/u.exec(before)?.[0];
  return hiragana !== undefined && particleBefore.test(hiragana);
}

/** Whether what stands after a name in its text is no part of a longer name. */
function startsAfter(after: string): boolean {
  if (/^['']s(?![\p{L}\p{N}])/u.test(after)) return true;
  if (/^ ?[&+]|^[-‐–_''.][\p{L}\p{N}]/u.test(after)) return false;
  const latin = /^( ?)([\p{Script=Latin}\p{N}]+)/u.exec(after);
  if (latin) return latin[1] === " " && wordsAfter.has(latin[2]!);
  if (after.startsWith(" ")) return !longerAfter.test(after.slice(1));
  return !/^[\p{L}\p{M}]/u.test(after) || partAfter.test(after);
}

/**
 * Whether the item name `name` stands in one of `texts`, each a text that belongs to one
 * input: compared in NFKC without case or spaces, as a whole name ({@link endsBefore},
 * {@link startsAfter}) and in a sentence that does not say it is another one's. Never a
 * name of fewer than three letters, or one of generic words alone.
 */
export function bankNameStands(name: string, texts: readonly string[]): boolean {
  const compact = fold(name).replaceAll(" ", "");
  if ((compact.match(/\p{L}/gu)?.length ?? 0) < MIN_NAME_LETTERS) return false;
  if (!/\p{L}/u.test(compact.replaceAll(genericWords, ""))) return false;
  const pattern = new RegExp(
    [...compact].map((char) => char.replace(/[$()*+./?[\\\]^{|}-]/u, String.raw`\$&`)).join(" ?"),
    "gu",
  );
  return sentencesOf(texts).some((sentence) => {
    pattern.lastIndex = 0;
    for (let found = pattern.exec(sentence); found; found = pattern.exec(sentence)) {
      const end = found.index + found[0].length;
      if (endsBefore(sentence.slice(0, found.index)) && startsAfter(sentence.slice(end)))
        return true;
      pattern.lastIndex = found.index + 1;
    }
    return false;
  });
}
