import { describe, expect, it, vi } from "vitest";
import { withoutRandomIds } from "./random-ids-fixture";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { detail, state, TAB } = await import("./card-fill-fixture");
const { documentValues } = await import("./card-deliver");
const { asksAccount, PAGE, twoCards, verifying, withBank } = await import("./card-verify-fixture");

// ADR 0035 amendment of 2026-12-25: the last four digits of the bank account a card is paid
// from, filled with the card's expiry date and security code. Synthetic pages, vault labels
// and values only; which item gives them is in `card-account-digits.test.ts`.

const TEXTS = ["みどり銀行の口座番号下[number]桁"];
const NUMBER = "0987-6543";
const cardInputs = [
  { field: "card-expiry", format: "mm/yy", target: { by: "id", value: "exp" } },
  { field: "card-code", target: { by: "id", value: "cvc" } },
];
const cardValues = [
  { kind: "text", value: "04/31" },
  { kind: "text", value: "123" },
];
const running = (options: Parameters<typeof verifying>[0] = {}) =>
  verifying({
    state: asksAccount(),
    catalog: withBank(),
    texts: () => TEXTS,
    values: { "custom.0": () => NUMBER },
    ...options,
  });
const kept = { links: { "login-1": "card-1" } };

describe("the paying bank account's last four digits on a card verification form", () => {
  it("go in by themselves with the kept card, and no other digit leaves the worker", async () => {
    const run = running(kept);
    await run.verify.fillLinkedCard(TAB);
    expect(run.asked).toEqual([
      [...cardInputs, { field: "account-last-4", target: { by: "id", value: "bank" } }],
    ]);
    expect(run.got.get("top-1")).toEqual({
      ok: true,
      values: [...cardValues, { kind: "text", value: "6543" }],
    });
    expect(run.lines.at(-1)).toMatchObject({ outcome: "filled", via: "auto", bank: "filled" });
    // Neither the log nor what is kept of the fill holds a digit or the item's name.
    expect(JSON.stringify(run.lines)).not.toMatch(/0987|6543|みどり|bank-1|custom/u);
    expect(withoutRandomIds(run.session.value)).not.toMatch(/0987|6543|みどり|custom/u);
    expect(withoutRandomIds([...run.got.values(), run.asked, run.sent])).not.toMatch(/0987/u);
    expect(await run.verify.hooks.section(TAB, asksAccount())).toEqual({
      login: "Login login-1",
      linked: { connectionId: "personal", itemId: "card-1" },
      filled: true,
      account: { connectionId: "personal", itemId: "bank-1" },
    });
    // The card alone was used, and only the card is kept for the login.
    expect(run.notes.map(([, itemId]) => itemId)).toEqual(["card-1"]);
    expect([...run.kept]).toEqual([["login-1", "card-1"]]);
  });

  it("go in with a card chosen by its name, and the popup names both", async () => {
    const run = running({ pick: { itemId: "card-1", by: "name" } });
    await run.verify.fillLinkedCard(TAB);
    expect(run.got.get("top-1")).toEqual({
      ok: true,
      values: [...cardValues, { kind: "text", value: "6543" }],
    });
    expect(run.lines.at(-1)).toMatchObject({ outcome: "filled", by: "name", bank: "filled" });
    expect(await run.verify.hooks.section(TAB, asksAccount())).toMatchObject({
      linked: { itemId: "card-1" },
      picked: "name",
      filled: true,
      account: { connectionId: "personal", itemId: "bank-1" },
    });
  });

  it("go in at the person's press, which names the item they came from", async () => {
    const run = running();
    await expect(run.press("card-2")).resolves.toEqual({
      ok: true,
      remembered: "saved",
      account: { item: "みどり銀行" },
      filled: [
        { host: "shop.example.test", details: ["card-expiry", "card-code", "account-last-4"] },
      ],
    });
    expect(run.login.link).toHaveBeenCalledOnce();
    expect(run.askMasterPassword).not.toHaveBeenCalled();
  });

  const reprompted = withBank();
  reprompted.connections[0]!.items.at(-1)!.reprompt = true;
  it.each([
    ["no item has the bank's name", { catalog: twoCards() }, "no-item"],
    ["the bank's item asks for the master password", { catalog: reprompted }, "reprompt"],
    ["the page's text names no bank", { texts: () => ["口座番号下[number]桁"] }, "no-item"],
    ["the page does not say its text", { texts: () => undefined }, "no-text"],
    ["the field holds no account number", { values: { "custom.0": () => "6543" } }, "no-value"],
    [
      "the field cannot be read",
      {
        values: {
          "custom.0": () => {
            throw new Error("Synthetic");
          },
        },
      },
      "no-value",
    ],
  ] as [string, Parameters<typeof verifying>[0], string][])(
    "are left to the person when %s, and the other two still go in",
    async (_name, options, bank) => {
      const auto = running({ ...kept, ...options });
      await auto.verify.fillLinkedCard(TAB);
      expect(auto.asked).toEqual([cardInputs]);
      expect(auto.got.get("top-1")).toEqual({ ok: true, values: cardValues });
      expect(auto.lines.at(-1)).toMatchObject({ outcome: "filled", bank });
      const section = await auto.verify.hooks.section(TAB, asksAccount());
      expect(section).toMatchObject({ filled: true });
      expect(section).not.toHaveProperty("account");
      const pressed = running(options);
      await expect(pressed.press()).resolves.toMatchObject({
        ok: true,
        account: {},
        filled: [{ details: ["card-expiry", "card-code"] }],
      });
    },
  );

  it("are left to the person when no login of the tab is known", async () => {
    const run = running({ login: undefined });
    await expect(run.press()).resolves.toMatchObject({
      ok: true,
      remembered: "no-login",
      account: {},
    });
    expect(run.asked).toEqual([cardInputs]);
    expect(run.lines.at(-1)).toMatchObject({ bank: "no-login" });
  });

  it("are never read or filled where the AI did not call the page a check", async () => {
    const run = running({ state: asksAccount({ purpose: "unclear" }) });
    const answer = await run.press();
    expect(answer).not.toHaveProperty("account");
    expect(run.reads).not.toContain("custom.0");
    expect(run.sent.map(({ type }) => type)).not.toContain("card.account");
    expect(run.asked.flat().map((input) => input.field)).not.toContain("account-last-4");
    expect(run.lines.at(-1)).not.toHaveProperty("bank");
  });

  it("give no document any value when the page names another bank meanwhile", async () => {
    let texts = TEXTS;
    const run = running({
      ...kept,
      texts: () => texts,
      answers: {
        "top-1": async (_message, authorize) => {
          texts = ["あおぞら信用金庫の口座番号下[number]桁"];
          const grant = (await authorize()) as { ok: boolean };
          return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
        },
      },
    });
    await run.verify.fillLinkedCard(TAB);
    expect(run.got.get("top-1")).toEqual({ ok: false });
    expect(run.lines.some((line) => line.outcome === "filled")).toBe(false);
  });

  it("are not asked for or logged by a form without them", async () => {
    const run = running({ ...kept, state: state({ top: { documentId: "top-1", page: PAGE } }) });
    await expect(run.press()).resolves.not.toHaveProperty("account");
    expect(run.sent.map(({ type }) => type)).not.toContain("card.account");
    expect(run.lines.every((line) => !("bank" in line))).toBe(true);
  });

  it("make a value only out of the digits the worker read", () => {
    const inputs = [detail("bank", "account-last-4")].map(({ field, target }) => ({
      field,
      target,
    }));
    expect(documentValues(inputs, [4], { "account.last4": "6543" })).toEqual([
      { kind: "text", value: "6543" },
    ]);
    // Never the card's own.
    expect(documentValues(inputs, [4], { "card.number": "4111 1111 1111 1111" })).toEqual([null]);
  });
});
