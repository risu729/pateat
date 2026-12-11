import { registrableSite } from "@pateat/contracts/site";
import type { CodeOffer, CodeOfferOptions } from "./offer";

/** The code or link a source gives a wait, before it is sealed with its source. */
export type MatchedValue = { kind: "code"; value: string } | { kind: "link"; url: string };

/** What the match reads of a wait (ADR 0092, Matching). */
export type MatchedWait = {
  site: string;
  channel: "email" | "sms" | "any";
  kind: "code" | "link";
  codeLength: number | null;
  since: number;
  expires: number;
};

const HOST = /^[a-z0-9.-]+$/u;
const IPV4 = /^[\d.]+$/u;

/**
 * A host's registrable domain, or `undefined` for anything that is no plain host name: an
 * IP address in any form the URL parser reads as one, a bracketed IPv6 address, a bare
 * public suffix or `localhost`.
 */
function siteOf(host: string): string | undefined {
  const lower = host.toLowerCase().replace(/\.$/u, "");
  if (!HOST.test(lower)) return undefined;
  const hostname = URL.parse(`https://${lower}`)?.hostname;
  if (hostname === undefined || IPV4.test(hostname) || !hostname.includes(".")) return undefined;
  return registrableSite(`https://${hostname}`);
}

/**
 * Whether `host` sends for `site`: its registrable domain is the site's, or is exactly one
 * the owner listed for the site. A listed entry is not widened, so `mail.example.com`
 * listed never matches, and no IP address passes on either side.
 */
export function domainFits(host: string, site: string, options: CodeOfferOptions): boolean {
  const found = siteOf(host);
  if (found === undefined || siteOf(site) !== site) return false;
  if (found === site) return true;
  return (options.senderDomains[site] ?? []).some(
    (listed) => siteOf(listed) !== undefined && listed.toLowerCase().replace(/\.$/u, "") === found,
  );
}

/**
 * Host names in a text, whole: a name is never cut out of a longer one, so `notluma.com`,
 * `evil_luma.com` and `luma.com.example` do not name `luma.com`. Covers a URL's host and
 * a bare domain or address.
 */
const HOST_IN_TEXT =
  /(?<![\p{L}\p{N}._-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}])/giu;

/**
 * A WebOTP line (`@luma.com #123456`, optionally followed by ` @embedded.example`): its
 * first host is the top-level site the code is for.
 */
const WEBOTP_LINE = /^[ \t]*@([^\s#@]+)[ \t]+#[^\s#@]+(?:[ \t]+@[^\s#@]+)?[ \t]*$/gmu;

/**
 * Whether an SMS text names `site` by its registrable domain (step 1 of the SMS check). A
 * text with WebOTP lines names only the site they all give, whatever other domains it
 * holds; otherwise any whole host name in it counts.
 */
export function textNamesSite(text: string, site: string): boolean {
  const webOtp = [...text.matchAll(WEBOTP_LINE)].map(([, host]) => host ?? "");
  if (webOtp.length > 0) return webOtp.every((host) => siteOf(host) === site);
  for (const [host] of text.matchAll(HOST_IN_TEXT)) if (siteOf(host) === site) return true;
  return false;
}

function senderRecorded(sender: string | null, site: string, options: CodeOfferOptions) {
  const own = sender?.trim().toLowerCase();
  return (
    !!own && (options.smsSenders[site] ?? []).some((known) => known.trim().toLowerCase() === own)
  );
}

function sourceFits(wait: MatchedWait, offer: CodeOffer, options: CodeOfferOptions): boolean {
  if (offer.channel === "mail")
    return (
      wait.channel !== "sms" &&
      offer.authenticatedDomain !== null &&
      domainFits(offer.authenticatedDomain, wait.site, options)
    );
  // Step 3, asking a model whether the sender names the site, comes with FumiOffer.
  return (
    wait.channel !== "email" &&
    (textNamesSite(offer.text ?? "", wait.site) || senderRecorded(offer.sender, wait.site, options))
  );
}

/** A link's normalized URL when it is an https link of the site without user info. */
function siteLink(url: string, site: string, options: CodeOfferOptions): string | undefined {
  const parsed = URL.parse(url);
  if (parsed?.protocol !== "https:" || parsed.username !== "" || parsed.password !== "")
    return undefined;
  return domainFits(parsed.hostname, site, options) ? parsed.href : undefined;
}

/**
 * The one code or link `offer` holds for `wait`. "One" counts distinct values: the same
 * code twice, or one link written two ways that normalize to the same URL, is one.
 */
function valueOf(
  wait: MatchedWait,
  offer: CodeOffer,
  options: CodeOfferOptions,
): MatchedValue | undefined {
  if (wait.kind === "code") {
    const codes = new Set(
      offer.codes
        .filter((code) => wait.codeLength === null || code.length === wait.codeLength)
        .map((code) => code.value),
    );
    const [code] = codes;
    return codes.size === 1 && code !== undefined ? { kind: "code", value: code } : undefined;
  }
  const links = new Set(offer.links.map((link) => siteLink(link.url, wait.site, options)));
  links.delete(undefined);
  const [url] = links;
  return links.size === 1 && url !== undefined ? { kind: "link", url } : undefined;
}

/** The code or link `offer` gives `wait`, or `undefined` when it does not match it. */
export function matchOffer(
  wait: MatchedWait,
  offer: CodeOffer,
  options: CodeOfferOptions,
): MatchedValue | undefined {
  const received = offer.receivedAt === null ? Number.NaN : Date.parse(offer.receivedAt);
  if (!(received >= wait.since && received < wait.expires)) return undefined;
  return sourceFits(wait, offer, options) ? valueOf(wait, offer, options) : undefined;
}
