import { describe, expect, it, vi } from "vitest";
import { withoutRandomIds } from "./random-ids-fixture";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { detail, PAY, state, TAB } = await import("./card-fill-fixture");
type DocumentAnswer = import("./card-fill-fixture").DocumentAnswer;
const { account, asks, twoCards, verifying } = await import("./card-verify-fixture");

// ADR 0035 amendment of 2026-12-25: a card verification form in the worker, filled by the
// person's press and then by itself with the card kept for the login. Synthetic pages,
// vault labels and card values only (`card-fill-fixture.ts`); which login a page belongs
// to is in `runtime-tests/card-account.test.ts`.

const twoReads = ["card.expMonth", "card.expYear", "card.code"];

describe("a card verification form the kept card fills by itself", () => {
  it("gives the page the two values alone, and never reads the card's number", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    expect(run.reads.toSorted()).toEqual(twoReads.toSorted());
    expect(run.asked).toEqual([
      [
        { field: "card-expiry", format: "mm/yy", target: { by: "id", value: "exp" } },
        { field: "card-code", target: { by: "id", value: "cvc" } },
      ],
    ]);
    expect(run.got.get("top-1")).toEqual({
      ok: true,
      values: [
        { kind: "text", value: "04/31" },
        { kind: "text", value: "123" },
      ],
    });
    expect(run.askMasterPassword).not.toHaveBeenCalled();
    expect(run.lines.at(-1)).toMatchObject({ outcome: "filled", via: "auto" });
    // The log names no value, card, login or account.
    expect(JSON.stringify(run.lines)).not.toMatch(/4111|2031|04\/31|123"|card-1|login-1|Visa/u);
    expect(withoutRandomIds(run.session.value)).not.toMatch(/4111|04\/31|2031|"123"|Visa/u);
    expect(await run.verify.hooks.section(TAB, asks())).toEqual({
      login: "Login login-1",
      linked: { connectionId: "personal", itemId: "card-1" },
      filled: true,
    });
  });

  it("fills the card of the login the tab confirmed, of two logins with a card each", async () => {
    for (const [login, card] of [
      ["login-1", "card-1"],
      ["login-2", "card-2"],
    ]) {
      const run = verifying({ login, links: { "login-1": "card-1", "login-2": "card-2" } });
      // oxlint-disable-next-line no-await-in-loop
      await run.verify.fillLinkedCard(TAB);
      expect(run.notes.map(([, itemId]) => itemId)).toEqual([card]);
    }
  });

  it.each([
    ["an expiry date and code of a payment", { state: asks({ purpose: "payment" }) }],
    ["a page the AI is not sure of", { state: asks({ purpose: "unclear" }) }],
    [
      "a shop's page that asks for the code alone",
      {
        state: asks({
          verifies: false,
          documents: [
            {
              ...asks().documents[0]!,
              judgement: {
                outcome: "judged",
                source: "call",
                purpose: "verification",
                meaning: "00000000",
                details: [detail("cvc", "card-code")],
              },
            },
          ],
        }),
      },
    ],
    ["a whole card form", { state: state() }],
    [
      "inputs in a frame",
      {
        state: asks({
          documents: [
            {
              ...asks().documents[0]!,
              document: "frame",
              frameId: 3,
              frame: "frame:1",
              origin: PAY,
            },
          ],
        }),
      },
    ],
    ["a page still being judged", { state: asks({ pending: true }) }],
    ["a login without a kept card", { links: {} }],
    ["no confirmed login", { login: undefined }],
    ["a card with a re-prompt", { catalog: twoCards({ reprompt: true }) }],
    ["a locked vault", { catalog: twoCards({ locked: true }) }],
    [
      "an excluded site",
      {
        settings: { excludedSites: [{ hostname: "shop.example.test", includeSubdomains: false }] },
      },
    ],
    [
      "a site not among the allowed ones",
      {
        settings: {
          allowedSitesEnabled: true,
          allowedSites: [{ hostname: "other.example.test", includeSubdomains: false }],
        },
      },
    ],
  ] as [string, Parameters<typeof verifying>[0]][])("leaves %s alone", async (_name, options) => {
    const run = verifying({ links: { "login-1": "card-1" }, ...options });
    await run.verify.fillLinkedCard(TAB);
    expect(run.reads).toEqual([]);
    expect(run.sent).toEqual([]);
    expect(run.askMasterPassword).not.toHaveBeenCalled();
  });

  it.each(["confirm", "personal-details"] as const)("needs %s to be on", async (kind) => {
    const run = verifying({
      links: { "login-1": "card-1" },
      settings: {
        sitePagePermissions: [
          {
            hostname: "shop.example.test",
            includeSubdomains: false,
            permissions: { [kind]: "off" },
          },
        ],
      },
    });
    await run.verify.fillLinkedCard(TAB);
    expect(run.reads).toEqual([]);
    expect(run.sent).toEqual([]);
  });

  it("fills nothing while automatic login is paused, or in a private window it is off in", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    run.setPause({ all: { kind: "restart", at: 1 } } as never);
    await run.verify.fillLinkedCard(TAB);
    expect(run.sent).toEqual([]);
    // The private window counts for an automatic fill: nothing leaves that reading out.
    expect(run.pauseOf).toHaveBeenLastCalledWith(expect.anything(), {});
  });

  it("fills nothing by itself in a private window it is off in, where a press still fills", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    // As `pauseOf` reads it: only a reading that leaves the window's kind out is free.
    vi.mocked(
      run.pauseOf as (live: unknown, kinds: { private?: false }) => Promise<unknown>,
    ).mockImplementation(async (_live, kinds) =>
      kinds.private === false ? undefined : { private: true },
    );
    await run.verify.fillLinkedCard(TAB);
    expect(run.sent).toEqual([]);
    expect(run.reads).toEqual([]);
    await expect(run.press()).resolves.toMatchObject({ ok: true });
  });

  it("fills nothing on a page without https", async () => {
    const run = verifying({
      state: asks({ page: "http://shop.example.test/verify" }),
      links: { "login-1": "card-1" },
    });
    await run.verify.fillLinkedCard(TAB);
    expect(run.reads).toEqual([]);
    expect(run.sent).toEqual([]);
  });

  it.each(["card.code", "card.expMonth", "card.expYear"])(
    "fills nothing from a card without %s",
    async (missing) => {
      const vault = twoCards();
      const card = vault.connections[0]!.items[0]!;
      card.fields = card.fields.map((field) =>
        field.id === missing ? { ...field, empty: true } : field,
      );
      const run = verifying({ catalog: vault, links: { "login-1": "card-1" } });
      await run.verify.fillLinkedCard(TAB);
      expect(run.sent).toEqual([]);
      await expect(run.press()).resolves.toEqual({ ok: false, reason: "no-details" });
      expect(run.login.link).not.toHaveBeenCalled();
    },
  );

  it.each(["not-empty", "payment-page"] as const)(
    "leaves the page to the person once its document answers %s, and keeps the card",
    async (reason) => {
      const run = verifying({
        links: { "login-1": "card-1" },
        answers: { "top-1": async () => ({ ok: false, reason }) },
      });
      await run.verify.fillLinkedCard(TAB);
      await run.verify.fillLinkedCard(TAB);
      expect(run.filled()).toHaveLength(1);
      expect(run.got.size).toBe(0);
      expect(run.lines).toContainEqual(
        expect.objectContaining({ document: "top", outcome: "not-filled", reason, via: "auto" }),
      );
      expect(run.lines.every((line) => line.via === "auto")).toBe(true);
      expect(run.kept.get("login-1")).toBe("card-1");
      expect(await run.verify.hooks.section(TAB, asks())).not.toHaveProperty("filled");
      // It was given no value, so the tab's next document may still be filled.
      await run.load(asks({ documentId: "top-2" }));
      expect(run.filled()).toHaveLength(2);
    },
  );

  it("gives no value when the page is judged to ask for the number too while it fills", async () => {
    const run = verifying({
      links: { "login-1": "card-1" },
      answers: {
        "top-1": async (_message, authorize) => {
          const [document] = asks().documents;
          const { judgement } = document!;
          if (judgement.outcome !== "judged") throw new Error("Not judged");
          run.setState(
            asks({
              verifies: false,
              documents: [
                {
                  ...document!,
                  judgement: {
                    ...judgement,
                    details: [detail("number", "card-number"), ...judgement.details],
                  },
                },
              ],
            }),
          );
          const grant = (await authorize()) as { ok: boolean };
          return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
        },
      },
    });
    await run.verify.fillLinkedCard(TAB);
    expect(run.got.get("top-1")).toEqual({ ok: false });
  });

  it("fills once the login is confirmed after the page was judged", async () => {
    const run = verifying({ login: undefined, links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    expect(run.sent).toEqual([]);
    run.tab.login = "login-1";
    await run.verify.fillLinkedCard(TAB);
    expect(run.filled()).toHaveLength(1);
  });

  it("yields to a login, a confirmation fill or a press that holds the tab, then fills", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    run.tab.free = false;
    await run.verify.fillLinkedCard(TAB);
    expect(run.sent).toEqual([]);
    run.tab.free = true;
    await run.verify.fillLinkedCard(TAB);
    expect(run.filled()).toHaveLength(1);
  });

  it("gives no value when a login starts while it fills", async () => {
    const run = verifying({
      links: { "login-1": "card-1" },
      answers: {
        "top-1": async (_message, authorize) => {
          run.tab.free = false;
          const grant = (await authorize()) as { ok: boolean };
          return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
        },
      },
    });
    await run.verify.fillLinkedCard(TAB);
    expect(run.got.get("top-1")).toEqual({ ok: false });
  });

  it("gives way to the person's press while it fills", async () => {
    let first = true;
    const run = verifying({
      links: { "login-1": "card-1" },
      answers: {
        "top-1": async (_message, authorize) => {
          // The first command's document never answers.
          if (first) {
            first = false;
            return new Promise(() => undefined);
          }
          const grant = (await authorize()) as { ok: boolean };
          return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
        },
      },
    });
    const own = run.verify.fillLinkedCard(TAB);
    await vi.waitFor(() => expect(run.filled()).toHaveLength(1));
    await expect(run.press("card-2")).resolves.toMatchObject({ ok: true, remembered: "saved" });
    await own;
    expect(run.sent.map((entry) => entry.type)).toEqual([
      "card.fill.document",
      "card.fill.clear",
      "card.fill.document",
    ]);
    expect(run.kept.get("login-1")).toBe("card-2");
  });

  it("fills a document and path once, also after the worker stopped", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await run.verify.fillLinkedCard(TAB);
    await run.verify.fillLinkedCard(TAB);
    expect(run.filled()).toHaveLength(1);
    const again = verifying({ links: { "login-1": "card-1" }, session: run.session });
    await again.verify.fillLinkedCard(TAB);
    expect(again.filled()).toEqual([]);
  });

  it("does not fill again when the worker stopped while its document filled", async () => {
    const run = verifying({
      links: { "login-1": "card-1" },
      answers: { "top-1": () => new Promise(() => undefined) },
    });
    void run.verify.fillLinkedCard(TAB);
    await vi.waitFor(() => expect(run.filled()).toHaveLength(1));
    const again = verifying({ links: { "login-1": "card-1" }, session: run.session });
    await again.verify.fillLinkedCard(TAB);
    expect(again.sent).toEqual([]);
    expect(again.reads).toEqual([]);
  });

  it("fills nothing when that it fills cannot be kept", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    Object.defineProperty(run.session, "value", {
      get: () => undefined,
      set: () => {
        throw new Error("synthetic");
      },
    });
    await run.verify.fillLinkedCard(TAB);
    expect(run.sent).toEqual([]);
  });
});

describe("the person's Fill of a card verification form", () => {
  it("fills without the number and keeps the card for the login", async () => {
    const run = verifying();
    await expect(run.press("card-2")).resolves.toEqual({
      ok: true,
      remembered: "saved",
      filled: [{ host: "shop.example.test", details: ["card-expiry", "card-code"] }],
    });
    expect(run.reads.toSorted()).toEqual(twoReads.toSorted());
    expect(run.login.link).toHaveBeenCalledExactlyOnceWith(account("login-1").owner, "card-2");
  });

  it("fills nothing where verification pages or personal details are off", async () => {
    for (const kind of ["confirm", "personal-details"]) {
      const run = verifying({
        settings: {
          sitePagePermissions: [
            {
              hostname: "shop.example.test",
              includeSubdomains: false,
              permissions: { [kind]: "off" },
            },
          ],
        },
      });
      // oxlint-disable-next-line no-await-in-loop -- one setting after another
      await expect(run.press(), kind).resolves.toEqual({ ok: false, reason: "not-ready" });
      expect(run.reads).toEqual([]);
      expect(run.sent).toEqual([]);
    }
  });

  it("fills a card whose number the vault leaves out", async () => {
    const vault = twoCards();
    const card = vault.connections[0]!.items[0]!;
    card.fields = card.fields.map((field) =>
      field.id === "card.number" ? { ...field, empty: true } : field,
    );
    await expect(verifying({ catalog: vault }).press()).resolves.toMatchObject({ ok: true });
  });

  it("asks for the master password at every press", async () => {
    const run = verifying({ catalog: twoCards({ reprompt: true }) });
    await expect(run.press()).resolves.toMatchObject({ ok: true });
    await expect(run.press()).resolves.toMatchObject({ ok: true });
    expect(run.askMasterPassword).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["no login is known", { login: undefined }, "no-login"],
    ["the AI did not call it a check", { state: asks({ purpose: "unclear" }) }, "payment-page"],
    [
      "the page itself names a payment",
      {
        answers: {
          "top-1": async (_message, authorize) => {
            const grant = (await authorize()) as { ok: boolean };
            return grant.ok ? { ok: true, payment: true } : { ok: false, reason: "not-authorized" };
          },
        } satisfies Record<string, DocumentAnswer>,
      },
      "payment-page",
    ],
  ] as [string, Parameters<typeof verifying>[0], string][])(
    "fills but keeps nothing when %s",
    async (_name, options, remembered) => {
      const run = verifying(options);
      await expect(run.press()).resolves.toMatchObject({ ok: true, remembered });
      expect(run.login.link).not.toHaveBeenCalled();
    },
  );

  it("keeps no card of another vault account than the login's", async () => {
    const run = verifying();
    run.login.account.mockResolvedValue({ ...account("login-1"), connectionId: "work" });
    await expect(run.press()).resolves.toMatchObject({ ok: true, remembered: "other-account" });
    expect(run.login.link).not.toHaveBeenCalled();
  });

  it("says when the choice could not be saved", async () => {
    const run = verifying();
    run.login.link.mockResolvedValue("busy");
    await expect(run.press()).resolves.toMatchObject({ ok: true, remembered: "not-saved" });
  });

  it("forgets the card once the person stops it", async () => {
    const run = verifying({ links: { "login-1": "card-1" } });
    await expect(
      run.verify.handle({ version: 1, type: "card.unlink", tabId: TAB, documentId: "top-1" }, {}),
    ).resolves.toEqual({ handled: true, answer: { ok: true } });
    expect(run.kept.size).toBe(0);
    await run.verify.fillLinkedCard(TAB);
    expect(run.sent).toEqual([]);
  });
});
