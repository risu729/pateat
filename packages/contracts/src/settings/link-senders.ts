import * as v from "valibot";
import { codeEmailSenderSchema, codeSiteSchema } from "./code-senders";
import { instantSchema, parseInstant } from "./schema-primitives";

// The mail senders whose sign-in links the person chose to always open for a site (ADR
// 0092 amendment of 2026-12-24): a synced owner list, kept apart from the learned
// `codeSenders`, since a learned sender also lets its codes skip the model check and its own
// domain be a link's host, and an entry here does neither.

/**
 * One choice of **Always open from this sender**: links to `site`, the login page's
 * registrable domain, in mail authenticated as exactly `domain`, never a parent or a
 * subdomain of it.
 */
export const linkSenderSchema = v.strictObject({
  site: codeSiteSchema,
  domain: codeEmailSenderSchema,
  addedAt: instantSchema,
});
export type LinkSender = v.InferOutput<typeof linkSenderSchema>;

/**
 * At most this many entries; past it the oldest choice goes, whose links Pateat then asks
 * about again.
 */
export const MAX_LINK_SENDERS = 100;
/**
 * At most this many UTF-8 bytes of the list's JSON, so it never pushes the settings document
 * over its cap: 100 usual entries take about 10 KiB.
 */
export const MAX_LINK_SENDERS_BYTES = 16 * 1024;

const listBytes = (entries: readonly LinkSender[]) =>
  new TextEncoder().encode(JSON.stringify(entries)).length;

/** The key of an entry: one per site and domain, which the schema keeps in lower case. */
export const linkSenderKey = (entry: Pick<LinkSender, "site" | "domain">): string =>
  JSON.stringify([entry.site, entry.domain]);

export const linkSendersSchema = v.pipe(
  v.array(linkSenderSchema),
  v.maxLength(MAX_LINK_SENDERS),
  v.check(
    (entries) => new Set(entries.map(linkSenderKey)).size === entries.length,
    "Duplicate link senders",
  ),
  v.check((entries) => listBytes(entries) <= MAX_LINK_SENDERS_BYTES, "Too many link senders"),
);

/**
 * `entries` cut to `MAX_LINK_SENDERS` entries and `MAX_LINK_SENDERS_BYTES` by dropping the
 * oldest choices, in their order. Among entries added at the same instant the one with the
 * smaller key goes first, so every device keeps the same ones.
 */
export function newestLinkSenders(entries: readonly LinkSender[]): LinkSender[] {
  const added = (entry: LinkSender) => parseInstant(entry.addedAt) ?? -1n;
  // Sorted on a copy: packages that read the contracts compile without ES2023's toSorted.
  const oldestFirst = [...entries].sort((left, right) => {
    const [a, b] = [added(left), added(right)];
    if (a !== b) return a < b ? -1 : 1;
    return linkSenderKey(left) < linkSenderKey(right) ? -1 : 1;
  });
  let kept = [...entries];
  for (const entry of oldestFirst) {
    if (kept.length <= MAX_LINK_SENDERS && listBytes(kept) <= MAX_LINK_SENDERS_BYTES) break;
    kept = kept.filter((known) => known !== entry);
  }
  return kept;
}

/**
 * The list with `entry` added; one of the same site and domain is replaced in place. Past
 * the list's caps the oldest choice goes.
 */
export function addLinkSender(list: readonly LinkSender[], entry: LinkSender): LinkSender[] {
  const key = linkSenderKey(entry);
  const index = list.findIndex((known) => linkSenderKey(known) === key);
  const next = [...list];
  if (index === -1) next.push(entry);
  else next[index] = entry;
  return newestLinkSenders(next);
}

/**
 * Whether the person chose to always open links to `site` from mail of exactly `domain`,
 * compared as the service does, without case or a trailing dot.
 */
export const opensLinksFrom = (
  list: readonly LinkSender[] | undefined,
  site: string,
  domain: string | null,
): boolean => {
  const sender = domain?.toLowerCase().replace(/\.$/u, "");
  return (list ?? []).some((entry) => entry.site === site && entry.domain === sender);
};
