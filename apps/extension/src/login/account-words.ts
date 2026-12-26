import { isSsoFieldName } from "@pateat/contracts";
import { fold, sentencesOf } from "./bank-name";

// The words that say a bank account's number, and those that say another one (ADR 0035
// amendment of 2026-12-25): of a vault item's custom field by its name, and of a page's input
// by its own texts. Where that cannot be told, neither is taken. The words are of a language,
// never of a site.

/** A name's words that say a bank account's number, in a name folded by {@link nameWords}. */
const numberPhrases =
  /(?:口座|記号|通帳) ?の? ?番号|(?<![a-z])(?:account|acct|a\/c) ?(?:(?:number|num|no)(?![a-z])|#)/gu;
/** What else such a name may hold: words of a bank and of its accounts, and of no other number. */
const harmlessWords =
  /ゆうちょ|銀行|総合|普通|通常|当座|貯金|預金|口座|通帳|の|(?<![a-z])(?:bank|savings|checking|passbook)(?![a-z])/gu;
/** Words that make an item's own name say another number beside 番号, as みどりカード. */
const otherNames = /カード|会員|証券|保険|card|member/u;

/** A field's or an item's name with its separators as single spaces. */
const nameWords = (name: string) =>
  fold(name)
    .replaceAll(/[ ・.:_-]+/gu, " ")
    .trim();

/** The item's own name, and it without the word for a bank at its end, longest first. */
function ownNames(item: string): string[] {
  const whole = nameWords(item);
  if (otherNames.test(whole)) return [];
  const short = whole.replace(/ ?(?:銀行|信用金庫|信用組合|労働金庫|信金|信組|労金|bank)$/u, "");
  return [whole, short].filter((name) => (name.match(/\p{L}/gu)?.length ?? 0) >= 2);
}

/**
 * Whether the name of a custom field of the item `item` says that it holds a bank account's
 * number: all of it must be known. Outside brackets that is 番号 alone, or one phrase for such
 * a number, as 口座番号, 記号番号, 通帳番号 or "account number", with only
 * {@link harmlessWords} and the item's own name beside it. A note in brackets may hold only
 * the same words. Any other word, as of a PIN, a member or a note, refuses the name.
 */
export function namesAccountNumber(name: string | null, item: string): boolean {
  if (!name || isSsoFieldName(name)) return false;
  const own = ownNames(item);
  const rest = (text: string) =>
    own
      .reduce((left, known) => left.replaceAll(known, " "), text)
      .replaceAll(harmlessWords, " ")
      .trim();
  /** How many phrases a part holds, none where it holds another word too. */
  const phrases = (text: string) => {
    const found = text.match(numberPhrases)?.length ?? 0;
    return rest(text.replaceAll(numberPhrases, " ")) ? undefined : found;
  };
  const notes: string[] = [];
  const outside = nameWords(name)
    .replaceAll(/\(([^()]*)\)|\[([^[\]]*)\]|【([^【】]*)】/gu, (_note, ...parts: unknown[]) => {
      notes.push(parts.slice(0, 3).find((part) => typeof part === "string") as string);
      return " ";
    })
    .replaceAll(/ +/gu, " ")
    .trim();
  if (notes.some((note) => !note.trim() || phrases(note) === undefined)) return false;
  return outside === "番号" || phrases(outside) === 1;
}

/** Whose number an input may ask the end of instead, in Japanese and in English. */
const otherOwners =
  "会員|客様|客さま|顧客|契約者?|利用者|ユーザー|カード|電話|携帯|暗証|免許証?|証券|保険証?|マイナンバー|個人";
const otherOwnersLatin =
  "(?:card|member(?:ship)?|customer|client|user|phone|telephone|mobile|contract|policy|login)";

/** Words that say a bank account, in a text folded by `fold`, spaces in Japanese aside. */
const accountWords = new RegExp(`口座|記号番号|通帳|(?<!${otherOwnersLatin} )\\baccounts?\\b`, "u");
/** Words that name another number. */
const otherNumbers = new RegExp(
  `(?:${otherOwners})の?(?:番号|no|id)|\\b${otherOwnersLatin}(?:'s)?(?: account)?(?:'s)? (?:numbers?|no|num|id)\\b`,
  "u",
);
/** The last four digits as a page asks for them; the observed text hides its own numbers. */
const lastFour = String.raw`(?:下|末尾|最後|最終)の?(?:4|\[number\]|四)桁`;
const lastFourLatin = String.raw`last (?:4|four|\[number\]) (?:digits?|numbers?)`;
/**
 * Words that ask for the last four digits of a bank account's number itself, as one run, and
 * do not show them (口座番号下4桁：1234).
 */
const accountEnd = new RegExp(
  [
    // 口座番号下4桁, 記号番号（半角）の末尾4桁, 口座の下4桁
    `(?:(?:口座|通帳)の?(?:記号)?(?:番号)?|記号・?番号)(?:[(\\[【][^)\\]】]{0,40}[)\\]】])?[の:,、(\\[【]*${lastFour}`,
    // Last 4 digits of your card's bank account number
    String.raw`\b${lastFourLatin} (?:of|on|from|in) (?:(?:the|your|a|this|my|registered|linked|bank|payment|savings|checking|${otherOwnersLatin}'s) )*account(?: (?:number|no\.?))?(?![a-z]|'| (?:holder|owner|name|user|id))`,
    // Account number (last 4 digits)
    String.raw`\baccount(?: (?:number|no\.?))?[ :,-]*[([]?${lastFourLatin}\b`,
  ]
    .map((asked) => `(?:${asked})(?![ :)\\]】([【「はが]*(?:\\[number\\]|number\\]|[\\d*]))`)
    .join("|"),
  "gu",
);
/** An account's number said without its last digits, or shown as an example (記号：… 番号…). */
const accountNumber =
  /記号:?(?:\[number\]|\d*)[、,]?番号:?(?:\[number\]|\d+)|(?:口座|記号|通帳)・?の?(?:記号)?番号|\baccount (?:number|no\.?)(?![a-z])/gu;
/** What still asks for a number or a secret in a label once the account's own words are out. */
const anotherAsked =
  /番号|桁|月日|暗証|暗唱|合言葉|パス(?:ワード|コード)|コード|\b(?:numbers?|digits?|pin|passcodes?|passwords?|codes?|birth|id)\b/u;
/** A label that says only which digits are asked, as 下4桁 beside an explanation. */
const onlyEnd = new RegExp(`${lastFour}|\\b${lastFourLatin}\\b`, "gu");
/** Words that ask for the last digits of another number or of a card. */
const otherEnds = new RegExp(
  [
    // 会員番号下4桁, カード番号（半角）の末尾4桁, カードの最後の4桁
    `(?:${otherOwners})(?:の?(?:番号|no\\.?|id))?(?:[(\\[【][^)\\]】]{0,40}[)\\]】])?[の:,、(\\[【]?(?:下|末尾|最後|最終)の?(?:\\d|\\[number\\]|[一二三四五六])桁`,
    // Last 4 digits of your card number
    `\\blast (?:\\S{1,20} )?(?:digits?|numbers?) (?:of|on|from|in) (?:(?:the|your|a|this|my|registered|credit|debit) )*${otherOwnersLatin}\\b(?!(?:'s)? (?:bank|payment) )`,
    // Card number (last 4 digits)
    `(?:^(?:credit |debit )?${otherOwnersLatin}|\\b${otherOwnersLatin}(?:'s)?(?: account)? (?:number|no\\.?|id))[ :,-]*[([]?last (?:\\S{1,20} )?digits?\\b`,
  ].join("|"),
  "u",
);

/** A folded text without the spaces beside a Japanese letter, which part no words. */
const words = (text: string) =>
  text.replaceAll(
    /(?<=[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}ー]) | (?=[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}])/gu,
    "",
  );
const says = (pattern: RegExp, texts: readonly string[]) =>
  texts.some((text) => pattern.test(words(fold(text))));
const saysAccount = (texts: readonly string[]) =>
  sentencesOf(texts).some((sentence) => accountWords.test(words(sentence)));

/** A label that says how to write, not what is asked. */
const howToWrite = /^(?:[\p{P}\p{S}\s]|必須|任意|半角|数字|入力|required|optional)*$/u;

/** What a label asks: an account's last four digits, something else too, or neither. */
function labelAsks(label: string): "account" | "other" | undefined {
  const text = words(fold(label));
  const rest = text.replaceAll(accountEnd, " ").replaceAll(accountNumber, " ");
  // Its last digits are the explanation's only where nothing beside them says whose.
  let bare = false;
  const left = rest.replaceAll(onlyEnd, (end, at: number) => {
    const whose =
      /[\p{L}\p{N}][ ([【]*の?$/u.test(rest.slice(0, at)) ||
      /^ (?:of|on|from|in)\b/u.test(rest.slice(at + end.length));
    bare ||= !whose;
    return whose ? end : " ";
  });
  if (anotherAsked.test(left.replaceAll(/\[number\]/gu, " "))) return "other";
  return bare || text.search(accountEnd) >= 0 ? "account" : undefined;
}

/**
 * Whether an input asks for the last four digits of a bank account's number, by its own
 * texts and its `labels` among them (`ownInputTexts`): one of them must ask for just that in
 * one run of words, as 口座番号下4桁 or "last 4 digits of your account", in no sentence that
 * excludes it. Where labels say what is asked, one of them must ask for those digits, as an
 * explanation may only show the account, and none for another number, a secret, a date or
 * other digits ({@link labelAsks}). An explanation may mention another number where the
 * label names the account itself; else nothing may ask for the end of another one.
 */
export function asksAccountDigits({
  labels,
  texts,
}: {
  labels: readonly string[];
  texts: readonly string[];
}): boolean {
  if (!sentencesOf(texts).some((sentence) => words(sentence).search(accountEnd) >= 0)) return false;
  const named = labels.filter((label) => !howToWrite.test(words(fold(label))));
  const asked = named.map(labelAsks);
  if (asked.includes("other") || (named.length && !asked.includes("account"))) return false;
  if (says(otherEnds, labels) || says(otherNumbers, labels)) return false;
  return saysAccount(labels) || !says(otherEnds, texts);
}

/** 記号番号, the number in a ゆうちょ passbook, said in a name or a text. */
const symbolNumber = "記号 ?[の・と]? ?番号";
const saysSymbolNumber = new RegExp(symbolNumber, "u");
/** 口座番号, or an account number in English, in a name that says an account's number. */
const saysPlainNumber = /口座 ?の? ?番号|(?<![a-z])(?:account|acct|a\/c)/u;
/** What a last-four request may have between the number it means and 下4桁. */
const beforeEnd = String.raw`(?:[(\[【][^)\]】]{0,40}[)\]】])?[の:,、(\[【]*`;
const symbolEnd = new RegExp(`${symbolNumber}${beforeEnd}${lastFour}`, "u");
const plainEnd = new RegExp(`口座の?番号${beforeEnd}${lastFour}`, "u");
const latinEnd = new RegExp(`\\b${lastFourLatin}\\b`, "u");
/** Whether a sentence asks for the 口座番号's last four digits; English has the one word. */
const asksPlainEnd = (sentence: string) =>
  plainEnd.test(sentence) || (latinEnd.test(sentence) && /\baccount\b/u.test(sentence));
/** Any sign that a page may mean a passbook's number, however it words it. */
const mentionsSymbol = /記号|通帳の?番号|symbol|kigo/u;

/** Words that offer a choice between two numbers. */
const eitherOne = /または|又は|もしくは|若しくは|あるいは|或いは|いずれ|どちら|でも|\bor\b/u;

/**
 * Whether a sentence asks for the 記号番号's last four digits and not for the 口座番号's. A
 * row's text runs its heading and the explanation below it together, parted by a space: the
 * explanation counts beside a heading that asks for the 口座番号's, unless they are a choice.
 */
function asksSymbolEnd(sentence: string): boolean {
  if (!asksPlainEnd(words(sentence))) return symbolEnd.test(words(sentence));
  return (
    !eitherOne.test(sentence) &&
    sentence.split(" ").some((part) => symbolEnd.test(part) && !plainEnd.test(part))
  );
}

/**
 * Which of an account's two numbers an input's texts ask the end of: its passbook's 記号番号
 * where a sentence asks for that ({@link asksSymbolEnd}), the 口座番号 where one does and
 * nothing anywhere mentions the other, also not to exclude it. Else it cannot be told.
 */
function askedKind(texts: readonly string[]): "symbol" | "plain" | undefined {
  const sentences = sentencesOf(texts);
  if (sentences.some(asksSymbolEnd)) return "symbol";
  if (says(mentionsSymbol, texts)) return undefined;
  return sentences.some((sentence) => asksPlainEnd(words(sentence))) ? "plain" : undefined;
}

/**
 * Whether the account number that a custom field's `name` says ({@link namesAccountNumber})
 * may be the one the input's `texts` ask for. One account can have two that end differently:
 * the 記号番号 of its passbook, and the 口座番号 for transfers from other banks. A field named
 * only for one of them does not fit texts that ask for the other ({@link askedKind}). A name
 * that says both or neither, as 番号 alone, always fits, and so does any where that cannot
 * be told.
 */
export function fitsAccountNumber(name: string | null, texts: readonly string[]): boolean {
  const own = nameWords(name ?? "");
  const symbol = saysSymbolNumber.test(own);
  if (symbol === saysPlainNumber.test(own)) return true;
  const asked = askedKind(texts);
  return asked === undefined || symbol === (asked === "symbol");
}
