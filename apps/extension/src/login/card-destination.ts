import type { TFunction } from "i18next";
import { unicodeHost } from "../popup/unicode-host";
import { cardDetailLabel, type CardSection } from "./card-fill-wire";

/**
 * One destination line: the details Pateat fills into a document, and its host, decoded
 * when it is readable (`unicodeHost`); the popup shows its Punycode beside a decoded one.
 * The popup's section and the keyboard shortcut's notice both write it.
 */
export function cardDestinationText(
  destination: CardSection["destinations"][number],
  t: TFunction,
): string {
  return t("{{details}} → {{host}}", {
    details: destination.details
      .map((detail) => cardDetailLabel(detail, t))
      .join(t("cardDetailSeparator")),
    host: unicodeHost(destination.host),
  });
}

/**
 * What the popup says of the paying bank account's last four digits that a card verification
 * form asks for (ADR 0035 amendment of 2026-12-25): the vault item that gave them, or that
 * they are left to the person.
 */
export const accountDigitsText = ({ item }: { item?: string | undefined }, t: TFunction): string =>
  item === undefined
    ? t(
        "The page also asks for your bank account's last 4 digits. Pateat cannot take them from your vault, so enter them yourself.",
      )
    : t("Bank account's last 4 digits from {{item}}", { item });
