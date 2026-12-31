import { afterEach, describe, expect, it } from "vitest";
import type { PressKind } from "./identity-signs";
import { pressKind } from "./pressed";

// What a press on a page says of how the next page is reached (ADR 0035 amendment of 2026-12-31):
// a link that names an end, a payment or an order, or a button of the content, may be the act
// that the next page confirms. Synthetic pages only.
const address = location.href;
afterEach(() => {
  document.body.innerHTML = "";
  document.title = "";
  history.replaceState(null, "", address);
});
/** What a press on `#p` is, or on what stands in it at `at`. */
function kind(html: string, { at = "#p", ...init }: MouseEventInit & { at?: string } = {}) {
  document.body.innerHTML = html;
  let read: PressKind | undefined;
  addEventListener(
    "click",
    (event) => {
      event.preventDefault();
      read = pressKind(event);
    },
    { once: true, capture: true },
  );
  document
    .querySelector(at)!
    .dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true, cancelable: true, ...init }),
    );
  return read;
}
const link = (text: string, attributes = `href="/next"`) => `<a id="p" ${attributes}>${text}</a>`;
const others = (cases: readonly string[], expected: PressKind, html: (text: string) => string) =>
  cases.flatMap((text) => {
    const read = kind(html(text));
    return read === expected ? [] : [[text, read]];
  });

const ends = [
  "退会",
  "退会手続きへ",
  "解約はこちら",
  "アカウントを削除",
  "振込",
  "送金する",
  "出金",
  "注文を確定する",
  "購入手続きへ",
  "お支払い",
  "キャンセル手続き",
  "Delete account",
  "Close my account",
  "Cancel subscription",
  "Withdraw",
  "Transfer money",
  "Checkout",
  "Place order",
  "Pay now",
];
describe("a link", () => {
  it("that names a withdrawal, a deletion, a transfer or an order is no plain one", () => {
    expect(others(ends, "ending", (text) => link(text))).toEqual([]);
  });
  it("is one also where it stands in the site's header, navigation or footer", () => {
    for (const part of ["header", "nav", "footer"])
      expect(others(ends, "ending", (text) => `<${part}>${link(text)}</${part}>`)).toEqual([]);
  });
  it("names it by its accessible name, tooltip, picture or address too", () => {
    for (const html of [
      link("手続き", `href="/next" aria-label="退会"`),
      link("手続き", `href="/next" title="退会"`),
      link(`<img alt="退会">`),
      link("手続き", `href="/account/delete"`),
      link("手続き", `href="/taikai"`),
      link("手続き", `href="/%E9%80%80%E4%BC%9A"`),
    ])
      expect([html, kind(html)]).toEqual([html, "ending"]);
    // The query may name the page that comes next.
    expect(kind(link("会員情報", `href="/auth?page=/account/delete"`))).toBe("link");
  });
  it("that leads to where something is changed or shown is a plain one", () => {
    const plain = [
      "登録情報変更",
      "会員情報",
      "パスワード変更",
      "メールアドレスの変更",
      "設定",
      "アカウント",
      "マイページ",
      "Account settings",
      "Change password",
      "Edit profile",
      "Security",
    ];
    expect(others(plain, "link", (text) => link(text))).toEqual([]);
  });
  it("that only leads on says nothing of where to", () => {
    const onward = [
      "次へ",
      "次へ進む",
      "進む",
      "続ける",
      "続行",
      "こちら",
      "詳しくはこちら",
      "本人確認へ",
      "本人確認はこちら",
      "確認画面へ",
      "手続きへ進む",
      "Next",
      "Next step",
      "Continue",
      "Proceed",
      "Click here",
      "Here",
      "OK",
    ];
    expect(others(onward, "onward", (text) => link(text))).toEqual([]);
  });
  it("without a name, or to the page itself, may lead anywhere", () => {
    expect(kind(link(""))).toBe("other");
    expect(kind(link(`<img src="data:,">`))).toBe("other");
    expect(kind(link("メニュー", `href="#menu"`))).toBe("other");
  });
  it.each([
    ["退会", ""],
    ["", "<h1>退会のお手続き</h1>"],
    ["アカウントの削除 | サンプル", "<h1>サンプル</h1>"],
  ])("of a page of an end is one: title %j, heading %j", (title, head) => {
    document.title = title;
    expect(kind(`${head}${link("アンケート")}`)).toBe("ending");
    // The site's own links lead away from it.
    expect(kind(`${head}<header>${link("会員情報")}</header>`)).toBe("link");
  });
  it("that sends something is a button", () => {
    expect(kind(link("編集", `href="/x" data-method="post"`))).toBe("button");
    expect(kind(link("編集", `href="/x" data-turbo-method="delete"`))).toBe("button");
    expect(kind(link("退会", `href="/x" data-method="delete"`))).toBe("ending");
    expect(kind(link("編集", `href="/x" data-method="get"`))).toBe("link");
  });
  it("that leaves the tab as it is says nothing", () => {
    for (const html of [
      link("編集", `href="/x" target="_blank"`),
      link("編集", `href="/x" target="other"`),
      link("編集", `href="/x" download`),
      link("編集", `href="mailto:synthetic@login.example"`),
      link("編集", `href="tel:0"`),
    ])
      expect([html, kind(html)]).toEqual([html, undefined]);
    for (const key of ["ctrlKey", "metaKey", "shiftKey", "altKey"])
      expect([key, kind(link("編集"), { [key]: true })]).toEqual([key, undefined]);
    for (const target of ["_self", "_top", "_parent"])
      expect(kind(link("編集", `href="/x" target="${target}"`))).toBe("link");
  });
  it("is found from what stands in it, also in a shadow root", () => {
    expect(kind(link(`<b id="q">退会</b>`), { at: "#q" })).toBe("ending");
    document.body.innerHTML = `<div id="host"></div>`;
    const root = document.querySelector("#host")!.attachShadow({ mode: "open" });
    root.innerHTML = `<a href="/x">退会</a>`;
    let read: PressKind | undefined;
    addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        read = pressKind(event);
      },
      { once: true, capture: true },
    );
    root.querySelector("a")!.click();
    expect(read).toBe("ending");
  });
});

describe("a control that is no link", () => {
  const controls = (text: string) => [
    `<button id="p">${text}</button>`,
    `<input id="p" type="submit" value="${text}">`,
    `<input id="p" type="button" value="${text}">`,
    `<div id="p" role="button" tabindex="0">${text}</div>`,
    `<div id="p" onclick="void 0">${text}</div>`,
    `<a id="p" onclick="void 0">${text}</a>`,
    `<a id="p" href="javascript:void 0">${text}</a>`,
    `<details><summary id="p">${text}</summary></details>`,
    `<div id="p" style="cursor: pointer">${text}</div>`,
  ];
  it("of the content may be the act", () => {
    for (const html of controls("編集")) expect([html, kind(html)]).toEqual([html, "button"]);
  });
  it("that names an end is as a link of one, wherever it stands", () => {
    // A box that only its style makes one is not named.
    for (const html of controls("退会する").slice(0, -1))
      for (const part of ["main", "header", "nav", "footer"]) {
        const placed = `<${part}>${html}</${part}>`;
        expect([placed, kind(placed)]).toEqual([placed, "ending"]);
      }
  });
  it("of the site's header, navigation or footer only opens something", () => {
    for (const part of ["header", "nav", "footer"])
      expect(kind(`<${part}><button id="p">メニュー</button></${part}>`)).toBe("other");
  });
  it("that says only that it leaves is no end", () => {
    for (const text of ["キャンセル", "閉じる", "戻る", "Cancel", "Close"])
      expect([text, kind(`<button id="p">${text}</button>`)]).toEqual([text, "button"]);
  });
});

it("reads a press on a field or on nothing as one that says nothing sure", () => {
  for (const html of [
    `<input id="p">`,
    `<select id="p"><option>1</option></select>`,
    `<textarea id="p"></textarea>`,
    `<label id="p">x</label>`,
    `<p id="p">x</p>`,
  ])
    expect([html, kind(html)]).toEqual([html, "other"]);
});
