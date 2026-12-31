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
    for (const text of [
      "セキュリティ保護のため、もう一度入力してください。",
      "お客様の大切な情報を守るため、本人確認を行います。",
      "For your security, you must re-enter your password to continue.",
      "You are entering a protected area. We won't ask for it again for a few hours.",
      "This is a secure area of the site. Please confirm your password before continuing.",
      "一定時間が経過するとセッションが終了します。",
    ])
      expect([text, reads(page({ ...parts, text }), value)]).toEqual([text, `pressed ${button}`]);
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
      "This action cannot be undone.",
      "Enter your password to turn off Find My.",
      "Enter your password to authorize this app.",
      "Enter your password to revoke this token.",
      "Enter your password to end your membership.",
      "二段階認証をオフにするには、パスワードを入力してください。",
      "外部サービスと連携します。",
      "予約を行います。",
      "この操作は元に戻せません。",
      "サービスのご利用を終了します。",
      "30分後に会員サービスの利用を終了します。",
      "ポイントを引き換えます。",
    ].map((text): [string, Parameters<typeof page>[0]] => [
      "other-purpose",
      { head: "Confirm password", text },
    ]),
    ["other-purpose", { action: "/account/delete" }],
    ["not-confirming", { head: "ご注文内容の確認" }],
    ["not-confirming", { head: "パスワードを入力" }],
    ...["ポイント利用", "公開", "承認", "リボ払い", "切り替え", "アンケートの回答"].map(
      (noun): [string, Parameters<typeof page>[0]] => ["not-confirming", { head: `${noun}の確認` }],
    ),
    ...["休会", "初期化", "返金", "出品", "お買い物"].map(
      (noun): [string, Parameters<typeof page>[0]] => ["other-purpose", { head: `${noun}の確認` }],
    ),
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
    "お客様の個人情報保護のため、パスワードを入力してください。",
    "30分以上操作がない場合、セッションは自動的に終了します。",
    "一定時間操作がないため、もう一度パスワードを入力してください。",
    "安全にサービスをご提供するため、追加の本人確認をお願いします。",
    "続けて3回間違えるとアカウントがロックされます。",
    "Your account will be locked after 5 failed attempts.",
  ])("lets a reason stand: %s", (text) => {
    expect(reads(page({ text }), password)).toBe("pressed 確認する");
  });
});

describe("what leads to a page", () => {
  it.each([
    `<nav aria-label="breadcrumb"><a href="/">ホーム</a> &gt; <a href="/b">退会手続き</a> &gt; 本人確認</nav>`,
    `<ol class="topic-path"><li><a href="/">ホーム</a></li><li><a href="/b">退会手続き</a></li></ol>`,
    `<nav aria-label="パンくずリスト"><ul><li><a href="/">ホーム</a></li><li><a href="/b">退会</a></li></ul></nav>`,
    `<nav class="steps"><ol><li>退会理由</li><li>本人確認</li></ol></nav>`,
    `<nav><ol><li>退会理由</li><li aria-current="step">本人確認</li><li>退会完了</li></ol></nav>`,
    `<ul><li><a href="/">ホーム</a></li><li><a href="/b">退会手続き</a></li><li>本人確認</li></ul>`,
  ])("reads a trail or steps: %s", (trail) => {
    expect(reads(trail + page({ head: "本人確認", label: "パスワード" }), password)).toBe(
      "other-purpose",
    );
  });
  it("leaves out the site's own navigation, which marks a page too", () => {
    const nav = `<nav><ul><li><a href="/" aria-current="page">マイページ</a></li>
      <li><a href="/b">退会</a></li></ul></nav>`;
    expect(reads(nav + page(), password)).toBe("pressed 確認する");
  });
});

describe("words of an act", () => {
  it.each([
    "この操作から10分で退会処理が終了します。",
    "この操作を行うと30分後にご利用が終了します。",
    "一定時間経過後に自動継続が終了します。",
    "30分間操作がない場合、会員資格が失効します。",
    "30分間操作がない場合、退会処理が終了します。",
    "お客様の情報を安全に外部企業へ提供します。",
    "データをエクスポートします。",
    "データの書き出しにはパスワードが必要です。",
    "脱会手続きを続けます。",
    "オーダーを送ります。",
    "外部アカウントと紐づけます。",
    "アプリのアクセスを許可します。",
    "契約者ご本人が契約を延長します。",
    "一度実行すると元には戻せません。",
    "入札します。",
    "プロフィールを公開します。",
    "プランをアップグレードします。",
    "ポイントは消滅します。",
    "データが消えます。",
    "リボに変えます。",
    "毎月課金されます。",
    "口座から引き落とします。",
    "ポイントを使います。",
    "書類を提出します。",
    "Pause your membership.",
    "This cannot be reversed.",
    "Your data will no longer be available.",
    "Your files will be lost.",
    "This decision is final.",
    "We will stop your deliveries.",
    "Your plan will end today.",
    "Place your bid.",
    "Get a refund.",
    "Archive this project.",
    "Discard the draft.",
    "Freeze your card.",
    "Approve the request.",
    "Switch to the free plan.",
    "Allow Example to access your files.",
    "Allow access for Example.",
  ])("stop the press: %s", (text) => {
    expect(reads(page({ text }), password)).toBe("other-purpose");
  });
  it.each([
    "許可なく第三者がアクセスすることを防ぐため、パスワードを入力してください。",
    "ご契約者ご本人であることを確認します。",
    "発行されたパスワードを入力してください。",
    "パスワードは公開されません。",
    "お客様に安心してサービスをご提供するため、パスワードを入力してください。",
    "15分以上操作がないとログイン状態が無効になります。",
    "リボンのマークが目印です。",
  ])("are no part of a fixed phrase: %s", (text) => {
    expect(reads(page({ text }), password)).toBe("pressed 確認する");
  });
  it.each([
    "アプリケーションの認証",
    "外部サービス認証",
    "Confirm access to Example",
    "Confirm access for Example",
  ])("grant access under the heading %s", (head) => {
    expect(reads(page({ head }), password)).toMatch(/^(?:other-purpose|not-confirming)$/u);
  });
  it.each(["退会をやめる", "退会手続きを中止する", "Cancel account deletion"])(
    "stand in a link of the content that gives them up: %s",
    (text) => {
      const link = `</form><p><a href="/x">${text}</a></p>`;
      expect(reads(page().replace("</form>", link), password)).toBe("other-purpose");
    },
  );
  it.each([
    "認証に失敗しました(5回失敗するとロックされます)",
    "認証に失敗しました このまま失敗するとロックされます",
    "認証に失敗しました、5回失敗するとロックされます",
    "Incorrect password, your account will be locked after 3 attempts",
  ])("do not hide an error beside a warning: %s", (text) => {
    expect(reads(page({ text }), password)).toBe("error");
  });
});

describe("what a form tells its site", () => {
  it.each([
    [`<input type="hidden" name="mode" value="withdraw">`, "other-purpose"],
    [`<input type="hidden" name="action" value="delete_account">`, "other-purpose"],
    [`<input type="hidden" name="type" value="退会">`, "other-purpose"],
    [`<a href="/x">退会をやめる</a>`, "other-purpose"],
    [`<input type="hidden" name="action" value="verify">`, "pressed 確認する"],
    [`<input type="hidden" name="page" value="/edit/edit_detail.php">`, "pressed 確認する"],
    [`<input type="hidden" name="action" value="/withdraw/next">`, "pressed 確認する"],
    [`<a href="/x">キャンセル</a>`, "pressed 確認する"],
  ])("reads %s as %s", (more, expected) => {
    expect(reads(page({ more }), password)).toBe(expected);
  });
  it("reads what its button sends", () => {
    document.body.innerHTML = page();
    const html = document.body.innerHTML.replace("<button>", `<button name="do" value="withdraw">`);
    expect(reads(html, password)).toBe("other-purpose");
    const input = `<input type="submit" name="delete" value="確認">`;
    expect(reads(page().replace("<button>確認する</button>", input), password)).toBe(
      "other-purpose",
    );
  });
});

it("tells the one button from the keys that the page draws for the field", () => {
  const keys = [..."1234567890"].map((key) => `<button type="button">${key}</button>`).join("");
  const pad = `<div class="pad">${keys}<button type="button">クリア</button><button type="button">削除</button></div>`;
  const button = `<input type="button" value="確認">`;
  const html = page({ more: pad }).replace("<button>確認する</button>", button);
  expect(reads(html, password)).toBe("pressed 確認");
  expect(reads(html.replace(">クリア<", ">退会する<"), password)).toBe("button");
});

it("takes an answer that only the page's question names", () => {
  const html = `<main><h1>秘密のこたえの確認</h1><form><p>秘密の質問：母親の旧姓は？</p>
    <label for="v">秘密のこたえ</label><input id="v"><button>本人確認</button></form></main>`;
  const question = { name: "母親の旧姓" };
  expect(reads(html, { name: "母親の旧姓", question })).toBe("pressed 本人確認");
  expect(reads(html, { name: "ペットの名前", question: { name: "ペットの名前" } })).toBe("unnamed");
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
    ["ending", `<button id="p">退会する</button>`],
    ["ending", `<header><button id="p">退会</button></header>`],
    ["ending", `<nav><a id="p" href="javascript:void 0">退会</a></nav>`],
    ["ending", `<a id="p" href="#/withdraw">手続き</a>`],
    ["ending", `<a id="p" href="#">退会</a>`],
    ["button", `<button id="p">キャンセル</button>`],
    ...[
      "本人確認へ",
      "本人確認に進む",
      "認証へ進む",
      "パスワードの確認へ",
      "手続きを続ける",
      "次のステップへ",
      "確認画面へ",
      "Next step",
    ].map((text): [PressKind, string] => ["onward", `<a id="p" href="/n">${text}</a>`]),
    [undefined, `<a id="p" href="/edit" target="_blank">編集</a>`],
  ])("reads %s from %s", (expected, html) => {
    expect(kind(html)).toBe(expected);
  });
  it("reads a link of a page that ends a membership as one", () => {
    expect(kind(`<h1>退会</h1><a id="p" href="/x">アンケート</a>`)).toBe("ending");
  });
});
