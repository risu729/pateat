import { afterEach, describe, expect, it } from "vitest";
import { codeShowsAmount, pageShowsAmount, showsAmount } from "./amount";

afterEach(() => {
  document.body.innerHTML = "";
});

const form = (html: string) => {
  document.body.innerHTML = `<form>${html}</form>`;
  return document.querySelector("form")!;
};

describe("showsAmount", () => {
  it("finds a yen, dollar or 円 amount in the form's text", () => {
    expect(showsAmount(form("<p>振込金額 ¥10,000</p><input type=password>"))).toBe(true);
    expect(showsAmount(form("<p>振込金額 10,000円</p>"))).toBe(true);
    expect(showsAmount(form("<p>合計 １，０００ 円</p>"))).toBe(true);
    expect(showsAmount(form("<p>Total: ￥１０００</p>"))).toBe(true);
    expect(showsAmount(form("<dd>US$ 25.00</dd>"))).toBe(true);
  });

  it("needs a digit beside the sign", () => {
    expect(showsAmount(form("<p>円でお支払い</p><p>Pay in $</p>"))).toBe(false);
    expect(showsAmount(form("<label>Password<input type=password></label>"))).toBe(false);
  });

  it("never reads a control's value or hidden text", () => {
    expect(showsAmount(form('<input value="¥10,000"><textarea>$5</textarea>'))).toBe(false);
    expect(showsAmount(form('<p hidden>¥10,000</p><p style="display: none">10円</p>'))).toBe(false);
  });
});

describe("pageShowsAmount (ADR 0049 amendment of 2026-12-24)", () => {
  const page = (html: string) => {
    document.body.innerHTML = html;
    return pageShowsAmount(document);
  };

  it.each([
    "¥1,000",
    "￥１０００",
    "€500.00",
    "25 €",
    "£ 5",
    "₩9000",
    "US$ 25",
    "500 USD",
    "JPY 5,000",
    "0.5 btc",
    "5 dollars",
    "1,000 円",
    "10万円",
    "3 億円",
    "20ドル",
    "100米ドル",
    "100 US dollars",
    "1,000 PLN",
    "100 kr",
    "合計 500",
    "ご請求額：500",
    "Total amount due: 500",
    "Amount to pay 500",
    "Total: TRY 500.00",
    "COP 50.000",
    "TRY 1 500,00",
  ])("finds the amount %s", (text) => {
    expect(page(`<p>${text}</p>`)).toBe(true);
  });

  it.each([
    "Enter the 6-digit code",
    "30 seconds",
    "確認コードは10分間有効です",
    "円でお支払い",
    "Pay in USD or €",
    "Call 0120-000-000, 24 hours",
    "3 poundings, 5 eurostars",
    "Windows 11 CADence",
    "© 2026 ALL RIGHTS RESERVED",
    "See the TOP 10 list",
    "a total of 5 attempts",
    "通信料金がかかる場合があります。コードは10分間有効です。",
    "10万人が利用",
  ])("finds none in: %s", (text) => {
    expect(page(`<p>${text}</p>`)).toBe(false);
  });

  it.each([
    ["a read-only input", '<input readonly value="¥5,000">', true],
    ["a chosen option", "<select><option>1<option selected>€20</select>", true],
    ["an option not chosen", "<select><option>1<option>€20</select>", false],
    ["a text area", "<textarea>500 USD</textarea>", true],
    ["a hidden input", '<input type="hidden" value="¥5,000">', false],
    ["an input that does not show", '<input style="display:none" value="¥5,000">', false],
    ["a password input", '<input type="password" value="¥5,000">', false],
    ["text that does not show", "<p hidden>¥5,000</p>", false],
  ])("reads %s", (_, html, amount) => {
    expect(page(html)).toBe(amount);
  });

  it("finds a bare number beside a table cell that names an amount", () => {
    const row = (name: string) => page(`<table><tr><td>${name}</td><td>500.00</td></tr></table>`);
    expect(row("Amount (USD)")).toBe(true);
    expect(row("Version")).toBe(false);
  });

  it("reads far into the page, and takes one longer than it reads as showing an amount", () => {
    const words = (count: number) => `<p>${"word ".repeat(count)}</p>`;
    expect(page(words(3_900))).toBe(false);
    expect(page(`${words(3_900)}<p>¥1,000</p>`)).toBe(true);
    expect(page(words(25_000))).toBe(true);
  });
});

describe("codeShowsAmount (ADR 0022 amendment of 2026-12-26)", () => {
  const advert = "<aside><h2>Limited time</h2><p>All for $20/mo.</p></aside>";
  const code = "<label>Code <input name=code></label>";
  const amount = (html: string) => {
    document.body.innerHTML = html;
    return codeShowsAmount(document.querySelector<HTMLInputElement>("[name=code]")!);
  };

  it.each<[string, string, boolean]>([
    ["an advert outside the form", `${advert}<form>${code}</form>`, false],
    ["text in the form", `<form><p>$1,200</p>${code}</form>`, true],
    ["a control's value in the form", `<form><input readonly value="$5">${code}</form>`, true],
    ["a hidden control in the form", `<form><input type=hidden value="$5">${code}</form>`, false],
    ["a control of another form", `<form>${code}</form><input readonly value="$5">`, false],
    [
      "a control the form owns from outside it",
      `<form id=f>${code}</form><input form=f readonly value="$5">`,
      true,
    ],
    ["an advert outside the field's part", `${advert}<main><h1>Code</h1>${code}</main>`, false],
    ["text in the field's part", `<main><h1>Code</h1><p>$1,200</p>${code}</main>`, true],
    [
      "a control's value outside the field's part",
      `<select><option>$5</select><main><h1>Code</h1>${code}</main>`,
      false,
    ],
    [
      "a control's value in the field's part",
      `<main><h1>Code</h1><select><option>$5</select>${code}</main>`,
      true,
    ],
    ["the whole page around a field in no part", `<p>$20</p><div>${code}</div>`, true],
  ])("reads %s", (_, html, found) => {
    expect(amount(html)).toBe(found);
  });
});
