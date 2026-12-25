import { describe, expect, it, vi } from "vitest";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { PAY, detail, setup, state } = await import("./card-fill-fixture");
type Vouch = import("./card-fill-fixture").Vouch;
type FrameArea = import("../page/frame-covered").FrameArea;

// ADR 0035 amendments of 2026-12-11, 2026-12-18 and 2026-12-19: the worker gives a frame's
// document its card values only once the documents around the frame vouched for it, with
// where its inputs lie when the browser could not confirm it visible, and has them read
// once more once the values are typed. Synthetic tab (`card-fill-fixture.ts`).

describe("the top document's word for a frame (card.fill.frame)", () => {
  const refused = async (vouch: Vouch, waitMs?: number) => {
    const run = setup({ vouch, ...(waitMs === undefined ? {} : { waitMs }) });
    await expect(run.press()).resolves.toEqual({ ok: false, reason: "not-filled" });
    // The frame got nothing; the top document, which filled first, takes its values back.
    expect(run.got.get("pay-1")).toEqual({ ok: false });
    expect(run.sent).toContainEqual({ documentId: "top-1", type: "card.fill.clear" });
    expect(run.notes).toEqual([]);
    return run;
  };

  it("asks the top document about the frame element of the frame's own ID", async () => {
    const asked: string[] = [];
    const run = setup({
      vouch: async (frame, report) => {
        asked.push(frame);
        const nonce = crypto.randomUUID();
        report(nonce, { frameId: 3, documentId: "pay-1" });
        return { ok: true, nonce };
      },
    });
    await expect(run.press()).resolves.toMatchObject({ ok: true });
    expect(asked).toEqual(["frame:1"]);
  });

  it("has a frame of the site vouch for the card frame it described, then the top document", async () => {
    // ADR 0035 amendment of 2026-12-18: the card frame is nested in a frame of the page's
    // site, whose document described it as its own `frame:1`.
    const CHECKOUT = "https://checkout.example.test";
    const base = state();
    const pay = { ...base.frames[0]!, id: "frame:2", parent: "frame:1" };
    const nested = state({
      documents: base.documents.map((doc) =>
        doc.documentId === "pay-1" ? { ...doc, frame: "frame:2" } : doc,
      ),
      frames: [
        {
          id: "frame:1",
          frameId: 2,
          documentId: "checkout-1",
          origin: CHECKOUT,
          judged: "unrelated",
          role: "same-site",
          fillable: true,
        },
        { ...pay, holder: { frameId: 2, documentId: "checkout-1", id: "frame:1" } },
      ],
    });
    const asked: [string, string][] = [];
    const run = setup({
      state: nested,
      vouch: async (frame, report, by) => {
        asked.push([by, frame]);
        const nonce = crypto.randomUUID();
        if (by === "checkout-1") report(nonce, { frameId: 3, documentId: "pay-1" }, CHECKOUT);
        else report(nonce, { frameId: 2, documentId: "checkout-1" });
        return { ok: true, nonce };
      },
    });
    await expect(run.press()).resolves.toMatchObject({ ok: true });
    expect(asked).toEqual([
      ["checkout-1", "frame:1"],
      ["top-1", "frame:1"],
    ]);
    expect(run.got.get("pay-1")).toMatchObject({ ok: true });
  });

  it("gives the frame nothing when the top document reads its element as hidden", async () => {
    await refused(async () => ({ ok: false }));
    // Or answers nothing it can read, or does not answer at all.
    await refused(async () => ({ ok: true }));
    await refused(async () => Promise.reject(new Error("No receiving end")));
  });

  it("gives the frame nothing when another frame reports the nonce, or none does", async () => {
    // The element holds another document now, as one the page navigated or replaced.
    await refused(async (_frame, report) => {
      const nonce = crypto.randomUUID();
      report(nonce, { frameId: 4, documentId: "ad-1" });
      return { ok: true, nonce };
    });
    await refused(async (_frame, report) => {
      const nonce = crypto.randomUUID();
      report(nonce, { frameId: 3, documentId: "pay-2" });
      return { ok: true, nonce };
    });
    // Two frames reporting one nonce name neither.
    await refused(async (_frame, report) => {
      const nonce = crypto.randomUUID();
      report(nonce, { frameId: 3, documentId: "pay-1" });
      report(nonce, { frameId: 4, documentId: "ad-1" });
      return { ok: true, nonce };
    });
    // No report by the fill's bound.
    await refused(async () => ({ ok: true, nonce: crypto.randomUUID() }), 200);
  });

  it("waits for the top document's answer only until the fill's bound", async () => {
    const run = await refused(() => new Promise(() => undefined), 200);
    expect(run.lines.at(-1)).toMatchObject({ outcome: "not-filled" });
  });
});

describe("a frame the browser could not confirm visible (ADR 0035 amendment of 2026-12-19)", () => {
  const area = (left: number): FrameArea => ({
    boxes: [{ left, top: 8, right: left + 200, bottom: 32 }],
    width: 600,
    height: 420,
  });
  /** The top document's answer, by the area it is asked with, its frame reporting the nonce. */
  const vouchBy =
    (answer: (area: FrameArea | undefined) => object | undefined, asked: unknown[] = []): Vouch =>
    async (_frame, report, _by, inner) => {
      asked.push(inner);
      const refusal = answer(inner);
      if (refusal) return refusal;
      const nonce = crypto.randomUUID();
      report(nonce, { frameId: 3, documentId: "pay-1" });
      return { ok: true, nonce, ...(inner && { area: inner }) };
    };

  it("has the documents around it read its inputs' area before and once it filled", async () => {
    const asked: unknown[] = [];
    const run = setup({
      vouch: vouchBy(() => undefined, asked),
      answers: {
        "pay-1": async (_message, authorize) => {
          const grant = (await authorize([], undefined, area(8))) as { ok: boolean };
          return grant.ok ? { ok: true, area: area(16) } : { ok: false, reason: "not-authorized" };
        },
      },
    });
    await expect(run.press()).resolves.toMatchObject({ ok: true });
    expect(asked).toEqual([area(8), area(16)]);
    // A frame the browser read as visible sends no area, and is asked once, without one.
    const confirmed: unknown[] = [];
    await expect(
      setup({ vouch: vouchBy(() => undefined, confirmed) }).press(),
    ).resolves.toMatchObject({ ok: true });
    expect(confirmed).toEqual([undefined]);
  });

  it("gives the frame nothing when a document around it finds its inputs covered", async () => {
    const run = setup({
      vouch: vouchBy(() => ({ ok: false, check: "covered", around: "top" })),
      answers: {
        "pay-1": async (_message, authorize) => {
          const grant = (await authorize([], undefined, area(8))) as { ok: boolean };
          return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
        },
      },
    });
    await expect(run.press()).resolves.toEqual({ ok: false, reason: "not-filled" });
    expect(run.got.get("pay-1")).toEqual({ ok: false });
    // Its line names the check and the document that found it.
    expect(run.lines.find((line) => line.origin === PAY)).toMatchObject({
      outcome: "not-filled",
      reason: "not-authorized",
      stage: "frame",
      check: "covered",
      around: "top",
    });
  });

  it("takes the values back when its inputs are covered once typed, or it answers no area", async () => {
    for (const [label, answered] of [
      ["covered once typed", area(16)],
      ["no area", undefined],
    ] as const) {
      const run = setup({
        // The first reading passes; the one after the typing finds a cover.
        vouch: vouchBy((inner) =>
          inner?.boxes[0]?.left === 16
            ? { ok: false, check: "transformed", around: "frame-1" }
            : undefined,
        ),
        answers: {
          "pay-1": async (_message, authorize) => {
            const grant = (await authorize([], undefined, area(8))) as { ok: boolean };
            if (!grant.ok) return { ok: false, reason: "not-authorized" };
            return { ok: true, ...(answered && { area: answered }) };
          },
        },
      });
      // oxlint-disable-next-line no-await-in-loop -- one fill at a time
      await expect(run.press(), label).resolves.toEqual({ ok: false, reason: "not-filled" });
      // Both documents hold values, and are told to take them back.
      expect(run.sent, label).toContainEqual({ documentId: "pay-1", type: "card.fill.clear" });
      expect(run.sent, label).toContainEqual({ documentId: "top-1", type: "card.fill.clear" });
      expect(run.notes, label).toEqual([]);
      expect(
        run.lines.find((line) => line.origin === PAY),
        label,
      ).toMatchObject({
        outcome: "not-filled",
        reason: "input-hidden",
        stage: "frame",
        check: answered ? "transformed" : "unvouched",
        ...(answered && { around: "frame-1" }),
        typed: 3,
      });
    }
  });

  it("takes the values back at once, while another document has not answered yet", async () => {
    // A second frame after the card frame.
    const base = state();
    const OTHER = "https://other.pay.example";
    const held = Promise.withResolvers<void>();
    const run = setup({
      state: state({
        documents: [
          ...base.documents,
          {
            ...base.documents[1]!,
            frameId: 5,
            documentId: "pay-2",
            origin: OTHER,
            frame: "frame:3",
            judgement: {
              outcome: "judged",
              source: "call",
              purpose: "payment",
              meaning: "00000000",
              details: [detail("name", "card-name")],
            },
          },
        ],
        frames: [
          ...base.frames,
          { ...base.frames[0]!, id: "frame:3", frameId: 5, documentId: "pay-2", origin: OTHER },
        ],
      }),
      vouch: vouchBy((inner) =>
        inner?.boxes[0]?.left === 16 ? { ok: false, check: "covered", around: "top" } : undefined,
      ),
      answers: {
        "pay-1": async (_message, authorize) => {
          const grant = (await authorize([], undefined, area(8))) as { ok: boolean };
          return grant.ok ? { ok: true, area: area(16) } : { ok: false, reason: "not-authorized" };
        },
        // It asks for its values, which wait for the card frame's turn, and answers only once
        // released.
        "pay-2": async (_message, authorize) => {
          await authorize();
          await held.promise;
          return { ok: false, reason: "not-authorized" };
        },
      },
    });
    const pressed = run.press();
    // The card frame is told to take its values back while the other frame still holds
    // the fill open.
    await vi.waitFor(() =>
      expect(run.sent).toContainEqual({ documentId: "pay-1", type: "card.fill.clear" }),
    );
    expect(run.lines).toEqual([]);
    held.resolve();
    await expect(pressed).resolves.toEqual({ ok: false, reason: "not-filled" });
    expect(run.sent).toContainEqual({ documentId: "top-1", type: "card.fill.clear" });
  });
});
