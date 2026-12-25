import { afterEach, describe, expect, it } from "vitest";
import { extractLoginObservation, extractSignedInObservation } from "./extract";

// The submit button of a code's form that the page keeps transparent under its drawing (ADR
// 0092 amendment of 2026-12-25), as SmartEX draws the one of its password page (ADR 0064
// amendment of 2026-12-24). Synthetic pages.
afterEach(() => {
  document.body.innerHTML = "";
  scrollTo(0, 0);
});

const clear = "position:absolute;inset:0;width:200px;height:40px;opacity:0";
const drawing = `<span style="display:block;width:200px;height:40px;background:#06c">OK 次へ</span>`;
const box = (inside: string, style = "") =>
  `<div style="position:relative;width:200px;height:40px;${style}">${inside}</div>`;
const button = (more = "", style = clear) =>
  `<input type="submit" id="ok" value="OK 次へ" style="${style}" ${more}>`;
const code = `<label>ワンタイムパスワード <input type="tel" id="code" maxlength="6" autocomplete="one-time-code"></label>`;
const form = (inside: string, field = code) => `<form>${field}${inside}</form>`;

const buttons = (html: string) => {
  document.body.innerHTML = html;
  const result = extractSignedInObservation();
  if (!result.ok) throw new Error(`no observation: ${result.reason}`);
  return result.observation.candidates.filter(({ role }) => role === "button");
};

describe("a transparent submit button in a code's form", () => {
  it.each([
    ["its own label", button()],
    ["its drawing's text", `<button id="ok" style="${clear}"></button>${drawing}`],
  ])("is described by %s, flagged", (_, inside) => {
    const drawn = inside.includes(drawing) ? inside : inside + drawing;
    expect(buttons(form(box(drawn)))).toEqual([
      {
        id: expect.any(String),
        role: "button",
        label: "OK 次へ",
        target: { by: "id", value: "ok" },
        group: expect.anything(),
        transparent: true,
      },
    ]);
  });

  it("is described when its drawing lies above it, or it is outside the viewport", () => {
    const above = `${button()}<span style="position:absolute;inset:0;background:#06c">OK 次へ</span>`;
    expect(buttons(form(box(above)))).toHaveLength(1);
    expect(buttons(`<div style="height:3000px"></div>${form(box(button() + drawing))}`)).toEqual([
      expect.objectContaining({ transparent: true }),
    ]);
  });

  it.each([
    ["outside the code's form", `${form("")}<form>${box(button() + drawing)}</form>`],
    ["in a form without a code", form(box(button() + drawing), `<input id="query" name="q">`)],
    ["disabled", form(box(button("disabled") + drawing))],
    ["no submit button", form(box(button().replace("submit", "button") + drawing))],
    [
      "under another layer",
      `${form(box(button() + drawing))}<div style="position:fixed;inset:0;background:#fff"></div>`,
    ],
    ["not displayed", form(box(button("hidden") + drawing).replace("opacity:0", "display:none"))],
    ["in a transparent part", form(box(button() + drawing, "opacity:0"))],
    [
      "one pixel large",
      form(box(button("", `${clear};width:1px;height:1px;padding:0;border:0`) + drawing)),
    ],
    ["without a text or a drawing", form(box(`<button id="ok" style="${clear}"></button>`))],
    [
      "behind another control",
      form(box(`${button()}<a href="#" style="position:absolute;inset:0">規約</a>`)),
    ],
  ])("is left out: %s", (_, html) => {
    expect(buttons(html)).toEqual([]);
  });

  it("is no candidate of a sign-in page's description", () => {
    document.body.innerHTML = `<form><input id="user" autocomplete="username">
      <input id="password" type="password">${box(button() + drawing)}</form>`;
    const result = extractLoginObservation();
    if (!result.ok) throw new Error(`no observation: ${result.reason}`);
    expect(JSON.stringify(result.observation)).not.toContain('"transparent"');
  });
});
