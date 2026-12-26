import {
  createDefaultSettings,
  type LocalSettings,
  type VaultCatalog,
  type VaultItemMetadata,
} from "@pateat/contracts";
import { describe, expect, it, vi } from "vitest";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { accountDigitsSource, createAccountDigits } = await import("./card-account-digits");
const { connectionPolicy } = await import("../connections/__fixtures__/policy");
const { SHOP, TAB } = await import("./card-fill-fixture");
const { account, asks, asksAccount } = await import("./card-verify-fixture");

// ADR 0035 amendment of 2026-12-25: which vault item gives the last four digits of the bank
// account a card is paid from. Synthetic items; every number is made up.

const TEXTS = ["お支払い口座の口座番号下[number]桁", "みどり銀行の口座番号の下[number]桁"];
const SYMBOL_TEXTS = [TEXTS[0]!, "みどり銀行口座の記号番号の下[number]桁"];

const field = (
  name: string | null,
  more: Partial<VaultItemMetadata["fields"][number]> = {},
): VaultItemMetadata["fields"][number] => ({
  id: "custom.0",
  label: name ?? "Field",
  name,
  kind: "hidden",
  ...more,
});
const bank = (more: Partial<VaultItemMetadata> = {}): VaultItemMetadata => ({
  id: "bank",
  label: "みどり銀行",
  allowedOrigins: ["https://bank.example"],
  groupIds: [],
  fields: [
    { id: "login.password", label: "Password", name: null, kind: "hidden" },
    field("口座番号"),
  ],
  ...more,
});
const vault = (
  items: VaultItemMetadata[],
  more: Partial<VaultCatalog["connections"][number]> = {},
): VaultCatalog => ({
  connections: [
    {
      id: "personal",
      label: "Synthetic vault",
      provider: "dummy",
      server: "cloud-us",
      userId: "synthetic-account",
      snapshotId: "00000000-0000-4000-8000-000000000001",
      groups: [],
      items,
      ...more,
    },
  ],
});

describe("the vault field that gives the digits", () => {
  const source = (
    items: VaultItemMetadata[],
    options: {
      settings?: Partial<LocalSettings>;
      connection?: Partial<VaultCatalog["connections"][number]>;
      texts?: string[];
      connectionId?: string;
    } = {},
  ) => {
    const catalog = vault(items, options.connection);
    return accountDigitsSource(
      { ...createDefaultSettings(catalog), ...options.settings },
      catalog,
      options.connectionId ?? "personal",
      options.texts ?? TEXTS,
    );
  };
  const other = bank({ id: "other", label: "あおぞら信用金庫" });

  it("is the one account number of the one item the text names", () => {
    expect(source([other, bank()])).toEqual({
      connectionId: "personal",
      itemId: "bank",
      fieldId: "custom.0",
      label: "みどり銀行",
    });
    // Text and hidden fields alike, beside fields of other names.
    const fields = [
      field("暗証番号", { id: "custom.0" }),
      field("番号（みどり記号番号）", { id: "custom.1", kind: "text" }),
      field("記号", { id: "custom.2" }),
    ];
    expect(source([bank({ fields })], { texts: SYMBOL_TEXTS })).toMatchObject({
      fieldId: "custom.1",
    });
  });

  it("is the account number of the kind the text asks for, of an item with both", () => {
    // The fields of an item that holds a branch, its 口座番号 and the passbook's two numbers.
    const fields = [
      field("支店", { id: "custom.0", kind: "text" }),
      field("口座番号", { id: "custom.1", kind: "text" }),
      field("記号", { id: "custom.2" }),
      field("番号（みどり記号番号）", { id: "custom.3" }),
      field("口座", { id: "custom.4", kind: "text" }),
    ];
    expect(source([bank({ fields })], { texts: SYMBOL_TEXTS })).toMatchObject({
      fieldId: "custom.3",
    });
    expect(source([bank({ fields })])).toMatchObject({ fieldId: "custom.1" });
    // Where the text leaves open which one it means, neither is taken.
    const unclear = [TEXTS[0]!, "みどり銀行の記号番号を変換した口座番号の下[number]桁"];
    expect(source([bank({ fields })], { texts: unclear })).toBe("several-fields");
    // The other kind alone ends in other digits.
    expect(source([bank()], { texts: SYMBOL_TEXTS })).toBe("no-field");
    expect(source([bank({ fields: [fields[3]!] })])).toBe("no-field");
  });

  it.each([
    ["another account than any in the vault", "no-login", [bank()], { connectionId: "work" }],
    ["a locked vault", "locked", [bank()], { connection: { state: "locked" } }],
    ["an unavailable vault", "locked", [bank()], { connection: { state: "unavailable" } }],
    ["no item of that name", "no-item", [other], {}],
    ["a text that names no bank", "no-item", [bank()], { texts: ["口座番号下[number]桁"] }],
    ["two items of that name", "several-items", [bank(), bank({ id: "second" })], {}],
    [
      "a second one in the trash",
      "several-items",
      [bank(), bank({ id: "second", inactive: true })],
      {},
    ],
    [
      "a second one with a re-prompt",
      "several-items",
      [bank(), bank({ id: "second", reprompt: true })],
      {},
    ],
    [
      "a second one that waits for a review",
      "several-items",
      [bank(), bank({ id: "second" })],
      { connection: { quarantinedItemIds: ["second"] } },
    ],
    ["the one in the trash", "not-usable", [bank({ inactive: true })], {}],
    [
      "the one that waits for a review",
      "not-usable",
      [bank()],
      { connection: { quarantinedItemIds: ["bank"] } },
    ],
    [
      "a vault whose settings are not synced yet",
      "not-usable",
      [bank()],
      { settings: { accountPolicies: [] } },
    ],
    ["the one with a re-prompt", "reprompt", [bank({ reprompt: true })], {}],
    ["no account number", "no-field", [bank({ fields: [field("暗証番号")] })], {}],
    ["no field at all", "not-usable", [bank({ fields: [] })], {}],
    [
      "a built-in field of that name",
      "no-field",
      [bank({ fields: [field("口座番号", { id: "login.username" })] })],
      {},
    ],
    [
      "a checkbox of that name",
      "no-field",
      [bank({ fields: [field("口座番号", { kind: "boolean" as never })] })],
      {},
    ],
    [
      "two account numbers",
      "several-fields",
      [bank({ fields: [field("口座番号"), field("普通口座番号", { id: "custom.1" })] })],
      {},
    ],
    [
      "a field that holds a one-time code's key",
      "no-value",
      [bank({ fields: [field("口座番号", { totpSeed: true })] })],
      {},
    ],
  ] as [string, string, VaultItemMetadata[], Parameters<typeof source>[1]][])(
    "is none with %s",
    (_name, miss, items, options) => {
      expect(source(items, options)).toBe(miss);
    },
  );
});

describe("the vault field that gives the digits, by the item policy (ADR 0023)", () => {
  type Change = Parameters<typeof connectionPolicy>[1];
  const reviewed = {
    evidence: `dummy-v1:sha256:${"0".repeat(64)}`,
    revisionDate: "2026-12-01T00:00:00Z",
  };
  const two = [
    field("口座番号"),
    field("普通口座番号", { id: "custom.1" }),
    field("備考", { id: "custom.2" }),
  ];
  const source = (change: Change, items = [bank(reviewed)]) => {
    const catalog = vault(items);
    return accountDigitsSource(
      { ...createDefaultSettings(catalog), ...connectionPolicy(catalog.connections[0]!, change) },
      catalog,
      "personal",
      TEXTS,
    );
  };

  it.each([
    ["the vault account is off", { enabled: false }],
    ["the item is excluded", { excludedItemIds: ["bank"] }],
    ["the item is not selected", { selectedItemIds: [] }],
    ["the field is excluded", { excludedFields: [{ itemId: "bank", fieldId: "custom.0" }] }],
  ] as [string, Change][])("is none when %s", (_name, change) => {
    expect(source(change)).toBe("not-usable");
  });

  it("is given by a selected item, and by one whose other fields are excluded", () => {
    expect(source({ selectedItemIds: ["bank"] })).toMatchObject({ itemId: "bank" });
    const others = [bank({ ...reviewed, fields: [two[0]!, two[2]!] })];
    const note = { excludedFields: [{ itemId: "bank", fieldId: "custom.2" }] };
    expect(source(note, others)).toMatchObject({ fieldId: "custom.0" });
  });

  it("counts an excluded item or field as one the page may mean", () => {
    const items = [bank(reviewed), bank({ ...reviewed, id: "second" })];
    expect(source({ excludedItemIds: ["second"] }, items)).toBe("several-items");
    const fields = { excludedFields: [{ itemId: "bank", fieldId: "custom.1" }] };
    expect(source(fields, [bank({ ...reviewed, fields: two })])).toBe("several-fields");
  });
});

describe("the digits of a tab's card verification form", () => {
  function finding(
    options: {
      texts?: unknown;
      labels?: string[];
      login?: boolean | "throws";
      value?: () => string | undefined;
    } = {},
  ) {
    const catalog = vault([bank()]);
    const page = {
      labels: options.labels ?? ["お支払い口座の口座番号下4桁"],
      texts: "texts" in options ? options.texts : TEXTS,
    };
    const signedIn = { value: options.login ?? true };
    const fields = vi.fn(async () => (options.value ? options.value() : "0123-4567"));
    const send = vi.fn(async () => {
      if (page.texts instanceof Error) throw page.texts;
      return { ok: true, ...page };
    });
    const find = createAccountDigits({
      login: {
        account: async () => {
          if (signedIn.value === "throws") throw new Error("Synthetic");
          return signedIn.value ? account("login-1") : undefined;
        },
      },
      fields: fields as never,
      send,
    });
    return {
      find: (state = asksAccount()) =>
        find(TAB, state, { settings: createDefaultSettings(catalog), catalog }),
      vault: { settings: createDefaultSettings(catalog), catalog },
      page,
      signedIn,
      fields,
      send,
    };
  }

  it("asks the page for the input's own texts and reads the item's one field", async () => {
    const run = finding();
    const digits = await run.find();
    expect(digits?.source).toMatchObject({ itemId: "bank", fieldId: "custom.0" });
    expect(run.send).toHaveBeenCalledExactlyOnceWith(
      { tabId: TAB, frameId: 0, documentId: "top-1" },
      { version: 1, type: "card.account", target: { by: "id", value: "bank" } },
    );
    // Nothing is read before the fill asks for it, and then the last four digits only.
    expect(run.fields).not.toHaveBeenCalled();
    const scope = { detail: true as const, page: () => undefined };
    expect(await digits!.read(scope)).toEqual({
      connectionId: "personal",
      itemId: "bank",
      label: "みどり銀行",
      last4: "4567",
    });
    expect(run.fields).toHaveBeenCalledExactlyOnceWith(
      {
        account: { origin: SHOP, connectionId: "personal", itemId: "bank" },
        connection: run.vault.catalog.connections[0],
        fieldId: "custom.0",
      },
      scope,
    );
  });

  it("asks nothing of a page that does not ask for them as a check", async () => {
    const run = finding();
    for (const state of [
      asks(),
      asksAccount({ verifies: false }),
      asksAccount({ purpose: "payment" }),
      asksAccount({ purpose: "unclear" }),
      asksAccount({ documents: [] }),
    ])
      // oxlint-disable-next-line no-await-in-loop -- one page after another
      expect(await run.find(state)).toBeUndefined();
    expect(run.send).not.toHaveBeenCalled();
  });

  it.each([
    ["no login is known", { login: false }, "no-login"],
    ["the login cannot be read", { login: "throws" }, "no-login"],
    ["the page does not answer", { texts: new Error("gone") }, "no-text"],
    ["the page answers something else", { texts: undefined }, "no-text"],
    ["the input is not found once", { texts: [] }, "no-text"],
    ["the label asks for the end of another number", { labels: ["会員番号下4桁"] }, "other-number"],
    ["the text names no account", { texts: ["みどり銀行"] }, "other-number"],
    ["the text names no item", { texts: ["口座番号下4桁"] }, "no-item"],
  ] as [string, Parameters<typeof finding>[0], string][])(
    "gives none when %s",
    async (_name, options, miss) => {
      const run = finding(options);
      const digits = await run.find();
      expect(digits).toMatchObject({ miss });
      expect(digits).not.toHaveProperty("source");
      expect(await digits!.read()).toBeUndefined();
      // It names no value, so nothing it was found by can go out of date.
      expect(await digits!.current(run.vault)).toBe(true);
      expect(run.fields).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["cannot be read", () => Promise.reject(new Error("Synthetic")) as never],
    ["is gone", () => undefined],
    ["has no fifth digit", () => "4567"],
    ["holds more than digits", () => "11960 番号 12345671"],
  ])("gives none when the field %s", async (_name, value) => {
    const digits = await finding({ value }).find();
    expect(digits!.miss).toBe("no-value");
    expect(await digits!.read()).toBeUndefined();
  });

  it("is current while the page, the login and the vault name the same item", async () => {
    const run = finding();
    const digits = (await run.find())!;
    expect(await digits.current(run.vault)).toBe(true);
    // The page names another bank, or none.
    run.page.texts = ["あおぞら信用金庫の口座番号"];
    expect(await digits.current(run.vault)).toBe(false);
    run.page.texts = TEXTS;
    // Its label asks for another number now.
    run.page.labels = ["カード番号下4桁"];
    expect(await digits.current(run.vault)).toBe(false);
    run.page.labels = [];
    run.signedIn.value = false;
    expect(await digits.current(run.vault)).toBe(false);
    run.signedIn.value = true;
    const now = (catalog: VaultCatalog) => digits.current({ ...run.vault, catalog });
    expect(await now(vault([bank(), bank({ id: "second" })]))).toBe(false);
    // Another synced snapshot may hold another number.
    expect(await now(vault([bank()], { snapshotId: "00000000-0000-4000-8000-000000000002" }))).toBe(
      false,
    );
    expect(await now({ connections: [] })).toBe(false);
    expect(await digits.current(run.vault)).toBe(true);
  });
});
