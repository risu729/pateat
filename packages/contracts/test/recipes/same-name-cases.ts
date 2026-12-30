import { expect, it } from "vitest";
import {
  fillLoginBinding,
  sameNameTemplate,
  templateLoginBinding,
  type LocalItemField,
  type LoginBindingTemplate,
} from "../../src/recipes";
import type { BindingFieldContext } from "./context";

const zeroWidthSpace = "\u200B";
const softHyphen = "\u00AD";
const ideographicSpace = "\u3000";

export function registerSameNameTemplates({
  origin,
  binding,
  snapshotId,
  resolve,
}: BindingFieldContext) {
  const custom = (index: number) => `custom.${snapshotId}.${index}`;
  const bank = { id: "bank-signin", origin };
  const account = {
    provider: "bitwarden",
    server: "cloud-us",
    userId: binding().userId,
    itemId: binding().itemId,
    itemName: "Example Bank",
  };
  /** An item with the built-in fields of a login and custom fields of these names. */
  const item = (...names: (string | null)[]): LocalItemField[] => [
    { id: "login.username", name: null },
    { id: "login.password", name: null },
    { id: "login.totp-code", name: null },
    ...names.map((name, index) => ({ id: custom(index), name })),
  ];
  const bind = (slots: string[], fields: LocalItemField[]) =>
    templateLoginBinding(slots, bank, account, [sameName(slots, fields)], fields);
  const sameName = (
    slots: readonly string[],
    fields: readonly LocalItemField[],
    known?: LoginBindingTemplate,
  ) => sameNameTemplate({ pageKind: "confirm" }, slots, fields, known);
  const name = "取引パスワード";

  it("is for a page that no login runs on", () => {
    const named = [{ slot: name, field: { custom: name } }];
    expect(sameNameTemplate({ pageKind: "confirm" }, [name], item(name))).toEqual(named);
    expect(sameNameTemplate({ pageKind: "sign-in" }, [name], item(name))).toEqual([]);
  });

  it.each([
    ["the same name", name, name],
    ["a mark split by an invisible character", `カ${zeroWidthSpace}\u3099イド`, "ガイド"],
    ["a colon after a space", `${name} :`, name],
    ["a colon", `${name}:`, name],
    ["a full-width colon", `${name}：`, name],
    ["a full-width colon after a full-width space", `${name}${ideographicSpace}：`, name],
    ["a colon in the field's name", name, `${name}：`],
    ["half-width katakana", "取引ﾊﾟｽﾜｰﾄﾞ", name],
    ["full-width letters", "ＰＩＮ", "PIN"],
    ["letter case", "Trading PIN", "trading pin"],
    ["runs of white space", "Trading \n\t PIN", "Trading PIN"],
    ["a full-width space", `Trading${ideographicSpace}PIN`, "Trading PIN"],
    ["white space around it", ` ${name}\n`, name],
    ["invisible characters", `取引${zeroWidthSpace}パス${softHyphen}ワード`, name],
    ["an invisible character after its colon", `${name}:${zeroWidthSpace}`, name],
    ["brackets", `【${name}】`, name],
    ["a mark before it and a required mark after it", `■ ${name} *`, name],
  ])("names a slot's field despite %s", (_what, slot, field) => {
    expect(sameName([slot], item("Branch number", field))).toEqual([
      { slot, field: { custom: field } },
    ]);
  });

  it.each([
    ["a number after it", `${name} 2`],
    ["a circled number after it", `${name}②`],
    ["a word before it", `新しい${name}`],
    ["a word in brackets after it", `${name}（確認）`],
    ["only its start", "取引"],
    ["other punctuation within it", "取引・パスワード"],
    ["a space within it", "取引 パスワード"],
  ])("names no field whose name differs by %s", (_what, other) => {
    expect(sameName([`${name} :`], item(other))).toEqual([]);
    expect(sameName([`${other} :`], item(name))).toEqual([]);
  });

  it("picks the exact name beside longer ones", () => {
    const fields = item(`${name} 2`, `新しい${name}`, name);
    const slots = [`${name} :`, `新しい${name} :`];
    expect(bind(slots, fields)).toEqual({
      ok: true,
      binding: {
        recipeId: "bank-signin",
        origin,
        ...account,
        slots: [
          { slot: slots[0], field: { custom: name } },
          { slot: slots[1], field: { custom: `新しい${name}` } },
        ],
      },
    });
  });

  it.each(["Password 2", "field 1", "欄 1", `${name} ２`, `${name}②`])(
    "names no field for the slot %j, whose number the service gave",
    (slot) => {
      expect(sameName([slot], item(slot))).toEqual([]);
    },
  );

  it("leaves a slot that is named already as it is, also to a field that is gone", () => {
    const slots = [`${name} :`, "Branch"];
    const fields = item(name, "Branch");
    const branch = { slot: "Branch", field: { custom: "Branch" } };
    for (const field of [{ custom: "Gone" }, { custom: name, position: 1, count: 3 }]) {
      const known = [{ slot: slots[0]!, field }];
      expect(sameName(slots, fields, known)).toEqual([branch]);
    }
  });

  it("gives a field to no second slot of the page", () => {
    const slots = ["Code", `${name} :`];
    const used = [{ slot: "Code", field: { custom: name } }];
    expect(sameName(slots, item(name), used)).toEqual([]);
    // An entry for a slot the page no longer has says nothing about it.
    expect(sameName(slots.slice(1), item(name), used)).toEqual([
      { slot: slots[1], field: { custom: name } },
    ]);
  });

  it.each([
    ["the same name twice", [name, name]],
    ["names that differ by a colon", [name, `${name}：`]],
    ["names that differ by width", [name, "取引ﾊﾟｽﾜｰﾄﾞ"]],
    ["names that differ by an invisible character", [name, `${name}${zeroWidthSpace}`]],
  ])("names none of two fields with %s", (_what, names) => {
    const fields = item(...names, "Branch");
    // Another slot of the same recipe still gets its own.
    expect(sameName([`${name} :`, "Branch :"], fields)).toEqual([
      { slot: "Branch :", field: { custom: "Branch" } },
    ]);
    expect(bind([name], fields)).toEqual({ ok: false, reason: "binding-not-found" });
  });

  it("names no field for two slots of the same plain name", () => {
    const slots = [name, `${name} :`, "Branch"];
    const fields = item(name, "Branch");
    expect(sameName(slots, fields)).toEqual([{ slot: "Branch", field: { custom: "Branch" } }]);
    expect(bind(slots, fields)).toEqual({ ok: false, reason: "binding-not-found" });
  });

  it("leaves the built-in slots to the item's own fields", () => {
    const fields = item("username", "password", "totp", "PIN");
    const slots = ["username", "PIN:", "password"];
    expect(sameName(["username", "password", "totp"], fields)).toEqual([]);
    expect(sameName(slots, fields)).toEqual([{ slot: "PIN:", field: { custom: "PIN" } }]);
    const built = bind(slots, fields);
    expect(built.ok && built.binding.slots).toEqual([
      { slot: "username", field: "username" },
      { slot: "PIN:", field: { custom: "PIN" } },
      { slot: "password", field: "password" },
    ]);
  });

  it("names no built-in field, whatever name it has", () => {
    expect(sameName(["PIN"], [{ id: "login.password", name: "PIN" }])).toEqual([]);
  });

  it.each([":", "：", " * ", "---", "¥", zeroWidthSpace, "", " "])(
    "matches nothing by the name %j, which is no word",
    (blank) => {
      expect(sameName([blank], item(blank, ":", "*", name))).toEqual([]);
      expect(sameName([name], item(blank))).toEqual([]);
    },
  );

  it("passes over unnamed fields", () => {
    expect(sameName([":", name], item(null, "", name, null))).toEqual([
      { slot: name, field: { custom: name } },
    ]);
    expect(sameName(["null", "undefined"], item(null))).toEqual([]);
  });

  it.each([
    ["SSO", "SSO"],
    ["SSO :", "SSO"],
    ["sso", "ＳＳＯ"],
    ["SSO 2：", "SSO 2"],
    ["【SSO】", " sso "],
    ["SSO", "SSO:"],
    ["SSO 2", `SSO 2${zeroWidthSpace}`],
  ])("never binds the slot %j to the field %j reserved for SSO", (slot, field) => {
    const refused = { ok: false, reason: "binding-not-found" };
    expect(sameName([slot], item(field))).toEqual([]);
    expect(bind([slot], item(field))).toEqual(refused);
    const slots = [`${name} :`, slot];
    expect(bind(slots, item(name, field))).toEqual(refused);
    const saved = binding({ slots: [{ slot: "password", field: "password" }] });
    const fields = item(field);
    expect(fillLoginBinding(saved, ["password", slot], [sameName([slot], fields)], fields)).toEqual(
      { ok: false, reason: "binding-slots-mismatch" },
    );
  });

  it.each([`${name} :`, "TOTP :"])("never binds the text slot %j to a TOTP key", (slot) => {
    const field = slot.replace(" :", "");
    const seeded = (...flags: (true | undefined)[]) =>
      item(field, "Branch").map((entry, index) =>
        flags[index - 3] ? { ...entry, totpSeed: true as const } : entry,
      );
    expect(bind([slot], seeded(true))).toEqual({ ok: false, reason: "binding-not-found" });
    expect(bind(["Branch", slot], seeded(true))).toEqual({
      ok: false,
      reason: "binding-not-found",
    });
    // The same field without the flag is bound, and one flagged beside it changes nothing.
    const plain = bind([slot], seeded(undefined, true));
    expect(plain.ok && plain.binding.slots).toEqual([{ slot, field: { custom: field } }]);
  });

  it("gives way to every template before it that resolves on the item", () => {
    const slot = `${name} :`;
    const fields = item(name, "PIN");
    const guess = sameName([slot], fields);
    const known = [{ slot, field: { custom: "PIN" } }];
    const missing = [{ slot, field: { custom: "Gone" } }];
    const built = (...templates: (typeof known)[]) => {
      const answer = templateLoginBinding([slot], bank, account, [...templates, guess], fields);
      return answer.ok ? resolve(answer.binding, fields) : answer;
    };
    expect(guess).toEqual([{ slot, field: { custom: name } }]);
    expect(built(known)).toEqual({ ok: true, slots: [{ slot, fieldId: custom(1) }] });
    expect(built(missing, known)).toEqual({ ok: true, slots: [{ slot, fieldId: custom(1) }] });
    expect(built(missing)).toEqual({ ok: true, slots: [{ slot, fieldId: custom(0) }] });
    expect(built()).toEqual({ ok: true, slots: [{ slot, fieldId: custom(0) }] });
  });

  it("keeps the refusal of a template before it when it names no field", () => {
    const slot = `${name} :`;
    const fields = item("PIN");
    const missing = [{ slot, field: { custom: "Gone" } }];
    expect(
      templateLoginBinding([slot], bank, account, [missing, sameName([slot], fields)], fields),
    ).toEqual({ ok: false, slot, reason: "field-missing" });
  });
}
