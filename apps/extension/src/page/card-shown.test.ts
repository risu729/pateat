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

  it("refuses an input drawn through an SVG filter or a mask", () => {
    const cases = [
      `<svg width="0" height="0"><filter id="gone"><feComponentTransfer><feFuncA type="table" tableValues="0 0"/></feComponentTransfer></filter></svg>
        <div style="filter: url(#gone)"><input id="number" type="tel"></div>`,
      `<div style="mask-image: linear-gradient(transparent, transparent)"><input id="number" type="tel"></div>`,
      `<input id="number" type="tel" style="-webkit-mask-image: linear-gradient(transparent, transparent)">`,
    ];
    for (const html of cases) {
      document.body.innerHTML = html;
      expect(cardControlRendered(input()), html).toBe(false);
    }
  });

  it("refuses an input whose text is fully transparent", () => {
    for (const style of [
      "color: transparent",
      "color: rgb(0 0 0 / 0%)",
      "-webkit-text-fill-color: transparent",
    ]) {
      document.body.innerHTML = `<input id="number" type="tel" style="${style}">`;
      expect(cardControlRendered(input()), style).toBe(false);
    }
    document.body.innerHTML = `<input id="number" type="tel" style="color: rgb(0 0 0 / 60%)">`;
    expect(showCardControl(input())).toBe(true);
  });

  it("reads the input's own clip-path and clip", () => {
    const cases: [string, boolean][] = [
      [`<input id="number" type="tel" style="clip-path: inset(50%)">`, false],
      [`<input id="number" type="tel" style="clip-path: inset(0 0 100% 0)">`, false],
      [`<input id="number" type="tel" style="position: absolute; clip: rect(0, 0, 0, 0)">`, false],
      // A circle 2 pixels wide leaves the centre, but not a square of the least size.
      [
        `<input id="number" type="tel" style="width: 200px; height: 30px; clip-path: circle(2px)">`,
        false,
      ],
      [
        `<div style="clip-path: circle(2px at 108px 23px)"><input id="number" type="tel" style="width: 200px; height: 30px"></div>`,
        false,
      ],
      // Rounded corners leave it shown; `clip` applies only to a placed element.
      [`<input id="number" type="tel" style="clip-path: inset(0 round 6px)">`, true],
      [`<input id="number" type="tel" style="clip: rect(0, 0, 0, 0)">`, true],
    ];
    for (const [html, shown] of cases) {
      document.body.innerHTML = html;
      expect(showCardControl(input()), html).toBe(shown);
    }
  });

  it("reads a top-layer dialog or popover apart from the elements around it", () => {
    const cases: [string, (element: HTMLElement) => void][] = [
      [
        `<div style="height: 10px; overflow: hidden; transform: translateZ(0)"><dialog id="layer"><input id="number" type="tel"></dialog></div>`,
        (element) => (element as HTMLDialogElement).showModal(),
      ],
      [
        `<div style="clip-path: inset(0 0 100% 0)"><dialog id="layer"><input id="number" type="tel"></dialog></div>`,
        (element) => (element as HTMLDialogElement).showModal(),
      ],
      [
        `<div style="opacity: 0.3"><dialog id="layer"><input id="number" type="tel"></dialog></div>`,
        (element) => (element as HTMLDialogElement).showModal(),
      ],
      [
        `<div style="height: 10px; overflow: hidden; contain: paint"><div popover id="layer"><input id="number" type="tel"></div></div>`,
        (element) => element.showPopover(),
      ],
    ];
    for (const [html, open] of cases) {
      document.body.innerHTML = html;
      expect(cardControlRendered(input()), html).toBe(false);
      open(document.getElementById("layer")!);
      expect(showCardControl(input()), html).toBe(true);
    }
  });

  it("reads which ancestors hold a fixed input", () => {
    const fixed = `<input id="number" type="tel" style="position: fixed; top: 300px; width: 200px; height: 30px">`;
    for (const holder of [
      "transform-style: preserve-3d",
      "will-change: contain",
      "will-change: filter",
    ]) {
      document.body.innerHTML = `<div style="${holder}; height: 10px; overflow: hidden; margin-top: 100px">${fixed}</div>`;
      expect(cardControlRendered(input()), holder).toBe(false);
    }
    // A size container holds no fixed element.
    document.body.innerHTML = `<div style="container-type: inline-size; height: 10px; overflow: hidden; margin-top: 100px">${fixed}</div>`;
    expect(showCardControl(input())).toBe(true);
  });

  it("keeps the body's overflow its own when the root element or the body is contained", () => {
    document.body.setAttribute(
      "style",
      "overflow: hidden; height: 50px !important; min-height: 0 !important; margin: 0",
    );
    document.body.innerHTML = `<input id="number" type="tel" style="margin-top: 100px; width: 200px; height: 30px">`;
    // Uncontained, the body's overflow is the viewport's: the input shows below it.
    expect(showCardControl(input())).toBe(true);
    for (const [element, contain] of [
      [document.body, "contain: paint"],
      [document.body, "contain: style"],
      [document.documentElement, "contain: layout"],
    ] as const) {
      element.style.setProperty("contain", contain.slice("contain: ".length));
      expect(cardControlRendered(input()), contain).toBe(false);
      element.style.removeProperty("contain");
    }
  });

  it("leaves out ancestors of display: contents, which draw no box", () => {
    for (const style of [
      "opacity: 0.1",
      "overflow: hidden; height: 5px",
      "clip-path: inset(0 0 100% 0)",
      "filter: opacity(0.1)",
    ]) {
      document.body.innerHTML = `<div style="display: contents; ${style}"><input id="number" type="tel" style="width: 200px; height: 30px"></div>`;
      expect(showCardControl(input()), style).toBe(true);
    }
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

describe("whether a frame's input shows whole in the tab's view", () => {
  const rect = (left: number, top: number, right: number, bottom: number) =>
    DOMRectReadOnly.fromRect({ x: left, y: top, width: right - left, height: bottom - top });
  const box = rect(10, 250, 110, 280);
  const reading = (area: DOMRectReadOnly, visible = true) => ({ area, visible });
  const frame = reading(rect(0, 0, 300, 300));

  it("holds an input whose part in view is its whole box, read as visible", () => {
    expect(insideFrameArea(box, reading(box), undefined)).toBe(true);
    // Give or take the browser's rounding of the area.
    expect(insideFrameArea(box, reading(rect(10.5, 250.5, 109.5, 279.5)), undefined)).toBe(true);
    // Covered by something the frame draws over it, as an icon in its padding: the frame's
    // root element, read as visible, says the page around the frame covers none of it.
    expect(insideFrameArea(box, reading(box, false), frame)).toBe(true);
  });

  it("refuses an input clipped in or around the frame, or not read", () => {
    expect(insideFrameArea(box, undefined, frame)).toBe(false);
    // Only its top 10 pixels in view, as a wrapper or clip-path around the frame leaves it.
    expect(insideFrameArea(box, reading(rect(10, 250, 110, 260)), frame)).toBe(false);
    expect(insideFrameArea(box, reading(rect(20, 250, 110, 280)), frame)).toBe(false);
  });

  it("refuses an input not read as visible outside the root element's visible part", () => {
    // Absolutely placed content beyond a root element that has no box of its own.
    expect(insideFrameArea(box, reading(box, false), reading(rect(0, 0, 300, 0), false))).toBe(
      false,
    );
    // The page around the frame covers it.
    expect(insideFrameArea(box, reading(box, false), reading(rect(0, 0, 300, 300), false))).toBe(
      false,
    );
    // Below a root element 40 pixels tall.
    expect(insideFrameArea(box, reading(box, false), reading(rect(0, 0, 300, 40)))).toBe(false);
    expect(insideFrameArea(box, reading(box, false), undefined)).toBe(false);
  });

  it("refuses a part in view under the least size each way", () => {
    const tiny = MIN_CARD_INPUT_PX - 1;
    const narrow = rect(0, 0, tiny, 30);
    expect(insideFrameArea(narrow, reading(narrow), frame)).toBe(false);
    const low = rect(0, 0, 30, tiny);
    expect(insideFrameArea(low, reading(low), frame)).toBe(false);
    const least = rect(0, 0, MIN_CARD_INPUT_PX, MIN_CARD_INPUT_PX);
    expect(insideFrameArea(least, reading(least), frame)).toBe(true);
  });
});
