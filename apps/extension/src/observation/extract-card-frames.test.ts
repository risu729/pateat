import { MAX_CARD_FRAMES, cardFrameSchema } from "@pateat/contracts";
import * as v from "valibot";
import { afterEach, describe, expect, it } from "vitest";
import { describeCardFrames } from "./extract-card-frames";

// ADR 0035 amendment of 2026-12-11 (「トップ側だけで判定」): the top page's frame elements,
// described from the top page's side only. Synthetic pages.

afterEach(() => {
  document.body.innerHTML = "";
});

describe("a payment page's frame elements (ADR 0035 amendment of 2026-12-11)", () => {
  it("describes each shown frame from the top page, never from the frame's own text", async () => {
    document.body.innerHTML = `<h1>Checkout</h1>
      <section><h2>Payment step 2</h2><p>Pay securely with your card</p>
        <div><iframe id="pay-frame-1" name="__privateFrame1234" title="Secure card number input"
          style="width: 400px; height: 60px; border: 0"
          srcdoc="<h1>Official payment form</h1><p>Enter your card here</p>"></iframe></div></section>
      <iframe style="display: none" title="Hidden"></iframe>
      <iframe style="width: 1px; height: 1px" title="Pixel"></iframe>
      <iframe style="width: 300px; height: 0" title="Empty"></iframe>
      <iframe style="visibility: hidden" title="Invisible"></iframe>
      <div><h3 aria-live="polite">Loading 3</h3><h3>Sponsored</h3>
        <iframe title="Advertisement" style="width: 300px; height: 250px"></iframe></div>`;
    const frame = document.querySelector("iframe")!;
    await new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
    const { frames, elements } = describeCardFrames(document);
    const box = frame.getBoundingClientRect();
    expect(frames).toEqual([
      {
        id: "frame:1",
        title: "Secure card number input",
        elementId: "pay-frame-[number]",
        name: "__privateFrame[number]",
        box: {
          x: Math.round(box.x),
          y: Math.round(box.y),
          width: 400,
          height: 60,
        },
        headings: ["Checkout", "Payment step [number]"],
        nearText: ["Pay securely with your card"],
      },
      {
        id: "frame:2",
        title: "Advertisement",
        // Its box holds the default two-pixel border.
        box: expect.objectContaining({ width: 304, height: 254 }),
        headings: ["Checkout", "Payment step [number]", "Sponsored"],
      },
    ]);
    expect(elements).toEqual([frame, document.querySelector("iframe[title='Advertisement']")]);
    for (const described of frames)
      expect(v.is(cardFrameSchema, { ...described, origin: "https://pay.example" })).toBe(true);
    expect(JSON.stringify(frames)).not.toMatch(/Official|Enter your card/u);
  });

  it("keeps the three nearest headings before a frame, and frames in shadow trees", () => {
    document.body.innerHTML = `<h1>One</h1><h2>Two</h2><h2>Three</h2><div role="heading">Four</div>
      <div id="host"></div>`;
    const root = document.getElementById("host")!.attachShadow({ mode: "open" });
    root.innerHTML = `<iframe title="Card" style="width: 300px; height: 80px"></iframe>`;
    const { frames } = describeCardFrames(document);
    expect(frames.map((frame) => frame.headings)).toEqual([["Two", "Three", "Four"]]);
  });

  it("describes at most sixteen frames", () => {
    document.body.innerHTML = Array.from(
      { length: MAX_CARD_FRAMES + 2 },
      () => `<iframe style="width: 20px; height: 20px"></iframe>`,
    ).join("");
    const { frames } = describeCardFrames(document);
    expect(frames).toHaveLength(MAX_CARD_FRAMES);
    expect(frames.at(-1)?.id).toBe(`frame:${MAX_CARD_FRAMES}`);
  });
});
