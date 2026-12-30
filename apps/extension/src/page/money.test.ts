import { afterEach, describe, expect, it } from "vitest";
import { moneySigns } from "./money";
import { noMoneySigns as none, wordDigest } from "./money-signs";

// What a page says of money, where a passkey asked again after the login is not answered (ADR
// 0035 amendment of 2026-12-30). Synthetic pages only.
afterEach(() => {
  document.head.querySelectorAll("meta[name], meta[property]").forEach((meta) => meta.remove());
  document.body.innerHTML = "";
  document.title = "";
});
const show = (html: string, title = "Synthetic") => {
  document.title = title;
  document.body.innerHTML = html;
  return moneySigns(document);
};
/** Whether anything names a money's move, or an amount is asked for. */
const moves = (html: string, title?: string) => {
  const { amount, titles, words, offers } = show(html, title);
  return amount === "asked" || [...titles, ...words, ...offers].length > 0;
};
/** Nothing of money beside something to press. */
const pressable = { ...none, controls: true };
const details = `<h1>お客様情報</h1><p>これより先は重要情報のため、パスキー認証を行ってください。</p>
  <button>認証</button>`;

describe("what a page says of money", () => {
  it("is nothing on a menu page, nor on one that guards the account's details", () => {
    expect(show(details)).toEqual(pressable);
    expect(
      show(`<h1>マイページ</h1><h2>登録情報・変更</h2><ul><li><a href="/info">お客様情報</a></li>
        <li><a href="/password">パスワード変更</a></li></ul><button>ログアウト</button>`),
    ).toEqual(pressable);
  });
  it.each([
    ["a list", "ul", "li"],
    ["plain elements", "div", "div"],
  ])(
    "is nothing where a side menu of %s names a withdrawal and a script opens it",
    (_name, list, item) => {
      const link = (text: string, attributes: string) =>
        `<${item}><a ${attributes}>${text}</a></${item}>`;
      const menu = `<div id="side"><${list}>
      ${link("ホーム", `href="/home"`)}
      ${link("出金・振替", `href="" onclick="return false"`)}
      ${link("出金", `href="/withdraw"`)}${link("振替", `href="/move"`)}
      ${link("お客様情報", `href="/info"`)}</${list}></div>`;
      const page = `${menu}<div><h2>お客様情報</h2><p>パスキー認証</p>
      <form action="/verify" method="post"><input type="button" value="認証"></form></div>`;
      expect(show(page, "マイページ")).toEqual(pressable);
    },
  );
  it("tells an amount that is asked for from one that is only shown", () => {
    expect(show(`${details}<p>口座残高 1,000円</p>`)).toEqual({ ...pressable, amount: "shown" });
    expect(show(`${details}<input readonly value="¥25,000">`).amount).toBe("asked");
    expect(show(`<form><p>1,000円</p><input type="button" value="認証"></form>`).amount).toBe(
      "asked",
    );
    expect(show(`<p>1,000円</p><form><button>認証</button></form>`).amount).toBe("shown");
    expect(show(`<form><p>1,000円</p><button hidden>認証</button></form>`).amount).toBe("shown");
  });
  it.each([
    ["a heading", `<h2>振込内容の確認</h2><button>認証</button>`],
    ["a lower heading", `<h5>ご注文の確認</h5><button>認証</button>`],
    ["a heading by its role", `<div role="heading" aria-level="2">出金</div><button>認証</button>`],
    ["a heading in a part's bar", `<main><header><h1>お振込</h1></header></main>`],
    [
      "a button in a dialog's bar",
      `<div role="dialog"><footer><button>振込</button></footer></div>`,
    ],
    ["a button", `<h1>確認</h1><button>振込を実行する</button>`],
    ["an input button", `<h1>確認</h1><input type="submit" value="売却する">`],
    ["a button by its role", `<h1>Confirm</h1><div role="button" tabindex="0">Place order</div>`],
    ["a legend", `<fieldset><legend>Withdrawal</legend></fieldset><button>Verify</button>`],
    ["a script link alone", `<h1>確認</h1><a href="javascript:;">注文する</a>`],
    [
      "a script link beside one link",
      `<h1>確認</h1><div><a href="/cart">戻る</a><a href="#" onclick="return false">注文する</a></div>`,
    ],
    [
      "a script link in a list with an amount",
      `<ul><li><a href="/1">A</a> 500円</li><li><a href="/2">B</a></li>
        <li><a href="javascript:;">注文する</a></li></ul>`,
    ],
    [
      "a script link beside links and a text",
      `<div>確認しました<a href="/1">A</a><a href="/2">B</a><a href="javascript:;">注文する</a></div>`,
    ],
    ["a heading that links elsewhere", `<h1><a href="/transfer">振込</a></h1>`],
    ["a heading that links to its own page", `<h1><a href="#">振込</a></h1>`],
  ])("is something where %s names a money's move", (_name, html) => {
    expect(moves(html)).toBe(true);
  });
  it("reads neither the navigation, the header nor the footer", () => {
    const bars = `<header><h1>〇〇ネット取引</h1><button>入出金</button>
        <nav><h2>お取引</h2><button>注文</button></nav></header>
      <div role="banner"><h2>お取引</h2></div>
      <footer><h2>お振込のご案内</h2><button>注文</button></footer>
      <div role="contentinfo"><h2>お取引</h2></div>`;
    expect(show(`${bars}<a href="/transfer">振込</a>${details}`)).toEqual(pressable);
  });
  it("reads no logo", () => {
    expect(show(`<h1><a href="/">〇〇ネット取引</a></h1>${details}`)).toEqual(pressable);
    expect(show(`<a href="${location.origin}/"><h1>〇〇ネット取引</h1></a>${details}`)).toEqual(
      pressable,
    );
    expect(moves(`<h1><a href="/">〇〇ネット取引</a> 振込</h1>`)).toBe(true);
  });
  it("reads each part of a title, but not the name the site gives itself", () => {
    const own = [wordDigest("振込")];
    for (const title of ["振込 | 〇〇", "〇〇｜振込", "〇〇 - 振込", "〇〇：振込", "【〇〇】振込"])
      expect(show(details, title)).toEqual({ ...pressable, titles: own });
    const named = `<a href="/"><img alt="〇〇 ネット取引"></a>${details}`;
    expect(show(named, "お客様情報 | 〇〇　ネット取引")).toEqual(pressable);
    expect(show(named, "振込 | 〇〇 ネット取引")).toEqual({ ...pressable, titles: own });
    const meta = document.createElement("meta");
    meta.setAttribute("property", "og:site_name");
    meta.content = "〇〇決済";
    document.head.append(meta);
    expect(show(`<div><h1>〇〇決済</h1></div>${details}`, "〇〇決済")).toEqual(pressable);
  });
  it("gives digests, never a text", () => {
    const said = show(`<h1>振込</h1><button>注文</button>`, "Synthetic - Orders");
    expect(said).toEqual({
      amount: "none",
      titles: [wordDigest("orders")],
      words: [wordDigest("注文"), wordDigest("振込")],
      offers: [],
      controls: true,
    });
    expect(JSON.stringify(said)).not.toMatch(/振込|注文|orders/iu);
  });
  it("counts more words than are compared as asking for an amount", () => {
    const many = Array.from({ length: 51 }, (_, at) => `<button>注文 ${at}</button>`).join("");
    expect(show(many)).toMatchObject({ amount: "asked" });
    expect(show(many).words).toHaveLength(50);
  });
  it("does not count what the page hides", () => {
    expect(
      show(`${details}<h2 hidden>振込</h2><button style="display:none">注文</button>`),
    ).toEqual(pressable);
  });
  it("reads the page behind an open dialog", () => {
    const dialog = `<div role="dialog" aria-modal="true"><h2>本人確認</h2><button>認証</button></div>`;
    expect(moves(`<main aria-hidden="true"><h1>振込内容の確認</h1></main>${dialog}`)).toBe(true);
    expect(show(`<main aria-hidden="true"><p>1,000円</p></main>${dialog}`).amount).toBe("shown");
  });
});

// As the home page of #2561: its headings name the services, and it has nothing to send or press.
describe("a page whose headings only name what the site offers", () => {
  const savings = [wordDigest("らくらく積立")];
  const home = (more = "") => `<div id="side"><ul>
      <li><a href="/home">ホーム</a></li><li><a href="javascript:void(0);">出金・振替</a></li>
      <li><a href="/withdraw">出金</a></li><li><a href="/info">お客様情報</a></li></ul></div>
    <h1>マイページ</h1><h2>らくらく積立</h2><p>少額からはじめられます</p>
    <a href="/savings">詳しく見る</a> <a href="javascript:void(0);">お知らせ</a>
    <div style="display:none"><input type="button" value="閉じる"></div>${more}`;

  it("has them apart from the words of a page that moves money", () => {
    expect(show(home())).toEqual({ ...none, offers: savings });
  });
  it.each([
    ["a form", `<form action="/next"><a href="/next">次へ</a></form>`],
    ["a form of hidden fields", `<form><input type="hidden" name="token" value="1"></form>`],
    ["a button", `<button>次へ</button>`],
    ["an input button", `<input type="button" value="次へ">`],
    ["a field", `<input name="memo">`],
    ["a large field", `<textarea></textarea>`],
    ["a choice", `<select><option>普通</option></select>`],
    ["a button by its role", `<div role="button" tabindex="0">次へ</div>`],
    ["a tab stop with a pointer", `<div tabindex="0" style="cursor:pointer">次へ</div>`],
    ["editable text", `<div contenteditable="true">0</div>`],
    ["a field by its role", `<div role="textbox">0</div>`],
    ["a frame", `<iframe srcdoc="<form><button>次へ</button></form>"></iframe>`],
    ["a button in a part's bar", `<main><footer><button>次へ</button></footer></main>`],
  ])("counts them as such words beside %s", (_name, control) => {
    expect(show(home(control))).toEqual({ ...none, words: savings, controls: true });
  });
  it("counts them as such words beside an amount", () => {
    expect(show(home("<p>1,000円</p>"))).toEqual({ ...none, amount: "shown", words: savings });
  });
  it.each([
    ["the header", `<header><form><input name="q"><button>検索</button></form></header>`],
    [
      "the navigation",
      `<nav><button>メニュー</button><select><option>日本語</option></select></nav>`,
    ],
    ["the footer", `<footer><form><input name="mail"><button>登録</button></form></footer>`],
    [
      "a part that is not shown",
      `<div hidden><button>次へ</button><input name="memo"><select></select>
        <div role="button">次へ</div><iframe></iframe></div>`,
    ],
  ])("does not count what stands in %s", (_name, control) => {
    expect(show(home(control))).toEqual({ ...none, offers: savings });
  });
  it("still counts a script link that names a move, and a part of the title", () => {
    expect(show(home(`<p>確認<a href="javascript:void(0);">注文する</a></p>`))).toEqual({
      ...none,
      words: [wordDigest("注文する")],
      offers: savings,
    });
    expect(show(home(), "振込 | 〇〇")).toEqual({
      ...none,
      titles: [wordDigest("振込")],
      offers: savings,
    });
  });
  it("leaves out the site's own name", () => {
    expect(show(`<a href="/"><img alt="〇〇証券取引"></a><h1>〇〇証券取引</h1>`)).toEqual(none);
  });
  it("counts more of them than are compared as asking for an amount", () => {
    const many = Array.from({ length: 51 }, (_, at) => `<h2>積立 ${at}</h2>`).join("");
    expect(show(many)).toMatchObject({ amount: "asked", words: [] });
    expect(show(many).offers).toHaveLength(50);
  });
});
