import { describe, expect, it, vi } from "vitest";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { TAB } = await import("./card-fill-fixture");
const { asks, asksAccount, verifying, withBank } = await import("./card-verify-fixture");

// ADR 0035 amendment of 2026-12-26: a card verification form in a tab where no login ran, whose
// login the page itself tells (`runtime/card-account.ts`, tested in
// `runtime-tests/card-account-session.test.ts`). Synthetic pages, labels and values only.

/** As {@link verifying}, with an account that no login of the tab confirmed. */
function session(options: Parameters<typeof verifying>[0] = {}) {
  const run = verifying(options);
  const account = run.login.account.getMockImplementation()!;
  run.login.account.mockImplementation(async (...args) => {
    const found = await account(...args);
    if (!found) return undefined;
    const { loginId: _none, ...rest } = found;
    return rest;
  });
  return run;
}

describe("a card verification form in a tab without a login", () => {
  it("is filled by itself with the kept card and the bank account's digits", async () => {
    const run = session({
      links: { "login-1": "card-1" },
      state: asksAccount(),
      catalog: withBank(),
      texts: () => ["みどり銀行の口座番号下[number]桁"],
      values: { "custom.0": () => "0987-6543" },
    });
    await run.verify.fillLinkedCard(TAB);
    expect(run.got.get("top-1")).toEqual({
      ok: true,
      values: ["04/31", "123", "6543"].map((value) => ({ kind: "text", value })),
    });
    expect(run.lines.at(-1)).toMatchObject({ outcome: "filled", via: "auto", bank: "filled" });
  });

  it.each(["name", "site-default"] as const)(
    "gets the one card that the %s decides, and the choice ends once the site refuses it",
    async (by) => {
      const run = session({ pick: { itemId: "card-1", by } });
      await run.verify.fillLinkedCard(TAB);
      expect(run.got.get("top-1")).toMatchObject({ ok: true });
      expect(run.lines.at(-1)).toMatchObject({ outcome: "filled", via: "auto", by });
      await run.tell("card.fill.submitted");
      await run.load(asks({ documentId: "top-2" }));
      expect(run.lines.at(-1)).toMatchObject({ outcome: "refused", reason: "asked-again" });
      expect(run.closed).toEqual(new Set(["login-1"]));
      expect(run.filled()).toHaveLength(1);
    },
  );

  it("gets no card the AI would choose, then keeps the one the person fills", async () => {
    const run = session({ pick: { itemId: "card-1", by: "ai" } });
    await run.verify.fillLinkedCard(TAB);
    expect(run.filled()).toEqual([]);
    await expect(run.press("card-2")).resolves.toMatchObject({ ok: true, remembered: "saved" });
    expect([...run.kept]).toEqual([["login-1", "card-2"]]);
  });

  it.each<[string, string | undefined]>([
    ["shows another account", "login-2"],
    ["shows none it knows", undefined],
  ])("gets no value once the page %s while it fills", async (_name, login) => {
    const run = session({
      links: { "login-1": "card-1", "login-2": "card-1" },
      answers: {
        "top-1": async (_typed, authorize) => {
          run.tab.login = login;
          expect(await authorize()).toEqual({ ok: false });
          return { ok: false, reason: "not-authorized" };
        },
      },
    });
    await run.verify.fillLinkedCard(TAB);
    expect(run.filled()).toHaveLength(1);
    expect(run.lines.at(-1)).not.toMatchObject({ outcome: "filled" });
  });

  it("gets no value once a login ran in the tab while it fills", async () => {
    const run = session({
      links: { "login-1": "card-1" },
      answers: {
        "top-1": async (_typed, authorize) => {
          const now = (await run.login.account(TAB, ""))!;
          run.login.account.mockResolvedValue({ ...now, loginId: "attempt-later" });
          expect(await authorize()).toEqual({ ok: false });
          return { ok: false, reason: "not-authorized" };
        },
      },
    });
    await run.verify.fillLinkedCard(TAB);
    expect(run.filled()).toHaveLength(1);
  });
});
