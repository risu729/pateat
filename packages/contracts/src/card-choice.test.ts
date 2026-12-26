import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
  cardChoiceRequestSchema,
  cardChoiceResultSchema,
  MAX_CARD_CHOICE_NAME,
  MAX_CARD_CHOICES,
  maskedItemName,
} from "./card-choice";

// Synthetic item names only (ADR 0035, second card amendment of 2026-12-25).

const request = {
  version: 1,
  origin: "https://card.example.test",
  login: "Example Bank WEB",
  cards: [
    { id: "c1", name: "Example Bank Gold" },
    { id: "c2", name: "Other Visa" },
  ],
};

describe("an item's name as it leaves the device", () => {
  it.each([
    ["Example Bank Gold", "Example Bank Gold"],
    // NFKC, on one line.
    ["  Ｅｘａｍｐｌｅ\n\tﾊﾞﾝｸ  ", "Example バンク"],
    // Three digits stay, four or more go, in any script's digits.
    ["Card 123", "Card 123"],
    ["Card 1234", "Card [number]"],
    ["Card 4111 1111-11111111", "Card [number] [number]-[number]"],
    ["Card １２３４５", "Card [number]"],
    ["Card ٤١١١", "Card [number]"],
    ["Mine (me@example.test)", "Mine ([email])"],
    ["私のme@example.testカード", "私の[email]カード"],
    ["user1234@example.test", "[email]"],
    ["odd@host", "[email]"],
    ["カード@example.test", "[email]"],
    ["a@example.test,b@example.test", "[email]"],
    ["Card @ home", "Card [email] home"],
    ["\u{200B}\n", ""],
  ])("hides numbers and addresses in %j", (name, masked) => {
    expect(maskedItemName(name)).toBe(masked);
  });

  it("cuts a long name between characters, into one a request may hold", () => {
    const cut = maskedItemName("😀".repeat(MAX_CARD_CHOICE_NAME + 1));
    expect(cut).toBe("😀".repeat(MAX_CARD_CHOICE_NAME));
    expect(v.is(cardChoiceRequestSchema, { ...request, login: cut })).toBe(true);
  });
});

describe("a card choice's messages", () => {
  it.each([
    ["a request", {}, true],
    ["a device's own model", { deviceModel: { responses: [] } }, true],
    ["a page without HTTPS", { origin: "http://card.example.test" }, false],
    ["a page's path", { path: "/check" }, false],
    ["a number in the login's name", { login: "Bank 1234" }, false],
    ["an address in the login's name", { login: "me@example.test" }, false],
    ["no name", { login: "" }, false],
    ["no card", { cards: [] }, false],
    ["a number in a card's name", { cards: [{ id: "c1", name: "Visa 1234" }] }, false],
    ["a card's brand beside its name", { cards: [{ id: "c1", name: "A", brand: "Visa" }] }, false],
    ["an ID that is none", { cards: [{ id: "item-1", name: "A" }] }, false],
    ["one ID twice", { cards: [request.cards[0], request.cards[0]] }, false],
    [
      "the most cards",
      {
        cards: Array.from({ length: MAX_CARD_CHOICES }, (_card, at) => ({
          id: `c${at + 1}`,
          name: "A",
        })),
      },
      true,
    ],
    [
      "too many cards",
      {
        cards: Array.from({ length: MAX_CARD_CHOICES + 1 }, (_card, at) => ({
          id: `c${at + 1}`,
          name: "A",
        })),
      },
      false,
    ],
  ])("takes %s or not", (_name, overrides, valid) => {
    expect(v.is(cardChoiceRequestSchema, { ...request, ...overrides })).toBe(valid);
  });

  it.each([
    [{ status: "chosen", card: "c1" }, true],
    [{ status: "chosen", card: "Example Bank Gold" }, false],
    [{ status: "abstained", reason: "ambiguous" }, true],
    [{ status: "abstained", reason: "no-card-form" }, false],
    [{ status: "failed", error: "invalid-output" }, true],
    [{ status: "unavailable", reason: "card-form-limit" }, true],
  ])("reads the answer %o as valid: %s", (result, valid) => {
    expect(v.is(cardChoiceResultSchema, { version: 1, ...result })).toBe(valid);
  });
});
