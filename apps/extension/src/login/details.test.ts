import { describe, expect, it } from "vitest";
import type {
  DetailLink,
  LocalSettings,
  VaultCatalog,
  VaultConnectionMetadata,
  VaultItemMetadata,
} from "@pateat/contracts";
import {
  detailCandidates,
  detailValue,
  givesDetail,
  linkedField,
  readBirthDate,
  savedDetailLink,
  shownDetail,
  unlinkedDetail,
} from "./details";
import { connectionPolicy } from "../connections/__fixtures__/policy";

// Synthetic vault data only: no real names, dates or numbers.
const connectionId = "personal";
const snapshot = "60000000-0000-4000-8000-000000000001";
const custom = (index: number, name: string, kind: "text" | "hidden" | "boolean" = "text") => ({
  id: `custom.${snapshot}.${index}`,
  label: name,
  name,
  kind,
});
const builtin = (id: string, label: string, kind: "text" | "hidden" = "text") => ({
  id,
  label,
  name: null,
  kind,
});
const item = (
  id: string,
  label: string,
  fields: VaultItemMetadata["fields"],
  extra: Partial<VaultItemMetadata> = {},
): VaultItemMetadata => ({ id, label, allowedOrigins: [], groupIds: [], fields, ...extra });

const login = item("login", "Synthetic login", [
  builtin("login.username", "Username"),
  builtin("login.password", "Password", "hidden"),
]);
const identity = item("identity", "Synthetic identity", [
  builtin("identity.phone", "Phone"),
  custom(0, "Date of birth"),
  custom(1, "Membership"),
]);
const card = item("card", "Synthetic card", [
  builtin("card.number", "Number", "hidden"),
  builtin("card.code", "Security code", "hidden"),
]);

function vault(
  items: VaultItemMetadata[],
  extra: Partial<VaultConnectionMetadata> = {},
): { catalog: VaultCatalog; connection: VaultConnectionMetadata } {
  const connection: VaultConnectionMetadata = {
    id: connectionId,
    label: "Synthetic vault",
    provider: "bitwarden",
    server: "cloud-us",
    userId: "synthetic-user",
    groups: [],
    items,
    ...extra,
  };
  return { catalog: { connections: [connection] }, connection };
}
/** The vault account's policy; exclusions name catalog field IDs. */
function policy(
  change: Parameters<typeof connectionPolicy>[1] = {},
  extra: Partial<LocalSettings> = {},
): LocalSettings {
  const account = {
    provider: "bitwarden",
    server: "cloud-us",
    userId: "synthetic-user",
    label: "Synthetic vault",
    items: [],
  };
  return {
    connections: [{ connectionId, enabled: true }],
    ...connectionPolicy(account, change),
    excludedSites: [],
    repromptSites: [],
    passkeyBrowserSites: [],
    siteDefaults: [],
    bindings: [],
    ...extra,
  };
}
const owner = {
  origin: "https://shop.example",
  provider: "bitwarden",
  server: "cloud-us",
  userId: "synthetic-user",
  itemId: "login",
};
const link = (
  detail: DetailLink["detail"],
  source: DetailLink["source"],
  overrides: Partial<DetailLink> = {},
): DetailLink => ({ ...owner, detail, source, ...overrides });

describe("which vault fields give a personal detail (ADR 0061)", () => {
  it("never reads a detail from a field reserved for SSO methods (ADR 0085)", () => {
    for (const name of ["SSO", "SSO 2", "sso 3"])
      for (const detail of ["secret-answer", "member-id", "pin", "phone-last-4"] as const)
        expect(givesDetail(detail, custom(0, name)), `${detail} ${name}`).toBe(false);
    expect(givesDetail("secret-answer", custom(0, "SSO login question"))).toBe(true);
  });

  it("reads a phone number from the identity's phone or a Text or Hidden custom field", () => {
    expect(givesDetail("phone-last-4", builtin("identity.phone", "Phone"))).toBe(true);
    expect(givesDetail("phone-last-4", custom(0, "Phone"))).toBe(true);
    expect(givesDetail("phone-last-4", custom(0, "Phone", "hidden"))).toBe(true);
    expect(givesDetail("phone-last-4", custom(0, "Phone", "boolean"))).toBe(false);
    expect(givesDetail("phone-last-4", builtin("card.number", "Number"))).toBe(false);
    expect(givesDetail("phone-last-4", builtin("login.password", "Password", "hidden"))).toBe(
      false,
    );
  });

  it("reads a birth date only from a Text or Hidden custom field", () => {
    expect(givesDetail("birth-date", custom(0, "Birthday"))).toBe(true);
    // A birth date kept in a Hidden field may still go into a text input.
    expect(givesDetail("birth-date", custom(0, "Birthday", "hidden"))).toBe(true);
    expect(givesDetail("birth-date", custom(0, "Birthday", "boolean"))).toBe(false);
    expect(givesDetail("birth-date", builtin("identity.phone", "Phone"))).toBe(false);
    expect(givesDetail("birth-date", builtin("login.username", "Username"))).toBe(false);
  });

  it("reads a custom field only when its name says it holds the detail", () => {
    for (const name of ["Mobile phone", "TEL", "電話番号"])
      expect(givesDetail("phone-last-4", custom(0, name))).toBe(true);
    for (const name of ["Date of Birth", "DOB", "生年月日", "お誕生日"])
      expect(givesDetail("birth-date", custom(0, name))).toBe(true);
    // A PIN or another custom field never goes into a page's input as a detail.
    for (const name of ["PIN", "Membership", "Notes"]) {
      expect(givesDetail("phone-last-4", custom(0, name, "hidden"))).toBe(false);
      expect(givesDetail("birth-date", custom(0, name))).toBe(false);
    }
    expect(givesDetail("phone-last-4", custom(0, "Birthday"))).toBe(false);
    expect(givesDetail("birth-date", custom(0, "Phone"))).toBe(false);
    expect(givesDetail("birth-date", { ...custom(0, ""), name: null })).toBe(false);
  });

  it("reads a card's digits only from the card's own fields", () => {
    expect(givesDetail("card-last-4", builtin("card.number", "Number"))).toBe(true);
    expect(givesDetail("card-last-4", builtin("card.code", "Code"))).toBe(false);
    expect(givesDetail("card-last-4", custom(0, "Card number"))).toBe(false);
    expect(givesDetail("card-code", builtin("card.code", "Code"))).toBe(true);
    expect(givesDetail("card-code", builtin("card.number", "Number"))).toBe(false);
    expect(givesDetail("card-code", custom(0, "CVC", "hidden"))).toBe(false);
  });
});

describe("reading a stored birth date (ADR 0061)", () => {
  it.each([
    "1990-04-01",
    "1990/4/1",
    "1990.04.01",
    "1990年4月1日",
    "19900401",
    " 1990-04-01 ",
    // Full-width text reads as its NFKC form.
    "１９９０年４月１日",
    "１９９０－０４－０１",
  ])("reads %j as year, month and day", (value) => {
    expect(readBirthDate(value)).toEqual({ year: 1990, month: 4, day: 1 });
  });

  it.each([
    "",
    "April 1, 1990",
    "01/04/1990",
    "90-04-01",
    "1990-04",
    "199004",
    "1990-04-01T00:00",
    "1990-4/1x",
    // Dates that do not exist.
    "1990-02-30",
    "1990-13-01",
    "1990-00-10",
    "19900230",
    "1990年2月30日",
  ])("reads %j as no date", (value) => {
    expect(readBirthDate(value)).toBeUndefined();
  });

  it("reads a leap day only in a leap year", () => {
    expect(readBirthDate("2000-02-29")).toEqual({ year: 2000, month: 2, day: 29 });
    expect(readBirthDate("1900-02-29")).toBeUndefined();
    expect(readBirthDate("2024-02-29")).toEqual({ year: 2024, month: 2, day: 29 });
    expect(readBirthDate("2023-02-29")).toBeUndefined();
    expect(readBirthDate("2024-04-31")).toBeUndefined();
  });
});

describe("the value a page's input asks for (ADR 0061)", () => {
  it.each([
    ["yyyymmdd", "19900401"],
    ["yyyymm", "199004"],
    ["yyyy-mm-dd", "1990-04-01"],
    ["yyyy/mm/dd", "1990/04/01"],
    ["mmdd", "0401"],
  ] as const)("writes a birth date as %s", (format, expected) => {
    expect(detailValue("birth-date", format, "1990/4/1")).toBe(expected);
    expect(detailValue("birth-date", format, "1990年4月1日")).toBe(expected);
  });

  it("makes no birth date from text that is no date, or without a format", () => {
    expect(detailValue("birth-date", "yyyymm", "spring of 1990")).toBeUndefined();
    expect(detailValue("birth-date", "yyyymm", "1990-02-30")).toBeUndefined();
    expect(detailValue("birth-date", undefined, "1990-04-01")).toBeUndefined();
  });

  it("takes the last four digits of a phone or card number", () => {
    expect(detailValue("phone-last-4", undefined, "+81 90-0000-1234")).toBe("1234");
    expect(detailValue("phone-last-4", undefined, "０９０（００００）５６７８")).toBe("5678");
    expect(detailValue("phone-last-4", undefined, "1234")).toBe("1234");
    expect(detailValue("card-last-4", undefined, "4000 0000 0000 0002")).toBe("0002");
    // A format is for a birth date only.
    expect(detailValue("card-last-4", "yyyymm", "4000000000000002")).toBe("0002");
  });

  it("makes no last four digits from fewer than four digits", () => {
    expect(detailValue("phone-last-4", undefined, "123")).toBeUndefined();
    expect(detailValue("phone-last-4", undefined, "ext. 12-3")).toBeUndefined();
    expect(detailValue("card-last-4", undefined, "")).toBeUndefined();
  });

  it.each(["下4桁 5678", "090・1111・5678", "03-1111-2222 / 090-1111-5678"])(
    "takes the last four digits of %j, whose field a person linked, as they are",
    (value) => {
      expect(detailValue("phone-last-4", undefined, value)).toBe("5678");
      expect(shownDetail("phone-last-4", value)).toBe("5678");
    },
  );

  it("keeps a card code of 3 or 4 digits as it is", () => {
    expect(detailValue("card-code", undefined, "012")).toBe("012");
    expect(detailValue("card-code", undefined, "0123")).toBe("0123");
    expect(detailValue("card-code", undefined, " ０１２ ")).toBe("012");
  });

  it.each(["", "12", "01234", "abc"])("makes no card code from %j", (value) => {
    expect(detailValue("card-code", undefined, value)).toBeUndefined();
  });
});

describe("what a value says of a detail whose field nobody linked (ADR 0061)", () => {
  it.each([
    "09012345678",
    "(09012345678)",
    "090-1234-5678",
    "090 1234 5678",
    " 03-1234-5678 ",
    "03-12345678",
    "(03)12345678",
    "+81 9012345678",
    "0312345678",
    "(03) 1234.5678",
    "03(1234)5678",
    "0466-12-5678",
    "0120-125-678",
    "0800-123-5678",
    "０３－１２３４－５６７８",
    "090‐1234−5678",
    "090ー1234ー5678",
    "+81 3-1234-5678",
    "+81 (0)90-1234-5678",
    "+819012345678",
    "+1 (202) 555-5678",
    "+46 8 123 456 78",
    "+852 2012-5678",
    // The only number in a text, and the last beside a date.
    "電話 090-1234-5678",
    "TEL:０９０１２３４５６７８（自宅）",
    "090-1234-5678 日中のみ",
    "2024-05-10 registered, 090-1234-5678",
    "令和6年5月10日 更新 03-1234-5678",
  ])("reads the phone number in %j", (value) => {
    expect(unlinkedDetail("phone-last-4", value, "Phone")).toEqual({ gives: "5678" });
    // The link that the login keeps gives the same digits.
    expect(detailValue("phone-last-4", undefined, value)).toBe("5678");
  });

  it.each([
    "",
    "none yet",
    "2024-05-10",
    "2024/5/10",
    "2024.05.10",
    "2024 05 10",
    "2024-05",
    "２０２４－０５－１０",
    "10-05-2024",
    "24-05-10",
    "20240510",
    "20240510123456",
    "20121231",
    "2024-05-10 12:34",
    "2024年5月10日",
    "2024年5月10日に変更",
    "令和6年5月10日 更新",
    "5月10日 9時から",
  ])("reads no phone number in %j", (value) => {
    expect(unlinkedDetail("phone-last-4", value, "Phone")).toBe("none");
  });

  it.each([
    // Something follows a complete number.
    "090-1234-5678 (2)",
    "03-1234-5678 (2)",
    "03-1234-5678 (12)",
    "03-1234-5678-12",
    "0312345678-12",
    "090-1234-5678-9",
    "0120-123-456 (12)",
    "+81 3-1234-5678 1234",
    "+1 202-555-0123 4567",
    "+852 1234 5678 123",
    "090-1234-5678 内線12",
    "03-1111-5678 9-17",
    // The kept link would give the date's digits.
    "090-1234-5678 2024年5月10日に変更",
    "090-1234-5678 20240510",
    // More than one number.
    "旧 090-1111-2222 新 080-3333-4444",
    "03-1111-2222 / 090-1111-5678",
    "090-1234-5678 03-1234-5678",
    // A part of a number, or one of another kind.
    "1234-5678",
    "下4桁 5678",
    "下四桁 五六七八",
    "090・1111・5678",
    "090-1234-567",
    "03 20120510",
    "202-555-0123",
    "202-555-0123 4567",
    "2024年5月10日 更新、控え 1234",
    "Changed on 2024-05-10, reference 4321",
    "2024年5月10日変更 受付番号1234567890",
    "口座番号 123456789012",
    "会員番号 0000123456789",
    "+1234567890123456",
    // Four digits alone, in a field not named for them.
    "5678",
    " ５６７８ ",
    // A range of dates with as many digits as a phone number.
    "01.04-30.06.24",
    "01.10-31.12.23",
    "04.01-05.10.24",
    "0512-260512",
    "01.4-30.6.2024",
    "05.1-6.30.2024",
  ])("cannot tell the phone number in %j", (value) => {
    expect(unlinkedDetail("phone-last-4", value, "Phone")).toBe("unclear");
  });

  it.each([
    "電話番号 下4桁",
    "電話（下４桁）",
    "電話番号下四桁",
    "Phone last 4",
    "Phone (LAST FOUR digits)",
    "Tel last-4",
    "Ｐｈｏｎｅ ｌａｓｔ ４",
  ])("reads four digits alone as the phone number's in a field named %j", (label) => {
    for (const value of ["5678", " ５６７８ "])
      expect(unlinkedDetail("phone-last-4", value, label)).toEqual({ gives: "5678" });
    // Only four digits alone: the name makes no other text clearer.
    expect(unlinkedDetail("phone-last-4", "下4桁 5678", label)).toBe("unclear");
    expect(unlinkedDetail("phone-last-4", "567", label)).toBe("unclear");
  });

  it.each([
    "Phone",
    "電話番号",
    "Phone last 40 calls",
    "電話 暗証番号 下4桁",
    "電話 パスワード 下4桁",
    "電話 認証コード 下4桁",
    "Phone password last 4",
    "Phone passcode, last four",
    "Phone code last-4",
    "Phone PIN last 4",
    "ＰＩＮ phone last 4",
  ])("cannot tell what four digits alone are in a field named %j", (label) => {
    expect(unlinkedDetail("phone-last-4", "5678", label)).toBe("unclear");
    expect(unlinkedDetail("phone-last-4", "090-1234-5678", label)).toEqual({ gives: "5678" });
  });

  it.each([
    ["1990-04-01", { gives: "1990-04-01" }],
    ["1990年4月1日", { gives: "1990-04-01" }],
    ["", "none"],
    ["see the family register", "none"],
    ["昭和55年4月1日", "unclear"],
    ["昭和五十五年四月一日", "unclear"],
    ["spring of 1990", "unclear"],
    ["1990-02-30", "unclear"],
  ])("reads the birth date in %j as %j", (value, expected) => {
    expect(unlinkedDetail("birth-date", value, "Birth date")).toEqual(expected);
  });
});

describe("the owner's saved link for a login item (ADR 0061)", () => {
  const birth = link("birth-date", { itemId: "identity", field: { custom: "Date of birth" } });
  const phone = link("phone-last-4", { itemId: "identity", field: "identity.phone" });

  it("finds the link of the item's site and detail", () => {
    const settings = { detailLinks: [phone, birth] };
    expect(savedDetailLink(settings, owner, "birth-date")).toBe(birth);
    expect(savedDetailLink(settings, owner, "phone-last-4")).toBe(phone);
    expect(savedDetailLink(settings, owner, "card-code")).toBeUndefined();
  });

  it.each([
    ["another site", { origin: "https://other.example" }],
    ["another provider", { provider: "other" }],
    ["another vault account", { userId: "other-user" }],
    ["another login item", { itemId: "other-login" }],
  ])("finds no link saved for %s", (_label, overrides) => {
    expect(
      savedDetailLink({ detailLinks: [birth] }, { ...owner, ...overrides }, "birth-date"),
    ).toBe(undefined);
  });

  it("finds none in settings without links", () => {
    expect(savedDetailLink({}, owner, "birth-date")).toBeUndefined();
  });
});

describe("the live field a link reads (ADR 0061)", () => {
  const { catalog, connection } = vault([login, identity, card]);

  it("resolves a built-in field and a custom field by name", () => {
    expect(
      linkedField(policy(), catalog, connection, {
        detail: "phone-last-4",
        itemId: "login",
        source: { itemId: "identity", field: "identity.phone" },
      }),
    ).toEqual({ itemId: "identity", fieldId: "identity.phone", name: null });
    expect(
      linkedField(policy(), catalog, connection, {
        detail: "birth-date",
        itemId: "login",
        source: { itemId: "identity", field: { custom: "Date of birth" } },
      }),
    ).toEqual({
      itemId: "identity",
      fieldId: `custom.${snapshot}.0`,
      name: "Date of birth",
    });
    expect(
      linkedField(policy(), catalog, connection, {
        detail: "card-code",
        itemId: "login",
        source: { itemId: "card", field: "card.code" },
      }),
    ).toEqual({ itemId: "card", fieldId: "card.code", name: null });
  });

  it("reads an item with no URIs, as a linked item has none", () => {
    expect(identity.allowedOrigins).toEqual([]);
    expect(
      linkedField(policy(), catalog, connection, {
        detail: "card-last-4",
        itemId: "login",
        source: { itemId: "card", field: "card.number" },
      }),
    ).toEqual({ itemId: "card", fieldId: "card.number", name: null });
  });

  it("picks one of several custom fields of a name by its position", () => {
    const twice = item("twice", "Synthetic twice", [custom(0, "Birthday"), custom(1, "Birthday")]);
    const live = vault([twice]);
    const at = (field: Exclude<DetailLink["source"]["field"], string>) =>
      linkedField(policy(), live.catalog, live.connection, {
        detail: "birth-date",
        itemId: "login",
        source: { itemId: "twice", field },
      });
    expect(at({ custom: "Birthday", position: 2, count: 2 })).toEqual({
      itemId: "twice",
      fieldId: `custom.${snapshot}.1`,
      name: "Birthday",
    });
    // Without a position the name is ambiguous, and with another count it needs review.
    expect(at({ custom: "Birthday" })).toBeUndefined();
    expect(at({ custom: "Birthday", position: 1, count: 3 })).toBeUndefined();
  });

  it.each([
    ["an item no longer in the vault", { itemId: "gone", field: "identity.phone" as const }],
    ["a field the item lacks", { itemId: "card", field: "identity.phone" as const }],
    ["a custom field the item lacks", { itemId: "identity", field: { custom: "Phone" } }],
  ])("reads nothing from %s", (_label, source) => {
    expect(
      linkedField(policy(), catalog, connection, {
        detail: "phone-last-4",
        itemId: "login",
        source,
      }),
    ).toBeUndefined();
  });

  it("reads nothing from a field that cannot give the detail", () => {
    // Its name does not say it holds a birth date.
    expect(
      linkedField(policy(), catalog, connection, {
        detail: "birth-date",
        itemId: "login",
        source: { itemId: "identity", field: { custom: "Membership" } },
      }),
    ).toBeUndefined();
    expect(
      linkedField(policy(), catalog, connection, {
        detail: "card-code",
        itemId: "login",
        source: { itemId: "card", field: "card.number" },
      }),
    ).toBeUndefined();
    const flagged = vault([item("flags", "Synthetic flags", [custom(0, "Birthday", "boolean")])]);
    expect(
      linkedField(policy(), flagged.catalog, flagged.connection, {
        detail: "birth-date",
        itemId: "login",
        source: { itemId: "flags", field: { custom: "Birthday" } },
      }),
    ).toBeUndefined();
  });

  it.each([
    ["in the trash or archived", vault([item("card", "Card", card.fields, { inactive: true })])],
    ["quarantined", vault([card], { quarantinedItemIds: ["card"] })],
  ])("reads nothing from an item %s", (_label, live) => {
    expect(
      linkedField(policy(), live.catalog, live.connection, {
        detail: "card-code",
        itemId: "login",
        source: { itemId: "card", field: "card.code" },
      }),
    ).toBeUndefined();
  });

  it.each([
    ["excluded", policy({ excludedItemIds: ["card"] })],
    ["not selected", policy({ selectedItemIds: ["login"] })],
    ["in a disabled connection", policy({ enabled: false })],
    [
      "whose field is excluded",
      policy({ excludedFields: [{ itemId: "card", fieldId: "card.code" }] }),
    ],
  ])("reads nothing from an item %s", (_label, settings) => {
    expect(
      linkedField(settings, catalog, connection, {
        detail: "card-code",
        itemId: "login",
        source: { itemId: "card", field: "card.code" },
      }),
    ).toBeUndefined();
  });

  it("reads another field of an item one of whose fields is excluded", () => {
    expect(
      linkedField(
        policy({ excludedFields: [{ itemId: "card", fieldId: "card.code" }] }),
        catalog,
        connection,
        {
          detail: "card-last-4",
          itemId: "login",
          source: { itemId: "card", field: "card.number" },
        },
      ),
    ).toEqual({ itemId: "card", fieldId: "card.number", name: null });
  });
});

describe("the fields the popup proposes for a detail (ADR 0061)", () => {
  const page = { host: "www.shop.example", loginItemId: "login" };
  const ids = (found: { itemId: string; fieldId: string }[]) =>
    found.map((entry) => `${entry.itemId} ${entry.fieldId}`);

  it("lists custom fields whose name reads as a birth date, in any case", () => {
    const people = item("people", "Synthetic people", [
      custom(0, "Date of BIRTH"),
      custom(1, "DOB", "hidden"),
      custom(2, "生年月日"),
      custom(3, "お誕生日"),
      custom(4, "Anniversary"),
      custom(5, "birthday flag", "boolean"),
    ]);
    const { catalog, connection } = vault([login, people]);
    const found = detailCandidates(policy(), catalog, connection, "birth-date", page);
    expect(ids(found)).toEqual([0, 1, 2, 3].map((index) => `people custom.${snapshot}.${index}`));
    expect(found[0]).toEqual({
      connectionId,
      itemId: "people",
      fieldId: `custom.${snapshot}.0`,
      itemLabel: "Synthetic people",
      fieldLabel: "Date of BIRTH",
    });
  });

  it("lists identity phones and custom fields named as a phone for a phone number", () => {
    const other = item("other", "Synthetic other", [
      custom(0, "Mobile phone"),
      custom(1, "Tel"),
      custom(2, "電話番号"),
      custom(3, "Notes"),
    ]);
    const { catalog, connection } = vault([login, identity, other]);
    expect(ids(detailCandidates(policy(), catalog, connection, "phone-last-4", page))).toEqual([
      "identity identity.phone",
      `other custom.${snapshot}.0`,
      `other custom.${snapshot}.1`,
      `other custom.${snapshot}.2`,
    ]);
  });

  it("leaves out an identity's or a card's field that holds no value", () => {
    const blank = item("blank", "Synthetic blank identity", [
      { ...builtin("identity.phone", "Phone"), empty: true },
    ]);
    const noCode = item("no-code", "Synthetic card without a code", [
      builtin("card.number", "Number", "hidden"),
      { ...builtin("card.code", "Security code", "hidden"), empty: true },
    ]);
    const { catalog, connection } = vault([login, blank, identity, noCode]);
    expect(ids(detailCandidates(policy(), catalog, connection, "phone-last-4", page))).toEqual([
      "identity identity.phone",
    ]);
    expect(ids(detailCandidates(policy(), catalog, connection, "card-code", page))).toEqual([]);
    expect(ids(detailCandidates(policy(), catalog, connection, "card-last-4", page))).toEqual([
      "no-code card.number",
    ]);
  });

  it("lists card numbers for their last digits and card codes for a code", () => {
    const { catalog, connection } = vault([login, identity, card]);
    expect(ids(detailCandidates(policy(), catalog, connection, "card-last-4", page))).toEqual([
      "card card.number",
    ]);
    expect(ids(detailCandidates(policy(), catalog, connection, "card-code", page))).toEqual([
      "card card.code",
    ]);
  });

  it("leaves out items and fields the device may not use", () => {
    const trashed = item("trashed", "Trashed card", card.fields, { inactive: true });
    const held = item("held", "Held card", card.fields);
    const skipped = item("skipped", "Skipped card", card.fields);
    const partly = item("partly", "Partly card", card.fields);
    const { catalog, connection } = vault([card, trashed, held, skipped, partly], {
      quarantinedItemIds: ["held"],
    });
    const settings = policy({
      excludedItemIds: ["skipped"],
      excludedFields: [{ itemId: "partly", fieldId: "card.code" }],
    });
    expect(ids(detailCandidates(settings, catalog, connection, "card-code", page))).toEqual([
      "card card.code",
    ]);
    expect(ids(detailCandidates(settings, catalog, connection, "card-last-4", page))).toEqual([
      "card card.number",
      "partly card.number",
    ]);
  });

  it("puts an identity item's fields before every other item's, a name that points at the page included", () => {
    // The owner wants the identity's details first (2026-11-11 12:46 UTC).
    const shop = item("shop", "Shop", [custom(0, "電話番号")]);
    const people = item("people", "Synthetic people", [custom(0, "生年月日")]);
    const personal = item("personal", "Personal", [
      builtin("identity.phone", "Phone"),
      custom(0, "Phone (work)"),
      custom(1, "生年月日"),
    ]);
    const { catalog, connection } = vault([login, shop, people, personal]);
    expect(ids(detailCandidates(policy(), catalog, connection, "phone-last-4", page))).toEqual([
      "personal identity.phone",
      `personal custom.${snapshot}.0`,
      `shop custom.${snapshot}.0`,
    ]);
    expect(ids(detailCandidates(policy(), catalog, connection, "birth-date", page))).toEqual([
      `personal custom.${snapshot}.1`,
      `people custom.${snapshot}.0`,
    ]);
  });

  it("puts first an item whose name shares a word of three or more letters with the host", () => {
    const plain = item("plain", "Synthetic card", card.fields);
    const named = item("named", "SHOP カード", card.fields);
    const short = item("short", "Ex card", card.fields);
    const { catalog, connection } = vault([plain, short, named]);
    expect(ids(detailCandidates(policy(), catalog, connection, "card-code", page))).toEqual([
      "named card.code",
      "plain card.code",
      "short card.code",
    ]);
  });

  it("never counts a generic word, a card network or a grade as pointing at the host", () => {
    const plain = item("plain", "Synthetic plain", card.fields);
    const other = item("other", "Zentora Card", card.fields);
    const gold = item("gold", "Gold Visa", card.fields);
    const named = item("named", "ＥＸＡＭＰＬＥ", card.fields);
    const { catalog, connection } = vault([plain, other, gold, named]);
    const host = { host: "www.examplecard.co.jp", loginItemId: "login" };
    expect(ids(detailCandidates(policy(), catalog, connection, "card-code", host))).toEqual([
      "named card.code",
      "plain card.code",
      "other card.code",
      "gold card.code",
    ]);
  });

  it("puts first an item whose name holds a word of the login item's name", () => {
    const own = item("login", "ゼントラNet", login.fields);
    const plain = item("plain", "Synthetic plain", card.fields);
    const gold = item("gold", "ゼントラゴールド", card.fields);
    const kana = item("kana", "ぜんとら Visa", card.fields);
    const latin = item("latin", "Shopping", card.fields);
    const short = item("short", "ゼン", card.fields);
    const { catalog, connection } = vault([own, plain, latin, short, gold, kana]);
    const found = (name: string) => {
      own.label = name;
      return ids(
        detailCandidates(policy(), catalog, connection, "card-code", {
          host: "www.example.jp",
          loginItemId: "login",
        }),
      );
    };
    // Katakana and hiragana alike, inside a name written without spaces.
    expect(found("ゼントラNet")).toEqual([
      "gold card.code",
      "kana card.code",
      "plain card.code",
      "latin card.code",
      "short card.code",
    ]);
    // A Latin word counts only whole, and a generic or short word never.
    expect(found("Shop Net")).toEqual([
      "plain card.code",
      "latin card.code",
      "short card.code",
      "gold card.code",
      "kana card.code",
    ]);
    expect(found("ゼン カード")).toEqual(found("Shop Net"));
  });

  it("puts first an item whose whole name is in the page's title", () => {
    const plain = item("plain", "Synthetic card", card.fields);
    const titled = item("titled", "ゴールドカード", card.fields);
    const { catalog, connection } = vault([plain, titled]);
    const found = (title: string | undefined) =>
      ids(
        detailCandidates(policy(), catalog, connection, "card-code", {
          host: "www.example.jp",
          title,
          loginItemId: "login",
        }),
      );
    expect(found("ログイン | ゴールドカード会員")).toEqual(["titled card.code", "plain card.code"]);
    // Part of the name is not enough.
    expect(found("ゴールド会員")).toEqual(["plain card.code", "titled card.code"]);
    expect(found(undefined)).toEqual(["plain card.code", "titled card.code"]);
  });

  it("lists at most 20 fields", () => {
    const cards = Array.from({ length: 25 }, (_, index) =>
      item(`card-${index}`, `Synthetic card ${index}`, card.fields),
    );
    const { catalog, connection } = vault(cards);
    const found = detailCandidates(policy(), catalog, connection, "card-code", page);
    expect(found).toHaveLength(20);
    expect(found[0]!.itemId).toBe("card-0");
    expect(found.at(-1)!.itemId).toBe("card-19");
    // A caller may ask for another bound, as the popup's fill checks every field.
    expect(detailCandidates(policy(), catalog, connection, "card-code", page, 3)).toHaveLength(3);
    expect(
      detailCandidates(policy(), catalog, connection, "card-code", page, Infinity),
    ).toHaveLength(25);
  });

  it("lists nothing when no field could give the detail", () => {
    const { catalog, connection } = vault([login]);
    expect(detailCandidates(policy(), catalog, connection, "birth-date", page)).toEqual([]);
  });
});
