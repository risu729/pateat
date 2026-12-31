import { afterEach, describe, expect, it } from "vitest";
import { identityPage, type IdentityValue } from "./identity-page";

// The form of a page that only confirms who the person is: its one field and which value may go
// there, what it tells the site beside it, and what stands around it (ADR 0035 amendment of
// 2026-12-31). The words of the page itself are in `identity-page-words.test.ts`. Runs in
// Chromium; synthetic pages only.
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
  field?: string;
  more?: string;
  after?: string;
  value?: IdentityValue;
}
function reads({
  head = "本人確認",
  text = "",
  label = "パスワード",
  field = `<input id="v" type="password">`,
  more = "",
  after = "",
  value = password,
}: Parts = {}): string {
  document.body.innerHTML = `<main><h1>${head}</h1><p>${text}</p>
    <form action="/confirm" method="post"><label for="v">${label}</label>${field}${more}
    <button>確認する</button></form>${after}</main>`;
  const page = identityPage(document.querySelector<HTMLInputElement>("#v")!, value);
  return typeof page === "string" ? page : "pressed";
}

describe("the one field", () => {
  it.each([
    ["a text", `<input type="text" name="user">`],
    ["another password", `<input type="password" name="again">`],
    ["a list", `<select><option>1</option></select>`],
    ["a text area", `<textarea></textarea>`],
    ["a box to trust the device", `<label><input type="checkbox">この端末を信頼する</label>`],
    ["a choice", `<label><input type="radio" name="r">はい</label>`],
    ["an editable region", `<div contenteditable="true">x</div>`],
    ["a field a script draws", `<div role="checkbox" tabindex="0" aria-checked="false">x</div>`],
    ["a file", `<input type="file">`],
  ])("stands beside no %s", (_name, more) => {
    expect(reads({ more })).toBe("fields");
  });
  it.each([
    ["one that is hidden", `<input type="hidden" name="token" value="x">`],
    ["one that is not shown", `<input type="text" name="trap" style="display: none">`],
  ])("may stand beside %s", (_name, more) => {
    expect(reads({ more })).toBe("pressed");
  });
  it("stands beside no other secret, code or loose field of the page", () => {
    for (const after of [
      `<form><input type="password"></form>`,
      `<form><input autocomplete="one-time-code"></form>`,
      `<input type="text" name="loose">`,
    ])
      expect([after, reads({ after })]).toEqual([after, "fields"]);
    expect(reads({ after: `<form action="/s"><input type="search"></form>` })).toBe("pressed");
  });
  it.each([
    ["holds a value already", `<input id="v" type="password" value="kept">`],
    ["is for a new password", `<input id="v" type="password" autocomplete="new-password">`],
    ["is for a code", `<input id="v" type="text" autocomplete="one-time-code">`],
    ["is for an address", `<input id="v" type="email">`],
  ])("is not one that %s", (_name, field) => {
    expect(["field", "fields", "other-secret"]).toContain(reads({ field }));
  });
  it.each([
    `<div role="dialog">`,
    `<div role="alertdialog" aria-modal="true">`,
    `<dialog open style="position: static">`,
    `<aside>`,
    `<footer>`,
  ])("does not stand in a %s", (around) => {
    reads();
    const page = document.body.innerHTML.replace("<main>", around).replace("</main>", "");
    document.body.innerHTML = page;
    expect(identityPage(document.querySelector("#v")!, password)).toBe("place");
  });
  it("is not covered by a layer", () => {
    reads({ after: `<div style="position: fixed; inset: 0; background: white">x</div>` });
    expect(identityPage(document.querySelector("#v")!, password)).toBeTypeOf("string");
  });
  it("holds exactly what was typed, once it was", () => {
    reads();
    const input = document.querySelector<HTMLInputElement>("#v")!;
    input.value = "synthetic";
    expect(identityPage(input, password, "synthetic")).toBeTypeOf("object");
    for (const typed of ["", "synthetic ", "other"])
      expect(identityPage(input, password, typed)).toBe("field");
  });
});

describe("the login's password", () => {
  const secrets = [
    "取引パスワード",
    "第2パスワード",
    "第二パスワード",
    "第２パスワード",
    "暗証番号",
    "振込パスワード",
    "PIN",
    "PIN code",
    "Transaction password",
    "Second password",
    "Secondary password",
    "秘密の答え",
    "ワンタイムパスワード",
    "Master password",
  ];
  const notPressed = (parts: (secret: string) => Parts) =>
    secrets.filter((secret) => reads(parts(secret)) === "pressed");
  it("goes where a password is asked for and nothing names another secret", () => {
    expect(reads()).toBe("pressed");
    expect(reads({ label: "Password" })).toBe("pressed");
    expect(
      reads({
        label: "入力欄",
        field: `<input id="v" type="password" autocomplete="current-password">`,
      }),
    ).toBe("pressed");
    expect(reads({ label: "会員番号" })).toBe("unnamed");
    expect(reads({ label: "合言葉", field: `<input id="v" type="text">` })).not.toBe("pressed");
  });
  it("does not go where another secret is named by the field's label", () => {
    expect(notPressed((label) => ({ label }))).toEqual([]);
  });
  it("does not go where one is named by its placeholder", () => {
    expect(
      notPressed((secret) => ({
        field: `<input id="v" type="password" placeholder="${secret}">`,
      })),
    ).toEqual([]);
  });
  it("does not go where one is named by the heading", () => {
    expect(notPressed((secret) => ({ head: `${secret}の確認` }))).toEqual([]);
  });
  it("does not go where one is named by a sentence", () => {
    expect(notPressed((secret) => ({ text: `${secret}を入力してください。` }))).toEqual([]);
  });
  it.each(["pin", "transactionPassword", "second_password", "password2", "torihiki-pin"])(
    "does not go into a field whose own name is %s",
    (name) => {
      expect(reads({ field: `<input id="v" type="password" name="${name}">` })).not.toBe("pressed");
    },
  );
});

describe("another value of the vault", () => {
  const text = `<input id="v" type="text">`;
  it("goes only where the field, a heading or its question names the vault field", () => {
    const value = { name: "会員パスフレーズ" };
    expect(reads({ value, label: "会員パスフレーズ", field: text })).toBe("pressed");
    expect(reads({ value, label: "入力欄", head: "会員パスフレーズの確認", field: text })).toBe(
      "pressed",
    );
    expect(
      reads({ value, label: "入力欄", text: "会員パスフレーズを入力してください。", field: text }),
    ).toBe("unnamed");
    expect(reads({ value, label: "入力欄", field: text })).toBe("unnamed");
  });
  it("does not go where the page names another secret than it is", () => {
    for (const [name, label] of [
      ["第2パスワード", "取引パスワード"],
      ["取引パスワード", "第2パスワード"],
      ["第2パスワード", "第3パスワード"],
      ["パスワード", "取引パスワード"],
      ["秘密の答え", "暗証番号"],
      ["PIN", "取引パスワード"],
    ] as const)
      expect([name, label, reads({ value: { name }, label })]).not.toEqual([
        name,
        label,
        "pressed",
      ]);
  });
  it("reads one name in the ways it is written", () => {
    for (const [name, label] of [
      ["第2パスワード", "第２パスワード"],
      ["第2パスワード", "第二パスワード"],
      ["秘密の答え", "秘密のこたえ"],
      ["ひみつのこたえ", "秘密の答え"],
      ["Second password", "SECOND PASSWORD"],
    ] as const)
      expect([label, reads({ value: { name }, label, field: text })]).toEqual([label, "pressed"]);
  });
  it("needs a name that says something", () => {
    for (const name of ["", " ", "x", "-"])
      expect([name, reads({ value: { name }, field: text })]).toEqual([name, "unnamed"]);
  });
});

describe("what the form tells the site", () => {
  const hidden = (name: string, value: string) =>
    `<input type="hidden" name="${name}" value="${value}">`;
  it.each(["action", "mode", "type", "cmd", "operation", "formAction", "form_mode"])(
    "is an end by its hidden %s",
    (name) => {
      for (const value of ["delete", "withdraw", "close_account", "taikai", "order", "退会"])
        expect([value, reads({ more: hidden(name, value) })]).toEqual([value, "other-purpose"]);
      for (const value of ["confirm", "login", "auth", "1", ""])
        expect([value, reads({ more: hidden(name, value) })]).toEqual([value, "pressed"]);
    },
  );
  it("is not read from a path, an address or a field of another name", () => {
    for (const more of [
      hidden("action", "/account/delete"),
      hidden("mode", "https://login.example/withdraw"),
      hidden("return_to", "delete"),
      hidden("csrf", "delete"),
    ])
      expect([more, reads({ more })]).toEqual([more, "pressed"]);
  });
  it.each([
    ["PUT", "other-purpose"],
    ["patch", "other-purpose"],
    ["delete", "other-purpose"],
    ["post", "pressed"],
  ])("is a method of its own: %s", (method, expected) => {
    expect(reads({ more: hidden("_method", method) })).toBe(expected);
  });
  it("is what its button's name or value says", () => {
    const button = (attributes: string) => {
      reads();
      document.querySelector("button")!.outerHTML = `<button ${attributes}>確認する</button>`;
      const page = identityPage(document.querySelector("#v")!, password);
      return typeof page === "string" ? page : "pressed";
    };
    expect(button(`name="delete" value="1"`)).toBe("other-purpose");
    expect(button(`name="act" value="withdraw"`)).toBe("other-purpose");
    expect(button(`name="commit" value="confirm"`)).toBe("pressed");
  });
  it.each([
    ["退会をやめる", "other-purpose"],
    ["注文をやめる", "other-purpose"],
    ["Cancel deletion", "other-purpose"],
    ["キャンセル", "pressed"],
    ["戻る", "pressed"],
    ["パスワードを忘れた方", "pressed"],
  ])("is what its own link leaves: %s", (link, expected) => {
    expect(reads({ more: `<a href="/back">${link}</a>` })).toBe(expected);
  });
});

describe("what stands in the content", () => {
  it.each(["1,200円", "¥1,200", "￥１，２００", "$12.00", "€5", "USD 25", "合計 500", "10万円"])(
    "is no amount: %s",
    (amount) => {
      expect(reads({ text: amount })).toBe("amount");
    },
  );
  it.each([
    "パスワードが正しくありません。",
    "パスワードが間違っています。",
    "パスワードが一致しません。",
    "認証に失敗しました。",
    "残り2回です。",
    "あと3回間違えるとロックされます。",
    "アカウントがロックされました。",
    "Incorrect password.",
    "The password you entered is wrong.",
    "Wrong password. Try again.",
    "Your account is locked.",
  ])("is no error: %s", (text) => {
    expect(reads({ text })).toBe("error");
  });
  it("is no alert, whatever it says", () => {
    expect(reads({ text: `</p><div role="alert">もう一度お試しください。</div><p>` })).toBe(
      "error",
    );
  });
  it.each([
    "3回間違えるとアカウントがロックされます。",
    "パスワードを5回連続で間違えた場合、アカウントがロックされます。",
    "Your account will be locked if you enter a wrong password too many times.",
  ])("may warn that the account is locked once the value is wrong: %s", (text) => {
    expect(reads({ text })).toBe("pressed");
  });
  it("is no CAPTCHA, nor a frame in the form", () => {
    expect(
      reads({
        more: `<div class="g-recaptcha" style="width: 300px; height: 78px"><iframe
          src="about:blank" title="reCAPTCHA" width="300" height="78"></iframe></div>`,
      }),
    ).toBe("captcha");
    expect(reads({ more: `<iframe src="about:blank" width="300" height="80"></iframe>` })).toBe(
      "captcha",
    );
  });
});
