import { describe, expect, it } from "vitest";
import * as v from "valibot";
import {
  codeSenderKey,
  codeSenderSchema,
  codeWaitRequestSchema,
  createDefaultSettings,
  learnCodeSender,
  localSettingsSchema,
  MAX_CODE_SENDERS,
  MAX_CODE_SENDERS_BYTES,
  MAX_CODE_WAIT_SENDERS,
  MAX_SETTINGS_DOCUMENT_BYTES,
  newestCodeSenders,
  settingsDocumentBytes,
  type CodeSender,
} from "./index";

// Synthetic sites and senders only.

const at = (minute: number) => new Date(Date.UTC(2026, 11, 11, 6, minute)).toISOString();
const email = (sender: string, minute = 0, site = "claude.ai"): CodeSender => ({
  site,
  channel: "email",
  sender,
  learnedAt: at(minute),
});
const sms = (sender: string, minute = 0, site = "bank.example"): CodeSender => ({
  site,
  channel: "sms",
  sender,
  learnedAt: at(minute),
});
const settings = (codeSenders: unknown) => ({ ...createDefaultSettings(), codeSenders });
/** `count` distinct senders, the first learned earliest. */
const many = (count: number) =>
  Array.from({ length: count }, (_, index) => email(`s${index}.example`, index % 60));

describe("learned code senders (ADR 0092)", () => {
  it("are an optional owner list of a site, a channel, a sender and when it was learned", () => {
    expect(v.is(localSettingsSchema, createDefaultSettings())).toBe(true);
    expect(v.is(localSettingsSchema, settings([email("anthropic.com"), sms("SMBC")]))).toBe(true);
    expect(v.is(codeSenderSchema, sms("+81 3 0000 0000"))).toBe(true);
  });

  it("refuse a site that is no registrable domain", () => {
    for (const site of ["www.claude.ai", "Claude.ai", "vercel.app", "192.0.2.1", "localhost"])
      expect(v.is(codeSenderSchema, email("anthropic.com", 0, site))).toBe(false);
  });

  it("take a mail sender only as a lowercase domain name, never an IP address", () => {
    expect(v.is(codeSenderSchema, email("mail.anthropic.com"))).toBe(true);
    for (const sender of [
      "Anthropic.com",
      "anthropic.com.",
      "no-reply@anthropic.com",
      "192.0.2.1",
      "[2001:db8::1]",
      "co.jp",
      "localhost",
      "",
    ])
      expect(v.is(codeSenderSchema, email(sender))).toBe(false);
  });

  it("take an SMS sender trimmed, without control characters, of at most 32 characters", () => {
    expect(v.is(codeSenderSchema, sms("x".repeat(32)))).toBe(true);
    for (const sender of ["", " SMBC", "SMBC ", "SM\nBC", "x".repeat(33)])
      expect(v.is(codeSenderSchema, sms(sender))).toBe(false);
  });

  it("refuse an unknown channel, a bad instant or another field", () => {
    expect(v.is(codeSenderSchema, { ...sms("SMBC"), channel: "push" })).toBe(false);
    expect(v.is(codeSenderSchema, { ...sms("SMBC"), learnedAt: "yesterday" })).toBe(false);
    expect(v.is(codeSenderSchema, { ...sms("SMBC"), text: "Your code is 123456" })).toBe(false);
  });

  it("hold one entry per site, channel and sender, an SMS sender ignoring letter case", () => {
    expect(codeSenderKey(sms("SMBC"))).toBe(codeSenderKey(sms("smbc", 5)));
    expect(codeSenderKey(sms("SMBC"))).not.toBe(codeSenderKey(sms("SMBC", 0, "other.example")));
    expect(v.is(localSettingsSchema, settings([sms("SMBC"), sms("smbc", 5)]))).toBe(false);
    expect(
      v.is(localSettingsSchema, settings([email("anthropic.com"), sms("anthropic.com")])),
    ).toBe(true);
  });

  it(`hold at most ${MAX_CODE_SENDERS} entries, which fit in the settings document`, () => {
    const full = settings(many(MAX_CODE_SENDERS));
    expect(v.is(localSettingsSchema, full)).toBe(true);
    expect(settingsDocumentBytes(full)).toBeLessThan(MAX_SETTINGS_DOCUMENT_BYTES / 2);
    expect(v.is(localSettingsSchema, settings(many(MAX_CODE_SENDERS + 1)))).toBe(false);
  });
});

describe("learning a code sender (ADR 0092)", () => {
  it("adds a new sender at the end", () => {
    expect(learnCodeSender([email("anthropic.com")], sms("SMBC", 1))).toEqual([
      email("anthropic.com"),
      sms("SMBC", 1),
    ]);
  });

  it("replaces the same site, channel and sender in place with the new instant", () => {
    const list = [sms("SMBC"), email("anthropic.com"), sms("Other")];
    expect(learnCodeSender(list, sms(" smbc ", 9))).toEqual([
      sms("smbc", 9),
      email("anthropic.com"),
      sms("Other"),
    ]);
    expect(learnCodeSender(list, email("Anthropic.com", 9))).toEqual([
      sms("SMBC"),
      email("anthropic.com", 9),
      sms("Other"),
    ]);
  });

  it(`drops the oldest learned entry past ${MAX_CODE_SENDERS}`, () => {
    const full = many(MAX_CODE_SENDERS).map((entry, index) => ({
      ...entry,
      // The 51st entry is the oldest; the rest are learned later, in order.
      learnedAt: index === 50 ? at(0) : new Date(Date.UTC(2026, 11, 12, 0, index)).toISOString(),
    }));
    const learned = learnCodeSender(full, sms("SMBC", 30));
    expect(learned).toHaveLength(MAX_CODE_SENDERS);
    expect(learned).not.toContainEqual(full[50]);
    expect(learned.at(-1)).toEqual(sms("SMBC", 30));
    expect(v.is(localSettingsSchema, settings(learned))).toBe(true);
    // Learned again, an entry already held is refreshed and nothing goes.
    expect(learnCodeSender(full, { ...full[0]!, learnedAt: at(59) })).toHaveLength(
      MAX_CODE_SENDERS,
    );
  });

  it(`keeps the list within ${MAX_CODE_SENDERS_BYTES} bytes when names are long`, () => {
    // A site of 71 characters and a sender of 191: 300 of them take about 100 KiB.
    const label = (index: number, fill: string) =>
      `${String(index).padStart(3, "0")}${fill.repeat(60)}`;
    const site = (index: number) => `${label(index, "s")}.example`;
    const sender = (index: number) => `${label(index, "a")}.${label(index, "b")}.${site(index)}`;
    const entries = Array.from({ length: MAX_CODE_SENDERS }, (_, index) =>
      email(sender(index), index % 60, site(index)),
    );
    const kept = newestCodeSenders(entries);
    const bytes = new TextEncoder().encode(JSON.stringify(kept)).length;
    expect(bytes).toBeLessThanOrEqual(MAX_CODE_SENDERS_BYTES);
    expect(kept.length).toBeGreaterThan(50);
    expect(kept.length).toBeLessThan(MAX_CODE_SENDERS);
    // The newest learned are the ones kept.
    expect(kept).toContainEqual(entries[59]);
    expect(kept).not.toContainEqual(entries[0]);
    expect(v.is(localSettingsSchema, settings(kept))).toBe(true);
    expect(v.is(localSettingsSchema, settings(entries))).toBe(false);
    expect(settingsDocumentBytes(settings(kept))).toBeLessThan(MAX_SETTINGS_DOCUMENT_BYTES);
  });

  it("drops the same entries on every device when instants tie", () => {
    const tied = Array.from({ length: MAX_CODE_SENDERS + 2 }, (_, index) =>
      email(`s${index}.example`),
    );
    const kept = newestCodeSenders(tied);
    expect(kept).toHaveLength(MAX_CODE_SENDERS);
    expect(
      newestCodeSenders(tied.toReversed()).toSorted((a, b) => (a.sender < b.sender ? -1 : 1)),
    ).toEqual(kept.toSorted((a, b) => (a.sender < b.sender ? -1 : 1)));
  });
});

describe("a code wait's learned senders (ADR 0092)", () => {
  const request = (senders: unknown) => ({
    site: "claude.ai",
    title: "Claude",
    channel: "any",
    kind: "code",
    publicKey: { kty: "EC", crv: "P-256", x: "A".repeat(43), y: "B".repeat(43) },
    senders,
  });

  it(`take at most ${MAX_CODE_WAIT_SENDERS} senders of each channel, checked as the list's`, () => {
    const list = (count: number) => Array.from({ length: count }, (_, i) => `s${i}.example`);
    expect(v.is(codeWaitRequestSchema, request({ email: list(20), sms: list(20) }))).toBe(true);
    expect(v.is(codeWaitRequestSchema, request(undefined))).toBe(true);
    for (const senders of [
      { email: list(21), sms: [] },
      { email: [], sms: list(21) },
      { email: ["Anthropic.com"], sms: [] },
      { email: [], sms: [" SMBC"] },
      { email: [] },
    ])
      expect(v.is(codeWaitRequestSchema, request(senders))).toBe(false);
  });
});
