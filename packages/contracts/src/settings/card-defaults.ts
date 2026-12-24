import * as v from "valibot";
import { siteKey } from "../site-key";
import { hostnameSchema, identifier, vaultServerSchema } from "./schema-primitives";

// Default cards (ADR 0035 amendment of 2026-12-11, "default → last 4 digits → last
// used"): a card the person set for a site, the top page's registrable domain, and one
// for all sites. Only what the person set is stored, and only the item's reference: its
// provider account and item ID, the same on every device that connects the account (ADR
// 0023), never the card's name or any of its values. A profile part (ADR 0024).

/** Sites with a default card at most; a new one past it is refused. */
export const MAX_CARD_SITE_DEFAULTS = 200;

/** A card item: its provider account, as a synced reference names it, and its item ID. */
export const cardItemReferenceSchema = v.strictObject({
  provider: identifier,
  server: vaultServerSchema,
  userId: identifier,
  itemId: identifier,
});
export type CardItemReference = v.InferOutput<typeof cardItemReferenceSchema>;

/**
 * The site a default card is kept for: the registrable domain of the tab's top page, as
 * the popup shows it (`siteKey`: the host itself for `localhost` or an IP address), never a
 * frame's, so a payment service's frame carries no card from one shop to another.
 * `undefined` for a page with none, as a bare public suffix.
 */
export const cardDefaultSite = (origin: string): string | undefined => siteKey(origin);

export const cardSiteDefaultSchema = v.strictObject({
  site: v.pipe(
    hostnameSchema,
    v.check(
      (site) => cardDefaultSite(`https://${site}`) === site,
      "Use a registrable domain, the site of a page",
    ),
  ),
  ...cardItemReferenceSchema.entries,
});
export type CardSiteDefault = v.InferOutput<typeof cardSiteDefaultSchema>;

export const cardSiteDefaultsSchema = v.pipe(
  v.array(cardSiteDefaultSchema),
  v.maxLength(MAX_CARD_SITE_DEFAULTS),
  v.check(
    (entries) => new Set(entries.map((entry) => entry.site)).size === entries.length,
    "Duplicate sites",
  ),
);

/** Whether two references name the same card item. */
export const sameCardItem = (left: CardItemReference, right: CardItemReference): boolean =>
  left.provider === right.provider &&
  left.server === right.server &&
  left.userId === right.userId &&
  left.itemId === right.itemId;

const reference = (entry: CardItemReference): CardItemReference => ({
  provider: entry.provider,
  server: entry.server,
  userId: entry.userId,
  itemId: entry.itemId,
});

type CardDefaultSettings = {
  cardSiteDefaults?: CardSiteDefault[] | undefined;
  cardDefault?: CardItemReference | undefined;
};

/**
 * `settings` with the default card of `site` (or of all sites, `"all"`) set to `card`, or
 * removed with `undefined`; lists left empty are absent. A new site past
 * `MAX_CARD_SITE_DEFAULTS` is refused (`full`): the person removes one on the settings page
 * rather than Pateat dropping another site's choice. The same object when nothing changes.
 */
export function withCardDefault<T extends CardDefaultSettings>(
  settings: T,
  site: string | "all",
  card: CardItemReference | undefined,
): T | "full" {
  if (site === "all") {
    const current = settings.cardDefault;
    if (card ? current && sameCardItem(current, card) : !current) return settings;
    const { cardDefault: _removed, ...rest } = settings;
    return (card ? { ...rest, cardDefault: reference(card) } : rest) as T;
  }
  const entries = settings.cardSiteDefaults ?? [];
  const current = entries.find((entry) => entry.site === site);
  if (card ? current && sameCardItem(current, card) : !current) return settings;
  if (card && !current && entries.length >= MAX_CARD_SITE_DEFAULTS) return "full";
  const next = entries.filter((entry) => entry.site !== site);
  if (card) next.push({ site, ...reference(card) });
  const { cardSiteDefaults: _removed, ...rest } = settings;
  return (next.length ? { ...rest, cardSiteDefaults: next } : rest) as T;
}

/**
 * Merged site defaults cut to `MAX_CARD_SITE_DEFAULTS`: the service's entries are kept
 * first, as they are valid together, then the others in their order, so a sync of two
 * devices that each set defaults near the limit never fails on it.
 */
export function cardSiteDefaultsWithin(
  merged: readonly CardSiteDefault[],
  service: readonly CardSiteDefault[],
): CardSiteDefault[] {
  if (merged.length <= MAX_CARD_SITE_DEFAULTS) return [...merged];
  const fromService = new Set(service.map((entry) => entry.site));
  const kept = new Set(
    [
      ...merged.filter((entry) => fromService.has(entry.site)),
      ...merged.filter((entry) => !fromService.has(entry.site)),
    ].slice(0, MAX_CARD_SITE_DEFAULTS),
  );
  return merged.filter((entry) => kept.has(entry));
}
