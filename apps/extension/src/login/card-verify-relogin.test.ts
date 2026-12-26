import { describe, expect, it, vi } from "vitest";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { SHOP, TAB } = await import("./card-fill-fixture");
const { asks, done, verifying } = await import("./card-verify-fixture");

// ADR 0035 amendment of 2026-12-26, "a card that is sure": a card verification form that a tab
// shows again after a new login there. Synthetic pages, labels and values only.

/** As {@link verifying}, whose tab logs in anew as `login.id` says; none where it is undefined. */
function tabWithLogins(options: Parameters<typeof verifying>[0] = {}, first?: string) {
  const run = verifying(options);
  const login = { id: first };
  const account = run.login.account.getMockImplementation()!;
  run.login.account.mockImplementation(async (...args) => {
    const found = await account(...args);
    if (!found) return undefined;
    const { loginId: _fixed, ...rest } = found;
    return login.id === undefined ? rest : { ...rest, loginId: login.id };
  });
  /** The site's other pages, as its sign-out and login, then the form in a new document. */
  const again = async (documentId: string) => {
    await run.visit(`${documentId}-login`, `${SHOP}/login`);
    await run.load(asks({ documentId }));
  };
  return { ...run, current: login, again };
}

const kept = { links: { "login-1": "card-1" } };
const got = (run: ReturnType<typeof verifying>) => run.filled().map(({ documentId }) => documentId);

describe("a form the tab shows again", () => {
  it("is filled once more after a new login of the same item, and only then", async () => {
    const run = tabWithLogins(kept, "first");
    await run.verify.fillLinkedCard(TAB);
    await run.again("top-2");
    expect(got(run)).toEqual(["top-1"]);
    run.current.id = "second";
    await run.again("top-3");
    expect(got(run)).toEqual(["top-1", "top-3"]);
    await run.again("top-4");
    expect(got(run)).toEqual(["top-1", "top-3"]);
    // The page alone telling whose it is says nothing of a login since.
    run.current.id = undefined;
    await run.again("top-5");
    expect(got(run)).toEqual(["top-1", "top-3"]);
  });

  it("is filled once for each of two logins that the tab goes back and forth between", async () => {
    const run = tabWithLogins(kept, "first");
    await run.verify.fillLinkedCard(TAB);
    // As two hosts of the site have, each with a login of its own of the one item.
    for (const [documentId, login] of [
      ["top-2", "second"],
      ["top-3", "first"],
      ["top-4", "second"],
    ] as const) {
      run.current.id = login;
      // oxlint-disable-next-line no-await-in-loop -- one page after another
      await run.again(documentId);
    }
    expect(got(run)).toEqual(["top-1", "top-2"]);
  });

  it("is filled with the card of the person's Fill after a new login", async () => {
    const run = tabWithLogins({}, "first");
    await expect(run.press("card-2")).resolves.toMatchObject({ ok: true, remembered: "saved" });
    await run.again("top-2");
    expect(got(run)).toEqual(["top-1"]);
    run.current.id = "second";
    await run.again("top-3");
    expect(run.notes.map(([, itemId]) => itemId)).toEqual(["card-2", "card-2"]);
  });

  it("is filled after a login where only the page told whose it was before", async () => {
    const run = tabWithLogins(kept);
    await run.verify.fillLinkedCard(TAB);
    run.current.id = "first";
    await run.again("top-2");
    expect(got(run)).toEqual(["top-1", "top-2"]);
  });

  it("is left to the person when no login was known for the values given before", async () => {
    const run = tabWithLogins({ ...kept, login: undefined }, "first");
    await expect(run.press("card-1")).resolves.toMatchObject({ ok: true, remembered: "no-login" });
    run.tab.login = "login-1";
    run.current.id = "second";
    await run.again("top-2");
    expect(got(run)).toEqual(["top-1"]);
  });

  it("keeps the person's card where the sign-in document itself shows the form again", async () => {
    const run = tabWithLogins(kept, "first");
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    // Judged before the new login is confirmed, then after it.
    run.tab.login = undefined;
    await run.load(asks({ documentId: "top-2" }));
    expect(got(run)).toEqual(["top-1"]);
    run.tab.login = "login-1";
    run.current.id = "second";
    await run.verify.fillLinkedCard(TAB);
    expect(got(run)).toEqual(["top-1", "top-2"]);
    expect([...run.kept]).toEqual([["login-1", "card-1"]]);
    // The next document of the same login refuses it as before.
    await run.tell("card.fill.submitted", "top-2");
    await run.load(asks({ documentId: "top-3" }));
    expect(run.lines.at(-1)).toMatchObject({ outcome: "refused", reason: "asked-again" });
    expect(run.kept.size).toBe(0);
  });

  it("refuses the person's card once the login it was sent for is known again", async () => {
    const run = tabWithLogins(kept, "first");
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    run.tab.login = undefined;
    await run.load(asks({ documentId: "top-2" }));
    expect(run.kept.size).toBe(1);
    run.tab.login = "login-1";
    await run.verify.fillLinkedCard(TAB);
    expect(run.lines.at(-1)).toMatchObject({ outcome: "refused", reason: "asked-again" });
    expect(run.kept.size).toBe(0);
  });

  it("does not refuse the person's card after its submission and a new login", async () => {
    const run = tabWithLogins(kept, "first");
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    await run.tell("card.fill.left");
    run.current.id = "second";
    await run.again("top-2");
    expect(got(run)).toEqual(["top-1", "top-2"]);
    expect([...run.kept]).toEqual([["login-1", "card-1"]]);
  });
});

describe("a card chosen without the person, submitted, and the form after a new login", () => {
  it.each(["name", "site-default"] as const)("goes in again when the %s decides it", async (by) => {
    const run = tabWithLogins({ pick: { itemId: "card-1", by } }, "first");
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    run.current.id = "second";
    await run.again("top-2");
    expect(run.lines.map(({ outcome }) => outcome)).not.toContain("refused");
    expect(got(run)).toEqual(["top-1", "top-2"]);
    // Without another login since, the form that comes back refuses it as before.
    await run.tell("card.fill.submitted", "top-2");
    await run.again("top-3");
    expect(run.lines.at(-1)).toMatchObject({ outcome: "refused", reason: "asked-again" });
    expect(got(run)).toEqual(["top-1", "top-2"]);
  });

  it.each(["none", "no confirmed one"])(
    "goes in again when the form was judged while the tab had %s of the new login",
    async (known) => {
      const run = tabWithLogins({ pick: { itemId: "card-1", by: "name" } }, "first");
      await run.verify.fillLinkedCard(TAB);
      await run.tell("card.fill.submitted");
      run.current.id = undefined;
      if (known === "none") run.tab.login = undefined;
      await run.again("top-2");
      expect(got(run)).toEqual(["top-1"]);
      run.tab.login = "login-1";
      run.current.id = "second";
      await run.verify.fillLinkedCard(TAB);
      expect(run.lines.map(({ outcome }) => outcome)).not.toContain("refused");
      expect(run.closed.size).toBe(0);
      expect(got(run)).toEqual(["top-1", "top-2"]);
    },
  );

  it("is not kept once the form came back, though the login was not known then", async () => {
    const run = tabWithLogins({ pick: { itemId: "card-1", by: "name" } }, "first");
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    run.tab.login = undefined;
    await run.again("top-2");
    // The person fills the form by hand, and the site takes that.
    run.tab.login = "login-1";
    await run.load(done("top-3", `${SHOP}/home`));
    expect(run.kept.size).toBe(0);
    await run.load(asks({ documentId: "top-4" }));
    expect(run.lines.at(-1)).toMatchObject({ outcome: "refused", reason: "asked-again" });
  });

  it("is not refused by the form of an earlier login on another host of the site", async () => {
    const run = tabWithLogins({ pick: { itemId: "card-1", by: "name" } }, "first");
    await run.verify.fillLinkedCard(TAB);
    run.current.id = "second";
    await run.again("top-2");
    await run.tell("card.fill.submitted", "top-2");
    run.current.id = "first";
    await run.again("top-3");
    expect(run.lines.map(({ outcome }) => outcome)).not.toContain("refused");
    expect(got(run)).toEqual(["top-1", "top-2"]);
  });

  it("is refused when the AI chose it", async () => {
    const run = tabWithLogins({ pick: { itemId: "card-1", by: "ai" } }, "first");
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    run.current.id = "second";
    await run.again("top-2");
    expect(run.lines.at(-1)).toMatchObject({ outcome: "refused", reason: "asked-again" });
    expect(got(run)).toEqual(["top-1"]);
  });
});
