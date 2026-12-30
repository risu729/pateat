import { describe, expect, it } from "vitest";
import type {
  LocalSettings,
  LoginDetail,
  VaultCatalog,
  VaultConnectionMetadata,
  VaultItemMetadata,
} from "@pateat/contracts";
import { connectionPolicy } from "../connections/__fixtures__/policy";
import { detailCandidates, givingFields, linkedField, readsFrom, shownDetail } from "./details";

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
) => {
  const connection = vault(held.map(([entry]) => entry));
  const catalog: VaultCatalog = { connections: [connection] };
  const found = detailCandidates(policy(connection), catalog, connection, detail, page);
  const read: string[] = [];
  const fields = await givingFields(detail, found, async ({ itemId }) => {
    read.push(itemId);
    return held.find(([entry]) => entry.id === itemId)![1];
  });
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
        [login, "+81 90 0000 1234"],
        [identity, phone],
        [note, memo],
      ],
      ["login", "identity"],
    ],
    [
      "none of fields that give different digits",
      [
        [login, "090-0000-5678"],
        [identity, phone],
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
