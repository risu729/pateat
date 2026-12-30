import * as v from "valibot";

// What a page says of money (`moneySigns`), without its words: a passkey asked again after the
// login is not answered where money may move (ADR 0035 amendment of 2026-12-30).

/** How many digests of a kind are compared; a page with more counts as asking for an amount. */
export const MAX_MONEY_WORDS = 50;
const digests = v.pipe(
  v.array(v.pipe(v.string(), v.regex(/^[\da-z]{1,11}$/u))),
  v.maxLength(MAX_MONEY_WORDS),
);
export const moneySignsSchema = v.strictObject({
  /**
   * `shown`: an amount stands somewhere on the page, as a balance does. `asked`: one stands in
   * an input, or in a form with a button to submit it.
   */
  amount: v.picklist(["none", "shown", "asked"]),
  /** Digests of the title's parts that name a transfer, an order or the like. */
  titles: digests,
  /** The same of the headings and buttons. */
  words: digests,
  /**
   * The same of the headings, in place of `words`, of a page that shows no amount, form, field
   * or button: they may only name what the site offers, as on a home page.
   */
  offers: digests,
  /** Whether it has something to send or press: a form, or a shown field or button. */
  controls: v.boolean(),
});
export type MoneySigns = v.InferOutput<typeof moneySignsSchema>;

export const noMoneySigns: MoneySigns = {
  amount: "none",
  titles: [],
  words: [],
  offers: [],
  controls: false,
};

const amounts = ["none", "shown", "asked"] as const;
const joined = (left: readonly string[], right: readonly string[]) => [
  ...new Set([...left, ...right]),
];

/**
 * Both pages' signs, or one page's at two times: what it showed once still counts, so the
 * headings of a page that ever had an amount or something to press are no mere offers.
 */
export function mergeSigns(left: MoneySigns, right: MoneySigns): MoneySigns {
  const controls = left.controls || right.controls;
  const amount = amounts[Math.max(amounts.indexOf(left.amount), amounts.indexOf(right.amount))]!;
  const offering = amount === "none" && !controls;
  const titles = joined(left.titles, right.titles);
  const headings = joined(left.offers, right.offers);
  const said = joined(left.words, right.words);
  const words = offering ? said : joined(said, headings);
  const offers = offering ? headings.filter((word) => !words.includes(word)) : [];
  const over = [titles, words, offers].some((list) => list.length > MAX_MONEY_WORDS);
  return {
    amount: over ? "asked" : amount,
    titles: titles.slice(0, MAX_MONEY_WORDS),
    words: words.slice(0, MAX_MONEY_WORDS),
    offers: offers.slice(0, MAX_MONEY_WORDS),
    controls,
  };
}

/** A text as its digest compares it: width, case and spaces aside. */
export const sameWords = (text: string): string =>
  text.normalize("NFKC").toLowerCase().replaceAll(/\s+/gu, " ").trim();

/**
 * A short digest (cyrb53) that tells two texts of a site's pages apart, so that no text of a
 * page is sent or kept. The passkey relay reads the page as its request comes, which leaves no
 * time for Web Crypto's own digests. It hides nothing from who guesses the text.
 */
export function wordDigest(text: string): string {
  let high = 0xde_ad_be_ef;
  let low = 0x41_c6_ce_57;
  for (const character of sameWords(text)) {
    const code = character.codePointAt(0)!;
    high = Math.imul(high ^ code, 2_654_435_761);
    low = Math.imul(low ^ code, 1_597_334_677);
  }
  high =
    Math.imul(high ^ (high >>> 16), 2_246_822_507) ^ Math.imul(low ^ (low >>> 13), 3_266_489_909);
  low =
    Math.imul(low ^ (low >>> 16), 2_246_822_507) ^ Math.imul(high ^ (high >>> 13), 3_266_489_909);
  return (4_294_967_296 * (2_097_151 & low) + (high >>> 0)).toString(36);
}
