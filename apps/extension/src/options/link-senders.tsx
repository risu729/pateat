import { linkSenderKey, MAX_LINK_SENDERS, type LocalSettings } from "@pateat/contracts";
import { Info, MailCheck } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n";
import { Button } from "./button";
import { Panel, Row, RowList, RowSub, RowTitle, StatusLines } from "./ui";

export const LINK_SENDERS_SECTION = "link-senders";

/**
 * The mail senders whose sign-in links open without asking (ADR 0092 amendment of
 * 2026-12-24): added only by **Always open from this sender** in the popup, and removed
 * here. The site and the mail's whole authenticated domain show in ASCII, as the popup shows
 * them, so a look-alike letter stands out. Shared by all the owner's devices.
 */
export function LinkSenders({
  draft,
  edit,
}: {
  draft: LocalSettings;
  edit: (update: (value: LocalSettings) => void) => boolean;
}) {
  const { t } = useTranslation(undefined, { i18n });
  const heading = useRef<HTMLHeadingElement>(null);
  const senders = draft.linkSenders ?? [];
  function remove(key: string) {
    const removed = edit((value) => {
      const left = (value.linkSenders ?? []).filter((entry) => linkSenderKey(entry) !== key);
      if (left.length) value.linkSenders = left;
      else delete value.linkSenders;
    });
    // The pressed button goes with its row, so focus moves to the list's heading.
    if (removed) heading.current?.focus({ preventScroll: true });
  }
  return (
    <Panel id={LINK_SENDERS_SECTION} headingId="link-senders-heading" title={t("Sign-in links")}>
      <StatusLines
        muted
        lines={[
          {
            tone: "idle",
            icon: Info,
            text: t(
              "Pateat asks in the popup before it opens a sign-in link that a site sends from another domain, unless the sign-in page's terms links lead to that domain. It opens links from the senders below without asking, only for the site shown. Applies on all your devices.",
            ),
          },
        ]}
      />
      <h3
        id="link-senders-list-heading"
        ref={heading}
        tabIndex={-1}
        className="m-0 text-base font-semibold"
      >
        {t("Senders whose links always open ({{count}} of {{max}})", {
          count: senders.length,
          max: MAX_LINK_SENDERS,
        })}
      </h3>
      {senders.length ? (
        <RowList id="link-senders-list">
          {senders.map((entry) => (
            <Row
              key={linkSenderKey(entry)}
              icon={MailCheck}
              main={
                <>
                  <RowTitle>{entry.site}</RowTitle>
                  <RowSub>{t("Links from {{sender}}", { sender: entry.domain })}</RowSub>
                </>
              }
              actions={
                <Button
                  type="button"
                  variant="outline"
                  aria-label={t("Stop always opening links for {{site}} from {{sender}}", {
                    site: entry.site,
                    sender: entry.domain,
                  })}
                  onClick={() => remove(linkSenderKey(entry))}
                >
                  {t("Remove")}
                </Button>
              }
            />
          ))}
        </RowList>
      ) : (
        <p id="link-senders-empty" className="m-0 text-sm text-ink-muted">
          {t(
            'None. Add one with "Always open from this sender" in the popup when a sign-in link arrives.',
          )}
        </p>
      )}
    </Panel>
  );
}
