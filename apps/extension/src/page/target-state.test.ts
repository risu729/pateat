import { afterEach, describe, expect, it } from "vitest";
import type { TargetRequirement } from "../login/wire";
import { clickable, pressable, targetCheck, targetState } from "./target-state";

// Runs in Chromium (vitest browser mode) so layout and computed styles decide what shows.
const page = (html: string) => {
  document.body.innerHTML = html;
};
afterEach(() => {
  document.body.innerHTML = "";
});
const password = { by: "id", value: "pw" } as const;
const signIn = { by: "id", value: "sign-in" } as const;

describe("targetState", () => {
  // An identifier-first form that swaps in its password view in the same document, as
  // Microsoft Entra's (2026-10-17): its email view keeps an off-screen, transparent password
  // input hidden from assistive technology for the browser to fill.
  const emailView = `<form id="email-view">
      <input id="email" type="email" aria-label="Email">
      <input id="pw" type="password" aria-hidden="true" tabindex="-1"
        style="position:absolute;left:-10000px;opacity:0">
      <button id="next" type="submit">Next</button>
      <button id="sign-in" type="button" aria-hidden="true">Sign in</button>
    </form>`;

  it("counts an input kept for the browser as usable, but not as described", () => {
    page(emailView);
    // The step's own wait takes it, so an advance measured with it never confirms.
    expect(targetState(document, password, "writable")).toBe("unique");
    expect(targetState(document, password, "described-writable")).toBe("unusable");
    expect(targetState(document, signIn, "clickable")).toBe("unique");
    expect(targetState(document, signIn, "described-clickable")).toBe("unusable");
    expect(targetState(document, password, "present")).toBe("unique");
  });

  it("counts the password view's input as described while it fades and slides in", () => {
    page(emailView);
    document.getElementById("email-view")!.remove();
    document.body.insertAdjacentHTML(
      "beforeend",
      `<form id="password-view" style="opacity:0">
        <input id="pw" type="password" aria-label="Password">
        <button id="sign-in" type="submit">Sign in</button>
      </form>`,
    );
    const view = document.getElementById("password-view")!;
    view
      .animate(
        [
          { opacity: 0, transform: "translateX(100%)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 5000, fill: "forwards" },
      )
      .pause();
    expect(getComputedStyle(view).opacity).toBe("0");
    expect(targetState(document, password, "described-writable")).toBe("unique");
    expect(targetState(document, signIn, "described-clickable")).toBe("unique");
  });

  it("refuses a disabled, transparent or tiny input as described", () => {
    for (const style of ["opacity:0", "width:1px;height:1px;padding:0;border:0"]) {
      page(`<input id="pw" type="password" style="${style}">`);
      expect(targetState(document, password, "writable"), style).toBe("unique");
      expect(targetState(document, password, "described-writable"), style).toBe("unusable");
    }
    page(`<input id="pw" type="password" disabled>`);
    expect(targetState(document, password, "described-writable")).toBe("unusable");
    page(`<input id="pw" type="password"><input id="pw" type="password">`);
    expect(targetState(document, password, "described-writable")).toBe("ambiguous");
  });

  // For the log (ADR 0019): why an advance on its next step's own path was not confirmed.
  it("takes no button the page says is disabled or at work as idle", () => {
    for (const [html, state] of [
      ["<button id='sign-in'>Log in</button>", "unique"],
      ["<button id='sign-in' aria-busy='false'>Log in</button>", "unique"],
      ["<button id='sign-in' disabled>Log in</button>", "unusable"],
      ["<button id='sign-in' aria-disabled='true'>Log in</button>", "unusable"],
      ["<button id='sign-in' aria-busy='true'>Log in</button>", "unusable"],
      ["<form aria-busy='true'><button id='sign-in'>Log in</button></form>", "unusable"],
    ] as const) {
      page(html);
      expect(targetState(document, signIn, "idle-button"), html).toBe(state);
    }
  });

  it("counts an inert control, or one inside an inert element, as not clickable (#853)", () => {
    page(`<a href="javascript:void(0)" id="sign-in" inert>Log in</a>`);
    expect(targetState(document, signIn, "clickable")).toBe("unusable");
    expect(targetCheck(document, signIn, "clickable")).toBe("not-clickable");
    // The page lifts it once the fields are filled.
    document.getElementById("sign-in")!.removeAttribute("inert");
    expect(targetState(document, signIn, "clickable")).toBe("unique");
    page(`<div inert><button id="sign-in">Log in</button></div>`);
    expect(targetState(document, signIn, "clickable")).toBe("unusable");
  });

  it("counts a shown single-choice select as settable, as a split date's part (ADR 0061)", () => {
    const at = { by: "id", value: "s" } as const;
    page(`<select id="s"><option>1</option></select>`);
    expect(targetState(document, at, "settable")).toBe("unique");
    // A select is never writable, as a password or code goes only into an input.
    expect(targetState(document, at, "writable")).toBe("unusable");
    for (const html of [
      `<select id="s" multiple><option>1</option></select>`,
      `<select id="s" disabled><option>1</option></select>`,
      `<fieldset disabled><select id="s"><option>1</option></select></fieldset>`,
      `<select id="s" style="display:none"><option>1</option></select>`,
    ]) {
      page(html);
      expect(targetState(document, at, "settable"), html).toBe("unusable");
      expect(targetCheck(document, at, "settable"), html).not.toBe("ok");
    }
    // An input is settable when it is writable.
    page(`<input id="s" type="tel" maxlength="4">`);
    expect(targetState(document, at, "settable")).toBe("unique");
    page(`<input id="s" type="tel" readonly>`);
    expect(targetCheck(document, at, "settable")).toBe("not-writable");
  });

  it("never takes a code input for a sign-in field, as the identifier's locator finding it (issue #1413)", () => {
    // JetBrains Account swaps its two-factor view in, in place: the code input carries the
    // `data-test` the email input had, so the identifier's locator now finds it alone.
    const field = { by: "data-test", value: "input__inner" } as const;
    page(`<form><input id="code" name="code" autocomplete="one-time-code" inputmode="numeric"
      data-test="input__inner"><button data-test="button">Log in</button></form>`);
    expect(targetState(document, field, "input")).toBe("unusable");
    expect(targetState(document, field, "shown-input")).toBe("unusable");
    expect(targetState(document, field, "writable")).toBe("unique");
    page(`<form><input id="email" autocomplete="username" data-test="input__inner"></form>`);
    expect(targetState(document, field, "input")).toBe("unique");
    expect(targetState(document, field, "shown-input")).toBe("unique");
  });

  it("takes no input that names itself a code's for a sign-in field, as on Visit Japan Web", () => {
    // ADR 0029 amendment of 2026-12-25: the code's input has the ID of the email input.
    const field = { by: "id", value: "textbox01" } as const;
    page(`<form><input type="text" id="textbox01" inputmode="numeric" placeholder="認証コード">
      <input type="submit" value="認証"></form>`);
    expect(targetState(document, field, "input")).toBe("unusable");
    expect(targetState(document, field, "shown-input")).toBe("unusable");
    expect(targetState(document, field, "writable")).toBe("unique");
    for (const input of [
      `<label for="textbox01">メールアドレス</label><input type="email" id="textbox01">`,
      `<label>認証コードを受け取るメールアドレス<input type="text" id="textbox01"></label>`,
      `<label>Email for your verification code<input type="text" id="textbox01"></label>`,
      `<label>Password or one-time code<input type="password" id="textbox01"></label>`,
      `<label>One-time code<input type="text" autocomplete="username" id="textbox01"></label>`,
      // A text that only stands near it says nothing.
      `<p>認証コード</p><input type="text" id="textbox01">`,
    ]) {
      page(`<form>${input}<button>Log in</button></form>`);
      expect(targetState(document, field, "shown-input"), input).toBe("unique");
    }
  });

  describe("a sign-in input hidden while another modal dialog shows (#1674)", () => {
    // ANA (2026-12-09): the page closes its sign-in dialog, whose inputs stay in it, and
    // opens a modal dialog that asks to confirm the sign-in (ADR 0029 amendment of
    // 2026-12-09).
    const field = { by: "id", value: "member" } as const;
    const signInDialog = (open: boolean) => `<div role="dialog"
        ${open ? 'aria-modal="true"' : 'aria-hidden="true" style="display:none"'}>
        <form><input id="member" autocomplete="username"></form>
      </div>`;
    const confirmDialog = `<div role="dialog" aria-modal="true">
        <h3>Before you sign in</h3><button>Cancel</button><button>Log in</button>
      </div>`;

    it("does not count it behind an open modal that does not hold it", () => {
      page(signInDialog(false) + confirmDialog);
      expect(targetState(document, field, "input")).toBe("unique");
      expect(targetState(document, field, "input-unless-modal")).toBe("unusable");
    });

    it("counts it, hidden, without such a modal", () => {
      page(signInDialog(false));
      expect(targetState(document, field, "input-unless-modal")).toBe("unique");
      // A modal that is not shown is not open.
      page(
        signInDialog(false) +
          confirmDialog.replace('aria-modal="true"', 'aria-modal="true" hidden'),
      );
      expect(targetState(document, field, "input-unless-modal")).toBe("unique");
    });

    it("counts it when the open modal holds it, or when it shows", () => {
      page(`<div role="dialog" aria-modal="true">
          <form><input id="member" autocomplete="username" style="display:none"></form>
        </div>`);
      expect(targetState(document, field, "input-unless-modal")).toBe("unique");
      page(`<form><input id="member" autocomplete="username"></form>${confirmDialog}`);
      expect(targetState(document, field, "input-unless-modal")).toBe("unique");
    });

    it("does not count it behind a dialog opened with showModal()", () => {
      page(`${signInDialog(false)}<dialog id="confirm"><button>Log in</button></dialog>`);
      (document.getElementById("confirm") as HTMLDialogElement).showModal();
      expect(targetState(document, field, "input-unless-modal")).toBe("unusable");
      (document.getElementById("confirm") as HTMLDialogElement).close();
      expect(targetState(document, field, "input-unless-modal")).toBe("unique");
    });

    it("counts a form hidden outside a dialog while a page-wide modal is open", () => {
      // A consent dialog open since before the submit, and a form the page hid after a
      // failure: still the sign-in page.
      page(`<form style="display:none"><input id="member" autocomplete="username"></form>
        <div role="dialog" aria-modal="true"><p>Cookies</p><button>Accept</button></div>`);
      expect(targetState(document, field, "input-unless-modal")).toBe("unique");
      // A dialog that shows and is not marked non-modal is open, not closed.
      page(`<div role="dialog"><form><input id="member" autocomplete="username"
        style="display:none"></form></div>${confirmDialog}`);
      expect(targetState(document, field, "input-unless-modal")).toBe("unique");
      // One marked `aria-modal="false"` is closed, as ANA's script marks it.
      page(`<div role="dialog" aria-modal="false"><form><input id="member"
        autocomplete="username" style="display:none"></form></div>${confirmDialog}`);
      expect(targetState(document, field, "input-unless-modal")).toBe("unusable");
    });

    describe("for a watched login, in any closed dialog (ADR 0029 amendment of 2026-12-10)", () => {
      it("does not count it in a closed dialog, with or without another modal open", () => {
        page(signInDialog(false));
        expect(targetState(document, field, "input")).toBe("unique");
        expect(targetState(document, field, "input-unless-modal")).toBe("unique");
        expect(targetState(document, field, "input-unless-closed-dialog")).toBe("unusable");
        page(signInDialog(false) + confirmDialog);
        expect(targetState(document, field, "input-unless-closed-dialog")).toBe("unusable");
        // A dialog that shows but is marked non-modal is closed, as ANA's script marks it.
        page(`<div role="dialog" aria-modal="false"><form><input id="member"
          autocomplete="username" style="display:none"></form></div>`);
        expect(targetState(document, field, "input-unless-closed-dialog")).toBe("unusable");
        page(`<dialog><form><input id="member" autocomplete="username"></form></dialog>`);
        expect(targetState(document, field, "input-unless-closed-dialog")).toBe("unusable");
      });

      it("counts it hidden outside a dialog, hidden in an open dialog, or shown", () => {
        // A form a failure page hides, with or without a modal open.
        page(`<form style="display:none"><input id="member" autocomplete="username"></form>`);
        expect(targetState(document, field, "input-unless-closed-dialog")).toBe("unique");
        page(`<form style="display:none"><input id="member" autocomplete="username"></form>
          ${confirmDialog}`);
        expect(targetState(document, field, "input-unless-closed-dialog")).toBe("unique");
        page(`<div role="dialog"><form><input id="member" autocomplete="username"
          style="display:none"></form></div>`);
        expect(targetState(document, field, "input-unless-closed-dialog")).toBe("unique");
        page(signInDialog(true));
        expect(targetState(document, field, "input-unless-closed-dialog")).toBe("unique");
        // A code input is never a sign-in field.
        page(`<div role="dialog"><input id="member" autocomplete="one-time-code"></div>`);
        expect(targetState(document, field, "input-unless-closed-dialog")).toBe("unusable");
      });
    });

    describe("in the flat tree", () => {
      const host = (tag: string, shadow: string, light: string) => {
        const element = document.createElement(tag);
        element.attachShadow({ mode: "open" }).innerHTML = shadow;
        element.innerHTML = light;
        document.body.append(element);
      };

      it("finds a closed dialog a slotted form sits in", () => {
        page(confirmDialog);
        host(
          "sign-in-dialog",
          `<div role="dialog" aria-hidden="true" style="display:none"><slot></slot></div>`,
          `<form><input id="member" autocomplete="username"></form>`,
        );
        expect(targetState(document, field, "input-unless-modal")).toBe("unusable");
      });

      it("counts a form an open modal holds through its slot", () => {
        // The modal's dialog is in its shadow root; the closed dialog with the form is
        // slotted into it.
        page("");
        host(
          "confirm-dialog",
          `<div role="dialog" aria-modal="true"><slot></slot></div>`,
          `<div role="dialog" style="display:none"><form><input id="member"
            autocomplete="username"></form></div>`,
        );
        expect(targetState(document, field, "input-unless-modal")).toBe("unique");
      });
    });
  });

  it("names the check that decided each state, as codes", () => {
    const check = (html: string, require: TargetRequirement = "described-writable") => {
      page(html);
      return targetCheck(document, password, require);
    };
    expect(check(`<input id="pw" type="password">`)).toBe("ok");
    expect(check(`<input id="other" type="password">`)).toBe("missing");
    expect(check(`<input id="pw" type="password"><input id="pw" type="password">`)).toBe(
      "matches-2",
    );
    expect(check(`<input id="pw"><input id="pw"><input id="pw">`.repeat(4))).toBe("matches-9");
    // Not seen at all is told apart from shown but taking no input.
    expect(check(`<div hidden><input id="pw" type="password"></div>`)).toBe("hidden-attr");
    expect(check(`<input id="pw" type="password" hidden>`, "writable")).toBe("hidden-attr");
    expect(check(`<div style="display:none"><input id="pw" type="password"></div>`)).toBe(
      "not-rendered",
    );
    expect(check(`<input id="pw" type="password" style="visibility:hidden">`)).toBe("not-rendered");
    expect(
      check(`<button id="pw" type="button" style="display:none">Next</button>`, "clickable"),
    ).toBe("not-rendered");
    expect(check(`<input id="pw" type="password" disabled>`)).toBe("not-writable");
    expect(check(`<input id="pw" type="password" readonly>`)).toBe("not-writable");
    expect(
      check(`<button id="pw" type="button" disabled>Next</button>`, "described-clickable"),
    ).toBe("not-clickable");
    expect(check(`<div aria-hidden="true"><input id="pw" type="password"></div>`)).toBe(
      "hidden-attr",
    );
    expect(check(`<div inert><input id="pw" type="password"></div>`)).toBe("hidden-attr");
    expect(check(`<div style="opacity:0"><input id="pw" type="password"></div>`)).toBe(
      "transparent",
    );
    expect(
      check(`<input id="pw" type="password" style="width:1px;height:1px;padding:0;border:0">`),
    ).toBe("tiny");
    expect(check(`<input id="pw" type="password" style="position:absolute;left:-10000px">`)).toBe(
      "off-start",
    );
    expect(
      check(`<div style="width:0;height:0;overflow:hidden"><input id="pw" type="password"></div>`),
    ).toBe("clipped");
    // The input the email view keeps for the browser: hidden from assistive technology first.
    page(emailView);
    expect(targetCheck(document, password, "described-writable")).toBe("hidden-attr");
    expect(targetCheck(document, password, "present")).toBe("ok");
  });

  // A page that asks how to confirm the sign-in with a second factor (ADR 0081): the button
  // is pressed only while its text names an authenticator app's code.
  describe("a button that goes on to an authenticator app's code", () => {
    const choose = { by: "id", value: "choose" } as const;

    it("takes a shown button or script button whose text names it, enabled or not", () => {
      for (const html of [
        `<button id="choose" type="button">Authenticator app</button>`,
        `<div id="choose" role="button"><div>Authenticator app</div><div>Use code from authenticator</div></div>`,
        `<button id="choose" type="button" disabled>認証アプリを使用</button>`,
      ]) {
        page(html);
        expect(targetState(document, choose, "authenticator-choice"), html).toBe("unique");
      }
    });

    it("refuses another way, hidden words, a name that says otherwise and no button", () => {
      for (const html of [
        `<button id="choose" type="button">Text me a code</button>`,
        `<button id="choose" type="button">Use backup code</button>`,
        `<button id="choose" type="button">Approve a request on my authenticator app</button>`,
        `<button id="choose" type="button">Authenticator app<span hidden>Text me</span></button>`,
        `<button id="choose" type="button" aria-label="Text me a code">Authenticator app</button>`,
        `<button id="choose" type="button" hidden>Authenticator app</button>`,
        `<span id="choose">Authenticator app</span>`,
        `<a id="choose" href="/mfa/app">Authenticator app</a>`,
        `<label><input id="choose" type="radio" name="m">Authenticator app</label>`,
      ]) {
        page(html);
        expect(targetState(document, choose, "authenticator-choice"), html).toBe("unusable");
      }
    });
  });

  // A recipe's passkey button on a page that may show other steps (ADR 0036 amendment of
  // 2026-12-25), as JAL's number, password and code pages, which share one path.
  describe("a passkey button of the recipe", () => {
    const login = { by: "text", value: "ログイン" } as const;
    const choose = { by: "id", value: "choose" } as const;

    it("takes a bare step button only on a page without a field", () => {
      const heading = "<h1>パスキーで会員ログイン</h1>";
      for (const beside of [
        `<input type="hidden" name="t">`,
        `<input type="search" name="q">`,
        // JAL's passkey page names the account so.
        `<input name="number" value="123456789" readonly>`,
      ]) {
        page(`${heading}${beside}<button type="submit">ログイン</button>`);
        expect(targetState(document, login, "passkey-button"), beside).toBe("unique");
      }
      for (const field of [
        `<input name="number">`,
        `<input type="password">`,
        `<input type="password" disabled>`,
        `<input type="password" readonly>`,
        `<input type="password" value="synthetic" readonly>`,
        `<input name="number" readonly>`,
        `<textarea></textarea>`,
      ]) {
        page(`${heading}${field}<button type="submit">ログイン</button>`);
        expect(targetState(document, login, "passkey-button"), field).toBe("unusable");
      }
    });

    it("takes another button beside a field, and a step button that names a passkey", () => {
      const field = `<input type="password">`;
      for (const html of [
        `<button id="choose" type="button">パスキーでサインイン</button>`,
        `<button id="choose" type="button">Sicherheitsschlüssel verwenden</button>`,
        `<button id="choose" type="button" aria-label="Continue with a passkey">Continue</button>`,
      ]) {
        page(field + html);
        expect(targetState(document, choose, "passkey-button"), html).toBe("unique");
      }
      page(`${field}<button id="btnPasskey" type="button">Sign in</button>`);
      expect(targetState(document, { by: "id", value: "btnPasskey" }, "passkey-button")).toBe(
        "unique",
      );
    });

    it("refuses one that does not show", () => {
      page(`<button id="choose" type="button" hidden>Use a passkey</button>`);
      expect(targetState(document, choose, "passkey-button")).toBe("unusable");
    });
  });

  // A page that asks how to confirm the sign-in (ADR 0048): the button is pressed only
  // while its rendered text names the password choice.
  describe("a button that goes on to the password", () => {
    const choose = { by: "id", value: "choose" } as const;

    it("takes a shown button whose text names the password, enabled or not", () => {
      for (const html of [
        `<button id="choose" type="button">Password</button>`,
        `<button id="choose" type="button" disabled><span>Use your</span> password</button>`,
        `<div id="choose" role="button">パスワードでログイン</div>`,
        `<input id="choose" type="button" value="Sign in with password">`,
      ]) {
        page(html);
        expect(targetState(document, choose, "password-choice"), html).toBe("unique");
      }
    });

    it("refuses another way, a hidden button and an element that is no button", () => {
      for (const html of [
        `<button id="choose" type="button">Mobile</button>`,
        `<button id="choose" type="button">Forgot password?</button>`,
        `<button id="choose" type="button">ワンタイムパスワード</button>`,
        `<button id="choose" type="button" hidden>Password</button>`,
        `<span id="choose">Password</span>`,
        `<a id="choose" href="/password">Password</a>`,
      ]) {
        page(html);
        expect(targetState(document, choose, "password-choice"), html).toBe("unusable");
      }
      // The page shows the button's text, whatever its locator says.
      page(`<button id="choose" type="button" aria-label="Password">Text me a code</button>`);
      expect(targetState(document, choose, "password-choice")).toBe("unusable");
    });

    // ADR 0048 amendment of 2026-10-19: controls that show the same neutral text.
    describe("named by its accessible name", () => {
      const named = { by: "accessible-name", value: "Select Password." } as const;
      const phone = { by: "accessible-name", value: "Select Phone" } as const;
      const choice = (control: string) =>
        page(`<form>${control}<a href="#" aria-label="Select Phone">Select</a></form>`);

      it("takes a neutral text whose name names the password, a fragment link too", () => {
        for (const html of [
          `<a href="#" aria-label="Select Password.">Select</a>`,
          `<button type="button" aria-label="Select Password.">Select</button>`,
          `<div role="button" aria-label="Select Password.">Choose</div>`,
          `<a href="#" aria-label="Select Password."><svg width="20" height="20"></svg></a>`,
        ]) {
          choice(html);
          expect(targetState(document, named, "password-choice"), html).toBe("unique");
          expect(targetState(document, named, "clickable"), html).toBe("unique");
          expect(targetState(document, phone, "password-choice"), html).toBe("unusable");
        }
      });

      it("refuses a visible text with a refused word, and a name that names another way", () => {
        for (const html of [
          `<button type="button" aria-label="Select Password.">Send code</button>`,
          `<a href="#" aria-label="Select Password.">Use mobile</a>`,
        ]) {
          choice(html);
          expect(targetState(document, named, "password-choice"), html).toBe("unusable");
        }
        // A text that names the password is not enough when the name names another way.
        page(`<button id="choose" type="button" aria-label="Select Phone">Password</button>`);
        expect(targetState(document, choose, "password-choice")).toBe("unusable");
      });

      it("reads hidden text and refuses a text too long to read in full", () => {
        for (const html of [
          `<a href="#" aria-label="Select Password."><span aria-hidden="true">Send code</span></a>`,
          `<button type="button" aria-label="Select Password.">Select<span hidden>Sign out</span></button>`,
          `<a href="#" aria-label="Select Password.">Send a code to your phone${" now".repeat(40)}</a>`,
          `<a href="#" aria-label="Select Password.">${"Select ".repeat(80)}</a>`,
        ]) {
          choice(html);
          expect(targetState(document, named, "clickable"), html).toBe("unique");
          expect(targetState(document, named, "password-choice"), html).toBe("unusable");
        }
        // A neutral text longer than a button's text still counts when it is read in full.
        choice(`<a href="#" aria-label="Select Password.">${"Select ".repeat(30)}</a>`);
        expect(targetState(document, named, "password-choice")).toBe("unique");
      });

      it("counts a fragment link as clickable only through its accessible name", () => {
        page(`<a id="choose" href="#" aria-label="Select Password.">Select</a>`);
        expect(targetState(document, named, "clickable")).toBe("unique");
        expect(targetState(document, named, "described-clickable")).toBe("unique");
        expect(targetState(document, choose, "clickable")).toBe("unusable");
        expect(targetState(document, choose, "password-choice")).toBe("unusable");
        // A link that opens elsewhere is no control at all.
        page(`<a href="#" target="_blank" aria-label="Select Password.">Select</a>`);
        expect(targetState(document, named, "password-choice")).toBe("missing");
        page(`<a href="#" aria-label="Select Password." aria-disabled="true">Select</a>`);
        expect(targetState(document, named, "clickable")).toBe("unusable");
      });
    });
  });

  // A click layer named by the text laid over it (ADR 0090), in a reduced copy of UNSW
  // Endeavour's sign-in dialog: pressed only while it shows the step's text.
  describe("a click layer", () => {
    const layer = { by: "id", value: "274:areaElement" } as const;
    const dialog = (text = "log on") =>
      page(`<div id="dialog" tabindex="-1" style="position:absolute;left:0;top:0;width:500px;height:234px">
        <div tabindex="-1"><input id="232:credentialElement" autocomplete="username"></div>
        <div tabindex="-1"><input id="240:credentialElement" type="password" autocomplete="current-password"></div>
        <div id="214:spaceElement" tabindex="-1" style="position:absolute;left:165px;top:185px;width:99px;height:20px">
          <div id="274" tabindex="-1" style="position:absolute;inset:0;z-index:1;pointer-events:none"><div id="274:areaElement" tabindex="-1" style="position:absolute;inset:0;cursor:pointer;pointer-events:auto"></div></div>
          <div id="284" tabindex="-1" style="position:absolute;inset:0;z-index:6;pointer-events:none"><div tabindex="-1" style="position:absolute;left:2px;top:2px">${text}</div></div>
        </div>
      </div>`);
    const element = () => document.getElementById("274:areaElement") ?? undefined;
    const press = (shows: string | undefined) => pressable(element(), { fragment: false, shows });

    it("is pressed only by a step that names the text it shows", () => {
      dialog();
      expect(press("log on")).toBe(true);
      expect(press("exit")).toBe(false);
      expect(press("log")).toBe(false);
      expect(press(undefined)).toBe(false);
      // The page drew another control's text over it since the recipe was made.
      dialog("exit");
      expect(press("log on")).toBe(false);
      expect(press("exit")).toBe(true);
    });

    it("is pressed outside the viewport and under a cover, with no hit test", () => {
      dialog();
      document.getElementById("dialog")!.style.top = "-1000px";
      expect(press("log on")).toBe(true);
      dialog();
      document.body.insertAdjacentHTML(
        "beforeend",
        `<div style="position:fixed;inset:0;z-index:99"></div>`,
      );
      expect(press("log on")).toBe(true);
    });

    it("counts as clickable, as readiness reads it", () => {
      dialog();
      expect(clickable(element())).toBe(true);
      expect(targetState(document, layer, "clickable")).toBe("unique");
      expect(targetCheck(document, layer, "clickable")).toBe("ok");
      element()!.setAttribute("aria-disabled", "true");
      expect(clickable(element())).toBe(false);
      expect(press("log on")).toBe(false);
    });

    it("leaves a native button to a step without `shows`", () => {
      page(`<button id="sign-in" type="button">log on</button>`);
      const button = document.getElementById("sign-in")!;
      expect(pressable(button, { fragment: false, shows: undefined })).toBe(true);
      expect(pressable(button, { fragment: false, shows: "log on" })).toBe(false);
      page(`<div id="sign-in" role="button" tabindex="0">log on</div>`);
      const script = document.getElementById("sign-in")!;
      expect(pressable(script, { fragment: false, shows: undefined })).toBe(true);
      expect(pressable(script, { fragment: false, shows: "log on" })).toBe(false);
      expect(pressable(undefined, { fragment: false, shows: undefined })).toBe(false);
    });
  });
});

// Vercel's "Verify Your Identity" (#2292), read in the owner's Chrome on 2026-12-25: one input
// under six drawn boxes, which took the mailed code on the page before.
describe("one input that takes a mailed code, then an authenticator app's", () => {
  const field = { by: "name", value: "digits" } as const;
  const codePage = (heading: string, text: string, label: string) => `<main>
      <h1>${heading}</h1>
      <div><div><div>${text}</div></div></div>
      <form><div style="position:relative;width:300px;height:40px">
        <div><div></div><div></div><div></div></div><div><div></div><div></div><div></div></div>
        <input autocomplete="one-time-code" aria-label="${label}" aria-invalid="false"
          data-input-otp="true" inputmode="numeric" maxlength="6" name="digits" value=""
          style="position:absolute;inset:0;width:calc(100% + 52px);clip-path:inset(0 52px 0 0);color:transparent">
      </div><button type="submit">Verify Code</button></form>
      <button type="button">Use Passkey</button><button type="button">Use another method</button>
    </main>`;

  it("reads the app's page as the app's alone", () => {
    page(
      codePage(
        "Verify Your Identity",
        "Enter the 6-digit code from your authenticator app. It changes every 30 seconds.",
        "Enter the 6-digit code from your authenticator app",
      ),
    );
    expect(targetState(document, field, "watched-totp-code")).toBe("unique");
    expect(targetState(document, field, "next-app-code")).toBe("unique");
    expect(targetState(document, field, "totp-code")).toBe("unique");
    expect(targetState(document, field, "sent-code")).toBe("unusable");
  });

  it.each([
    ["beside the input", "Incorrect code. You can also enter a code from your authenticator app."],
    ...[
      `<div role="alert">コードが正しくありません</div>`,
      `<p role="status">That is not a valid code.</p>`,
      `<p aria-live="polite">We couldn't verify the code.</p>`,
      `<output>Too many attempts.</output>`,
      `<div><svg width="8" height="8"></svg>Incorrect code</div>`,
      `<label for="other">認証できませんでした</label>`,
      `<p>We couldn\u2019t verify the code.</p>`,
      `<p>The code doesn\u2019t match.</p>`,
      `<p>Please try\n   again.</p>`,
      `<p>正しく<br>ありません</p>`,
      `<p>Please enter a valid code.</p>`,
      `<p>2 attempts remaining</p>`,
      `<p>コードが違っています</p>`,
      `<p>有効なコードを入力してください</p>`,
      `<p>${"long ".repeat(5_000)}</p>`,
    ].map((more) => [`in ${more}`, "Enter a code from your authenticator app.", more]),
  ])(
    "does not take the mail's page for the app's when it refuses the code %s",
    (_, text, more = "") => {
      page(codePage("Verification", text!, "Enter the 6-digit code") + more);
      expect(targetState(document, field, "watched-totp-code")).toBe("unique");
      expect(targetState(document, field, "next-app-code")).toBe("unusable");
    },
  );

  it("takes any empty input as the next page's unless the page refused or sent a code", () => {
    const shows = (text: string) => page(codePage("Verification", text, "Enter the 6-digit code"));
    shows("Enter a code from your authenticator app.");
    expect(targetCheck(document, field, "next-code")).toBe("ok");
    shows("Enter your two-factor code.");
    expect(targetCheck(document, field, "next-code")).toBe("ok");
    document.querySelector("input")!.value = "1";
    expect(targetCheck(document, field, "next-code")).toBe("code-typed");
    shows("We sent a 6-digit code to person@example.com. Enter it below.");
    expect(targetCheck(document, field, "next-code")).toBe("code-sent");
    shows("Enter the code. Don\u2019t ask again on this device. Unable to use your app?");
    expect(targetCheck(document, field, "next-code")).toBe("ok");
    shows("コードを入力してください。アプリを使用できない場合はこちら");
    expect(targetCheck(document, field, "next-code")).toBe("ok");
    shows("Don't ask again on this device. Try again.");
    expect(targetCheck(document, field, "next-code")).toBe("code-refused");
    for (const refusal of [
      "Don't ask for a code on this device</p><p>Verify</p><p>Incorrect code, try again",
      "Don't ask for a code on this device</p><p>Please try again",
      "Unable to use this authenticator app code",
    ]) {
      shows(refusal);
      expect(targetCheck(document, field, "next-code")).toBe("code-refused");
    }
    shows("Incorrect code. We sent a 6-digit code to person@example.com.");
    expect(targetCheck(document, field, "next-code")).toBe("code-refused");
    document.querySelector("input")!.disabled = true;
    expect(targetCheck(document, field, "next-code")).toBe("not-writable");
  });

  it("nor when a message beside its open dialog refuses the code", () => {
    page(
      `<div role="dialog" aria-modal="true">${codePage("Verification", "Enter a code from your authenticator app.", "Enter the code")}</div><ol aria-hidden="true"><li>Incorrect code</li></ol>`,
    );
    expect(targetState(document, field, "watched-totp-code")).toBe("unique");
    expect(targetCheck(document, field, "next-app-code")).toBe("code-refused");
  });

  it("nor when its script refuses the input's value", () => {
    page(codePage("Verification", "Enter a code from your authenticator app.", "Enter the code"));
    document.querySelector("input")!.setCustomValidity("x");
    expect(targetCheck(document, field, "next-app-code")).toBe("code-refused");
  });

  it("nor when it marks the input invalid", () => {
    page(codePage("Verification", "Enter a code from your authenticator app.", "Enter the code"));
    document.querySelector("input")!.setAttribute("aria-invalid", "true");
    expect(targetState(document, field, "next-app-code")).toBe("unusable");
  });

  it("reads the mailed code's page as the mail's alone", () => {
    page(
      codePage(
        "Verification",
        "We sent a 6-digit code to person@example.com. Enter it below.",
        "Enter the 6-digit code",
      ),
    );
    expect(targetState(document, field, "watched-totp-code")).toBe("unusable");
    expect(targetState(document, field, "sent-code")).toBe("unique");
  });
});
