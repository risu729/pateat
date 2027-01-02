import { describe, expect, it } from "vitest";
import type {
  LocalSettings,
  VaultCatalog,
  VaultConnectionMetadata,
  VaultItemMetadata,
} from "@pateat/contracts";
import { leftOutCards, leftOutPaymentCards } from "./card-left-out";
import { leftOutText } from "./detail-wire";
import { connectionPolicy } from "../connections/__fixtures__/policy";

// The cards the popup's list for a card detail leaves out, counted by why (ADR 0061
// amendment of 2026-12-24). Synthetic vault data only.
const evidence = (digit: string) => `bitwarden-v1:sha256:${digit.repeat(64)}`;
const builtin = (id: string, empty = false) => ({
  id,
  label: id.split(".")[1]!,
  name: null,
  kind: "text" as const,
  ...(empty ? { empty: true as const } : {}),
});
const card = (
  id: string,
  change: { inactive?: true; evidence?: string; revisionDate?: string; emptyCode?: boolean } = {},
): VaultItemMetadata => {
  const { emptyCode, ...rest } = change;
  return {
    id,
    label: `Synthetic ${id}`,
    allowedOrigins: [],
    groupIds: [],
    fields: [
      builtin("card.number"),
      builtin("card.expMonth"),
      builtin("card.expYear"),
      builtin("card.code", emptyCode),
    ],
    ...rest,
  };
};
const login: VaultItemMetadata = {
  id: "login",
  label: "Synthetic login",
  allowedOrigins: ["https://card.example"],
  groupIds: [],
  fields: [{ id: "login.username", label: "Username", name: null, kind: "text" }],
};
const vault = (
  id: string,
  userId: string,
  items: VaultItemMetadata[],
  quarantinedItemIds?: string[],
): VaultConnectionMetadata => ({
  id,
  label: `Synthetic ${id}`,
  provider: "bitwarden",
  server: "cloud-us",
  userId,
  groups: [],
  items,
  ...(quarantinedItemIds ? { quarantinedItemIds } : {}),
});
const settingsFor = (
  entries: [VaultConnectionMetadata, Parameters<typeof connectionPolicy>[1]][],
): LocalSettings => {
  const policies = entries.map(([connection, change]) => connectionPolicy(connection, change));
  return {
    connections: entries.map(([connection]) => ({ connectionId: connection.id, enabled: true })),
    accountPolicies: policies.flatMap((entry) => entry.accountPolicies),
    itemPolicies: policies.flatMap((entry) => entry.itemPolicies),
    customFieldReviews: policies.flatMap((entry) => entry.customFieldReviews),
    excludedSites: [],
    repromptSites: [],
    passkeyBrowserSites: [],
    siteDefaults: [],
    bindings: [],
  };
};

describe("the cards a card detail's list leaves out", () => {
  const personal = vault(
    "personal",
    "synthetic-user",
    [
      login,
      card("listed"),
      card("no-code", { emptyCode: true }),
      card("unselected"),
      card("excluded"),
      card("code-excluded"),
      card("trashed", { inactive: true }),
      card("quarantined"),
    ],
    ["quarantined"],
  );
  const family = vault("family", "synthetic-family", [
    card("family-card"),
    card("family-empty", { emptyCode: true }),
  ]);
  const unused = vault("unused", "synthetic-unused", [card("unused-card")]);
  const settings = settingsFor([
    [
      personal,
      {
        selectedItemIds: ["login", "listed", "no-code", "code-excluded", "excluded"],
        excludedItemIds: ["excluded"],
        excludedFields: [{ itemId: "code-excluded", fieldId: "card.code" }],
      },
    ],
    [family, {}],
    [unused, { enabled: false }],
  ]);
  const catalog: VaultCatalog = { connections: [personal, family, unused] };

  it("counts each card under the first reason it fits, and none it lists", () => {
    expect(leftOutCards(settings, catalog, personal, "card-code", 1)).toEqual({
      // Only another account's card that its own settings would list; never one of an
      // account this device does not use.
      "other-account": 1,
      "no-value": 1,
      // Not selected, excluded, or its security code excluded.
      "not-used": 3,
    });
  });

  it("asks only the detail's own fields to hold a value", () => {
    // Every card holds a number, so none is left out for an empty one.
    expect(leftOutCards(settings, catalog, personal, "card-number", 2)).toEqual({
      "other-account": 2,
      "not-used": 2,
    });
  });

  it("counts the cards past the list's first 100, and nothing for another detail", () => {
    expect(leftOutCards(settings, catalog, personal, "card-code", 100).more).toBeUndefined();
    expect(leftOutCards(settings, catalog, personal, "card-code", 103).more).toBe(3);
    expect(leftOutCards(settings, catalog, personal, "phone-last-4", 30)).toEqual({});
  });

  it("counts no card of the login's own account connected twice, nor of an unusable vault", () => {
    const twice = { ...family, id: "family-twice" };
    const both: VaultCatalog = { connections: [family, twice] };
    const shared = settingsFor([[family, {}]]);
    expect(leftOutCards(shared, both, family, "card-code", 1)).toEqual({ "no-value": 1 });
    const off = settingsFor([[family, { enabled: false }]]);
    expect(leftOutCards(off, { connections: [family] }, family, "card-code", 0)).toEqual({});
  });

  it("tells a review from a vault older than the review", () => {
    const reviewed = card("reviewed", {
      evidence: evidence("b"),
      revisionDate: "2026-12-02T00:00:00Z",
    });
    const stale = card("stale", { evidence: evidence("b"), revisionDate: "2026-12-01T00:00:00Z" });
    const one = vault("one", "synthetic-one", [login, reviewed, stale]);
    const base = settingsFor([[one, {}]]);
    const record = (itemId: string) => ({
      provider: "bitwarden" as const,
      server: "cloud-us" as const,
      userId: "synthetic-one",
      itemId,
      evidence: evidence("a"),
      revisionDate: "2026-12-01T12:00:00Z",
    });
    const withReviews = { ...base, customFieldReviews: [record("reviewed"), record("stale")] };
    expect(leftOutCards(withReviews, { connections: [one] }, one, "card-code", 0)).toEqual({
      review: 1,
      "vault-stale": 1,
    });
  });

  it("counts a payment form's cards of every open vault, and none of a locked one", () => {
    const noNumber = card("no-number");
    noNumber.fields = noNumber.fields.map((field) =>
      field.id === "card.number" ? { ...field, empty: true as const } : field,
    );
    const open = vault("open", "synthetic-open", [login, card("shown"), noNumber, card("hidden")]);
    const locked = { ...vault("locked", "synthetic-locked", [noNumber]), state: "locked" as const };
    const both = settingsFor([
      [open, { selectedItemIds: ["login", "shown", "no-number"] }],
      [locked, {}],
    ]);
    const vaults: VaultCatalog = { connections: [open, locked] };
    expect(leftOutPaymentCards(both, vaults, 1, 100)).toEqual({ "no-value": 1, "not-used": 1 });
    expect(leftOutPaymentCards(both, vaults, 103, 100).more).toBe(3);
  });

  it("says why in one line that names no card", () => {
    const t = ((key: string, values?: Record<string, unknown>) =>
      key === "leftOutSeparator"
        ? ", "
        : key.replace(/\{\{(\w+)\}\}/gu, (_, name: string) => String(values?.[name]))) as never;
    expect(leftOutText("card-code", { "not-used": 3, "other-account": 1, "no-value": 1 }, t)).toBe(
      "Cards not listed: 1 in another Bitwarden account, 1 with no security code saved, 3 not used in Pateat's settings.",
    );
    expect(leftOutText("card-last-4", { "no-value": 2 }, t)).toBe(
      "Cards not listed: 2 with no card number saved.",
    );
    expect(leftOutText("card-code", undefined, t)).toBeUndefined();
    expect(leftOutText("card-number", { more: 3 }, t, 100)).toBe(
      "Cards not listed: 3 more after the first 100.",
    );
  });
});
