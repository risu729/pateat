import { afterEach, describe, expect, it, vi } from "vitest";
import { cardControlShown } from "./card-shown";

// What the card fill's cover check finds over an input besides the elements a click
// there reaches (ADR 0035 amendment of 2026-12-11), on synthetic pages in Chromium.

/** Closed shadow roots, which a content script reaches through `dom.openOrClosedShadowRoot`. */
const closedRoots = vi.hoisted(() => new WeakMap<Element, ShadowRoot>());
vi.mock("wxt/browser", () => ({
  browser: {
    dom: {
      openOrClosedShadowRoot: (element: HTMLElement) =>
        closedRoots.get(element) ?? element.shadowRoot,
    },
  },
}));

afterEach(() => {
  document.body.innerHTML = "";
});

const input = () => document.getElementById("number") as HTMLInputElement;
const field = `<input id="number" type="tel" style="width: 300px; height: 40px; margin: 0">`;
/** The input, then an absolutely placed box of `style` (holding `inner`) in its wrapper. */
const over = (style: string, inner = "") =>
  `<div style="position: relative; width: 300px">${field}
    <div class="cover" style="position: absolute; ${style}">${inner}</div></div>`;
/** A white box over the whole input that lets clicks through by `style`. */
const cover = (style: string) => over(`inset: 0; background: white; ${style}`);

describe("what else counts as drawn over a card input", () => {
  it("refuses a cover that keeps pointer-events: none against the check, or is inert", () => {
    const cases: [string, string][] = [
      ["its own !important", cover("pointer-events: none !important")],
      [
        "a layer's !important",
        `<style>@layer page { .cover { pointer-events: none !important } }</style>${cover("")}`,
      ],
      [
        "a discrete transition",
        `<style>.cover { pointer-events: none; transition: pointer-events 1000s allow-discrete }</style>${cover("")}`,
      ],
      ["inert", cover("").replace('class="cover"', 'class="cover" inert')],
      [
        "inside an inert element",
        `<div style="position: relative; width: 300px">${field}
          <div inert><div style="position: absolute; inset: 0; background: white"></div></div></div>`,
      ],
      [
        "text that keeps pointer-events: none",
        over("inset: 0; pointer-events: none !important", "4242 4242 4242 4242"),
      ],
    ];
    for (const [label, html] of cases) {
      document.body.innerHTML = html;
      expect(cardControlShown(input()), label).toBe(false);
    }
    // In a shadow tree, inert by its host.
    document.body.innerHTML = `<div style="position: relative; width: 300px">${field}<div id="host" inert style="position: absolute; inset: 0"></div></div>`;
    const root = document.getElementById("host")!.attachShadow({ mode: "open" });
    root.innerHTML = `<div style="height: 40px; background: white"></div>`;
    expect(cardControlShown(input())).toBe(false);
  });

  it("refuses a cover that draws by an outline, its own content, a marker or a column rule", () => {
    const white = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="40"><rect width="300" height="40" fill="white"/></svg>`)}`;
    const cases: [string, string][] = [
      [
        "an outline inside",
        over("inset: 0; outline: 30px solid white; outline-offset: -30px; pointer-events: none"),
      ],
      ["its own content", over(`inset: 0; content: url('${white}'); pointer-events: none`)],
      [
        "a list marker",
        over(
          "inset: 0; display: list-item; list-style: inside '\\2588\\2588\\2588\\2588\\2588\\2588'; font-size: 60px; line-height: 40px; color: white; overflow: hidden; pointer-events: none",
        ),
      ],
      [
        "a column rule",
        over(
          "inset: 0; columns: 2; column-gap: 300px; column-rule: 300px solid white; pointer-events: none",
          `<div style="height: 40px"></div><div style="height: 40px"></div>`,
        ),
      ],
    ];
    for (const [label, html] of cases) {
      document.body.innerHTML = html;
      expect(cardControlShown(input()), label).toBe(false);
    }
  });

  it("refuses an outline or a box shadow drawn past its box over the input", () => {
    const cases: [string, string][] = [
      [
        "an outline",
        `${field}<div style="position: absolute; left: 0; top: 0; width: 1px; height: 1px; outline: 300px solid white"></div>`,
      ],
      [
        "an outline of an empty box",
        `${field}<div style="position: absolute; left: 0; top: 0; outline: 300px solid white; pointer-events: none"></div>`,
      ],
      [
        "a box shadow's spread",
        `${field}<div style="position: absolute; left: 0; top: 0; width: 1px; height: 1px; box-shadow: 0 0 0 300px white"></div>`,
      ],
      [
        "a box shadow's offset and blur",
        `${field}<div style="position: absolute; left: -400px; top: 0; width: 300px; height: 40px; box-shadow: rgb(255 255 255) 400px 0 10px"></div>`,
      ],
      // An outline is drawn over the content in flow before it, and one around the input
      // over what its element holds.
      [
        "an earlier element's outline",
        `<div style="width: 1px; height: 1px; outline: 300px solid white"></div>${field}`,
      ],
      [
        "an outline around it",
        `<div style="width: 300px; outline: 30px solid white; outline-offset: -30px">${field}</div>`,
      ],
    ];
    for (const [label, html] of cases) {
      document.body.innerHTML = html;
      expect(cardControlShown(input()), label).toBe(false);
    }
  });

  it("refuses a backdrop of a top-layer element the input is not in", () => {
    document.body.innerHTML = `<style>#layer::backdrop { background: white }</style>${field}
      <div id="layer" popover style="width: 1px; height: 1px; padding: 0; border: 0; background: transparent; inset: auto; left: 0; top: 0"></div>`;
    document.getElementById("layer")!.showPopover();
    expect(cardControlShown(input())).toBe(false);
  });

  it("refuses another extension's overlay host over the input, by the host's own box", () => {
    // Its closed shadow tree is left out of every reading, but the host itself is found.
    for (const events of ["none", "none !important"]) {
      document.body.innerHTML = `<div style="position: relative; width: 300px">${field}</div><div id="overlay" style="position: absolute; left: 0; top: 0; width: 300px; height: 40px; pointer-events: ${events}"></div>`;
      const host = document.getElementById("overlay")!;
      closedRoots.set(host, host.attachShadow({ mode: "closed" }));
      expect(cardControlShown(input()), events).toBe(false);
    }
  });

  it("fills beside a floating label, a transparent container, an edge icon or an overlay", () => {
    const cases: [string, string][] = [
      [
        "a floating label at the edge",
        `<div style="position: relative; width: 300px">${field}
          <label for="number" style="position: absolute; left: 8px; top: -8px; font-size: 12px; pointer-events: none !important">Card number</label></div>`,
      ],
      [
        "a label over the middle",
        `<div style="position: relative; width: 300px">${field}
          <label for="number" inert style="position: absolute; inset: 0; padding: 10px"><span>Card number</span></label></div>`,
      ],
      [
        "a transparent container",
        `${field}<div style="position: fixed; inset: 0; pointer-events: none !important"><div style="position: absolute; right: 0; bottom: 0; width: 50px; height: 20px; background: black"></div></div>`,
      ],
      [
        "a brand icon at the edge",
        over(
          "right: 6px; top: 8px; width: 36px; height: 24px; background: navy; outline: 2px solid navy; box-shadow: 0 1px 2px black; pointer-events: none !important",
        ),
      ],
      [
        "a neighbour's focus ring and shadow",
        `${field}<button style="display: block; outline: 2px solid blue; outline-offset: 2px; box-shadow: 0 2px 8px black">Pay</button>`,
      ],
      [
        "a card around the input",
        `<div style="padding: 16px; box-shadow: 0 4px 12px black; outline: 1px solid gray">${field}</div>`,
      ],
      [
        "a backdrop below the input's dialog",
        `<style>#layer::backdrop { background: white }</style><dialog id="layer">${field}</dialog>`,
      ],
      ["a transparent cover", cover("pointer-events: none !important; opacity: 0")],
      ["a hidden cover", cover("pointer-events: none !important; visibility: hidden")],
      // As a dialog library makes the page behind its dialog inert.
      [
        "an inert page behind a dialog",
        `<main inert style="position: relative; height: 400px; background: white"><p>Shop</p></main>
          <div style="position: fixed; inset: 0; z-index: 10; display: grid; place-items: center">${field}</div>`,
      ],
      [
        "a backdrop of the page under the input",
        `<div style="position: absolute; inset: 0; z-index: -1; background: white; pointer-events: none !important"></div>${field}`,
      ],
      [
        "an earlier element's box shadow",
        `<div style="width: 1px; height: 1px; box-shadow: 0 0 0 300px white"></div>${field}`,
      ],
      [
        "an earlier sibling in flow",
        `<div style="height: 40px; margin-bottom: -40px; background: white" inert></div>${field}`,
      ],
    ];
    for (const [label, html] of cases) {
      document.body.innerHTML = html;
      const layer = document.getElementById("layer");
      if (layer instanceof HTMLDialogElement) layer.showModal();
      expect(cardControlShown(input()), label).toBe(true);
    }
    // Another extension's overlay host of no box draws nothing by its own style.
    document.body.innerHTML = `${field}<div id="overlay"></div>`;
    const host = document.getElementById("overlay")!;
    const root = host.attachShadow({ mode: "closed" });
    closedRoots.set(host, root);
    root.innerHTML = `<div style="position: fixed; right: 0; bottom: 0; width: 40px; height: 40px; background: orange"></div>`;
    expect(cardControlShown(input())).toBe(true);
  });
});
