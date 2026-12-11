import type { TFunction } from "i18next";
import { useQuery } from "@tanstack/react-query";
import { CreditCard, Globe, Star } from "lucide-react";
import { useState } from "react";
import { Button } from "../options/button";
import {
  cardDefaultFailureText,
  cardDetailLabel,
  cardFillFailureText,
  type CardClient,
  type CardReason,
  type CardSection,
  type CardSectionResponse,
} from "../login/card-fill-wire";
import type { NoticeText, Tone } from "./site-actions";
import { Line } from "./site-line";
import { unicodeHost } from "./unicode-host";

const cardValue = (card: { connectionId: string; itemId: string }) =>
  JSON.stringify([card.connectionId, card.itemId]);

/**
 * The tab's card section from the worker (ADR 0035 amendment of 2026-12-11): what it holds
 * now (`card.state`) at once, then the answer once the page is judged (`card.ensure`),
 * read again while a judgement runs. The settings that hide the page's status leave it.
 */
export function useCardSection(client: CardClient | undefined, tabId: number | undefined) {
  const enabled = client !== undefined && tabId !== undefined;
  const state = useQuery({
    queryKey: ["popup", "card", "state", tabId],
    queryFn: () => client!.state(tabId!),
    enabled,
    refetchInterval: (query) => (query.state.data?.section?.pending ? 1000 : false),
    staleTime: 0,
    gcTime: 0,
  });
  const ensure = useQuery({
    queryKey: ["popup", "card", "ensure", tabId],
    queryFn: () => client!.ensure(tabId!),
    enabled: enabled && state.isFetched,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  // The later answer wins: a judgement that ends while the state is read again shows.
  const latest: CardSectionResponse | undefined =
    ensure.data && ensure.dataUpdatedAt >= state.dataUpdatedAt ? ensure.data : state.data;
  return { section: latest?.section, refetch: () => state.refetch() };
}

/** What the section says for one reason. */
export function cardReasonText(reason: CardSection["reasons"][number], t: TFunction): string {
  const host = reason.host && unicodeHost(reason.host);
  const texts: Record<CardReason, () => string> = {
    checking: () => t("Checking this page's card form…"),
    "no-card": () => t("The vault has no card item Pateat can use."),
    "vault-locked": () =>
      t("The vault that holds your cards is locked. Unlock it in the settings."),
    "not-connected": () => t("Pateat's AI is not set up, so Pateat cannot check this card form."),
    "ai-unavailable": () =>
      t("Pateat's AI could not check this card form now. Reopen this popup later."),
    "daily-limit": () => t("The card form checks for today or this month are used up."),
    "site-paused": () => t("Pateat is paused on this site, so it does not check its card form."),
    "private-window": () =>
      t("Pateat is off in this private window, so it does not check card forms."),
    "personal-details-off": () =>
      host
        ? t(
            "Other personal-detail forms are off for {{host}}, so Pateat does not fill cards there.",
            {
              host,
            },
          )
        : t(
            "Other personal-detail forms are off for this site, so Pateat does not fill cards here.",
          ),
    "not-checked": () => t("Pateat could not read this page's inputs."),
    incomplete: () => t("Pateat found no complete card form on this page."),
    "frame-not-filled": () =>
      host
        ? t("Pateat does not fill the frame from {{host}} on this page.", { host })
        : t("Pateat does not fill a frame on this page that has no address of its own."),
    "frame-site-excluded": () =>
      host
        ? t(
            "{{host}} is excluded or not among the allowed sites, so Pateat fills no card on this page.",
            { host },
          )
        : t(
            "A part of this page is on a site that is excluded or not among the allowed sites, so Pateat fills no card here.",
          ),
  };
  return texts[reason.code]();
}

/**
 * One destination line: the details Pateat fills into a document, and its host, decoded
 * when it is readable (`unicodeHost`); the section shows its Punycode beside a decoded one.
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
 * The popup's card section: the top page's site, the hosts Pateat fills with which card
 * details, the card items it may use with the one chosen for the person and the person's
 * default cards marked, and why nothing can be filled. **Fill** asks the worker to fill the
 * chosen card; nothing is filled otherwise. The chosen card can be made the site's default
 * or the default for all sites, or stop being either (ADR 0035 amendment of 2026-12-11).
 */
export function CardFillSection({
  t,
  client,
  tabId,
  section,
  noAccount,
  busy,
  onBusy,
  say,
  refetch,
}: {
  t: TFunction;
  client: CardClient;
  tabId: number;
  section: CardSection;
  /** No login item matches the site: the section says the vault holds no account. */
  noAccount: boolean;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  say: (text: NoticeText, tone: Tone) => void;
  refetch: () => Promise<unknown>;
}) {
  const [picked, setPicked] = useState("");
  const site = section.site.registrable ?? section.site.host;
  const readable = unicodeHost(site);
  const checked = section.cards.some((card) => cardValue(card) === picked)
    ? picked
    : section.preselect
      ? cardValue(section.preselect)
      : "";
  const chosen = section.cards.find((card) => cardValue(card) === checked);
  const siteDefault = section.defaults?.site && cardValue(section.defaults.site);
  const allDefault = section.defaults?.all && cardValue(section.defaults.all);
  /** The chosen card can be a default: it has a synced reference to store. */
  const defaultable = Boolean(section.ready && chosen && !chosen.noDefault && section.documentId);
  const isDefault = (scope: "site" | "all") =>
    chosen !== undefined && cardValue(chosen) === (scope === "site" ? siteDefault : allDefault);
  /** Makes the chosen card the site's or all sites' default, or clears that default. */
  const setDefault = async (scope: "site" | "all") => {
    if (!chosen || !section.documentId || busy) return;
    const clear = isDefault(scope);
    onBusy(true);
    say((translate) => translate("Saving…"), "progress");
    try {
      const response = await client.setDefault({
        tabId,
        documentId: section.documentId,
        scope,
        card: clear ? null : { connectionId: chosen.connectionId, itemId: chosen.itemId },
      });
      const done = (translate: TFunction) =>
        scope === "all"
          ? clear
            ? translate("No card is the default for all sites now.")
            : translate("{{name}} is now the default card for all sites.", { name: chosen.name })
          : clear
            ? translate("{{site}} no longer has a default card.", { site: readable })
            : translate("{{name}} is now the default card for {{site}}.", {
                name: chosen.name,
                site: readable,
              });
      say(
        (translate) =>
          response.ok ? done(translate) : cardDefaultFailureText(response.reason, translate),
        response.ok ? "success" : "error",
      );
    } catch {
      say(
        (translate) =>
          translate("The default card may not have been saved. Reopen this popup to see it."),
        "error",
      );
    } finally {
      onBusy(false);
      await refetch().catch(() => undefined);
    }
  };
  const fill = async () => {
    if (!chosen || !section.documentId || busy) return;
    onBusy(true);
    say((translate) => translate("Filling…"), "progress");
    try {
      const response = await client.fill({
        tabId,
        documentId: section.documentId,
        connectionId: chosen.connectionId,
        itemId: chosen.itemId,
      });
      say(
        (translate) =>
          response.ok
            ? translate("Filled the card details. Check them, then submit the form yourself.")
            : cardFillFailureText(response.reason, translate),
        response.ok ? "success" : "error",
      );
    } catch {
      say(
        (translate) => translate("Nothing was filled. Reopen this popup and try again."),
        "error",
      );
    } finally {
      onBusy(false);
      await refetch().catch(() => undefined);
    }
  };
  return (
    <section className="popup-card" aria-labelledby="popup-card-heading">
      <div className="popup-section-head">
        <h3 id="popup-card-heading">{t("Card details")}</h3>
        <p id="popup-card-site" className="popup-card-site">
          <Globe size={16} strokeWidth={2} aria-hidden="true" />
          <span className="popup-choice-main">
            <span className="popup-choice-title">{readable}</span>
            {readable !== site && (
              <span id="popup-card-punycode" className="popup-choice-sub">
                {t("Punycode: {{host}}", { host: site })}
              </span>
            )}
          </span>
        </p>
      </div>
      {section.destinations.length > 0 && (
        <ul
          id="popup-card-destinations"
          className="popup-lines"
          aria-label={t("Where Pateat fills")}
        >
          {section.destinations.map((destination) => (
            // The worker gives one destination per host.
            <Line key={destination.host} tone="idle">
              <span className="popup-choice-main">
                <span>{cardDestinationText(destination, t)}</span>
                {unicodeHost(destination.host) !== destination.host && (
                  <span className="popup-choice-sub">
                    {t("Punycode: {{host}}", { host: destination.host })}
                  </span>
                )}
              </span>
            </Line>
          ))}
        </ul>
      )}
      {section.cards.length > 0 && (
        <fieldset className="popup-fieldset">
          <legend className="visually-hidden">{t("Card to fill")}</legend>
          <div className="popup-choices">
            {section.cards.map((card) => {
              const marks = [
                ...(cardValue(card) === siteDefault ? [t("Default for this site")] : []),
                ...(cardValue(card) === allDefault ? [t("Default for all sites")] : []),
              ];
              const sub = [
                card.reprompt
                  ? t("{{account}} · asks for the master password", { account: card.account })
                  : card.account,
                ...marks,
              ].join(t("cardMarkSeparator"));
              return (
                <label key={cardValue(card)} className="popup-choice">
                  <input
                    type="radio"
                    name="popup-card"
                    value={cardValue(card)}
                    checked={checked === cardValue(card)}
                    disabled={busy || !section.ready}
                    aria-label={t("{{title}}, {{sub}}", { title: card.name, sub })}
                    onChange={() => setPicked(cardValue(card))}
                  />
                  <span className="popup-avatar">
                    <CreditCard size={16} strokeWidth={2} aria-hidden="true" />
                  </span>
                  <span className="popup-choice-main">
                    <span className="popup-choice-title">{card.name}</span>
                    <span className="popup-choice-sub">{sub}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}
      {(section.reasons.length > 0 || noAccount || section.conflict) && (
        <ul id="popup-card-reasons" className="popup-lines" aria-live="polite">
          {section.reasons.map((reason) => (
            <Line
              key={`${reason.code} ${reason.host ?? ""}`}
              tone={
                reason.code === "checking" || reason.code === "frame-not-filled" ? "idle" : "warn"
              }
            >
              {cardReasonText(reason, t)}
            </Line>
          ))}
          {section.conflict && (
            <Line tone="idle" id="popup-card-conflict">
              {t(
                "The page shows the last digits of another card than this site's default. Choose the card to fill.",
              )}
            </Line>
          )}
          {noAccount && (
            <Line tone="idle" id="popup-card-no-account">
              {t("The vault holds no account for this site.")}
            </Line>
          )}
        </ul>
      )}
      {section.ready && (
        <Button
          id="popup-card-fill"
          type="button"
          className="w-full gap-2"
          disabled={busy || !chosen}
          focusableWhenDisabled={busy}
          onClick={() => void fill()}
        >
          <CreditCard size={16} strokeWidth={2} aria-hidden="true" />
          {t("Fill")}
        </Button>
      )}
      {defaultable && (
        <div className="popup-actions">
          {section.site.registrable && (
            <Button
              id="popup-card-default"
              type="button"
              variant="outline"
              className="flex-1 basis-40 gap-2"
              disabled={busy}
              focusableWhenDisabled={busy}
              onClick={() => void setDefault("site")}
            >
              <Star size={16} strokeWidth={2} aria-hidden="true" />
              {isDefault("site")
                ? t("Stop using as default for this site")
                : t("Use as default for this site")}
            </Button>
          )}
          <Button
            id="popup-card-default-all"
            type="button"
            variant="outline"
            className="flex-1 basis-40 gap-2"
            disabled={busy}
            focusableWhenDisabled={busy}
            onClick={() => void setDefault("all")}
          >
            <Star size={16} strokeWidth={2} aria-hidden="true" />
            {isDefault("all")
              ? t("Stop using as default for all sites")
              : t("Use as default for all sites")}
          </Button>
        </div>
      )}
    </section>
  );
}
