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

  it("refuses another extension's overlay host over the input that draws by its own style", () => {
    // Its closed shadow tree is left out of every reading, but the host itself is found.
    for (const events of ["none", "none !important"]) {
      document.body.innerHTML = `<div style="position: relative; width: 300px">${field}</div><div id="overlay" style="position: absolute; left: 0; top: 0; width: 300px; height: 40px; background: white; pointer-events: ${events}"></div>`;
      const host = document.getElementById("overlay")!;
      closedRoots.set(host, host.attachShadow({ mode: "closed" }));
      expect(cardControlShown(input()), events).toBe(false);
    }
  });

  it("refuses what a shadow tree found over the input draws there, nested trees too", () => {
    const wrap = `<div style="position: relative; width: 300px">${field}<div id="host" style="position: absolute; inset: 0"></div></div>`;
    for (const mode of ["open", "closed"] as const) {
      document.body.innerHTML = wrap;
      const host = document.getElementById("host")!;
      const root = host.attachShadow({ mode });
      closedRoots.set(host, root);
      root.innerHTML = `<div id="inner" style="position: absolute; inset: 0"></div>`;
      const inner = root.getElementById("inner")!.attachShadow({ mode });
      closedRoots.set(root.getElementById("inner")!, inner);
      inner.innerHTML = `<div style="height: 40px; background: white; pointer-events: none"></div>`;
      expect(cardControlShown(input()), mode).toBe(false);
    }
    // A component that wraps the input it shows through its slot, with a layer over it.
    document.body.innerHTML = `<x-field id="host" style="display: block; width: 300px">${field}</x-field>`;
    const root = document.getElementById("host")!.attachShadow({ mode: "open" });
    root.innerHTML = `<div style="position: relative"><slot></slot><div style="position: absolute; inset: 0; background: white; pointer-events: none"></div></div>`;
    expect(cardControlShown(input())).toBe(false);
  });

  it("refuses a cover by what it draws at the input: a border, generated text, or opacity", () => {
    const cases: [string, string][] = [
      [
        "a border over the input's middle",
        over("inset: 0; border-top: 30px solid white; pointer-events: none"),
      ],
      [
        "a pseudo-element's text",
        `<style>#cover::after { content: "4242 4242"; position: absolute; inset: 0; pointer-events: none }</style>
        <div id="cover" style="position: relative; width: 300px">${field}</div>`,
      ],
      [
        "a pseudo-element of a box found over the input",
        `<style>#cover::before { content: ""; display: block; height: 40px; background: white }</style>
        ${field}<div id="cover" style="position: absolute; left: 0; top: 0; width: 300px; pointer-events: none"></div>`,
      ],
      [
        "a background of an alpha of 0.6",
        cover("pointer-events: none; background: rgb(255 255 255 / 0.6)"),
      ],
      ["a cover drawn at an opacity of 0.6", cover("pointer-events: none; opacity: 0.6")],
      // An opacity around both the cover and the input draws both alike.
      [
        "a cover inside a translucent box with the input",
        `<div style="position: relative; width: 300px; opacity: 0.6">${field}<div style="position: absolute; inset: 0; background: white; pointer-events: none"></div></div>`,
      ],
      [
        "a box shadow offset up onto the input",
        `<div style="width: 300px">${field.replace("margin: 0", "margin: 0; display: block")}<div style="margin-top: 24px; height: 100px; background: white; box-shadow: 0 -16px 48px black"></div></div>`,
      ],
    ];
    for (const [label, html] of cases) {
      document.body.innerHTML = html;
      expect(cardControlShown(input()), label).toBe(false);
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

  it("fills under a text field's outline, a faint overlay, a focus ring or an empty ::after", () => {
    const cases: [string, string][] = [
      // A notched outline drawn after the input, its 1px border away from the middle.
      [
        "an outlined text field's fieldset",
        `<div style="position: relative; display: inline-flex; width: 300px">
          <label for="number" style="position: absolute; left: 0; top: 0; transform: translate(14px, 10px); pointer-events: none">Card number</label>
          ${field.replace("margin: 0", "margin: 0; border: 0; background: none; padding: 8px 14px")}
          <fieldset aria-hidden="true" style="position: absolute; inset: -5px 0 0; margin: 0; padding: 0 8px; border: 1px solid rgb(0 0 0 / 0.23); border-radius: 4px; pointer-events: none; min-width: 0">
            <legend style="width: auto; height: 11px; padding: 0; font-size: 0.75em; visibility: hidden; max-width: 0.01px; white-space: nowrap"><span>Card number</span></legend>
          </fieldset></div>`,
      ],
      // A notched outline of three boxes, the last growing to the end, of borders only.
      [
        "a notched outline of three boxes",
        `<div style="position: relative; width: 300px">
          <div style="position: absolute; inset: 0; display: flex; pointer-events: none">
            <div style="width: 12px; border: 1px solid #999; border-right: none"></div>
            <div style="border-bottom: 1px solid #999"><label for="number" style="position: relative; top: 12px">Card</label></div>
            <div style="flex-grow: 1; border: 1px solid #999; border-left: none"></div>
          </div>${field.replace("margin: 0", "margin: 0; border: 0; background: transparent; padding: 0 16px")}</div>`,
      ],
      // A fill field's focus overlay, transparent at rest and faint once focused.
      ...["0", "0.12"].map((opacity): [string, string] => [
        `a focus overlay at an opacity of ${opacity}`,
        `<div style="position: relative; width: 300px; background: #eee">
          <div style="position: absolute; inset: 0; pointer-events: none; background: rgb(0 0 0 / 0.87); opacity: ${opacity}"></div>
          <div><label for="number">Card number</label>${field.replace("margin: 0", "margin: 0; border: 0; background: transparent")}</div></div>`,
      ]),
      [
        "a focus ring of an outer box shadow",
        `<div style="position: relative; width: 300px">${field}<span style="position: absolute; inset: 0; box-shadow: 0 0 0 3px blue; pointer-events: none"></span></div>`,
      ],
      [
        "a full-page container with an empty ::after",
        `<style>.notices::after { content: ""; display: table; clear: both }</style>
        <div class="notices" style="position: fixed; inset: 0; pointer-events: none"></div>${field}`,
      ],
      [
        "a background of an alpha of 0.3",
        cover("pointer-events: none; background: rgb(255 255 255 / 0.3)"),
      ],
      // A summary card's soft shadow 24px below the input.
      [
        "a faint shadow below",
        `<div style="width: 360px">${field.replace("margin: 0", "margin: 0; display: block")}<div style="margin-top: 24px; height: 200px; background: white; border-radius: 8px; box-shadow: 0 1rem 3rem rgb(0 0 0 / 0.175)">Order summary</div></div>`,
      ],
      [
        "a dark shadow offset away from the input",
        `<div style="width: 300px">${field.replace("margin: 0", "margin: 0; display: block")}<div style="margin-top: 24px; height: 100px; background: white; box-shadow: 0 16px 48px black"></div></div>`,
      ],
    ];
    for (const [label, html] of cases) {
      document.body.innerHTML = html;
      expect(cardControlShown(input()), label).toBe(true);
    }
  });

  it("fills beside a shadow host that draws nothing over the input", () => {
    const host = (
      style: string,
      mode: ShadowRootMode,
      tag = "div",
      parent: Element = document.body,
    ) => {
      const element = document.createElement(tag);
      element.setAttribute("style", style);
      parent.append(element);
      const root = element.attachShadow({ mode });
      closedRoots.set(element, root);
      return root;
    };
    const full = "position: fixed; inset: 0; z-index: 2147483647; pointer-events: none";
    // Another extension's full-page overlay, its toast in a corner.
    for (const [label, style, mode, tag, parent] of [
      ["closed", full, "closed", "div", document.body],
      ["open", full, "open", "div", document.body],
      [
        "!important",
        full.replaceAll(";", " !important;") + " !important",
        "closed",
        "div",
        document.body,
      ],
      ["an undefined element on <html>", full, "open", "x-overlay", document.documentElement],
    ] as const) {
      document.body.innerHTML = field;
      const root = host(style, mode, tag, parent);
      root.innerHTML = `<div style="position: absolute; right: 10px; bottom: 10px; width: 100px; height: 40px; background: #333; pointer-events: auto">Saved</div>`;
      expect(cardControlShown(input()), label).toBe(true);
      root.host.remove();
    }
    // An open tree on a div of no box, holding a transparent full-page layer.
    document.body.innerHTML = field;
    host("", "open").innerHTML =
      `<div style="position: fixed; inset: 0; pointer-events: none"></div>`;
    expect(cardControlShown(input()), "a transparent layer").toBe(true);
    // A component that wraps the input it shows through its slot, its outline drawn over it.
    for (const mode of ["open", "closed"] as const) {
      document.body.innerHTML = `<x-field id="field" style="display: block; width: 300px">${field.replace("margin: 0", "margin: 0; border: 0; background: transparent")}</x-field>`;
      const element = document.getElementById("field")!;
      const root = element.attachShadow({ mode });
      closedRoots.set(element, root);
      root.innerHTML = `<div style="position: relative"><slot></slot><div style="position: absolute; inset: 0; pointer-events: none; display: flex"><div style="width: 12px; border: 1px solid #999; border-right: 0"></div><div style="flex-grow: 1; border: 1px solid #999; border-left: 0"></div></div></div>`;
      expect(cardControlShown(input()), mode).toBe(true);
    }
  });

  it("fills a dialog opened over another modal dialog", () => {
    for (const backdrop of ["", "dialog::backdrop { background: rgb(0 0 0 / 0.5) }"]) {
      document.body.innerHTML = `<style>${backdrop}</style><dialog id="cart" style="width: 500px; height: 300px">Cart <button>Close</button></dialog><dialog id="pay" style="padding: 24px">${field}</dialog>`;
      (document.getElementById("cart") as HTMLDialogElement).showModal();
      (document.getElementById("pay") as HTMLDialogElement).showModal();
      expect(cardControlShown(input()), backdrop).toBe(true);
    }
  });

  it("fills under an inset box shadow along the input's edges, and refuses one over it", () => {
    const ring = (shadow: string, events = "pointer-events: none") =>
      `<div style="position: relative; width: 300px">${field}<span style="position: absolute; inset: 0; border-radius: 6px; box-shadow: ${shadow}; ${events}"></span></div>`;
    const glow = (shadow: string) =>
      `${field}<div style="position: fixed; inset: 0; pointer-events: none; z-index: 9999; box-shadow: ${shadow}"></div>`;
    const fills: [string, string][] = [
      ["a focus ring", ring("inset 0 0 0 2px #0570de")],
      ["a ring of an alpha of 0.6 that takes clicks", ring("inset 0 0 0 1px rgb(0 0 0 / 0.6)", "")],
      ["a page's glow around the viewport", glow("inset 0 0 12px 4px rgba(255, 120, 0, 0.8)")],
    ];
    for (const [label, html] of fills) {
      document.body.innerHTML = html;
      expect(cardControlShown(input()), label).toBe(true);
    }
    // Another extension's frame around the viewport, in an open shadow tree.
    document.body.innerHTML = field;
    const host = document.createElement("div");
    document.body.append(host);
    host.attachShadow({
      mode: "open",
    }).innerHTML = `<div style="position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; box-shadow: inset 0 0 0 3px orange"></div>`;
    expect(cardControlShown(input()), "an extension's frame").toBe(true);
    const refuses: [string, string][] = [
      // Bands of opposite sides that meet, and one offset down over the middle.
      ["a spread over the whole input", ring("inset 0 0 0 20px white")],
      ["an offset over the middle", ring("inset 0 30px 0 0 white")],
      ["a blur over the middle", ring("inset 0 0 24px white")],
    ];
    for (const [label, html] of refuses) {
      document.body.innerHTML = html;
      expect(cardControlShown(input()), label).toBe(false);
    }
  });

  it("reads where a pseudo-element of a box over the input is placed", () => {
    // A text field's outline laid over it, of lines drawn by pseudo-elements, as Vuetify's.
    const outline = `<style>
      .field, .field *, .field ::before, .field ::after { box-sizing: border-box }
      .field { position: relative; width: var(--width); font: 16px sans-serif }
      .field.filled { background: rgb(0 0 0 / 0.04) }
      .field input { display: block; width: 100%; padding: 24px 16px 6px; border: 0; margin: 0; background: transparent; font: inherit }
      .outline { position: absolute; top: 0; left: 0; display: flex; width: 100%; height: 100%; contain: layout; pointer-events: none; --border: 1px; --shown: 0.38 }
      .focused .outline { color: rgb(25 118 210); --shown: 1 }
      .error .outline { color: rgb(176 0 32); --shown: 1 }
      .lined .outline::before { content: ""; position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0 solid currentColor; border-bottom-width: var(--border); opacity: var(--shown) }
      .lined .outline::after { content: ""; position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0 solid; border-bottom-width: 2px; transform: scaleX(0) }
      .lined.focused .outline::after { transform: scaleX(1) }
      .outlined.focused .outline { --border: 2px }
      .start, .notch::before, .notch::after, .end { border: 0 solid; opacity: var(--shown) }
      .start { flex: 0 0 12px; border-width: var(--border) 0 var(--border) var(--border) }
      .notch { position: relative; flex: none; max-width: calc(100% - 24px) }
      .notch::before, .notch::after { content: ""; position: absolute; top: 0; left: 0; width: 100%; height: 100% }
      .notch::before { border-top-width: var(--border); opacity: 0 }
      .notch::after { bottom: 0; border-bottom-width: var(--border) }
      .notch label { display: block; padding: 0 4px; font-size: 12px; transform: translateY(-50%) }
      .end { flex: 1; border-width: var(--border) var(--border) var(--border) 0 }
    </style>`;
    const outlined = `<div class="start"></div><div class="notch"><label for="number">Expiry date</label></div><div class="end"></div>`;
    const fills: [string, string][] = [];
    for (const width of [300, 90])
      for (const state of ["", "focused", "error", "focused error"]) {
        for (const variant of ["lined filled", "lined"])
          fills.push([
            `${variant} ${state} at ${width}px`,
            `${outline}<div class="field ${variant} ${state}" style="--width: ${width}px"><input id="number"><div class="outline"></div></div>`,
          ]);
        fills.push([
          `outlined ${state} at ${width}px`,
          `${outline}<div class="field outlined ${state}" style="--width: ${width}px"><input id="number"><div class="outline">${outlined}</div></div>`,
        ]);
      }
    for (const [label, html] of fills) {
      document.body.innerHTML = `<div style="padding: 40px">${html}</div>`;
      expect(cardControlShown(input()), label).toBe(true);
    }
    const placed = (pseudo: string) =>
      `<style>.cover::after { content: ""; position: absolute; ${pseudo} }</style>${over("inset: 0; pointer-events: none")}`;
    const refuses: [string, string][] = [
      [
        "a background over the middle",
        placed("left: 0; top: 10px; width: 300px; height: 20px; background: white"),
      ],
      [
        "a border reaching the middle",
        placed(
          "left: 0; top: 0; width: 300px; height: 100%; border-top: 30px solid white; box-sizing: border-box",
        ),
      ],
      [
        "an outline over the middle",
        placed("left: 0; top: 0; width: 10px; height: 10px; outline: 200px solid white"),
      ],
      [
        "a shadow reaching the middle",
        placed("left: 0; bottom: 0; width: 300px; height: 2px; box-shadow: 0 0 0 30px white"),
      ],
      // Generated text counts wherever its box lies.
      ["text placed beside the middle", placed('content: "4242"; right: 0; bottom: 0')],
      // A pseudo-element in flow is not placed: it counts over the whole box.
      [
        "a line in flow",
        `<style>.cover::after { content: ""; display: block; height: 100%; border-bottom: 2px solid black; box-sizing: border-box }</style>${over("inset: 0; pointer-events: none")}`,
      ],
    ];
    for (const [label, html] of refuses) {
      document.body.innerHTML = html;
      expect(cardControlShown(input()), label).toBe(false);
    }
  });

  it("fills a label drawn as a filled text field around its input, under a ripple over it", () => {
    // As MDC's filled text field: the label draws the field, a ripple and a line over it.
    const filled = `<style>
      .mdc { position: relative; display: inline-flex; box-sizing: border-box; width: 300px; height: 56px; padding: 0 16px; overflow: hidden; background: whitesmoke; border-radius: 4px 4px 0 0 }
      .ripple { position: absolute; inset: 0; pointer-events: none }
      .ripple::before, .ripple::after { content: ""; position: absolute; top: -50%; left: -50%; width: 200%; height: 200%; border-radius: 50%; background: rgb(0 0 0 / 0.87); opacity: 0; pointer-events: none }
      .focused .ripple::before { opacity: 0.12 }
      .floating { position: absolute; left: 16px; top: 50%; transform: translateY(-106%) scale(0.75); transform-origin: left top; pointer-events: none; font: 16px sans-serif; white-space: nowrap }
      .mdc input { width: 100%; height: 100%; box-sizing: border-box; padding: 20px 0 6px; border: 0; margin: 0; background: none; font: 16px sans-serif }
      .line { position: absolute; left: 0; bottom: 0; width: 100% }
      .line::before { content: ""; position: absolute; left: 0; bottom: 0; width: 100%; border-bottom: 1px solid rgb(0 0 0 / 0.42) }
      .line::after { content: ""; position: absolute; left: 0; bottom: 0; width: 100%; border-bottom: 2px solid #6200ee; transform: scaleX(0) }
      .focused .line::after { transform: scaleX(1) }
    </style>`;
    const fills: [string, string][] = [];
    for (const state of ["", " focused"])
      fills.push([
        `a filled text field${state}`,
        `${filled}<label class="mdc${state}"><span class="ripple"></span><span class="floating" id="floating">Card number</span><input id="number" aria-labelledby="floating"><span class="line"></span></label>`,
      ]);
    fills.push([
      "a label with a background and a box over it all",
      `<label style="position: relative; display: block; width: 300px; padding: 8px; background: #f5f5f5">Card number${field}<span style="position: absolute; inset: 0; pointer-events: none"></span></label>`,
    ]);
    for (const [label, html] of fills) {
      document.body.innerHTML = html;
      expect(cardControlShown(input()), label).toBe(true);
    }
    const refuses: [string, string][] = [
      [
        "a box with a background in the label",
        `<label style="position: relative; display: block; width: 300px">Card number${field}<span style="position: absolute; inset: 0; background: white; pointer-events: none"></span></label>`,
      ],
      [
        "a label with a background over an input below it",
        `<label style="display: block; width: 300px; background: white">${field.replace("margin: 0", "margin: 0; position: relative; z-index: -1")}</label>`,
      ],
    ];
    for (const [label, html] of refuses) {
      document.body.innerHTML = html;
      expect(cardControlShown(input()), label).toBe(false);
    }
  });

  it("reads text in a box that reaches the square read by under a pixel as beside it", () => {
    // A narrow field's label, its box ending `overlap` pixels below the top of the square
    // the check reads around the input's middle (8 pixels each way, its points 3.5 off).
    for (const [overlap, shown] of [
      [0.5, true],
      [2, false],
    ] as const) {
      document.body.innerHTML = `<div style="position: relative; width: 300px">${field}
        <div id="label" style="position: absolute; left: 0; top: 0; width: 100%; overflow: hidden; font: 12px/12px sans-serif">Expiry date</div></div>`;
      const middle = input().getBoundingClientRect().height / 2;
      document.getElementById("label")!.style.height = `${middle - 3.5 + overlap}px`;
      expect(cardControlShown(input()), `${overlap}px`).toBe(shown);
    }
  });

  it("reads a border, an outline and a box shadow at the CSS zoom they are drawn at", () => {
    // The input drawn 300 by 40 pixels, its middle points 16.5 to 23.5 pixels down: each
    // line drawn 15 pixels at a zoom of 0.5, and 21 at a zoom of 1.5.
    const zoomed = (zoom: number, length: number, kind: string) => {
      const line =
        kind === "border"
          ? `border-top: ${length}px solid white`
          : kind === "outline"
            ? `outline: ${length}px solid white; outline-offset: -${length}px`
            : "";
      const shadow = `<div style="position: absolute; left: 0; top: -1px; width: 100%; height: 1px; box-shadow: 0 0 0 ${length}px white"></div>`;
      return `<div style="zoom: ${zoom}"><div style="position: relative; width: ${300 / zoom}px">
        <input id="number" type="tel" style="display: block; width: 100%; height: ${40 / zoom}px; margin: 0; box-sizing: border-box">
        ${kind === "shadow" ? shadow : `<div style="position: absolute; inset: 0; pointer-events: none; ${line}"></div>`}</div></div>`;
    };
    for (const kind of ["border", "outline", "shadow"]) {
      document.body.innerHTML = zoomed(0.5, 30, kind);
      expect(cardControlShown(input()), `${kind} at 0.5`).toBe(true);
      document.body.innerHTML = zoomed(1.5, 14, kind);
      expect(cardControlShown(input()), `${kind} at 1.5`).toBe(false);
    }
  });

  it("reads only what clicks find as the page has them without the sheet and the walk", () => {
    // As between the characters typed: the whole check runs before and after.
    for (const events of ["none", "none !important"]) {
      document.body.innerHTML = cover(`pointer-events: ${events}`);
      expect(cardControlShown(input()), events).toBe(false);
      expect(cardControlShown(input(), { unseen: false }), events).toBe(true);
    }
    document.body.innerHTML = cover("");
    expect(cardControlShown(input(), { unseen: false })).toBe(false);
  });
});

describe("what an element around a card input draws over it", () => {
  /** A text field's underline, as of MUI's standard and filled inputs. */
  const underline = `<style>
    .root { position: relative; display: inline-flex; width: 300px; font: 16px/23px sans-serif }
    .root::before { content: "\\00a0"; position: absolute; left: 0; right: 0; bottom: 0; border-bottom: 1px solid rgb(0 0 0 / 0.42); pointer-events: none }
    .root::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; border-bottom: 2px solid #1976d2; transform: scaleX(0); pointer-events: none }
    .root.focused::after { transform: scaleX(1) }
    .filled { background: rgb(0 0 0 / 0.06) }
    .root input { display: block; width: 100%; height: 23px; padding: 4px 0 5px; border: 0; margin: 0; background: none; font: inherit }
    .filled input { padding: 25px 12px 8px }
    .label { position: absolute; left: 0; top: 0; transform: translate(0, 20px); pointer-events: none }
  </style>`;
  /** A control that draws its own background and focus ring, as Tailwind's Catalyst. */
  const control = `<style>
    .control { position: relative; display: block; width: 300px }
    .control::before { content: ""; position: absolute; inset: 1px; border-radius: 7px; background: white; box-shadow: 0 1px 2px rgb(0 0 0 / 0.05) }
    .control::after { content: ""; position: absolute; inset: 0; border-radius: 8px; box-shadow: inset 0 0 0 2px transparent; pointer-events: none }
    .control.focused::after { box-shadow: inset 0 0 0 2px rgb(59 130 246) }
    .control input { position: relative; display: block; width: 100%; padding: 8px 12px; border: 1px solid rgb(9 9 11 / 0.1); border-radius: 8px; margin: 0; background: transparent; box-sizing: border-box; font: 16px sans-serif }
  </style>`;
  /** A wrapper drawn with a background and border, and a focus ring over it by `::after`. */
  const wrapper = `<style>
    .wrap { position: relative; width: 300px; background: white; border: 1px solid #ccc; border-radius: 6px }
    .wrap::after { content: ""; position: absolute; inset: -1px; border: 2px solid transparent; border-radius: 6px; pointer-events: none }
    .wrap.focused::after { border-color: #2563eb }
    .wrap input { display: block; width: 100%; height: 40px; border: 0; margin: 0; padding: 0 12px; background: transparent; box-sizing: border-box }
  </style>`;
  const bare = `<input id="number" type="tel">`;

  it("fills under a text field's underline, a control's own box or a focus ring", () => {
    const cases: [string, string][] = [];
    for (const focused of ["", " focused"]) {
      cases.push(
        [
          `an underline${focused}`,
          `${underline}<div style="position: relative"><label class="label" for="number">Card number</label><div class="root${focused}" style="margin-top: 16px">${bare}</div></div>`,
        ],
        [
          `an underline without a label${focused}`,
          `${underline}<div class="root${focused}">${bare}</div>`,
        ],
        [
          `a filled field${focused}`,
          `${underline}<div class="root filled${focused}">${bare}</div>`,
        ],
        [`a control${focused}`, `${control}<span class="control${focused}">${bare}</span>`],
        [`a wrapper's ring${focused}`, `${wrapper}<div class="wrap${focused}">${bare}</div>`],
      );
    }
    // A clearfix's `" "` draws nothing, over the input or around it.
    const clearfix = `<style>.group::before, .group::after { content: " "; display: table } .group::after { clear: both }</style>`;
    cases.push(
      [
        "a clearfix over the input",
        `${clearfix}<div style="position: relative; width: 300px">${field}<div class="group" style="position: absolute; inset: 0; pointer-events: none"></div></div>`,
      ],
      [
        "a clearfix around the input",
        `${clearfix}<div class="group" style="width: 300px">${field}</div>`,
      ],
    );
    for (const [label, html] of cases) {
      document.body.innerHTML = `<div style="padding: 100px 40px">${html}</div>`;
      expect(cardControlShown(input()), label).toBe(true);
    }
  });

  it("refuses what a pseudo-element of an element around the input draws over it", () => {
    const around = (pseudo: string, inner = field, style = "position: relative") =>
      `<style>.around${pseudo}</style><div class="around" style="width: 300px; ${style}">${inner}</div>`;
    const cases: [string, string][] = [
      [
        "an opaque ::after",
        around(`::after { content: ""; position: absolute; inset: 0; background: white }`),
      ],
      [
        "a no-break space with a background",
        around(`::after { content: "\\a0"; position: absolute; inset: 0; background: white }`),
      ],
      [
        "a wide border",
        around(`::after { content: ""; position: absolute; inset: 0; border: 20px solid white }`),
      ],
      [
        "an inset shadow over the input",
        around(
          `::after { content: ""; position: absolute; inset: 0; box-shadow: inset 0 0 0 20px white }`,
        ),
      ],
      [
        "a ::before over a positioned input",
        around(
          `::before { content: ""; position: absolute; inset: 0; z-index: 1; background: white }`,
          field.replace("margin: 0", "margin: 0; position: relative"),
        ),
      ],
      // Text overflowing a box of no width, over the input's middle.
      [
        "text",
        around(
          `::after { content: "4242"; position: absolute; left: 140px; top: 4px; width: 0; font: 32px/32px monospace; white-space: nowrap }`,
        ),
      ],
      // Its containing block lies further out, so its box is not read.
      [
        "a box placed by an element further out",
        `<div style="position: relative">${around(`::after { content: ""; position: absolute; inset: 0; background: white }`, field, "")}</div>`,
      ],
      // The input at a negative z-index, under the background of the element around it.
      [
        "a background over an input below it",
        `<div style="width: 300px; background: white">${field.replace("margin: 0", "margin: 0; position: relative; z-index: -1")}</div>`,
      ],
    ];
    for (const [label, html] of cases) {
      document.body.innerHTML = html;
      expect(cardControlShown(input()), label).toBe(false);
    }
  });

  it("places a pseudo-element of an element around the input as it scrolls", () => {
    // Scrolled 350 pixels down: a box placed 400 pixels down the content is over the
    // input, and one at its top is past it, though an empty `::before` over the whole view
    // finds the element over the input; a form's control named as that offset does not
    // hide it.
    for (const [tag, named] of [
      ["div", ""],
      ["form", `<input type="hidden" name="scrollTop">`],
    ])
      for (const [top, shown] of [
        ["400px", false],
        ["0", true],
      ] as const) {
        document.body.innerHTML = `<style>
            #around::before { content: ""; position: absolute; left: 0; right: 0; top: 350px; height: 200px }
            #around::after { content: ""; position: absolute; left: 0; right: 0; top: ${top}; height: 60px; background: white }
          </style>
          <${tag} id="around" style="position: relative; overflow: auto; width: 320px; height: 200px">
            <div style="height: 400px"></div>${field.replace("margin: 0", "margin: 10px 0; display: block")}<div style="height: 600px"></div>${named}</${tag}>`;
        Element.prototype.scrollTo.call(document.getElementById("around"), 0, 350);
        expect(cardControlShown(input()), `${tag} ${top}`).toBe(shown);
      }
    // Scrolled from the right, 400 pixels left of where it starts: a box placed 400 pixels
    // left of the start is over the input, and one at the start is past it.
    for (const [left, shown] of [
      ["-400px", false],
      ["0", true],
    ] as const) {
      document.body.innerHTML = `<style>#around::after { content: ""; position: absolute; left: ${left}; top: 0; width: 300px; height: 60px; background: white }</style>
        <div id="around" dir="rtl" style="position: relative; overflow: auto; width: 320px; height: 100px">
          <div style="position: relative; width: 1000px; height: 60px">${field.replace("margin: 0", "margin: 0; position: absolute; left: 300px; top: 10px; width: 280px")}</div></div>`;
      document.getElementById("around")!.scrollLeft = -400;
      expect(cardControlShown(input()), left).toBe(shown);
    }
  });
});
