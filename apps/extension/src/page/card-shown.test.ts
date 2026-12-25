import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cardControlRendered,
  cardControlShown,
  frameElementShown,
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

  it("reads the part of an input that a gradient mask leaves opaque", () => {
    const at = (style: string, around = "") =>
      `<div style="${around}"><input id="number" type="tel" style="box-sizing: border-box; width: 100px; height: 30px; ${style}"></div>`;
    const cases: [name: string, html: string, shown: boolean][] = [
      // Yahoo! Shopping fades the end of the security code's input under its eye button.
      [
        "a faded end",
        at("mask-image: linear-gradient(90deg, #000 calc(100% - 18px), #0000)"),
        true,
      ],
      ["both ends", at("mask: linear-gradient(to left, #0000, #000 10px 90%, #0000)"), true],
      ["a faded foot", at("mask-image: linear-gradient(black 80%, transparent)"), true],
      ["around it", at("", "mask-image: linear-gradient(0deg, transparent 5px, black 5px)"), true],
      ["all but its end", at("mask-image: linear-gradient(90deg, #0000 95px, #000 95px)"), false],
      ["all but its start", at("mask-image: linear-gradient(90deg, #000 5px, #0000 5px)"), false],
      ["all but its foot", at("mask-image: linear-gradient(#0000 25px, #000 25px)"), false],
      ["zoomed", at("mask-image: linear-gradient(90deg, #000 10px, #0000 10px)", "zoom: 2"), true],
      [
        "zoomed, a thin strip",
        at("mask-image: linear-gradient(90deg, #000 3px, #0000 3px)", "zoom: 2"),
        false,
      ],
      [
        "stops past the box",
        at("mask-image: linear-gradient(90deg, #0000 -10px, #000 -5px 200%, #0000)"),
        true,
      ],
      [
        "stops out of order",
        at("mask-image: linear-gradient(90deg, #0000 96px, #000 10px)"),
        false,
      ],
      [
        "two masks that leave nothing",
        at(
          "mask-image: linear-gradient(90deg, #000 50px, #0000 50px)",
          "width: 100px; mask-image: linear-gradient(270deg, #000 50px, #0000 50px)",
        ),
        false,
      ],
      [
        "a clip of what the mask leaves",
        at(
          "mask-image: linear-gradient(90deg, #000 50px, #0000 50px); clip-path: inset(0 0 0 45px)",
        ),
        false,
      ],
      [
        "moved",
        at(
          "mask-image: linear-gradient(90deg, #000 80px, #0000)",
          "transform: translate(10px, 5px)",
        ),
        true,
      ],
      [
        "scaled",
        at(
          "mask-image: linear-gradient(90deg, #0000 97px, #000 97px); transform: scale(4); transform-origin: 0 0",
        ),
        false,
      ],
      [
        "scaled around it",
        at("mask-image: linear-gradient(90deg, #000 80px, #0000)", "scale: 2"),
        false,
      ],
      [
        "mirrored",
        at("mask-image: linear-gradient(90deg, #000 20px, #0000 20px); transform: scaleX(-1)"),
        false,
      ],
      [
        "turned",
        at("mask-image: linear-gradient(90deg, #000 20px, #0000 20px); rotate: 180deg"),
        false,
      ],
      [
        "in an SVG drawing",
        `<svg width="400" height="120" viewBox="0 0 100 30"><foreignObject width="100" height="30">${at("mask-image: linear-gradient(90deg, #0000 96px, #000 96px)")}</foreignObject></svg>`,
        false,
      ],
      [
        "in a ruby broken over lines",
        `<div style="width: 210px; font: 16px monospace"><ruby style="mask-image: linear-gradient(90deg, #000 180px, #0000 180px)">aaaaaaaaaaaaaaaaaaa <input id="number" type="tel" style="width: 150px"></ruby></div>`,
        false,
      ],
      ["fading over all of it", at("mask-image: linear-gradient(90deg, #000, #0000)"), false],
      ["half opaque", at("mask-image: linear-gradient(#0008, #0008)"), false],
      ["a slope", at("mask-image: linear-gradient(45deg, #000 90%, #0000)"), false],
      ["a hint", at("mask-image: linear-gradient(90deg, #000 80px, 90px, #0000)"), false],
      [
        "another colour space",
        at("mask-image: linear-gradient(90deg, oklch(0 0 0) 80px, #0000)"),
        false,
      ],
      [
        "two layers",
        at("mask-image: linear-gradient(#000, #000), linear-gradient(#000, #000)"),
        false,
      ],
      ["repeating", at("mask-image: repeating-linear-gradient(#000 20px, #0000 30px)"), false],
      ["a size", at("mask: linear-gradient(#000, #000) 0 0 / 10px 10px no-repeat"), false],
      ["a place", at("mask: linear-gradient(#000, #000) 90px 0 no-repeat"), false],
      [
        "its content box",
        at("padding: 14px; mask: linear-gradient(#000, #000) content-box"),
        false,
      ],
      ["by its luminance", at("mask: linear-gradient(#000, #000) luminance"), false],
      [
        "a box image too",
        at(
          "mask-image: linear-gradient(#000, #000); -webkit-mask-box-image: linear-gradient(#0000, #0000)",
        ),
        false,
      ],
    ];
    for (const [name, html, shown] of cases) {
      document.body.innerHTML = html;
      expect(cardControlRendered(input()), name).toBe(shown);
      expect(cardControlShown(input()), name).toBe(shown);
    }
  });

  it("reads what covers an input at the part its mask leaves", () => {
    const covered = (left: number) =>
      `<div style="position: relative; width: 100px"><input id="number" type="tel" style="box-sizing: border-box; width: 100px; height: 30px; mask-image: linear-gradient(90deg, #000 calc(100% - 18px), #0000)">
        <button style="position: absolute; left: ${left}px; top: 0; width: 18px; height: 30px; background: white">eye</button></div>`;
    // The button that shows the code lies over the faded end alone.
    document.body.innerHTML = covered(82);
    expect(cardControlShown(input())).toBe(true);
    document.body.innerHTML = covered(32);
    expect(cardControlShown(input())).toBe(false);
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

  it("takes text a transparent colour leaves drawn by its fill, stroke or shadow", () => {
    // Oracle's CyberSource card number input (2026-12-24) has a transparent `color`.
    for (const style of [
      "color: transparent; -webkit-text-fill-color: rgb(0, 0, 0)",
      "color: transparent; text-shadow: 0 0 0 rgb(0, 0, 0)",
      "color: transparent; text-shadow: 1px 1px 0 #333, 0 0 8px transparent",
      "-webkit-text-fill-color: transparent; -webkit-text-stroke: 1px rgb(0, 0, 0)",
    ]) {
      document.body.innerHTML = `<input id="number" type="tel" style="${style}">`;
      expect(showCardControl(input()), style).toBe(true);
    }
    // A shadow too blurred, too far, too faint, or a stroke of no width draws no glyph.
    for (const style of [
      "color: transparent; text-shadow: 0 0 4px rgb(0, 0, 0)",
      "color: transparent; text-shadow: 20px 0 0 rgb(0, 0, 0)",
      "color: transparent; text-shadow: 0 0 0 rgb(0 0 0 / 20%)",
      "color: transparent; -webkit-text-stroke: 0 rgb(0, 0, 0)",
    ]) {
      document.body.innerHTML = `<input id="number" type="tel" style="${style}">`;
      expect(cardControlRendered(input()), style).toBe(false);
    }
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
      // Its lengths drawn at the CSS zoom: of an input drawn 300 pixels wide, 6 left at a
      // zoom of 2, and 152 at a zoom of 0.5.
      ...[
        [2, "clip-path: inset(0 0 0 147px)", false],
        [2, "position: absolute; clip: rect(0, 150px, 20px, 147px)", false],
        [0.5, "clip-path: inset(0 0 0 296px)", true],
        [0.5, "position: absolute; clip: rect(0, 600px, 80px, 296px)", true],
      ].map(([zoom, clip, shown]): [string, boolean] => [
        `<div style="zoom: ${zoom}"><input id="number" type="tel" style="width: ${300 / Number(zoom)}px; height: ${40 / Number(zoom)}px; margin: 0; padding: 0; border: 0; ${clip}"></div>`,
        Boolean(shown),
      ]),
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

  it("reads the elements of a shadow tree around the slot that shows an input", () => {
    const slotted = (around: string, own = "") => {
      document.body.innerHTML = `<x-card id="host"><input id="number" type="tel" style="width: 200px; height: 30px; ${own}"></x-card>`;
      document.getElementById("host")!.attachShadow({ mode: "open" }).innerHTML = around;
      return input();
    };
    expect(showCardControl(slotted(`<div><slot></slot></div>`))).toBe(true);
    for (const [label, around, own] of [
      ["transparent", `<div style="opacity: 0"><slot></slot></div>`, ""],
      [
        "an SVG filter or mask",
        `<div style="mask-image: linear-gradient(transparent, transparent)"><slot></slot></div>`,
        "",
      ],
      // A transformed box holds a fixed input, so its overflow clips it.
      [
        "clipped by a transformed box",
        `<div style="transform: scaleX(-1); overflow: hidden; height: 4px"><slot></slot></div>`,
        "position: fixed; top: 20px",
      ],
      ["clipped to a sliver", `<div style="clip-path: inset(0 0 100% 0)"><slot></slot></div>`, ""],
      ["inert", `<div inert><slot></slot></div>`, ""],
    ] as const)
      expect(cardControlRendered(slotted(around, own)), label).toBe(false);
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

describe("whether anything is drawn over a card input", () => {
  const field = `<input id="number" type="tel" style="width: 300px; height: 40px; margin: 0">`;
  const over = (style: string, inner = "") =>
    `<div style="position: relative; width: 300px">${field}
      <div style="position: absolute; ${style}">${inner}</div></div>`;

  it("finds a cover that lets clicks through, and puts the page's styles back", () => {
    const sheets = document.adoptedStyleSheets.length;
    const cases: [string, string][] = [
      ["an opaque box", over("inset: 0; background: white; pointer-events: none")],
      [
        "an image",
        over(
          "inset: 0; pointer-events: none",
          `<img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" style="width: 300px; height: 40px">`,
        ),
      ],
      ["text", over("inset: 0; pointer-events: none; color: black", "4242 4242 4242 4242")],
      [
        "a pseudo-element",
        `<style>#cover::after { content: ""; position: absolute; inset: 0; background: white; pointer-events: none }</style>
        <div id="cover" style="position: relative; width: 300px">${field}</div>`,
      ],
      ["a backdrop filter", over("inset: 0; backdrop-filter: blur(20px); pointer-events: none")],
      [
        "a border ring",
        over("inset: 0; border: solid white; border-width: 16px 146px; pointer-events: none"),
      ],
      [
        "a label with a background",
        `<div style="position: relative; width: 300px">${field}
          <label for="number" style="position: absolute; inset: 0; background: white">Card number</label></div>`,
      ],
    ];
    for (const [label, html] of cases) {
      document.body.innerHTML = html;
      expect(cardControlShown(input()), label).toBe(false);
      expect(document.adoptedStyleSheets.length, label).toBe(sheets);
    }
    // Inside another shadow tree, the cover is found by its host.
    document.body.innerHTML = `<div style="position: relative; width: 300px">${field}<div id="host" style="position: absolute; inset: 0; pointer-events: none"></div></div>`;
    const root = document.getElementById("host")!.attachShadow({ mode: "open" });
    root.innerHTML = `<style>div { pointer-events: none }</style><div style="width: 300px; height: 40px; background: white"></div>`;
    expect(cardControlShown(input())).toBe(false);
    expect(root.adoptedStyleSheets).toHaveLength(0);
    // The page's own pointer-events stay as they were.
    document.body.innerHTML = over("inset: 0; background: white; pointer-events: none");
    const cover = document.querySelector<HTMLElement>("div div")!;
    cardControlShown(input());
    expect(getComputedStyle(cover).pointerEvents).toBe("none");
  });

  it("fills under a box that draws nothing, a label without a background or an edge icon", () => {
    const cases: [string, string][] = [
      ["nothing over it", field],
      // As a container of notices over the whole page that lets clicks through.
      [
        "a transparent container",
        `${field}<div style="position: fixed; inset: 0; pointer-events: none"><div style="position: absolute; right: 0; bottom: 0; width: 50px; height: 20px; background: black"></div></div>`,
      ],
      // A floating label over the input's edge, and one in its middle before it floats.
      [
        "a floating label at the edge",
        `<div style="position: relative; width: 300px">${field}
          <label for="number" style="position: absolute; left: 8px; top: -8px; font-size: 12px; background: transparent; pointer-events: none">Card number</label></div>`,
      ],
      [
        "a label over the middle",
        `<div style="position: relative; width: 300px">${field}
          <label for="number" style="position: absolute; inset: 0; padding: 10px; pointer-events: none"><span>Card number</span></label></div>`,
      ],
      // A card brand's icon at the input's right edge.
      [
        "a brand icon",
        over(
          "right: 6px; top: 8px; width: 36px; height: 24px; background: navy; pointer-events: none",
        ),
      ],
    ];
    for (const [label, html] of cases) {
      document.body.innerHTML = html;
      expect(cardControlShown(input()), label).toBe(true);
    }
  });

  it("orders a slotted input by the stacking context of the shadow tree around its slot", () => {
    const page = (z: number) => {
      // A box above the input whose shadow, which clicks never find, reaches over it.
      document.body.innerHTML = `<div style="position: relative; width: 300px; margin-top: 60px"><x-card id="host">${field}</x-card>
        <div style="position: absolute; left: 0; top: -50px; width: 300px; height: 10px; z-index: ${z}; box-shadow: 0 50px 0 40px white"></div></div>`;
      document.getElementById("host")!.attachShadow({
        mode: "open",
      }).innerHTML = `<div style="position: relative; z-index: 1"><slot></slot></div>`;
    };
    // The box around the slot draws the input above the cover, at its own z-index.
    page(0);
    expect(cardControlShown(input())).toBe(true);
    page(2);
    expect(cardControlShown(input())).toBe(false);
  });
});

describe("whether a frame element shows its frame", () => {
  const frame = () => document.getElementById("frame")!;
  const at = (own: string, around = "") =>
    `<div style="width: 300px; ${around}"><iframe id="frame" title="Card" style="display: block; border: 0; width: 300px; height: 200px; ${own}"></iframe></div>`;

  it("refuses a frame masked, clipped to a shape, filtered or transparent around it", () => {
    const polygon =
      "clip-path: polygon(0 0, 100% 0, 100% 80%, 0 80%, 0 100%, 100% 100%, 100% 99%, 0 99%)";
    for (const [label, html] of [
      ["a mask on the frame", at("mask-image: linear-gradient(black 80%, transparent 80%)")],
      [
        "a mask on a wrapper",
        at("", "-webkit-mask-image: linear-gradient(black 80%, transparent 80%)"),
      ],
      [
        "a mask box image",
        at("", "-webkit-mask-box-image: linear-gradient(transparent, transparent)"),
      ],
      ["a polygon on the frame", at(polygon)],
      ["a polygon on a wrapper", at("", polygon)],
      ["a circle on a wrapper", at("", "clip-path: circle(150px at 300px 0)")],
      [
        "an SVG filter",
        `<svg width="0" height="0" style="position: absolute"><filter id="flood"><feFlood flood-color="white"/></filter></svg>${at("", "filter: url(#flood)")}`,
      ],
      ["a transparent wrapper", at("", "opacity: 0.01")],
      ["clipped to a sliver", at("clip-path: inset(0 0 195px 0)")],
    ] as const) {
      document.body.innerHTML = html;
      expect(frameElementShown(frame()), label).toBe(false);
    }
  });

  it("shows a frame clipped along a box, or out of view, and one in the top layer", () => {
    for (const [label, html] of [
      ["plain", at("")],
      ["an inset", at("clip-path: inset(0 0 20px 0 round 8px)")],
      ["a rect()", at("", "clip-path: rect(0 300px 150px 0)")],
      ["a reference box", at("clip-path: border-box")],
      ["below the fold", `<div style="height: 3000px"></div>${at("")}`],
    ] as const) {
      document.body.innerHTML = html;
      expect(frameElementShown(frame()), label).toBe(true);
    }
    // A modal dialog is drawn apart from a polygon around it.
    document.body.innerHTML = `<div style="clip-path: polygon(0 0, 1px 0, 1px 1px)"><dialog id="layer">${at("")}</dialog></div>`;
    expect(frameElementShown(frame())).toBe(false);
    (document.getElementById("layer") as HTMLDialogElement).showModal();
    expect(frameElementShown(frame())).toBe(true);
  });

  it("reads the elements of a shadow tree around the slot that shows the frame", () => {
    const slotted = (around: string) => {
      document.body.innerHTML = `<x-card id="host">${at("")}</x-card>`;
      document.getElementById("host")!.attachShadow({ mode: "open" }).innerHTML = around;
      return frame();
    };
    expect(frameElementShown(slotted(`<div><slot></slot></div>`))).toBe(true);
    for (const around of [
      `<div style="opacity: 0"><slot></slot></div>`,
      `<div style="clip-path: circle(10px)"><slot></slot></div>`,
      `<div style="mask-image: linear-gradient(transparent, transparent)"><slot></slot></div>`,
    ])
      expect(frameElementShown(slotted(around)), around).toBe(false);
  });
});

describe("whether an input of a frame shows whole in the frame", () => {
  /** A frame of `height` holding an input as tall, loaded. */
  const framed = async (height: string, inputHeight = height) => {
    document.body.innerHTML = `<div style="padding: 41.6px 17.5px"><iframe id="frame" title="Card" style="display: block; border: 0; width: 300px; height: ${height}"></iframe></div>`;
    const frame = document.getElementById("frame") as HTMLIFrameElement;
    const loaded = new Promise((resolve) =>
      frame.addEventListener("load", resolve, { once: true }),
    );
    frame.srcdoc = `<body style="margin: 0"><input id="number" type="tel" style="display: block; width: 100%; height: ${inputHeight}; margin: 0; padding: 0; border: 0; box-sizing: border-box"></body>`;
    await loaded;
    return frame.contentDocument!.getElementById("number")!;
  };

  // As a payment provider's card element: the frame's viewport is a whole number of
  // pixels, under the input's height.
  it.each(["19.2px", "18.4px"])("holds an input as tall as a frame %s tall", async (height) => {
    const inner = await framed(height);
    expect(inner.ownerDocument.defaultView!.innerHeight).toBeLessThan(
      inner.getBoundingClientRect().bottom,
    );
    expect(cardControlShown(inner, { whole: true })).toBe(true);
    expect(showCardControl(inner, { whole: true })).toBe(true);
  });

  it("refuses an input past its frame's viewport by more than a pixel's rounding", async () => {
    const inner = await framed("19.2px", "21px");
    expect(cardControlShown(inner, { whole: true })).toBe(false);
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
    // Read by its area alone, the documents around the frame read the cover instead.
    expect(
      insideFrameArea(box, reading(box, false), reading(rect(0, 0, 300, 300), false), {
        area: true,
      }),
    ).toBe(true);
    expect(
      insideFrameArea(box, reading(rect(10, 250, 110, 260), false), undefined, { area: true }),
    ).toBe(false);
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
