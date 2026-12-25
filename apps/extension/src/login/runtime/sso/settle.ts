// The end of an SSO flow on an RP page that stays after an IdP that showed no page and proves
// nothing about the sign-in (#2374, ADR 0026 amendment of 2026-12-25).
import { quietly } from "../session-store";
import { frameKey } from "../steps";
import type { SsoWork } from "../sso-state";
import type { LiveDocument } from "../types";
import type { Runtime } from "../state";
import { cancelSso } from "./flow";
import { returned, whileReading } from "./return";

/**
 * How long an RP page has to stay after it was read before it counts as the place the
 * sign-in ended, and not as the RP's own page on the way to its IdP, which moves on.
 */
export const SSO_RETURN_SETTLE_MS = 10_000;

/**
 * Reads `live`, an RP page that proved nothing before the IdP was seen, once more after
 * `SSO_RETURN_SETTLE_MS`, unless the tab or the flow went on meanwhile. A page that asks
 * for no sign-in, shows no entry of the flow and is not empty ends the flow as signed in,
 * unconfirmed: it no longer holds the RP and the IdP in other tabs, and nothing is saved or
 * learned from it. Any other page keeps the flow waiting, and one that could not be judged
 * then, as while it still loads, is read again after the same time.
 */
export function settleReturn(rt: Runtime, work: SsoWork, live: LiveDocument): void {
  clearTimeout(work.settling);
  work.settling = setTimeout(
    () => void quietly(rt, () => endSettled(rt, work, live)),
    SSO_RETURN_SETTLE_MS,
  );
}

/** Why a reading said nothing about the page itself, which is then read again. */
const unread = new Set(["unscoped", "unread", "loading", "incomplete"]);

async function endSettled(rt: Runtime, work: SsoWork, live: LiveDocument): Promise<void> {
  const waits = () =>
    !work.ended &&
    work.phase === "entering-idp" &&
    work.live === live &&
    rt.documents.get(frameKey(live.document)) === live;
  if (!waits() || work.reading) return;
  // An entry chosen by its label alone may have gone to another provider: such a flow is
  // never recorded as signed in, as where the page proves the sign-in (`ssoAdmit`).
  const labeled = work.entry?.labeled === true;
  const result = await whileReading(work, () => returned(rt, work, live, true, labeled, true));
  if (!waits()) return;
  if (result === "evidence") cancelSso(rt, live.document.tabId, "sso-idp-unseen");
  // The site's sign-in or another account that shows only since the first reading, or an
  // error page of the site.
  else if (result === "refused") cancelSso(rt, live.document.tabId, "sso-return-unconfirmed");
  else if (unread.has(result)) settleReturn(rt, work, live);
}
