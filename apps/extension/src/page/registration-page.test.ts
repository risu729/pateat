import { afterEach, describe, expect, it } from "vitest";
import {
  registrationInputs,
  registrationPage,
  registrationTargets,
  signsInBeside,
} from "./registration-page";

// Runs in Chromium (vitest browser mode) so layout and visibility are real.
afterEach(() => {
  document.body.innerHTML = "";
  document.title = "";
});
const shows = (html: string, title = "") => {
  document.body.innerHTML = html;
  document.title = title;
  return registrationPage(document);
};
const pair = (first: string, second: string) =>
  `<h1>会員登録</h1><form><p>${first}</p><p>${second}</p><button>次へ</button></form>`;

describe("registrationPage", () => {
  it("reads two password inputs named alike beside a header sign-in of text inputs", () => {
    // As the member registration of #2551: one page-wide form, no autocomplete.
    expect(
      shows(`<form>
        <header><input type="text" name="tbx_LoginId"><input type="text" name="tbx_LoginPw">
          <input type="submit" value="ログイン"></header>
        <h1>会員登録</h1>
        <table><tr><td><input type="password" name="tbx_Password"></td></tr>
          <tr><td><input type="password" name="tbx_Password_R"></td></tr></table>
        <input type="submit" value="次へ"></form>`),
    ).toBe(true);
  });

  it.each([
    [
      "marks",
      pair(
        '<input type="password" autocomplete="new-password">',
        '<input type="password" autocomplete="new-password">',
      ),
    ],
    [
      "English labels",
      pair(
        '<label>Password <input type="password"></label>',
        '<label>Confirm password <input type="password"></label>',
      ),
    ],
    [
      "Japanese labels",
      pair(
        '<label>パスワード <input type="password"></label>',
        '<label>パスワード（確認） <input type="password"></label>',
      ),
    ],
    [
      "a placeholder",
      pair('<input type="password">', '<input type="password" placeholder="パスワードを再入力">'),
    ],
    [
      "names outside a form",
      '<h1>Sign up</h1><input type="password" id="password"><input type="password" id="password_confirmation">',
    ],
    [
      "names beside a button that clears the form",
      `<h1>Sign up</h1><form><input type="password" name="pw"><input type="password" name="pw_r">
        <button type="reset">Reset</button><button>Next</button></form>`,
    ],
    [
      "names above another form that signs in",
      `<h1>Sign up</h1><form><input type="password" name="pw"><input type="password" name="pw_r">
        <button>Next</button></form><form><input type="email"><button>Log in</button></form>`,
    ],
  ])("reads a repeated password by %s", (_by, html) => {
    expect(shows(html)).toBe(true);
  });

  const [one, two] = [
    '<input type="password" name="password">',
    '<input type="password" name="password_confirm">',
  ] as const;
  it.each([
    [
      "a password change",
      `<form><label>現在のパスワード <input type="password"></label>
        <label>新しいパスワード <input type="password" autocomplete="new-password"></label>
        <label>新しいパスワード（確認） <input type="password" autocomplete="new-password"></label></form>`,
    ],
    ["a password change without labels", `<form><input type="password">${one}${two}</form>`],
    [
      "a current and a new password",
      pair(
        '<label>Current password <input type="password"></label>',
        '<label>Confirm password <input type="password"></label>',
      ),
    ],
    [
      "a new password for an account that exists",
      pair(
        '<label>New password <input type="password"></label>',
        '<label>Confirm new password <input type="password"></label>',
      ),
    ],
    ["a reset by its heading", `<h1>パスワードの再設定</h1>${pair(one, two)}`],
    ["a change by its button", `<form>${one}${two}<button>Change password</button></form>`],
    [
      "a change by a button after one that shows the password",
      `<form>${one}${two}<button type="button">Show password</button>
        <button>Change password</button></form>`,
    ],
    [
      "a change by a button outside the form",
      `<form>${one}${two}</form><button>Change password</button>`,
    ],
    [
      "a sign-in by its button",
      `<form><label>パスワード <input type="password"></label>
        <label>確認パスワード <input type="password"></label>
        <button type="button">表示</button><button>ログイン</button></form>`,
    ],
    ["a sign-in shown apart", `<form><input type="password"></form>${pair(one, two)}`],
    ["a pair in two forms", `<form>${one}</form><form>${two}</form>`],
    ["a lone password", `<form>${one}</form>`],
    [
      "a sign-in with a second password",
      pair(
        '<label>ログインパスワード <input type="password"></label>',
        '<label>取引パスワード（確認） <input type="password"></label>',
      ),
    ],
    ["numbered passwords", pair(one, '<input type="password" name="password2">')],
    [
      "a sign-in with a confirmation code",
      pair(one, '<label>確認コード <input type="password"></label>'),
    ],
    ["a field between them", `<form>${one}<input type="text">${two}</form>`],
    [
      "something typed in",
      `<form><input type="password" name="password" value="synthetic">${two}</form>`,
    ],
    [
      "a read-only input",
      `<form>${one}<input type="password" name="password_confirm" readonly></form>`,
    ],
    ["a hidden pair", `<div hidden>${pair(one, two)}</div>`],
  ])("reads no registration in %s", (_what, html) => {
    expect(shows(html)).toBe(false);
  });

  it("reads no registration on a page whose title resets a password", () => {
    expect(shows(pair(one, two), "Reset your password")).toBe(false);
    expect(shows(pair(one, two), "Create an account")).toBe(true);
  });
});

const mail = '<label>Email <input type="email" name="email"></label>';
const fresh = (name: string, label: string) =>
  `<label>${label} <input type="password" name="${name}" autocomplete="new-password"></label>`;
const english = fresh("password", "Password") + fresh("confirm", "Confirm password");
const japanese = fresh("password", "パスワード") + fresh("confirm", "パスワード（確認）");
const form = (body: string, button = "Continue") =>
  `<form>${body}<button>${button}</button></form>`;

describe("pages of a kind", () => {
  it.each([
    [
      "a sign-up with a header link to sign in",
      `<header><a href="/login">Log in</a></header><h1>Create your account</h1>
        ${form(mail + english, "Create account")}`,
    ],
    ["a new customer", `<h1>New customer</h1>${form(mail + english, "Register")}`],
    ...["ユーザー登録", "メンバー登録", "アカウント登録", "マイページ登録", "エントリー"].map(
      (heading) => [heading, `<h1>${heading}</h1>${form(mail + japanese, "次へ")}`],
    ),
    ["a password step alone", `<h1>Sign up</h1><p>Step 2 of 3</p>${form(english, "Next")}`],
    [
      "a script button that registers",
      `<h1>Join us</h1><form>${mail}${english}<div role="button">Sign up</div></form>`,
    ],
    [
      "a member registration",
      `<header><a href="/login">ログイン</a></header><h1>新規会員登録</h1>
        ${form(mail + japanese, "確認画面へ")}`,
    ],
    ["an application", `<h1>マイページ登録</h1>${form(japanese, "次へ")}`],
    [
      "a password step of a page with a sign-in in the same form",
      `<form><header><input type="text" name="LoginId"><input type="text" name="LoginPw">
        <input type="submit" value="ログイン"></header><h2>パスワード設定</h2>
        <input type="password" name="Password"><input type="password" name="Password_R">
        <input type="submit" value="次へ"></form>`,
    ],
    [
      "a shop's registration beside its news",
      `<h1>会員登録</h1>${form(mail + japanese, "登録する")}<h3>更新情報</h3>`,
    ],
    [
      "a signed-out page that keeps its logout hidden",
      `<header><a href="/login">Log in</a><a href="/logout" hidden>Log out</a></header>
        <h1>Sign up</h1>${form(mail + english, "Sign up")}`,
    ],
  ])("fills %s", (_what, html) => {
    expect(shows(html)).toBe(true);
  });

  it.each([
    ...[
      "Create new password",
      "Set a new password",
      "Choose a new password",
      "新しいパスワードの設定",
      "パスワード更新",
      "Your password has expired",
      "Edit profile",
    ].map((heading) => [heading, `<h1>${heading}</h1>${form(mail + english)}`]),
    ["a button that updates", form(mail + japanese, "更新する")],
    [
      "a script link that changes",
      `<form>${mail}${english}<a role="button">Change password</a></form>`,
    ],
    [
      "a change by a script button outside the form",
      `<form>${mail}${english}</form><div role="button">Change password</div>`,
    ],
    ["a button that saves", form(mail + english, "Save changes")],
    ["a reset that only sets a password", `<div>Reset</div>${form(english, "Set password")}`],
    ["a page that says nothing of registering", `<div>Reset password</div>${form(english)}`],
    [
      "a legend that changes",
      form(`<fieldset><legend>パスワード変更</legend>${mail}${japanese}</fieldset>`),
    ],
    ["a form sent to a reset", `<form action="/users/password/edit">${mail}${english}</form>`],
    ["an invitation", `<h1>You have been invited to join Example</h1>${form(english, "Join")}`],
    ["an activation", `<h1>Activate your account</h1>${form(mail + english)}`],
    ["a 招待", `<h1>招待を受ける</h1>${form(mail + japanese, "登録")}`],
    ["a first sign-in", `<h1>初回ログイン</h1>${form(mail + japanese, "登録")}`],
    [
      "an admin's new user",
      `<header>Welcome, admin / <form><button>Log out</button></form></header><h1>Add user</h1>
        <form><input type="text" name="username">${fresh("password1", "Password")}
        ${fresh("password2", "Password confirmation")}<input type="submit" value="Save"></form>`,
    ],
    ["an admin's new user by its heading", `<h1>Add a new user</h1>${form(mail + english)}`],
    ["ユーザー追加", `<h1>ユーザー追加</h1>${form(mail + japanese, "登録")}`],
    ...["Add a new team member", "Add customer", "Register new user", "Modify profile"].map(
      (heading) => [heading, `<h1>${heading}</h1>${form(mail + english)}`],
    ),
    ...["社員登録", "従業員の追加", "会員情報の修正", "登録内容の訂正"].map((heading) => [
      heading,
      `<h1>${heading}</h1>${form(mail + japanese, "登録")}`,
    ]),
    ["settings to apply", `<h1>Settings</h1>${form(english, "Apply")}`],
    [
      "a page with a logout in its navigation",
      `<nav><a href="#">ログアウト</a></nav><h1>会員登録</h1>${form(mail + japanese, "登録")}`,
    ],
    [
      "a page with a logout in a closed menu",
      `<nav><ul hidden><li><a href="/x">Sign out</a></li></ul></nav><h1>Register a member</h1>
        ${form(mail + english, "Register")}`,
    ],
    [
      "a page with a logout by its icon's address",
      `<a href="/users/sign_out"><svg width="9" height="9"></svg></a><h1>Register</h1>${form(mail + english)}`,
    ],
    [
      "a withdrawal password",
      `<h1>登録</h1>${form(fresh("a", "出金パスワード") + fresh("b", "出金パスワード（確認）"))}`,
    ],
    [
      "an encryption password",
      `<h1>Sign up</h1>${form(fresh("a", "Encryption password") + fresh("b", "Confirm encryption password"))}`,
    ],
    ...[
      "Create a master password",
      "Protect your file with a password",
      "出金パスワードの登録",
      "ファイルの暗号化",
      "取引パスワードの登録",
      "Set your PIN",
      "Vault password",
      "zipパスワード",
    ].map((heading) => [heading, `<h1>${heading}</h1>${form(mail + english)}`]),
  ])("does not fill %s", (_what, html) => {
    expect(shows(html!)).toBe(false);
  });

  it("takes an address of the site's master page for no other secret", () => {
    expect(
      shows(
        `<h1>会員登録</h1><form><input type="password" name="ctl00$Master$Password">
          <input type="password" name="ctl00$Master$PasswordConfirm"><button>次へ</button></form>`,
      ),
    ).toBe(true);
  });
});

describe("inputs that nobody sees", () => {
  const signUp = `<h1>Sign up</h1>${form(mail + english, "Sign up")}`;
  it.each([
    ["transparent", `<div style="opacity:0">${signUp}</div>`],
    ["before the page's start", `<div style="position:absolute;left:-9999px">${signUp}</div>`],
    [
      "past the page's end",
      `<div style="position:relative;overflow:hidden;height:300px">
        <div style="position:absolute;left:100vw;width:300px">${signUp}</div></div>`,
    ],
    [
      "in a panel that its box cuts off",
      `<div style="overflow:hidden;width:300px;height:300px;position:relative">
        <p>Sign in</p><div style="position:absolute;left:320px;width:300px">${signUp}</div></div>`,
    ],
    [
      "under a layer over the page",
      `${signUp}<div style="position:fixed;inset:0;background:#fff">${form(mail)}</div>`,
    ],
  ])("leaves a pair %s out", (_where, html) => {
    expect(shows(signUp)).toBe(true);
    expect(shows(html)).toBe(false);
  });

  it("reads a pair further down the page, and one under its own label", () => {
    expect(shows(`<div style="height:300vh"></div>${signUp}`)).toBe(true);
    const over = (id: string, text: string) =>
      `<div style="position:relative"><input type="password" id="${id}" style="width:200px">
        <label for="${id}" style="position:absolute;inset:0">${text}</label></div>`;
    expect(
      shows(`<h1>Sign up</h1>${form(over("pw", "Password") + over("pw2", "Confirm password"))}`),
    ).toBe(true);
  });
});

describe("signsInBeside", () => {
  const signUp = `<h1>Sign up</h1>${form(mail + english, "Sign up")}`;
  const beside = (html: string) => {
    document.body.innerHTML = html;
    return signsInBeside(document, registrationInputs(document)!);
  };
  it.each([
    ["a form that asks for the email first", form(mail, "Log in")],
    ["a field marked for the username", form('<input autocomplete="username">')],
    ["a passkey", "<button>Sign in with a passkey</button>"],
    ["another account", "<button>Sign in with Example</button>"],
    ["another account in Japanese", "<button>Example IDでログイン</button>"],
  ])("sees a sign-in by %s", (_by, html) => {
    expect(beside(html + signUp)).toBe(true);
  });
  it.each([
    ["nothing", ""],
    ["a newsletter", form(mail, "Subscribe")],
    ["a search", form('<input type="text" name="q">', "Search")],
    ["a link and a button to the sign-in", '<a href="/login">Log in</a><button>Log in</button>'],
    ["a sign-up through another account", "<button>Sign up with Example</button>"],
  ])("sees none in %s", (_by, html) => {
    expect(beside(html + signUp)).toBe(false);
  });
  it("sees none in a header of the same form", () => {
    expect(
      beside(`<form><input type="text" name="LoginId"><button>ログイン</button><h1>会員登録</h1>
        ${japanese}<button>次へ</button></form>`),
    ).toBe(false);
  });
});

describe("registrationTargets", () => {
  const targets = (html: string) => {
    document.body.innerHTML = html;
    const inputs = registrationInputs(document);
    return inputs && registrationTargets(inputs);
  };

  it("names each password input by a locator that finds it alone", () => {
    expect(
      targets(
        pair(
          '<input type="password" name="tbx_Password">',
          '<input type="password" name="tbx_Password_R">',
        ),
      ),
    ).toEqual([
      { by: "name", value: "tbx_Password" },
      { by: "name", value: "tbx_Password_R" },
    ]);
  });

  it("names none where the two cannot be told apart", () => {
    const input = '<input type="password" autocomplete="new-password">';
    expect(shows(pair(input, input))).toBe(true);
    expect(targets(pair(input, input))).toBeUndefined();
  });
});
