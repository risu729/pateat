import { afterEach, describe, expect, it } from "vitest";
import { english, japanese, passwordPart, siteBody } from "./__fixtures__/password-after-username";
import { signInPage } from "./sign-in-page";

// What the page after the account's username says around its only field, marked
// `new-password` (ADR 0018 amendment of 2026-12-25), on synthetic pages.

afterEach(() => {
  document.title = "";
  document.documentElement.removeAttribute("lang");
  document.body.innerHTML = "";
});
const show = (html: string, title = "Example") => {
  document.title = title;
  document.body.innerHTML = html;
  return signInPage(document);
};
const field = `<input type="password" id="pw" autocomplete="new-password">`;
const go = (text = "Log in") => `<button type="button" id="go">${text}</button>`;
const form = (over = "", between = "", after = "") =>
  `<main>${over}<form>${field}${between}${go()}</form>${after}</main>`;
const svg = `<svg width="20" height="20"><rect width="20" height="20"></rect></svg>`;
const image = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

describe("words around the form that create an account", () => {
  it.each<[string, string]>([
    [
      "a heading of another level",
      form("<h1>Example</h1><h2>Create your account</h2><h3>Password</h3>"),
    ],
    [
      "plain text above the form",
      `<div class="title">アカウントを作成</div><p>パスワードを設定してください</p>
        <form>${field}${go("ログイン")}</form>`,
    ],
    ["plain text above it in the main area", form("<div>Create your account</div>")],
    ["an image's name", form(`<img src="${image}" width="40" height="40" alt="Create account">`)],
    ["a drawing named by ARIA", form(`<h1 aria-label="Create your account">${svg}</h1>`)],
    ["a named drawing", form(`<svg width="9" height="9"><title>Sign up</title></svg>`)],
    ["a role=img", form(`<span role="img" aria-label="Sign up">x</span>`)],
    ["a heading hidden from ARIA", form(`<h1 aria-hidden="true">Create your account</h1>`)],
    ["a link as a heading", form(`<h2><a href="#x">Create your account</a></h2>`)],
    [
      "a legend",
      `<form><fieldset><legend>Create your account</legend>${field}${go()}</fieldset></form>`,
    ],
    ["the form's name", `<form aria-label="Create your account">${field}${go()}</form>`],
    [
      "the fieldset's name",
      `<form><fieldset aria-label="会員登録">${field}${go()}</fieldset></form>`,
    ],
    [
      "the form's name elsewhere",
      `<p id="t" hidden>Sign up</p><form aria-labelledby="t">${field}${go()}</form>`,
    ],
    [
      "the dialog's name",
      `<div role="dialog" aria-label="Create account"><form>${field}${go()}</form></div>`,
    ],
    [
      "the dialog's own header",
      `<div role="dialog"><header><b>Create account</b></header><form>${field}${go()}</form></div>`,
    ],
    [
      "an article's header",
      form().replace("<main>", "<main><article><header><p>会員登録</p></header>"),
    ],
    ["a sentence after the form", form("", "", "<p>By clicking Log in you create an account.</p>")],
    [
      "one with a link in it",
      form(
        "",
        "",
        `<p>By clicking Log in you create an account under our <a href="/t">Terms</a></p>`,
      ),
    ],
    [
      "a sentence after the button",
      form().replace("</form>", "<p>会員登録が完了します</p></form>"),
    ],
    ["a heading between field and button", form("", "<h4>Create your account</h4>")],
    ["the chosen tab", form(`<div role="tab" aria-selected="true">Sign up</div>`)],
    ["the main heading outside the main area", `<h1>Create your account</h1>${form()}`],
    ["the main heading of the site's header", `<header><h1>Create account</h1></header>${form()}`],
    [
      "one there of ARIA",
      `<div role="banner"><p role="heading" aria-level="1">会員登録</p></div>${form()}`,
    ],
    ["a heading's name beside other text", form(`<h1 aria-label="Create account">Example</h1>`)],
    [
      "the text of a heading with another name",
      form(`<h1 aria-label="Example">Create account</h1>`),
    ],
    ["the title of a heading", form(`<h1 title="Sign up">Example</h1>`)],
    [
      "the title of the main heading outside the main area",
      `<h1 title="Sign up">Example</h1>${form()}`,
    ],
    ["a heading that joins", form("<h2>Example に参加</h2>")],
    ["a heading of a registration", form("<h2>登録情報の入力</h2>")],
    ["a new account near the form", form("<p>Your new Example account</p>")],
    [
      "a hidden description of the input",
      `<form>${field.replace("id=", 'aria-describedby="d" id=')}${go()}</form><p id="d" hidden>8+ characters</p>`,
    ],
    [
      "a hidden description of the button",
      `<form>${field}<button aria-describedby="d">Log in</button></form>
        <p id="d" hidden>Creates your account</p>`,
    ],
    [
      "the ARIA description of the input",
      `<form>${field.replace("id=", 'aria-description="New password" id=')}${go()}</form>`,
    ],
    [
      "a sentence with a named word in it",
      form(`<p>Create your <span title="Example ID">Example</span> account</p>`),
    ],
    [
      "text after a link in a named element, below a question",
      form(`<p>New to Example?</p><div aria-label="Account"><a href="/help">Help</a>
        <p>Create your account now</p></div>`),
    ],
    [
      "one that holds the form",
      `<main><p>New to Example?</p><div aria-label="Account"><a href="/help">Help</a>
        <p>Create your account now</p><form>${field}${go()}</form></div></main>`,
    ],
    [
      "a heading that starts with a button, below a question",
      form(`<p>New to Example?</p><h2><button type="button">?</button>Example に参加</h2>`),
    ],
    ["cheap words: つくる", form("<p>アカウントをつくる</p>")],
    ["cheap words: お申し込み", form("<h2>お申し込み</h2>")],
    ["cheap words: 利用開始", form("<h2>ご利用開始の手続き</h2>")],
    ["cheap words: はじめて", form("<h2>はじめてご利用の方</h2>")],
    ["a heading in another language", form("<h1>Créez votre accès</h1>")],
    ["one in another script", form("<h1>Регистрация</h1>")],
  ])("are read: %s", (_, html) => {
    expect(show(html)).toBeUndefined();
  });

  it("are read in the page's declared language alone", () => {
    for (const [lang, read] of [
      ["ja-JP", true],
      ["en", true],
      ["", true],
      ["de", false],
      ["zh-CN", false],
    ] as const) {
      document.documentElement.lang = lang;
      expect(show(form("<h1>Passwort</h1>")) !== undefined, lang).toBe(read);
    }
  });

  it("are not read in a page's chrome, links, buttons and offers to others", () => {
    for (const html of [
      `<header><h2>会員登録</h2><p>登録またはサインイン</p></header>${form()}
        <footer><p>Create an account</p></footer>`,
      `<nav><p>Sign up</p></nav>${form()}`,
      form(`<p>New to Example? <a href="/join">Create an account</a></p>`),
      form("", "", `<p>はじめての方は<a href="/join">新規登録</a></p>`),
      form("", "", `<p>Don't have an account? <a href="/join">Sign up</a></p>`),
      form("", "", `<h2>New customers</h2><p>Create an account</p>`),
      form("", "", `<button type="button">Sign up</button>`),
      form(`<div role="tab" aria-selected="false">Sign up</div>`),
      form(`<span style="cursor:pointer">登録またはサインイン</span>`),
      form(`<p style="display:none">Create an account</p>`),
      form(`<p style="opacity:0">Create an account</p>`),
      `<div role="dialog" aria-label="Newsletter">Sign up now</div>${form()}`,
    ])
      expect(show(html), html).toBeDefined();
  });

  it("are not taken from a name that repeats the text, nor from a banner of the shop", () => {
    for (const html of [
      form(`<h1 aria-label="Enter your password">Enter your password</h1>`),
      form(`<h1 title="Enter your password"><b> Enter  your password</b></h1>`),
      form(`<h1><span aria-label="Enter your password">Enter your password</span></h1>`),
      form(`<h1 aria-label="Password">Enter your password</h1>`),
      `<h1 aria-label="Enter your password">Enter your password</h1>${form()}`,
      `<header><h1 aria-label="Example">Example</h1></header>${form()}`,
      form("<p>New Example Rewards members get 10% off</p>"),
      form("<p>New: the spring collection</p>"),
      form("<p>登録情報を確認してください</p>"),
    ])
      expect(show(html), html).toBeDefined();
  });

  it("are too many to be read on a page with more text than that", () => {
    expect(show(form(`<p>${"word ".repeat(5_000)}</p>`))).toBeUndefined();
  });
});

describe("a card with a header and a footer of its own", () => {
  const card = (header: string, footer = "", over = "") =>
    `${over}<div class="card"><header>${header}</header><form>${field}${go("Sign in")}</form>
      <footer>${footer}</footer></div>`;
  it.each<[string, string]>([
    ["a heading", card("<h2>Create a password for your new account</h2>")],
    ["plain text", card("<p>Set your password</p>")],
    ["a sentence in the footer", card("", "By clicking Log in you create an account")],
    ["a field", card(`<input placeholder="Your name">`)],
    ["a field in the footer", card("", "<select><option>Japan</option></select>")],
    ["ARIA roles", card("").replace("<form>", `<p role="banner">Set your password</p><form>`)],
    ["a card around it", `<div>${card("<p>Set your password</p>")}</div>`],
    ["a main part elsewhere", card("<p>Set your password</p>", "", "<main>News</main>")],
  ])("is read where the page has no main part: %s", (_, html) => {
    expect(show(html)).toBeUndefined();
  });

  it("gives the words the page is known by", () => {
    expect(show(card("<h2>Welcome back</h2>"))?.words.heading).toBe("Welcome back");
  });

  it("is not the site's own, which is the page's or stands outside the main part", () => {
    const site = (inner: string) => `<header><h2>会員登録</h2><input placeholder="Name"></header>
      ${inner}<footer><p>Create an account</p></footer>`;
    for (const html of [
      site(card("<h2>Welcome back</h2>")),
      `<div>${site(form("<h2>Welcome back</h2>"))}</div>`,
      `<div>${site(`<div role="dialog">${card("<h2>Welcome back</h2>")}</div>`)}</div>`,
    ])
      expect(show(html)?.words.heading, html).toBe("Welcome back");
  });
});

describe("a box to tick", () => {
  const rewards = "MyExample リワードに登録して特典を受け取る";
  const box = (state: string) => `<input type="checkbox" id="join" ${state}>`;
  const pages: [string, (state: string) => string][] = [
    ["its label", (state) => `${box(state)}<label for="join">${rewards}</label>`],
    ["a label around it", (state) => `<label>${box(state)}${rewards}</label>`],
    ["its row", (state) => `<div>${box(state)}<span>${rewards}</span></div>`],
    [
      "its row beside an empty label",
      (state) =>
        `<div>${box(state)}<label for="join" style="display:inline-block;width:9px;height:9px"></label>
          <span>${rewards}</span></div>`,
    ],
    [
      "the text after it in the form itself",
      (state) => `${box(state)}<label for="join"></label><span>${rewards}</span>`,
    ],
    [
      "a sentence beside its label",
      (state) =>
        `<div>${box(state)}<label for="join">MyExample リワード</label><p>登録すると特典があります</p></div>`,
    ],
    [
      "one below its label's row",
      (state) =>
        `<div><div>${box(state)}<label for="join">MyExample リワード</label></div>
          <p>If you join, you earn points</p></div>`,
    ],
    [
      "one in the form itself",
      (state) =>
        `${box(state)}<label for="join">MyExample リワード</label><p>登録すると特典があります</p>`,
    ],
  ];
  it.each(pages)("says nothing unticked, and joins once ticked, by %s", (_, html) => {
    expect(show(form("", html("")))).toBeDefined();
    expect(show(form("", html("checked")))).toBeUndefined();
  });

  it("joins as an ARIA one and after the form as well", () => {
    const aria = (state: boolean) =>
      `<div role="checkbox" aria-checked="${state}" aria-label="Create an account"></div>`;
    expect(show(form("", aria(false)))).toBeDefined();
    expect(show(form("", aria(true)))).toBeUndefined();
    const far = `<h2>More</h2><label><input type="checkbox" checked>Sign me up: create an account</label>`;
    expect(show(form("", "", far))).toBeUndefined();
  });

  it("joins a reward scheme by the words beside it, though only ARIA names it", () => {
    const scheme = (state: string, label = "Rewards Signup", more = "Join for Free") =>
      `<div><div><div><input type="checkbox" aria-label="Example Rewards" ${state}></div>
        <div>${label}</div></div><div>${more}</div></div>`;
    expect(show(form("", scheme("")))).toBeDefined();
    expect(show(form("", scheme("checked")))).toBeUndefined();
    expect(show(form("", scheme("", "Rewards", "Create an account")))).toBeUndefined();
    expect(show(form("", scheme("", "Rewards", "At least 8 characters")))).toBeUndefined();
    const stay = scheme("").replace("Example Rewards", "Stay signed in");
    expect(show(form("", stay.replace("Rewards Signup", "Sign up")))).toBeUndefined();
    const named = (label: string) =>
      `<div><input type="checkbox" aria-label="Create an account"><span>${label}</span></div>`;
    expect(show(form("", named("Create an account")))).toBeDefined();
    expect(show(form("", named("Your account will be created")))).toBeUndefined();
    // Beside the field itself, a scheme's box explains nothing of the page.
    const offers = `<input type="checkbox" aria-label="Send me offers"><span>Send me offers</span>`;
    expect(show(form("", offers))).toBeDefined();
    for (const said of ["Join Example", "At least 8 characters"])
      expect(show(form("", `${offers}<p>${said}</p>`)), said).toBeUndefined();
  });

  it("excuses nothing beside a box that joins no reward scheme", () => {
    const beside = (name: string, label: string, more = "") =>
      `<div><div><input type="checkbox" aria-label="${name}"><span>${label}</span></div>
        <div>${more}</div></div>`;
    expect(show(form("", beside("Example Rewards", "Sign up", "Join for free")))).toBeDefined();
    for (const name of ["Newsletter", "Special offers", "Promotions", "メルマガ", "キャンペーン"]) {
      expect(show(form("", beside(name, name))), name).toBeDefined();
      for (const html of [
        beside(name, "Sign up"),
        beside(name, name, "Join Example"),
        beside(name, name, "登録すると特典があります"),
      ])
        expect(show(form("", html)), html).toBeUndefined();
    }
  });

  it("hides no account or password made beside a reward scheme's box", () => {
    const joins = `<label><input type="checkbox">Example Rewards</label>`;
    expect(show(form("", `${joins}<p>If you join, you earn points</p>`))).toBeDefined();
    for (const said of [
      "When you register, a new account is created with this password.",
      "登録すると、このパスワードが設定されます",
    ])
      expect(show(form("", `${joins}<p>${said}</p>`)), said).toBeUndefined();
  });

  it("hides no sentence of the page itself", () => {
    const stay = `<input type="checkbox" id="stay"><label for="stay">Stay signed in</label>`;
    for (const said of [
      "By clicking Log in you create an account",
      "ログインすると会員登録が完了します",
      "An account will be created for you",
    ])
      for (const html of [`${stay}<p>${said}</p>`, `<div>${stay}<p>${said}</p></div>`])
        expect(show(form("", html)), html).toBeUndefined();
  });
});

describe("the page's only field", () => {
  it.each<[string, string]>([
    ["radio buttons", `<label><input type="radio" name="kind">Private</label>`],
    [
      "styled radio buttons",
      `<input type="radio" id="k" style="display:none"><label for="k">Private</label>`,
    ],
    ["an ARIA radio group", `<div role="radiogroup"><span role="radio">Private</span></div>`],
    ["a combo box", `<div role="combobox" tabindex="0">Japan</div>`],
    ["a list box", `<ul role="listbox"><li role="option">Japan</li></ul>`],
    ["a select", `<select><option>Japan</option></select>`],
    ["editable text", `<div contenteditable="true">Your name</div>`],
    ["a file", `<input type="file">`],
    ["a styled file", `<input type="file" id="f" hidden><label for="f">Photo</label>`],
    ["a text area", "<textarea></textarea>"],
  ])("is not the only one beside %s", (_, other) => {
    expect(show(form("", other))).toBeUndefined();
    expect(show(form("", "", other))).toBeUndefined();
  });

  it("may stand with a picker of the site's header or footer", () => {
    const country = `<select><option>Japan</option></select><div role="combobox">日本語</div>`;
    expect(show(`<header>${country}</header>${form()}<footer>${country}</footer>`)).toBeDefined();
    expect(show(form("", `<footer>${country}</footer>`))).toBeUndefined();
  });

  it("may stand with a field of the site's header or footer, but one of a secret", () => {
    const around = (extra: string) =>
      `<header>${extra}</header>${form()}<footer><form>${extra}</form></footer>`;
    const news = `<label>News <input type="email" autocomplete="email"></label>
      <input role="textbox" placeholder="Country">`;
    expect(show(around(news))).toBeDefined();
    for (const extra of [
      `<input type="password">`,
      `<input type="password" autocomplete="new-password" readonly>`,
      `<input autocomplete="one-time-code">`,
    ])
      expect(show(around(extra)), extra).toBeUndefined();
    // A part of the page and the input's own form are no chrome.
    for (const html of [
      form("", `<footer>${news}</footer>`),
      form("", "", `<section><footer>${news}</footer></section>`),
      form().replace("<form>", `<form id="f">`) + `<footer><input form="f"></footer>`,
    ])
      expect(show(html), html).toBeUndefined();
  });
});

describe("a whole site around the form", () => {
  it("reads as a sign-in page with its search, newsletter, country and reward box", () => {
    for (const texts of [japanese, english]) {
      const page = show(siteBody(passwordPart(texts)), "ログイン | Example Japan");
      expect(page?.words).toEqual({
        title: "ログイン | Example Japan",
        heading: texts.heading,
        field: texts.password,
        button: texts.submit,
      });
      document.querySelector<HTMLInputElement>("#rewards")!.checked = true;
      expect(signInPage(document) === undefined).toBe(texts === english);
    }
  });

  it("reads as none once its main part sets a password", () => {
    for (const change of [
      { heading: "パスワードを設定" },
      { welcome: "8〜20文字で入力してください" },
      { submit: "登録" },
      { password: "新しいパスワード" },
    ])
      expect(
        show(siteBody(passwordPart({ ...japanese, ...change })), "Example"),
        JSON.stringify(change),
      ).toBeUndefined();
  });
});

describe("a sign-in page", () => {
  it("may name the account by its brand and lead to a forgotten password", () => {
    for (const label of ["Example ID パスワード", "Example ID のパスワード", "Example ID password"])
      expect(show(form(`<label for="pw">${label}</label>`)), label).toBeDefined();
    for (const button of ["パスワードを再設定", "パスワードをお忘れですか", "Reset password"])
      expect(show(form("", `<button type="button">${button}</button>`)), button).toBeDefined();
    expect(show(form("<h1>パスワードを再設定</h1>"))).toBeUndefined();
  });

  it("is known by its title, nearest heading, field and button, cut and redacted", () => {
    const page = show(
      `<header><h3>Menu</h3></header>${form(
        `<h1>Example</h1><h2>Welcome taro@example.test</h2><label for="pw">Password</label>`,
      )}`,
      `Log in ${"x".repeat(200)}`,
    );
    expect(page?.words).toEqual({
      title: `Log in ${"x".repeat(113)}`,
      heading: "Welcome [email]",
      field: "Password",
      button: "Log in",
    });
    expect(page).toMatchObject({
      input: document.querySelector("#pw"),
      button: document.querySelector("#go"),
    });
    expect(show(`<form>${field}${go()}</form>`, "")?.words).toEqual({ button: "Log in" });
  });

  it("cannot be known by a heading or button that cannot be read", () => {
    const unnamed = `<img src="${image}" width="9" height="9">`;
    expect(show(form(`<h1>Example ${unnamed}</h1>`))).toBeUndefined();
    expect(show(`<form>${field}<button>Log in ${unnamed}</button></form>`)).toBeUndefined();
    expect(show(form(unnamed))).toBeDefined();
  });

  it("may have its button say that the sign-in goes on, once it is pressed", () => {
    const learned = show(form("<h1>Password</h1>"))!.words;
    const button = document.querySelector("#go")!;
    for (const [text, reads] of [
      ["ログイン中", true],
      ["Logging in…", true],
      ["Please wait", true],
      ["", true],
      ["登録中", false],
      ["Creating your account", false],
    ] as const) {
      button.textContent = text;
      const pressed = { button, words: learned };
      expect(signInPage(document, pressed)?.words, text).toEqual(reads ? learned : undefined);
      expect(signInPage(document), text).toBeUndefined();
    }
    button.innerHTML = `<i style="display:inline-block;width:9px;height:9px"></i>`;
    document.querySelector<HTMLInputElement>("#pw")!.disabled = true;
    expect(signInPage(document, { button, words: learned })?.words).toEqual(learned);
  });
});
