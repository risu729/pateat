import type { TFunction } from "i18next";
import { localClock } from "../time";

// What the toolbar badge says of a code or link sent to the person that the tab's login waits
// for (ADR 0092).

/**
 * A code sent to the person that the tab's login waits for: the channel the wait asks for
 * and when the service ends it, in epoch milliseconds.
 */
export type BadgeCodeWait = {
  channel: "email" | "sms" | "any";
  /** A sign-in link, or a code or link before the next page is known (ADR 0092). */
  kind?: "link" | "any" | undefined;
  expires: number;
  /** A link from another domain that opens only if the person says so in the popup. */
  offer?: { host: string; sender: string } | undefined;
  /** The code of a page that may move money, filled in only if the person says so there. */
  fill?: { arrived?: true | undefined } | undefined;
};

/** The badge text of a tab whose login waits for a code sent to the person. */
export const CODE_WAIT_TEXT = "✉";
/**
 * And once a link of another domain came, or the code of a page that may move money, which the
 * popup asks about.
 */
export const LINK_OFFER_TEXT = "✉?";

/** The tooltip of a tab whose login waits for a code, by the wait's channel. */
const CODE_WAIT_TITLES = {
  email: "Pateat: waiting for the code sent by email, until {{time}}. Click to stop waiting.",
  sms: "Pateat: waiting for the code sent by SMS, until {{time}}. Click to stop waiting.",
  any: "Pateat: waiting for the code sent by email or SMS, until {{time}}. Click to stop waiting.",
} as const;
/** The tooltip of a tab whose login waits for a sign-in link, or either. */
const LINK_WAIT_TITLES = {
  link: "Pateat: waiting for the sign-in link sent by email, until {{time}}. Click to stop waiting.",
  any: "Pateat: waiting for the code or sign-in link sent to you, until {{time}}. Click to stop waiting.",
} as const;

/** Whether the wait asks the person something in the popup. */
export const asksPerson = ({ offer, fill }: BadgeCodeWait): boolean =>
  offer !== undefined || fill?.arrived === true;

export function codeWaitTitle(wait: BadgeCodeWait, t: TFunction): string {
  if (wait.offer)
    return t(
      "Pateat: a sign-in link for {{host}} arrived from {{sender}}. Click to choose whether to open it.",
      wait.offer,
    );
  if (wait.fill?.arrived)
    return t(
      "Pateat: a code arrived for a page that may move money. Click to choose whether to fill it in.",
    );
  return t(wait.kind ? LINK_WAIT_TITLES[wait.kind] : CODE_WAIT_TITLES[wait.channel], {
    time: localClock(wait.expires),
  });
}
