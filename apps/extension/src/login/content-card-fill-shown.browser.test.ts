import { describe, expect, it, vi } from "vitest";
import type { CardDocumentCause, CardDocumentResult, CardFillInput } from "./card-fill-wire";
import { installCardFillContent } from "./content-card-fill";
import {
  blob,
  byId,
  cardFillPages,
  cleanups,
  frame,
  sent,
  TOP,
  typed,
  value,
} from "./content-card-fill-fixture";

// ADR 0035 amendment of 2026-12-11: a document's side of the popup's card Fill refuses an
// input or a frame that does not show, on synthetic pages in Chromium
// (`content-card-fill-fixture.ts`), and names where it stopped and which check failed
// (`cause`), which the worker logs.

vi.mock("wxt/browser", async () => (await import("./content-card-fill-fixture")).browserMock);
vi.mock(
  "../messaging/protocol",
  async () => (await import("./content-card-fill-fixture")).protocolMock,
);

const install = cardFillPages(installCardFillContent);

/** The refusal of an input or a frame that does not show, by where and why it stopped. */
const hidden = (cause: CardDocumentCause): CardDocumentResult => ({
  ok: false,
  reason: "input-hidden",
  cause,
});
/** The card number's input does not show in the first pass over the inputs. */
const numberHidden = (check: CardDocumentCause["check"]) =>
  hidden({ stage: "show", input: "card-number", check });

describe("the popup's card Fill of inputs that do not show", () => {
  it("refuses a hidden, transparent, tiny or covered input, and fills nothing", async () => {
    const page = (number: string) =>
      `<form><div style="position: relative">${number}</div>
        <input id="cvc" type="text" maxlength="3"></form>`;
    // One the page's locators cannot see is not found at all.
    const missing = { ok: false, reason: "input-missing" } as const;
    for (const [html, expected] of [
      [
        page(`<input id="number" type="tel" style="visibility: hidden">`),
        { ...missing, cause: { stage: "find", input: "card-number", check: "not-fit" } },
      ],
      [
        page(`<div style="opacity: 0"><input id="number" type="tel"></div>`),
        numberHidden("transparent"),
      ],
      [
        page(
          `<input id="number" type="tel" style="width: 4px; height: 4px; padding: 0; border: 0">`,
        ),
        numberHidden("tiny"),
      ],
      [
        page(`<div style="overflow: hidden; height: 3px"><input id="number" type="tel"></div>`),
        numberHidden("clipped"),
      ],
      [
        page(`<input id="number" type="tel" style="width: 200px; height: 24px">
        <div style="position: absolute; inset: 0; background: white"></div>`),
        numberHidden("covered"),
      ],
      // A cover that lets clicks through, and an opaque label of the input over it.
      [
        page(`<input id="number" type="tel" style="width: 200px; height: 24px">
        <div style="position: absolute; inset: 0; background: white; pointer-events: none"></div>`),
        numberHidden("covered"),
      ],
      [
        page(`<input id="number" type="tel" style="width: 200px; height: 24px">
        <label for="number" style="position: absolute; inset: 0; background: white"></label>`),
        numberHidden("covered"),
      ],
    ] as const) {
      document.body.innerHTML = html;
      // oxlint-disable-next-line no-await-in-loop -- one page at a time
      const { result } = await install(window, TOP).fill([
        { field: "card-number", target: byId("number") },
        { field: "card-code", target: byId("cvc") },
      ]);
      expect(result, html).toEqual(expected);
      expect(value(window, "number")).toBe("");
      expect(value(window, "cvc")).toBe("");
      for (const cleanup of cleanups.splice(0)) cleanup();
    }
    expect(sent).toEqual([]);
  });

  it("refuses an input scrolling cannot bring into view, and fills nothing", async () => {
    const tall = `<div style="height: 3000px"></div>`;
    const cases: [string, string, () => void, CardDocumentCause["check"]][] = [
      [
        "fixed below the viewport",
        `${tall}<input id="number" type="tel" style="position: fixed; top: 120vh">`,
        () => undefined,
        "out-of-view",
      ],
      [
        "before the page's start on a scrolled page",
        `${tall}<input id="number" type="tel" style="position: absolute; top: -50px">`,
        () => window.scrollTo(0, 1000),
        "out-of-view",
      ],
      [
        "far right under overflow-x: hidden",
        `${tall}<input id="number" type="tel" style="position: absolute; left: 5000px; top: 10px">`,
        () => document.documentElement.setAttribute("style", "overflow-x: hidden"),
        "clipped",
      ],
      [
        "under a filter of opacity 0",
        `<div style="filter: opacity(0)"><input id="number" type="tel"></div>`,
        () => undefined,
        "transparent",
      ],
    ];
    for (const [label, number, arrange, check] of cases) {
      document.body.innerHTML = `<form><input id="cvc" type="text" maxlength="3">${number}</form>`;
      arrange();
      // oxlint-disable-next-line no-await-in-loop -- one page at a time
      const { result } = await install(window, TOP).fill([
        { field: "card-number", target: byId("number") },
        { field: "card-code", target: byId("cvc") },
      ]);
      expect(result, label).toEqual(numberHidden(check));
      expect(value(window, "number"), label).toBe("");
      expect(value(window, "cvc"), label).toBe("");
      // The page is not left scrolled sideways.
      expect(window.scrollX, label).toBe(0);
      for (const cleanup of cleanups.splice(0)) cleanup();
      document.documentElement.removeAttribute("style");
      window.scrollTo(0, 0);
    }
    expect(sent).toEqual([]);
  });

  it("refuses a frame the page around it covers, or too small for its inputs", async () => {
    // Blob frames share the test's origin: the parent's side of a frame of another origin,
    // drawn in a process of its own, is read the same way by Chromium's observer but is
    // not run here.
    const inputs = `<input id="number" type="tel" style="width: 200px">
      <input id="cvc" type="text" maxlength="3" style="width: 200px">`;
    const covered = await frame(document, blob(inputs), "width: 300px; height: 80px");
    const cover = document.createElement("div");
    cover.setAttribute(
      "style",
      "position: absolute; left: 0; top: 0; width: 400px; height: 120px; background: white",
    );
    document.body.append(cover);
    const fill = (view: Window) =>
      install(view, "https://js.pay.example").fill([
        { field: "card-number", target: byId("number") },
        { field: "card-code", target: byId("cvc") },
      ]);
    // The browser's visibility tracking reads the frame as not shown before any input.
    expect((await fill(covered.contentWindow!)).result).toEqual(
      hidden({ stage: "frame", check: "frame-hidden" }),
    );
    cover.remove();
    expect((await fill(covered.contentWindow!)).result).toEqual({ ok: true });
    for (const [style, expected] of [
      ["width: 300px; height: 6px", hidden({ stage: "frame", check: "frame-small" })],
      ["width: 120px; height: 80px", numberHidden("not-whole")],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one frame at a time
      const small = await frame(document, blob(inputs), style);
      // oxlint-disable-next-line no-await-in-loop -- one frame at a time
      expect((await fill(small.contentWindow!)).result, style).toEqual(expected);
      expect(value(small.contentWindow!, "number"), style).toBe("");
    }
  });

  it("refuses a frame the page around it clips, and scrolls one it can into view", async () => {
    // The observer reads such a frame as visible, with a smaller area in view (B1 of the
    // review of 2026-12-11; a frame of another origin was checked the same way in Chromium).
    const inputs = `<div style="height: 250px"></div>
      <input id="number" type="tel" style="width: 200px; height: 24px">
      <input id="cvc" type="text" maxlength="3" style="width: 200px; height: 24px">`;
    const fill = (view: Window) =>
      install(view, "https://js.pay.example").fill([
        { field: "card-number", target: byId("number") },
        { field: "card-code", target: byId("cvc") },
      ]);
    const cases: [string, string, string][] = [
      ["a wrapper 10 pixels tall", "height: 10px; overflow: hidden", ""],
      ["a clip-path on the frame", "", "clip-path: inset(0 0 290px 0)"],
      ["a clip-path on a wrapper", "clip-path: inset(0 0 290px 0)", ""],
    ];
    for (const [label, wrapper, clip] of cases) {
      const around = document.createElement("div");
      around.setAttribute("style", wrapper);
      document.body.append(around);
      // oxlint-disable-next-line no-await-in-loop -- one frame at a time
      const clipped = await frame(
        document,
        blob(inputs),
        `width: 300px; height: 330px; ${clip}`,
        around,
      );
      // oxlint-disable-next-line no-await-in-loop -- one frame at a time
      expect((await fill(clipped.contentWindow!)).result, label).toEqual(
        numberHidden("outside-frame"),
      );
      expect(value(clipped.contentWindow!, "number"), label).toBe("");
      around.remove();
    }
    expect(sent).toEqual([]);
    // A box the person can scroll is scrolled to bring the inputs into the tab's view.
    const scrolling = document.createElement("div");
    scrolling.setAttribute("style", "height: 200px; overflow: auto");
    scrolling.innerHTML = `<div style="height: 100px"></div>`;
    document.body.append(scrolling);
    const below = await frame(document, blob(inputs), "width: 300px; height: 330px", scrolling);
    expect((await fill(below.contentWindow!)).result).toEqual({ ok: true });
    expect(value(below.contentWindow!, "number")).toBe("4111111111111111");
    expect(value(below.contentWindow!, "cvc")).toBe("123");
    expect(scrolling.scrollTop).toBeGreaterThan(0);
  });

  it("refuses a frame's input its frame covers, or a frame its page masks or clips to a shape", async () => {
    // The frame's root element reads as visible, so its cover is found inside the frame.
    const covered = await frame(
      document,
      blob(`<div style="position: relative; width: 200px">
        <input id="number" type="tel" style="width: 200px; height: 24px; display: block">
        <div style="position: absolute; inset: 0; background: white; pointer-events: none"></div></div>
        <input id="cvc" type="text" maxlength="3" style="width: 200px">`),
      "width: 300px; height: 80px",
    );
    const fill = (view: Window) =>
      install(view, "https://js.pay.example").fill([
        { field: "card-number", target: byId("number") },
        { field: "card-code", target: byId("cvc") },
      ]);
    expect((await fill(covered.contentWindow!)).result).toEqual(numberHidden("covered"));
    covered.remove();
    // The page around a frame of its origin, read from the frame elements.
    const inputs = `<input id="number" type="tel" style="width: 200px">
      <input id="cvc" type="text" maxlength="3" style="width: 200px">`;
    for (const style of [
      "mask-image: linear-gradient(black 30%, transparent 30%)",
      "clip-path: polygon(0 0, 100% 0, 100% 30%, 0 30%)",
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one frame at a time
      const masked = await frame(document, blob(inputs), `width: 300px; height: 80px; ${style}`);
      // oxlint-disable-next-line no-await-in-loop -- one frame at a time
      expect((await fill(masked.contentWindow!)).result, style).toEqual(
        hidden({ stage: "frame", check: "frame-hidden" }),
      );
      expect(value(masked.contentWindow!, "number"), style).toBe("");
      masked.remove();
    }
    expect(sent).toEqual([]);
  });

  it("chooses a brand's radio button of the card's own form, and only one that shows", async () => {
    const radios = (form: string, style = "") => `<fieldset>
        <label style="${style}"><input type="radio" name="cardType" value="VI"> Visa</label>
        <label><input type="radio" name="cardType" value="MC"> MasterCard</label></fieldset>
        ${form}`;
    document.body.innerHTML = `<form id="other">${radios("")}</form>
      <form id="pay">${radios(`<input id="number" type="tel"><input id="cvc" maxlength="3">`)}</form>`;
    const inputs: CardFillInput[] = [
      { field: "card-brand", target: { by: "name", value: "cardType" } },
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
    ];
    const checked = (form: string) =>
      [...document.querySelectorAll<HTMLInputElement>(`#${form} input[type=radio]`)].map(
        (radio) => radio.checked,
      );
    const filled = install(window, TOP);
    const { fillId, result } = await filled.fill(inputs);
    expect(result).toEqual({ ok: true });
    expect(checked("pay")).toEqual([true, false]);
    expect(checked("other")).toEqual([false, false]);
    // Taken back as a person's choice is: the page hears it.
    const heard: string[] = [];
    for (const type of ["input", "change"])
      document.addEventListener(type, (event) => {
        const target = event.target as HTMLInputElement;
        if (target.type === "radio") heard.push(`${type} ${target.value}`);
      });
    await filled.clear(fillId);
    expect(checked("pay")).toEqual([false, false]);
    expect(heard).toEqual(["input VI", "change VI"]);
    // Only MasterCard's button shows: the Visa card fills nothing.
    for (const cleanup of cleanups.splice(0)) cleanup();
    document.body.innerHTML = `<form id="pay">${radios(
      `<input id="number" type="tel"><input id="cvc" maxlength="3">`,
      "display: none",
    )}</form>`;
    // MasterCard's button showed in the first pass; Visa's is read once the values came.
    const refused = await install(window, TOP).fill(inputs);
    expect(refused.result).toEqual(
      hidden({ stage: "enter", input: "card-brand", check: "not-rendered", typed: 0 }),
    );
    expect(checked("pay")).toEqual([false, false]);
    expect(value(window, "number")).toBe("");
  });

  it("names a brand's button that does not show once other values are typed, and takes them back", async () => {
    // As on Oracle's card frame: the number and code are typed before the brand's button,
    // which the page covers by then, is read.
    document.body.innerHTML = `<form><div style="position: relative">
        <label><input type="radio" name="cardType" value="VI"> Visa</label>
        <label><input type="radio" name="cardType" value="MC"> MasterCard</label>
        <div id="cover" hidden style="position: absolute; inset: 0; background: white"></div></div>
      <input id="number" type="tel"><input id="cvc" type="text" maxlength="3"></form>`;
    typed(window, "cvc").addEventListener("input", () => {
      document.getElementById("cover")!.hidden = false;
    });
    const { result } = await install(window, TOP).fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
      { field: "card-brand", target: { by: "name", value: "cardType" } },
    ]);
    expect(result).toEqual(
      hidden({ stage: "enter", input: "card-brand", check: "covered", typed: 2 }),
    );
    expect(value(window, "number")).toBe("");
    expect(value(window, "cvc")).toBe("");
    expect(document.querySelector<HTMLInputElement>("input[value=VI]")!.checked).toBe(false);
  });

  it("refuses a frame that does not show in the page", async () => {
    const invisible = await frame(
      document,
      blob(`<input id="number" type="tel"><input id="cvc" type="text" maxlength="3">`),
      "width: 300px; height: 40px; visibility: hidden",
    );
    const { result } = await install(invisible.contentWindow!, "https://js.pay.example").fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
    ]);
    expect(result).toEqual(hidden({ stage: "frame", check: "frame-hidden" }));
    expect(sent).toEqual([]);
  });
});
