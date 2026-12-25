import { pageShowsAmount } from "./amount";
import { submitsForm } from "./form-destination";
import {
  closestAcross,
  containsAcross,
  composedParent,
  controlsOf,
  formOf,
  queryAll,
  readingPage,
} from "./shadow";
import { controlContent, controlName, isNamedControl, renderedText, shown } from "./text";

/** How much of a form's text, and of a heading's, is read; a longer one counts as a payment. */
const formReadLimit = 4000;
const headingReadLimit = 500;

/**
 * Words, per language, that name an order, a payment, a purchase, a booking, a gift, a cash
 * advance, a transfer or a charge, or a shop's cart. "In order to" says nothing, and "pay"
 * counts only as something to do, at the start of a text or before what is paid, as brands
 * carry the word. A change (変更) is none of them: a card issuer's page that asks for a card's
 * expiry date and security code before a change is what a card verification form is for.
 * An application (申込) alone is none either, as an account's own pages ask for many; one
 * for a cash advance or a loan is. カート stands apart from the letters around it, as in
 * カートリッジ, but for ショッピングカート, and 会計 only as what a shop asks to do. A language is
 * added here, never a site.
 */
const paymentWords = new RegExp(
  [
    String.raw`\b(?:(?<!\bin )orders?|payments?|payable|payees?|paying|purchas(?:es?|ing)|buy(?:ing)?|check(?:\s|-)?out|transfer(?:s|red|ring)?|remit\w*|(?:send|sending)\s+(?:money|funds)|charg(?:es?|ed|ing)|top[\s-]?up|billing|subscrib(?:e|es|ing)|donat(?:e|es|ing|ions?)|(?:shopping\s+)?(?:cart|basket)|(?:complete|confirm|finish)\s+(?:(?:your|the|my)\s+)?(?:booking|reservation)|book\s+now)\b`,
    String.raw`(?:^|\b(?:and|to|or)\s|&\s?)pay\b`,
    String.raw`\bpay\s+(?:now|with|by|for|your|the|this|an?|in|\p{Sc}|\d)`,
  ].join("|"),
  "iu",
);
const paymentPhrases =
  /振り?込|振り?替|払い?込|送金|決済|支払|購入|注文|発注|課金|請求|チャージ|(?:キャッシング|ローン)[のをお]*申し?込|(?:(?<![ァ-ヶー])|ショッピング)カート(?![ァ-ヶー])|お会計|会計[にへ]進|レジ[にへ]進|予約[のを]?確定|寄[付附]/u;

/**
 * The number of the account a card is paid from (お支払い口座の口座番号), which an issuer asks
 * for beside the card's details: no payment. Only as one run of text, before spaces go, so
 * that a heading お支払い before 口座番号 stays one.
 */
const payingAccountNumber = /支払い?口座の?(?:口座)?番号(?!から|より)/gu;

/** Whether a text says {@link paymentWords}, in half or full width, whatever its spaces. */
const names = (text: string) => {
  const words = text
    .normalize("NFKC")
    .replaceAll(/\s+/gu, " ")
    .replaceAll(payingAccountNumber, "口座番号")
    .trim();
  return paymentWords.test(words) || paymentPhrases.test(words.replaceAll(" ", ""));
};

/**
 * Whether the shown text of `element`, with the `alt` of its shown images, names a payment,
 * or is longer than `limit`.
 */
function textNames(element: Element, limit: number): boolean {
  const text = renderedText(element, limit) ?? "";
  return (
    text.length > limit ||
    names(text) ||
    queryAll(element, "img[alt]").some((image) => shown(image) && names(image.getAttribute("alt")!))
  );
}

/** Whether a shown button's or link's own text or name names a payment, or cannot be read. */
function controlNames(control: Element): boolean {
  const content = controlContent(control);
  return content === undefined || names(content) || names(controlName(control) ?? "");
}

/**
 * The part of the page `inputs` are sent from: their form, or without one the nearest
 * element around them all that holds a button too, else the page's body.
 */
function regionOf(inputs: readonly (HTMLInputElement | HTMLSelectElement)[]): Element {
  const [first] = inputs as [HTMLInputElement | HTMLSelectElement];
  const form = formOf(first);
  if (form) return form;
  const { body } = first.ownerDocument;
  for (let at = composedParent(first); at && at !== body; at = composedParent(at)) {
    const around = at;
    if (
      inputs.every((input) => containsAcross(around, input)) &&
      queryAll(around, "*").some((element) => isNamedControl(element) && shown(element))
    )
      return around;
  }
  return body;
}

/** What makes a `header` inside it the header of that part, as of a dialog, not of the page. */
const headedPart =
  "main, section, article, aside, dialog, [role~='main' i], [role~='region' i], [role~='article' i], [role~='dialog' i], [role~='alertdialog' i], [aria-modal='true' i]";

/** The page's header that holds `control`, if one does. */
function pageBanner(control: Element): Element | undefined {
  const banner = closestAcross(control, "[role~='banner' i]");
  if (banner) return banner;
  const header = closestAcross(control, "header");
  return header && !closestAcross(header, headedPart) ? header : undefined;
}

/**
 * The shown buttons and script buttons that may send `inputs`. Where their form has a shown
 * submit button, those of the form, wherever they stand. A form without one, or no form, is
 * sent by the page's own script, from a button that may stand anywhere, as in a footer beside
 * the form: every one of the page counts then, but for those of its navigation and of the
 * page's header ({@link pageBanner}) when that does not hold the inputs.
 */
export function sendingControls(
  inputs: readonly (HTMLInputElement | HTMLSelectElement)[],
): HTMLElement[] {
  const [first] = inputs as [HTMLInputElement | HTMLSelectElement];
  const page = first.ownerDocument;
  const form = formOf(first);
  const controls = (elements: readonly Element[]) =>
    elements.filter((element): element is HTMLElement => isNamedControl(element) && shown(element));
  const own = form
    ? controls([...new Set<Element>([...queryAll(form, "*"), ...controlsOf(form, page)])])
    : [];
  if (own.some((control) => submitsForm(control))) return own;
  const beside = (control: Element) => {
    if (closestAcross(control, "nav, [role~='navigation' i]")) return true;
    const header = pageBanner(control);
    return header !== undefined && !inputs.some((input) => containsAcross(header, input));
  };
  return controls(queryAll(page, "*")).filter(
    (control) => own.includes(control) || !beside(control),
  );
}

/**
 * Whether the page of a card verification form's `inputs` may take a payment (ADR 0035
 * amendment of 2026-12-25): an amount shows anywhere on it (`pageShowsAmount`), or its
 * title, a shown heading, the text of the inputs' form or a button that may send it
 * ({@link sendingControls}) names a payment or its like ({@link paymentWords}). It runs on the device, beside the AI's own
 * reading of the page, right before the card's values are asked for. Only this flag leaves
 * the function.
 */
export function namesPayment(inputs: readonly (HTMLInputElement | HTMLSelectElement)[]): boolean {
  const [first] = inputs;
  if (!first) return true;
  const page = first.ownerDocument;
  return readingPage(
    () =>
      names(page.title) ||
      queryAll(page, "h1, h2, h3, h4, h5, h6, [role~='heading' i]").some(
        (heading) => shown(heading) && textNames(heading, headingReadLimit),
      ) ||
      textNames(regionOf(inputs), formReadLimit) ||
      sendingControls(inputs).some(controlNames) ||
      pageShowsAmount(page),
  );
}
