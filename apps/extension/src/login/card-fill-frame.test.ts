import { describe, expect, it, vi } from "vitest";
import type { FrameArea } from "../page/frame-covered";
import { frameVouched, type CardFrameSend } from "./card-fill-frame";
import { createCardFrameReports } from "./card-form-describe";
import type { CardDocumentState, CardFrameState } from "./card-form-state";

// ADR 0035 amendments of 2026-12-11, 2026-12-18 and 2026-12-19: before a frame's document
// gets its card values, the documents around it vouch for the frame elements that show it,
// reading where its inputs lie when the browser could not confirm it visible. Synthetic tab.

const TAB = 7;
const SHOP = "https://shop.example.test";
const CHECKOUT = "https://checkout.example.test";
const PAY = "https://pay.other.test";

const checkout: CardFrameState = {
  id: "frame:1",
  frameId: 3,
  documentId: "checkout-1",
  origin: CHECKOUT,
  role: "same-site",
  fillable: true,
};
const pay: CardFrameState = {
  id: "frame:2",
  frameId: 5,
  documentId: "pay-1",
  origin: PAY,
  parent: "frame:1",
  holder: { frameId: 3, documentId: "checkout-1", id: "frame:1" },
  role: "payment-provider",
  fillable: true,
};
const entry = (frame: CardFrameState): CardDocumentState => ({
  document: "frame",
  frameId: frame.frameId,
  documentId: frame.documentId,
  origin: frame.origin!,
  path: "/elements",
  frame: frame.id,
  signature: "s",
  sends: 1,
  judgement: {
    outcome: "judged",
    source: "call",
    purpose: "payment",
    meaning: "00000000",
    details: [],
  },
});

/**
 * A tab whose describing documents vouch as their content scripts do: each posts the frame
 * a new nonce, which the frame reports with the poster's origin (`posted` changes it).
 */
function tab(
  frames: CardFrameState[],
  answer: (
    by: string,
    frame: string,
  ) => {
    posted?: string;
    refuse?: boolean | Record<string, string>;
    area?: FrameArea | null;
  } = () => ({}),
) {
  const reports = createCardFrameReports();
  const asked: [string, string][] = [];
  /** The area each document was asked with, in order. */
  const areas: (FrameArea | undefined)[] = [];
  const origins: Record<string, string> = { "top-1": SHOP, "checkout-1": CHECKOUT };
  const send: CardFrameSend = async (target, message) => {
    const { frame: id, area } = message as { frame: string; area?: FrameArea };
    asked.push([target.documentId, id]);
    areas.push(area);
    const shown = frames.find((frame) =>
      target.frameId === 0
        ? frame.holder === undefined && frame.id === id
        : frame.holder?.documentId === target.documentId && frame.holder.id === id,
    );
    const how = answer(target.documentId, id);
    if (!shown || how.refuse)
      return { ok: false, ...(typeof how.refuse === "object" ? how.refuse : {}) };
    const nonce = crypto.randomUUID();
    reports.report(
      { version: 1, type: "card.frame", nonce, origin: how.posted ?? origins[target.documentId] },
      {
        tab: { id: TAB },
        frameId: shown.frameId,
        documentId: shown.documentId,
        url: `${shown.origin}/elements`,
        origin: shown.origin,
      } as never,
    );
    // A document asked with an area answers it in its own viewport, here moved by 10.
    const moved = area && {
      ...area,
      boxes: area.boxes.map((box) => ({ ...box, left: box.left + 10, right: box.right + 10 })),
    };
    const answered = how.area === undefined ? moved : (how.area ?? undefined);
    return { ok: true, nonce, ...(answered && { area: answered }) };
  };
  const vouched = (frame: CardFrameState, until = Date.now() + 1_000, area?: FrameArea) =>
    frameVouched(
      { reports, send },
      { tabId: TAB, top: "top-1", topOrigin: SHOP, frames },
      entry(frame),
      until,
      area,
    );
  return { asked, areas, vouched };
}

const yes = { ok: true };
const unvouched = { ok: false, check: "unvouched" };

describe("the documents' word for a frame (card.fill.frame)", () => {
  it("asks the frame of the site that described the card frame, then the top document for it", async () => {
    const test = tab([checkout, pay]);
    expect(await test.vouched(pay)).toEqual(yes);
    expect(test.asked).toEqual([
      ["checkout-1", "frame:1"],
      ["top-1", "frame:1"],
    ]);
    // A frame the top document described needs its word alone.
    const alone = tab([checkout]);
    expect(await alone.vouched(checkout)).toEqual(yes);
    expect(alone.asked).toEqual([["top-1", "frame:1"]]);
  });

  it("refuses when either document refuses, or a report names another poster", async () => {
    expect(await tab([checkout, pay], (by) => ({ refuse: by === "top-1" })).vouched(pay)).toEqual(
      unvouched,
    );
    expect(
      await tab([checkout, pay], (by) => ({ refuse: by === "checkout-1" })).vouched(pay),
    ).toEqual(unvouched);
    // The nonce reached the card frame from another origin than the frame that posted it,
    // as one a frame of another site posted on.
    vi.useFakeTimers();
    try {
      const forwarded = tab([checkout, pay], (by) =>
        by === "checkout-1" ? { posted: "https://ads.example" } : {},
      ).vouched(pay, Date.now() + 1_000);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await forwarded).toEqual(unvouched);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a frame whose holder the state does not bind, or with no origin", async () => {
    expect(await tab([pay]).vouched(pay)).toEqual(unvouched);
    const { origin: _origin, ...originless } = checkout;
    expect(await tab([originless, pay]).vouched(pay)).toEqual(unvouched);
  });

  it("passes the inputs' area out through each document, each in its own viewport", async () => {
    const area: FrameArea = {
      boxes: [{ left: 8, top: 8, right: 208, bottom: 32 }],
      width: 600,
      height: 420,
    };
    const test = tab([checkout, pay]);
    expect(await test.vouched(pay, Date.now() + 1_000, area)).toEqual(yes);
    // The frame of the site answers the area in its viewport, which the top document reads.
    expect(test.areas).toEqual([
      area,
      { ...area, boxes: [{ left: 18, top: 8, right: 218, bottom: 32 }] },
    ]);
    // A document that answers no area when asked with one vouches for nothing.
    expect(
      await tab([checkout, pay], (by) => (by === "checkout-1" ? { area: null } : {})).vouched(
        pay,
        Date.now() + 1_000,
        area,
      ),
    ).toEqual(unvouched);
    // Without an area none is sent, as for a frame the browser read as visible.
    const confirmed = tab([checkout, pay]);
    expect(await confirmed.vouched(pay)).toEqual(yes);
    expect(confirmed.areas).toEqual([undefined, undefined]);
  });

  it("names the check and the document that refused the frame", async () => {
    expect(
      await tab([checkout, pay], (by) =>
        by === "top-1" ? { refuse: { check: "covered", around: "top" } } : {},
      ).vouched(pay, Date.now() + 1_000, {
        boxes: [{ left: 0, top: 0, right: 10, bottom: 10 }],
        width: 100,
        height: 100,
      }),
    ).toEqual({ ok: false, check: "covered", around: "top" });
    expect(
      await tab([checkout, pay], (by) =>
        by === "checkout-1" ? { refuse: { check: "transformed", around: "frame-2" } } : {},
      ).vouched(pay),
    ).toEqual({ ok: false, check: "transformed", around: "frame-2" });
  });
});
