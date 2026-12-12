import { cardBrands, type CardBrand } from "./card-hints";
import { choosableOptions } from "./options";

// How the popup's card fill chooses a card's brand on a payment form (ADR 0035 amendment
// of 2026-12-11): the one option of a select, or the one radio button of a group, whose
// text names the card item's brand and no other, in English or Japanese. Never by
// position, as the order of a form's brands differs between sites.

/** The words that name each brand in a choice's text, after NFKC and in lower case. */
const brandWords: Readonly<Record<CardBrand, RegExp>> = {
  Visa: /(?<![a-z])visa(?![a-z])|ビザ/u,
  Mastercard: /(?<![a-z])master(?: ?card)?(?![a-z])|マスター/u,
  Amex: /(?<![a-z])(?:amex|american ?express)(?![a-z])|アメックス|アメリカン・?エキスプレス/u,
  "Diners Club": /(?<![a-z])diners(?![a-z])|ダイナース/u,
  Discover: /(?<![a-z])discover(?![a-z])|ディスカバー/u,
  JCB: /(?<![a-z])jcb(?![a-z])/u,
  UnionPay: /(?<![a-z])union ?pay(?![a-z])|銀聯|银联/u,
};

/** The brands `text` names, after NFKC and in lower case. */
export function brandsNamed(text: string): CardBrand[] {
  const shown = text.normalize("NFKC").toLowerCase();
  return cardBrands.filter((brand) => brandWords[brand].test(shown));
}

/** Whether `text` names `brand` and no other brand. */
const namesOnly = (text: string, brand: CardBrand) => {
  const named = brandsNamed(text);
  return named.length === 1 && named[0] === brand;
};

/** A choice's texts: its own text or value, and for a radio its labels, title and images. */
function choiceText(element: HTMLOptionElement | HTMLInputElement): string {
  if (element instanceof HTMLOptionElement) return `${element.text}\n${element.value}`;
  const labels = [...(element.labels ?? [])].flatMap((label) => [
    label.textContent ?? "",
    ...[...label.querySelectorAll("img[alt]")].map((image) => image.getAttribute("alt") ?? ""),
  ]);
  return [
    ...labels,
    element.getAttribute("aria-label") ?? "",
    element.getAttribute("title") ?? "",
    element.value,
  ].join("\n");
}

/**
 * The one option of `select` whose text or value names `brand` and no other brand, among
 * the options a person could choose; undefined when none or several do.
 */
export function brandOption(
  select: HTMLSelectElement,
  brand: CardBrand,
): HTMLOptionElement | undefined {
  const found = choosableOptions(select).filter((option) => namesOnly(choiceText(option), brand));
  return found.length === 1 ? found[0] : undefined;
}

/**
 * The one enabled radio button of `radios` whose labels, title or value name `brand` and
 * no other brand; undefined when none or several do.
 */
export function brandRadio(
  radios: readonly HTMLInputElement[],
  brand: CardBrand,
): HTMLInputElement | undefined {
  const found = radios.filter(
    (radio) => !radio.matches(":disabled") && namesOnly(choiceText(radio), brand),
  );
  return found.length === 1 ? found[0] : undefined;
}
