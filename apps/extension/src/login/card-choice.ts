import {
  getItemEligibility,
  siteDefaultConnection,
  type CardItemReference,
  type LocalSettings,
  type VaultCatalog,
} from "@pateat/contracts";
import type { CardSection } from "./card-fill-wire";

// Which card items Pateat may fill, and which one it chooses for the person (ADR 0035
// amendment of 2026-12-11, "default → last 4 digits → last used"): the only one; the
// site's default; the one card the page's last four digits and brand decide; the default
// for all sites. The card last used on this device comes last, for the keyboard shortcut
// only; the popup only lists it first. Pure, so the popup's section, the settings page
// and the shortcut share it.

/** A card item Pateat may fill, as the popup lists it. */
export type CardChoice = CardSection["cards"][number];
/** Why a card was chosen for the person. */
export type CardChoiceSource = NonNullable<CardSection["preselect"]>["by"];

/** A card's key among the device's cards: its vault connection and item ID. */
export const cardKey = (card: Pick<CardChoice, "connectionId" | "itemId">) =>
  JSON.stringify([card.connectionId, card.itemId]);

/**
 * The card items Pateat may use (ADR 0023): an active item with a card number, of a
 * connection whose vault is open, that the synced policy allows with its number. Also
 * whether a locked vault may hold more.
 */
export function cardChoices(
  settings: LocalSettings,
  catalog: VaultCatalog,
): { cards: CardChoice[]; locked: boolean } {
  const cards: CardChoice[] = [];
  let locked = false;
  for (const connection of catalog.connections) {
    if (connection.state === "locked" || connection.state === "unavailable") {
      locked ||= connection.state === "locked";
      continue;
    }
    for (const item of connection.items) {
      if (item.inactive || connection.quarantinedItemIds?.includes(item.id)) continue;
      if (!item.fields.some((field) => field.id === "card.number" && !field.empty)) continue;
      const eligibility = getItemEligibility(settings, catalog, connection.id, item.id);
      if (!eligibility.eligible || !eligibility.fieldIds.includes("card.number")) continue;
      cards.push({
        connectionId: connection.id,
        itemId: item.id,
        name: item.label,
        account: connection.label,
        ...(item.reprompt ? { reprompt: true as const } : {}),
      });
    }
  }
  return { cards, locked };
}

/**
 * The synced reference of a card on this device: its connection's provider account, the
 * same on every device that connects it, and the item ID; none while the account is not
 * known, or when the account is connected here twice, so the reference would name another
 * connection's item too.
 */
export function cardReference(
  card: Pick<CardChoice, "connectionId" | "itemId">,
  catalog: VaultCatalog,
): CardItemReference | undefined {
  const connection = catalog.connections.find((entry) => entry.id === card.connectionId);
  if (connection?.userId === undefined) return undefined;
  const reference = {
    provider: connection.provider,
    server: connection.server,
    userId: connection.userId,
    itemId: card.itemId,
  };
  const mapped = siteDefaultConnection(reference, catalog);
  return mapped.ok && mapped.connectionId === connection.id ? reference : undefined;
}

/**
 * The card among `cards` a stored default names, or none: an item that is gone, of an
 * account not connected here or connected twice, in a locked vault, or that the policy no
 * longer allows is not among them, so its default is ignored.
 */
export function referencedCard(
  reference: CardItemReference | undefined,
  cards: readonly CardChoice[],
  catalog: VaultCatalog,
): CardChoice | undefined {
  if (!reference) return undefined;
  const mapped = siteDefaultConnection(reference, catalog);
  return mapped.ok
    ? cards.find(
        (card) => card.connectionId === mapped.connectionId && card.itemId === reference.itemId,
      )
    : undefined;
}

/** The person's default cards among `cards`: `site`'s and the one for all sites. */
export function cardDefaults(
  settings: Pick<LocalSettings, "cardSiteDefaults" | "cardDefault">,
  catalog: VaultCatalog,
  cards: readonly CardChoice[],
  site: string | undefined,
): { site?: CardChoice; all?: CardChoice } {
  const forSite =
    site === undefined
      ? undefined
      : referencedCard(
          settings.cardSiteDefaults?.find((entry) => entry.site === site),
          cards,
          catalog,
        );
  const all = referencedCard(settings.cardDefault, cards, catalog);
  return { ...(forSite ? { site: forSite } : {}), ...(all ? { all } : {}) };
}

/**
 * The card chosen for the person, by the order the owner chose: the only card; the site's
 * default; the one card the page's last four digits and brand decide (`digits`); the
 * default for all sites. When the site's default and the card the digits decide differ,
 * none is chosen (`conflict`): a page that replaces a card shows the old card's digits, so
 * the person picks.
 */
export function chooseCard(input: {
  cards: readonly CardChoice[];
  site?: CardChoice | undefined;
  digits?: CardChoice | undefined;
  all?: CardChoice | undefined;
}): { card?: CardChoice; by?: CardChoiceSource; conflict?: true } {
  const { cards, site, digits, all } = input;
  if (cards.length === 1) return { card: cards[0]!, by: "only" };
  if (site && digits && cardKey(site) !== cardKey(digits)) return { conflict: true };
  if (site) return { card: site, by: "site-default" };
  if (digits) return { card: digits, by: "page-digits" };
  if (all) return { card: all, by: "default" };
  return {};
}

/** Why the keyboard shortcut opens the popup instead of filling a card. */
export type CardShortcutHold =
  /** The page shows no card form Pateat knows of, or on a site it leaves out. */
  | "no-section"
  /** The page holds no card form Pateat may fill now, or a judgement still runs. */
  | "not-ready"
  /**
   * The page asks for a card's expiry date and security code alone (ADR 0035 amendment of
   * 2026-12-25): the popup says for whose login the card is kept.
   */
  | "verification"
  /** The site's default and the card the page's digits decide differ. */
  | "conflict"
  /** No step of the order decides a card, and no card was filled on this device. */
  | "undecided";

/**
 * The card the keyboard shortcut fills (ADR 0035 amendment of 2026-12-11), from the
 * popup's section for the tab: the card the section chooses (`chooseCard`: the only one,
 * the site's default, the one the page's digits decide, the default for all sites), else
 * the card last filled on this device (`uses`, by {@link cardKey}). None while the page is
 * not ready to fill or the site's default and the digits' card differ: the popup opens then.
 */
export function shortcutCard(
  section: CardSection | undefined,
  uses: ReadonlyMap<string, number>,
): { card: CardChoice; by: CardChoiceSource | "last-used" } | { hold: CardShortcutHold } {
  if (!section?.documentId) return { hold: "no-section" };
  if (!section.ready || section.pending) return { hold: "not-ready" };
  if (section.verify) return { hold: "verification" };
  if (section.conflict) return { hold: "conflict" };
  const { preselect } = section;
  const chosen = preselect && section.cards.find((card) => cardKey(card) === cardKey(preselect));
  if (preselect && chosen) return { card: chosen, by: preselect.by };
  let last: { card: CardChoice; at: number } | undefined;
  for (const card of section.cards) {
    const at = uses.get(cardKey(card));
    if (at !== undefined && (!last || at > last.at)) last = { card, at };
  }
  return last ? { card: last.card, by: "last-used" } : { hold: "undecided" };
}
