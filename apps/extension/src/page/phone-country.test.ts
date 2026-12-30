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

// The same on a Japanese page, where a number of Japan without its code is the rule.
describe("a list of countries without names or a plus", () => {
  const options = (...entries: [string, string?][]) =>
    entries
      .map(
        ([text, value]) =>
          `<option${value === undefined ? "" : ` value="${value}"`}>${text}</option>`,
      )
      .join("");
  const lists: [string, string][] = [
    ["two-letter codes", options(["US"], ["JP"], ["GB"])],
    ["three-letter codes", options(["USA"], ["JPN"], ["GBR"])],
    ["codes in small letters in the values", options(["Verenigde Staten", "us"], ["Nippon", "jp"])],
    ["two-letter codes with calling codes", options(["US", "1"], ["JP", "81"], ["GB", "44"])],
    ["codes that count the countries", options(["US", "1"], ["JP", "2"], ["GB", "3"])],
    ["calling codes", options(["1"], ["81"], ["44"])],
    ["full-width calling codes", options(["１", "a"], ["８１", "b"], ["４４", "c"])],
    ["calling codes after 00", options(["001"], ["0081"], ["0044"])],
    ["calling codes with letters", options(["US 1"], ["JP 81"], ["GB 44"])],
    ["calling codes with names", options(["1 (アメリカ)"], ["81 (日本)"])],
    ["calling codes in the values", options(["Verenigde Staten", "1"], ["Nippon", "81"])],
  ];
  const japan = (select: HTMLSelectElement) =>
    [...select.options].find((option) => /^(?:JPN?|0*81.*|JP 81|８１|Nippon)$/u.test(option.text))!;
  it.each(lists)("chooses Japan in %s", (_name, list) => {
    for (const more of ["", "<option value=''>-</option>", "<option>選択してください</option>"])
      for (const [open, close] of [
        ["<div>", "</div>"],
        ["<form>", "</form>"],
      ]) {
        const input = page(
          `${open}<select>${more}${list}</select><input id="phone">${close}`,
          "ja",
        );
        const select = document.querySelector("select")!;
        select.selectedIndex = more ? 1 : 0;
        const entry = phoneEntry(input, JAPANESE);
        expect([entry?.text, entry?.choose?.option]).toEqual(["09000001234", japan(select)]);
        select.value = japan(select).value;
        expect(choice(input)).toEqual(["09000001234", undefined]);
        // Locked, it says the country it shows.
        select.disabled = true;
        expect(choice(input)).toEqual(["09000001234", undefined]);
        select.selectedIndex = more ? 1 : 0;
        expect(choice(input)).toEqual([JAPANESE, undefined]);
      }
  });

  const line = `<option disabled>-----</option>`;
  const others = options(["その他", "99"]);
  it.each([
    ["a line", line],
    ["a line with a value", `<option value="-1">──────</option>`],
    ["a line whose value is a number", `<option value="7">＝＝＝</option>`],
    ["a line of long vowel marks", `<option disabled>ーーーーー</option>`],
    ["a line of narrow ones", `<option disabled>ｰｰｰ</option>`],
    ["an option of a space", `<option value="0">&nbsp;</option>`],
    ["an option of a wide space", `<option disabled>　</option>`],
    ["an option without a text", `<option value="0"></option>`],
    ["an option for the others", others],
    ["an English one, whose value is a calling code", options(["-- Other --", "7"])],
    ["an option for the others without a value", options(["その他の国", ""])],
    ["both", line + others],
  ])("reads the countries of a list with %s", (_name, more) => {
    for (const [name, list] of lists)
      for (const place of ["first", "between", "last"]) {
        const [head, ...rest] = list.split(/(?=<option)/u);
        const all = {
          first: more + list,
          between: head + more + rest.join(""),
          last: list + more,
        }[place]!;
        const input = page(`<form><select>${all}</select><input id="phone"></form>`, "ja");
        const select = document.querySelector("select")!;
        const show = (option: HTMLOptionElement) => {
          select.selectedIndex = option.index;
        };
        const foreign = [...select.options].find((option) => head!.includes(`>${option.text}<`))!;
        show(foreign);
        const entry = phoneEntry(input, JAPANESE);
        expect([entry?.text, entry?.choose?.option], `${name}, ${place}`).toEqual([
          "09000001234",
          japan(select),
        ]);
        show(japan(select));
        expect(choice(input), `${name}, ${place}`).toEqual(["09000001234", undefined]);
        select.disabled = true;
        show(foreign);
        expect(choice(input), `${name}, ${place}`).toEqual([JAPANESE, undefined]);
      }
  });

  it("takes the option for the others as another country's", () => {
    // Its value is no calling code, so a number of that code is not its either.
    for (const other of [
      others,
      options(["Other", "7"]),
      options(["日本以外", ""]),
      options(["Other than Japan", "9"]),
      options(["Outside Japan", ""]),
    ]) {
      const list = options(["US", "1"], ["JP", "81"]) + other;
      const input = page(`<form><select>${list}</select><input id="phone"></form>`, "ja");
      const select = document.querySelector("select")!;
      select.selectedIndex = 2;
      expect(choice(input), other).toEqual(["09000001234", "81"]);
      expect(choice(input, "+79000001234"), other).toEqual(["+79000001234", undefined]);
      select.disabled = true;
      expect(choice(input), other).toEqual([JAPANESE, undefined]);
    }
  });

  it.each([
    ["a label", (list: string) => `<label>国番号 <select>${list}</select></label>`],
    ["a label beside it", (list: string) => `<span>Country code</span><select>${list}</select>`],
    ["the text before it", (list: string) => `国番号: <select>${list}</select>`],
    ["its name", (list: string) => `<select name="countryCode">${list}</select>`],
    ["a plus before it", (list: string) => `+<select>${list}</select>`],
    [
      "a plus in its own element",
      (list: string) => `<b>+</b> <span><select>${list}</select></span>`,
    ],
  ])("believes one named as a country code's by %s", (_name, html) => {
    const show = (list: string) =>
      choice(page(`<form><p>${html(list)}<input id="phone"></p></form>`, "ja"));
    expect(show(options(["1"], ["81"], ["44"]))).toEqual(["09000001234", "81"]);
    expect(show(options(["1"], ["その他"]))).toEqual([JAPANESE, undefined]);
    expect(show(options(["1"]))).toEqual([JAPANESE, undefined]);
    // One that can't be read may show any country.
    for (const list of [options(["840"], ["392"]), options(["A"], ["B"], ["C"]), ""])
      expect(show(list), list).toEqual([JAPANESE, undefined]);
  });

  it.each([
    ["prefectures", "", options(["東京都"], ["大阪府"], ["沖縄県"])],
    ["prefectures by number", "", options(["北海道", "1"], ["青森県", "2"], ["岩手県", "3"])],
    ["prefectures by code", "", options(["東京都", "JP-13"], ["大阪府", "JP-27"])],
    ["a kind of number", "電話の種類", options(["自宅", "1"], ["携帯", "2"], ["勤務先", "3"])],
    ["a kind of number by letter", "", options(["Home", "h"], ["Mobile", "m"])],
    ["amounts", "", options(["1"], ["2"], ["3"], ["4"])],
    ["amounts that are calling codes", "", options(["1"], ["7"], ["30"], ["60"], ["90"])],
    ["amounts labelled so", "数量", options(["1"], ["44"], ["81"])],
    ["days", "", options(["1日", "1"], ["7日", "7"], ["81日", "81"])],
    ["one amount", "", options(["1"])],
    ["titles", "", options(["Mr", "mr"], ["Ms", "ms"])],
    ["languages", "", options(["日本語", "ja"], ["English", "en"], ["Français", "fr"])],
    ["American states", "", options(["CA"], ["GA"], ["NY"])],
    ["kinds of number with others", "", options(["自宅", "1"], ["携帯", "2"], ["その他", "3"])],
    ["amounts with others", "", `${options(["1"], ["2"], ["3"])}${line}${options(["その他"])}`],
    [
      "prefectures with a line",
      "",
      `${options(["東京都", "13"])}${line}${options(["大阪府", "27"])}`,
    ],
    ["two options that are none", "", options(["CA"], ["その他"], ["Other"])],
    ["months", "", options(["JAN"], ["MAR"], ["DEC"])],
    ["a kind of number without its code", "番号（国番号なし）", options(["自宅"], ["携帯"])],
  ])("reads no country in %s", (_name, label, list) => {
    const html = `<form><p><label>${label}<select>${list}</select></label>
      <input id="phone"></p></form>`;
    expect(choice(page(html, "ja"))).toEqual(["09000001234", undefined]);
    expect(choice(page(html, "en"))).toEqual([JAPANESE, undefined]);
  });
});

describe("a plus apart from the digits", () => {
  it.each([
    ["in two elements", (code: string) => `<span>+</span><span>${code}</span><input id="phone">`],
    [
      "deep in two boxes",
      (code: string) => `<div><i>+</i></div><div><b>${code}</b></div><input id="phone">`,
    ],
    ["in the row's own text", (code: string) => `+ <b>${code}</b> <input id="phone">`],
    [
      "before an input",
      (code: string) => `<span>+</span><input value="${code}"><input id="phone">`,
    ],
  ])("reads it %s", (_name, html) => {
    for (const around of [
      (row: string) => row,
      (row: string) => `<form><div>${row}</div></form>`,
    ]) {
      expect(choice(page(around(html("1")), "ja"))).toEqual([JAPANESE, undefined]);
      expect(choice(page(around(html("81")), "en"))).toEqual(["09000001234", undefined]);
    }
  });

  it("writes no number without its code right after a plus, and reads none on a button", () => {
    expect(choice(page(`<span>+</span><input id="phone">`, "ja"))).toEqual([JAPANESE, undefined]);
    const steps = `<button type="button">+</button><span>1</span><input id="phone">`;
    expect(choice(page(steps, "ja"))).toEqual(["09000001234", undefined]);
  });
});

describe("a country beside the form", () => {
  const FORM = `<form><p><input id="phone"></p></form>`;
  const button = (text: string) => `<button type="button">${text}</button>`;
  it.each([
    ["a text", (code: string) => `<div><span>+${code}</span>${FORM}</div>`],
    ["the box's own text", (code: string) => `<div>電話番号 +${code} ${FORM}</div>`],
    ["a plus apart", (code: string) => `<div><span>+</span><span>${code}</span>${FORM}</div>`],
    ["a text after it", (code: string) => `<div>${FORM}<span>+${code}</span></div>`],
    ["a button", (code: string) => `<div>${button(`XX +${code}`)}${FORM}</div>`],
    [
      "a box further out",
      (code: string) => `<div><p>+${code}</p><div><h2>電話番号</h2>${FORM}</div></div>`,
    ],
    ["the page's own box", (code: string) => `<h1>確認</h1><span>+${code}</span>${FORM}`],
    ["the page's own text", (code: string) => `<h1>確認</h1>+${code}${FORM}`],
    ["an input", (code: string) => `<div><input value="+${code}" readonly>${FORM}</div>`],
    [
      "a list",
      (code: string) => `<div><select><option>+${code}</option><option>+44</option></select>
        ${FORM}</div>`,
    ],
  ])("reads it in %s", (_name, html) => {
    expect(choice(page(html("1"), "ja"))).toEqual([JAPANESE, undefined]);
    expect(choice(page(html("81"), "en"))).toEqual(["09000001234", undefined]);
  });

  it("reads the page's own box however deep the form stands", () => {
    const deep = (html: string, boxes: number) =>
      page(html.replace(FORM, "<div>".repeat(boxes) + FORM + "</div>".repeat(boxes)), "ja");
    for (const boxes of [0, 1, 2, 3, 4, 6])
      for (const html of [
        `<span>+1</span>${FORM}`,
        `<h1>確認</h1>+1${FORM}`,
        `${FORM}<span>+1</span>`,
        `<span>アメリカ合衆国</span>${FORM}`,
      ]) {
        expect(choice(deep(html, boxes)), `${html} ${boxes}`).toEqual([JAPANESE, undefined]);
        const japan = html.replace("+1", "+81").replace("アメリカ合衆国", "日本");
        expect(choice(deep(japan, boxes)), `${japan} ${boxes}`).toEqual(["09000001234", undefined]);
      }
    // Also past a box that holds another form.
    const two = `<span>+1</span><div><form><input></form>${FORM}</div>`;
    expect(choice(page(two, "ja"))).toEqual([JAPANESE, undefined]);
  });

  it.each([
    ["a text further from the form", `<span>+1</span><h1>確認</h1>`],
    ["a long text", `<p>+1 ${"あ".repeat(40)}</p>`],
    ["the site's navigation", `<nav>+1</nav>`],
  ])("reads no %s in the page's own box around a deep form", (_name, before) => {
    const html = `${before}<div><div><div><div>${FORM}</div></div></div></div>`;
    expect(choice(page(html, "ja"))).toEqual(["09000001234", undefined]);
  });

  it("reads no country's name in the page's own box when a nearer one shows a text", () => {
    // The heading stands in a fourth box, which is not read itself.
    const html = `<span>アメリカ合衆国</span>
      <div><h2>電話番号</h2><div><div><div>${FORM}</div></div></div></div>`;
    expect(choice(page(html, "ja"))).toEqual(["09000001234", undefined]);
  });

  it("reads a country's name, flag or list in the nearest box alone", () => {
    const names = [
      `<span>アメリカ合衆国</span>`,
      `<span>🇺🇸</span>`,
      button("United States"),
      `<button type="button" aria-haspopup="listbox"><i>.</i></button>`,
      `<select><option>アメリカ合衆国</option><option>日本</option></select>`,
      `<input value="アメリカ合衆国" readonly>`,
    ];
    for (const name of names) {
      expect(choice(page(`<div>${name}<div>${FORM}</div></div>`, "ja")), name).toEqual([
        JAPANESE,
        undefined,
      ]);
      const far = `<div>${name}<div><h2>電話番号</h2>${FORM}</div></div>`;
      expect(choice(page(far, "ja")), name).toEqual(["09000001234", undefined]);
    }
  });

  it("changes nothing in a list beside the form", () => {
    const html = `<div><select><option value="">国番号</option><option>+81</option></select>
      ${FORM}</div>`;
    expect(choice(page(html, "ja"))).toEqual([JAPANESE, undefined]);
  });

  it.each([
    ["in a fourth box", `<div>+1<div><div><div>${FORM}</div></div></div></div>`],
    ["beside another form", `<div><span>+1</span><form><input></form>${FORM}</div>`],
    ["in the site's footer", `<div>${FORM}<footer>+1</footer></div>`],
    ["in the site's navigation", `<div><nav>${button("United States")}</nav>${FORM}</div>`],
    ["as the site's own number", `<div>${FORM}<p>Tel: +1 202 555 0123</p></div>`],
    ["away from it in the page's own box", `<span>+1</span><h1>確認</h1>${FORM}`],
    ["hidden", `<div><span hidden>+1</span>${FORM}</div>`],
  ])("reads none %s", (_name, html) => {
    expect(choice(page(html, "ja"))).toEqual(["09000001234", undefined]);
  });

  it("reads what stands by an input that only names its form", () => {
    const html = `<form id="f"></form><div><span>+1</span><input id="phone" form="f"></div>`;
    expect(choice(page(html, "ja"))).toEqual([JAPANESE, undefined]);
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
