import { afterEach, describe, expect, it, vi } from "vitest";
import { watchFrameShown } from "./frame-shown";

// Frames in Chromium (ADR 0086). The test page itself runs in Vitest's frame.
const frames: HTMLIFrameElement[] = [];
afterEach(() => {
  for (const element of frames.splice(0)) element.remove();
});

/**
 * A frame of the test page's origin, styled `style`, once its document of `body` loaded.
 */
async function frame(style: string, body = `<input type="password">`): Promise<HTMLIFrameElement> {
  const element = document.createElement("iframe");
  element.setAttribute("style", style);
  element.srcdoc = `<!doctype html><body style="margin:0">${body}</body>`;
  const loaded = new Promise((resolve) =>
    element.addEventListener("load", resolve, { once: true }),
  );
  document.body.append(element);
  frames.push(element);
  await loaded;
  return element;
}

/**
 * The frame's window as a document inside a page of another origin sees it: no frame
 * element to read, so only its observer tells.
 */
function crossOrigin(element: HTMLIFrameElement, more: Record<string, unknown> = {}): Window {
  const view = element.contentWindow!;
  return new Proxy(view, {
    get: (target, key) => {
      if (key === "frameElement") return null;
      if (typeof key === "string" && key in more) return more[key];
      const value: unknown = Reflect.get(target, key);
      // A method runs on the frame's window; a constructor, as its observer's, stays whole.
      return typeof value === "function" && !value.prototype ? value.bind(target) : value;
    },
  });
}

const visible = "width:300px;height:200px;border:0";
const hidden: [string, string][] = [
  ["display: none", "display:none"],
  ["empty", "width:0;height:0;border:0"],
  ["one pixel", "width:1px;height:1px;border:0"],
  ["off-screen", `position:fixed;left:-5000px;top:0;${visible}`],
  ["below the fold", `position:absolute;left:0;top:${innerHeight + 2000}px;${visible}`],
];

describe("whether a frame shows in the tab's page", () => {
  it("always holds for the tab's own page", () => {
    const watch = watchFrameShown(window.top!, () => undefined);
    expect(watch.shown()).toBe(true);
    watch.stop();
  });

  it("reads a frame of the page's own origin from its element, at once", async () => {
    const shown = watchFrameShown((await frame(visible)).contentWindow!, () => undefined);
    expect(shown.shown()).toBe(true);
    shown.stop();
    for (const [, style] of [...hidden, ["visibility: hidden", `visibility:hidden;${visible}`]]) {
      // eslint-disable-next-line no-await-in-loop
      const watch = watchFrameShown((await frame(style!)).contentWindow!, () => undefined);
      expect(watch.shown(), style).toBe(false);
      watch.stop();
    }
  });

  it("leaves out a frame of the page's own origin that an ancestor clips away", async () => {
    const wrapper = document.createElement("div");
    wrapper.setAttribute("style", "max-height:0;overflow:hidden");
    document.body.append(wrapper);
    try {
      const element = await frame(visible);
      wrapper.append(element);
      await new Promise((resolve) => element.addEventListener("load", resolve, { once: true }));
      const changed = vi.fn();
      const watch = watchFrameShown(element.contentWindow!, changed);
      // Its box is whole and in the viewport; the observer's reading tells.
      await vi.waitFor(() => expect(watch.shown()).toBe(false));
      watch.stop();
    } finally {
      wrapper.remove();
    }
  });

  it("reads a frame inside a page of another origin from its observer", async () => {
    const element = await frame(visible);
    const watch = watchFrameShown(crossOrigin(element), () => undefined);
    // Nothing is known before the observer's first reading.
    expect(watch.shown()).toBe(false);
    await vi.waitFor(() => expect(watch.shown()).toBe(true));
    watch.stop();
    for (const [label, style] of hidden) {
      // eslint-disable-next-line no-await-in-loop
      const other = watchFrameShown(crossOrigin(await frame(style)), () => undefined);
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(other.shown(), label).toBe(false);
      other.stop();
    }
  });

  it("says when a hidden frame shows, and when it hides again", async () => {
    const element = await frame("display:none");
    const changed = vi.fn();
    const watch = watchFrameShown(crossOrigin(element), changed);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(changed).not.toHaveBeenCalled();
    element.setAttribute("style", visible);
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(watch.shown()).toBe(true);
    // Shrunk to a pixel, it stays in the viewport: the resize tells.
    element.setAttribute("style", "width:1px;height:1px;border:0");
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
    expect(watch.shown()).toBe(false);
    watch.stop();
  });

  it("with visibility tracked, leaves out a frame the page around it covers", async () => {
    // The observer's version 2 reads the frame as covered from inside it, as it would a
    // frame of another origin; such a frame, drawn in a process of its own, cannot be
    // made by the test's one server, so a frame of its origin stands for it.
    const element = await frame(visible);
    const box = element.getBoundingClientRect();
    const cover = document.createElement("div");
    cover.setAttribute(
      "style",
      `position:absolute;left:${box.left + scrollX}px;top:${box.top + scrollY}px;` +
        `width:${box.width}px;height:${box.height}px;background:white`,
    );
    document.body.append(cover);
    try {
      const tracked = watchFrameShown(crossOrigin(element), () => undefined, { visible: true });
      const plain = watchFrameShown(crossOrigin(element), () => undefined);
      // Unread until its first reading, then covered.
      expect(tracked.shown()).toBe(false);
      await tracked.read;
      await vi.waitFor(() => expect(plain.shown()).toBe(true));
      expect(tracked.shown()).toBe(false);
      // By its area alone, as once the browser cannot confirm it visible, it shows: the
      // documents around it read the cover then (ADR 0035 amendment of 2026-12-19).
      expect(tracked.shown({ area: true })).toBe(true);
      plain.stop();
      // Uncovered, it shows at the observer's next reading.
      cover.remove();
      await vi.waitFor(() => expect(tracked.shown()).toBe(true));
      tracked.stop();
    } finally {
      cover.remove();
    }
  });

  it("reads the part of a clipped frame in view, afresh after a scroll", async () => {
    // A wrapper 10 pixels tall shows the top of the frame: the observer still reads it as
    // visible, and only its area says how little of it shows.
    const wrapper = document.createElement("div");
    wrapper.setAttribute("style", "height:10px;overflow:hidden");
    document.body.append(wrapper);
    try {
      const element = await frame(visible);
      wrapper.append(element);
      await new Promise((resolve) => element.addEventListener("load", resolve, { once: true }));
      const watch = watchFrameShown(crossOrigin(element), () => undefined, { visible: true });
      expect(watch.reading()).toBeUndefined();
      await watch.read;
      expect(watch.shown()).toBe(true);
      expect(watch.reading()).toMatchObject({
        area: { top: 0, height: 10, width: 300 },
        visible: true,
      });
      // Scrolled within the wrapper, the area moves without crossing a threshold, so only
      // a fresh reading tells, in the frame viewport's coordinates. The observer reads the
      // frame's root element, as tall as its one input, and the input asked for.
      const input = element.contentDocument!.querySelector("input")!;
      expect(watch.reading(input)).toBeUndefined();
      wrapper.scrollTop = 5;
      await watch.fresh([input]);
      expect(watch.reading()?.area).toMatchObject({ top: 5, height: 10 });
      expect(watch.reading(input)?.area).toMatchObject({ top: 5, height: 10 });
      // A later reading reads only the elements it asks for.
      await watch.fresh();
      expect(watch.reading(input)).toBeUndefined();
      watch.stop();
      // The tab's own page has no reading.
      const top = watchFrameShown(window.top!, () => undefined);
      expect(top.reading()).toBeUndefined();
      await top.fresh();
      top.stop();
    } finally {
      wrapper.remove();
    }
  });

  it("reads an input apart from a root element that does not hold it", async () => {
    // A root element as tall as the frame's viewport, whose content scrolls past it.
    const tall = await frame(
      visible,
      `<style>html, body { height: 100%; margin: 0 }</style><div style="height: 650px"></div>` +
        `<input id="number" style="width: 100px; height: 30px"><div style="height: 100px"></div>`,
    );
    const watch = watchFrameShown(crossOrigin(tall), () => undefined, { visible: true });
    await watch.read;
    expect(watch.shown()).toBe(true);
    const input = tall.contentDocument!.getElementById("number")!;
    input.scrollIntoView({ block: "center" });
    const box = input.getBoundingClientRect();
    await watch.fresh([input]);
    // The root element left the view; the input read in view keeps the frame shown.
    expect(watch.reading()?.area.height).toBe(0);
    expect(watch.shown()).toBe(true);
    expect(watch.reading(input)).toMatchObject({
      area: { top: box.top, height: box.height },
      visible: true,
    });
    watch.stop();
    // Absolutely placed content: the root element has no box to read as visible.
    const placed = await frame(
      visible,
      `<div style="position: absolute; top: 150px; left: 10px">` +
        `<input id="number" style="width: 100px; height: 30px"></div>`,
    );
    const other = watchFrameShown(crossOrigin(placed), () => undefined, { visible: true });
    await other.read;
    expect(other.shown()).toBe(true);
    expect(other.reading()?.visible).toBe(false);
    const inner = placed.contentDocument!.getElementById("number")!;
    await other.fresh([inner]);
    expect(other.reading(inner)).toMatchObject({ area: { top: 150 }, visible: true });
    other.stop();
  });

  it("reads an input covered by what its frame draws over it as not visible", async () => {
    const element = await frame(
      visible,
      `<div style="position: relative; width: 200px"><input id="number" ` +
        `style="width: 200px; height: 30px; box-sizing: border-box; padding-right: 40px">` +
        `<span style="position: absolute; right: 4px; top: 4px; width: 30px; height: 20px; ` +
        `background: red; pointer-events: none"></span></div>`,
    );
    const watch = watchFrameShown(crossOrigin(element), () => undefined, { visible: true });
    await watch.read;
    const input = element.contentDocument!.getElementById("number")!;
    await watch.fresh([input]);
    // The root element's reading still says the page around the frame covers none of it.
    expect(watch.reading()?.visible).toBe(true);
    expect(watch.reading(input)).toMatchObject({ area: { height: 30 }, visible: false });
    watch.stop();
  });

  it("with visibility tracked, never shows a frame where the browser cannot track it", async () => {
    const element = await frame(visible);
    // A browser whose observer entries say nothing of visibility.
    const watch = watchFrameShown(
      crossOrigin(element, { IntersectionObserverEntry: function Entry() {} }),
      () => undefined,
      { visible: true },
    );
    // It makes no observer to wait for.
    await watch.read;
    expect(watch.shown()).toBe(false);
    watch.stop();
    const tracked = watchFrameShown(crossOrigin(element), () => undefined, { visible: true });
    await vi.waitFor(() => expect(tracked.shown()).toBe(true));
    tracked.stop();
  });
  it("with visibility tracked, leaves out a frame its own origin's page masks or clips", async () => {
    // The observer reads neither a mask nor a polygon's shape around the frame (finding 1
    // of the review of 2026-12-11): the frame element and its wrapper are read instead.
    const polygon = "clip-path: polygon(0 0, 100% 0, 100% 10%, 0 10%)";
    const cases: [string, string, string, boolean][] = [
      ["plain", "", "", true],
      ["an inset clip on the frame", "", "clip-path: inset(0 0 20px 0)", true],
      ["a rect() clip on a wrapper", "clip-path: rect(0 300px 150px 0)", "", true],
      ["a mask on the frame", "", "mask-image: linear-gradient(transparent, transparent)", false],
      [
        "a mask on a wrapper",
        "-webkit-mask-image: linear-gradient(black 10%, transparent 10%)",
        "",
        false,
      ],
      [
        "a mask box image",
        "-webkit-mask-box-image: linear-gradient(transparent, transparent)",
        "",
        false,
      ],
      ["a polygon on the frame", "", polygon, false],
      ["a polygon on a wrapper", polygon, "", false],
      ["a circle on a wrapper", "clip-path: circle(20px at 300px 0)", "", false],
      ["an SVG clip path", "clip-path: url(#nothing)", "", false],
    ];
    for (const [label, around, own, shown] of cases) {
      const wrapper = document.createElement("div");
      wrapper.setAttribute("style", `width: 300px; ${around}`);
      document.body.append(wrapper);
      // eslint-disable-next-line no-await-in-loop
      const element = await frame(`${visible}; ${own}`);
      wrapper.append(element);
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => element.addEventListener("load", resolve, { once: true }));
      const watch = watchFrameShown(element.contentWindow!, () => undefined, { visible: true });
      // eslint-disable-next-line no-await-in-loop
      await watch.read;
      expect(watch.shown(), label).toBe(shown);
      watch.stop();
      // Without visibility tracked, as for generation, only its box is read.
      const plain = watchFrameShown(element.contentWindow!, () => undefined);
      expect(plain.shown(), label).toBe(true);
      plain.stop();
      wrapper.remove();
    }
  });
});
