import {
  MAX_CARD_SITE_DEFAULTS,
  withCardDefault,
  type LocalSettings,
  type VaultCatalog,
} from "@pateat/contracts";
import { CreditCard, Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n";
import { cardChoices, cardKey, cardReference, referencedCard } from "../login/card-choice";
import { unicodeHost } from "../popup/unicode-host";
import { Button } from "./button";
import { controlClass, fieldClass, Panel, Row, RowList, RowSub, RowTitle, StatusLines } from "./ui";

export const CARD_DEFAULTS_SECTION = "cards";

/** The select's value for a stored default that names no card Pateat may use here. */
const UNAVAILABLE = "unavailable";

/**
 * The person's default cards (ADR 0035 amendment of 2026-12-11): the one for all sites,
 * chosen here or in the popup's card section, and each site's, set in the popup and removed
 * here. Synced with the profile; only the card item's account and ID are stored. A default
 * that names a card Pateat cannot use on this device stays, as another device may use it,
 * and the popup ignores it.
 */
export function CardDefaults({
  draft,
  catalog,
  edit,
}: {
  draft: LocalSettings;
  catalog: VaultCatalog;
  edit: (update: (value: LocalSettings) => void) => boolean;
}) {
  const { t } = useTranslation(undefined, { i18n });
  const { cards } = cardChoices(draft, catalog);
  const all = referencedCard(draft.cardDefault, cards, catalog);
  // A card whose account is not known yet or is connected here twice has no reference to
  // store, so it can be no default.
  const choosable = cards.filter((card) => cardReference(card, catalog));
  const sites = draft.cardSiteDefaults ?? [];
  const unavailable = t("A card that Pateat cannot use on this device");
  /** Sets or clears a default in the draft; a full list is the popup's to refuse. */
  const change = (site: string | "all", card: (typeof cards)[number] | undefined) =>
    edit((value) => {
      const reference = card && cardReference(card, catalog);
      if (card && !reference) return;
      const next = withCardDefault(value, site, reference);
      if (next === "full") return;
      delete value.cardDefault;
      delete value.cardSiteDefaults;
      Object.assign(value, next);
    });
  return (
    <Panel id={CARD_DEFAULTS_SECTION} headingId="card-defaults-heading" title={t("Cards")}>
      <StatusLines
        muted
        lines={[
          {
            tone: "idle",
            icon: Info,
            text: t(
              "On a payment page the popup chooses the only card, else the site's default card, else the card whose last digits the page shows, else the default card for all sites. The keyboard shortcut fills the same card, or else the card last used on this device. Applies on all your devices.",
            ),
          },
        ]}
      />
      <label className={fieldClass}>
        {t("Default card for all sites")}
        <select
          id="card-default-all"
          className={controlClass}
          value={all ? cardKey(all) : draft.cardDefault ? UNAVAILABLE : ""}
          onChange={(event) =>
            change(
              "all",
              choosable.find((card) => cardKey(card) === event.target.value),
            )
          }
        >
          <option value="">{t("None")}</option>
          {!all && draft.cardDefault && (
            <option value={UNAVAILABLE} disabled>
              {unavailable}
            </option>
          )}
          {choosable.map((card) => (
            <option key={cardKey(card)} value={cardKey(card)}>
              {t("{{name}} ({{account}})", { name: card.name, account: card.account })}
            </option>
          ))}
        </select>
      </label>
      <h3 id="card-site-defaults-heading" className="m-0 text-base font-semibold">
        {t("Default cards of sites ({{count}} of {{max}})", {
          count: sites.length,
          max: MAX_CARD_SITE_DEFAULTS,
        })}
      </h3>
      {sites.length ? (
        <RowList id="card-site-defaults">
          {sites.map((entry) => {
            const card = referencedCard(entry, cards, catalog);
            const site = unicodeHost(entry.site);
            return (
              <Row
                key={entry.site}
                icon={CreditCard}
                main={
                  <>
                    <RowTitle>{site}</RowTitle>
                    <RowSub>
                      {card
                        ? t("{{name}} ({{account}})", { name: card.name, account: card.account })
                        : unavailable}
                    </RowSub>
                  </>
                }
                actions={
                  <Button
                    type="button"
                    variant="outline"
                    aria-label={t("Remove the default card of {{site}}", { site })}
                    onClick={() => change(entry.site, undefined)}
                  >
                    {t("Remove")}
                  </Button>
                }
              />
            );
          })}
        </RowList>
      ) : (
        <p id="card-site-defaults-empty" className="m-0 text-sm text-ink-muted">
          {t(
            'No site has a default card. Choose one with "Use as default for this site" in the popup on a payment page.',
          )}
        </p>
      )}
    </Panel>
  );
}
