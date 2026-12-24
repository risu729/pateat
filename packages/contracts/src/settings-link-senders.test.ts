import { describe, expect, it } from "vitest";
import * as v from "valibot";
import {
  addLinkSender,
  codeWaitCandidateSchema,
  codeWaitHoldQuerySchema,
  codeWaitPlainValueSchema,
  codeWaitRequestSchema,
  codeWaitStatusSchema,
  createDefaultSettings,
  linkSenderKey,
  linkSenderSchema,
  localSettingsSchema,
  MAX_CODE_WAIT_SENDERS,
  MAX_LINK_SENDERS,
  MAX_LINK_SENDERS_BYTES,
  newestLinkSenders,
  opensLinksFrom,
  type LinkSender,
} from "./index";

// Synthetic sites and senders only.

const chosen = (domain: string, minute = 0, site = "login.example"): LinkSender => ({
  site,
  domain,
  addedAt: new Date(Date.UTC(2026, 11, 24, 15, minute)).toISOString(),
});
const many = (count: number) =>
  Array.from({ length: count }, (_, index) => chosen(`s${index}.example`, index));
const settings = (linkSenders: unknown) => ({ ...createDefaultSettings(), linkSenders });

describe("senders whose links always open (ADR 0092 amendment of 2026-12-24)", () => {
  it("are an optional owner list of a site, a mail domain and when it was chosen", () => {
    expect(createDefaultSettings()).not.toHaveProperty("linkSenders");
    expect(v.is(localSettingsSchema, settings([chosen("mail.sender.example")]))).toBe(true);
    for (const site of ["www.login.example", "Login.example", "vercel.app", "192.0.2.1"])
      expect(v.is(linkSenderSchema, chosen("sender.example", 0, site)), site).toBe(false);
    for (const domain of ["Sender.example", "sender.example.", "a@sender.example", "192.0.2.1", ""])
      expect(v.is(linkSenderSchema, chosen(domain)), domain).toBe(false);
    // Nothing of the mail is kept beside its domain.
    expect(v.is(linkSenderSchema, { ...chosen("sender.example"), url: "https://x.example" })).toBe(
      false,
    );
  });

  it("hold one entry per site and domain, up to the list's limit", () => {
    expect(v.is(localSettingsSchema, settings(many(MAX_LINK_SENDERS)))).toBe(true);
    expect(v.is(localSettingsSchema, settings(many(MAX_LINK_SENDERS + 1)))).toBe(false);
    expect(v.is(localSettingsSchema, settings([chosen("a.example"), chosen("a.example", 5)]))).toBe(
      false,
    );
    expect(linkSenderKey(chosen("a.example"))).toBe(linkSenderKey(chosen("a.example", 5)));
  });

  it("drop the oldest choice past the limit, and replace one chosen again", () => {
    const full = many(MAX_LINK_SENDERS);
    const next = addLinkSender(full, chosen("new.example", 500));
    expect(next).toHaveLength(MAX_LINK_SENDERS);
    expect(next.map((entry) => entry.domain)).not.toContain("s0.example");
    expect(next.at(-1)?.domain).toBe("new.example");
    expect(addLinkSender(full, chosen("s3.example", 900))).toEqual(
      full.map((entry, index) => (index === 3 ? chosen("s3.example", 900) : entry)),
    );
    const long = Array.from({ length: MAX_LINK_SENDERS }, (_, index) =>
      chosen(`${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.s${index}.example`, index),
    );
    const kept = newestLinkSenders(long);
    expect(kept.length).toBeLessThan(MAX_LINK_SENDERS);
    expect(new TextEncoder().encode(JSON.stringify(kept)).length).toBeLessThanOrEqual(
      MAX_LINK_SENDERS_BYTES,
    );
    expect(kept.at(-1)).toEqual(long.at(-1));
    expect(v.is(localSettingsSchema, settings(kept))).toBe(true);
  });

  it("match exactly their site and domain, never a parent, a subdomain or another site", () => {
    const list = [chosen("mail.sender.example")];
    expect(opensLinksFrom(list, "login.example", "mail.sender.example")).toBe(true);
    expect(opensLinksFrom(list, "login.example", "Mail.Sender.example.")).toBe(true);
    for (const [site, domain] of [
      ["login.example", "sender.example"],
      ["login.example", "a.mail.sender.example"],
      ["other.example", "mail.sender.example"],
    ] as const)
      expect(opensLinksFrom(list, site, domain)).toBe(false);
    expect(opensLinksFrom(list, "login.example", null)).toBe(false);
    expect(opensLinksFrom(undefined, "login.example", "mail.sender.example")).toBe(false);
  });
});

describe("a wait's candidate and always-open domains on the wire", () => {
  const candidate = {
    kind: "candidate",
    url: "https://login.example/magic#synthetic-token",
    recipient: "person@example.com",
    domain: "mail.sender.example",
  };
  const sealed = {
    epk: { kty: "EC", crv: "P-256", x: "A".repeat(43), y: "B".repeat(43) },
    iv: "C".repeat(16),
    ciphertext: "D".repeat(64),
  };

  it("are never a value of the wait, nor a value a candidate", () => {
    expect(v.is(codeWaitCandidateSchema, candidate)).toBe(true);
    expect(v.is(codeWaitPlainValueSchema, candidate)).toBe(false);
    expect(v.is(codeWaitCandidateSchema, { ...candidate, kind: "link" })).toBe(false);
  });

  it("come with waiting alone, numbered, and as null once withdrawn", () => {
    const waiting = (next: unknown) => ({ status: "waiting", candidate: next });
    expect(v.is(codeWaitStatusSchema, { status: "waiting" })).toBe(true);
    expect(v.is(codeWaitStatusSchema, waiting({ seq: 1, value: sealed }))).toBe(true);
    expect(v.is(codeWaitStatusSchema, waiting({ seq: 2, value: null }))).toBe(true);
    expect(v.is(codeWaitStatusSchema, waiting({ seq: 0, value: null }))).toBe(false);
    // In the clear, as the domain alone would be, it is refused.
    expect(v.is(codeWaitStatusSchema, waiting({ seq: 1, value: candidate }))).toBe(false);
  });

  it("are asked for by the last number seen", () => {
    expect(v.parse(codeWaitHoldQuerySchema, {})).toEqual({});
    expect(v.parse(codeWaitHoldQuerySchema, { seen: "12" })).toEqual({ seen: 12 });
    for (const seen of ["", "-1", "1.5", "1e3", "1234567890"])
      expect(v.is(codeWaitHoldQuerySchema, { seen }), seen).toBe(false);
  });

  it("take a bounded list of mail domains with the wait's senders", () => {
    const request = (links: unknown) => ({
      site: "login.example",
      title: "",
      channel: "email",
      kind: "link",
      publicKey: sealed.epk,
      senders: { email: [], sms: [], links },
    });
    expect(v.is(codeWaitRequestSchema, request(["mail.sender.example"]))).toBe(true);
    expect(v.is(codeWaitRequestSchema, request(["Mail.sender.example"]))).toBe(false);
    const list = (count: number) =>
      Array.from({ length: count }, (_, index) => `s${index}.example`);
    expect(v.is(codeWaitRequestSchema, request(list(MAX_CODE_WAIT_SENDERS)))).toBe(true);
    expect(v.is(codeWaitRequestSchema, request(list(MAX_CODE_WAIT_SENDERS + 1)))).toBe(false);
  });
});
