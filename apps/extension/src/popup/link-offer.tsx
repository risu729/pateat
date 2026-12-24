import type { TFunction } from "i18next";
import { ExternalLink } from "lucide-react";
import type { LinkOfferShown } from "../login/code-wait-wire";
import { Button } from "../options/button";

// The popup's question about a sign-in link for the login's site that came in mail of
// another domain (ADR 0092 amendment of 2026-12-24). It names the mail's whole
// authenticated domain, in ASCII so a look-alike letter shows, and never the From name or
// the link itself; nothing opens it but one of these buttons.

/** "A sign-in link for login.example arrived from mail.example.", in the popup's language. */
export const linkOfferText = (offer: LinkOfferShown, t: TFunction): string =>
  t("A sign-in link for {{host}} arrived from {{sender}}. Pateat opens it only if you say so.", {
    host: offer.host,
    sender: offer.sender,
  });

/** The ID of the offer's line in the page section, which describes both buttons. */
const LINE_ID = "popup-page-link-offer";

export function LinkOfferActions({
  t,
  offer,
  busy,
  onOpen,
}: {
  t: TFunction;
  offer: LinkOfferShown;
  busy: boolean;
  onOpen: (offer: LinkOfferShown, always: boolean) => void;
}) {
  return (
    <div className="grid gap-2">
      <Button
        id="popup-open-link-offer"
        type="button"
        className="w-full gap-2"
        aria-describedby={LINE_ID}
        disabled={busy}
        focusableWhenDisabled={busy}
        onClick={() => onOpen(offer, false)}
      >
        <ExternalLink size={16} strokeWidth={2} aria-hidden="true" />
        {t("Open the sign-in link")}
      </Button>
      <Button
        id="popup-always-open-link-offer"
        type="button"
        variant="outline"
        className="w-full"
        aria-describedby={`${LINE_ID} popup-link-offer-always`}
        disabled={busy}
        focusableWhenDisabled={busy}
        onClick={() => onOpen(offer, true)}
      >
        {t("Always open from this sender")}
      </Button>
      <p id="popup-link-offer-always" className="popup-muted">
        {t(
          "With Always open, Pateat opens sign-in links for {{site}} from {{sender}} without asking, on all your devices. It opens a link from anyone who can send mail from this domain. You can undo this in Settings.",
          { site: offer.site, sender: offer.sender },
        )}
      </p>
    </div>
  );
}
