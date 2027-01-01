import { codePart } from "../observation/extract-near-text";
import { codePurposeTexts } from "./code-source";
import { containsAcross, formOf, queryAll } from "./shadow";
import { isButton, renderedText, shown } from "./text";

/** How much of a form's, and of a whole page's, text is read for an amount. */
const amountReadLimit = 4000;
const pageReadLimit = 20_000;
/**
 * An amount: a yen or dollar sign before a digit, or a digit before `円`, in half or full
 * width (`¥1,000`, `￥１０００`, `$ 25`, `1,000 円`).
 */
const amountPattern = /[¥￥$＄]\s*[0-9０-９]|[0-9０-９]\s*円/u;

/**
 * Whether an amount shows inside `form` (ADR 0035): read from its rendered text only, never
 * from a control's value, and only as this flag, never the amount itself.
 */
export function showsAmount(form: Element): boolean {
  return amountPattern.test(renderedText(form, amountReadLimit) ?? "");
}

/**
 * Codes that are English words too, as in "ALL RIGHTS RESERVED" after a year: they count
 * only before a number with decimals or groups of digits (`TRY 500.00`, `COP 50.000`).
 */
const wordCodes: ReadonlySet<string> = new Set(
  "ALL BOB COP CUP DOP GEL MAD MOP PEN SOS TOP TRY".split(" "),
);
const currencyCode = `(?:${[...Intl.supportedValuesOf("currency"), "RMB", "BTC", "ETH", "USDT"]
  .filter((code) => !wordCodes.has(code))
  .join("|")})`;
/**
 * An amount a page may show, after width folding: a digit beside a currency's sign, ISO 4217
 * code or name, before or after it (`¥1,000`, `25 €`, `USD 25`, `10万円`, `100米ドル`,
 * `5 US dollars`), or soon after a word for an amount (`Amount (USD) 500.00`, 「合計 500」).
 */
const amountPatterns = [
  /\p{Sc}\s?\d|\d\s?\p{Sc}/u,
  new RegExp(String.raw`\b${currencyCode}\s?\d|\d\s?${currencyCode}\b`, "u"),
  /\d\s?(?:(?:us|australian|canadian|new zealand|hong kong|singapore)\s)?(?:yen|dollars?|euros?|pounds?|francs?|yuan|won|baht|rupees?|usd|eur|gbp|jpy|btc|eth|kr|zł|kč)(?!\p{L})/iu,
  /\d\s?[十百千万億兆]{0,3}\s?(?:円|(?:米|豪|加|香港|台湾)?ドル|ユーロ|(?:英)?ポンド|ウォン|人民元)/u,
  new RegExp(String.raw`\b(?:${[...wordCodes].join("|")})\s?\d[\d\s]*[.,]\d{2}`, "u"),
  /(?:\b(?:amount|total|subtotal)(?:\s(?:amount|due|payable|to pay|price|cost))*\b|金額|合計|料金|手数料|(?:請求|支払)額)\s?(?:\([^)]{0,10}\))?[^\d\p{L}]{0,10}\d/iu,
];
/** Whether a text holds an amount of any currency {@link amountPatterns} reads. */
export const amountIn = (text: string): boolean => {
  const folded = text.normalize("NFKC");
  return amountPatterns.some((pattern) => pattern.test(folded));
};

/**
 * Whether an amount of any currency {@link amountPatterns} reads shows inside `element`, or it
 * holds more text than is read: as {@link pageShowsAmount}, of a part of the page. What stands in
 * the elements of `leave` is not read.
 */
export function showsAnyAmount(element: Element, leave?: ReadonlySet<Element>): boolean {
  const text = renderedText(element, pageReadLimit, { leave }) ?? "";
  return text.length > pageReadLimit || amountIn(text);
}

/**
 * Whether an amount shows anywhere on the page, for a login that starts at its code page
 * (ADR 0049 amendment of 2026-12-24): such a page may confirm a payment, whose amount need
 * not be inside the code's form. Unlike {@link showsAmount} it reads more currencies and the
 * value of each shown input, select and textarea, as a read-only amount. A page with more
 * text than is read counts as showing one. What stands in the elements of `leave` is not read.
 * Only this flag leaves the function.
 */
export const pageShowsAmount = (document: Document, leave?: ReadonlySet<Element>): boolean =>
  areaShowsAmount(
    document.body,
    (control) => ![...(leave ?? [])].some((part) => containsAcross(part, control)),
    leave,
  );

/**
 * Where the page shows an amount: nowhere, somewhere as a balance does (`shown`), or in an
 * input or a form with a button to submit it (`asked`), as a transfer's does (ADR 0035 amendment
 * of 2026-12-30).
 */
export function pageAmount(document: Document): "none" | "shown" | "asked" {
  if (!pageShowsAmount(document)) return "none";
  const typed = queryAll<HTMLInputElement | HTMLTextAreaElement>(
    document,
    "input:not([type='hidden' i], [type='password' i]), textarea",
  ).some((control) => shown(control) && amountIn(control.value));
  if (typed) return "asked";
  // One form may hold a whole page, so each is read once.
  const forms = new Set(
    queryAll(document, "button, input").flatMap((button) => {
      const form = isButton(button) && shown(button) ? formOf(button) : null;
      return form ? [form] : [];
    }),
  );
  return [...forms].some((form) => areaShowsAmount(form, (control) => formOf(control) === form))
    ? "asked"
    : "shown";
}

/**
 * {@link pageShowsAmount} of the code `field`'s own form or, without one, its own part of the
 * page (`codePart`), or in the texts that say what the code is for (`codePurposeTexts`): the
 * rest of the page may show an advert's price (ADR 0022 amendment of 2026-12-26). The whole
 * page counts where the field has neither form nor part.
 */
export function codeShowsAmount(field: HTMLInputElement): boolean {
  if (codePurposeTexts(field).some(amountIn)) return true;
  const form = formOf(field);
  if (form) return areaShowsAmount(form, (control) => formOf(control) === form);
  const part = codePart(field)?.area;
  return part
    ? areaShowsAmount(part, (control) => containsAcross(part, control))
    : pageShowsAmount(field.ownerDocument);
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
/** Whether the text of `area`, or the value of a shown control that is its own, has an amount. */
function areaShowsAmount(
  area: Element,
  own: (control: Control) => boolean,
  leave?: ReadonlySet<Element>,
): boolean {
  if (showsAnyAmount(area, leave)) return true;
  return queryAll<Control>(
    area.ownerDocument,
    "input:not([type='hidden' i], [type='password' i]), select, textarea",
  ).some((control) => {
    if (!own(control) || !shown(control)) return false;
    const value =
      control instanceof HTMLSelectElement
        ? (control.selectedOptions[0]?.text ?? "")
        : control.value;
    return amountIn(value);
  });
}
