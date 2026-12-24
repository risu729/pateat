import { MAX_CARD_FRAMES, cardFrameSchema } from "@pateat/contracts";
import * as v from "valibot";
import { afterEach, describe, expect, it } from "vitest";
import { describeCardFrames } from "./extract-card-frames";

// ADR 0035 amendment of 2026-12-11 ("judge from the top page only"): the top page's frame
// elements, described from the top page's side only. Synthetic pages.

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

  it("walks into frames of the top page's origin, never into one of another", async () => {
    // As Oracle Cloud's "Add payment method": the card frame of `shop.oracle.com` sits in
    // a frame of the top page's own origin. The advertisement's frame is of another
    // (opaque) origin, so the frame inside it is not described.
    document.body.innerHTML = `<h1>Add payment method</h1>
      <iframe id="sandbox-container" title="Billing"
        style="width: 600px; height: 400px; border: 3px solid; padding: 5px"></iframe>
      <iframe title="Advertisement" style="width: 300px; height: 250px"
        src="data:text/html,<h1>Pay here</h1><iframe title='Card' style='width: 200px; height: 50px'></iframe>"></iframe>`;
    const [outer, advertisement] = document.querySelectorAll("iframe");
    const loaded = (frame: HTMLIFrameElement) =>
      new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
    const outerLoaded = loaded(outer!);
    const advertisementLoaded = loaded(advertisement!);
    outer!.srcdoc = `<h2>Payment information 2</h2>
      <div><p>Enter your card details below</p>
        <iframe id="opayifrm" title="Card details"
          style="width: 500px; height: 300px; border: 0; margin-left: 10px"></iframe></div>
      <iframe style="display: none" title="Hidden"></iframe>`;
    await Promise.all([outerLoaded, advertisementLoaded]);
    const inner = outer!.contentDocument!.getElementById("opayifrm") as HTMLIFrameElement;
    const { frames, elements } = describeCardFrames(document);
    const outerBox = outer!.getBoundingClientRect();
    const innerBox = inner.getBoundingClientRect();
    expect(frames).toEqual([
      expect.objectContaining({
        id: "frame:1",
        title: "Billing",
        headings: ["Add payment method"],
      }),
      {
        id: "frame:2",
        parent: "frame:1",
        title: "Card details",
        elementId: "opayifrm",
        // In the top page's viewport: inside the outer frame's border and padding.
        box: {
          x: Math.round(outerBox.x + 3 + 5 + innerBox.x),
          y: Math.round(outerBox.y + 3 + 5 + innerBox.y),
          width: 500,
          height: 300,
        },
        headings: ["Payment information [number]"],
        nearText: ["Enter your card details below"],
      },
      expect.objectContaining({
        id: "frame:3",
        title: "Advertisement",
        headings: ["Add payment method"],
      }),
    ]);
    expect(frames[2]).not.toHaveProperty("parent");
    expect(elements).toEqual([outer, inner, advertisement]);
    expect(JSON.stringify(frames)).not.toMatch(/Pay here|"Card"/u);
    for (const { parent: _parent, ...described } of frames)
      expect(v.is(cardFrameSchema, { ...described, origin: "https://pay.example" })).toBe(true);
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
