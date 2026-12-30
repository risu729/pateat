import { afterEach, describe, expect, it } from "vitest";
import { choosePhoneCountry, phoneEntry } from "./phone-country";

// Runs in Chromium (vitest browser mode). How a whole phone number goes into the page's input
// (ADR 0061 amendment of 2026-12-30). Synthetic pages and numbers only.
const JAPANESE = "+819000001234";
const AMERICAN = "+12025550123";
const language = document.documentElement.lang;
afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.lang = language;
});
function page(html: string, lang = "en"): HTMLInputElement {
  document.documentElement.lang = lang;
  document.body.innerHTML = html;
  return document.querySelector<HTMLInputElement>("#phone")!;
}
const countries = `<option value="">Country</option>
  <option value="US">United States +1</option>
  <option value="GB">United Kingdom +44</option>
  <option value="JP">Japan +81</option>`;
const choice = (input: HTMLInputElement, number = JAPANESE) => {
  const entry = phoneEntry(input, number);
  return entry && [entry.text, entry.choose?.option.value];
};

describe("a country's select beside the input", () => {
  it.each([
    ["text and code", countries, "JP"],
    ["codes alone", `<option value="+1">+1</option><option value="+81">+81</option>`, "+81"],
    ["full-width codes", `<option value="1">＋1</option><option value="2">＋81</option>`, "2"],
    [
      "values that are codes",
      `<option value="+1">United States</option><option value="+81">Nippon</option>`,
      "+81",
    ],
    [
      "names alone",
      `<option value="US">United States</option><option value="JP">Japan</option>`,
      "JP",
    ],
    [
      "Japanese names",
      `<option value="a">アメリカ合衆国</option><option value="b">日本</option>`,
      "b",
    ],
  ])("chooses Japan by %s, and writes the number as in Japan", (_name, options, value) => {
    expect(
      choice(page(`<div><select>${options}</select><input id="phone" type="tel"></div>`)),
    ).toEqual(["09000001234", value]);
  });

  it("chooses nothing where the select shows the country already", () => {
    const input = page(`<select>${countries}</select><input id="phone">`);
    document.querySelector("select")!.value = "JP";
    expect(choice(input)).toEqual(["09000001234", undefined]);
  });

  it("writes another country's number after its code, without a zero", () => {
    expect(choice(page(`<select>${countries}</select><input id="phone">`), AMERICAN)).toEqual([
      "2025550123",
      "US",
    ]);
  });

  it("takes the longest code that starts the number, and none of two that share it", () => {
    const options = `<option value="US">United States +1</option>
      <option value="CA">Canada +1</option><option value="BS">Bahamas +1 242</option>`;
    const input = page(`<select>${options}<option value="JP">Japan +81</option></select>
      <input id="phone">`);
    document.querySelector("select")!.value = "JP";
    expect(choice(input, "+12425550123")).toEqual(["5550123", "BS"]);
    expect(choice(input, AMERICAN)).toEqual([AMERICAN, undefined]);
  });

  it.each([
    ["it has no Japan", countries.replace(/<option value="JP">.*$/u, ""), ""],
    ["Japan can't be chosen", countries.replace('value="JP"', 'value="JP" disabled'), ""],
    ["the page draws over it", countries, "style='display: none'"],
    ["it is locked", countries, "disabled"],
  ])("writes the code too while %s", (_name, options, attributes) => {
    const html = (more = "") =>
      `<div><select ${attributes}>${options}</select><input id="phone" ${more}></div>`;
    expect(choice(page(html(), "ja"))).toEqual([JAPANESE, undefined]);
    // An input with no room for it gets nothing, never the number as in Japan.
    expect(choice(page(html('maxlength="11"'), "ja"))).toBeUndefined();
  });

  it("reads no select of another field", () => {
    const input = page(
      `<form><select>${countries}</select><input name="other"><input id="phone"></form>`,
      "ja",
    );
    expect(choice(input)).toEqual(["09000001234", undefined]);
  });
});

describe("a country's code shown otherwise", () => {
  it.each([
    ["a text", `<span>+1</span><input id="phone">`],
    [
      "a list's button",
      `<button type="button" aria-haspopup="listbox">US +1</button><input id="phone">`,
    ],
    ["a combobox", `<div role="combobox" aria-label="Country code">+1</div><input id="phone">`],
    [
      "a button whose name alone says it",
      `<button type="button" aria-label="United States: +1"><i>.</i></button><input id="phone">`,
    ],
    [
      "a flag's button",
      `<div><button type="button" aria-haspopup="listbox"><i>.</i></button><input id="phone"></div>`,
    ],
    ["the input's value", `<input id="phone" value="+1">`],
    ["the input's example", `<input id="phone" placeholder="+1 202 555 0123">`],
  ])("never writes a number of Japan without its code beside another one in %s", (_name, html) => {
    expect(choice(page(html, "ja"))).toEqual([JAPANESE, undefined]);
    expect(
      choice(page(html.replace('id="phone"', 'id="phone" maxlength="11"'), "ja")),
    ).toBeUndefined();
  });

  it.each([
    ["a text", `<span>+81</span><input id="phone">`],
    [
      "a list's button",
      `<button type="button" aria-haspopup="listbox">JP +81</button><input id="phone">`,
    ],
    [
      "a combobox that names Japan",
      `<div role="combobox" aria-label="Country">Japan</div><input id="phone">`,
    ],
  ])("writes it as in Japan beside +81 in %s", (_name, html) => {
    expect(choice(page(html))).toEqual(["09000001234", undefined]);
    expect(choice(page(html), AMERICAN)).toEqual([AMERICAN, undefined]);
  });
});

describe("no country shown", () => {
  it.each([
    ["the page is Japanese", `<input id="phone">`, "ja"],
    ["the label is", `<label for="phone">電話番号</label><input id="phone">`, ""],
    ["the example is a number of Japan", `<input id="phone" placeholder="090-1234-5678">`, "en"],
  ])("writes a number of Japan as in Japan when %s", (_name, html, lang) => {
    expect(choice(page(html, lang))).toEqual(["09000001234", undefined]);
    expect(choice(page(html, lang), AMERICAN)).toEqual([AMERICAN, undefined]);
  });

  it.each([
    ["another language", ""],
    ["a pattern for the code", 'pattern="\\+[0-9]+"'],
  ])("writes the code on a page in another language: %s", (_name, more) => {
    expect(choice(page(`<input id="phone" ${more}>`))).toEqual([JAPANESE, undefined]);
  });

  it.each(['maxlength="11"', 'inputmode="numeric"', 'pattern="[0-9]+"'])(
    "writes nothing where an input with %s takes no code",
    (more) => {
      expect(choice(page(`<input id="phone" ${more}>`))).toBeUndefined();
    },
  );
});

describe("choosePhoneCountry", () => {
  const settle = async () => undefined;
  const html = `<select>${countries}</select><input id="phone">`;

  it("chooses the country, tells it, and answers that the number still goes in", async () => {
    const input = page(html);
    const chosen: string[] = [];
    const entry = phoneEntry(input, JAPANESE)!;
    expect(
      await choosePhoneCountry(input, JAPANESE, entry, settle, ([, option]) =>
        chosen.push(option.value),
      ),
    ).toBe(true);
    expect(document.querySelector("select")!.value).toBe("JP");
    expect(chosen).toEqual(["JP"]);
  });

  it.each([
    ["the page changes the select back", () => (document.querySelector("select")!.value = "US")],
    ["the page then limits the input", () => (document.querySelector("input")!.maxLength = 5)],
  ])("refuses when %s", async (_name, change) => {
    const input = page(html);
    const entry = phoneEntry(input, JAPANESE)!;
    expect(
      await choosePhoneCountry(input, JAPANESE, entry, async () => {
        change();
      }),
    ).toBe(false);
  });

  it("refuses when the page showed another country since", async () => {
    const input = page(`<span id="code">+81</span><input id="phone">`);
    const entry = phoneEntry(input, JAPANESE)!;
    document.querySelector("#code")!.textContent = "+1";
    expect(await choosePhoneCountry(input, JAPANESE, entry, settle)).toBe(false);
  });
});
