import { afterEach, describe, expect, it } from "vitest";
import { pageMovesMoney } from "./money";

// Whether a page may move money, where a passkey asked again after the login is not answered
// (ADR 0035 amendment of 2026-12-30). Synthetic pages only.
afterEach(() => {
  document.body.innerHTML = "";
  document.title = "";
});
const moves = (html: string, title = "Synthetic") => {
  document.title = title;
  document.body.innerHTML = html;
  return pageMovesMoney(document);
};
const details = `<h1>お客様情報</h1><p>これより先は重要情報のため、パスキー認証を行ってください。</p>
  <button>認証</button>`;

describe("whether a page may move money", () => {
  it("is not so of a menu page, nor of one that guards the account's details", () => {
    expect(moves(details)).toBe(false);
    expect(
      moves(`<h1>マイページ</h1><h2>登録情報・変更</h2><ul><li><a href="/info">お客様情報</a></li>
        <li><a href="/password">パスワード変更</a></li></ul><button>ログアウト</button>`),
    ).toBe(false);
  });
  it("is so of a page that shows an amount anywhere, also in a control", () => {
    expect(moves(`${details}<p>口座残高 1,000円</p>`)).toBe(true);
    expect(moves(`${details}<input readonly value="¥25,000">`)).toBe(true);
  });
  it.each([
    ["a heading", `<h2>振込内容の確認</h2><button>認証</button>`],
    ["a lower heading", `<h5>ご注文の確認</h5><button>認証</button>`],
    ["a heading by its role", `<div role="heading" aria-level="2">出金</div><button>認証</button>`],
    ["a heading in the page's bar", `<header><h1>お振込</h1></header><button>認証</button>`],
    ["a button", `<h1>確認</h1><button>振込を実行する</button>`],
    ["an input button", `<h1>確認</h1><input type="submit" value="売却する">`],
    ["a button by its role", `<h1>Confirm</h1><div role="button" tabindex="0">Place order</div>`],
    ["a legend", `<fieldset><legend>Withdrawal</legend></fieldset><button>Verify</button>`],
  ])("is so of a page where %s names it", (_name, html) => {
    expect(moves(html)).toBe(true);
  });
  it("is so of a page whose title alone names it", () => {
    expect(moves(details, "振込 | Synthetic")).toBe(true);
  });
  it("reads no link, and neither the navigation nor the header's buttons", () => {
    const menu = `<header><button>入出金</button><nav><h2>お取引</h2><button>注文</button></nav></header>
      <a href="/transfer">振込</a>`;
    expect(moves(`${menu}${details}`)).toBe(false);
  });
  it("does not count what the page hides", () => {
    expect(moves(`${details}<h2 hidden>振込</h2><button style="display:none">注文</button>`)).toBe(
      false,
    );
  });
  it("reads the page behind an open dialog", () => {
    expect(
      moves(`<main aria-hidden="true"><h1>振込内容の確認</h1></main>
        <div role="dialog" aria-modal="true"><h2>本人確認</h2><button>認証</button></div>`),
    ).toBe(true);
    expect(
      moves(`<main aria-hidden="true"><p>1,000円</p></main>
        <div role="dialog" aria-modal="true"><h2>本人確認</h2><button>認証</button></div>`),
    ).toBe(true);
  });
});
