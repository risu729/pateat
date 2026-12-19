import { afterEach, describe, expect, it } from "vitest";
import { MIN_CARD_INPUT_PX } from "./card-shown";
import { frameAreaOf, frameAreaShown, showTogether, type FrameArea } from "./frame-covered";

// ADR 0035 amendment of 2026-12-19: what a document around a frame reads of it once the
// browser could not confirm that the frame is visible, in Chromium. The frames are of the
// test page's origin, which the reading treats as any other.

const added: Element[] = [];
afterEach(() => {
  for (const element of added.splice(0)) element.remove();
  document.documentElement.removeAttribute("style");
});

/** Appends `html`'s element to `into` (the body unless given), removed after the test. */
function add(html: string, into: Element = document.body): HTMLElement {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  const element = holder.firstElementChild as HTMLElement;
  into.append(element);
  added.push(element);
  return element;
}

/** A frame at the page's top left, styled `style`, once its document of `body` loaded. */
async function frame(
  style: string,
  body = `<input id="number" style="position: absolute; left: 20px; top: 30px; width: 200px; height: 24px; box-sizing: border-box">`,
  parent: Document = document,
): Promise<HTMLIFrameElement> {
  // oxlint-disable-next-line react/iframe-missing-sandbox -- a frame of the page, as a shop's
  const element = parent.createElement("iframe");
  element.setAttribute("style", `position: absolute; left: 0; top: 0; ${style}`);
  element.srcdoc = `<!doctype html><body style="margin: 0">${body}</body>`;
  const loaded = new Promise((resolve) =>
    element.addEventListener("load", resolve, { once: true }),
  );
  parent.body.append(element);
  if (parent === document) added.push(element);
  await loaded;
  return element;
}

/** The area of the frame's card number input, as the frame sends it. */
const areaOf = (element: HTMLIFrameElement): FrameArea =>
  frameAreaOf(element.contentWindow!, [element.contentDocument!.getElementById("number")!])!;

const BASE = "width: 300px; height: 100px; border: 0";

describe("a frame element read for the frame's inputs", () => {
  it("answers the inputs' boxes in its own viewport, past its border and padding", async () => {
    const element = await frame(`${BASE}; border: 5px solid; padding: 7px`);
    expect(frameAreaShown(element, areaOf(element))).toEqual({
      boxes: [{ left: 32, top: 42, right: 232, bottom: 66 }],
      width: innerWidth,
      height: innerHeight,
    });
  });

  it("refuses inputs something drawn covers, but not a layer that draws nothing", async () => {
    const element = await frame(BASE);
    const area = areaOf(element);
    // A layer over the whole page that lets clicks through and draws nothing, as some
    // extensions keep, last in the root element at the highest z-index.
    add(
      `<div style="position: fixed; inset: 0; z-index: 2147483647; pointer-events: none"></div>`,
      document.documentElement,
    );
    expect(frameAreaShown(element, area)).toMatchObject({ boxes: [expect.any(Object)] });
    // A cover over the input that lets clicks through but draws, and an image or a frame.
    for (const cover of [
      `<div style="position: absolute; left: 10px; top: 20px; width: 260px; height: 50px; background: white; pointer-events: none"></div>`,
      `<img alt="" style="position: absolute; left: 10px; top: 20px; width: 260px; height: 50px">`,
      `<iframe style="position: absolute; left: 10px; top: 20px; width: 260px; height: 50px; border: 0"></iframe>`,
    ]) {
      const over = add(cover);
      expect(frameAreaShown(element, area), cover).toBe("covered");
      over.remove();
    }
    // A cover beside the input, over another part of the frame, does not count.
    add(
      `<div style="position: absolute; left: 0; top: 70px; width: 300px; height: 30px; background: white"></div>`,
    );
    expect(frameAreaShown(element, area)).toMatchObject({ boxes: [expect.any(Object)] });
  });

  it("refuses a frame turned, scaled or skewed, but not one moved", async () => {
    for (const [style, expected] of [
      ["transform: translate(10px, 5px)", { boxes: [{ left: 30, top: 35 }] }],
      ["translate: 10px 5px", { boxes: [{ left: 30, top: 35 }] }],
      ["transform: rotate(10deg)", "transformed"],
      ["rotate: 1deg", "transformed"],
      ["transform: scale(1.5)", "transformed"],
      ["scale: 0.9", "transformed"],
      ["transform: skewX(10deg)", "transformed"],
      ["transform: perspective(100px) translateZ(20px)", "transformed"],
      ["offset-path: path('M 0 0 L 10 10')", "transformed"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one frame at a time
      const element = await frame(`${BASE}; ${style}`);
      const shown = frameAreaShown(element, areaOf(element));
      if (typeof expected === "string") expect(shown, style).toBe(expected);
      else
        expect(shown, style).toMatchObject({ boxes: [expect.objectContaining(expected.boxes[0])] });
      element.remove();
    }
    // A wrapper around the frame counts as the frame element itself does.
    const wrapper = add(`<div style="transform: rotate(180deg)"></div>`);
    const inside = await frame(BASE, undefined);
    wrapper.append(inside);
    await new Promise((resolve) => inside.addEventListener("load", resolve, { once: true }));
    expect(frameAreaShown(inside, areaOf(inside))).toBe("transformed");
  });

  it("refuses a frame drawn through a filter or a blend", async () => {
    for (const style of ["filter: blur(1px)", "filter: invert(1)", "mix-blend-mode: screen"]) {
      // oxlint-disable-next-line no-await-in-loop -- one frame at a time
      const element = await frame(`${BASE}; ${style}`);
      expect(frameAreaShown(element, areaOf(element)), style).toBe("filtered");
      element.remove();
    }
    document.documentElement.style.filter = "grayscale(1)";
    const element = await frame(BASE);
    expect(frameAreaShown(element, areaOf(element))).toBe("filtered");
  });

  it("refuses a frame inside an SVG drawing, scaled by its viewBox or not", async () => {
    for (const [size, viewBox] of [
      ['width="30" height="10"', "0 0 300 100"],
      ['width="300" height="100"', "0 0 300 100"],
    ] as const) {
      const svg = add(
        `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="${viewBox}" preserveAspectRatio="none" style="position: absolute; left: 0; top: 0"><foreignObject width="300" height="100"></foreignObject></svg>`,
      );
      // oxlint-disable-next-line no-await-in-loop -- one frame at a time
      const element = await frame(BASE, undefined);
      svg.querySelector("foreignObject")!.append(element);
      // oxlint-disable-next-line no-await-in-loop -- one frame at a time
      await new Promise((resolve) => element.addEventListener("load", resolve, { once: true }));
      // No style the check reads shows the scaling.
      for (let at: Element | null = element; at; at = at.parentElement)
        expect(getComputedStyle(at).transform, size).toBe("none");
      expect(frameAreaShown(element, areaOf(element)), size).toBe("transformed");
      svg.remove();
    }
  });

  it("reads the elements of a shadow tree around the slot that shows the frame", async () => {
    /** A frame in a host's own tree, shown by the slot in the host's shadow tree `around`. */
    const slotted = async (around: string) => {
      const host = add(`<x-card></x-card>`);
      host.attachShadow({ mode: "open" }).innerHTML = around;
      const element = await frame(BASE);
      const loaded = new Promise((resolve) =>
        element.addEventListener("load", resolve, { once: true }),
      );
      host.append(element);
      await loaded;
      return element;
    };
    const plain = await slotted(`<div><slot></slot></div>`);
    expect(frameAreaShown(plain, areaOf(plain))).toEqual({
      boxes: [{ left: 20, top: 30, right: 220, bottom: 54 }],
      width: innerWidth,
      height: innerHeight,
    });
    plain.remove();
    for (const around of [
      // Mirrored, so its input is drawn where the page may put something else.
      `<div style="transform: scaleX(-1)"><slot></slot></div>`,
      `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100" style="position: absolute; left: 0; top: 0"><g transform="translate(300 0) scale(-1 1)"><foreignObject width="300" height="100"><slot></slot></foreignObject></g></svg>`,
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one frame at a time
      const element = await slotted(around);
      expect(frameAreaShown(element, areaOf(element)), around).toBe("transformed");
      element.remove();
    }
  });

  it("moves the boxes by the frame element's CSS zoom, and refuses one resized since read", async () => {
    // A zoom of 2 draws the frame's viewport of 300 by 100 pixels at 600 by 200 here.
    const zoomed = await frame(`${BASE}; zoom: 2`);
    expect(zoomed.contentWindow!.innerWidth).toBe(300);
    expect(frameAreaShown(zoomed, areaOf(zoomed))).toMatchObject({
      boxes: [{ left: 40, top: 60, right: 440, bottom: 108 }],
    });
    zoomed.remove();
    // The input lies 20 pixels from the frame's right edge: once the page widens the frame
    // after the frame read where it lies, its box there is no longer where it was read, and
    // a cover over where it lies now would not be seen at the box scaled to the new width.
    const element = await frame(
      BASE,
      `<input id="number" style="position: absolute; right: 20px; top: 30px; width: 100px; height: 24px; box-sizing: border-box">`,
    );
    const area = areaOf(element);
    element.style.width = "390px";
    // The page lays the frame out again before the frame reads where its input lies now.
    expect(element.getBoundingClientRect().width).toBe(390);
    add(
      `<div style="position: absolute; left: 310px; top: 20px; width: 90px; height: 50px; background: white"></div>`,
    );
    expect(frameAreaShown(element, area)).toBe("resized");
    expect(frameAreaShown(element, areaOf(element))).toBe("covered");
    // A pixel of rounding either way is not a resize.
    element.style.width = "300.6px";
    expect(frameAreaShown(element, area)).toMatchObject({ boxes: [expect.any(Object)] });
  });

  it("refuses an input's box smaller than the least size once translated", async () => {
    // At a zoom of a quarter, the input of 24 pixels is 6 here.
    const element = await frame(`${BASE}; zoom: 0.25`);
    expect(24 * 0.25).toBeLessThan(MIN_CARD_INPUT_PX);
    expect(frameAreaShown(element, areaOf(element))).toBe("tiny");
  });

  it("refuses unless every input has a point in its viewport", async () => {
    const element = await frame(`${BASE}; top: ${innerHeight + 100}px`);
    expect(frameAreaShown(element, areaOf(element))).toBe("out-of-view");
    element.remove();
    // Two inputs, one in the viewport and one below it.
    const tall = await frame(
      `width: 300px; height: ${innerHeight + 200}px; border: 0`,
      `<input id="number" style="position: absolute; left: 20px; top: 30px; width: 200px; height: 24px">
       <input id="cvc" style="position: absolute; left: 20px; top: ${innerHeight + 100}px; width: 200px; height: 24px">`,
    );
    const both = (inner: HTMLIFrameElement) =>
      frameAreaOf(inner.contentWindow!, [
        inner.contentDocument!.getElementById("number")!,
        inner.contentDocument!.getElementById("cvc")!,
      ])!;
    expect(frameAreaShown(tall, both(tall))).toBe("out-of-view");
    tall.remove();
  });

  it("brings inputs that fit in the view together into it, once each was centred", async () => {
    // A frame as tall as most of the view, below a page taller than it, its inputs at its
    // top and bottom: centring the last one leaves the first above the view.
    const height = Math.floor(innerHeight * 0.9);
    add(`<div style="height: ${innerHeight * 3}px"></div>`);
    const element = await frame(
      `width: 300px; height: ${height}px; border: 0; top: ${innerHeight}px`,
      `<input id="number" style="position: absolute; left: 20px; top: 10px; width: 200px; height: 24px">
       <input id="cvc" style="position: absolute; left: 20px; top: ${height - 40}px; width: 200px; height: 24px">`,
    );
    const inner = element.contentDocument!;
    const inputs = [inner.getElementById("number")!, inner.getElementById("cvc")!];
    inputs[1]!.scrollIntoView({ block: "center", behavior: "instant" });
    const area = () => frameAreaOf(element.contentWindow!, inputs)!;
    expect(frameAreaShown(element, area())).toBe("out-of-view");
    showTogether(inputs);
    expect(frameAreaShown(element, area())).toMatchObject({
      boxes: [expect.any(Object), expect.any(Object)],
    });
    scrollTo(0, 0);
  });

  it("sends no area for more inputs than it may send", async () => {
    const element = await frame(BASE);
    const number = element.contentDocument!.getElementById("number")!;
    expect(
      frameAreaOf(
        element.contentWindow!,
        Array.from({ length: 48 }, () => number),
      ),
    ).toEqual(expect.objectContaining({ boxes: expect.any(Array) }));
    expect(
      frameAreaOf(
        element.contentWindow!,
        Array.from({ length: 49 }, () => number),
      ),
    ).toBe(undefined);
  });

  it("translates the boxes through two frames, read in each document around them", async () => {
    // The page holds a frame (border 4, padding 6) that holds the card frame (left 50,
    // top 40, border 2) whose input lies at (20, 30) in its viewport.
    const outer = await frame(`width: 500px; height: 300px; border: 4px solid; padding: 6px`, "");
    const inner = await frame(
      `left: 50px; top: 40px; width: 300px; height: 100px; border: 2px solid`,
      undefined,
      outer.contentDocument!,
    );
    const middle = frameAreaShown(inner, areaOf(inner));
    expect(middle).toMatchObject({ boxes: [{ left: 72, top: 72, right: 272, bottom: 96 }] });
    const top = frameAreaShown(outer, middle as FrameArea);
    expect(top).toMatchObject({ boxes: [{ left: 82, top: 82, right: 282, bottom: 106 }] });
    // A cover in the page over that spot refuses the inputs; one in the middle document
    // over the same spot of its own viewport, which lies elsewhere, refuses them there.
    const over = add(
      `<div style="position: absolute; left: 80px; top: 80px; width: 210px; height: 30px; background: white"></div>`,
    );
    expect(frameAreaShown(outer, middle as FrameArea)).toBe("covered");
    over.remove();
    const between = outer.contentDocument!.createElement("div");
    between.setAttribute(
      "style",
      "position: absolute; left: 70px; top: 70px; width: 210px; height: 30px; background: white",
    );
    outer.contentDocument!.body.append(between);
    expect(frameAreaShown(inner, areaOf(inner))).toBe("covered");
    expect(frameAreaShown(outer, middle as FrameArea)).toMatchObject({
      boxes: [expect.any(Object)],
    });
  });
});
