import { afterEach, describe, expect, it } from "vitest";
import { identityPage, type IdentityValue } from "./identity-page";

// The word rules of a page that only confirms who the person is, read on whole pages as the
// decision they make (ADR 0035 amendment of 2026-12-31). Each table is a sentence of the
// amendment. A page that acts must never be pressed, whatever the reason given for it, so the
// tables of those ask only for that. Runs in Chromium; synthetic pages only.
const address = location.href;
afterEach(() => {
  document.body.innerHTML = "";
  document.title = "";
  history.replaceState(null, "", address);
});
const password: IdentityValue = { password: true };
interface Parts {
  head?: string;
  text?: string;
  label?: string;
  type?: string;
  more?: string;
  button?: string;
  action?: string;
  title?: string;
  path?: string;
  value?: IdentityValue;
}
/** `pressed`, or why the page is left to the person. */
function reads({
  head = "パスワードの確認",
  text = "",
  label = "パスワード",
  type = "password",
  more = "",
  button = "確認する",
  action = "/confirm",
  title = "",
  path,
  value = password,
}: Parts = {}): string {
  document.body.innerHTML = `<main>${head && `<h1>${head}</h1>`}<p>${text}</p>
    <form action="${action}" method="post"><label for="v">${label}</label>
    <input id="v" type="${type}">${more}<button>${button}</button></form></main>`;
  document.title = title;
  if (path) history.replaceState(null, "", path);
  const page = identityPage(document.querySelector<HTMLInputElement>("#v")!, value);
  return typeof page === "string" ? page : "pressed";
}
/** Those of `cases` whose page is not read as `expected`, with what it is read as. */
const others = (cases: readonly string[], expected: string, parts: (text: string) => Parts) =>
  cases.flatMap((text) => {
    const said = reads(parts(text));
    return said === expected ? [] : [[text, said]];
  });
const pressedAmong = (cases: readonly string[], parts: (text: string) => Parts) =>
  cases.filter((text) => reads(parts(text)) === "pressed");

describe("the recorded pages", () => {
  const secret: IdentityValue = { name: "秘密のこたえ" };
  it.each<[string, Parts]>([
    [
      "a secret answer",
      { head: "秘密のこたえの確認", label: "秘密のこたえ", button: "本人確認", value: secret },
    ],
    ["a password asked again", { head: "パスワードの確認", button: "確認して続ける" }],
    ["an identity", { head: "本人確認", button: "確認する" }],
    ["an authentication", { head: "再認証", button: "認証" }],
    [
      "an English authentication",
      { head: "Confirm Authentication", label: "Password", button: "Confirm Password" },
    ],
    [
      "an English password asked again",
      { head: "Reaffirm Password", label: "Password", button: "Send" },
    ],
  ])("presses the one that only confirms by %s", (_name, parts) => {
    expect(reads(parts)).toBe("pressed");
  });

  it.each<[string, Parts]>([
    [
      "a new password",
      {
        head: "パスワードを変更する",
        more: `<input type="password" name="new">`,
        button: "この内容に変更する",
      },
    ],
    ["an address changed", { head: "メールアドレス変更の確認", button: "メールアドレス変更" }],
    ["an account closed", { head: "アカウント廃止確認", button: "アカウントを廃止する" }],
    [
      "an account deleted",
      { head: "Delete user and account", label: "Password", button: "Delete" },
    ],
    ["mails set", { head: "商品案内メール設定", label: "取引パスワード", button: "確定する" }],
    ["changes saved", { head: "Change Password", label: "Password", button: "Save changes" }],
    ["a payment plan", { head: "リボ払いコース変更", button: "次へ" }],
    ["a form handed in", { head: "内部者登録のお手続き", button: "次へ" }],
    ["a second factor", { head: "Two-factor authentication", label: "Password", button: "Submit" }],
    ["a second factor in short", { head: "2FA", label: "Password", button: "Confirm" }],
    [
      "card details",
      { head: "クレジットカード情報の確認・変更・削除", title: "パスワード認証", button: "認証" },
    ],
  ])("leaves the one of %s to the person", (_name, parts) => {
    expect(reads(parts)).not.toBe("pressed");
  });
});

describe("the button's whole text", () => {
  it("is one of the listed ones, in any width and case", () => {
    const listed = [
      ..."確認 確認する 確認して続ける 認証 再認証 本人確認 次へ 続ける 送信".split(" "),
      ..."Confirm Verify Continue Submit Send".split(" "),
      "Confirm password",
      "CONFIRM",
      "ｃｏｎｆｉｒｍ",
      " 確認する\n",
    ];
    expect(others(listed, "pressed", (button) => ({ button }))).toEqual([]);
  });
  it("is nothing more", () => {
    const more = [
      ..."確定 確定する 変更する 保存 削除 実行 登録 決定 完了 同意する ログイン".split(" "),
      ..."認証する 次へ進む 確認しました 送信して購入 確認メールを送信 確認して注文".split(" "),
      "確認して退会",
      "OK",
      "Yes",
      "Save",
      "Delete",
      "Done",
      "Log in",
      "Confirm and pay",
      "Confirm deletion",
      "Continue to checkout",
      "Submit order",
      "Send money",
      "Verify and close account",
      "",
    ];
    expect(pressedAmong(more, (button) => ({ button }))).toEqual([]);
  });
  it("is also what assistive technology and a tooltip call it", () => {
    for (const attribute of ["aria-label", "title"]) {
      reads();
      document.querySelector("button")!.setAttribute(attribute, "退会する");
      expect(identityPage(document.querySelector("#v")!, password)).toBe("button");
    }
  });
  it("is that of the one button that sends the form", () => {
    expect(reads({ button: "確認</button><button>次へ" })).toBe("button");
  });
  it("may stand beside one that only leaves", () => {
    const beside = ["キャンセル", "戻る", "閉じる", "Cancel", "Back"];
    expect(
      others(beside, "pressed", (text) => ({ more: `<button type="button">${text}</button>` })),
    ).toEqual([]);
  });
  it("does not stand beside one for another task", () => {
    const beside = ["退会する", "削除", "注文する", "メールアドレスを変更", "Delete account"];
    expect(
      pressedAmong(beside, (text) => ({ more: `<button type="button">${text}</button>` })),
    ).toEqual([]);
  });
});

describe("a heading or the title that says the page confirms", () => {
  const confirming = [
    "本人確認",
    "ご本人確認",
    "ご本人様の確認",
    "本人認証",
    "本人であることの確認",
    "認証",
    "再認証",
    "パスワード認証",
    "パスワードの確認",
    "パスワードの再確認",
    "パスコードの確認",
    "合言葉の確認",
    "秘密の質問の確認",
    "秘密の答えの確認",
    "ひみつのこたえの確認",
    "Confirm access",
    "Confirm your password",
    "Confirm your identity",
    "Confirm it's you",
    "Confirm it\u2019s you",
    "Verify your identity",
    "Verify it's you",
    "Verify your password",
    "Please confirm your password",
    "Password confirmation",
    "Identity verification",
    "Security check",
    "Authentication required",
    "Re-authentication",
    "Re-enter your password",
  ];
  /** A heading of a secret answer is not one of a page that asks for the login's password. */
  const valueFor = (text: string): Partial<Parts> =>
    /秘密の|ひみつ/u.test(text)
      ? { label: "秘密のこたえ", type: "text", value: { name: "秘密の答え" } }
      : text.startsWith("合言葉")
        ? { label: "合言葉", type: "text", value: { name: "合言葉" } }
        : {};
  it("counts in a heading", () => {
    expect(others(confirming, "pressed", (head) => ({ head, ...valueFor(head) }))).toEqual([]);
  });
  it("counts in the title alone, beside the site's name", () => {
    expect(
      others(confirming, "pressed", (text) => ({
        head: "",
        title: `${text} | サンプル`,
        ...valueFor(text),
      })),
    ).toEqual([]);
  });
  it("counts the 確認 of a passcode or a 暗証番号 for the vault field that is one", () => {
    for (const name of ["暗証番号", "第2パスワード", "会員パスフレーズ"])
      expect([name, reads({ head: `${name}の確認`, label: name, value: { name } })]).toEqual([
        name,
        "pressed",
      ]);
  });
  it("does not count one that a sign-in or an act says too", () => {
    const cases = [
      "",
      "ログイン",
      "パスワードを入力",
      "パスワードを入力してください",
      "Enter your password",
      "Please enter your password",
      "Sign in",
      "Password",
      "マイページ",
      "確認",
      "ご確認ください",
      "お客様情報の確認",
      "入力内容の確認",
      "ご注文内容の確認",
      "返金の確認",
      "お届け先の確認",
      "予約の確認",
      "残高の確認",
      "ご契約内容の確認",
      "利用規約の確認",
      "メールアドレスの確認",
      "メールアドレス認証",
      "電話番号認証",
      "SMS認証",
      "年齢認証",
      "年齢確認",
      "カード認証",
      "端末認証",
      "Confirm your order",
      "Confirm your email address",
      "Confirm your booking",
      "Verify your email",
      "Confirm payment",
      "Review and confirm",
    ];
    expect(pressedAmong(cases, (head) => ({ head }))).toEqual([]);
  });
});

/** What the amendment names, each as a page of it says so, in Japanese and in English. */
const purposes: [string, string[]][] = [
  ["a transfer", ["振込", "振り込み", "送金", "出金", "transfer", "send money", "withdrawal"]],
  ["an order", ["注文", "購入", "お支払い", "決済", "order", "purchase", "payment", "checkout"]],
  ["a deletion", ["削除", "消去", "抹消", "delete your data", "deletion", "erase", "remove"]],
  ["leaving", ["退会", "脱退", "解約", "leave the organization", "close your account"]],
  ["pausing", ["休会", "停止", "休止", "suspend", "deactivate", "disable"]],
  ["resetting", ["初期化", "リセット", "reset"]],
  ["a cancellation", ["キャンセル", "取消", "取り消し", "cancellation", "cancel your plan"]],
  ["a change", ["変更", "編集", "修正", "change your email", "edit your profile", "modify"]],
  ["an update", ["更新", "update", "renew"]],
  ["a registration", ["登録", "申し込み", "入会", "register", "sign up for the plan"]],
  ["a setting", ["設定", "保存", "settings", "set up", "save"]],
  ["a link to another service", ["連携", "外部サービスと連携", "link your account", "authorize"]],
  ["consent", ["同意", "承諾", "consent", "agree to the terms"]],
  ["an export", ["export your data", "exporting", "download your data"]],
  ["what cannot be undone", ["元に戻せません", "取り消せません", "cannot be undone"]],
];
describe("another purpose", () => {
  const english = (word: string) => /^[a-z]/iu.test(word);
  const sentence = (word: string) =>
    english(word)
      ? `Enter your password to continue: ${word}.`
      : /ません$/u.test(word)
        ? `この操作は${word}。`
        : `${word}を行うには、パスワードを入力してください。`;
  it.each(purposes)("is found in the body: %s", (_name, words) => {
    expect(pressedAmong(words, (word) => ({ text: sentence(word) }))).toEqual([]);
  });
  it.each(purposes)("is found in a second heading: %s", (_name, words) => {
    expect(pressedAmong(words, (word) => ({ text: `</p><h2>${word}</h2><p>` }))).toEqual([]);
  });
  it.each(purposes)("is found in the page's own part of the title: %s", (_name, words) => {
    expect(pressedAmong(words, (word) => ({ title: `${word} | サンプル` }))).toEqual([]);
  });
  it.each(purposes)("is found in a trail that leads there: %s", (_name, words) => {
    expect(
      pressedAmong(words, (word) => ({
        text: `</p><nav aria-label="breadcrumb"><a href="/">ホーム</a> &gt; <a href="/b">${word}</a>
          &gt; 本人確認</nav><p>`,
      })),
    ).toEqual([]);
  });
  it.each(purposes)("is found in the name of the region around the form: %s", (_name, words) => {
    const found = words.filter((word) => {
      reads();
      document.querySelector("main")!.setAttribute("aria-label", word);
      return typeof identityPage(document.querySelector("#v")!, password) !== "string";
    });
    expect(found).toEqual([]);
  });
  // Plain words for what the amendment names, "in Japanese or English".
  it.each<[string, string[]]>([
    ["an export", ["エクスポート", "データの書き出し"]],
    ["leaving", ["脱会"]],
    ["pausing", ["pause your membership", "中断"]],
    ["an order", ["オーダー"]],
    ["a registration", ["加入"]],
    ["a link to another service", ["外部アカウントの紐付け"]],
    ["consent", ["承認", "アクセスの許可", "approve the request"]],
    ["what cannot be undone", ["元には戻せません", "cannot be reversed"]],
  ])("is found in plain words for it: %s", (_name, words) => {
    expect(pressedAmong(words, (word) => ({ text: sentence(word) }))).toEqual([]);
    expect(pressedAmong(words, (word) => ({ text: `</p><h2>${word}</h2><p>` }))).toEqual([]);
  });
  it("is found in what the only picture or the style of the content says", () => {
    const picture = `<img alt="退会のお手続き" src="data:," width="40" height="40">`;
    expect(reads({ text: picture })).not.toBe("pressed");
    const drawn = `<style>.b::before { content: "退会のお手続き" }</style><b class="b"></b>`;
    expect(reads({ text: drawn })).not.toBe("pressed");
  });
});

describe("what names a purpose but is not the page's", () => {
  const away = ["退会", "設定", "登録情報変更", "注文履歴", "Delete account", "Settings"];
  it("is a link or a button of the content that stands alone", () => {
    expect(
      others(away, "pressed", (text) => ({ text: `</p><a href="/x">${text}</a><p>` })),
    ).toEqual([]);
  });
  it.each(["header", "nav", "footer", "aside"])("is the site's %s", (part) => {
    const found = away.filter((text) => {
      reads();
      document.body.insertAdjacentHTML(
        part === "footer" ? "beforeend" : "afterbegin",
        `<${part}><a href="/x">${text}</a> <span>${text}</span></${part}>`,
      );
      return typeof identityPage(document.querySelector("#v")!, password) === "string";
    });
    expect(found).toEqual([]);
  });
  it("is a word for the value that the site holds, or a forgotten one", () => {
    const held = [
      "登録済みのパスワードを入力してください。",
      "ご登録いただいたパスワードを入力してください。",
      "会員登録時に設定したパスワードを入力してください。",
      "設定したパスワードを入力してください。",
      "パスワードをお忘れの方",
      "パスワードを忘れた場合はお問い合わせください。",
      "Enter the password you registered.",
      "Enter the password you created.",
      "Forgot your password?",
    ];
    expect(others(held, "pressed", (text) => ({ text }))).toEqual([]);
  });
  it("is that a session ends, or that the service is offered safely", () => {
    const said = [
      "30分間操作がない場合、セッションが終了します。",
      "15分以上操作がないとログイン状態が切れます。",
      "安全にサービスを提供するため、パスワードを入力してください。",
      "安心してご利用いただけるサービスをご提供するため、本人確認を行います。",
      "安全なサービス提供のため、パスワードを入力してください。",
      "This is a secure area of the application. Please confirm your password before continuing.",
    ];
    expect(others(said, "pressed", (text) => ({ text }))).toEqual([]);
  });
  it.each([
    "15分以上操作がないとログイン状態が無効になります。",
    "一定時間操作がない場合、セッションが無効になります。",
  ])("is that a session is no longer valid after some minutes, which is no error: %s", (text) => {
    expect(reads({ text })).toBe("pressed");
  });
  it("is not that an account or a service ends", () => {
    const said = [
      "30分後にアカウントが無効になります。",
      "本日でサービスを終了します。",
      "セッションを終了し、退会します。",
      "安全なデータ提供のため、パスワードを入力してください。",
      "設定したパスワードで退会します。",
      "登録済みのパスワードを変更します。",
    ];
    expect(pressedAmong(said, (text) => ({ text }))).toEqual([]);
  });
});

describe("the title after the page's own name", () => {
  it.each([
    "ポイント交換ならサンプル",
    "お買い物でポイントが貯まるサンプル",
    "サンプルショッピング",
  ])("may say what a site offers: %s", (slogan) => {
    expect(reads({ title: `パスワードの確認 | ${slogan}` })).toBe("pressed");
  });
  it.each(["退会手続き", "登録情報変更", "振込", "Delete account", "Account settings"])(
    "is read for another purpose: %s",
    (part) => {
      expect(reads({ title: `パスワードの確認 | ${part} | サンプル` })).not.toBe("pressed");
    },
  );
  it("leaves a shop's word out of the body, but not of a heading or the page's own name", () => {
    expect(reads({ text: "お買い物をお楽しみいただくため、パスワードを入力してください。" })).toBe(
      "pressed",
    );
    expect(reads({ text: "</p><h2>お買い物</h2><p>" })).not.toBe("pressed");
    expect(reads({ title: "お買い物の確認 | パスワードの確認" })).not.toBe("pressed");
  });
});

describe("a trail or steps", () => {
  const trail = (entry: string, attributes = "", tag = "ol") =>
    `<${tag} ${attributes}><li><a href="/">ホーム</a></li><li>${entry}</li><li>本人確認</li></${tag}>`;
  it.each([
    ["is named a breadcrumb", trail("退会手続き", `class="breadcrumb"`)],
    ["is named so in one word", trail("退会手続き", `class="breadcrumbs"`, "ul")],
    ["is named steps", trail("退会手続き", `class="form-steps"`, "ul")],
    ["is named パンくず", trail("退会手続き", `aria-label="パンくず"`, "ul")],
    ["marks its own entry", trail("退会手続き").replace("<li>本", `<li aria-current="page">本`)],
    ["has a plain entry that confirms", trail("退会手続き", "", "ul")],
  ])("that %s is read wherever it stands", (_how, html) => {
    for (const wrap of ["", "header", "footer"]) {
      reads();
      document.body.insertAdjacentHTML("afterbegin", wrap ? `<${wrap}>${html}</${wrap}>` : html);
      expect([wrap, identityPage(document.querySelector("#v")!, password)]).toEqual([
        wrap,
        "other-purpose",
      ]);
    }
  });
  it("that names nothing else leaves the page to be pressed", () => {
    reads();
    document.body.insertAdjacentHTML("afterbegin", trail("マイページ", `class="breadcrumb"`));
    expect(identityPage(document.querySelector("#v")!, password)).toBeTypeOf("object");
  });
});

describe("an address", () => {
  it("of the page is read for an end, a payment or an order alone, never its query", () => {
    const fits = [
      "/settings/confirm",
      "/edit/confirm",
      "/profile/update",
      "/confirm?next=/account/delete",
      "/confirm?page=%2Fwithdraw%2Forder",
      "/confirm#top",
    ];
    expect(others(fits, "pressed", (path) => ({ path }))).toEqual([]);
    const ends = [
      "/account/delete",
      "/withdraw/confirm",
      "/taikai/confirm",
      "/kaiyaku",
      "/transfer/confirm",
      "/furikomi/confirm",
      "/order/confirm",
      "/checkout/confirm",
      "/payment",
      "/confirm#/withdraw",
      "/%E9%80%80%E4%BC%9A/confirm",
    ];
    expect(pressedAmong(ends, (path) => ({ path }))).toEqual([]);
  });
  it("the form is sent to is read for every act, but not its query", () => {
    const fits = ["", "/auth/", "/confirm?next=/account/delete", "/login/verify"];
    expect(others(fits, "pressed", (action) => ({ action }))).toEqual([]);
    const acts = [
      "/account/delete",
      "/withdraw",
      "/order/place",
      "/profile/update",
      "/settings",
      "/henkou",
      "/touroku",
      "/register",
      "/email/change",
      "/transfer",
    ];
    expect(pressedAmong(acts, (action) => ({ action }))).toEqual([]);
    expect(
      pressedAmong(acts, (action) => ({ button: `確認</button><button formaction="${action}">` })),
    ).toEqual([]);
  });
  it("of the button takes the form's place", () => {
    reads();
    document.querySelector("button")!.setAttribute("formaction", "/account/delete");
    expect(identityPage(document.querySelector("#v")!, password)).toBe("other-purpose");
  });
});
