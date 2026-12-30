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

// Each page is a Japanese one, where a number of Japan without its code is the rule.
describe("another country beside the input on a Japanese page", () => {
  const names = (shown: string) =>
    ["アメリカ合衆国", "日本", "フランス"]
      .map((name) => `<option value="${name}" ${name === shown ? "selected" : ""}>${name}</option>`)
      .join("");
  const both = (html: string) => (code: string, name: string, flag: string) =>
    html.replaceAll("CODE", code).replaceAll("NAME", name).replaceAll("FLAG", flag);
  const cases: [string, (code: string, name: string, flag: string) => string][] = [
    ["in the label around it", both(`<label>+CODE <input id="phone"></label>`)],
    ["in the label's words", both(`<label for="phone">電話番号 (+CODE)</label><input id="phone">`)],
    [
      "in the label, in words",
      both(`<label for="phone">電話番号（国番号：CODE）</label><input id="phone">`),
    ],
    [
      "in the label, by name",
      both(`<label for="phone">電話番号（NAME）</label><input id="phone">`),
    ],
    ["in its accessible name", both(`<input id="phone" aria-label="NAMEの電話番号">`)],
    [
      "in its description",
      both(`<input id="phone" aria-describedby="d"><p id="d">+CODE の番号</p>`),
    ],
    ["with a name", both(`<div><span>NAME +CODE</span><input id="phone"></div>`)],
    ["with letters", both(`<span>XX +CODE</span><input id="phone">`)],
    ["with a flag", both(`<div><span>FLAG</span><span>+CODE</span><input id="phone"></div>`)],
    ["as a flag alone", both(`<div><span>FLAG</span><input id="phone"></div>`)],
    [
      "as a flag's picture",
      both(`<div><img alt="NAME" width="9" height="9"><input id="phone"></div>`),
    ],
    [
      "in the row's own text",
      both(`<form><div>電話番号 +CODE <b><input id="phone"></b></div></form>`),
    ],
    [
      "in the form's own text",
      both(`<form>+CODE <div><div><div><input id="phone"></div></div></div></form>`),
    ],
    ["after it", both(`<input id="phone"><span>+CODE</span>`)],
    ["in an input", both(`<input value="+CODE"><input id="phone">`)],
    ["in a read-only input", both(`<input value="+CODE" readonly><input id="phone">`)],
    ["in a disabled input", both(`<input value="+CODE" disabled><input id="phone">`)],
    ["in an input after it", both(`<input id="phone"><input value="+CODE" readonly>`)],
    ["in a code's own input", both(`<input name="country_code" value="CODE"><input id="phone">`)],
    ["in a country's input", both(`<input value="NAME"><input id="phone">`)],
    ["on a button that names it", both(`<button type="button">NAME</button><input id="phone">`)],
  ];
  it.each(cases)("reads it %s", (_name, html) => {
    const other = html("1", "アメリカ", "🇺🇸");
    expect(choice(page(other, "ja"))).toEqual([JAPANESE, undefined]);
    // An input with no room for the code gets nothing.
    expect(choice(page(other.replace('id="phone"', 'id="phone" maxlength="11"'), "ja"))).toBe(
      undefined,
    );
    // Japan in the same place is the number's own, on a page in another language too.
    for (const lang of ["ja", "en"])
      expect(choice(page(html("81", "日本", "🇯🇵"), lang)), lang).toEqual([
        "09000001234",
        undefined,
      ]);
  });

  it.each([
    ["directly in the form", (list: string) => `<form>${list}<input id="phone"></form>`],
    [
      "labelled as the number's",
      (list: string) => `<form><div><label for="country">国番号</label>
        <span>${list}</span><b><input id="phone"></b></div></form>`,
    ],
  ])("chooses Japan in a list of names %s", (_name, html) => {
    const list = (shown: string, more = "") =>
      html(`<select id="country" ${more}>${names(shown)}</select>`);
    expect(choice(page(list("アメリカ合衆国"), "ja"))).toEqual(["09000001234", "日本"]);
    expect(choice(page(list("日本"), "ja"))).toEqual(["09000001234", undefined]);
    // Locked, it says the country it shows.
    expect(choice(page(list("アメリカ合衆国", "disabled"), "ja"))).toEqual([JAPANESE, undefined]);
    expect(choice(page(list("日本", "disabled"), "ja"))).toEqual(["09000001234", undefined]);
  });

  it.each([
    [
      "in its own row",
      (list: string) => `<form><div><div><label>国</label>${list}</div></div>
        <div><div><label for="phone">電話番号</label><p><input id="phone"></p></div></div></form>`,
    ],
    [
      "that asks for the nationality",
      (list: string) => `<form><div><p><label for="country">国籍</label>${list}</p>
        <p><input id="phone"></p></div></form>`,
    ],
    [
      "that asks where the person lives",
      (list: string) => `<form><div><p><label for="country">Country of residence</label>${list}</p>
        <p><input id="phone"></p></div></form>`,
    ],
  ])("believes a list of names %s, and changes nothing in it", (_name, html) => {
    const list = (shown: string) => html(`<select id="country">${names(shown)}</select>`);
    expect(choice(page(list("アメリカ合衆国"), "ja"))).toEqual([JAPANESE, undefined]);
    for (const lang of ["ja", "en"])
      expect(choice(page(list("日本"), lang)), lang).toEqual(["09000001234", undefined]);
  });

  it("chooses nothing in a list that another field parts from the input, or without Japan", () => {
    const apart = (shown: string) =>
      page(
        `<form><select>${names(shown)}</select><input name="other"><input id="phone"></form>`,
        "ja",
      );
    expect(choice(apart("アメリカ合衆国"))).toEqual([JAPANESE, undefined]);
    expect(choice(apart("日本"))).toEqual(["09000001234", undefined]);
    const without = `<form><select><option>United States</option><option>Canada</option></select>
      <input id="phone"></form>`;
    expect(choice(page(without, "ja"))).toEqual([JAPANESE, undefined]);
  });

  it("believes no list of names that shows Japan beside another country's code", () => {
    const html = `<div><select>${names("日本")}</select><span>+1</span><input id="phone"></div>`;
    expect(choice(page(html, "ja"))).toEqual([JAPANESE, undefined]);
  });

  it.each([
    ["two codes", `<label>+1 / +81 <input id="phone"></label>`],
    [
      "an example of another",
      `<label>日本 <input id="phone" placeholder="+1 202 555 0123"></label>`,
    ],
    ["an example with the code", `<label>例: +1 202-555-0123 <input id="phone"></label>`],
    ["any country but Japan", `<label>日本以外の電話番号 <input id="phone"></label>`],
    ["an empty input for the code", `<input name="dial-code"><input id="phone">`],
    ["another example of a code", `<input placeholder="+1"><input id="phone">`],
  ])("writes the code beside %s", (_name, html) => {
    expect(choice(page(html, "ja"))).toEqual([JAPANESE, undefined]);
  });

  it.each([
    ["a language", `<button type="button">日本語</button><div>English</div>`],
    ["prefectures", `<select><option>東京都</option><option>大阪府</option></select>`],
    ["a name that holds a country's", `<p>中国銀行に登録した番号</p><p>タイプ</p>`],
    ["another input", `<input value="taro@example.com" readonly>`],
  ])("reads no country in %s", (_name, html) => {
    const input = page(`<form><div>${html}<input id="phone"></div></form>`, "ja");
    expect(choice(input)).toEqual(["09000001234", undefined]);
    expect(choice(page(document.body.innerHTML, "en"))).toEqual([JAPANESE, undefined]);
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

  it("refuses when another country's code stays beside the country chosen", async () => {
    const input = page(`<select>${countries}</select><span>+1</span><input id="phone">`, "ja");
    const entry = phoneEntry(input, JAPANESE)!;
    expect(await choosePhoneCountry(input, JAPANESE, entry, settle)).toBe(false);
    // One that the page changes with the choice is right.
    document.querySelector("select")!.value = "US";
    expect(
      await choosePhoneCountry(input, JAPANESE, entry, async () => {
        document.querySelector("span")!.textContent = "+81";
      }),
    ).toBe(true);
  });

  it("refuses when the page showed another country since", async () => {
    const input = page(`<span id="code">+81</span><input id="phone">`);
    const entry = phoneEntry(input, JAPANESE)!;
    document.querySelector("#code")!.textContent = "+1";
    expect(await choosePhoneCountry(input, JAPANESE, entry, settle)).toBe(false);
  });
});
