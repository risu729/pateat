import type { VaultCatalog } from "@pateat/contracts";
import { describe, expect, it } from "vitest";
import {
  cardDefaults,
  cardReference,
  chooseCard,
  referencedCard,
  type CardChoice,
} from "./card-choice";

// ADR 0035 amendment of 2026-12-11: which card the popup chooses, and how a synced default
// names one. Synthetic accounts and items only.

const card = (itemId: string, connectionId = "personal"): CardChoice => ({
  connectionId,
  itemId,
  name: itemId,
  account: connectionId,
});
const [A, B, C] = [card("a"), card("b"), card("c")];

function catalog(connections: { id: string; userId?: string }[]): VaultCatalog {
  return {
    connections: connections.map((connection) => ({
      id: connection.id,
      label: connection.id,
      provider: "bitwarden",
      server: "cloud-us",
      ...(connection.userId ? { userId: connection.userId } : {}),
      groups: [],
      items: [],
    })),
  };
}
const ref = (itemId: string, userId = "user-1") => ({
  provider: "bitwarden",
  server: "cloud-us" as const,
  userId,
  itemId,
});

describe("the card chosen for the person", () => {
  it("chooses the only card whatever else says another", () => {
    expect(chooseCard({ cards: [A], site: A, digits: A, all: A })).toEqual({
      card: A,
      by: "only",
    });
    expect(chooseCard({ cards: [] })).toEqual({});
  });

  it("chooses the site's default, then the page's digits, then the default for all sites", () => {
    const cards = [A, B, C];
    expect(chooseCard({ cards, site: A, all: C })).toEqual({ card: A, by: "site-default" });
    expect(chooseCard({ cards, site: A, digits: A, all: C })).toEqual({
      card: A,
      by: "site-default",
    });
    expect(chooseCard({ cards, digits: B, all: C })).toEqual({ card: B, by: "page-digits" });
    expect(chooseCard({ cards, all: C })).toEqual({ card: C, by: "default" });
    expect(chooseCard({ cards })).toEqual({});
  });

  it("chooses none when the site's default and the page's digits differ", () => {
    expect(chooseCard({ cards: [A, B, C], site: A, digits: B, all: A })).toEqual({
      conflict: true,
    });
  });
});

describe("a default's card on this device", () => {
  const vaults = catalog([
    { id: "personal", userId: "user-1" },
    { id: "work", userId: "user-2" },
  ]);

  it("names a card by its connection's account, and finds it back among the cards", () => {
    expect(cardReference(A, vaults)).toEqual(ref("a"));
    expect(referencedCard(ref("b"), [A, B], vaults)).toBe(B);
    expect(referencedCard(ref("a", "user-2"), [A, card("a", "work")], vaults)).toEqual(
      card("a", "work"),
    );
  });

  it("names none while the account is unknown or connected twice, and finds none gone", () => {
    expect(cardReference(card("a", "locked"), catalog([{ id: "locked" }]))).toBeUndefined();
    const twice = catalog([
      { id: "personal", userId: "user-1" },
      { id: "again", userId: "user-1" },
    ]);
    expect(cardReference(A, twice)).toBeUndefined();
    expect(referencedCard(ref("a"), [A], twice)).toBeUndefined();
    expect(referencedCard(ref("gone"), [A, B], vaults)).toBeUndefined();
    expect(referencedCard(ref("a", "user-9"), [A], vaults)).toBeUndefined();
    expect(referencedCard(undefined, [A], vaults)).toBeUndefined();
  });

  it("reads the site's default and the default for all sites", () => {
    const settings = {
      cardSiteDefaults: [
        { site: "shop.example", ...ref("a") },
        { site: "other.example", ...ref("b") },
      ],
      cardDefault: ref("c"),
    };
    expect(cardDefaults(settings, vaults, [A, B, C], "shop.example")).toEqual({ site: A, all: C });
    expect(cardDefaults(settings, vaults, [A, B], "none.example")).toEqual({});
    expect(cardDefaults(settings, vaults, [B, C], undefined)).toEqual({ all: C });
  });
});
