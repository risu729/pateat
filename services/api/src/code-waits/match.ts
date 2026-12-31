import { codeEmailSenderSchema, codeKeywordIn, type CodeWaitSenders } from "@pateat/contracts";
import { registrableSite } from "@pateat/contracts/site";
import * as v from "valibot";
import { chosenIn } from "./choices";
import { HOST_NAME, maskSource } from "./mask";
import type { CodeOffer } from "./offer";

/**
 * Which step of the check (ADR 0092, Matching) let the source through: `site` for step 1
 * (mail of the site's own domain, an SMS that names it), `learned` for step 2 (a learned
 * sender) or step 3 (a learned keyword), and `model` for step 4 (the model check). The
 * extension learns a sender and keywords only from a code that came through `model`.
 */
export type MatchedVia = "site" | "learned" | "model";

/** The step inside the match: a learned keyword is told apart, as it never gives a link. */
type Step = "site" | "learned" | "keyword" | "model";

type MatchedCode =
  | { kind: "code"; value: string }
  /** `chosen`: the link came through a domain the person always opens (`linkChosen`). */
  | { kind: "link"; url: string; chosen?: true }
  /** An `any` wait's code and link, at least one of them (ADR 0092, delivery 8). */
  | { kind: "any"; value: string | null; url: string | null; chosen?: true }
  /** A `choice` wait's choices the mail names, by their place among them. */
  | { kind: "choice"; chosen: number[] };

/** The code or link a source gives a wait, before it is sealed with its source. */
export type MatchedValue = MatchedCode & { via: MatchedVia };

/** What the match reads of a wait (ADR 0092, Matching). */
export type MatchedWait = {
  site: string;
  channel: "email" | "sms" | "any";
  kind: "code" | "link" | "any" | "choice";
  codeLength: number | null;
  /** The names of the page's choices, of a `choice` wait alone. */
  choices?: readonly string[];
  /** The registration, or the request of the page that said its code was sent before it. */
  since: number;
  expires: number;
  /** The site's learned senders and keywords the wait was registered with (ADR 0092). */
  senders: CodeWaitSenders;
};

const HOST = /^[a-z0-9.-]+$/u;
const IPV4 = /^[\d.]+$/u;

/**
 * A host's registrable domain, or `undefined` for anything that is no plain host name: an
 * IP address in any form the URL parser reads as one, a bracketed IPv6 address, a bare
 * public suffix or `localhost`.
 */
export function siteOf(host: string): string | undefined {
  const lower = host.toLowerCase().replace(/\.$/u, "");
  if (!HOST.test(lower)) return undefined;
  const hostname = URL.parse(`https://${lower}`)?.hostname;
  if (hostname === undefined || IPV4.test(hostname) || !hostname.includes(".")) return undefined;
  return registrableSite(`https://${hostname}`);
}

/** A host name as compared: lower case, without a trailing dot. */
const plainHost = (host: string) => host.toLowerCase().replace(/\.$/u, "");

/**
 * Which step of the mail check (ADR 0092, Matching) the authenticated domain fumi offers
 * (the From domain Cloudflare authenticated) meets for a wait: `site` when its
 * registrable domain is the wait's site (step 1), `learned` when it is exactly, ignoring
 * letter case, one of the wait's learned email senders (step 2).
 * A learned sender is not widened, so `mail.example.com` learned never matches mail of
 * `example.com` or `other.example.com`, and no IP address passes on either side.
 */
export function mailStep(
  domain: string,
  wait: Pick<MatchedWait, "site" | "senders">,
): "site" | "learned" | undefined {
  const found = siteOf(domain);
  if (found === undefined || siteOf(wait.site) !== wait.site) return undefined;
  if (found === wait.site) return "site";
  const host = plainHost(domain);
  return wait.senders.email.some(
    (learned) => siteOf(learned) !== undefined && plainHost(learned) === host,
  )
    ? "learned"
    : undefined;
}

/**
 * Whether mail of `domain` is mail the person chose to always open links from for the wait's
 * site (ADR 0092 amendment of 2026-12-24): exactly one of the wait's `links`, never a parent
 * or subdomain. It lets a link to the site itself through, never a code.
 */
function linkChosen(domain: string, wait: Pick<MatchedWait, "site" | "senders">): boolean {
  const host = plainHost(domain);
  return (
    siteOf(domain) !== undefined &&
    siteOf(wait.site) === wait.site &&
    (wait.senders.links ?? []).some((chosen) => plainHost(chosen) === host)
  );
}

/**
 * Whether a link's host may sign in for a wait: its registrable domain is the wait's site
 * or one of the wait's learned email senders itself, so a learned `mail.example.com` gives
 * no link host.
 */
export function linkHostFits(host: string, wait: Pick<MatchedWait, "site" | "senders">): boolean {
  const found = siteOf(host);
  if (found === undefined || siteOf(wait.site) !== wait.site) return false;
  return found === wait.site || wait.senders.email.some((learned) => plainHost(learned) === found);
}

/**
 * Host names in a text, whole: a name is never cut out of a longer one, so `notluma.com`,
 * `evil_luma.com` and `luma.com.example` do not name `luma.com`. Covers a URL's host and
 * a bare domain or address.
 */
const HOST_IN_TEXT = new RegExp(
  String.raw`(?<![\p{L}\p{N}._-])${HOST_NAME}(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}])`,
  "giu",
);

/** The host names of `site` that `text` holds, each once, in lower case. */
export function hostsOfSite(text: string, site: string): string[] {
  const hosts = [...text.matchAll(HOST_IN_TEXT)].map(([host]) => plainHost(host));
  return [...new Set(hosts)].filter((host) => siteOf(host) === site);
}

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

/** Step 2 of the SMS check: the sender is a learned one, trimmed and ignoring case. */
function senderLearned(sender: string | null, wait: MatchedWait) {
  const own = sender?.trim().toLowerCase();
  return !!own && wait.senders.sms.some((learned) => learned.trim().toLowerCase() === own);
}

/** Whether an SMS text holds a WebOTP line, which alone names the site it is for. */
const hasWebOtpLine = (text: string) => [...text.matchAll(WEBOTP_LINE)].length > 0;

/** Each source's fields a learned keyword is looked for in, masked. */
const maskedOffers = new WeakMap<CodeOffer, string[]>();

/**
 * Where a learned keyword is looked for, with every code and link masked (`maskSource`): a
 * mail's sender and subject only, since mail of a sender that gave a working code already
 * matches by the authenticated domain learned with it, and any mail may quote a name in its
 * text; an SMS's sender and text.
 */
function maskedFields(offer: CodeOffer): string[] {
  const known = maskedOffers.get(offer);
  if (known) return known;
  const fields =
    offer.channel === "mail" ? [offer.sender, offer.subject] : [offer.sender, offer.text];
  const masked = fields.flatMap((field) => (field ? [maskSource(field, offer)] : []));
  maskedOffers.set(offer, masked);
  return masked;
}

/**
 * Step 3 of the mail and SMS checks (ADR 0092, Learned senders and keywords): a keyword
 * learned for the site on the source's channel is in a mail's sender or subject, or an
 * SMS's sender or text, as the model check reads them, masked, so never inside a link or a
 * code; as a whole word (`codeKeywordIn`).
 */
function keywordLearned(wait: MatchedWait, offer: CodeOffer, channel: "email" | "sms"): boolean {
  const learned = wait.senders.keywords?.[channel] ?? [];
  if (!learned.length) return false;
  const fields = maskedFields(offer);
  return learned.some((keyword) => fields.some((field) => codeKeywordIn(field, keyword)));
}

/**
 * Which step the source meets for the wait: steps 1 to 3 of the mail or SMS check, or step
 * 4 when `modelSaidYes`: the model check answered `yes` for this wait. A link comes only
 * from mail that met step 1 or 2, never from an SMS, a learned keyword or a step that asks
 * a model; so a `link` wait never reaches step 3 or 4, nor does a `choice` wait, whose mail
 * would show a stranger's choices in the page.
 */
function sourceFits(wait: MatchedWait, offer: CodeOffer, modelSaidYes: boolean): Step | undefined {
  if (offer.channel === "mail") {
    if (wait.channel === "sms" || offer.authenticatedDomain === null) return undefined;
    const step = mailStep(offer.authenticatedDomain, wait);
    if (step !== undefined) return step;
    if (wait.kind === "link" || wait.kind === "choice") return undefined;
    if (keywordLearned(wait, offer, "email")) return "keyword";
    return modelSaidYes ? "model" : undefined;
  }
  if (wait.kind === "link" || wait.kind === "choice" || wait.channel === "email") return undefined;
  if (textNamesSite(offer.text ?? "", wait.site)) return "site";
  if (senderLearned(offer.sender, wait)) return "learned";
  // A WebOTP line for another host names that host alone.
  if (hasWebOtpLine(offer.text ?? "")) return undefined;
  if (keywordLearned(wait, offer, "sms")) return "keyword";
  return modelSaidYes ? "model" : undefined;
}

/** A link's normalized URL when it is an https link of the wait without user info. */
function siteLink(url: string, wait: MatchedWait): string | undefined {
  const parsed = URL.parse(url);
  if (parsed?.protocol !== "https:" || parsed.username !== "" || parsed.password !== "")
    return undefined;
  return linkHostFits(parsed.hostname, wait) ? parsed.href : undefined;
}

/** The one code of the wait's length `offer` holds, if exactly one. */
function oneCode(wait: MatchedWait, offer: CodeOffer): string | undefined {
  const codes = new Set(
    offer.codes
      .filter((code) => wait.codeLength === null || code.value.length === wait.codeLength)
      .map((code) => code.value),
  );
  const [code] = codes;
  return codes.size === 1 ? code : undefined;
}

/**
 * The one link of the wait's site `offer` holds, if exactly one; also of a learned sender's
 * own host, unless `siteOnly`.
 */
function oneLink(wait: MatchedWait, offer: CodeOffer, siteOnly: boolean): string | undefined {
  const hosts = siteOnly ? { ...wait, senders: { email: [], sms: [] } } : wait;
  const links = new Set(offer.links.map((link) => siteLink(link.url, hosts)));
  links.delete(undefined);
  const [url] = links;
  return links.size === 1 ? url : undefined;
}

/**
 * The one code or link `offer` holds for `wait`. "One" counts distinct values: the same
 * code twice, or one link written two ways that normalize to the same URL, is one. An
 * `any` wait (ADR 0092, delivery 8) takes the one code and the one link together, each
 * by its own rule: the code when the source met a step (`allowed.code`), and the link only
 * from mail that met step 1 or 2 of the mail check (`fits`) or that the person always opens
 * (`chosen`), never through a learned keyword or the model.
 */
function valueOf(
  wait: MatchedWait,
  offer: CodeOffer,
  allowed: { code: boolean; link: "fits" | "chosen" | "none" },
): MatchedCode | undefined {
  if (wait.kind === "choice") {
    // A mail that also holds a code is a code's: nothing says what its words are for.
    const chosen =
      allowed.code && !offer.codes.length ? chosenIn(offer.text ?? "", wait.choices ?? []) : [];
    return chosen.length ? { kind: "choice", chosen } : undefined;
  }
  const code = wait.kind !== "link" && allowed.code ? oneCode(wait, offer) : undefined;
  if (wait.kind === "code") return code === undefined ? undefined : { kind: "code", value: code };
  const url =
    offer.channel === "mail" && allowed.link !== "none"
      ? oneLink(wait, offer, allowed.link === "chosen")
      : undefined;
  const chosen = url !== undefined && allowed.link === "chosen" ? { chosen: true as const } : {};
  if (wait.kind === "link") return url === undefined ? undefined : { kind: "link", url, ...chosen };
  return code === undefined && url === undefined
    ? undefined
    : { kind: "any", value: code ?? null, url: url ?? null, ...chosen };
}

/** Whether fumi's receive time of `offer` is inside the wait. */
function inWindow(wait: MatchedWait, offer: CodeOffer): boolean {
  const received = offer.receivedAt === null ? Number.NaN : Date.parse(offer.receivedAt);
  return received >= wait.since && received < wait.expires;
}

/**
 * The code or link `offer` gives `wait`, or `undefined` when it does not match it.
 * `modelSaidYes` is the model check's answer for this wait (ADR 0092, Matching, step 4),
 * asked only where `needsModelCheck` said so. A learned keyword's match is `learned`, and so
 * is that of a link alone from a domain the person always opens, marked `chosen`.
 */
export function matchOffer(
  wait: MatchedWait,
  offer: CodeOffer,
  modelSaidYes = false,
): MatchedValue | undefined {
  if (!inWindow(wait, offer)) return undefined;
  const step = sourceFits(wait, offer, modelSaidYes);
  const chosen =
    offer.channel === "mail" &&
    wait.kind !== "code" &&
    wait.kind !== "choice" &&
    wait.channel !== "sms" &&
    offer.authenticatedDomain !== null &&
    linkChosen(offer.authenticatedDomain, wait);
  if (step === undefined && !chosen) return undefined;
  const value = valueOf(wait, offer, {
    code: step !== undefined,
    link: step === "site" || step === "learned" ? "fits" : chosen ? "chosen" : "none",
  });
  return value && { ...value, via: step === undefined || step === "keyword" ? "learned" : step };
}

/**
 * What a match still gives when its mail also fits another live wait (ADR 0092 amendment of
 * 2026-12-24): not a link that came only through a domain the person always opens (`chosen`),
 * as nothing tells whose it is; the code beside it, which met its own step, stays.
 */
export function withoutChosenLink(value: MatchedValue): MatchedValue | undefined {
  if (value.kind === "code" || value.kind === "choice" || !value.chosen) return value;
  if (value.kind === "link" || value.value === null) return undefined;
  return { kind: "any", value: value.value, url: null, via: value.via };
}

/**
 * The link of `offer` that the person may be asked about for `wait` (ADR 0092 amendment of
 * 2026-12-24), with the mail's authenticated domain, or `undefined`: mail of a domain that is
 * neither the site's, nor learned, nor one the person always opens, for a wait that takes a
 * link, received inside the wait, with exactly one link to the wait's site itself. It is
 * asked only about a source that matched no wait, and is never opened without the person.
 */
export function linkCandidate(
  wait: MatchedWait,
  offer: CodeOffer,
): { url: string; domain: string } | undefined {
  if (offer.channel !== "mail" || offer.authenticatedDomain === null) return undefined;
  if (["code", "choice"].includes(wait.kind) || wait.channel === "sms" || !inWindow(wait, offer))
    return undefined;
  const domain = plainHost(offer.authenticatedDomain);
  if (!v.is(codeEmailSenderSchema, domain) || siteOf(wait.site) !== wait.site) return undefined;
  if (mailStep(domain, wait) !== undefined || linkChosen(domain, wait)) return undefined;
  const url = oneLink(wait, offer, true);
  return url === undefined ? undefined : { url, domain };
}

/**
 * Whether `offer` matches `wait` by every rule but the sender (the time, the channel, the
 * kind and the one code of the wait's length), fails steps 1 to 3, and reaches step 4,
 * which asks the model: mail of an authenticated domain that is neither the site nor
 * learned, or an SMS without a WebOTP line, holding no learned keyword. Only a code wait,
 * or an `any` wait for its code alone, is ever asked about, so ordinary mail and every
 * link cost no model call.
 */
export function needsModelCheck(wait: MatchedWait, offer: CodeOffer): boolean {
  if (wait.kind === "link" || !inWindow(wait, offer) || sourceFits(wait, offer, false))
    return false;
  if (sourceFits(wait, offer, true) !== "model") return false;
  return valueOf(wait, offer, { code: true, link: "none" }) !== undefined;
}
