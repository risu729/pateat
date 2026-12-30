import { autocompleteTokens } from "../page/targets";
import { queryAll, readingPage } from "../page/shadow";
import { enabled, fillTypes, presence } from "./extract-controls";
import { fieldLabel } from "./extract-labels";

// A document's local card hint (ADR 0035 amendment of 2026-12-11, "both"): an input marked
// with a card's `autocomplete` token, or one whose own texts hold a card word, read in the
// document that holds it. It decides only whether the document is worth describing for the
// card judgement; the judgement itself decides which inputs take a card. No list of
// payment-provider hosts is read (ADR 0033), and nothing here leaves the document.

/**
 * English card words, each a run of whole words of an input's text after NFKC, case
 * folding and splitting at `camelCase`, digits and punctuation: `cardNumber`, `cc-number`
 * and `Card number` read `card number`, `cvv2` reads `cvv 2` and `MM/YY` reads `mm yy`. A
 * word is never matched inside another, so `exp` is no part of `export`. A card's primary
 * account number counts only as `card pan` (`cardPan`, `card_pan`): `PAN` alone, or a
 * `PAN card`, is India's tax ID.
 */
const englishWords = [
  "card number",
  "cardnumber",
  "card no",
  "cardno",
  "card num",
  "cardnum",
  "cc number",
  "ccnumber",
  "cc num",
  "ccnum",
  "card pan",
  "expiry",
  "expirydate",
  "expiration",
  "expirationdate",
  "exp",
  "expdate",
  "mm yy",
  "mm yyyy",
  "valid thru",
  "cvc",
  "cvv",
  "cvn",
  "csc",
  "ccv",
  "security code",
  "securitycode",
  "card verification",
  "card security",
  "cc verification",
  "cardholder",
  "card holder",
  "cardholdername",
  "name on card",
  "nameoncard",
  "cc name",
] as const;

/** Japanese card words, matched anywhere in the text after NFKC, as Japanese has no spaces. */
const japaneseWords = [
  "カード番号",
  "有効期限",
  "セキュリティコード",
  "カード名義",
  "名義人",
] as const;

/**
 * Words that say an input is for another number or date than a payment card's, English
 * ones as whole words: points, a membership, a gift card, an IC card, a My Number card,
 * India's PAN card (a tax ID's) or a bank account; a code sent for a sign-in, as "the
 * security code we sent by SMS" or a one-time password (`one time`, `otp`, `sent`, `sms`,
 * ワンタイム); and a passport's, a driving licence's or a password's expiry (`passport`,
 * `license`, `licence`, `password expiry`, パスポート, 免許, パスワード有効期限).
 */
const otherCards = {
  english: [
    "ic",
    "gift",
    "one time",
    "onetime",
    "otp",
    "sent",
    "sms",
    "passport",
    "license",
    "licence",
    "password expiry",
    "password expiration",
    "pan card",
  ],
  japanese: [
    "ポイント",
    "会員",
    "ギフト",
    "マイナンバー",
    "口座",
    "ワンタイム",
    "パスポート",
    "免許",
    "パスワード有効期限",
  ],
} as const;

/**
 * Words that name a sign-in's verification code (`verification code`, 認証, 確認コード),
 * unless the same text holds a card's security code word ({@link cvcWords}): "CVV /
 * Verification code" and 本人認証用セキュリティコード are a card's, 「認証コード」 is not.
 */
const signInCodes = {
  english: ["verification code"],
  japanese: ["認証", "確認コード"],
} as const;

/** A card's security code words, which keep {@link signInCodes} off a card's own code. */
const cvcWords = {
  english: [
    "cvc",
    "cvv",
    "cvn",
    "csc",
    "ccv",
    "security code",
    "securitycode",
    "card verification",
    "card security",
    "cc verification",
  ],
  japanese: ["セキュリティコード"],
} as const;

/** Whether `text` holds a card's security code word ({@link cvcWords}). */
const cvcWordsIn = (text: string): boolean =>
  cvcEnglishPattern.test(words(text)) ||
  cvcWords.japanese.some((word) => text.normalize("NFKC").includes(word));

const englishPattern = new RegExp(` (?:${englishWords.join("|")}) `, "u");
const otherEnglishPattern = new RegExp(` (?:${otherCards.english.join("|")}) `, "u");
const signInEnglishPattern = new RegExp(` (?:${signInCodes.english.join("|")}) `, "u");
const cvcEnglishPattern = new RegExp(` (?:${cvcWords.english.join("|")}) `, "u");

/**
 * A text's words, as {@link englishWords} reads them: NFKC, split before an upper-case
 * letter after a lower-case one (`cardNumber`) or before the last of a run of capitals
 * followed by a lower-case letter (`CCNumber`), lower-cased, and cut into runs of Latin
 * letters, digits and other letters, each word with a space on each side.
 */
function words(text: string): string {
  const split = text
    .normalize("NFKC")
    .replace(/(\p{Ll})(?=\p{Lu})/gu, "$1 ")
    .replace(/(\p{Lu})(?=\p{Lu}\p{Ll})/gu, "$1 ")
    .toLowerCase();
  const runs = split.match(/[a-z]+|[0-9]+|[^\sa-z0-9\p{P}\p{S}]+/gu) ?? [];
  return ` ${runs.join(" ")} `;
}

/**
 * Whether `text` holds a card word: an English one ({@link englishWords}) as whole words,
 * or a Japanese one anywhere ({@link japaneseWords}).
 */
export function cardWordsIn(text: string): boolean {
  const normalized = text.normalize("NFKC");
  return (
    englishPattern.test(words(text)) || japaneseWords.some((word) => normalized.includes(word))
  );
}

/**
 * Whether `text` names another card than a payment card, a sign-in code or another
 * document's expiry ({@link otherCards}); a verification code ({@link signInCodes}) only
 * when the text holds no card security code word ({@link cvcWords}).
 */
export function otherCardIn(text: string): boolean {
  const normalized = text.normalize("NFKC");
  const read = words(text);
  if (
    otherEnglishPattern.test(read) ||
    otherCards.japanese.some((word) => normalized.includes(word))
  ) {
    return true;
  }
  const signInCode =
    signInEnglishPattern.test(read) ||
    signInCodes.japanese.some((word) => normalized.includes(word));
  return signInCode && !cvcWordsIn(text);
}

/**
 * Whether texts of one input hint at a card (the decision's local rule): one of them holds
 * a card word and none names another card, a sign-in code or another document's expiry,
 * such as ポイントカード番号, a gift card's number, "Security code sent by SMS" or
 * パスポート有効期限.
 */
export function cardHintIn(texts: readonly (string | null | undefined)[]): boolean {
  const shown = texts.filter((text): text is string => Boolean(text));
  return shown.some(cardWordsIn) && !shown.some(otherCardIn);
}

/** The sign-in tokens that say an input takes no card detail, whatever its texts say. */
const signInTokens = new Set([
  "username",
  "email",
  "current-password",
  "new-password",
  "one-time-code",
  "webauthn",
]);

/**
 * Whether `input` hints at a card: its `autocomplete` names a card field (`cc-*`), or,
 * unless it names a sign-in field, its own texts do ({@link cardHintIn}): its label (as
 * `fieldLabel` reads it, `aria-label` included), placeholder, `name`, `id`, `data-testid`
 * and `data-test`.
 */
export function cardHintInput(input: HTMLInputElement | HTMLSelectElement): boolean {
  const tokens = autocompleteTokens(input);
  if (tokens.some((token) => token.startsWith("cc-"))) return true;
  if (tokens.some((token) => signInTokens.has(token))) return false;
  return cardHintIn(inputTexts(input));
}

/** The texts of one input a hint is read from ({@link cardHintInput}). */
function inputTexts(input: HTMLInputElement | HTMLSelectElement) {
  const attributes = ["name", "id", "data-testid", "data-test"].map((name) =>
    input.getAttribute(name),
  );
  const placeholder = input instanceof HTMLInputElement ? input.placeholder : undefined;
  return [...attributes, placeholder, fieldLabel(input)];
}

/**
 * Whether `input`, one that hints at a card ({@link cardHintInput}), hints at a card's
 * security code: by its `cc-csc` token, or without a card token by a security code word
 * ({@link cvcWords}) in one of its texts.
 */
export function cardCodeHintInput(input: HTMLInputElement): boolean {
  const tokens = autocompleteTokens(input);
  if (tokens.some((token) => token.startsWith("cc-"))) return tokens.includes("cc-csc");
  return (
    cardHintInput(input) &&
    inputTexts(input).some((text) => typeof text === "string" && cvcWordsIn(text))
  );
}

/**
 * The inputs and selects of `document` that hint at a card ({@link cardHintInput}), shadow
 * trees included: text, email, tel, number and password inputs and single-choice selects
 * that show and are enabled.
 */
export function cardHintInputs(document: Document): (HTMLInputElement | HTMLSelectElement)[] {
  return readingPage(() =>
    queryAll<HTMLInputElement | HTMLSelectElement>(document, "input, select").filter(
      (input) =>
        (input instanceof HTMLSelectElement
          ? !input.multiple
          : fillTypes[input.type] !== undefined) &&
        enabled(input) &&
        presence(input) === "visible" &&
        cardHintInput(input),
    ),
  );
}

/** Whether `document` shows an input that hints at a card ({@link cardHintInputs}). */
export const showsCardHint = (document: Document) => cardHintInputs(document).length > 0;

/**
 * Whether an input of the page is a card's: its token names a card's detail (`cc-*`), or its
 * texts name a card's security code while the page asks for another of the card's details.
 * Without one, a site's own mailed code may have that name (「セキュリティコード」).
 */
export function cardInputs(document: Document): (input: HTMLInputElement) => boolean {
  const hinted = cardHintInputs(document);
  const code = (input: Element) => input instanceof HTMLInputElement && cardCodeHintInput(input);
  const asksCard = hinted.some((input) => !code(input));
  return (input) =>
    autocompleteTokens(input).some((token) => token.startsWith("cc-")) || (asksCard && code(input));
}
