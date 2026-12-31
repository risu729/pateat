import { afterEach, describe, expect, it } from "vitest";
import { identityPage, type IdentityValue } from "./identity-page";
import type { PressKind } from "./identity-signs";
import { pressKind } from "./pressed";

// Runs in Chromium (vitest browser mode) so layout and visibility are real. Synthetic pages and
// values only (ADR 0035 amendment of 2026-12-31).
const address = location.href;
afterEach(() => {
  document.body.innerHTML = "";
  document.title = "";
  history.replaceState(null, "", address);
});
const password: IdentityValue = { password: true };
/** `pressed` with the text of the button that would be, or why none is. */
function reads(html: string, value: IdentityValue, title = "", path?: string): string {
  document.body.innerHTML = html;
  document.title = title;
  if (path) history.replaceState(null, "", path);
  const page = identityPage(document.querySelector<HTMLInputElement>("#v")!, value);
  if (typeof page === "string") return page;
  return `pressed ${page.button.textContent || (page.button as HTMLInputElement).value}`;
}
const page = ({
  head = "パスワードの確認",
  text = "",
  label = "パスワード",
  type = "password",
  more = "",
  button = "確認する",
  action = "/confirm",
} = {}) =>
  `<main><h1>${head}</h1><p>${text}</p><form action="${action}" method="post">
    <label for="v">${label}</label><input id="v" type="${type}">${more}
    <button>${button}</button></form></main>`;

describe("identityPage", () => {
  const answerPage = `<header><nav><a href="/edit">登録情報変更</a><a href="/bye">退会</a>
      <a href="/set">設定</a><a href="/shop">お買い物</a></nav>
      <form action="/search"><input type="search" name="q"><button>検索</button></form></header>
    <div id="content"><h2>秘密のこたえの確認</h2>
      <p>会員登録時に設定した秘密のこたえを入力してください。</p>
      <form action="/auth/" method="post"><dl><dt><label for="v">秘密のこたえ</label></dt>
        <dd><input type="text" id="v" name="codeword"></dd></dl>
        <button type="submit">本人確認</button></form>
      <p><a href="/forgot">秘密のこたえを忘れた方はこちら</a></p></div>
    <footer><a href="/bye">退会</a><p>ポイント交換 1,000円から</p></footer>`;
  it("reads a secret answer's page with its site's navigation, whatever its query names", () => {
    expect(
      reads(
        answerPage,
        { name: "秘密の答え" },
        "秘密のこたえの確認 | ポイ活するならサイト｜お買い物でポイントを貯める",
        "/auth/?ssl=1&page=%2Fedit%2Fedit_detail.php",
      ),
    ).toBe("pressed 本人確認");
    expect(reads(answerPage, password)).toBe("other-secret");
    expect(reads(answerPage, { name: "会員番号" })).toBe("unnamed");
  });

  it.each<[string, Parameters<typeof page>[0], IdentityValue]>([
    [
      "再認証",
      { head: "第2パスワード認証をお願いします", label: "第2パスワード", button: "再認証" },
      { name: "第2パスワード" },
    ],
    ["確認して続ける", { button: "確認して続ける" }, password],
    ["確認する", { head: "本人確認" }, password],
    [
      "Confirm Password",
      { head: "Confirm Authentication", label: "Password", button: "Confirm Password" },
      password,
    ],
    ["Send", { head: "Reaffirm Password", label: "Password", button: "Send" }, password],
    ["確認する", { head: "パスワードを確認" }, password],
    ["認証", { head: "再認証", button: "認証" }, password],
    ["Verify", { head: "Confirm access", label: "Password", button: "Verify" }, password],
  ])("finds the button %s", (button, parts, value) => {
    expect(reads(page(parts), value)).toBe(`pressed ${button}`);
  });

  it.each<[string, Parameters<typeof page>[0], IdentityValue?]>([
    ["other-purpose", { head: "メールアドレス変更の確認", button: "確認" }],
    ["other-purpose", { text: "退会手続きを続けるにはパスワードを入力してください。" }],
    ["other-purpose", { head: "アカウント廃止の確認" }],
    ["other-secret", { head: "振込の確認" }],
    ...[
      "Your account will be deleted.",
      "Your subscription will be canceled.",
      "Your account will be closed.",
      "Your email address will be changed.",
      "Your order will be placed.",
      "お支払いを完了します。",
      "登録を完了します。",
      "設定を保存します。",
    ].map((text): [string, Parameters<typeof page>[0]] => [
      "other-purpose",
      { head: "Confirm password", text },
    ]),
    ["other-purpose", { action: "/account/delete" }],
    ["not-confirming", { head: "ご注文内容の確認" }],
    ["not-confirming", { head: "パスワードを入力" }],
    ["button", { button: "この内容に変更する" }],
    ["button", { button: "廃止する" }],
    ["button", { button: "確定する" }],
    ["button", { button: "Delete" }],
    ["button", { button: "Save changes" }],
    ["fields", { more: `<input type="text" name="login">` }],
    ["fields", { more: `<label><input type="checkbox">同意する</label>` }],
    ["amount", { text: "合計 1,200円" }],
    ["error", { text: "パスワードが正しくありません。" }],
    ["other-secret", { label: "取引パスワード" }],
    ["other-secret", { label: "暗証番号" }],
  ])("leaves the page to the person: %s, %o", (miss, parts, value = password) => {
    // An order's page is refused by any of its words.
    const said = reads(page(parts), value);
    if (miss === "not-confirming") expect(["not-confirming", "other-purpose"]).toContain(said);
    else expect(said).toBe(miss);
  });

  it("leaves a dialog's field to the person", () => {
    expect(reads(`<div role="dialog" aria-modal="true">${page()}</div>`, password)).toBe("place");
  });
});

describe("what else a page says", () => {
  it.each([
    "To continue, confirm your password.",
    "For your security, please enter your password again.",
    "You won't be asked for your password again for a few hours.",
    "ご登録のパスワードを入力してください。",
    "セキュリティのため、もう一度パスワードを入力してください。",
    "不正利用防止のため、パスワードの確認をお願いします。",
  ])("lets a reason stand: %s", (text) => {
    expect(reads(page({ text }), password)).toBe("pressed 確認する");
  });
});

describe("pressKind", () => {
  function kind(html: string, title = ""): PressKind | undefined {
    document.body.innerHTML = html;
    document.title = title;
    let read: PressKind | undefined;
    addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        read = pressKind(event);
      },
      { once: true, capture: true },
    );
    document.querySelector<HTMLElement>("#p")!.click();
    return read;
  }
  it.each<[PressKind | undefined, string]>([
    ["link", `<a id="p" href="/edit">登録情報変更</a>`],
    ["ending", `<a id="p" href="/bye">退会</a>`],
    ["ending", `<a id="p" href="/x">Delete account</a>`],
    ["ending", `<a id="p" href="/withdraw">手続き</a>`],
    ["onward", `<a id="p" href="/next">次へ</a>`],
    ["button", `<button id="p">編集</button>`],
    ["button", `<a id="p" href="javascript:void 0">編集</a>`],
    ["other", `<header><button id="p">メニュー</button></header>`],
    [undefined, `<a id="p" href="/edit" target="_blank">編集</a>`],
  ])("reads %s from %s", (expected, html) => {
    expect(kind(html)).toBe(expected);
  });
  it("reads a link of a page that ends a membership as one", () => {
    expect(kind(`<h1>退会</h1><a id="p" href="/x">アンケート</a>`)).toBe("ending");
  });
});
