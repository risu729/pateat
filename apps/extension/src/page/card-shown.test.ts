import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cardControlRendered,
  insideFrameArea,
  MIN_CARD_INPUT_PX,
  showCardControl,
} from "./card-shown";

// Whether a card input shows to the person, as the popup's card fill reads it (ADR 0035
// amendment of 2026-12-11), on synthetic pages in Chromium.

afterEach(() => {
  document.body.innerHTML = "";
  document.body.removeAttribute("style");
  document.documentElement.removeAttribute("style");
  window.scrollTo(0, 0);
});

const input = () => document.getElementById("number") as HTMLInputElement;

describe("whether a card input shows", () => {
  it("fills a fixed dialog's input while the page behind it does not scroll", () => {
    // As Bootstrap's `.modal-open`: the body's overflow is the viewport's, and the fixed
    // dialog scrolls itself.
    document.body.setAttribute("style", "overflow: hidden");
    document.body.innerHTML = `<p style="height: 20px; margin: 0">Short page</p>
      <div style="position: fixed; inset: 0; overflow-y: auto">
        <div style="margin: 200px auto; width: 300px">
          <input id="number" type="tel" style="width: 200px; height: 30px"></div></div>`;
    expect(showCardControl(input())).toBe(true);
  });

  it("clips an input only by the boxes of its containing blocks", () => {
    // An absolutely placed input leaves its unpositioned parent's overflow.
    document.body.innerHTML = `<div style="position: relative">
      <div style="overflow: hidden; height: 4px">
        <input id="number" type="tel" style="position: absolute; top: 20px; height: 30px">
      </div></div>`;
    expect(showCardControl(input())).toBe(true);
    // A transformed ancestor holds a fixed input, so its overflow clips it.
    document.body.innerHTML = `<div style="transform: translateX(0); overflow: hidden; height: 4px">
      <input id="number" type="tel" style="position: fixed; top: 20px; height: 30px"></div>`;
    expect(cardControlRendered(input())).toBe(false);
    // The body clips while the root element's own overflow is not visible.
    document.documentElement.setAttribute("style", "overflow: hidden");
    // The test page sets the body's height, which only `!important` values replace.
    document.body.setAttribute(
      "style",
      "overflow: hidden; height: 20px !important; min-height: 0 !important; margin: 0",
    );
    document.body.innerHTML = `<div style="height: 40px"></div><input id="number" type="tel">`;
    expect(cardControlRendered(input())).toBe(false);
    // Otherwise the body's overflow is the viewport's, which cuts along the viewport.
    document.documentElement.removeAttribute("style");
    expect(showCardControl(input())).toBe(true);
    document.body.innerHTML = `<div style="height: 3000px"></div><input id="number" type="tel">`;
    expect(cardControlRendered(input())).toBe(false);
    expect(window.scrollY).toBe(0);
  });

  it("refuses an input drawn nearly transparent, its opacities multiplied", () => {
    const cases: [string, boolean][] = [
      [`<input id="number" type="tel" style="opacity: 0.01">`, false],
      [`<div style="filter: opacity(0.01)"><input id="number" type="tel"></div>`, false],
      [`<div style="filter: opacity(1%)"><input id="number" type="tel"></div>`, false],
      [
        `<div style="opacity: 0.7"><input id="number" type="tel" style="opacity: 0.7"></div>`,
        false,
      ],
      [
        `<div style="filter: opacity(0.8)"><input id="number" type="tel" style="opacity: 0.8"></div>`,
        true,
      ],
      [`<input id="number" type="tel" style="opacity: 0.6">`, true],
    ];
    for (const [html, shown] of cases) {
      document.body.innerHTML = html;
      expect(cardControlRendered(input()), html).toBe(shown);
    }
    // Across a shadow root: the host's opacity counts too.
    document.body.innerHTML = `<div id="host" style="opacity: 0.2"></div>`;
    const root = document.getElementById("host")!.attachShadow({ mode: "open" });
    root.innerHTML = `<input id="inner" type="tel">`;
    expect(cardControlRendered(root.getElementById("inner")!)).toBe(false);
  });

  it("scrolls to an input that content-visibility: auto skips while out of view", async () => {
    document.body.innerHTML = `<div style="height: 3000px"></div>
      <section style="content-visibility: auto; contain-intrinsic-size: auto 100px">
        <input id="number" type="tel" style="width: 200px; height: 30px"></section>`;
    // The browser skips the section once a rendering found it out of view.
    await vi.waitFor(() =>
      expect(input().checkVisibility({ contentVisibilityAuto: true })).toBe(false),
    );
    expect(input().checkVisibility({ contentVisibilityAuto: true })).toBe(false);
    expect(cardControlRendered(input())).toBe(true);
    expect(showCardControl(input())).toBe(true);
  });
});

describe("whether a frame's input lies in the part of the frame in view", () => {
  const area = (left: number, top: number, right: number, bottom: number) => ({
    left,
    top,
    right,
    bottom,
  });
  const box = area(10, 250, 110, 280);

  it("holds an input whole inside an area large enough", () => {
    expect(insideFrameArea(box, area(0, 0, 300, 300))).toBe(true);
    expect(insideFrameArea(box, area(10, 250, 110, 280))).toBe(true);
    // Give or take the browser's rounding of the area.
    expect(insideFrameArea(box, area(10.5, 250.5, 109.5, 279.5))).toBe(true);
  });

  it("refuses an input partly or wholly outside, or no area", () => {
    expect(insideFrameArea(box, undefined)).toBe(false);
    // The top 10 pixels of a frame shown, as a wrapper or clip-path leaves it.
    expect(insideFrameArea(box, area(0, 0, 300, 10))).toBe(false);
    expect(insideFrameArea(box, area(0, 263, 300, 273))).toBe(false);
    expect(insideFrameArea(box, area(0, 260, 300, 300))).toBe(false);
    expect(insideFrameArea(box, area(20, 0, 300, 300))).toBe(false);
  });

  it("refuses an area under the least size each way", () => {
    const tiny = MIN_CARD_INPUT_PX - 1;
    expect(insideFrameArea(area(0, 0, 4, 4), area(0, 0, tiny, 300))).toBe(false);
    expect(insideFrameArea(area(0, 0, 4, 4), area(0, 0, 300, tiny))).toBe(false);
    expect(insideFrameArea(area(0, 0, 4, 4), area(0, 0, MIN_CARD_INPUT_PX, 300))).toBe(true);
  });
});
