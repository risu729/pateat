import { describe, expect, it } from "vitest";
import type {
  LocalSettings,
  LoginDetail,
  VaultCatalog,
  VaultConnectionMetadata,
  VaultItemMetadata,
} from "@pateat/contracts";
import { connectionPolicy } from "../connections/__fixtures__/policy";
import {
  detailCandidates,
  detailValue,
  givingFields,
  linkedField,
  readsFrom,
  shownDetail,
  unlinkedDetail,
} from "./details";

// A birth date or phone number is read only from an identity, the login item or a secure
// note, the login item's first (ADR 0061, owner 2026-11-21 10:12 and 10:23 UTC).
// Synthetic vault data only.
const connectionId = "personal";
const snapshot = "60000000-0000-4000-8000-000000000004";
const custom = (index: number, name: string) => ({
  id: `custom.${snapshot}.${index}`,
  label: name,
  name,
  kind: "text" as const,
});
const builtin = (id: string, label: string) => ({ id, label, name: null, kind: "text" as const });
const item = (id: string, fields: VaultItemMetadata["fields"]): VaultItemMetadata => ({
  id,
  label: `Synthetic ${id}`,
  allowedOrigins: [],
  groupIds: [],
  fields,
});
const password = { id: "login.password", label: "Password", name: null, kind: "hidden" as const };
const login = item("login", [password, custom(0, "電話番号")]);
const identity = item("identity", [builtin("identity.phone", "Phone"), custom(0, "生年月日")]);
const note = item("note", [custom(0, "Phone"), custom(1, "Birth date")]);
// Another site's login item: its phone field may hold that site's own number.
const otherSite = item("other-site", [password, custom(0, "にゃんPay 電話番号")]);
const card = item("card", [builtin("card.number", "Number"), custom(0, "Phone")]);
const vault = (items: VaultItemMetadata[]): VaultConnectionMetadata => ({
  id: connectionId,
  label: "Synthetic vault",
  provider: "bitwarden",
  server: "cloud-us",
  userId: "synthetic-user",
  groups: [],
  items,
});
const policy = (connection: VaultConnectionMetadata): LocalSettings => ({
  connections: [{ connectionId, enabled: true }],
  ...connectionPolicy(connection),
  excludedSites: [],
  repromptSites: [],
  passkeyBrowserSites: [],
  siteDefaults: [],
  bindings: [],
});
const page = { host: "synthetic.example", loginItemId: "login" };
const candidates = (items: VaultItemMetadata[], detail: "phone-last-4" | "birth-date") => {
  const connection = vault(items);
  const catalog: VaultCatalog = { connections: [connection] };
  return detailCandidates(policy(connection), catalog, connection, detail, page).map((entry) => [
    entry.itemId,
    entry.fieldLabel,
  ]);
};
/** The items whose field a login may fill without a link, by the value each item's field holds. */
const giving = async (
  held: [VaultItemMetadata, string | undefined][],
  detail: LoginDetail = "phone-last-4",
  refused: string[] = [],
) => {
  const connection = vault(held.map(([entry]) => entry));
  const catalog: VaultCatalog = { connections: [connection] };
  const found = detailCandidates(policy(connection), catalog, connection, detail, page);
  const read: string[] = [];
  const fields = await givingFields(
    detail,
    found,
    async ({ itemId }) => {
      read.push(itemId);
      return held.find(([entry]) => entry.id === itemId)![1];
    },
    page.loginItemId,
    ({ itemId }) => refused.includes(itemId),
  );
  return { fills: fields.map(({ itemId }) => itemId), read };
};
const phone = "090-0000-1234";
const memo = "2024年5月10日に変更";

describe("a birth date or phone number (ADR 0061)", () => {
  it("is read only from the login item, an identity or a secure note", () => {
    for (const detail of ["phone-last-4", "birth-date"] as const) {
      expect(readsFrom(detail, login, "login")).toBe(true);
      expect(readsFrom(detail, identity, "login")).toBe(true);
      expect(readsFrom(detail, note, "login")).toBe(true);
      expect(readsFrom(detail, otherSite, "login")).toBe(false);
      expect(readsFrom(detail, card, "login")).toBe(false);
    }
    // A card's details still come from a card.
    expect(readsFrom("card-number", card, "login")).toBe(true);
  });

  it("lists the login item's field first, then an identity's, then a secure note's", () => {
    const all = [otherSite, note, card, identity, login];
    expect(candidates(all, "phone-last-4")).toEqual([
      ["login", "電話番号"],
      ["identity", "Phone"],
      ["note", "Phone"],
    ]);
    expect(candidates(all, "birth-date")).toEqual([
      ["identity", "生年月日"],
      ["note", "Birth date"],
    ]);
  });

  it("gives no value to a saved link to another site's login item", () => {
    const connection = vault([login, otherSite]);
    const catalog: VaultCatalog = { connections: [connection] };
    expect(
      linkedField(policy(connection), catalog, connection, {
        detail: "phone-last-4",
        itemId: "login",
        source: { itemId: "other-site", field: { custom: "にゃんPay 電話番号" } },
      }),
    ).toBe(undefined);
  });

  it.each<[string, [VaultItemMetadata, string | undefined][], string[]]>([
    ["the only field", [[identity, phone]], ["identity"]],
    [
      "the only candidate beside another site's item and a card",
      [
        [identity, phone],
        [otherSite, "090-0000-5678"],
        [card, "090-0000-5678"],
      ],
      ["identity"],
    ],
    [
      "the only field with a number beside a memo",
      [
        [login, memo],
        [identity, phone],
      ],
      ["identity"],
    ],
    [
      "every field while all give the same digits",
      [
        [login, memo],
        [identity, "+81 90 0000 1234"],
        [note, phone],
      ],
      ["identity", "note"],
    ],
    [
      "none of fields that give different digits",
      [
        [identity, "090-0000-5678"],
        [note, phone],
      ],
      [],
    ],
    ["none that gives a number", [[login, memo]], []],
    ["none for an only field whose number is unclear", [[identity, "下4桁 5678"]], []],
    ["none where another site's item alone has a number", [[otherSite, phone]], []],
    [
      "none beside a field that cannot be read, which may give another number",
      [
        [identity, phone],
        [note, undefined],
      ],
      [],
    ],
    [
      "none for a memo beside a field that cannot be read",
      [
        [login, memo],
        [identity, undefined],
      ],
      [],
    ],
    ["the only field, even one that cannot be read yet", [[identity, undefined]], ["identity"]],
  ])("is filled without a link from %s", async (_label, held, expected) => {
    expect((await giving(held)).fills).toEqual(expected);
  });

  // Some sites were registered with another birth date (owner, 2026-12-31 04:34 UTC).
  it.each<[LoginDetail, string, string]>([
    ["birth-date", "1990-04-01", "1991-05-02"],
    ["phone-last-4", "090-0000-5678", phone],
  ])("takes a %s from the login item's own field first", async (detail, own, other) => {
    const birth = item("login", [password, custom(0, "生年月日"), custom(1, "電話番号")]);
    const held = (value: string): [VaultItemMetadata, string][] => [
      [identity, other],
      [note, other],
      [birth, value],
    ];
    expect(await giving(held(own), detail)).toEqual({ fills: ["login"], read: ["login"] });
    // A field without one leaves it to the others.
    expect((await giving(held("ask"), detail)).fills).toEqual(["identity", "note"]);
    // One that may hold another value than it says is the person's to check.
    expect((await giving(held("2024 or 下4桁 5678"), detail)).fills).toEqual([]);
  });

  it("takes the login item's own field with the field that gave the same refused value", async () => {
    const birth = item("login", [password, custom(0, "生年月日")]);
    const held = (value: string): [VaultItemMetadata, string][] => [
      [birth, "1990-04-01"],
      [identity, value],
    ];
    const given = (value: string) => giving(held(value), "birth-date", ["identity"]);
    expect((await given("1990年4月1日")).fills).toEqual(["login", "identity"]);
    expect((await given("1991-05-02")).fills).toEqual(["login"]);
  });

  it("compares birth dates however they are written", async () => {
    const held = (value: string): [VaultItemMetadata, string][] => [
      [identity, "1990-04-01"],
      [note, value],
    ];
    expect((await giving(held("1990年4月1日"), "birth-date")).fills).toEqual(["identity", "note"]);
    expect((await giving(held("1990-04-02"), "birth-date")).fills).toEqual([]);
    expect((await giving(held("昭和55年4月1日"), "birth-date")).fills).toEqual([]);
    expect((await giving(held("see the passport"), "birth-date")).fills).toEqual(["identity"]);
  });

  it.each(["2024年5月10日に変更", "令和6年5月10日 更新", "Changed on 2024-05-10"])(
    "is filled beside the memo %j, which has only a date",
    async (value) => {
      const held: [VaultItemMetadata, string][] = [
        [login, value],
        [identity, phone],
      ];
      expect((await giving(held)).fills).toEqual(["identity"]);
    },
  );

  it.each([
    "下4桁 5678",
    "旧 090-1111-2222 新 080-3333-4444",
    "090・1111・5678",
    "03-1111-5678 9-17",
    "Changed on 2024-05-10, reference 4321",
  ])("is not filled beside %j, which may hold another number", async (value) => {
    expect(
      (
        await giving([
          [login, value],
          [identity, phone],
        ])
      ).fills,
    ).toEqual([]);
    expect(
      (
        await giving([
          [identity, phone],
          [note, value],
        ])
      ).fills,
    ).toEqual([]);
  });

  it("never reads a field of another detail to choose it, an answer's or a member ID's included", async () => {
    const own = item("login", [
      password,
      custom(0, "Member number"),
      custom(1, "PIN"),
      custom(2, "First pet"),
    ]);
    for (const detail of ["secret-answer", "member-id", "pin"] as const)
      // eslint-disable-next-line no-await-in-loop
      expect(await giving([[own, "1234"]], detail)).toEqual({ fills: [], read: [] });
  });

  it("is shown as the fill types it: a phone number's last four digits, a date as year-month-day", () => {
    expect(shownDetail("phone-last-4", "+81 90-0000-1234")).toBe("1234");
    expect(shownDetail("phone-last-4", "no number")).toBe(undefined);
    expect(shownDetail("birth-date", "1990年4月1日")).toBe("1990-04-01");
    expect(shownDetail("birth-date", "not a date")).toBe(undefined);
    expect(shownDetail("card-code", "123")).toBe(undefined);
  });
});

describe("a whole phone number (ADR 0061 amendment of 2026-12-30)", () => {
  const reads = async (held: [VaultItemMetadata, string | undefined][]) => {
    const connection = vault(held.map(([entry]) => entry));
    const catalog: VaultCatalog = { connections: [connection] };
    const listed = detailCandidates(
      policy(connection),
      catalog,
      connection,
      "phone-number",
      page,
      Infinity,
    );
    const read: string[] = [];
    const given = await givingFields(
      "phone-number",
      listed,
      async ({ itemId }) => {
        read.push(itemId);
        return held.find(([entry]) => entry.id === itemId)?.[1];
      },
      page.loginItemId,
    );
    return { given: given.map(({ itemId }) => itemId), read };
  };

  it("is read from the login item or an identity, never a secure note, a card or another site", () => {
    expect(readsFrom("phone-number", login, "login")).toBe(true);
    expect(readsFrom("phone-number", identity, "login")).toBe(true);
    for (const other of [note, card, otherSite])
      expect(readsFrom("phone-number", other, "login"), other.id).toBe(false);
  });

  it("comes from the login item's own field, whatever an identity holds", async () => {
    expect(
      await reads([
        [identity, "080-0000-9999"],
        [login, "090-0000-1234"],
      ]),
    ).toEqual({ given: ["login"], read: ["login"] });
  });

  it("comes from an identity when the login item's field holds none", async () => {
    expect(
      await reads([
        [login, "  "],
        [identity, "090-0000-1234"],
      ]),
    ).toEqual({ given: ["identity"], read: ["login", "identity"] });
  });

  it("is none of two identities' different numbers, and the first of two alike", async () => {
    const second = item("second", [builtin("identity.phone", "Phone")]);
    const held = (number: string): [VaultItemMetadata, string][] => [
      [identity, "090-0000-1234"],
      [second, number],
    ];
    expect((await reads(held("090-0000-5678"))).given).toEqual([]);
    expect((await reads(held("+81 90 0000 1234"))).given).toHaveLength(2);
  });

  it.each([
    ["090-0000-1234", "+819000001234"],
    ["０９０－００００－１２３４", "+819000001234"],
    ["+81 (0)90-0000-1234", "+819000001234"],
    ["03-0000-1234 (2024-05-10)", "+81300001234"],
    ["+1 202-555-0123", "+12025550123"],
  ])("is written with its country's code: %s", (written, number) => {
    expect(detailValue("phone-number", undefined, written)).toBe(number);
  });

  it.each(["1234", "0000-1234", "090-0000-1234 / 080-0000-5678", "2024-05-10", "", "none"])(
    "is none of %j",
    (written) => {
      expect(detailValue("phone-number", undefined, written)).toBeUndefined();
    },
  );

  it("is nothing to send for a field that holds the last four digits, as its name says", () => {
    expect(unlinkedDetail("phone-number", "1234", "電話番号下4桁")).toBe("none");
    expect(unlinkedDetail("phone-number", "1234", "電話番号")).toBe("unclear");
    expect(unlinkedDetail("phone-number", "090-0000-1234", "電話番号")).toEqual({
      gives: "+819000001234",
    });
  });

  it("is shown in the popup as a person writes it", () => {
    expect(shownDetail("phone-number", "+81 90-0000-1234")).toBe("09000001234");
    expect(shownDetail("phone-number", "+1 202-555-0123")).toBe("+12025550123");
  });
});
