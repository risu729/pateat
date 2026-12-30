import { addressesSentTo, destinationOffered, destinationsIn, foldMasks } from "@pateat/contracts";
import { fits, shownAccounts } from "./accounts";
import { controls, landmarks } from "../observation/extract-controls";
import { composedParent, containsAcross, queryAll } from "./shadow";
import { renderedText } from "./text";
import { optionText } from "./trust-choice";

// Which radio button of a page that asks where to send a one-time code is chosen, and whose
// address it shows (ADR 0092 amendment of 2026-12-30). A mail can be checked by its sender's
// domain and a text message cannot, so the mail is chosen where the page also offers a phone.
// Only fixed words leave this file, never an address or a number.

/** The page's header, navigation and footer, which say nothing of the sign-in's task. */
export const chrome = `${landmarks}, footer, [role='contentinfo' i]`;

/** How much of the text of an option's row, or of the part of a page around a button, is read. */
const partLimit = 1000;
const textOf = (part: Element) =>
  renderedText(part, partLimit, { skip: chrome, separator: "\n" }) ?? "";

/** The addresses `text` shows as where a code goes (`addressesSentTo`), and its phone numbers. */
const sentTo = (text: string): string[] => [
  ...addressesSentTo(text),
  ...[...destinationsIn(text)].filter((entry) => !entry.includes("@")),
];

/**
 * The texts of the parts of the page around `own` that hold none of `others`, smallest first, up
 * to its form or the page's body.
 */
export function textsAround(own: Element, others: readonly Element[]): string[] {
  const texts: string[] = [];
  for (
    let part = composedParent(own);
    part &&
    part !== own.ownerDocument.body &&
    !others.some((other) => containsAcross(part!, other));
    part = composedParent(part)
  ) {
    texts.push(textOf(part));
    if (part.matches("form")) break;
  }
  return texts;
}

/** An only option's row: the largest part around it that holds no other control. */
const rowAlone = (radio: HTMLInputElement): string[] =>
  textsAround(
    radio,
    queryAll(radio.ownerDocument, controls).filter((other) => other !== radio),
  );

/** The addresses or the numbers that the nearest of `texts` to show any shows. */
export function nearestShown(texts: readonly string[], kind: "email" | "phone"): string[] {
  for (const text of texts) {
    const shown = sentTo(text).filter((entry) => entry.includes("@") === (kind === "email"));
    if (shown.length > 0) return shown;
  }
  return [];
}

/**
 * Where the option `radio` has the code sent, by its own label, or else by its row's text, and
 * the addresses or numbers the label shows, or else the row. One with a word that is not known
 * has no kind. The row is the largest part of the page around it that holds no other option,
 * nor for an only one another control.
 */
function offeredBy(radio: HTMLInputElement, others: readonly HTMLInputElement[]) {
  const label = optionText(radio);
  const rows = others.length > 0 ? textsAround(radio, others) : rowAlone(radio);
  const offer = destinationOffered(label.trim() === "" ? (rows.at(-1) ?? "") : label);
  if (!offer) return undefined;
  return {
    kind: offer.kind,
    shown: offer.shown.length > 0 ? offer.shown : nearestShown(rows, offer.kind),
  };
}

/** A phone number's digits and masking marks alone. */
const digits = (shown: string) => shown.replaceAll(/[^\d*•●○◯x]/gu, "");

/**
 * Whether options that each send the code to a phone, given the numbers each shows, are one
 * phone: a single one, or several that all show the same number, as by text message and by call.
 */
export function onePhone(phones: readonly (readonly string[])[]): boolean {
  const [number] = phones[0] ?? [];
  return (
    phones.length <= 1 ||
    (number !== undefined &&
      phones.every(([other]) => other !== undefined && digits(other) === digits(number)))
  );
}

/**
 * The radio button to choose among those a page offers: its only one, or the one that mails
 * the code when every other sends it to one phone. A phone offered twice, as by text message
 * and by call, is one only where both show the same number. Undefined for two addresses or
 * two phones, and beside an option of any other kind, as an authenticator app: the choice is
 * then the person's.
 */
export function destinationRadio(
  radios: readonly HTMLInputElement[],
): HTMLInputElement | undefined {
  if (radios.length <= 1) return radios[0];
  const offers = radios.map((radio) => ({
    radio,
    offer: offeredBy(
      radio,
      radios.filter((other) => other !== radio),
    ),
  }));
  if (offers.some(({ offer }) => offer === undefined || offer.shown.length > 1)) return undefined;
  const [mail, another] = offers.filter(({ offer }) => offer?.kind === "email");
  const phones = offers.flatMap(({ offer }) => (offer?.kind === "phone" ? [offer.shown] : []));
  return another === undefined && onePhone(phones) ? mail?.radio : undefined;
}

/** An address's marks that hide a part, as {@link fits} reads them. */
const masked = (address: string) =>
  foldMasks(address).replaceAll(/[○◯]|(?<![a-z\d])x{2,}|x{3,}/giu, "*");

/**
 * Where a page has a code sent, as far as it says, and whether the address it shows can be the
 * item's: `uncompared` on a page that compares it, when no username was given, also where it
 * shows none yet.
 */
export type DestinationShown = {
  channel?: "email" | "sms";
  recipient: "fits" | "differs" | "uncompared" | "unknown";
};

/**
 * How the addresses a page shows for the code, masked or not, compare with the item's
 * `username`, as the address of a mail that came is compared (`recipientFits`): `differs` when
 * the username can be none of them, `unknown` when it shows none. A mark may also hide nothing,
 * as in `taro****@example.com` for `taro@example.com`.
 */
export function comparedWith(
  shown: readonly string[],
  username: string | undefined,
): DestinationShown["recipient"] {
  if (username === undefined) return "uncompared";
  const addresses = shownAccounts(masked(shown.join("\n"))).filter((entry) => entry.includes("@"));
  if (addresses.length === 0) return "unknown";
  return addresses.some((address) => fits(address, username.trim(), { empty: true }))
    ? "fits"
    : "differs";
}

/** One line's text with its spaces as one. */
const plain = (line: string) => line.replaceAll(/\s+/gu, " ").trim();
/**
 * The addresses in the row of an only option whose `label` has a word that is not known, as
 * 「Eメールアドレス（推奨）」: read without the label, which may stand in the same line.
 */
function rowAddresses(radio: HTMLInputElement, label: string): string[] {
  const own = label.split("\n").map(plain).filter(Boolean);
  const rows = rowAlone(radio).map((row) =>
    row
      .split("\n")
      .map((line) => own.reduce((rest, part) => rest.replace(part, "\n"), plain(line)))
      .join("\n"),
  );
  return nearestShown(rows, "email");
}

/**
 * What the chosen option says of where the code goes; its address is compared
 * ({@link comparedWith}) only on a `strict` page. An option whose label shows only addresses
 * mails the code, whatever other word it has, and on a strict page so does one whose label
 * shows nothing and whose row an address.
 */
export function chosenDestination(
  radio: HTMLInputElement,
  others: readonly HTMLInputElement[],
  { strict, username }: { strict: boolean; username: string | undefined },
): DestinationShown {
  const offer = offeredBy(radio, others);
  const label = optionText(radio);
  const named = [...destinationsIn(label)];
  const labelled = named.length > 0 || !strict || offer ? named : rowAddresses(radio, label);
  const shown = offer?.shown ?? labelled.filter((entry) => entry.includes("@"));
  const kind =
    offer?.kind ?? (shown.length > 0 && shown.length === labelled.length ? "email" : undefined);
  return {
    ...(kind ? { channel: kind === "email" ? ("email" as const) : ("sms" as const) } : {}),
    recipient: strict && kind !== "phone" ? comparedWith(shown, username) : "unknown",
  };
}
