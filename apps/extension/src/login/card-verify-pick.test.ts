import { describe, expect, it, vi } from "vitest";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { SHOP, TAB } = await import("./card-fill-fixture");
const { account, asks, device, done, DONE, PAGE, verifying } =
  await import("./card-verify-fixture");

// ADR 0035, second card amendment of 2026-12-25: a card verification form filled with a
// card the person never chose, kept as the login's once the site took its values. What
// chooses it is in `card-pick.test.ts`. Synthetic pages, labels and values only.

const byName = { itemId: "card-1", by: "name" as const };
const byAi = { itemId: "card-1", by: "ai" as const };
const owner = account("login-1").owner;
/** A document's answer to `card.ask`, whether it shows a card hint. */
const answers = (
  run: ReturnType<typeof verifying>,
  { documentId = "top-2", hint = false, asked = true, url = DONE, frameId = 0 } = {},
) =>
  run.verify.handle(
    { version: 1, type: "card.page", hint, ...(asked ? { asked: true } : {}) },
    { tab: { id: TAB, url } as never, frameId, documentId },
  );
/** Filled with a card chosen by its name, and submitted by the person. */
async function submitted(options: Parameters<typeof verifying>[0] = {}) {
  const run = verifying({ pick: byName, ...options });
  await run.verify.fillLinkedCard(TAB);
  expect(run.filled()).toHaveLength(1);
  await run.tell("card.fill.submitted");
  return run;
}
const settled = (run: ReturnType<typeof verifying>) => run.verify.fillLinkedCard(TAB);

describe("a card verification form filled with a card the person never chose", () => {
  it.each(["site-default", "name", "ai"] as const)(
    "is told in the popup as chosen by %s, and keeps nothing before the site took it",
    async (by) => {
      const run = verifying({ pick: { itemId: "card-2", by } });
      await run.verify.fillLinkedCard(TAB);
      expect(run.notes.map(([, itemId]) => itemId)).toEqual(["card-2"]);
      expect(run.lines.at(-1)).toMatchObject({ outcome: "filled", via: "auto", by });
      expect(await run.verify.hooks.section(TAB, asks())).toEqual({
        login: "Login login-1",
        linked: { connectionId: "personal", itemId: "card-2" },
        filled: true,
        picked: by,
      });
      expect(run.login.link).not.toHaveBeenCalled();
      expect(JSON.stringify(run.lines)).not.toMatch(/card-2|login-1|Amex/u);
    },
  );

  it("shows no such card for another login of the tab, nor once its values were taken back", async () => {
    const run = verifying({ pick: byName });
    await run.verify.fillLinkedCard(TAB);
    run.tab.login = "login-2";
    expect(await run.verify.hooks.section(TAB, asks())).toEqual({ login: "Login login-2" });
    run.tab.login = undefined;
    expect(await run.verify.hooks.section(TAB, asks())).toEqual({});
    run.tab.login = "login-1";
    await run.tell("card.fill.changed");
    expect(await run.verify.hooks.section(TAB, asks())).toEqual({ login: "Login login-1" });
  });

  it("is left alone when nothing chooses a card", async () => {
    const run = verifying({ pick: byName });
    run.tab.pick = undefined;
    await run.verify.fillLinkedCard(TAB);
    expect(run.sent).toEqual([]);
    expect(run.pick.choose).toHaveBeenCalledOnce();
  });

  it("asks for no choice where a card is kept, kept before, or was given there", async () => {
    const kept = verifying({ pick: byName, links: { "login-1": "card-2" } });
    await kept.verify.fillLinkedCard(TAB);
    expect(kept.notes.map(([, itemId]) => itemId)).toEqual(["card-2"]);
    expect(kept.lines.at(-1)).not.toHaveProperty("by");
    expect(kept.closed).toEqual(new Set(["login-1"]));

    // A link that names no usable card, as of a removed item: the person chooses again.
    const gone = verifying({ pick: byName });
    gone.tab.chosen = true;
    await gone.verify.fillLinkedCard(TAB);
    expect(gone.sent).toEqual([]);
    expect(gone.closed).toEqual(new Set(["login-1"]));

    // The values were given in this tab: a later form there is the person's.
    const given = verifying({ pick: byName });
    await given.verify.fillLinkedCard(TAB);
    await given.load(asks({ documentId: "top-2" }));
    expect(given.filled()).toHaveLength(1);
    for (const run of [kept, gone]) expect(run.pick.choose).not.toHaveBeenCalled();
    expect(given.pick.choose).toHaveBeenCalledOnce();
  });

  it("gives no value once a card is kept or the choice is closed while it fills", async () => {
    for (const change of ["linked", "chosen", "closed"]) {
      const run = verifying({
        pick: byName,
        answers: {
          "top-1": async (_message, authorize) => {
            if (change === "linked") run.kept.set("login-1", "card-2");
            else if (change === "chosen") run.tab.chosen = true;
            else run.closed.add("login-1");
            const grant = (await authorize()) as { ok: boolean };
            return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
          },
        },
      });
      // oxlint-disable-next-line no-await-in-loop -- one change after another
      await run.verify.fillLinkedCard(TAB);
      expect(run.got.get("top-1"), change).toEqual({ ok: false });
    }
  });
});

describe("keeping a card the person never chose", () => {
  it("waits for a next document that shows no card hint", async () => {
    const run = await submitted();
    await run.visit("top-2", DONE);
    expect(run.ask).toHaveBeenCalledExactlyOnceWith(TAB);
    expect(run.login.link).not.toHaveBeenCalled();
    await expect(answers(run)).resolves.toBeUndefined();
    await settled(run);
    expect(run.login.link).toHaveBeenCalledExactlyOnceWith(owner, "card-1", true);
    expect(run.closed).toEqual(new Set(["login-1"]));
    // Said again, it writes nothing more.
    await answers(run);
    await settled(run);
    expect(run.login.link).toHaveBeenCalledOnce();
  });

  it.each([
    ["shows a card hint", { hint: true }],
    ["is a frame's", { frameId: 3 }],
    ["was not asked for", { asked: false }],
    ["is of the filled document", { documentId: "top-1" }],
    ["is of another site", { url: "https://other.test/done" }],
    ["has no page", { url: "about:blank" }],
  ])("keeps none on an answer that %s", async (_name, answer) => {
    const run = await submitted();
    await run.visit("top-2", DONE);
    await answers(run, answer);
    await settled(run);
    expect(run.login.link).not.toHaveBeenCalled();
  });

  it("reads no answer from outside a tab, nor in a tab it filled nothing in", async () => {
    const run = verifying({ pick: byName });
    await expect(answers(run)).resolves.toBeUndefined();
    await expect(
      run.verify.handle(
        { version: 1, type: "card.page", hint: false, asked: true },
        { frameId: 0 },
      ),
    ).resolves.toBeUndefined();
    expect(run.login.link).not.toHaveBeenCalled();
  });

  it("asks the next page nothing without a submission, or for a card the person chose", async () => {
    const run = verifying({ pick: byName });
    await run.verify.fillLinkedCard(TAB);
    await run.visit("top-2", DONE);
    expect(run.ask).not.toHaveBeenCalled();
    await answers(run);
    await settled(run);
    expect(run.login.link).not.toHaveBeenCalled();

    const own = verifying({ pick: byName });
    await own.press("card-2");
    await own.tell("card.fill.submitted");
    await own.visit("top-2", DONE);
    expect(own.ask).not.toHaveBeenCalled();
  });

  it("goes on when the next page cannot be asked, by what it is judged to show", async () => {
    const run = await submitted();
    run.ask.mockRejectedValueOnce(new Error("synthetic"));
    await run.load(done());
    expect(run.login.link).toHaveBeenCalledExactlyOnceWith(owner, "card-1", true);
  });

  it("keeps it when the filled document itself moved on without the form", async () => {
    const run = verifying({ pick: byName });
    await run.verify.fillLinkedCard(TAB);
    await run.tell("card.fill.left");
    expect(run.login.link).not.toHaveBeenCalled();
    await run.tell("card.fill.submitted");
    await run.tell("card.fill.left");
    expect(run.login.link).toHaveBeenCalledExactlyOnceWith(owner, "card-1", true);
  });

  it("keeps none once the person changed the values, or the site refused them", async () => {
    const edited = await submitted();
    await edited.tell("card.fill.edited");
    await edited.load(done());
    expect(edited.login.link).not.toHaveBeenCalled();

    const refused = await submitted();
    await refused.load(asks({ documentId: "top-2" }));
    expect(refused.lines.at(-1)).toMatchObject({ outcome: "refused", reason: "asked-again" });
    expect(refused.closed).toEqual(new Set(["login-1"]));
    await refused.load(done("top-3"));
    expect(refused.login.link).not.toHaveBeenCalled();
    // The popup asks the person from here on, also in another tab.
    expect(await refused.verify.hooks.section(TAB, asks())).toMatchObject({ refused: true });
    expect(await refused.pick.choose(TAB, asks(), account("login-1"))).toBeUndefined();
  });

  it("keeps none of another login, beside a kept card, or once the choice is closed", async () => {
    const changes: [string, (run: ReturnType<typeof verifying>) => void][] = [
      ["signed out", (run) => (run.tab.login = undefined)],
      ["another login", (run) => (run.tab.login = "login-2")],
      ["a card kept", (run) => run.kept.set("login-1", "card-2")],
      ["a link kept", (run) => (run.tab.chosen = true)],
      ["closed", (run) => run.closed.add("login-1")],
    ];
    for (const [name, change] of changes) {
      // oxlint-disable-next-line no-await-in-loop -- one change after another
      const run = await submitted();
      change(run);
      // oxlint-disable-next-line no-await-in-loop
      await run.load(done());
      expect(run.login.link, name).not.toHaveBeenCalled();
    }
  });

  it("tries again at a later page when the link could not be written", async () => {
    const run = await submitted();
    run.login.link.mockResolvedValueOnce("busy");
    await run.load(done());
    expect(run.closed.size).toBe(0);
    await run.load(done("top-3"));
    expect(run.login.link).toHaveBeenCalledTimes(2);
    expect(run.kept.get("login-1")).toBe("card-1");
  });

  it("takes a link written while the site refused the card back", async () => {
    const run = await submitted();
    run.login.link.mockImplementationOnce(async (of, itemId) => {
      await run.tell("card.fill.refused");
      run.kept.set(of.itemId, itemId);
      return "saved";
    });
    await run.load(done());
    expect(run.kept.has("login-1")).toBe(false);
    expect(run.login.unlink).toHaveBeenLastCalledWith(owner, { itemId: "card-1" });
  });
});

describe("the person's say over a card chosen without them", () => {
  const stop = (run: ReturnType<typeof verifying>) =>
    run.verify.handle(
      { version: 1, type: "card.unlink", tabId: TAB, documentId: "top-1" },
      {} as never,
    );

  it("ends the choice at Stop, also for the card just filled", async () => {
    const run = await submitted();
    await expect(stop(run)).resolves.toEqual({ handled: true, answer: { ok: true } });
    expect(run.closed).toEqual(new Set(["login-1"]));
    expect(await run.verify.hooks.section(TAB, asks())).toEqual({ login: "Login login-1" });
    await run.load(done());
    expect(run.login.link).not.toHaveBeenCalled();
  });

  it("says that Stop was not saved when the end of the choice could not be kept", async () => {
    const run = verifying({ pick: byName });
    run.pick.close.mockResolvedValueOnce(false);
    await expect(stop(run)).resolves.toEqual({
      handled: true,
      answer: { ok: false, reason: "unavailable" },
    });
  });

  it("leaves another login's fill in another tab as it is", async () => {
    const run = await submitted();
    run.tab.login = "login-2";
    await stop(run);
    expect(run.closed).toEqual(new Set(["login-2"]));
    run.tab.login = "login-1";
    await run.load(done());
    expect(run.kept.get("login-1")).toBe("card-1");
  });

  it("keeps the card they fill instead, and chooses none for them after", async () => {
    const run = await submitted();
    await expect(run.press("card-2")).resolves.toMatchObject({ ok: true, remembered: "saved" });
    expect(run.kept.get("login-1")).toBe("card-2");
    expect(run.closed).toEqual(new Set(["login-1"]));
    const section = await run.verify.hooks.section(TAB, asks());
    expect(section).toMatchObject({ linked: { itemId: "card-2" }, filled: true });
    expect(section).not.toHaveProperty("picked");
  });

  it("is told apart after the worker stopped, by what the session keeps", async () => {
    const run = await submitted();
    const next = verifying({ pick: byName, session: run.session });
    expect(await next.verify.hooks.section(TAB, asks())).toMatchObject({ picked: "name" });
    await next.load(done("top-2", `${PAGE}/done`));
    expect(next.kept.get("login-1")).toBe("card-1");
  });
});

describe("the tries of a guess", () => {
  /** The login's form in a new tab, or a restarted browser: only the device's record lasts. */
  const anew = (kept: ReturnType<typeof device>, options: Parameters<typeof verifying>[0] = {}) =>
    verifying({ pick: byAi, device: kept, ...options });

  it("are two in all while no card is kept, then only the popup's Fill goes in", async () => {
    const kept = device();
    for (const expected of [1, 1, 0, 0]) {
      const run = anew(kept);
      // oxlint-disable-next-line no-await-in-loop -- one tab after another
      await run.verify.fillLinkedCard(TAB);
      expect(run.filled()).toHaveLength(expected);
    }
    expect(kept.tried).toEqual(new Map([["login-1", ["card-1", "card-1"]]]));
    const last = anew(kept);
    await expect(last.press("card-2")).resolves.toMatchObject({ ok: true, remembered: "saved" });
    // The person's card is no guess and takes no try.
    const later = anew(kept, { links: { "login-1": "card-2" } });
    await later.verify.fillLinkedCard(TAB);
    expect(later.filled()).toHaveLength(1);
    expect(later.pick.take).not.toHaveBeenCalled();
  });

  it.each(["name", "site-default"] as const)(
    "are not counted for the one card that the %s decides, until the site refuses it",
    async (by) => {
      const kept = device();
      const pick = { itemId: "card-1", by };
      for (let visit = 0; visit < 4; visit += 1) {
        const run = anew(kept, { pick });
        // oxlint-disable-next-line no-await-in-loop -- one tab after another
        await run.verify.fillLinkedCard(TAB);
        expect(run.got.get("top-1")).toMatchObject({ ok: true });
      }
      expect(kept.tried.size).toBe(0);
      const refused = anew(kept, { pick });
      await refused.verify.fillLinkedCard(TAB);
      await refused.tell("card.fill.submitted");
      await refused.load(asks({ documentId: "top-2" }));
      const after = anew(kept, { pick });
      await after.verify.fillLinkedCard(TAB);
      expect(after.filled()).toEqual([]);
    },
  );

  it("are written before the page gets a value, which it gets none of without", async () => {
    for (const written of [true, false]) {
      const seen: unknown[] = [];
      const run = verifying({
        pick: byAi,
        answers: {
          "top-1": async (_message, authorize) => {
            expect(run.pick.take).not.toHaveBeenCalled();
            const grant = (await authorize()) as { ok: boolean };
            seen.push([...run.tried]);
            return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
          },
        },
      });
      if (!written) run.pick.take.mockResolvedValueOnce(false);
      // oxlint-disable-next-line no-await-in-loop -- one run after another
      await run.verify.fillLinkedCard(TAB);
      expect(run.got.get("top-1")).toMatchObject({ ok: written });
      expect(seen).toEqual([written ? [["login-1", ["card-1"]]] : []]);
      // Nothing counts as sent there, so nothing is said of it in the tab.
      expect((run.session.value as { sent: unknown[] }[])[0]!.sent).toHaveLength(written ? 1 : 0);
    }
  });

  it("give nothing for a login that is not known any more when the fill begins", async () => {
    const run = verifying({ pick: byName, login: undefined });
    const fill = { tabId: TAB, fillId: crypto.randomUUID(), auto: true };
    const card = { connectionId: "personal", itemId: "card-1" };
    await run.verify.hooks.begin({ ...fill, documentId: "top-1", page: PAGE, card, by: "name" });
    expect(await run.verify.hooks.granted(fill)).toBe(false);
    expect(run.pick.take).not.toHaveBeenCalled();
  });
});

describe("a guess the site does not take", () => {
  const between = `${SHOP}/processing`;

  it.each(["before", "after"])(
    "is refused by the form that comes back after another page, %s its link was saved",
    async (when) => {
      const run = await submitted();
      if (when === "after") {
        await run.load(done("between", between));
        expect(run.kept.get("login-1")).toBe("card-1");
      } else await run.visit("between", between);
      await run.load(asks({ documentId: "top-3" }));
      expect(run.lines.at(-1)).toMatchObject({ outcome: "refused", reason: "asked-again" });
      expect(run.kept.size).toBe(0);
      expect(run.closed).toEqual(new Set(["login-1"]));
      expect(run.marked.size).toBe(0);
      expect(await run.verify.hooks.section(TAB, asks({ documentId: "top-3" }))).toEqual({
        login: "Login login-1",
        refused: true,
      });
      // Nor is a card chosen for it in another tab.
      const next = verifying({ pick: byName, device: run });
      await next.verify.fillLinkedCard(TAB);
      expect(next.filled()).toEqual([]);
    },
  );

  it("is refused by the form that comes back in the same document on the same path", async () => {
    const run = await submitted();
    // Judged again in place, it is still the form that was submitted.
    await run.verify.fillLinkedCard(TAB);
    await run.verify.navigated(TAB, `${PAGE}?step=2`);
    await run.verify.fillLinkedCard(TAB);
    expect(run.closed.size).toBe(0);
    await run.verify.navigated(TAB, between);
    await run.tell("card.fill.left");
    expect(run.kept.get("login-1")).toBe("card-1");
    // The state of the page left may be read once more before it goes.
    await run.verify.fillLinkedCard(TAB);
    expect(run.kept.get("login-1")).toBe("card-1");
    await run.verify.navigated(TAB, PAGE);
    await run.verify.navigated(TAB, `${PAGE}?again=1`);
    await run.verify.fillLinkedCard(TAB);
    expect(run.kept.size).toBe(0);
    expect(run.filled()).toHaveLength(1);
  });

  it("is not refused by the same path once the tab left it again", async () => {
    const run = await submitted();
    await run.verify.navigated(TAB, between);
    await run.verify.navigated(TAB, PAGE);
    await run.verify.navigated(TAB, between);
    await run.verify.fillLinkedCard(TAB);
    expect(run.closed.size).toBe(0);
  });

  it("is not refused by another login's form, another site's, or without a submission", async () => {
    const run = await submitted();
    await run.load(done());
    run.tab.login = "login-2";
    run.tab.pick = undefined;
    await run.load(asks({ documentId: "top-3" }));
    await run.load(asks({ documentId: "top-4", page: "https://bank.example/verify" }));
    expect(run.kept.get("login-1")).toBe("card-1");
    // The login's own form still says so after them.
    run.tab.login = "login-1";
    await run.load(asks({ documentId: "top-5" }));
    expect(run.kept.size).toBe(0);

    const unseen = verifying({ pick: byName });
    await unseen.verify.fillLinkedCard(TAB);
    await unseen.visit("between", between);
    await unseen.load(asks({ documentId: "top-3" }));
    expect(unseen.closed.size).toBe(0);
    expect(unseen.filled()).toHaveLength(1);
  });

  it("stays told as a guess while the removal of its link could not be written", async () => {
    const run = await submitted();
    await run.load(done());
    run.login.unlink.mockResolvedValueOnce("failed");
    await run.tell("card.fill.refused");
    expect(run.closed).toEqual(new Set(["login-1"]));
    expect(run.marked.get("login-1")).toEqual(byName);
    await run.load(asks({ documentId: "top-3" }));
    expect(run.kept.size).toBe(0);
    expect(run.marked.size).toBe(0);
  });

  it("is refused where the tab's login is not known any more, when the AI chose it", async () => {
    const run = await submitted({ pick: byAi });
    await run.visit("between", between);
    run.tab.login = undefined;
    await run.load(asks({ documentId: "top-3" }));
    expect(run.closed).toEqual(new Set(["login-1"]));
  });

  it("is refused by the same login's form only, once that is known again, when it is sure", async () => {
    const run = await submitted();
    await run.visit("between", between);
    run.tab.login = undefined;
    await run.load(asks({ documentId: "top-3" }));
    expect(run.closed.size).toBe(0);
    expect(run.filled()).toHaveLength(1);
    run.tab.login = "login-1";
    await run.verify.fillLinkedCard(TAB);
    expect(run.lines.at(-1)).toMatchObject({ outcome: "refused", reason: "asked-again" });
    expect(run.closed).toEqual(new Set(["login-1"]));
    expect(run.filled()).toHaveLength(1);
  });
});

describe("a kept card that came from a guess", () => {
  /** A later visit in a new tab, once the site took the card. */
  async function later(by: "name" | "ai" = "ai") {
    const first = await submitted({ pick: { itemId: "card-1", by } });
    await first.load(done());
    const run = verifying({
      pick: byName,
      device: first,
      links: Object.fromEntries(first.kept),
    });
    await run.verify.fillLinkedCard(TAB);
    expect(run.filled()).toHaveLength(1);
    return run;
  }

  it("is still told as chosen without the person, and takes no try", async () => {
    const run = await later();
    expect(await run.verify.hooks.section(TAB, asks())).toMatchObject({
      linked: { itemId: "card-1" },
      filled: true,
      picked: "ai",
    });
    expect(run.pick.take).not.toHaveBeenCalled();
    // Accepted again, it is written no second time, and the next page is not asked.
    await run.tell("card.fill.submitted");
    await run.load(done());
    expect(run.ask).not.toHaveBeenCalled();
    expect(run.login.link).not.toHaveBeenCalled();
  });

  it("goes by the guess's rule when the form comes back after another page", async () => {
    const run = await later();
    await run.tell("card.fill.submitted");
    await run.visit("between", `${SHOP}/error`);
    await run.load(asks({ documentId: "top-3" }));
    expect(run.kept.size).toBe(0);
    expect(run.marked.size).toBe(0);
  });

  it.each([
    ["kept", asks(), "saved"],
    ["one that cannot be kept", asks({ purpose: "unclear" }), "payment-page"],
  ])("is the person's once they fill by hand, %s", async (_name, shown, remembered) => {
    const run = await later();
    run.show(shown);
    await expect(run.press("card-1")).resolves.toMatchObject({ remembered });
    expect(run.marked.size).toBe(0);
    expect(await run.verify.hooks.section(TAB, asks())).not.toHaveProperty("picked");
    // Today's rule holds from here on: a page between leaves it in doubt, and the card stays.
    const next = verifying({ pick: byName, device: run, links: Object.fromEntries(run.kept) });
    await next.verify.fillLinkedCard(TAB);
    await next.tell("card.fill.submitted");
    await next.visit("between", `${SHOP}/error`);
    await next.load(asks({ documentId: "top-3" }));
    expect(next.kept.get("login-1")).toBe("card-1");
  });

  it("is the person's in every tab once they fill by hand in one", async () => {
    const run = await later();
    const other = { tabId: TAB + 1, fillId: crypto.randomUUID() };
    const card = { connectionId: "personal", itemId: "card-1" };
    await run.verify.hooks.begin({ ...other, documentId: "tab-2", page: PAGE, card, auto: false });
    await run.verify.hooks.remember({ ...other, state: asks(), card, payment: false });
    expect(await run.verify.hooks.section(TAB, asks())).not.toHaveProperty("picked");
  });

  it("is no guess when a link was saved meanwhile, or the mark could not be kept", async () => {
    const taken = await submitted();
    taken.login.link.mockResolvedValueOnce("taken");
    await taken.load(done());
    expect(taken.marked.size).toBe(0);
    expect(taken.closed).toEqual(new Set(["login-1"]));

    const unmarked = await submitted();
    unmarked.pick.mark.mockResolvedValueOnce(false);
    await unmarked.load(done());
    expect(unmarked.login.link).not.toHaveBeenCalled();
    // It is written at a later page.
    await unmarked.load(done("top-3"));
    expect(unmarked.kept.get("login-1")).toBe("card-1");
  });

  it("is not kept when the person took the page over while the mark was written", async () => {
    const run = await submitted();
    run.pick.mark.mockImplementationOnce(async () => {
      await run.tell("card.fill.edited");
      return true;
    });
    await run.load(done());
    expect(run.login.link).not.toHaveBeenCalled();
  });
});
