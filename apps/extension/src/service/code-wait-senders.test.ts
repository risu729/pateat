import { createDefaultSettings, localSettingsSchema, type CodeSender } from "@pateat/contracts";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { learnedCodeWaitSenders, recipientFits } from "./code-waits";

// What a wait asks the service for and whom its value was sent to, by the settings and the
// item alone; `code-waits.test.ts` covers the wait itself.
describe("learnedCodeWaitSenders", () => {
  const learned = (
    site: string,
    channel: "email" | "sms",
    sender: string,
    minute: number,
  ): CodeSender =>
    ({
      site,
      channel,
      sender,
      learnedAt: new Date(Date.UTC(2026, 11, 11, 6, minute)).toISOString(),
    }) as CodeSender;

  it("picks the site's senders of each channel, newest learned first", () => {
    const list = [
      learned("luma.com", "email", "old.example", 1),
      learned("luma.com", "sms", "LUMA", 2),
      learned("other.example", "email", "other.example", 9),
      learned("luma.com", "email", "new.example", 5),
    ];
    expect(learnedCodeWaitSenders(list, "luma.com")).toEqual({
      email: ["new.example", "old.example"],
      sms: ["LUMA"],
    });
    expect(learnedCodeWaitSenders(undefined, "luma.com")).toEqual({ email: [], sms: [] });
  });

  it("sends the site's keywords of each channel apart from its senders, newest first", () => {
    const keyword = (site: string, channel: "email" | "sms", word: string, minute: number) =>
      ({
        site,
        channel,
        keyword: word,
        learnedAt: new Date(Date.UTC(2026, 11, 11, 6, minute)).toISOString(),
      }) as const;
    const list = [
      learned("luma.com", "sms", "LUMA", 1),
      keyword("luma.com", "sms", "Luma Old", 2),
      keyword("luma.com", "email", "Luma Mail", 3),
      keyword("other.example", "sms", "Other", 4),
      keyword("luma.com", "sms", "Luma New", 5),
    ];
    expect(learnedCodeWaitSenders(list, "luma.com")).toEqual({
      email: [],
      sms: ["LUMA"],
      keywords: { email: ["Luma Mail"], sms: ["Luma New", "Luma Old"] },
    });
    const many = Array.from({ length: 25 }, (_, minute) =>
      keyword("luma.com", "email", `Word${minute}`, minute),
    );
    const { keywords } = learnedCodeWaitSenders(many, "luma.com");
    expect(keywords?.email).toHaveLength(20);
    expect(keywords?.email[0]).toBe("Word24");
  });

  it("leaves out a synced keyword no longer learned, which the list still holds", () => {
    const list = [
      { site: "luma.com", channel: "sms", keyword: "Your", learnedAt: "2026-12-11T06:00:00.000Z" },
      {
        site: "luma.com",
        channel: "sms",
        keyword: "lumapay",
        learnedAt: "2026-12-11T06:01:00.000Z",
      },
      { site: "luma.com", channel: "sms", keyword: "Luma", learnedAt: "2026-12-11T06:02:00.000Z" },
    ] as const;
    // A stop-listed or lower-case word still parses: the list is read by shape alone.
    expect(v.is(localSettingsSchema, { ...createDefaultSettings(), codeSenders: list })).toBe(true);
    expect(learnedCodeWaitSenders(list, "luma.com")).toEqual({
      email: [],
      sms: [],
      keywords: { email: [], sms: ["Luma"] },
    });
    expect(learnedCodeWaitSenders(list.slice(0, 2), "luma.com")).toEqual({ email: [], sms: [] });
  });

  it("sends at most 20 of each channel, the newest", () => {
    const list = Array.from({ length: 25 }, (_, minute) =>
      learned("luma.com", "sms", `S${minute}`, minute),
    );
    const { sms } = learnedCodeWaitSenders(list, "luma.com");
    expect(sms).toHaveLength(20);
    expect(sms[0]).toBe("S24");
    expect(sms).not.toContain("S4");
  });
});

describe("recipientFits", () => {
  it.each([
    ["person@example.com", "person@example.com", "fits"],
    [" Person@Example.com ", "person@example.COM", "fits"],
    ["other@example.com", "person@example.com", "differs"],
    // A `To` header with a display name; one of several addresses is not compared.
    ["Person Name <Person@example.com>", "person@example.com", "fits"],
    ['"Name, Person" <person@example.com>', "person@example.com", "fits"],
    ["<person@example.com>", "person@example.com", "fits"],
    ["Person <other@example.com>", "person@example.com", "differs"],
    ["other@example.com, Person <person@example.com>", "person@example.com", "unknown"],
    ["person@example.com, other@example.com", "person@example.com", "unknown"],
    // A username that is not an email address, such as a handle or a number.
    ["person@example.com", "person", "unknown"],
    ["person@example.com", "+819012345678", "unknown"],
    // A recipient that is not an email address, such as an SMS's number.
    ["+819012345678", "+819012345678", "unknown"],
    ["+81 90-1234-5678", "person@example.com", "unknown"],
    [null, "person@example.com", "unknown"],
    ["", "", "unknown"],
    ["  ", " ", "unknown"],
  ] as const)("%j against %j: %s", (recipient, username, fits) => {
    expect(recipientFits(recipient, username)).toBe(fits);
  });
});
