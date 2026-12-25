import { describe, expect, it, vi } from "vitest";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { ADS, judgedTop, page, PAY, setup, TAB } = await import("./card-forms-fixture");
type FrameDoc = import("./card-forms-fixture").FrameDoc;

// ADR 0035 amendment of 2026-12-18: a frame of the page's site describes the frames it
// shows, for the top page's one judgement, as Oracle Cloud's card frame inside its frame of
// `shop.oracle.com`. Synthetic tabs, pages and judgements.

const CHECKOUT = "https://checkout.example.test";
const card: FrameDoc = {
  frameId: 5,
  documentId: "pay-1",
  origin: PAY,
  name: "card",
  inputs: ["cardnumber", "exp"],
};
const checkout = (frames: FrameDoc[] = [card]): FrameDoc => ({
  frameId: 3,
  documentId: "checkout-1",
  origin: CHECKOUT,
  name: "checkout",
  inputs: [],
  frames,
});
const roles = { checkout: "same-site", card: "payment-provider", ad: "unrelated" };

describe("a payment frame inside a frame of the page's site (ADR 0035 amendment of 2026-12-18)", () => {
  it("judges it in the top page's one judgement, then fills it as its payment service", async () => {
    const test = setup({
      judge: (request) =>
        request.document === "top"
          ? judgedTop(roles)(request)
          : {
              outcome: "judged",
              purpose: "payment",
              details: [
                { candidate: "c1", field: "card-number" },
                { candidate: "c2", field: "card-expiry", format: "mm/yy" },
              ],
            },
    });
    test.page({ ...page(), frames: [checkout()] });
    await test.hint();
    const [top, ...frames] = test.judge.mock.calls.map(([request]) => request);
    // One judgement of the top page names both frames, the card frame nested in the
    // frame of the site; only the card frame, which has inputs, is judged on its own.
    expect(top).toMatchObject({
      document: "top",
      frames: [
        { id: "frame:1", origin: CHECKOUT, name: "checkout" },
        { id: "frame:2", origin: PAY, name: "card", parent: "frame:1" },
      ],
    });
    expect(frames).toEqual([
      expect.objectContaining({ observation: expect.objectContaining({ origin: PAY }) }),
    ]);
    const state = await test.state();
    expect(state).toMatchObject({
      complete: true,
      frames: [
        { id: "frame:1", origin: CHECKOUT, role: "same-site", fillable: true },
        {
          id: "frame:2",
          origin: PAY,
          parent: "frame:1",
          holder: { frameId: 3, documentId: "checkout-1", id: "frame:1" },
          judged: "payment-provider",
          role: "payment-provider",
          fillable: true,
        },
      ],
    });
    // The frame of the site, without inputs of its own, is only logged.
    expect(test.lines).toContainEqual(
      expect.objectContaining({ origin: CHECKOUT, outcome: "not-sent", reason: "no-inputs" }),
    );
  });

  it("never describes a payment frame inside a frame of another site", async () => {
    const test = setup({ judge: (request) => judgedTop(roles)(request) });
    test.page({
      ...page(),
      frames: [
        { frameId: 4, documentId: "ad-1", origin: ADS, name: "ad", inputs: [], frames: [card] },
      ],
    });
    await test.hint();
    expect(test.send.mock.calls.map(([target]) => target.documentId)).toEqual(["top-1"]);
    const state = await test.state();
    expect(state?.frames.map((frame) => frame.origin)).toEqual([ADS]);
    expect(state?.complete).toBe(false);
  });

  it("judges the top page again once a frame of its site shows a new frame", async () => {
    const test = setup({ judge: (request) => judgedTop(roles)(request) });
    test.page({ ...page(), frames: [checkout([])] });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(1);
    // The card frame appears after a click inside the frame of the site, which reports
    // its new frame element as the top document does; another frame's report starts
    // nothing.
    test.page({ ...page(), frames: [checkout()] });
    const from = (frame: FrameDoc) => ({
      id: "synthetic-extension",
      tab: { id: TAB, url: page().url },
      frameId: frame.frameId,
      documentId: frame.documentId,
      url: `${frame.origin}/elements`,
      origin: frame.origin,
    });
    await test.forms.handle(
      { version: 1, type: "card.page", hint: false },
      from({ ...card, documentId: "other-1" }) as never,
    );
    await test.settle();
    expect(test.judge).toHaveBeenCalledTimes(1);
    await test.forms.handle(
      { version: 1, type: "card.page", hint: false },
      from(checkout()) as never,
    );
    await test.settle();
    // Its description lists another frame, so it is no judgement the device kept.
    const tops = test.judge.mock.calls.filter(([request]) => request.document === "top");
    expect(tops).toHaveLength(2);
    expect((await test.state())?.frames.map((frame) => frame.origin)).toEqual([CHECKOUT, PAY]);
  });
});
