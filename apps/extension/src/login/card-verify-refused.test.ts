import { describe, expect, it, vi } from "vitest";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { SHOP, TAB } = await import("./card-fill-fixture");
const { account, asks, PAGE, personal, verifying } = await import("./card-verify-fixture");

// ADR 0035 amendment of 2026-12-25: what the worker makes of the page after a card
// verification form was given the card's values. Synthetic pages, vault labels and card
// values only (`card-verify-fixture.ts`).

describe("a site that refuses the values", () => {
  it("removes the links when the next page asks again, and fills nothing there", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    const next = asks({ documentId: "top-2" });
    await run.load(next);
    expect(run.login.unlink).toHaveBeenCalledExactlyOnceWith(account("login-1").owner, {
      itemId: "card-1",
    });
    expect(run.kept.size).toBe(0);
    expect(run.filled()).toHaveLength(1);
    expect(run.lines.at(-1)).toMatchObject({ outcome: "refused", reason: "asked-again" });
    expect(await run.verify.hooks.section(TAB, next)).toEqual({
      login: "Login login-1",
      refused: true,
    });
    // The person's next choice stands again.
    await expect(run.press("card-1", "top-2")).resolves.toMatchObject({ remembered: "saved" });
    expect(await run.verify.hooks.section(TAB, next)).toMatchObject({ filled: true });
  });

  it("reads it across a worker restart", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    const again = verifying({
      links: { "login-1": "card-1" },
      session: run.session,
      state: asks({ documentId: "top-2" }),
    });
    await again.verify.fillLinkedCard(TAB);
    expect(again.kept.size).toBe(0);
    expect(again.sent).toEqual([]);
  });

  it("reads it when the worker stopped between the fill and the submission", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    const again = verifying({ links: { "login-1": "card-1" }, session: run.session });
    await again.tell("card.fill.submitted");
    await again.load(asks({ documentId: "top-2" }));
    expect(again.kept.size).toBe(0);
    expect(again.sent).toEqual([]);
  });

  it("forgets the card of the login it was filled for only, also one the person pressed", async () => {
    const run = verifying({ links: { "login-2": "card-1" } });
    await expect(run.press()).resolves.toMatchObject({ remembered: "saved" });
    await run.tell("card.fill.submitted");
    await run.load(asks({ documentId: "top-2" }));
    expect([...run.kept]).toEqual([["login-2", "card-1"]]);
  });

  it("forgets a card whose login was confirmed only while the person's Fill ran", async () => {
    const run = verifying({
      login: undefined,
      answers: {
        "top-1": async (_message, authorize) => {
          run.tab.login = "login-1";
          const grant = (await authorize()) as { ok: boolean };
          return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
        },
      },
    });
    await expect(run.press()).resolves.toMatchObject({ remembered: "saved" });
    await run.tell("card.fill.submitted");
    await run.load(asks({ documentId: "top-2" }));
    expect(run.kept.size).toBe(0);
    expect(run.filled()).toHaveLength(1);
  });

  it.each([
    ["on a sibling host", { page: "https://check.example.test/verify" }],
    ["on another path of the same document", { documentId: "top-1", page: `${SHOP}/verify/again` }],
    ["that the AI is not sure of", { purpose: "unclear" as const }],
  ])("reads it in a next page %s", async (_name, next) => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    await run.load(asks({ documentId: "top-2", ...next }));
    expect(run.kept.size).toBe(0);
    expect(run.filled()).toHaveLength(1);
  });

  it("reads none in the submitted page itself, judged again, or in another site's page", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    await run.verify.fillLinkedCard(TAB);
    expect(run.login.unlink).not.toHaveBeenCalled();
    await run.load(asks({ documentId: "other", page: "https://bank.example/verify" }));
    expect(run.login.unlink).not.toHaveBeenCalled();
    expect(run.kept.get("login-1")).toBe("card-1");
  });

  it("removes them at once when the document itself refuses the values", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    // Before a submission, or from another document, it says nothing.
    await run.tell("card.fill.refused");
    await run.tell("card.fill.submitted");
    await run.tell("card.fill.refused", "other");
    expect(run.login.unlink).not.toHaveBeenCalled();
    await run.tell("card.fill.refused");
    expect(run.kept.size).toBe(0);
    expect(run.lines.at(-1)).toMatchObject({ outcome: "refused", reason: "in-place" });
  });

  it("does not fill the refused card again when the removal could not be written", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    run.login.unlink.mockResolvedValue("failed");
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    await run.load(asks({ documentId: "top-2" }));
    await run.load(asks({ documentId: "top-3" }));
    expect(run.filled()).toHaveLength(1);
  });

  it("tries the removal again until it is written", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    run.login.unlink.mockResolvedValueOnce("failed");
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    await run.load(asks({ documentId: "top-2" }));
    expect(run.kept.size).toBe(0);
    expect(run.login.unlink).toHaveBeenCalledTimes(2);
  });

  it("keeps the same card once it was chosen again elsewhere", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    await run.load(asks({ documentId: "top-2" }));
    expect(run.kept.size).toBe(0);
    // In another tab, with the vault's card corrected; also after a worker restart.
    run.kept.set("login-1", "card-1");
    await run.load(asks({ documentId: "top-3" }));
    expect(run.kept.get("login-1")).toBe("card-1");
    const again = verifying({
      links: { "login-1": "card-1" },
      session: run.session,
      state: asks({ documentId: "top-4" }),
    });
    await again.verify.fillLinkedCard(TAB);
    expect(again.kept.get("login-1")).toBe("card-1");
    // This tab was refused it, so its forms stay the person's.
    expect(run.filled()).toHaveLength(1);
    expect(again.filled()).toEqual([]);
  });

  it("keeps a card chosen again elsewhere while its removal could not be written", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    run.login.unlink.mockResolvedValue("failed");
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    await run.load(asks({ documentId: "top-2" }));
    expect(run.kept.size).toBe(1);
    // The person fills the same card in another tab, which keeps it anew.
    const other = { tabId: TAB + 1, fillId: crypto.randomUUID(), card: personal };
    await run.verify.hooks.begin({ ...other, documentId: "tab-2", page: PAGE, auto: false });
    await expect(
      run.verify.hooks.remember({ ...other, state: asks(), payment: false }),
    ).resolves.toBe("saved");
    run.login.unlink.mockClear();
    await run.load(asks({ documentId: "top-3" }));
    expect(run.login.unlink).not.toHaveBeenCalled();
    expect(run.kept.get("login-1")).toBe("card-1");
  });

  it("reads nothing from the next page once the person edited a submitted value", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    await run.tell("card.fill.edited");
    await run.load(asks({ documentId: "top-2" }));
    expect(run.login.unlink).not.toHaveBeenCalled();
    expect(run.kept.get("login-1")).toBe("card-1");
    expect(run.filled()).toHaveLength(1);
  });

  it("says no more that the card is in the page once its values were taken back", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    expect(await run.verify.hooks.section(TAB, asks())).toMatchObject({ filled: true });
    // The caller logs it too.
    await expect(run.tell("card.fill.changed")).resolves.toBeUndefined();
    expect(await run.verify.hooks.section(TAB, asks())).not.toHaveProperty("filled");
  });

  it("types nothing again after Chrome gave the tab a new ID", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    await run.verify.tabReplaced(TAB + 1, TAB);
    expect(run.session.value).toMatchObject([{ tabId: TAB + 1 }]);
    run.show(asks({ documentId: "top-2" }));
    await run.verify.fillLinkedCard(TAB + 1);
    expect(run.filled()).toHaveLength(1);
    // A tab that closed takes it along.
    await run.verify.tabRemoved(TAB + 1);
    expect(run.session.value).toEqual([]);
  });

  it.each([
    ["the next document, as after a plain reload", { documentId: "top-2" }],
    ["the next path of the same document", { page: `${SHOP}/verify/again` }],
  ])("types nothing again in %s when no submission was seen", async (_name, next) => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    await run.load(asks(next));
    // It may be a reload, or a page that sent the values itself: the card stays.
    expect(run.login.unlink).not.toHaveBeenCalled();
    expect(run.kept.get("login-1")).toBe("card-1");
    expect(run.filled()).toHaveLength(1);
    expect(await run.verify.hooks.section(TAB, asks(next))).toEqual({
      login: "Login login-1",
      linked: { connectionId: "personal", itemId: "card-1" },
    });
    // Nor after a worker restart.
    const again = verifying({
      links: { "login-1": "card-1" },
      session: run.session,
      state: asks({ documentId: "top-3" }),
    });
    await again.verify.fillLinkedCard(TAB);
    expect(again.sent).toEqual([]);
  });

  it("types nothing again after the person's Fill whose submission was not seen", async () => {
    const run = verifying();
    await expect(run.press()).resolves.toMatchObject({ remembered: "saved" });
    await run.load(asks({ documentId: "top-2" }));
    expect(run.kept.get("login-1")).toBe("card-1");
    expect(run.filled()).toHaveLength(1);
  });

  it("types nothing again when the page took its values and then changed", async () => {
    const run = verifying({
      links: { "login-1": "card-1" },
      answers: {
        "top-1": async (_message, authorize) => {
          await authorize();
          return { ok: false, reason: "form-changed" };
        },
      },
    });
    await run.verify.fillLinkedCard(TAB);
    expect(run.got.get("top-1")).toMatchObject({ ok: true });
    // The page has them no more, and the popup says no other.
    expect(await run.verify.hooks.section(TAB, asks())).not.toHaveProperty("filled");
    await run.load(asks({ documentId: "top-2" }));
    expect(run.filled()).toHaveLength(1);
    expect(run.kept.get("login-1")).toBe("card-1");
  });

  it("keeps that the values are sent before the page gets them, or gives none", async () => {
    const run = verifying({
      links: { "login-1": "card-1" },
      answers: {
        "top-1": async (_message, authorize) => {
          const kept = run.session.value as object[];
          expect(kept.at(-1)).toMatchObject({ sent: [] });
          Object.defineProperty(run.session, "value", {
            get: () => kept,
            set: () => {
              throw new Error("synthetic");
            },
          });
          await authorize();
          return { ok: false, reason: "not-authorized" };
        },
      },
    });
    await run.verify.fillLinkedCard(TAB);
    expect(run.got.get("top-1")).toEqual({ ok: false });
  });

  it("forgets a refused card whose login was not known while it was filled", async () => {
    // Confirmed by the time the next page asks again.
    const known = verifying({ login: undefined, links: { "login-1": "card-1" } });
    await expect(known.press()).resolves.toMatchObject({ remembered: "no-login" });
    await known.tell("card.fill.submitted");
    known.tab.login = "login-1";
    await known.load(asks({ documentId: "top-2" }));
    expect(known.kept.size).toBe(0);
    // Confirmed only later, after a refusal in place and on another page of the site.
    const later = verifying({ login: undefined, links: { "login-1": "card-1" } });
    await later.press();
    await later.tell("card.fill.submitted");
    await later.tell("card.fill.refused");
    await later.load(asks({ documentId: "top-2", page: `${SHOP}/home`, verifies: false }));
    expect(later.kept.size).toBe(1);
    later.tab.login = "login-1";
    await later.verify.fillLinkedCard(TAB);
    expect(later.kept.size).toBe(0);
    expect(later.filled()).toHaveLength(1);
  });

  it("keeps a card accepted by a page that moved on, when a later document asks again", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    await run.verify.navigated(TAB, `${SHOP}/account`);
    await run.tell("card.fill.left");
    await run.load(asks({ documentId: "top-2" }));
    expect(run.login.unlink).not.toHaveBeenCalled();
    expect(run.kept.get("login-1")).toBe("card-1");
    expect(run.filled()).toHaveLength(1);
  });

  type Run = ReturnType<typeof verifying>;
  it.each([
    [
      "the page's script replaced its path",
      (run: Run) => run.verify.navigated(TAB, `${SHOP}/verify/sending`),
    ],
    [
      "the form's own query and fragment changed",
      async (run: Run) => {
        await run.verify.navigated(TAB, `${PAGE}?step=2`);
        await run.verify.navigated(TAB, `${PAGE}?step=2#top`);
      },
    ],
    [
      "a redirect passed through a page that never announced itself",
      async (run: Run) => {
        await run.verify.navigated(TAB, `${SHOP}/processing`);
        await run.verify.navigated(TAB, `${SHOP}/processing?done=1`);
      },
    ],
    [
      "the submitted document announced itself once more",
      (run: Run) => run.verify.documentShown(TAB, "top-1"),
    ],
  ])(
    "reads the next document that asks again as a refusal, also once %s",
    async (_name, before) => {
      const run = verifying({ links: { "login-1": "card-1" } });
      await run.verify.fillLinkedCard(TAB);
      await run.tell("card.fill.submitted");
      await before(run);
      await run.load(asks({ documentId: "top-2" }));
      expect(run.kept.size).toBe(0);
      expect(run.filled()).toHaveLength(1);
    },
  );

  it.each([
    ["a page that processes the request", "/processing"],
    ["an error page whose link leads back to the form", "/error"],
    ["the account's own page", "/home"],
  ])("leaves the form to the person when it comes back after %s", async (_name, path) => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    await run.visit("between", `${SHOP}${path}`);
    const back = asks({ documentId: "top-2" });
    await run.load(back);
    // Not clearly a refusal: the card stays, and nothing goes in by itself.
    expect(run.login.unlink).not.toHaveBeenCalled();
    expect(run.kept.get("login-1")).toBe("card-1");
    expect(run.filled()).toHaveLength(1);
    expect(await run.verify.hooks.section(TAB, back)).toEqual({
      login: "Login login-1",
      linked: { connectionId: "personal", itemId: "card-1" },
    });
    // Nor in any later document of the tab, also after a worker restart.
    await run.load(asks({ documentId: "top-3" }));
    const again = verifying({
      links: { "login-1": "card-1" },
      session: run.session,
      state: asks({ documentId: "top-4" }),
    });
    await again.verify.fillLinkedCard(TAB);
    expect(run.filled()).toHaveLength(1);
    expect(again.sent).toEqual([]);
    // The person's own Fill still goes in, and opens the tab to no other automatic one.
    await expect(again.press("card-1", "top-4")).resolves.toMatchObject({ remembered: "saved" });
    await again.load(asks({ documentId: "top-5" }));
    expect(again.filled().map((entry) => entry.documentId)).toEqual(["top-4"]);
  });

  it("leaves a form that comes back in the same document after another path to the person", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    await run.verify.navigated(TAB, `${SHOP}/processing`);
    await run.load(asks({ documentId: "top-1", page: `${SHOP}/verify/again` }));
    expect(run.login.unlink).not.toHaveBeenCalled();
    expect(run.filled()).toHaveLength(1);
    // Back on the form's own path, the section no longer calls it filled.
    await run.load(asks());
    expect(await run.verify.hooks.section(TAB, asks())).not.toHaveProperty("filled");
    expect(run.filled()).toHaveLength(1);
  });

  it("still fills another login's card after a submission in the tab", async () => {
    const run = verifying({ links: { "login-1": "card-1", "login-2": "card-2" } });
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.submitted");
    await run.visit("between", `${SHOP}/home`);
    run.tab.login = "login-2";
    await run.load(asks({ documentId: "top-2" }));
    expect(run.filled()).toHaveLength(2);
    // The first login's submission is not forgotten by that fill.
    run.tab.login = "login-1";
    await run.load(asks({ documentId: "top-3" }));
    expect(run.filled()).toHaveLength(2);
    expect([...run.kept]).toHaveLength(2);
  });

  it("keeps the card chosen before when the person's other card cannot be kept", async () => {
    const run = verifying({ links: { "login-1": "card-1" }, state: asks({ purpose: "unclear" }) });
    await expect(run.press("card-2")).resolves.toMatchObject({ remembered: "payment-page" });
    expect(run.kept.get("login-1")).toBe("card-1");
    await run.tell("card.fill.submitted");
    await run.load(asks({ documentId: "top-2" }));
    // The refused card is the other one.
    expect(run.kept.get("login-1")).toBe("card-1");
    expect(run.filled()).toHaveLength(1);
  });
});
