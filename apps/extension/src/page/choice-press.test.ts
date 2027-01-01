import { afterEach, describe, expect, it } from "vitest";
import { choicePress } from "./choice-press";

// Runs in Chromium (vitest browser mode). The two pages have the build of real ones, with
// invented words: checkboxes on a page after a login, and plain pictures as a step of a login.
const words = ["カイト", "ランプ", "ボート", "ドラム", "イチ", "ニ", "サン", "ヨン"];
const picture =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40'/%3E";
const image = (name: string) => `<img src="${picture}" width="40" height="40" alt="${name}">`;
const chosen = [1, 4];
type Parts = { head?: string; said?: string; extra?: string; buttons?: string; form?: string };

/** A page after a login whose checkboxes are drawn by their labels' pictures. */
const boxes = ({ head, said = "", extra = "", buttons, form = "" }: Parts = {}) => `
  <style>.box { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); }</style>
  <main><h1>${head ?? "ワンタイムパスワード入力"}</h1>
  <form onsubmit="return false" ${form}>
    <p>ご登録のメールアドレスに送信したワンタイムパスワードと同じ画像を選択してください。順番は問いません。</p>${said}
    <ul>${words
      .map(
        (name, at) =>
          `<li><input class="box" id="c${at}" type="checkbox" ${chosen.includes(at) ? "checked" : ""}><label for="c${at}">${image(name)}</label></li>`,
      )
      .join("")}</ul>${extra}
    ${buttons ?? "<button>認証</button>"}
  </form></main>`;
/** A step of a login whose plain pictures are copied into a row once chosen. */
const gallery = ({ head, said = "", extra = "", buttons, form = "" }: Parts = {}) => `
  <h2>${head ?? "ワンタイムパスワード認証"}</h2>
  <form onsubmit="return false" ${form}>
    <h4>選択する順番は問いません。届いたワンタイムパスワードと同じ種類の画像をお選びください。</h4>${said}
    <div class="gallery">${words.map((name) => `<div class="item">${image(name)}</div>`).join("")}</div>
    <div class="slots">${chosen.map((at) => image(words[at]!)).join("")}</div>${extra}
    ${buttons ?? '<input type="submit" value="戻る"><input type="submit" value="認証する">'}
  </form>`;
/** What the press is of, by the button's text, or why there is none. */
function pressed(html: string, login: boolean, places = chosen) {
  document.body.innerHTML = html;
  const found = choicePress(document, words, places, login);
  if (typeof found === "string") return found;
  const { button } = found;
  return { button: button instanceof HTMLInputElement ? button.value : button.textContent };
}
afterEach(() => {
  document.title = "";
  document.body.innerHTML = "";
});

describe("the one button that sends the choices", () => {
  it("is that of the page after a login, with its form and its ticked boxes", () => {
    document.body.innerHTML = boxes();
    expect(choicePress(document, words, chosen, false)).toEqual({
      button: document.querySelector("button"),
      form: document.querySelector("form"),
      boxes: [document.querySelector("#c1"), document.querySelector("#c4")],
    });
  });

  it("is that of a login's step, beside one that leads back", () => {
    expect(pressed(gallery(), true)).toEqual({ button: "認証する" });
    expect(pressed(gallery(), false)).toEqual({ button: "認証する" });
  });

  it("may still be disabled", () => {
    expect(pressed(boxes({ buttons: "<button disabled>認証</button>" }), false)).toEqual({
      button: "認証",
    });
  });

  it("may sign in during a login alone", () => {
    const signsIn = { buttons: "<button>ログイン</button>" };
    expect(pressed(gallery(signsIn), true)).toEqual({ button: "ログイン" });
    expect(pressed(gallery(signsIn), false)).toBe("button");
  });

  it("stands beside buttons that clear, resend or help", () => {
    const buttons = `<button type="button">選択をクリア</button><button type="button">ワンタイムパスワードを再発行する</button>
      <button type="button">ヘルプ</button><button type="reset">リセット</button><button>認証</button>`;
    expect(pressed(boxes({ buttons }), false)).toEqual({ button: "認証" });
    expect(pressed(gallery({ buttons }), true)).toEqual({ button: "認証" });
  });

  it.each([
    ["there is none", '<button type="button">ヘルプ</button>', "button"],
    ["it says more", "<button>確定</button>", "button"],
    ["its accessible name says more", '<button aria-label="退会する">認証</button>', "button"],
    ["there are two", "<button>認証</button><button>送信</button>", "button"],
    [
      "it lies under something",
      '<button>認証</button><div style="position:fixed;inset:0"></div>',
      "covered",
    ],
    ["another ends something", "<button>認証</button><button>退会する</button>", "other-purpose"],
    ["another is for more", "<button>認証</button><button>規約に承認</button>", "other-purpose"],
  ])("is none where %s", (_name, buttons, miss) => {
    expect(pressed(boxes({ buttons }), false)).toBe(miss);
    expect(pressed(gallery({ buttons }), true)).toBe(miss);
  });

  it("is none that belongs to another form", () => {
    const buttons = '<button form="other">認証</button>';
    expect(pressed(`${boxes({ buttons })}<form id="other"></form>`, false)).toBe("button");
  });
});

describe("the choices before the press", () => {
  it("are exactly the named ones", () => {
    expect(pressed(boxes(), false, [1])).toBe("choices");
    expect(pressed(boxes(), false, [1, 4, 5])).toBe("choices");
    // A copy of another picture than the named ones.
    expect(pressed(gallery(), true, [1])).toBe("choices");
    const marked = gallery().replace('class="item"', 'class="item" aria-pressed="true"');
    expect(pressed(marked, true)).toBe("choices");
  });

  it("have the same names as before", () => {
    expect(pressed(boxes().replace("ヨン", "ゴ"), false)).toBe("choices");
    document.body.innerHTML = "<p>処理中</p>";
    expect(choicePress(document, words, chosen, false)).toBe("choices");
  });

  it("may leave the rest disabled", () => {
    const rest = boxes().replaceAll('type="checkbox" >', 'type="checkbox" disabled>');
    expect(rest).toContain("disabled");
    expect(pressed(rest, false)).toEqual({ button: "認証" });
  });
});

describe("a page where money may move", () => {
  it.each([
    ["an amount", { extra: "<p>合計 12,000円</p>" }, "amount"],
    ["a transfer in its heading", { head: "振込の確認" }, "money"],
    [
      "an order beside the choices",
      { buttons: "<button>認証</button><button>注文する</button>" },
      "money",
    ],
    [
      "a payment in its text",
      { said: "<p>お支払いにはワンタイムパスワードが必要です。</p>" },
      "money",
    ],
  ])("has no button pressed with %s, during a login neither", (_name, parts, miss) => {
    expect(pressed(boxes(parts), false)).toBe(miss);
    expect(pressed(gallery(parts), true)).toBe(miss);
  });

  const pages = [
    [boxes(), "認証"],
    [gallery(), "認証する"],
  ] as const;
  it("may have a balance in the site's header", () => {
    for (const [html, button] of pages)
      for (const login of [true, false])
        for (const header of [
          "<header>残高 3,000円</header>",
          "<div role='banner'>残高 3,000円 <a href='/pay'>お支払い</a></div>",
          "<header><nav>振込 注文</nav><p>残高 3,000円</p></header>",
        ])
          expect(pressed(`${header}${html}`, login)).toEqual({ button });
  });

  it.each([
    ["in the header, to be paid", (page: string) => `<header>合計 3,000円</header>${page}`],
    ["in a link of the header", (page: string) => `<header><a>送金額 3,000円</a></header>${page}`],
    ["before the content", (page: string) => `<p>送金額 12,000円</p>${page}`],
    ["after the content", (page: string) => `${page}<p>合計 ¥12,000</p>`],
    ["in a value", (page: string) => `${page}<p><input readonly value="3,000円"></p>`],
    ["in an aside", (page: string) => `${page}<aside>合計 ¥12,000</aside>`],
    [
      "in an aside of the content",
      (page: string) => page.replace("</form>", "</form><aside>送金額 12,000円</aside>"),
    ],
    ["in the footer", (page: string) => `${page}<footer>12,000円</footer>`],
  ])("has no button pressed with an amount %s", (_name, around) => {
    for (const [html] of pages)
      for (const login of [true, false])
        expect(pressed(around(html), login)).toMatch(/^(?:amount|money)$/u);
  });

  it.each([
    "認証が完了すると、振込が実行されます。",
    "認証後にご注文が確定します。",
    "この操作で退会が完了します。",
    "データは削除されます。",
  ])("has none where a text beside its content says: %s", (text) => {
    for (const login of [true, false])
      for (const beside of [`<p>${text}</p>`, `<aside><p>${text}</p></aside>`]) {
        expect(pressed(`${beside}${boxes()}`, login)).toMatch(/^(?:other-purpose|money)$/u);
        expect(pressed(`${boxes()}${beside}`, login)).toMatch(/^(?:other-purpose|money)$/u);
      }
  });

  it("may warn of fraud there or in its content, and tell of its cookies", () => {
    for (const text of [
      "不正送金にご注意ください。",
      "フィッシング詐欺にご注意ください",
      "Beware of fraudulent transfers",
      "Cookieはブラウザの設定で削除できます。",
    ])
      for (const login of [true, false])
        for (const beside of [`<p>${text}</p>`, `<aside><h2>${text}</h2></aside>`]) {
          expect(pressed(`${beside}${boxes()}`, login)).toEqual({ button: "認証" });
          expect(pressed(`${gallery()}${beside}`, login)).toEqual({ button: "認証する" });
          const act = `${beside}<p>認証後に振込を実行します。</p>`;
          expect(pressed(`${act}${boxes()}`, login)).toMatch(/^(?:other-purpose|money)$/u);
          expect(pressed(`${beside}<p>12,000円</p>${boxes()}`, login)).toBe("amount");
        }
  });

  it("may offer such acts in its menus, links and footer", () => {
    const html = `<header><nav><p>振込</p></nav><a href="/order">ご注文</a></header>${boxes()}
      <aside><a href="/leave">退会</a></aside><footer><p>退会のご案内</p></footer>`;
    for (const login of [true, false]) expect(pressed(html, login)).toEqual({ button: "認証" });
  });

  it("has none in a dialog over a page with an amount", () => {
    const dialog = `<p>合計 3,000円</p><div role="dialog" aria-modal="true">${gallery()}</div>`;
    expect(pressed(dialog, true)).toBe("amount");
  });
});

describe("a page that asks for more", () => {
  it.each([
    ["a list", "<select><option>1</option></select>"],
    ["a ticked box", '<label><input type="checkbox" checked>次回から省略する</label>'],
    [
      "a box that must be ticked",
      '<label><input type="checkbox" required>次回から省略する</label>',
    ],
    ["a consent", '<label><input type="checkbox">規約に同意する</label>'],
    ["a question", '<label><input type="radio" name="a">はい</label>'],
  ])("has no button pressed with %s", (_name, extra) => {
    expect(pressed(boxes({ extra }), false)).toBe("fields");
    expect(pressed(gallery({ extra }), true)).toBe("fields");
  });

  it("may offer to know the browser again", () => {
    const extra = '<label><input type="checkbox">次回から省略する</label>';
    expect(pressed(boxes({ extra }), false)).toEqual({ button: "認証" });
  });
});

describe("a page after a login", () => {
  it.each([
    ["its heading", { head: "退会手続き" }],
    ["its text", { said: "<p>認証後、登録情報を変更します。</p>" }],
    ["its form's address", { form: 'action="/account/delete"' }],
    ["a hidden field", { extra: '<input type="hidden" name="action" value="delete">' }],
    ["a link that leaves it", { extra: '<a href="/top">退会をやめる</a>' }],
  ])("has no button pressed where %s names another purpose", (_name, parts) => {
    expect(pressed(boxes(parts), false)).toBe("other-purpose");
  });

  it("has none where its title names one", () => {
    document.title = "メールアドレスの変更";
    expect(pressed(boxes(), false)).toBe("other-purpose");
  });

  it("says of its own mail what other pages do not", () => {
    const said = `<p>ワンタイムパスワードを発行いたしました。有効期限を過ぎると無効になります。</p>
      <p>メールが届かない場合は、迷惑メール設定をご確認のうえ、ワンタイムパスワードを再発行してください。</p>`;
    expect(pressed(boxes({ said }), false)).toEqual({ button: "認証" });
  });

  it("has none in a dialog, as a login's step may be", () => {
    expect(pressed(`<div role="dialog" aria-modal="true">${boxes()}</div>`, false)).toBe("place");
    expect(pressed(`<div role="dialog" aria-modal="true">${gallery()}</div>`, true)).toEqual({
      button: "認証する",
    });
  });
});

describe("a page that a link opened after a login", () => {
  const section = "お客様情報の確認・変更";
  it("may name a plain change of the member's data in its title and its section's heading", () => {
    document.title = `${section} | 見本航空`;
    expect(pressed(boxes(), false)).toEqual({ button: "認証" });
    expect(pressed(boxes({ head: section }), false)).toEqual({ button: "認証" });
    expect(pressed(`<h1>${section}</h1>${boxes().replaceAll("h1>", "h2>")}`, false)).toEqual({
      button: "認証",
    });
    const trail = `<nav class="breadcrumb"><a href="/">トップ</a> &gt; ${section}</nav>`;
    expect(pressed(`${trail}${boxes({ head: section })}`, false)).toEqual({ button: "認証" });
    // A login's own step is for no such page.
    expect(pressed(boxes(), true)).toBe("other-purpose");
  });

  it.each([
    ["a heading in the form", { said: `<h3>${section}</h3>` }],
    ["its text", { said: `<p>${section}を行います。</p>` }],
    ["a text in the form like its heading's", { head: section, said: `<p>${section}</p>` }],
    ["its form's address", { form: 'action="/member/change"' }],
    ["a heading with what is changed", { head: "会員情報変更（メールアドレス）" }],
    ["a heading that reviews it", { head: "お客様情報の変更内容の確認" }],
    ["a heading with an end", { head: "会員情報の変更・退会" }],
  ])("may not name it in %s", (_name, parts) => {
    expect(pressed(boxes(parts), false)).toBe("other-purpose");
  });

  it.each(["会員情報の変更・退会", "会員情報の削除", "振込先の変更", "ご注文内容の変更"])(
    "may not have the title %s",
    (title) => {
      document.title = title;
      expect(pressed(boxes(), false)).toMatch(/^(?:other-purpose|money)$/u);
    },
  );
});

describe("the whole text of the page", () => {
  it.each([
    "認証後、メールアドレスを変更します。",
    "この操作で退会が完了します。",
    "口座振替の登録を完了します。",
    "二段階認証を解除します。",
    "二段階認証を無効にします。",
    "限度額を変更します。",
  ])("keeps the button in a section after the form, during a login too: %s", (text) => {
    const after = `<section><p>${text}</p></section>`;
    const left = text.includes("口座振替") ? /^(?:other-purpose|money)$/u : /^other-purpose$/u;
    expect(pressed(`${gallery()}${after}`, true)).toMatch(left);
    expect(pressed(boxes().replace("</main>", `${after}</main>`), true)).toMatch(left);
    expect(pressed(boxes().replace("</main>", `${after}</main>`), false)).toMatch(left);
  });

  it("may say what each such page does", () => {
    const said = `<p>画面を閉じるとワンタイムパスワードは無効になります。</p>
      <p>以前のパスワードは無効となります。</p>
      <p>再発行すると、以前のパスワードは無効になります。</p>
      <p>メールアドレスを変更された方は、<a href="/help">こちら</a>からお問い合わせください。</p>`;
    expect(pressed(boxes({ said }), false)).toEqual({ button: "認証" });
    expect(pressed(gallery({ said }), true)).toEqual({ button: "認証する" });
    const step = "<p>二段階認証のため、画像を選択してください。</p>";
    expect(pressed(gallery({ said: step }), true)).toEqual({ button: "認証する" });
  });
});

describe("a login's step", () => {
  it.each([
    ["changes the account", { head: "メールアドレスの変更" }],
    ["opens an account", { head: "会員登録" }],
    ["is sent to an end", { form: 'action="/account/close"' }],
  ])("has no button pressed where it %s", (_name, parts) => {
    expect(pressed(gallery(parts), true)).toBe("other-purpose");
  });
});

describe("a page that shows an error or a frame", () => {
  it.each([
    ["a refusal", { said: "<p>ワンタイムパスワードが正しくありません。</p>" }, "error"],
    ["an alert", { said: '<p role="alert">しばらくお待ちください</p>' }, "error"],
    ["a frame beside the choices", { extra: "<iframe width=300 height=80></iframe>" }, "captcha"],
  ])("has no button pressed with %s", (_name, parts, miss) => {
    expect(pressed(boxes(parts), false)).toBe(miss);
    expect(pressed(gallery(parts), true)).toBe(miss);
  });

  it("may say in an alert that the password was sent", () => {
    const said = '<p role="alert">ワンタイムパスワードを送信しました。</p>';
    expect(pressed(boxes({ said }), false)).toEqual({ button: "認証" });
  });
});
