import { afterEach, describe, expect, it } from "vitest";
import { namesPayment } from "./card-payment";

// ADR 0035 amendment of 2026-12-25: whether a card verification form's page may take a
// payment, on synthetic pages in Chromium.

const fields = `<label>Expiry date <input id="exp"></label>
  <label>Security code <input id="cvc" maxlength="4"></label>`;

function read(html: string, title = "Example Card"): boolean {
  document.title = title;
  document.body.innerHTML = html;
  return namesPayment([...document.querySelectorAll<HTMLInputElement>("#exp, #cvc")]);
}

afterEach(() => {
  document.title = "";
  document.body.innerHTML = "";
});

describe("the local payment check of a card verification form", () => {
  it.each([
    ["a bank's check", `<h1>Confirm it is you</h1><form>${fields}<button>Next</button></form>`],
    [
      "a change of the account",
      `<h1>ご登録情報の変更</h1><form><p>変更にはカードの確認が必要です。</p>${fields}<button>次へ</button></form>`,
    ],
    [
      "words of a payment elsewhere on the page",
      `<nav><a href="/pay">お支払い</a></nav><h1>本人確認</h1><form>${fields}<button>次へ</button></form>`,
    ],
    [
      // JP BANK CARD's page, its text as read on 2026-12-25.
      "the number of the account a card is paid from",
      `<p><a href="/bill">お支払い金額・明細照会</a></p><h2>カードお届け内容変更（ご勤務先情報等の変更）</h2><form>
        <p>現在ログインされているカードについて、下の項目を入力のうえ、カードお届け内容の変更をする場合は、【次へ進む】を押してください。</p>
        <p>カードの有効期限 必須 MONTH/YEAR 〔半角数字〕</p>${fields}
        <p>セキュリティコード 必須 現在ログインされているカードの裏面に印字されているセキュリティコード（3桁の番号）を入力してください。</p>
        <table><tr><th>お支払い口座の口座番号下4桁 必須</th><td><input name="account">総合口座通帳（通常貯金）に記載されているゆうちょ銀行口座の記号番号の下4桁を入力してください。</td></tr></table>
        <a href="#">戻る</a><input type="submit" value="次へ進む"></form>
        <p><a href="/how">カードご利用代金のお支払い方法</a></p>`,
    ],
    [
      "a heading that does not show",
      `<h2 style="display:none">お支払い方法</h2><form>${fields}<button>次へ</button></form>`,
    ],
    [
      "a brand's name and the words in order to",
      `<h1>Example Pay</h1><form><p>In order to go on, enter both.</p>${fields}<button>Next</button></form>`,
    ],
    [
      "words of a payment in the navigation beside a form without a submit button",
      `<nav><button>振込</button></nav><h1>本人確認</h1><form>${fields}</form><button>次へ</button>`,
    ],
    [
      "words of a payment on a button beside a form with its own submit button",
      `<h1>本人確認</h1><form>${fields}<button>次へ</button></form><button>振込</button>`,
    ],
    [
      "words of a payment in the page's header beside a form without a submit button",
      `<header><button>振込</button></header><div role="banner"><a href="#" role="button">お支払い</a></div>
        <h1>本人確認</h1><form>${fields}</form><button>次へ</button>`,
    ],
    ["no form at all", `<div>${fields}<a role="button" tabindex="0">Next</a></div>`],
  ])("lets %s pass", (_name, html) => {
    expect(read(html)).toBe(false);
  });

  it.each([
    ["an amount outside the form", `<p>¥1,000</p><form>${fields}<button>Next</button></form>`],
    ["a heading", `<h3>お支払い手続き</h3><form>${fields}<button>次へ</button></form>`],
    [
      "a payment beside the account it is paid from",
      `<form><p>お支払い口座の口座番号 お支払いください</p>${fields}<button>次へ</button></form>`,
    ],
    [
      "a payment's heading right before an account's number",
      `<form><div>お支払い</div><div>口座番号</div>${fields}<button>次へ</button></form>`,
    ],
    [
      "money taken from the paying account",
      `<form><p>お支払い口座の口座番号から引き落とします</p>${fields}<button>次へ</button></form>`,
    ],
    ["the form's text", `<form><p>ご注文を確定します</p>${fields}<button>次へ</button></form>`],
    ["the form's button", `<form>${fields}<button>注 文 する</button></form>`],
    ["a button's name", `<form>${fields}<button aria-label="Place order">Go</button></form>`],
    ["an input button", `<form>${fields}<input type="submit" value="Pay now"></form>`],
    ["an image button", `<form>${fields}<input type="image" alt="購入する" src="data:,"></form>`],
    [
      "a button of the form outside it",
      `<form id="f">${fields}</form><button form="f">振込を実行</button>`,
    ],
    [
      "a script button beside inputs without a form",
      `<div>${fields}</div><a href="#" role="button">送金する</a>`,
    ],
    [
      "a script button far from inputs without a form, past a helper button",
      `<main><div>${fields}<button>番号の場所を見る</button></div></main><footer><button>注文を確定する</button></footer>`,
    ],
    [
      "a script button in a header that holds the inputs",
      `<header><div>${fields}</div><p><button>送金する</button></p></header><button>次へ</button>`,
    ],
    [
      "another form's button beside a form without one",
      `<form>${fields}</form><form><button>注文を確定する</button></form>`,
    ],
    [
      "a script button in the header of a dialog, beside a form without a submit button",
      `<div role="dialog"><header><button>注文を確定する</button></header><form>${fields}</form></div>`,
    ],
    [
      "a script button in the header of a part marked only as modal",
      `<div aria-modal="true"><header><button>注文を確定する</button></header><form>${fields}</form></div>`,
    ],
    [
      "a script button in the header of the main part",
      `<main><header><button>Pay now</button></header><form>${fields}</form></main>`,
    ],
    [
      "a script button in a section's header, past a helper button without a form",
      `<section><header><button>送金する</button></header><div>${fields}<button>番号の場所を見る</button></div></section>`,
    ],
    ["a transfer", `<h1>Send money</h1><form>${fields}<button>Next</button></form>`],
    ["a charge", `<form><p>We will charge this card.</p>${fields}<button>Next</button></form>`],
    ["half-width words", `<h1>ﾁｬｰｼﾞ</h1><form>${fields}<button>次へ</button></form>`],
    [
      "more text than is read",
      `<form><p>${"text ".repeat(1000)}</p>${fields}<button>Next</button></form>`,
    ],
  ])("reads %s as a payment", (_name, html) => {
    expect(read(html)).toBe(true);
  });

  it.each([
    "キャッシング申込",
    "キャッシングのお申し込み",
    "カートの中身",
    "ショッピングカート",
    "ｶｰﾄを見る",
    "お会計",
    "会計へ進む",
    "レジに進む",
    "予約を確定する",
    "寄付する",
    "ご寄附のお願い",
    "Subscribe",
    "Donate now",
    "Your donation",
    "Complete booking",
    "Confirm your reservation",
    "Shopping cart",
    "Add to basket",
  ])("reads the heading %j as a payment", (heading) => {
    expect(read(`<h1>${heading}</h1><form>${fields}<button>次へ</button></form>`)).toBe(true);
  });

  it.each([
    "カード情報の確認",
    "ｶｰﾄﾞ会員さま",
    "クレジットカードの確認",
    "ICカードリーダー",
    "カートリッジ",
    "会計年度",
    "お申込内容の確認",
    "キャッシング枠の確認",
    "暗証番号の照会",
    "ご利用明細",
    "予約変更",
    "お届け先の変更",
    "Card verification",
    "Confirm your card",
    "Cardholder details",
    "Your account",
    "Change your address",
    "Complete the check",
  ])("reads the heading %j of an account's page as none", (heading) => {
    expect(read(`<h1>${heading}</h1><form>${fields}<button>次へ</button></form>`)).toBe(false);
  });

  it("reads the title", () => {
    const html = `<form>${fields}<button>次へ</button></form>`;
    expect(read(html, "決済の確認")).toBe(true);
    expect(read(html, "カードの確認")).toBe(false);
  });
});
