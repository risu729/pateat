import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { asksAccountDigits } from "../login/account-words";
import { bankNameStands } from "../login/bank-name";
import { ownInputTexts } from "./input-texts";

// ADR 0035 amendment of 2026-12-25: the texts that belong to one input itself, on synthetic
// pages in Chromium. Their banks' names tell whose text was read; every number is made up.

let title = "";
beforeEach(() => {
  title = document.title;
});
afterEach(() => {
  document.body.innerHTML = "";
  document.title = title;
});
const own = (html: string) => {
  document.body.innerHTML = html;
  return ownInputTexts(document.querySelector<HTMLInputElement>("#bank")!);
};
const texts = (html: string) => own(html).texts;
const all = (html: string) => texts(html).join("\n");
const input = `<input id="bank" maxlength="4">`;
const others = /あおぞら|はなぞの|さくら|もみじ/u;

describe("the texts that belong to an input itself", () => {
  // As a card issuer's member registration asks for them: a table of one form.
  const table = (row: string) => `<h1>あおぞら信用金庫カード会員登録</h1>
    <form><table>
      <tr><th>カードの有効期限 必須</th><td><input id="month" maxlength="2"> /
        <input id="year" maxlength="2"><p>はなぞの銀行のカードの有効期限</p></td></tr>
      ${row}
      <tr><th>会員番号</th><td><input id="member"> さくら銀行</td></tr>
    </table></form><p>もみじ銀行からのお知らせ</p>`;

  it("are its table row's, with the explanation under it, and no other row's", () => {
    document.title = "あおぞら信用金庫";
    const read = all(
      table(`<tr><th>お支払い口座の口座番号下4桁 必須</th><td>${input} 〔半角数字〕
        <p>総合口座通帳（通常貯金）に記載されているみどり銀行口座の記号番号の下4桁を入力してください。</p>
        <p>例）記号：11960 番号12345671 ⇒「5671」を入力</p></td></tr>`),
    );
    expect(read).toContain("みどり銀行口座の記号番号");
    expect(read).toContain("お支払い口座の口座番号");
    expect(read).not.toMatch(others);
    // A long number of the page stays in the page.
    expect(read).not.toContain("12345671");
  });

  it("name the bank a card issuer's own words give, and no other", () => {
    const read = own(
      table(`<tr><td>お支払い口座の口座番号下4桁 必須</td><td>${input}<span>〔半角数字〕</span>
        <div>総合口座通帳（通常貯金）に記載されているゆうちょ銀行口座の記号番号の下4桁を入力してください。
        例）記号：11960 番号12345671 ⇒「5671」を入力</div></td></tr>`),
    );
    expect(asksAccountDigits(read)).toBe(true);
    expect(bankNameStands("ゆうちょ銀行", read.texts)).toBe(true);
    for (const name of ["あおぞら信用金庫", "はなぞの銀行", "さくら銀行", "もみじ銀行"])
      expect(bankNameStands(name, read.texts), name).toBe(false);
  });

  it("are its label and description where it shares its row with another field", () => {
    const read = all(
      table(`<tr><td><label for="bank">みどり銀行の下4桁</label>${input}
        <label for="other">さくら銀行の下4桁</label><input id="other"></td></tr>`),
    );
    expect(read).toContain("みどり銀行");
    expect(read).not.toMatch(others);
  });

  it.each([
    `<div contenteditable="true"></div>`,
    `<div role="textbox"></div>`,
    `<button role="combobox">1</button>`,
  ])("count the page's own text box in the row as another field: %s", (box) => {
    const read = own(`<div><p>会員番号下4桁 みどり銀行</p>${box}${input}</div>`);
    expect(read.texts.join("")).not.toContain("みどり銀行");
  });

  it("count a hidden field of the row as another one", () => {
    const row = (hidden: string) =>
      table(`<tr><th>口座番号</th><td>${input}${hidden}<p>みどり銀行</p></td></tr>`);
    expect(all(row(""))).toContain("みどり銀行");
    expect(all(row(`<input id="other" style="display: none">`))).not.toMatch(others);
  });

  it.each([
    ["a list item", `<ul><li>さくら銀行 <input></li><li>みどり銀行 ${input}</li></ul>`],
    [
      "a term and its definition",
      `<dl><dt>さくら銀行</dt><dd><input></dd><dt>みどり銀行</dt><dd>${input}</dd></dl>`,
    ],
    [
      "a definition before it under the same term",
      `<dl><dt>さくら銀行</dt><dd>もみじ</dd><dt>口座</dt><dd>みどり銀行</dd><dd>${input}</dd></dl>`,
    ],
    [
      "a definition after it under the same term",
      `<dl><dt>口座</dt><dd>${input}</dd><dd>みどり銀行</dd><dt>会員</dt><dd>さくら銀行</dd></dl>`,
    ],
    [
      "its own definition where another one of the term holds a field",
      `<dl><dt>さくら銀行</dt><dd>もみじ<input></dd><dd><div>みどり銀行 ${input}</div></dd></dl>`,
    ],
    [
      "a block that holds its label, further up than a label by layout is",
      `<section><p>さくら銀行</p><input></section><div><label for="bank">口座</label>
        <div><div><div>${input}</div></div></div><p>みどり銀行</p></div><p>もみじ銀行</p><input>`,
    ],
    [
      "no block further up than that without its label",
      `<div><p>さくら銀行</p><div><div>みどり銀行<div>${input}</div></div></div></div>
        <label for="bank">口座</label><input>`,
    ],
    [
      "a layout without a table",
      `<form><div><div>さくら銀行</div><div><input></div></div>
        <div><div>みどり銀行</div><div>${input}</div></div></form>`,
    ],
    ["an input beside its text alone in the page", `<div>みどり銀行 ${input}</div>`],
    [
      "a title, not the text that stands before it",
      `<form><p>さくら銀行</p><input id="bank" title="みどり銀行"><input></form>`,
    ],
    ["an aria description", `${input}<p id="note">みどり銀行</p>`],
  ])("are those of %s", (name, html) => {
    document.body.innerHTML = html;
    const bank = document.querySelector<HTMLInputElement>("#bank")!;
    if (name === "an aria description") bank.setAttribute("aria-describedby", "note");
    const read = ownInputTexts(bank).texts.join("\n");
    expect(read).toContain("みどり銀行");
    expect(read).not.toMatch(others);
  });

  it("are read in a shadow root as in the page", () => {
    document.body.innerHTML = `<p>さくら銀行</p><div id="host"></div>`;
    const root = document.querySelector("#host")!.attachShadow({ mode: "open" });
    root.innerHTML = `<table><tr><th>みどり銀行</th><td>${input}</td></tr></table>`;
    const read = ownInputTexts(root.querySelector<HTMLInputElement>("#bank")!).texts.join("\n");
    expect(read).toContain("みどり銀行");
    expect(read).not.toMatch(others);
  });

  it("never hold a heading's or an announcement's text", () => {
    const row = (inner: string) => `<table><tr><td>${inner}${input}口座番号</td></tr></table>`;
    for (const inner of [
      "<h2>さくら銀行</h2>",
      `<div role="heading" aria-level="2">さくら銀行</div>`,
      `<div role="alert">さくら銀行</div>`,
    ]) {
      const read = all(row(inner));
      expect(read, inner).toContain("口座番号");
      expect(read, inner).not.toMatch(others);
    }
    // Nor does a label that is the heading itself.
    expect(all(`<h2 id="t">さくら銀行</h2><input id="bank" aria-labelledby="t">`)).not.toMatch(
      others,
    );
  });

  it("never hold what the row does not show, or what stands in the input", () => {
    const read = all(`<table><tr><td>口座番号 <input id="bank" value="もみじ銀行">
      <span style="display: none">さくら銀行</span></td></tr></table>`);
    expect(read).toContain("口座番号");
    expect(read).not.toMatch(others);
  });

  it("leave out a row of more than a thousand characters", () => {
    const row = (length: number) =>
      `<table><tr><td><label for="bank">口座</label>${input}<p>みどり銀行${"あ".repeat(length)}</p></td></tr></table>`;
    expect(all(row(900))).toContain("みどり銀行");
    expect(all(row(1100))).not.toContain("みどり銀行ああ");
  });

  it.each([
    ["a button", `<button type="button">さくら銀行</button>`],
    ["a button drawn as a link", `<a role="button">さくら銀行</a>`],
    ["an input that is a button", `<input type="button" value="さくら銀行">`],
    ["an image that is a button", `<input type="image" alt="さくら銀行">`],
  ])("are its row's beside %s, whose own text says nothing of it", (_name, button) => {
    const read = all(
      `<table><tr><th>口座番号</th><td>${input}${button}みどり銀行</td></tr></table>`,
    );
    expect(read).toContain("みどり銀行");
    expect(read).not.toMatch(others);
  });

  it("hold a link's text, which may be the bank's name in its sentence", () => {
    const read = all(
      `<table><tr><td>${input}<a href="#help">みどり銀行</a>の口座番号</td></tr></table>`,
    );
    expect(read).toContain("みどり銀行の口座番号");
  });

  it("are none for an input alone in the page's body or form", () => {
    expect(own(input)).toEqual({ labels: [], texts: [] });
    expect(texts(`<p>さくら銀行</p><form>${input}<button>次へ</button></form>`)).toEqual([]);
  });
});

describe("the texts of an input whose table or list is inside another row", () => {
  // A form's other rows, each with its own field.
  const form = (row: string) => `<form><table>
    <tr><th>さくら銀行の会員番号</th><td><input></td></tr>${row}
    <tr><th>もみじ銀行</th><td><table><tr><td><input></td></tr></table></td></tr></table></form>`;
  const nested = `<table><tr><td>${input}</td><td>半角数字</td></tr></table>`;

  it.each([
    ["the row that heads it", `<tr><th>みどり銀行の口座番号</th><td>${nested}</td></tr>`],
    [
      "an explanation in the outer cell",
      `<tr><th>口座番号</th><td>${nested}<p>みどり銀行</p></td></tr>`,
    ],
    [
      "an explanation in a row of its own inside",
      `<tr><th>口座番号</th><td><table><tr><td>${input}</td></tr>
        <tr><td>みどり銀行</td></tr></table></td></tr>`,
    ],
    [
      "two tables",
      `<tr><th>みどり銀行</th><td><table><tr><td>${nested}</td></tr></table></td></tr>`,
    ],
    ["a list", `<tr><th>みどり銀行</th><td><ul><li>${input}</li></ul></td></tr>`],
    [
      "a definition",
      `<tr><td><dl><dt>みどり銀行</dt><dd>${nested}</dd><dt>会員</dt><dd>さくら</dd></dl></td></tr>`,
    ],
  ])("are those of %s", (_name, row) => {
    const read = all(form(row));
    expect(read).toContain("みどり銀行");
    expect(read).not.toMatch(others);
  });

  it("leave out entries beside its own, and keep a table in its explanation", () => {
    const read = all(
      form(`<tr><th>口座番号</th><td><table>
        <tr><th>会員</th><td>さくら銀行</td></tr>
        <tr><td>${input}<table><tr><td>みどり銀行</td><td>記号番号</td></tr></table></td></tr>
      </table><ul><li>あさひ銀行</li></ul></td></tr>`),
    );
    expect(read).toContain("みどり銀行");
    expect(read).toContain("あさひ銀行");
    expect(read).not.toMatch(others);
    const list = all(form(`<tr><td><ul><li>さくら銀行</li><li>みどり${input}</li></ul></td></tr>`));
    expect(list).toContain("みどり");
    expect(list).not.toMatch(others);
  });

  it("are the inner row's alone where the outer one holds another field, or a form is between", () => {
    const outer = (inner: string) => `<table><tr><th>さくら銀行</th><td>${inner}</td></tr></table>`;
    const row = `<table><tr><td>みどり銀行${input}</td></tr></table>`;
    for (const html of [outer(`${row}<input>`), outer(`<form>${row}</form>`)]) {
      const read = all(html);
      expect(read).toContain("みどり銀行");
      expect(read).not.toMatch(others);
    }
  });

  it("are the inner row's alone where the outer one is too long", () => {
    const read = all(
      form(`<tr><th>口座</th><td><table><tr><td>みどり銀行${input}</td></tr></table>
        <p>さくら銀行${"あ".repeat(1100)}</p></td></tr>`),
    );
    expect(read).toContain("みどり銀行");
    expect(read).not.toMatch(others);
  });

  it("are read in a row outside any table", () => {
    document.body.replaceChildren();
    const row = document.body.appendChild(document.createElement("tr"));
    const cell = row.appendChild(document.createElement("td"));
    cell.innerHTML = `みどり銀行${input}`;
    expect(ownInputTexts(cell.querySelector("input")!).texts).toEqual(["みどり銀行"]);
  });
});

describe("the texts that label an input", () => {
  it.each([
    [
      "its label and the cells before its own",
      `<table><tr><th>口座番号</th><td>必須</td><td><label for="bank">下4桁</label>${input}
        会員番号</td><td>カード番号</td></tr></table>`,
      ["下4桁", "必須", "口座番号"],
    ],
    [
      "the cells before the ones around it",
      `<table><tr><th>会員番号下4桁</th><td><table><tr><td>数字</td><td>${input}</td></tr></table>
        </td></tr></table>`,
      ["数字", "会員番号下4桁"],
    ],
    [
      "a definition's term",
      `<dl><dt>会員番号</dt><dd>口座</dd><dd>${input}カード番号</dd></dl>`,
      ["会員番号", "口座"],
    ],
    [
      "the text before it in a layout",
      `<div><div>会員番号下4桁</div><div>${input}<p>口座</p></div></div>`,
      ["会員番号下4桁"],
    ],
    ["its title", `<input id="bank" title="カード番号">`, ["カード番号"]],
  ])("are %s", (_name, html, labels) => {
    expect(new Set(own(html).labels)).toEqual(new Set(labels));
  });
});
