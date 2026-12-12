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
