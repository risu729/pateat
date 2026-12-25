import { afterEach, describe, expect, it } from "vitest";
import { passwordFormFieldTarget } from "./password-form-field";
import { targetState } from "./target-state";
import { findTargets } from "./targets";

// The `password-form-field` locator (ADR 0037 amendment of 2026-12-25, #2349).

afterEach(() => {
  document.body.innerHTML = "";
});

const page = (html: string) => {
  document.body.innerHTML = html;
};
const field = (id: string) => document.getElementById(id)!;
const user = `<input id="u">`;
const secret = `<input id="p" type="password">`;
const form = (fields: string, buttons = `<button>ログイン</button>`) =>
  `<form id="f">${fields}${buttons}</form>`;
/** The locator the page gives the element, which must find that element alone. */
const learn = (id: string) => {
  const target = passwordFormFieldTarget(field(id));
  if (target) expect(findTargets(document, target)).toEqual([field(id)]);
  return target;
};
const text = (id: string) => learn(id)?.text;

describe("what the locator says", () => {
  it("is each field's own text and the text of the form's button", () => {
    page(form(`<p>メールアドレス</p><p>${user}</p><p>パスワード</p><p>${secret}</p>`));
    const button = "ログイン";
    expect([learn("u"), learn("p")]).toEqual([
      { by: "password-form-field", value: "account", button, text: "メールアドレス パスワード" },
      { by: "password-form-field", value: "password", button, text: "パスワード" },
    ]);
    page(form(user + secret));
    expect(learn("p")).toEqual({ by: "password-form-field", value: "password", button });
  });

  it.each([
    [`<button><span>Log</span> <span>in</span></button>`, "Log in"],
    [`<input type="submit" value=" Log  in ">`, "Log in"],
    [`<input type="image" alt="Log in">`, "Log in"],
    [`<button aria-label="Log in"><svg></svg></button>`, "Log in"],
    [`<button inert>Log in</button>`, "Log in"],
    // Every shown button counts, whatever its type, in the form or tied to it.
    [`<button>Show</button><button>Log in</button>`, "Show Log in"],
    [`<button type="button">Show</button><button>Log in</button>`, "Show Log in"],
    [`<button>Next</button><button type="button">Create account</button>`, "Next Create account"],
    [`<div role="button" tabindex="0">Log in</div>`, "Log in"],
    [`<a href="javascript:void(0)">Log in</a><button>Show</button>`, "Log in Show"],
    [`<a onclick="go()">Log in</a>`, "Log in"],
    [`<div tabindex="0" style="cursor: pointer">Log in</div>`, "Log in"],
    [`<button aria-label="Log in">→</button>`, "→ Log in"],
    [`<button>Show</button></form><button form="f">Log in</button>`, "Show Log in"],
    [`<button>Log in</button></form><button>Elsewhere</button>`, "Log in"],
    // Its contents are read as the field's text is, hidden from assistive technology or not.
    [
      `<button>Continue <span aria-hidden="true">and delete my account</span></button>`,
      "Continue and delete my account",
    ],
    [`<button aria-label="Continue"><b aria-hidden="true">Log in</b></button>`, "Log in Continue"],
    [
      `<button>Continue <img alt="and delete my account" src="data:,"></button>`,
      "Continue and delete my account",
    ],
    [`<button><img alt="" src="data:,">Continue</button>`, "Continue"],
    [`<button>Continue <img src="data:,"></button>`, undefined],
    [`<div role="button" tabindex="0">Log in <input type="checkbox"></div>`, undefined],
    [`<button title="Log in"><svg></svg></button>`, "Log in"],
    // Only an exact repeat is left out, not a part that another holds.
    [`<button title="Log in" aria-label="Log in">Log in</button>`, "Log in"],
    [`<button title="Log in or sign up">Log in</button>`, "Log in Log in or sign up"],
    [`<input type="image" title="Log in">`, undefined],
    [`<input type="image" alt="" title="Log in">`, "Log in"],
    // An inline image's name counts as an image's `alt`.
    [`<button><svg aria-label="Log in"></svg></button>`, "Log in"],
    [`<button><svg role="img"><title>Log in</title><path></path></svg></button>`, "Log in"],
    [`<button><svg aria-labelledby="t"><title id="t">Log in</title></svg></button>`, "Log in"],
    [`<button>Go <svg aria-labelledby="d"></svg></button><p hidden id="d">on</p>`, "Go on"],
    [`<button>Go <i role="img" aria-label="and sign up"></i></button>`, "Go and sign up"],
    [`<button id="b">Go <svg aria-labelledby="b"></svg></button>`, "Go Go"],
    [`<button>Log in <svg role="img"></svg></button>`, undefined],
    [`<button>Log in <i role="img"></i></button>`, undefined],
    [`<button>Log in <svg></svg></button>`, "Log in"],
    [`<button aria-describedby="d">Continue</button><p id="d">Log in</p>`, "Continue Log in"],
    [`<button>Show</button><button style="opacity: 0">Log in</button>`, "Show Log in"],
    [`<button>Show</button><button aria-hidden="true">Log in</button>`, "Show Log in"],
    [`<button>Show</button><button style="display: contents">Log in</button>`, "Show Log in"],
    [
      `<div hidden><button style="display: contents">Sign up</button></div><button>Log in</button>`,
      "Log in",
    ],
    // None when one of them says nothing of what it does, or says what may be an answer.
    [`<button>Continue <output>taro</output></button>`, undefined],
    [`<p role="status"><input type="submit" value="Hi taro"></p>`, undefined],
    [`<button>Show</button><button><svg></svg></button>`, undefined],
    [`<button>Show</button><button><img src="data:,"></button>`, undefined],
    [`<button>Show</button><button>${"Log in ".repeat(20)}</button>`, undefined],
    [`<button>Show</button><div role="button" tabindex="0"><svg></svg></div>`, undefined],
    [`<button type="button">Log in</button><button type="reset">Clear</button>`, "Log in"],
    [`<button hidden>Sign up</button><button>Log in</button>`, "Log in"],
    [`<button>Continue as taro@example.com</button>`, "Continue as [email]"],
    ["", undefined],
    [`<input type="submit">`, undefined],
    [`<button>${"Log in ".repeat(20)}</button>`, undefined],
  ])("reads the button of %s", (buttons, button) => {
    page(form(user + secret, buttons));
    expect(learn("p")?.button).toBe(button);
    expect(learn("u")?.button).toBe(button);
  });

  it.each([
    [`New password: ${secret}`, "New password:"],
    [`<b>New</b> password: ${secret}`, "New password:"],
    [`<b>New password</b>: ${secret}`, "New password:"],
    [`<div><div><div><div><p>New password</p></div></div></div></div>${secret}`, "New password"],
    [
      `<p>New password</p><div>${"<div>".repeat(5)}${secret}${"</div>".repeat(5)}</div>`,
      "New password",
    ],
    [`<p>New password</p><a href="/forgot">Forgot?</a><p>${secret}</p>`, "New password Forgot?"],
    [`<p>New password</p><button type="button">Show</button>${secret}`, "New password"],
    [`<div>${secret}<button type="button">Show</button></div><b>New password</b>`, "New password"],
    [`<div><div>${secret}</div></div><div><b>New password</b></div>`, "New password"],
    [
      `<div><label for="p">Password</label><div>${secret}</div></div><p>Choose a new one</p>`,
      "Password Choose a new one",
    ],
    [
      `<p>New password</p><div>${secret}<label><input type="checkbox">Show</label></div>`,
      "New password Show",
    ],
    [`<img alt="New password" src="data:,">${secret}`, "New password"],
    [`<b aria-hidden="true">New password</b>${secret}`, "New password"],
    [`<b style="opacity: 0">New password</b>${secret}`, "New password"],
    [`<svg><text>New password</text></svg>${secret}`, "New password"],
    [`<svg><title>New password</title></svg>${secret}`, "New password"],
    [`<span role="img" aria-label="New password"></span>${secret}`, "New password"],
    [`<svg role="img"></svg>${secret}`, null],
    [`<p role="alert"><svg aria-label="taro"></svg></p>${secret}`, null],
    // A label is read once where it stands in that text, and in full where part of it does not.
    [`<p>My</p><label for="p">password</label>${secret}`, "My password"],
    [`<label>New ${secret} password</label>`, "New password"],
    [`${secret}<label for="p">New <input type="checkbox"> password</label>`, "New password"],
    [`<p>New password</p><input id="p" type="password" title="password">`, "New password password"],
    [`<p>Password</p><input id="p" type="password" aria-label="New">`, "Password New"],
    // An image that says nothing of itself may be the label; a decorative one is none.
    [`<img src="data:,">${secret}`, null],
    [`<img alt="" src="data:,">${secret}`, undefined],
    [`New password<br>${secret}`, "New password"],
    [`<div>New password <span>${secret}</span></div>`, "New password"],
    [`${secret}<span>New password</span>`, "New password"],
    [`${secret}<div>New password</div>`, "New password"],
    [`${secret} New password`, "New password"],
    [`<label for="p">New password</label>${secret}`, "New password"],
    [`<input id="p" type="password" title="New password">`, "New password"],
    [`<table><tr><th>New password</th><td>${secret}</td></tr></table>`, "New password"],
    [`<input id="p" type="password" placeholder="New password">`, "New password"],
    [
      `<p>Password</p><input id="p" type="password" placeholder="8+ letters">`,
      "Password 8+ letters",
    ],
    [
      `<input id="p" type="password" aria-describedby="hint"><p id="hint">Choose a new one</p>`,
      "Choose a new one",
    ],
    // A hidden text and a button's own are none of the field's.
    [
      `<p hidden>New password</p><b style="visibility: hidden">New</b><select><option>New</select>${secret}`,
      undefined,
    ],
    [`<p>${"Password ".repeat(20)}</p>${secret}`, null],
    // A text that may echo what was typed is never held; a region still empty says nothing.
    [`<p role="alert">taro is unknown</p>${secret}`, null],
    [`<p role="status"><b>taro is unknown</b></p>${secret}`, null],
    [`<p aria-live="polite">taro is unknown</p>${secret}`, null],
    [`<output>taro is unknown</output>${secret}`, null],
    [`<p role="alert"><img alt="taro" src="data:,"></p>${secret}`, null],
    [`<p role="alert"> \u200B</p><output></output>${secret}`, undefined],
    [`<p aria-live="off">Password</p>${secret}`, "Password"],
    [
      `<input id="p" type="password" aria-invalid="true" aria-describedby="e"><p id="e">taro</p>`,
      null,
    ],
    [`<input id="p" type="password" aria-errormessage="e"><p id="e">taro</p>`, null],
    [
      `<input id="p" type="password" aria-invalid="true" aria-describedby="e"><p id="e"></p>`,
      undefined,
    ],
  ])("reads the field's text in %s", (html, expected) => {
    page(form(`<div>${user}</div><div>${html}</div>`));
    if (expected === null) expect(learn("p")).toBeUndefined();
    else {
      expect(learn("p")).toBeDefined();
      expect(text("p")).toBe(expected);
    }
  });

  it("reads to the form's end when one of its buttons is outside it", () => {
    const outside = (inside: string) => {
      page(`<form id="f">${user}${secret}${inside}</form><button form="f">Log in</button>`);
      return text("p");
    };
    expect(outside("<p>New password</p>")).toBe("New password");
    expect(outside("<button>Show</button><p>New password</p>")).toBe("New password");
  });

  it("is none beside another field's message or under one's heading", () => {
    page(
      form(`<input id="u" aria-invalid="true" aria-describedby="e"><p id="e">taro</p>${secret}`),
    );
    expect([learn("u"), learn("p")]).toEqual([undefined, undefined]);
    page(`<div role="alert"><h2>Hi taro</h2></div>${form(user + secret)}`);
    expect([learn("u"), learn("p")]).toEqual([undefined, undefined]);
    // As a component's own shadow tree may show the page's text in such a region.
    page(form(`${user}<x-note>taro</x-note>${secret}`));
    document
      .querySelector("x-note")!
      .attachShadow({ mode: "open" }).innerHTML = `<p role="alert"><slot></slot></p>`;
    expect([learn("u"), learn("p")]).toEqual([undefined, undefined]);
  });

  it("says that the password is the form's only field to type in", () => {
    const next = { by: "password-form-field", value: "password", button: "ログイン" } as const;
    page(form(secret));
    const lone = learn("p")!;
    expect(lone).toEqual({ ...next, alone: true });
    page(form(`${secret}<input type="checkbox"><input hidden>`));
    expect(findTargets(document, lone)).toEqual([field("p")]);
    for (const beside of [user, "<textarea></textarea>"]) {
      page(form(beside + secret));
      expect(learn("p")).toEqual(next);
      expect(findTargets(document, lone)).toEqual([]);
    }
    page(form(secret));
    expect(findTargets(document, next)).toEqual([]);
  });

  it("holds the nearest heading before the field, in its own dialog", () => {
    const heading = (html: string) => {
      page(html);
      return text("p");
    };
    const fields = form(user + secret);
    expect(heading(`<h1>Shop</h1><h2>Sign in</h2>${fields}<h2>News</h2>`)).toBe("Sign in");
    expect(heading(`<h2>Shop</h2><h1><svg></svg></h1>${fields}`)).toBe("Shop");
    expect(heading(`<h2>Shop</h2><h2 hidden>New</h2>${form(`${user}<h3>Go</h3>${secret}`)}`)).toBe(
      "Go",
    );
    expect(heading(`<h1><img alt="Shop" src="data:,"></h1>${fields}`)).toBe("Shop");
    expect(heading(`<h1>Shop</h1><h1><img src="data:,"></h1>${fields}`)).toBeUndefined();
    expect(learn("p")).toBeUndefined();
    expect(heading(`<h1>Today's news</h1><dialog open>${fields}</dialog>`)).toBeUndefined();
    expect(learn("p")).toBeDefined();
  });

  it("is none on a page with a software keyboard, whose keys are never sent (ADR 0067)", () => {
    const keys = [..."7301948265"].map((key) => `<a onclick="k()">${key}</a>`).join("");
    page(`${form(user + secret)}<div>${keys}</div>`);
    expect(learn("p")).toBeUndefined();
  });
});

describe("the fields it may name", () => {
  it.each([
    [form(user + secret), true, true],
    [`<input id="q" type="search">${form(user + secret)}<form><input></form>`, true, true],
    [form(`<input id="u" type="email">${secret}<input type="checkbox"><input hidden>`), true, true],
    [`${form(user + secret)}<form hidden><input><input type="password"></form>`, true, true],
    // A second password input anywhere, or a second field beside the account's.
    [`${form(user + secret)}<input type="password">`, false, false],
    [
      `${form(user + secret)}<form><input type="password" autocomplete="new-password"></form>`,
      false,
      false,
    ],
    [form(`${user}${secret}<input>`), false, true],
    [form(`${user}${secret}<input type="number">`), false, true],
    [form(`${user}${secret}<textarea></textarea>`), false, true],
    // No form around it, or another one.
    [`${user}${secret}<button>ログイン</button>`, false, false],
    [`${user}${form(secret)}`, false, true],
    // Neither a new password's nor a code's or PIN's, by a mark or the shape.
    ...[
      `autocomplete="new-password"`,
      `autocomplete="section-a ONE-TIME-CODE"`,
      `inputmode="numeric"`,
      `maxlength="4"`,
      `style="opacity: 0"`,
      `style="position: absolute; left: -9999px"`,
    ].map((mark) => [form(`${user}<input id="p" type="password" ${mark}>`), false, false] as const),
    ...[
      `autocomplete="one-time-code"`,
      `type="tel" maxlength="6"`,
      `inputmode="numeric" maxlength="6"`,
      `type="number"`,
      `type="search"`,
      `style="opacity: 0"`,
    ].map((mark) => [form(`<input id="u" ${mark}>${secret}`), false, true] as const),
  ] as const)("in %s: account %s, password %s", (html, account, password) => {
    page(html);
    expect([learn("u") !== undefined, learn("p") !== undefined]).toEqual([account, password]);
  });

  it("counts the fields of shadow trees as the page's (ADR 0070)", () => {
    page(form(`${user}<x-field></x-field>`));
    const root = document.querySelector("x-field")!.attachShadow({ mode: "open" });
    root.innerHTML = secret;
    const inner = root.getElementById("p")!;
    const target = passwordFormFieldTarget(inner)!;
    expect(findTargets(document, target)).toEqual([inner]);
    document.body.insertAdjacentHTML("beforeend", secret);
    expect(findTargets(document, target)).toHaveLength(2);
  });
});

describe("another form than the learned one", () => {
  const signIn = form(`<p>メールアドレス</p><p>${user}</p><div>${secret}</div>`);
  const targets = (html: string) => {
    page(html);
    return [learn("u")!, learn("p")!] as const;
  };

  // The forms a word list let through in review: none of their words need to be known.
  it.each([
    form(`<p>メールアドレス</p><p>${user}</p><div>New password: ${secret}</div>`),
    form(`<p>メールアドレス</p><p>${user}</p><div>${secret}<span>New password</span></div>`),
    `<h1>新しいパスワードの入力</h1>${form(user + secret, `<button>次へ</button>`)}`,
    `<h1>新しいパスワードの入力</h1>${signIn}`,
    form(user + secret, `<button>登録してログイン</button>`),
    form(user + secret, `<button>退会する</button>`),
    form(user + secret, `<button>注文を確定する</button>`),
    form(user + secret, `<div role="button" tabindex="0">Sign up</div>`),
    form(
      `<p>E-Mail-Adresse</p>${user}<p>Passwort wählen</p>${secret}`,
      `<button>Konto erstellen</button>`,
    ),
  ])("is not found in %s", (html) => {
    const [, password] = targets(signIn);
    page(html);
    expect(findTargets(document, password)).toEqual([]);
    expect(targetState(document, password, "writable")).toBe("missing");
  });

  // The review's forms whose acting button a "Show" or "Continue with …" stood for.
  it.each([
    [`<button>Show</button><button type="button">`, `</button>`],
    [`<button>Continue with Google</button><div role="button" tabindex="0">`, `</div>`],
    [`<button>Show</button><a href="javascript:void(0)">`, `</a>`],
    [`<button>Show</button></form><button form="f">`, `</button>`],
  ])("is told by the button that acts beside %s", (before, after) => {
    const [, password] = targets(form(user + secret, `${before}Log in${after}`));
    for (const acts of ["Create account", "Close my account", "<svg></svg>"]) {
      page(form(user + secret, before + acts + after));
      expect(findTargets(document, password), acts).toEqual([]);
    }
  });

  it("is told by the field's text where the button says little", () => {
    const next = `<button>次へ</button>`;
    const [account, password] = targets(form(`<div>${user}</div><div>${secret}</div>`, next));
    for (const label of ["新しいパスワード", "New password:", "取引パスワード"]) {
      page(form(`<div>${user}</div><div>${label}${secret}</div>`, next));
      expect(findTargets(document, password), label).toEqual([]);
      page(form(`<div>${label}${user}</div><div>${secret}</div>`, next));
      expect(findTargets(document, account), label).toEqual([]);
    }
  });

  // The sign-in pages a word list refused in review.
  it.each([
    form(`<p>New customer? <a href="/join">Register</a></p><p>${user}</p><p>${secret}</p>`),
    form(`<p>お名前ID</p><p>${user}</p><p>パスワード</p><p>${secret}</p>`),
    `<h1>新規会員登録で500ポイント</h1>${form(user + secret)}`,
    `<h2>Create an account and save</h2>${form(user + secret, `<button>Next</button>`)}`,
  ])("is not needed for the same sign-in page again: %s", (html) => {
    const found = targets(html);
    page(html);
    expect(found.map((target) => findTargets(document, target))).toEqual([
      [field("u")],
      [field("p")],
    ]);
  });
});

describe("whether the form is still there", () => {
  const states = (...checks: Parameters<typeof targetState>[2][]) => {
    const button = "ログイン";
    return checks.map((require) =>
      (["account", "password"] as const).map((value) =>
        targetState(document, { by: "password-form-field", value, button }, require),
      ),
    );
  };
  const both = (state: string) => [state, state];

  it("takes one that shows an error or renamed its button after the submit", () => {
    page(form(`<div>${user}</div><div>Wrong password ${secret}</div>`, `<button>送信中…</button>`));
    expect(states("writable", "described-writable")).toEqual([both("missing"), both("missing")]);
    expect(states("shown-input", "input", "shown")).toEqual([
      both("unique"),
      both("unique"),
      both("unique"),
    ]);
  });

  it("takes one whose password a toggle shows as text", () => {
    page(form(user + secret));
    expect(learn("p")).toBeDefined();
    (field("p") as HTMLInputElement).type = "text";
    expect(states("writable")).toEqual([both("missing")]);
    expect(states("shown-input", "input", "input-unless-closed-dialog")).toEqual([
      both("unique"),
      both("unique"),
      both("unique"),
    ]);
    // A form that shows no password input was none of a sign-in's.
    page(form(`${user}<input id="p">`));
    expect(states("shown-input", "input")).toEqual([both("missing"), both("missing")]);
  });

  it("takes a hidden one where a hidden input counts, one copy or several", () => {
    const copy = `<form hidden>${user}${secret}</form>`;
    page(copy);
    expect(states("shown-input", "input", "input-unless-modal")).toEqual([
      both("missing"),
      both("unique"),
      both("unique"),
    ]);
    page(copy + copy);
    expect(states("input")).toEqual([both("ambiguous")]);
    page(`<dialog>${copy}</dialog>`);
    expect(states("input-unless-closed-dialog")).toEqual([both("unusable")]);
    // Nor one for a new password or a code.
    page(`<form><input><input type="password" autocomplete="new-password"></form>
      <input type="password" autocomplete="one-time-code">`);
    expect(states("shown-input", "input")).toEqual([both("missing"), both("missing")]);
  });
});
