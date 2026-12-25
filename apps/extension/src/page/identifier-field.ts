import { observedAutocompleteTokens } from "@pateat/contracts";
import { fieldLabel, groupLabel } from "../observation/extract-labels";
import { codeFieldSource } from "./code-source";
import { pageAsksForCode } from "./code-step";
import { visible } from "./code-submission";
import { autocompleteTokens } from "./targets";
import { closestAcross, formOf, inputsOf, queryAll } from "./shadow";
import { groupStem, splitGroups } from "./split-identifier";
import { fillTouched } from "./fill-edits";
import { presence } from "./presence";

/**
 * Words that name an account identifier (ADR 0016), matched as whole words of an input's
 * name, id, placeholder, `aria-label` or label: `e-mail` and `loginId` split into words
 * first. Japanese words match anywhere, as in `ログインID`.
 */
const identifierWords = new Set([
  "email",
  "mail",
  "user",
  "username",
  "userid",
  "login",
  "loginid",
  "account",
  "id",
]);
const identifierParts = ["メール", "ユーザー", "ログイン", "アカウント"];
/**
 * A number an account is known by (#1435): the whole word `number`, or `番号` anywhere,
 * as in `お客さま番号`, `会員番号` or "Customer number", unless it is a phone, card, PIN or
 * verification number: a word of `numberOthers` right before `number`, or a part of
 * `numberOtherParts` right before `番号`, in any of the input's texts, or such a word or
 * part anywhere in its name or id, as `name="tel"`. Only the word right before counts in
 * the texts, which can be a whole sentence, such as `お客さま番号を確認のうえ入力`.
 */
const numberOthers: ReadonlySet<string> = new Set([
  "phone",
  "telephone",
  "tel",
  "mobile",
  "cell",
  "card",
  "pin",
  "code",
  "verification",
  "security",
]);
const numberOtherParts = ["電話", "携帯", "カード", "暗証", "認証", "確認"];
const numberOtherPhrase = new RegExp(`(?:${numberOtherParts.join("|")})番号`, "u");
/**
 * The words that name whose number it is, right before `number` or `番号`, which a `number`
 * or `tel` input needs (`holderNumberNamed`): "Customer number", `お得意様番号`.
 */
const holderWords: ReadonlySet<string> = new Set([
  "customer",
  "client",
  "member",
  "membership",
  "subscriber",
  "user",
  "student",
  "employee",
  "flyer",
]);
const holderPhrase =
  /(?:客(?:様|さま)|得意(?:様|さま)|会員|顧客|契約者?|加入者|利用者|ユーザー|社員|職員|従業員|学籍)(?:様|さま)?番号/u;
/** Words of a field that is not a sign-in identifier, such as a search or newsletter box. */
const otherWords = new Set([
  "search",
  "coupon",
  "promo",
  "tracking",
  "order",
  "newsletter",
  "subscribe",
  "zip",
  "postal",
]);
const otherParts = ["検索", "クーポン", "注文", "追跡", "メルマガ", "マガジン", "購読", "郵便"];
/**
 * Words that name the answer to a secret question (ADR 0035), matched as the identifier
 * words are (`secretAnswer` splits into words): a word of `secretWords` and one of
 * `answerWords` in the same text, so a survey's or contact form's "answer" alone does not
 * count. Japanese phrases match anywhere.
 */
const secretWords: ReadonlySet<string> = new Set(["secret", "security", "memorable", "challenge"]);
const answerWords: ReadonlySet<string> = new Set(["answer", "question", "word", "phrase"]);
/**
 * The Japanese phrases, read on kana-folded text (`kanaFolded`): the secret question or its
 * answer (`秘密の質問`, `秘密のこたえ`, `ひみつの答え`, `秘密の言葉`), a question's answer
 * (`質問の回答`, `質問への答え`, `しつもんのこたえ`) and the passphrase (`合言葉`, `合い言葉`,
 * `あいことば`), each in kanji or kana.
 */
const answerPhrase =
  /(?:秘密|ひみつ)の(?:質問|しつもん|答|こたえ|回答|解答|かいとう|言葉|ことば)|(?:質問|しつもん)(?:へ)?の(?:答|こたえ|回答|かいとう)|合い?言葉|あいことば/u;
/**
 * `text` folded for the Japanese phrases: NFKC, so half-width katakana is full-width, then
 * katakana as hiragana, so `秘密のコタエ` and `秘密のこたえ` read alike.
 */
function kanaFolded(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u30A1-\u30F6]/gu, (kana) => String.fromCodePoint(kana.codePointAt(0)! - 0x60));
}
/** Whether `text` names the answer to a secret question, by its words or a Japanese phrase. */
function namesAnswer(text: string): boolean {
  const found = words(text);
  if (found.some((word) => secretWords.has(word)) && found.some((word) => answerWords.has(word)))
    return true;
  return answerPhrase.test(kanaFolded(text));
}

/** Text-like input types, of which a page asking for an identifier alone shows one. */
const textTypes = new Set(["text", "email", "tel", "number", "url"]);

function words(text: string): string[] {
  return text
    .normalize("NFKC")
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** The texts that describe an input: its name, id, placeholder, `aria-label` and labels. */
function descriptions(input: HTMLInputElement): string[] {
  return [
    input.name,
    input.id,
    input.placeholder,
    input.getAttribute("aria-label") ?? "",
    ...[...(input.labels ?? [])].map((label) => label.textContent ?? ""),
  ];
}

/** Whether `text` holds a whole word of `whole` or, anywhere, a part of `parts`. */
function holds(text: string, whole: ReadonlySet<string>, parts: readonly string[]): boolean {
  const folded = text.normalize("NFKC");
  return words(text).some((word) => whole.has(word)) || parts.some((part) => folded.includes(part));
}

function names(input: HTMLInputElement, whole: ReadonlySet<string>, parts: readonly string[]) {
  return descriptions(input).some((text) => holds(text, whole, parts));
}

/**
 * Whether `texts` name a number an account is known by (see `numberOthers`): one names a
 * number and none names a phone, card, PIN or verification number.
 */
function namesNumber(texts: readonly string[]): boolean {
  let number = false;
  for (const text of texts) {
    const found = words(text);
    const folded = text.normalize("NFKC");
    if (
      numberOtherPhrase.test(folded) ||
      found.some((word, at) => word === "number" && numberOthers.has(found[at - 1] ?? ""))
    )
      return false;
    if (found.includes("number") || folded.includes("番号")) number = true;
  }
  return number;
}

/**
 * Whether the page's only text input names an identifier: by its own texts
 * (`descriptions`), or else by the label the page's observation gives it (`fieldLabel`),
 * which falls back to the text that labels it by layout, as the heading `お客さま番号`
 * right above an input with no `<label>` does (#1435). That label must hold no word of
 * another kind of field, as `郵便番号` does.
 */
function identifierNamed(input: HTMLInputElement): boolean {
  const own = descriptions(input);
  if (own.some((text) => holds(text, identifierWords, identifierParts))) return true;
  const other = [input.name, input.id].some((text) => holds(text, numberOthers, numberOtherParts));
  if (!other && namesNumber(own)) return true;
  const label = fieldLabel(input);
  if (label === undefined || holds(label, otherWords, otherParts)) return false;
  return holds(label, identifierWords, identifierParts) || (!other && namesNumber([...own, label]));
}

/**
 * Whether `texts` name the number of a customer or member (`holderWords`, `holderPhrase`),
 * and none a phone, card, PIN or verification number.
 */
function namesHolderNumber(texts: readonly string[]): boolean {
  return (
    namesNumber(texts) &&
    texts.some(
      (text) =>
        holderPhrase.test(text.normalize("NFKC")) ||
        words(text).some(
          (word, at, all) => word === "number" && holderWords.has(all[at - 1] ?? ""),
        ),
    )
  );
}

/** A label that only heads a sign-in form, as the heading `ログイン` right above its input does. */
const signInHeading = /^(?:会員)?(?:ログイン|サインイン|log[\s-]?in|sign[\s-]?in)$/iu;

/**
 * Whether the page's only text input, a `number` or `tel` one, asks for the number a
 * customer or member is known by (ADR 0016 amendment of 2026-12-24), as JAL Pay's
 * `<input type="number" name="jmbNumber">` labelled `JMBお得意様番号` (#2261): by its label
 * or placeholder, else by the text that labels it by layout, else, when no text says what it
 * asks for (at most a `signInHeading`), by its name or id. Unlike a text input's, its words
 * must say whose number it is, since these types also take quantities, phone numbers, bank
 * accounts and codes; and an input whose page says where its code comes from, or asks for
 * one, never counts.
 */
function holderNumberNamed(input: HTMLInputElement): boolean {
  const [name = "", id = "", ...own] = descriptions(input);
  if ([name, id].some((text) => holds(text, numberOthers, numberOtherParts))) return false;
  const label = (fieldLabel(input) ?? "").trim();
  const unsaid =
    own.every((text) => !text.trim() || text.trim() === label) &&
    (!label || signInHeading.test(label.normalize("NFKC")));
  const named = unsaid
    ? namesHolderNumber([name, id])
    : namesHolderNumber([...own, label]) &&
      (namesHolderNumber(own) || !holds(label, otherWords, otherParts));
  return named && codeFieldSource(input) === undefined && !pageAsksForCode(input.ownerDocument);
}

/**
 * Whether an identifier split over several inputs (ADR 0089) names an identifier, as
 * `identifierNamed` reads one input: by its parts' own texts and their shared name or id
 * without the numbers (`groupStem`), as `tel` of `tel1` to `tel3`, or else by the text that
 * labels the group by layout (`groupLabel`). A word of another kind of field, as `zip`, in
 * any of them leaves it out.
 */
export function groupNamed(group: readonly HTMLInputElement[]): boolean {
  const stem = groupStem(group);
  const own = [stem, ...group.flatMap(descriptions)];
  if (own.some((text) => holds(text, otherWords, otherParts))) return false;
  if (own.some((text) => holds(text, identifierWords, identifierParts))) return true;
  const other = [stem, ...group.flatMap((input) => [input.name, input.id])].some((text) =>
    holds(text, numberOthers, numberOtherParts),
  );
  if (!other && namesNumber(own)) return true;
  const label = groupLabel(group);
  if (label === undefined || holds(label, otherWords, otherParts)) return false;
  return holds(label, identifierWords, identifierParts) || (!other && namesNumber([...own, label]));
}

/**
 * The HTML autofill field names, which mark an input for something; `on`, `off`, the
 * section, shipping, billing and contact prefixes and other tokens do not.
 */
const fieldNames: ReadonlySet<string> = new Set([
  ...observedAutocompleteTokens,
  "transaction-currency",
  "transaction-amount",
  "language",
  "url",
  "photo",
  "impp",
]);

function writable(input: HTMLInputElement): boolean {
  return visible(input) && !input.matches(":disabled") && !input.readOnly;
}

/** A search box, by its type, its landmark or its words. */
function searchField(input: HTMLInputElement): boolean {
  return (
    input.type === "search" ||
    closestAcross(input, "search, [role='search' i]") !== null ||
    names(input, otherWords, otherParts)
  );
}

/** Whether the input's form also asks for a new password: a sign-up form. */
function signUpForm(input: HTMLInputElement): boolean {
  // Its inputs include those tied to it by a `form` attribute and those in its components'
  // shadow trees (ADR 0070).
  const form = formOf(input);
  return (
    form !== null &&
    inputsOf(form, input.ownerDocument).some((element) =>
      autocompleteTokens(element).includes("new-password"),
    )
  );
}

/**
 * Whether the page asks for an account identifier alone (ADR 0016, owner decisions
 * 2026-10-12), and how: `sole` when the input is the page's only text-like one, `email`
 * for an email input beside others. An input counts when it is visible and writable and
 * either an email input by its type or `autocomplete`, or the page's only text-like
 * input with no autofill field name among its `autocomplete` tokens (so `off`, or a
 * value Chrome ignores such as `chrome-off`, still counts) and a word of its name, id,
 * placeholder, `aria-label` or label, or else of the text that labels it by layout, that
 * names an identifier or a number an account is known by; a `number` or `tel` input counts
 * for a customer or member number alone (`holderNumberNamed`). A search box, or an
 * input with a word of a coupon, order, tracking, postal or newsletter field, neither
 * counts nor is counted beside one, and an input in a sign-up form never counts. Only
 * the page's own markup is read, never a value. An identifier split over several inputs
 * (`splitGroups`, ADR 0089) counts as one input: such a group alone on the page, with no
 * autofill field name on any part, is `sole` when it names an identifier (`groupNamed`).
 */
export function identifierInput(document: Document): "sole" | "email" | undefined {
  const inputs = queryAll<HTMLInputElement>(document, "input").filter(
    (input) => textTypes.has(input.type) && writable(input) && !searchField(input),
  );
  const emails = inputs.filter(
    (input) =>
      (input.type === "email" || autocompleteTokens(input).includes("email")) && !signUpForm(input),
  );
  if (emails.length) return inputs.length === 1 ? "sole" : "email";
  const sole = soleIdentifier(inputs, document);
  return sole && !signUpForm(sole[0]!) ? "sole" : undefined;
}

/**
 * The one identifier `inputs`, the text inputs counted, ask for by its words alone: their only
 * input, or the parts of one split over several (ADR 0089). `undefined` when several inputs
 * are left, one has an autofill field name, or no words name an identifier.
 */
function soleIdentifier(
  inputs: readonly HTMLInputElement[],
  document: Document,
): readonly HTMLInputElement[] | undefined {
  // An identifier split over several inputs counts as one input, its first (ADR 0089).
  const groups = splitGroups(document).filter((group) =>
    group.every((input) => inputs.includes(input)),
  );
  const counted = inputs.filter(
    (input) => !groups.some((group) => group.includes(input) && group[0] !== input),
  );
  if (counted.length !== 1) return undefined;
  const [input] = counted as [HTMLInputElement];
  const unmarked = (field: HTMLInputElement) =>
    !autocompleteTokens(field).some((token) => fieldNames.has(token));
  const group = groups.find((entry) => entry[0] === input);
  if (group) return group.every(unmarked) && groupNamed(group) ? group : undefined;
  if (!unmarked(input)) return undefined;
  const named =
    input.type === "text"
      ? identifierNamed(input)
      : (input.type === "number" || input.type === "tel") && holderNumberNamed(input);
  return named ? counted : undefined;
}

/**
 * Words of a text input a sign-in form shows beside the account the site already knows: an
 * optional one, a shop's or bank branch's, the characters of a CAPTCHA, a device's name and
 * a second factor.
 */
const besideWords = new Set([
  "optional",
  "branch",
  "store",
  "shop",
  "captcha",
  "device",
  "otp",
  "verification",
]);
const besideParts = [
  "任意",
  "省略",
  "支店",
  "店舗",
  "店番",
  "店名",
  "画像",
  "端末",
  "デバイス",
  "認証",
  "確認コード",
  "ワンタイム",
];
/** `identifierWords` and `identifierParts` but the word for signing in (`namesAccount`). */
const accountWords: ReadonlySet<string> = new Set(
  [...identifierWords].filter((word) => word !== "login"),
);
const accountParts = identifierParts.filter((part) => part !== "ログイン");
const signInName = /(?:ログイン|login)[\s_-]*(?:用の?|の)?(?:id(?![a-z])|name|名)/iu;
/**
 * Whether an input, or the parts of a split one, that its words name an identifier is named by
 * more than the word for signing in, which other fields of a sign-in form hold too, as
 * `ログイン履歴に表示` or "Login code": by another word of an identifier, an ID or name to
 * sign in with (`ログインID`), a number an account is known by, or a name or id `login`.
 */
function namesAccount(inputs: readonly HTMLInputElement[]): boolean {
  const texts = [
    ...inputs.flatMap(descriptions),
    ...inputs.map((input) => fieldLabel(input) ?? ""),
    ...(inputs.length > 1 ? [groupStem(inputs), groupLabel(inputs) ?? ""] : []),
  ];
  return (
    texts.some(
      (text) => holds(text, accountWords, accountParts) || signInName.test(text.normalize("NFKC")),
    ) ||
    namesNumber(texts) ||
    inputs.some((input) => [input.name, input.id].some((text) => /^login$/iu.test(text)))
  );
}

/** The part of the page around an input in no form: the nearest section, landmark or dialog. */
const partOf = (input: HTMLInputElement) =>
  closestAcross(
    input,
    "main, section, article, aside, header, footer, nav, dialog, [role='main' i], [role='region' i], [role='banner' i], [role='contentinfo' i], [role='complementary' i], [role='form' i], [role='dialog' i]",
  );

/**
 * Whether an identifier input already holds an account the site or the browser put there:
 * its value is not empty and the person did not type it, or it is the browser's autofill,
 * whose value a page may not read yet. Only whether it is empty is read.
 */
const prefilled = (input: HTMLInputElement) =>
  input.matches(":autofill") ||
  (input.value !== "" && !fillTouched(input.ownerDocument.defaultView ?? window, input));

/**
 * Whether the form of the password or code inputs `fields` also asks for the account's
 * identifier, so a login that types none there cannot sign in (ADR 0049 amendment of
 * 2026-12-25), as JAL's sign-in form with its member number above the password (#2342). Only
 * the visible, writable text inputs before the first of `fields` in its form count, or, for
 * one in no form, before it among the inputs outside forms of the same part of the page
 * (`partOf`), and never a search box or an input with a word of a coupon, order, postal or
 * newsletter field:
 *
 * - those that say they take an identifier: an email input, or one whose `autocomplete` names
 *   a username or an email;
 * - without one of those, the only text input left once those of `besideWords` are, when it
 *   has no other autofill field name and its words name an identifier as `identifierInput`
 *   reads them, by more than the word for signing in (`namesAccount`); an identifier split
 *   over several inputs counts as one.
 *
 * A form asks for nothing once one of them holds the account (`prefilled`). A remembered
 * account shown as text or in a read-only or disabled input is no input to fill.
 */
export function identifierAsked(document: Document, fields: readonly Element[]): boolean {
  const all = queryAll<HTMLInputElement>(document, "input");
  const at = all.findIndex((input) => fields.includes(input));
  if (at < 0) return false;
  const form = formOf(all[at]!);
  const part = form ? undefined : partOf(all[at]!);
  const inputs = all
    .slice(0, at)
    .filter(
      (input) =>
        !fields.includes(input) &&
        formOf(input) === form &&
        (form !== null || partOf(input) === part) &&
        textTypes.has(input.type) &&
        writable(input) &&
        presence(input) === "visible" &&
        !searchField(input),
    );
  const marked = inputs.filter(
    (input) =>
      input.type === "email" ||
      autocompleteTokens(input).some((token) => token === "username" || token === "email"),
  );
  if (marked.length) return !marked.some(prefilled);
  const beside = (input: HTMLInputElement) =>
    names(input, besideWords, besideParts) ||
    holds(fieldLabel(input) ?? "", besideWords, besideParts);
  const left = inputs.filter((input) => !beside(input));
  const asked = soleIdentifier(left, document);
  return asked !== undefined && namesAccount(asked) && !asked.some(prefilled);
}

/**
 * Whether the page shows a visible, writable `type="text"` input for the answer to a secret
 * question (ADR 0035): its name, id, placeholder, `aria-label` or label names a secret or
 * security answer or question, as `secretAnswer`, `Security question answer`, `秘密の質問の答え`,
 * `秘密のこたえ` (#1376) or `合言葉`. Such a page looks like a verification: such an input
 * meets no generation trigger of ADR 0016, the page is never offered as a site's sign-in
 * entry (ADR 0031), and it is counted when nothing else is offered. A search box and an
 * input in a sign-up form do not count. Only the page's own markup is read, never a value.
 */
export function answerInput(document: Document): boolean {
  return queryAll<HTMLInputElement>(document, "input").some(
    (input) =>
      input.type === "text" &&
      writable(input) &&
      !searchField(input) &&
      !signUpForm(input) &&
      descriptions(input).some(namesAnswer),
  );
}
