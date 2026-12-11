import * as v from "valibot";
import { siteKey } from "../site-key";
import { instantSchema, normalizeHostname, parseInstant } from "./schema-primitives";

// The learned senders of codes sent to the person (ADR 0092): a synced owner list, and the
// shapes a code wait sends of it.

const IPV4 = /^[\d.]+$/u;

/**
 * A page's registrable domain by the Public Suffix List with its private section, in
 * lowercase, such as `luma.com` or `foo.vercel.app`; never an IP address or `localhost`.
 */
export const codeSiteSchema = v.pipe(
  v.string(),
  v.maxLength(253),
  v.check((site) => site.includes(".") && !IPV4.test(site) && siteKey(`https://${site}`) === site),
);

/**
 * A mail sender: the authenticated domain fumi offers (the From domain with an aligned
 * DKIM signature), as a lowercase host name with no trailing dot, such as `anthropic.com`
 * or `mail.example.com`; never an IP address or a bare public suffix.
 */
export const codeEmailSenderSchema = v.pipe(
  v.string(),
  v.maxLength(253),
  v.check(
    (sender) =>
      sender.includes(".") &&
      !IPV4.test(sender) &&
      normalizeHostname(sender) === sender &&
      siteKey(`https://${sender}`) !== undefined,
    "Use a lowercase domain name",
  ),
);

/** Characters of an SMS sender: a phone number or an alphanumeric sender ID. */
export const MAX_CODE_SMS_SENDER = 32;

/**
 * An SMS sender as the phone reported it, such as `SMBC` or `+81 3 0000 0000`: trimmed,
 * without control characters, compared ignoring letter case.
 */
export const codeSmsSenderSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(MAX_CODE_SMS_SENDER),
  v.check(
    (sender) => sender === sender.trim() && !/\p{Cc}/u.test(sender),
    "Use a trimmed sender without control characters",
  ),
);

/** One sender learned for a site, and when; nothing of the source's text or code. */
export const codeSenderSchema = v.variant("channel", [
  v.strictObject({
    site: codeSiteSchema,
    channel: v.literal("email"),
    sender: codeEmailSenderSchema,
    learnedAt: instantSchema,
  }),
  v.strictObject({
    site: codeSiteSchema,
    channel: v.literal("sms"),
    sender: codeSmsSenderSchema,
    learnedAt: instantSchema,
  }),
]);
export type CodeSender = v.InferOutput<typeof codeSenderSchema>;

/** At most this many learned senders; past it the oldest learned one goes (ADR 0092). */
export const MAX_CODE_SENDERS = 300;
/**
 * At most this many UTF-8 bytes of the list's JSON, so it never pushes the 120 KiB settings
 * document over its cap: 300 usual entries take about 30 KiB, long names fewer entries.
 */
export const MAX_CODE_SENDERS_BYTES = 32 * 1024;

const listBytes = (senders: readonly CodeSender[]) =>
  new TextEncoder().encode(JSON.stringify(senders)).length;

/**
 * The key of a learned sender: one entry per site, channel and sender. A sender is compared
 * as the match compares it, trimmed and ignoring letter case.
 */
export const codeSenderKey = (entry: Pick<CodeSender, "site" | "channel" | "sender">): string =>
  JSON.stringify([entry.site, entry.channel, entry.sender.trim().toLowerCase()]);

export const codeSendersSchema = v.pipe(
  v.array(codeSenderSchema),
  v.maxLength(MAX_CODE_SENDERS),
  v.check(
    (senders) => new Set(senders.map(codeSenderKey)).size === senders.length,
    "Duplicate code senders",
  ),
  v.check((senders) => listBytes(senders) <= MAX_CODE_SENDERS_BYTES, "Too many code senders"),
);

/**
 * `senders` cut to `MAX_CODE_SENDERS` entries and `MAX_CODE_SENDERS_BYTES` by dropping the
 * oldest learned ones, in their order. Among entries learned at the same instant the one
 * with the smaller key goes first, so every device keeps the same ones.
 */
export function newestCodeSenders(senders: readonly CodeSender[]): CodeSender[] {
  if (senders.length <= MAX_CODE_SENDERS && listBytes(senders) <= MAX_CODE_SENDERS_BYTES)
    return [...senders];
  const learned = (entry: CodeSender) => parseInstant(entry.learnedAt) ?? -1n;
  // Sorted on a copy: packages that read the contracts compile without ES2023's toSorted.
  const oldestFirst = [...senders].sort((left, right) => {
    const [a, b] = [learned(left), learned(right)];
    if (a !== b) return a < b ? -1 : 1;
    return codeSenderKey(left) < codeSenderKey(right) ? -1 : 1;
  });
  const dropped = new Set(oldestFirst.slice(0, Math.max(0, senders.length - MAX_CODE_SENDERS)));
  let kept = senders.filter((entry) => !dropped.has(entry));
  for (const entry of oldestFirst) {
    if (listBytes(kept) <= MAX_CODE_SENDERS_BYTES) break;
    if (dropped.has(entry)) continue;
    dropped.add(entry);
    kept = kept.filter((known) => known !== entry);
  }
  return kept;
}

/**
 * The list with `entry` learned: an entry of the same site, channel and sender is replaced
 * in place, so only its `learnedAt` changes, and otherwise `entry` is added at the end.
 * Past `MAX_CODE_SENDERS` the oldest learned entry goes. An email sender is kept in lower
 * case and an SMS sender trimmed.
 */
export function learnCodeSender(list: readonly CodeSender[], entry: CodeSender): CodeSender[] {
  const learned: CodeSender =
    entry.channel === "email"
      ? { ...entry, sender: entry.sender.toLowerCase() }
      : { ...entry, sender: entry.sender.trim() };
  const key = codeSenderKey(learned);
  const index = list.findIndex((known) => codeSenderKey(known) === key);
  const next = [...list];
  if (index === -1) next.push(learned);
  else next[index] = learned;
  return newestCodeSenders(next);
}
