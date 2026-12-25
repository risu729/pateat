import { registrableSite } from "@pateat/contracts/site";
import * as v from "valibot";
import { termsHostsResultSchema } from "../wire";
import { current, send } from "./attempt";
import type { SentCodeWait } from "./sent-code";
import { followsSentLink } from "./sent-route";
import type { Runtime } from "./state";
import type { Execution } from "./types";

// Who runs a site whose sign-in links come from another domain, as its sign-in page itself says
// (ADR 0092 amendment of 2026-12-25): `platform.claude.com` links its terms and its privacy
// policy to `www.anthropic.com` alone, and mails its links from `mail.anthropic.com`. A link in
// such mail opens without asking (`link-offer.ts`); any other is asked about.

/**
 * Domains that say nothing about who sent a mail, as anyone can have one of them send words of
 * their own to any address: mailbox providers, and services that share files, pages or events
 * by mail. A site may keep its terms on one of the latter, and a page with reCAPTCHA links
 * Google's. They never count as a page's operator, whatever else its links name.
 */
const ANYONES_MAIL: ReadonlySet<string> = new Set([
  // Files, pages, events, forms and code of any user.
  "google.com",
  "github.com",
  "gitlab.com",
  "notion.so",
  "notion.com",
  "dropbox.com",
  "box.com",
  "atlassian.com",
  "atlassian.net",
  "microsoft.com",
  "sharepoint.com",
  "office.com",
  "zoho.com",
  "medium.com",
  "substack.com",
  "typeform.com",
  "facebook.com",
  "linkedin.com",
  // Mailboxes.
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.jp",
  "ymail.com",
  "aol.com",
  "outlook.com",
  "outlook.jp",
  "hotmail.com",
  "hotmail.co.jp",
  "live.com",
  "live.jp",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "proton.me",
  "protonmail.com",
  "gmx.com",
  "gmx.net",
  "gmx.de",
  "web.de",
  "mail.com",
  "mail.ru",
  "yandex.ru",
  "yandex.com",
  "naver.com",
  "daum.net",
  "qq.com",
  "163.com",
  "126.com",
  "fastmail.com",
  "tutanota.com",
  "docomo.ne.jp",
  "ezweb.ne.jp",
  "au.com",
  "softbank.ne.jp",
  "softbank.jp",
  "ymobile.ne.jp",
  "rakuten.jp",
  "nifty.com",
  "ocn.ne.jp",
  "biglobe.ne.jp",
  "so-net.ne.jp",
  "excite.co.jp",
  "infoseek.jp",
  "comcast.net",
  "att.net",
  "verizon.net",
  "bigpond.com",
  "optusnet.com.au",
]);

/**
 * The registrable domains of `hosts`, undefined for a host without one. `ANYONES_MAIL` is left
 * out, except the site itself: Medium's own terms link says that Medium runs it.
 */
const domainsOf = (hosts: readonly string[], site: string) =>
  new Set(
    hosts
      .map((host) => registrableSite(`https://${host}`))
      .filter((domain) => domain === undefined || domain === site || !ANYONES_MAIL.has(domain)),
  );

/**
 * The one registrable domain, not the site's, that all of the page's own terms and privacy
 * links lead to (`hosts`), leaving out `ANYONES_MAIL`; undefined when they name none, more than
 * one or the site itself, or when a link that names nobody (`doubted`) leads elsewhere, as
 * nothing then says for sure that another domain runs it.
 */
export function operatorOf(
  { hosts, doubted }: { hosts: readonly string[]; doubted: readonly string[] },
  site: string,
): string | undefined {
  const domains = domainsOf(hosts, site);
  const [domain] = domains;
  return domains.size === 1 &&
    domain !== site &&
    [...domainsOf(doubted, site)].every((other) => other === domain)
    ? domain
    : undefined;
}

/**
 * Reads who runs the site from the page a login that follows a mailed link is about to press
 * on, for a wait that may bring one. Only this page is asked, just before its press: not the
 * page after it, and not a frame's or another site's document. A page that does not answer
 * names no one.
 */
export async function readOperator(
  rt: Runtime,
  run: Execution,
  wait: SentCodeWait | undefined,
): Promise<void> {
  if (!wait) return;
  delete wait.operator;
  const { document } = run.live;
  const site = registrableSite(run.recipe.origin);
  if (wait.kind === "code" || !followsSentLink(run) || document.frameId !== 0) return;
  if (site === undefined || registrableSite(document.origin) !== site) return;
  const answer = v.safeParse(
    termsHostsResultSchema,
    await send(rt, run.live, { type: "login.terms.hosts" }).catch(() => undefined),
  );
  if (!answer.success || !current(rt, run)) return;
  const operator = operatorOf(answer.output, site);
  if (operator !== undefined) wait.operator = operator;
}

/** Whether mail authenticated as `domain` is the operator's, its subdomains' included. */
export const fromOperator = (wait: SentCodeWait, domain: string): boolean =>
  wait.operator !== undefined && registrableSite(`https://${domain}`) === wait.operator;
