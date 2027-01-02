import { registrableSite } from "@pateat/contracts/site";
import { unicodeHost } from "../popup/unicode-host";

// Which card a login's item name and the page's host name together (ADR 0035, second card
// amendment of 2026-12-25): pure, and never given the page's title, headings or text, as a
// page could steer the choice with them.

/**
 * Words that name no company: any phrase ends at one. A short list per language the
 * extension speaks, never a site's or a company's name.
 */
const generic: ReadonlySet<string> = new Set([
  // English
  ...["card", "cards", "credit", "debit", "member", "members", "membership", "login", "signin"],
  ...["account", "accounts", "id", "my", "web", "www", "net", "online", "internet", "site"],
  ...["service", "services", "app", "mobile", "secure", "payment", "the", "and", "of"],
  // Japanese
  ...["カード", "クレジット", "デビット", "クレジットカード", "デビットカード", "会員", "会員用"],
  ...["ログイン", "ウェブ", "ネット", "オンライン", "インターネット", "サイト", "サービス"],
  ...["アプリ", "マイページ", "用", "の"],
]);
/**
 * Words that say too little alone, but do beside another: "JP BANK" names one, "BANK" none,
 * a card's grade is every issuer's, and a part of a card network's name is no issuer's.
 */
const weakAlone: ReadonlySet<string> = new Set([
  ...["bank", "pay", "jp", "japan", "co", "gold", "platinum", "classic", "premium"],
  ...["american", "express", "club", "union"],
  ...["銀行", "日本", "ゴールド", "プラチナ", "一般"],
  ...["アメリカン", "エキスプレス", "エクスプレス", "クラブ", "ユニオン"],
]);
/**
 * A phrase, its words joined, of card network names and grades alone. Many issuers' cards
 * hold one, so it names no issuer. "Mastercard" is "master" here, as {@link bare} leaves it.
 */
const network =
  /^(?:visa|master|jcb|americanexpress|amex|diners(?:club)?|discover|unionpay|ビザ|ヴィザ|マスター|ジェーシービー|アメリカンエ[キク]スプレス|アメックス|ダイナース(?:クラブ)?|ディスカバー|ユニオンペイ|(?:中国)?銀聯|gold|platinum|classic|premium|ゴールド|プラチナ|一般)+$/u;
/**
 * What kind of company a word names, also at the end of a longer one (信託銀行). One group
 * runs several under one name, so a card of its bank is no card of its card company.
 */
const companies: readonly (readonly string[])[] = [
  ["bank", "banks", "banking", "銀行", "バンク"],
  ["trust", "信託", "トラスト"],
  ["信用金庫", "信金", "信用組合", "労働金庫", "労金", "農協"],
  ["securities", "証券"],
  ["insurance", "assurance", "保険", "生命", "損保"],
  ["finance", "financial", "ファイナンス", "フィナンシャル"],
  ["pay", "wallet", "ペイ", "ウォレット"],
];
/** Generic words written onto a name as one word, as in `examplecard` or エグザンプルカード. */
const attached = ["card", "cards", "online", "カード"];

/**
 * The words of a text, in NFKC and lower case. A word ends where the script changes or at
 * any other character: "JP BANKカードWEB" is `jp`, `bank`, `カード`, `web`.
 */
const words = (text: string): string[] =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .match(
      /[\p{Script=Latin}\p{Nd}][\p{Script=Latin}\p{Nd}\p{M}]*|\p{Script=Katakana}[\p{Script=Katakana}ー]*|\p{Script=Hiragana}[\p{Script=Hiragana}ー]*|\p{Script=Han}[\p{Script=Han}々]*|\p{L}\p{M}*/gu,
    ) ?? [];

/** The word without a generic word at its end; itself when little would be left. */
function bare(word: string): string {
  const part = attached.find((end) => word.endsWith(end) && word.length >= end.length + 2);
  return part ? bare(word.slice(0, -part.length)) : word;
}

/**
 * The words of a name that may name a company, for ordering a list by it (ADR 0061
 * amendment of 2027-01-02): {@link words} without generic words, card network names,
 * grades and words that say too little alone, each {@link bare}. "楽天 Card" is `楽天`,
 * "JCB CARD W" `w`, "EPOS Net" `epos`.
 */
export const namingWords = (text: string): string[] =>
  words(text)
    .filter((word) => !generic.has(word))
    .map(bare)
    .filter((word) => !generic.has(word) && !weakAlone.has(word) && !network.test(word));

/** A text's names: its runs of words with no generic word between them. */
function names(texts: readonly string[]): string[][] {
  const runs: string[][] = [];
  for (const text of texts) {
    let run: string[] = [];
    runs.push(run);
    for (const word of words(text)) {
      if (generic.has(word)) runs.push((run = []));
      else run.push(bare(word));
    }
  }
  return runs.filter((run) => run.length > 0);
}

/** The kinds of company the texts name, by their place in {@link companies}. */
function companyKinds(texts: readonly string[]): Set<number> {
  const all = texts.flatMap(words).filter((word) => !network.test(word));
  return new Set(
    companies.flatMap((ends, kind) =>
      all.some((word) => ends.some((end) => word.endsWith(end))) ? [kind] : [],
    ),
  );
}

/** One phrase of a run: its words from `from` to before `to`, and how it reads joined. */
type Phrase = { from: number; to: number; joined: string };

/** Every phrase of a run that may name a company. */
function phrases(run: readonly string[]): Phrase[] {
  return run.flatMap((_, from) =>
    run.slice(from).flatMap((_word, more) => {
      const to = from + more + 1;
      const part = run.slice(from, to);
      const joined = part.join("");
      return [...joined].length < 2 || (part.length === 1 && weakAlone.has(joined))
        ? []
        : [{ from, to, joined }];
    }),
  );
}
const joinedPhrases = (texts: readonly string[]) =>
  new Set(names(texts).flatMap((run) => phrases(run).map((phrase) => phrase.joined)));

/** The host's labels before its public suffix, each readable; none for an IP address. */
function hostLabels(origin: string): string[] {
  const host = URL.parse(origin)?.hostname.replace(/\.$/u, "");
  const site = registrableSite(origin);
  if (!host || !site?.includes(".") || /\.\d+$/u.test(host)) return [];
  const suffix = site.slice(site.indexOf("."));
  return host.slice(0, -suffix.length).split(".").map(unicodeHost);
}

/** A card whose name holds what the host and the login item's name share. */
export type NamedCard = {
  /** Its place in the cards given. */
  at: number;
  /**
   * Its name names another kind of company than the host and the login item do, or one
   * where they name none, or none where they do: "Zentora Bank Debit" for the login
   * "Zentora", or "Zentora Card" on `zentora-bank.example`. It may be another company's.
   */
  other: boolean;
};

/**
 * The cards that the page's host and the login item's name together name. A phrase counts
 * when both hold it on word borders, written apart or as one (`jp-bank-card.example` and
 * "JP BANKカードWEB" share "jp bank"), no longer phrase of the host they share contains it,
 * and it is not made of card network names alone. A card is named when its name holds such a
 * phrase on word borders. One card, not `other`, is a decision; anything else decides
 * nothing.
 */
export function namedCards(input: {
  origin: string;
  login: string;
  cards: readonly string[];
}): NamedCard[] {
  const labels = hostLabels(input.origin);
  const login = joinedPhrases([input.login]);
  const shared = names(labels).flatMap((run) => {
    const both = phrases(run).filter((phrase) => login.has(phrase.joined));
    return both.filter(
      (phrase) =>
        !network.test(phrase.joined) &&
        !both.some(
          (other) => other !== phrase && other.from <= phrase.from && other.to >= phrase.to,
        ),
    );
  });
  const known = companyKinds([...labels, input.login]);
  const differ = (card: string) => companyKinds([card]).symmetricDifference(known).size > 0;
  return input.cards.flatMap((card, at) => {
    const held = joinedPhrases([card]);
    return shared.some((phrase) => held.has(phrase.joined)) ? [{ at, other: differ(card) }] : [];
  });
}
