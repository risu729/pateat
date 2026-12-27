import { afterEach, describe, expect, it } from "vitest";
import {
  pageSigns,
  passedCaptcha,
  showsMaskedNumber,
  showsOnlyOwnCode,
  submittedPage,
} from "./sign-in-state";

afterEach(() => {
  document.body.innerHTML = "";
});

const none = { password: false, code: false, captcha: false, invalid: false, alert: false };

describe("showsOnlyOwnCode", () => {
  it("tells the login's own numeric input from an input for a code", () => {
    document.body.innerHTML = '<input id="account" inputmode="numeric" maxlength="8">';
    const account = document.querySelector("#account")!;
    expect(pageSigns(document).code).toBe(true);
    expect(showsOnlyOwnCode(document, [account])).toBe(true);
    expect(showsOnlyOwnCode(document, [])).toBe(false);
    document.body.insertAdjacentHTML("beforeend", '<input autocomplete="one-time-code">');
    expect(showsOnlyOwnCode(document, [account])).toBe(false);
    document.body.innerHTML = '<input id="account">';
    expect(showsOnlyOwnCode(document, [document.querySelector("#account")!])).toBe(false);
  });
});

describe("the next code (`nextCode`)", () => {
  const sign = (html: string) => {
    document.body.innerHTML = html;
    return pageSigns(document, { nextCode: true }).nextCode;
  };
  const input = '<input id="app" autocomplete="one-time-code" maxlength="6">';

  it("says whether the shown code inputs are empty or the page refused a code", () => {
    expect(sign(`<p>Enter the code from your app</p>${input}`)).toBe("empty");
    expect(sign('<label>Authentication Code<input type="text"></label>')).toBe("empty");
    expect(sign(input.replace("<input", '<input value="12"'))).toBeUndefined();
    expect(sign(`<p>That code is incorrect.</p>${input}`)).toBe("refused");
    expect(sign(input.replace("<input", '<input aria-invalid="true"'))).toBe("refused");
    expect(sign(`${input}<input value="1" autocomplete="one-time-code">`)).toBeUndefined();
    expect(sign('<input type="email">')).toBeUndefined();
  });

  it("is read only when asked for", () => {
    document.body.innerHTML = input;
    expect(pageSigns(document)).not.toHaveProperty("nextCode");
  });
});

describe("pageSigns", () => {
  it.each(["input", "form"])("ignores a named region after its %s was detached", (selector) => {
    document.body.innerHTML =
      '<form><input aria-describedby="hint"></form><p role="status" id="hint"></p>';
    const field = document.querySelector("input")!;
    const submitted = submittedPage(document, [field]);
    document.querySelector(selector)!.remove();
    document.getElementById("hint")!.textContent = "Unrelated change";
    expect(pageSigns(document, { submitted }).alert).toBe(false);
    expect(pageSigns(document, { reshown: [field] }).alert).toBe(false);
  });

  it.each(["aria-describedby", "aria-errormessage"])(
    "resolves %s feedback in the sign-in input's own tree",
    (attribute) => {
      for (const shadow of [false, true]) {
        document.body.innerHTML = '<div id="login"></div><div id="widget"></div>';
        const host = document.querySelector("#login")!;
        const scope = shadow ? host.attachShadow({ mode: "open" }) : host;
        scope.innerHTML = `<form><input ${attribute}="hint"></form><p role="status" id="hint"></p>`;
        const field = scope.querySelector("input")!;
        const own = scope.querySelector("#hint")!;
        const sibling = document.querySelector("#widget")!.attachShadow({ mode: "open" });
        sibling.innerHTML = '<p role="status" id="hint">10 seconds remaining</p>';
        if (shadow)
          document.body.insertAdjacentHTML(
            "beforeend",
            '<p role="status" id="hint">Document timer</p>',
          );
        const submitted = submittedPage(document, [field]);
        sibling.querySelector("p")!.textContent = "9 seconds remaining";
        if (shadow) document.getElementById("hint")!.textContent = "Document timer changed";
        expect(pageSigns(document, { submitted }).alert).toBe(false);
        expect(pageSigns(document, { reshown: [field] }).alert).toBe(false);
        own.textContent = "Wrong password";
        expect(pageSigns(document, { submitted }).alert).toBe(true);
        expect(pageSigns(document, { reshown: [field] }).alert).toBe(true);
      }
    },
  );

  it("reads a shown password input, but not one for a new password", () => {
    document.body.innerHTML = '<form><input type="password"></form>';
    expect(pageSigns(document)).toEqual({ ...none, password: true });
    document.body.innerHTML = '<form><input type="password" autocomplete="new-password"></form>';
    expect(pageSigns(document)).toEqual(none);
    // A password change form: current, new and confirmation.
    document.body.innerHTML =
      '<form><input type="password"><input type="password"><input type="password"></form>';
    expect(pageSigns(document)).toEqual(none);
    document.body.innerHTML = '<form><input type="password" style="display:none"></form>';
    expect(pageSigns(document)).toEqual(none);
    // A hidden second password input, as a honeypot, does not make it a change form.
    document.body.innerHTML =
      '<form><input type="password"><input type="password" style="display:none"></form>';
    expect(pageSigns(document)).toEqual({ ...none, password: true });
    // Inputs outside any form count as one form.
    document.body.innerHTML = '<input type="password"><input type="password">';
    expect(pageSigns(document)).toEqual(none);
  });

  // Chromium's `autocomplete` property reads "" for a token list that is not a valid
  // autofill detail, so the signs read the attribute's tokens.
  it("reads a code input among several autocomplete tokens", () => {
    document.body.innerHTML = '<input autocomplete="off one-time-code">';
    expect(pageSigns(document)).toEqual({ ...none, code: true });
  });

  it("reads a page whose heading asks for a one-time code or where to send it", () => {
    document.body.innerHTML = "<h2>Choose where to get your verification code</h2>";
    expect(pageSigns(document)).toEqual({ ...none, code: true });
    // A plain text input is a code input only where the page asks for the code.
    document.body.innerHTML = '<h2>Enter your verification code</h2><input maxlength="6">';
    expect(pageSigns(document)).toEqual({ ...none, code: true });
    document.body.innerHTML = '<h2>Welcome back</h2><input maxlength="6">';
    expect(pageSigns(document)).toEqual(none);
    document.body.innerHTML = "<h2>Enter your verification code</h2>";
    expect(pageSigns(document)).toEqual(none);
  });

  it("reads a plain text input that names itself a one-time code's", () => {
    // Docker's code page (#2423): its heading "Two-Factor Authentication" names no code.
    const docker = (attributes = "", label = "Authentication Code") =>
      `<h1>Two-Factor Authentication</h1><p>Enter the authentication code to sign in.</p>
       <form><label for="code">${label}</label><input type="text" name="code" id="code" ${attributes}>
       <button disabled>Verify</button></form>`;
    document.body.innerHTML = docker();
    expect(pageSigns(document)).toEqual({ ...none, code: true });
    // Beside the login's own sign-in form it is a field of that form.
    expect(pageSigns(document, { form: true })).toEqual(none);
    for (const attributes of ["disabled", "readonly", "hidden", 'autocomplete="name"']) {
      document.body.innerHTML = docker(attributes);
      expect(pageSigns(document), attributes).toEqual(none);
    }
    // One that names something else, or that only stands near such words.
    for (const label of ["Security code", "Email for your authentication code", "Search"]) {
      document.body.innerHTML = docker("", label);
      expect(pageSigns(document), label).toEqual(none);
    }
  });

  it("reads no code or password input whose maxlength of 0 takes no character", () => {
    // As the page's description, which leaves such an input out (ADR 0027 amendment of
    // 2026-11-22); a number input's `maxlength`, which the browser ignores, still counts.
    document.body.innerHTML = '<input autocomplete="one-time-code" maxlength="0">';
    expect(pageSigns(document)).toEqual(none);
    document.body.innerHTML = '<form><input type="password" maxlength="0"></form>';
    expect(pageSigns(document)).toEqual(none);
    document.body.innerHTML = '<input type="number" autocomplete="one-time-code" maxlength="0">';
    expect(pageSigns(document)).toEqual({ ...none, code: true });
  });

  it("reads a password input among several autocomplete tokens", () => {
    document.body.innerHTML = '<form><input autocomplete="off current-password"></form>';
    expect(pageSigns(document)).toEqual({ ...none, password: true });
  });

  it("leaves out a new password input among several autocomplete tokens", () => {
    document.body.innerHTML =
      '<form><input type="password" autocomplete="off new-password"></form>';
    expect(pageSigns(document)).toEqual(none);
  });

  it("reads a code input and a CAPTCHA widget large enough to solve", () => {
    document.body.innerHTML = '<input autocomplete="one-time-code">';
    expect(pageSigns(document)).toEqual({ ...none, code: true });
    document.body.innerHTML = '<input inputmode="numeric" maxlength="6">';
    expect(pageSigns(document)).toEqual({ ...none, code: true });
    document.body.innerHTML = '<input inputmode="numeric">';
    expect(pageSigns(document)).toEqual(none);
    const frame = (src: string, size = 'width="300" height="80"') =>
      `<iframe ${size} src="${src}"></iframe>`;
    for (const src of [
      "https://www.google.com/recaptcha/api2/anchor?k=x",
      "https://newassets.hcaptcha.com/captcha/v1/x/static/hcaptcha.html",
      "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x",
    ]) {
      document.body.innerHTML = frame(src);
      expect(pageSigns(document), src).toEqual({ ...none, captcha: true, captchaUnsolved: true });
    }
    // Solved: its service's token field holds the token, and the widget still shows.
    document.body.innerHTML = `${frame("https://newassets.hcaptcha.com/captcha/v1/x/static/hcaptcha.html")}<textarea name="h-captcha-response">token</textarea>`;
    expect(pageSigns(document)).toEqual({ ...none, captcha: true });
    // An invisible check's badge, a tiny frame and another Google frame do not count.
    for (const html of [
      frame("https://www.google.com/recaptcha/api2/anchor?k=x&size=invisible"),
      frame("https://www.google.com/recaptcha/api2/anchor?k=x", 'width="10" height="10"'),
      frame("https://www.google.com/maps/embed?pb=x"),
      frame("https://["),
    ]) {
      document.body.innerHTML = html;
      expect(pageSigns(document), html).toEqual(none);
    }
  });

  it("tells a CAPTCHA that passed by its service's token field", () => {
    for (const name of ["g-recaptcha-response", "h-captcha-response", "cf-turnstile-response"]) {
      document.body.innerHTML = `<textarea name="${name}"></textarea>`;
      expect(passedCaptcha(document), name).toBe(false);
      document.body.innerHTML = `<input type="hidden" name="${name}" value="token">`;
      expect(passedCaptcha(document), name).toBe(true);
    }
    document.body.innerHTML = '<input type="hidden" name="captcha" value="token">';
    expect(passedCaptcha(document)).toBe(false);
  });

  it("reads new invalid marks and alerts only against the submitted document", () => {
    document.body.innerHTML =
      '<form><input id="user"><input id="old" aria-invalid="true"><p id="status" role="status"></p></form><input id="search"><p role="alert">Cookies are off</p>';
    expect(pageSigns(document)).toEqual(none);
    const fields = [...document.querySelectorAll<HTMLInputElement>("form input")];
    const submitted = submittedPage(document, fields);
    // Marks and messages the page already showed are not its answer.
    expect(pageSigns(document, { submitted })).toEqual(none);
    document.querySelector("#user")!.setAttribute("aria-invalid", "true");
    expect(pageSigns(document, { submitted })).toEqual({ ...none, invalid: true });
    document.querySelector("#user")!.removeAttribute("aria-invalid");
    // Only the step's sign-in inputs count, not a search box.
    document.querySelector("#search")!.setAttribute("aria-invalid", "true");
    expect(pageSigns(document, { submitted })).toEqual(none);
    // A status region inside the form counts.
    document.querySelector("#status")!.textContent = "Wrong password";
    expect(pageSigns(document, { submitted })).toEqual({ ...none, alert: true });
    document.querySelector("#status")!.textContent = "";
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div aria-live="assertive">Wrong password</div>',
    );
    expect(pageSigns(document, { submitted })).toEqual({ ...none, alert: true });
    document.body.lastElementChild!.remove();
    // A live region around a button changes with its text, which is not an answer.
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div aria-live="assertive"><button>Signing in…</button></div>',
    );
    expect(pageSigns(document, { submitted })).toEqual(none);
    // An alert with a close button still counts by its own text.
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div role="alert">Wrong password <button aria-label="Close">×</button></div>',
    );
    expect(pageSigns(document, { submitted })).toEqual({ ...none, alert: true });
    document.body.lastElementChild!.remove();
    // A status region of another form, such as a search form, does not count.
    document.body.insertAdjacentHTML(
      "beforeend",
      '<form><input><p role="status">3 results</p></form>',
    );
    expect(pageSigns(document, { submitted })).toEqual(none);
    // Without the submitted document, nothing is compared.
    expect(pageSigns(document)).toEqual(none);
  });

  it("reads any mark and alert next to a sign-in form shown again in a new document", () => {
    document.body.innerHTML =
      '<form><input id="user"><input id="password" type="password"><p id="status" role="status"></p></form><form><input id="search"><p role="status">3 results</p></form>';
    const reshown = [...document.querySelectorAll<HTMLInputElement>("#user, #password")];
    expect(pageSigns(document, { reshown })).toEqual({
      ...none,
      password: true,
      alertMiss: "body",
    });
    // A sign-in input marked invalid, with no earlier reading to compare with.
    document.querySelector("#user")!.setAttribute("aria-invalid", "true");
    expect(pageSigns(document, { reshown })).toEqual({
      ...none,
      password: true,
      invalid: true,
      alertMiss: "body",
    });
    // Only the sign-in inputs count, not a search box.
    document.querySelector("#user")!.removeAttribute("aria-invalid");
    document.querySelector("#search")!.setAttribute("aria-invalid", "true");
    expect(pageSigns(document, { reshown })).toEqual({
      ...none,
      password: true,
      alertMiss: "body",
    });
    // Any text of a status region in the sign-in form counts, with nothing to compare.
    document.querySelector("#status")!.textContent = "Incorrect username or password.";
    const submitted = submittedPage(document, reshown);
    expect(pageSigns(document, { submitted })).toEqual({ ...none, password: true });
    expect(pageSigns(document, { reshown })).toEqual({ ...none, password: true, alert: true });
    document.querySelector("#status")!.textContent = "";
    // No sign-in input shows: no alert is taken for its answer.
    expect(pageSigns(document, { reshown: [] })).toEqual({
      ...none,
      password: true,
      alertMiss: "no-input",
    });
  });

  it("reads a read-only PIN entered on the page's software keyboard as a sign-in input (ADR 0067)", () => {
    const keys = [..."0123456789"]
      .map((digit) => `<button type="button">${digit}</button>`)
      .join("");
    document.body.innerHTML = `<form><input id="pin" type="password" readonly><div id="pad">${keys}</div></form>`;
    // S2: the PIN page shown again after a wrong PIN still asks for a password.
    expect(pageSigns(document)).toEqual({ ...none, password: true });
    const pin = document.querySelector<HTMLInputElement>("#pin")!;
    // F1 in the submitted document: the keyed PIN newly marked invalid.
    pin.value = "****";
    const submitted = submittedPage(document, [pin], new Set([pin]));
    expect(pageSigns(document, { submitted })).toEqual(none);
    pin.setAttribute("aria-invalid", "true");
    expect(pageSigns(document, { submitted })).toEqual({ ...none, invalid: true });
    // Without being named as keyed, a read-only input is no sign-in input.
    expect(pageSigns(document, { submitted: submittedPage(document, [pin]) })).toEqual(none);
    // F1 on the form shown again in a new document.
    pin.value = "";
    expect(pageSigns(document, { reshown: [pin], keyed: new Set([pin]) })).toEqual({
      ...none,
      password: true,
      invalid: true,
      alertMiss: "no-alert",
    });
    // Without a keypad, or holding a value, a read-only password input is not S2.
    pin.removeAttribute("aria-invalid");
    pin.value = "****";
    expect(pageSigns(document)).toEqual(none);
    pin.value = "";
    document.querySelector("#pad")!.remove();
    expect(pageSigns(document)).toEqual(none);
  });

  it("never takes a site-wide banner beside a re-shown sign-in form for its answer", () => {
    const form =
      '<form action="/session"><input name="login"><input type="password" name="password"><input type="submit" value="Sign in"></form>';
    const inputs = () => [
      ...document.querySelectorAll<HTMLInputElement>("[name=login], [name=password]"),
    ];
    // A notice at the top of the body, as a maintenance banner.
    document.body.innerHTML = `<div role="alert">Scheduled maintenance tonight</div><main><div class="box">${form}</div></main>`;
    expect(pageSigns(document, { reshown: inputs() })).toEqual({
      ...none,
      password: true,
      alertMiss: "body",
    });
    // In a wrapper that also holds the page's header, navigation or footer.
    for (const chrome of ["<header>Site</header>", "<nav>Menu</nav>", "<footer>About</footer>"]) {
      document.body.innerHTML = `<div id="page">${chrome}<div role="alert">Session expired</div><main>${form}</main></div>`;
      expect(pageSigns(document, { reshown: inputs() }), chrome).toEqual({
        ...none,
        password: true,
        alertMiss: "chrome",
      });
    }
    // Or another form, such as a search form.
    document.body.innerHTML = `<div id="page"><form><input type="search"></form><div role="alert">Session expired</div>${form}</div>`;
    expect(pageSigns(document, { reshown: inputs() })).toEqual({
      ...none,
      password: true,
      alertMiss: "other-form",
    });
    // A banner inside a dialog in the wrapper does not count either.
    document.body.innerHTML = `<div id="page"><div role="dialog"><p role="alert">Cookies</p></div>${form}</div>`;
    expect(pageSigns(document, { reshown: inputs() })).toEqual({
      ...none,
      password: true,
      alertMiss: "chrome",
    });
  });

  it("reads a flash message in the sign-in form's own container, as GitHub's", () => {
    // The shape of GitHub's sign-in page after a failed password: the flash sits beside
    // the form's body inside the sign-in box, with the page header and footer outside it.
    document.body.innerHTML = `
      <header role="banner"><a href="/">Home</a></header>
      <main><div id="login" class="auth-form">
        <div class="auth-form-header"><h1>Sign in</h1></div>
        <div id="js-flash-container"><div class="flash flash-error js-flash-alert" role="alert">
          Incorrect username or password. <button aria-label="Dismiss">x</button>
        </div></div>
        <div class="auth-form-body"><form action="/session">
          <input name="login"><input type="password" name="password">
          <input type="submit" value="Sign in">
        </form></div>
      </div></main>
      <footer role="contentinfo">Terms</footer>`;
    const reshown = [
      ...document.querySelectorAll<HTMLInputElement>("[name=login], [name=password]"),
    ];
    expect(pageSigns(document, { reshown })).toEqual({ ...none, password: true, alert: true });
    // Without the message, nothing shows.
    document.querySelector("#js-flash-container")!.innerHTML = "";
    expect(pageSigns(document, { reshown })).toEqual({
      ...none,
      password: true,
      alertMiss: "no-alert",
    });
  });

  it("reads a flash message beside a passkey and a social sign-in form (2026-10-13)", () => {
    // On 2026-10-13 GitHub's sign-in page after a wrong password showed its flash message
    // in the sign-in box, which also held a passkey form and a social sign-in form with
    // buttons and hidden inputs only (the shape is recalled, not captured). Such forms ask
    // for nothing and no longer keep the message from counting.
    document.body.innerHTML = `
      <header role="banner"><a href="/">Home</a></header>
      <main><div id="login" class="auth-form">
        <div class="flash flash-full flash-error" role="alert">Incorrect username or password.</div>
        <div class="auth-form-body"><form action="/session">
          <input name="login"><input type="password" name="password">
          <input type="hidden" name="authenticity_token" value="x">
          <input type="submit" value="Sign in">
        </form>
        <form action="/session/passkey"><input type="hidden" name="webauthn" value="x">
          <button type="submit">Sign in with a passkey</button></form>
        <form action="/auth/provider"><input type="hidden" name="state" value="x">
          <input type="checkbox" name="remember"><button>Continue with a provider</button></form>
        </div>
      </div></main>
      <footer role="contentinfo">Terms</footer>`;
    const reshown = [
      ...document.querySelectorAll<HTMLInputElement>("[name=login], [name=password]"),
    ];
    expect(pageSigns(document, { reshown })).toEqual({ ...none, password: true, alert: true });
  });

  it("never reads a message beside another form that asks for input or the main area", () => {
    const form =
      '<form action="/session"><input name="login"><input type="password" name="password"></form>';
    const inputs = () => [
      ...document.querySelectorAll<HTMLInputElement>("[name=login], [name=password]"),
    ];
    // Another form in the box with a shown text input, as a newsletter or search form.
    document.body.innerHTML = `<div class="box"><div role="alert">Subscribed</div>${form}<form><input name="email"></form></div>`;
    expect(pageSigns(document, { reshown: inputs() })).toEqual({
      ...none,
      password: true,
      alertMiss: "other-form",
    });
    // A hidden or disabled one, or one of buttons, check boxes and hidden inputs, asks for
    // nothing.
    for (const other of [
      '<form hidden><input name="email"></form>',
      '<form><input name="email" disabled></form>',
      '<form><input name="email" style="display:none"></form>',
      '<form><input type="hidden" name="challenge"><button>Sign in with a passkey</button></form>',
      '<form><input type="checkbox" name="remember"><input type="submit" value="Go"></form>',
    ]) {
      document.body.innerHTML = `<div class="box"><div role="alert">Wrong password</div>${form}${other}</div>`;
      expect(pageSigns(document, { reshown: inputs() }), other).toEqual({
        ...none,
        password: true,
        alert: true,
      });
    }
    // A text area, a select, a date or read-only date picker, an editable region, or a form
    // laid out with display: contents asks for input too.
    for (const other of [
      "<form><textarea></textarea></form>",
      "<form><select></select></form>",
      '<form><input type="date"></form>',
      '<form><input name="checkin" readonly><button>Search</button></form>',
      '<form><div contenteditable="true"></div></form>',
      '<form style="display:contents"><input name="email"></form>',
    ]) {
      document.body.innerHTML = `<div class="box"><div role="alert">Sent</div>${form}${other}</div>`;
      expect(pageSigns(document, { reshown: inputs() }), other).toEqual({
        ...none,
        password: true,
        alertMiss: "other-form",
      });
    }
    // A single-page site's root wrapper around the main area is the page, not the form's.
    for (const main of ["<main>", '<div role="main">']) {
      const close = main === "<main>" ? "</main>" : "</div>";
      document.body.innerHTML = `<div id="root"><div role="alert">New: dark mode</div>${main}${form}${close}</div>`;
      expect(pageSigns(document, { reshown: inputs() }), main).toEqual({
        ...none,
        password: true,
        alertMiss: "main",
      });
    }
  });

  it("reads an error a re-shown sign-in input names, wherever it is", () => {
    document.body.innerHTML =
      '<div role="status" id="error"></div><main><input id="user" aria-describedby="hint error"><p id="hint">Your email</p></main>';
    const reshown = [document.querySelector<HTMLInputElement>("#user")!];
    expect(pageSigns(document, { reshown })).toEqual({ ...none, alertMiss: "no-alert" });
    document.querySelector("#error")!.textContent = "Your session expired. Sign in again.";
    expect(pageSigns(document, { reshown })).toEqual({ ...none, alert: true });
    // A hidden error does not count.
    document.querySelector("#error")!.setAttribute("hidden", "");
    expect(pageSigns(document, { reshown })).toEqual({ ...none, alertMiss: "no-alert" });
  });

  it("names why no alert beside a re-shown sign-in form counted, by the closest one", () => {
    const form =
      '<form action="/session"><input name="login"><input type="password" name="password"></form>';
    const inputs = () => [
      ...document.querySelectorAll<HTMLInputElement>("[name=login], [name=password]"),
    ];
    // A banner at the top of the body fails first; the box's message beside a search form
    // comes closer to counting, so its rule is the one named.
    document.body.innerHTML = `<div role="alert">Maintenance</div><div class="box"><p role="status">Wrong password</p>${form}<form><input type="search"></form></div>`;
    expect(pageSigns(document, { reshown: inputs() }).alertMiss).toBe("other-form");
    // A region around a sign-in input and an empty one are no candidates.
    document.body.innerHTML = `<div role="alert"><p role="status"></p>${form}</div>`;
    expect(pageSigns(document, { reshown: inputs() }).alertMiss).toBe("no-alert");
    // Only for a form shown again: nothing is named in the submitted document or when F2 holds.
    document.body.innerHTML = `<div role="alert">Maintenance</div>${form}`;
    expect(pageSigns(document)).not.toHaveProperty("alertMiss");
    expect(
      pageSigns(document, { submitted: submittedPage(document, inputs()) }),
    ).not.toHaveProperty("alertMiss");
    document.body.innerHTML = `<div class="box"><div role="alert">Wrong password</div>${form}</div>`;
    expect(pageSigns(document, { reshown: inputs() })).not.toHaveProperty("alertMiss");
  });

  it("reads no sign-in input or CAPTCHA whose content `content-visibility` skips", () => {
    const captcha =
      '<iframe width="300" height="80" src="https://www.google.com/recaptcha/api2/anchor?k=x"></iframe>';
    for (const html of [
      '<details><summary>Sign in</summary><form><input type="password"></form></details>',
      '<details><summary>Code</summary><input autocomplete="one-time-code"></details>',
      `<details><summary>Check</summary>${captcha}</details>`,
      '<form><div hidden="until-found"><input type="password"></div></form>',
      '<div style="content-visibility: hidden"><input type="password"></div>',
      '<div style="content-visibility: hidden"><input inputmode="numeric" maxlength="6"></div>',
    ]) {
      document.body.innerHTML = html;
      expect(pageSigns(document), html).toEqual(none);
    }
    // A closed `<details>` second password input does not make it a change form either.
    document.body.innerHTML =
      '<form><input type="password"><details><summary>More</summary><input type="password"></details></form>';
    expect(pageSigns(document)).toEqual({ ...none, password: true });
  });

  it("still reads a sign-in input of an open `<details>`, `content-visibility: auto` or fading in", () => {
    for (const html of [
      '<details open><summary>Sign in</summary><form><input type="password"></form></details>',
      '<div style="content-visibility: auto"><form><input type="password"></form></div>',
      '<div style="height: 5000px"></div><div style="content-visibility: auto"><input type="password"></div>',
    ]) {
      document.body.innerHTML = html;
      expect(pageSigns(document), html).toEqual({ ...none, password: true });
    }
    document.body.innerHTML = '<form style="opacity: 0"><input type="password"></form>';
    document
      .querySelector("form")!
      .animate([{ opacity: 0 }, { opacity: 1 }], 5000)
      .pause();
    expect(pageSigns(document)).toEqual({ ...none, password: true });
  });

  it("finds the username as a whole word in the header or navigation only", () => {
    document.body.innerHTML =
      "<header><a href=/me>Risu729</a></header><main>We sent a link to other@example.com</main>";
    expect(pageSigns(document, { username: "risu729" }).username).toBe(true);
    expect(pageSigns(document, { username: "risu" }).username).toBe(false);
    expect(pageSigns(document, { username: "other@example.com" }).username).toBe(false);
    document.body.innerHTML =
      '<nav><span>me@example.com</span></nav><div role="navigation">x.me@example.com</div>';
    expect(pageSigns(document, { username: "me@example.com" }).username).toBe(true);
    document.body.innerHTML = "<nav>x.me@example.com</nav>";
    expect(pageSigns(document, { username: "me@example.com" }).username).toBe(false);
    // A hidden menu and a short username do not count.
    document.body.innerHTML = "<header><span hidden>risu729</span>ab</header>";
    expect(pageSigns(document, { username: "risu729" }).username).toBe(false);
    expect(pageSigns(document, { username: "ab" }).username).toBe(false);
    expect(pageSigns(document)).not.toHaveProperty("username");
  });

  it("finds a username split by <wbr> or a format character in the navigation", () => {
    for (const html of [
      "<nav>me@<wbr>example.com</nav>",
      "<nav>me@&#8203;example.com</nav>",
      "<nav>me@example&shy;.com</nav>",
      "<header><span>taro.yamada@<wbr>example.com</span></header>",
    ]) {
      document.body.innerHTML = html;
      const username = html.includes("taro") ? "taro.yamada@example.com" : "me@example.com";
      expect.soft(pageSigns(document, { username }).username, html).toBe(true);
    }
    // A username holding a format character, such as the ZWNJ of a Persian name.
    document.body.innerHTML = "<nav>علی&zwnj;رضا</nav>";
    expect(pageSigns(document, { username: "علی\u200Cرضا" }).username).toBe(true);
  });

  it("finds a Latin username beside Japanese text, as ADR 0028 names do", () => {
    const shows = (html: string, username: string) => {
      document.body.innerHTML = html;
      return pageSigns(document, { username }).username;
    };
    // A Latin-edged username may touch kana or kanji.
    expect(shows("<nav>ようこそ taro_yさん</nav>", "taro_y")).toBe(true);
    expect(shows("<nav>taro@example.comでログイン中</nav>", "taro@example.com")).toBe(true);
    expect(shows("<nav>会員taro_y</nav>", "taro_y")).toBe(true);
    // But not another Latin letter or digit.
    expect(shows("<nav>xtaro_y</nav>", "taro_y")).toBe(false);
    expect(shows("<nav>taro_yx</nav>", "taro_y")).toBe(false);
    expect(shows("<nav>taro12</nav>", "taro1")).toBe(false);
    expect(shows("<nav>taro_yさん</nav>", "taro")).toBe(false);
    expect(shows("<nav>ｔａｒｏ＿ｙさん</nav>", "taro_y")).toBe(true);
    // An all-digit username, such as a member number, may touch kana or kanji only with
    // 8 digits or more (owner, 2026-10-23); a shorter one may be a date or a count.
    expect(shows("<nav>2026年10月</nav>", "2026")).toBe(false);
    expect(shows("<nav>残り123件</nav>", "123")).toBe(false);
    expect(shows("<nav>会員番号12345さん</nav>", "12345")).toBe(false);
    expect(shows("<nav>会員番号 12345</nav>", "12345")).toBe(true);
    expect(shows("<nav>会員番号12345678さん</nav>", "12345678")).toBe(true);
    expect(shows("<nav>会員番号1234567さん</nav>", "1234567")).toBe(false);
    expect(shows("<nav>会員番号12345678</nav>", "12345678")).toBe(true);
    expect(shows("<nav>会員番号1234567</nav>", "1234567")).toBe(false);
    expect(shows("<nav>カード12345678</nav>", "12345678")).toBe(true);
    expect(shows("<nav>メンバー12345678さん</nav>", "12345678")).toBe(true);
    expect(shows("<nav>ﾒﾝﾊﾞｰ12345678</nav>", "12345678")).toBe(true);
    expect(shows("<nav>カード1234567</nav>", "1234567")).toBe(false);
    expect(shows("<nav>12345678さん</nav>", "12345678")).toBe(true);
    expect(shows("<nav>1234567さん</nav>", "1234567")).toBe(false);
    expect(shows("<nav>12345678様</nav>", "12345678")).toBe(true);
    expect(shows("<nav>1234567様</nav>", "1234567")).toBe(false);
    expect(shows("<nav>会員番号１２３４５６７８さん</nav>", "12345678")).toBe(true);
    // But not another letter or digit, however long.
    expect(shows("<nav>No12345678</nav>", "12345678")).toBe(false);
    expect(shows("<nav>123456789さん</nav>", "12345678")).toBe(false);
    expect(shows("<nav>회원12345678</nav>", "12345678")).toBe(false);
    // A non-Latin username inside a longer non-Latin word still does not count.
    expect(shows("<nav>山田花子</nav>", "山田花")).toBe(false);
  });

  it("finds the username behind an open modal dialog that hid the page (2026-10-13)", () => {
    const header = (hider: string) =>
      `<div id="app" ${hider}><header><a href="/me">risu729</a></header></div>`;
    const modal = `<div role="dialog" aria-modal="true"><button>Later</button></div>`;
    for (const hider of ['aria-hidden="true"', "inert"]) {
      document.body.innerHTML = header(hider) + modal;
      expect(pageSigns(document, { username: "risu729" }).username).toBe(true);
      // Without an open modal the hidden header still does not count.
      document.body.innerHTML = header(hider);
      expect(pageSigns(document, { username: "risu729" }).username).toBe(false);
    }
  });
});

describe("showsMaskedNumber", () => {
  it.each([
    ["お客様番号： ******0287", "1234560287", true],
    ["お客様番号：＊＊＊＊＊＊0287", "1234560287", true],
    ["Member ●●●●●●0287 signed in", "1234560287", true],
    ["13****0287", "1234560287", false],
    ["12****0287", "1299990287", true],
    ["******0287", "1234569999", false],
    ["*******0287", "1234560287", false],
    ["******287", "123456287", false],
    ["**0287", "120287", false],
    ["******0287", "1234560287x", false],
    ["1234560287", "1234560287", false],
    ["card ******0287a", "1234560287", false],
    ["お客様番号： ******０２８７", "1234560287", true],
    ["お客様番号： ******0287", "１２３４５６０２８７", true],
    ["Member ••••••0287", "1234560287", true],
    ["******0287@example.com", "1234560287", false],
    ["AB-******0287", "1234560287", false],
    ["user.******0287@example.com", "1234560287", false],
    ["会員No.******0287", "1234560287", true],
    ["番号は******0287.", "1234560287", true],
    ["******0287.5", "1234560287", false],
    ["2026/******0287", "1234560287", false],
    ["123456****", "1234560287", false],
    ["******0287 and ******5512", "1234560287", false],
  ])("reads %j for %s as %s", (text, username, shown) => {
    document.body.innerHTML = `<form><p>${text}</p><input type="password"></form>`;
    expect(showsMaskedNumber(document, username)).toBe(shown);
  });

  it("never counts hidden text", () => {
    document.body.innerHTML = '<p style="display:none">******0287</p>';
    expect(showsMaskedNumber(document, "1234560287")).toBe(false);
  });

  it("reads forms, dialogs and landmarks only", () => {
    document.body.innerHTML = "<main><p>******0287</p></main>";
    expect(showsMaskedNumber(document, "1234560287")).toBe(false);
    document.body.innerHTML = '<div role="dialog"><p>******0287</p></div>';
    expect(showsMaskedNumber(document, "1234560287")).toBe(true);
    document.body.innerHTML = "<header>******0287</header><form>******5512</form>";
    expect(showsMaskedNumber(document, "1234560287")).toBe(false);
  });

  it("counts the number only when pageSigns is asked for it masked", () => {
    document.body.innerHTML = "<form>お客様番号： ******0287</form>";
    expect(pageSigns(document, { username: "1234560287" }).username).toBe(false);
    expect(pageSigns(document, { username: "1234560287", masked: true }).username).toBe(true);
  });

  it("tells of another account the header shows, only when asked masked", () => {
    const shows = (text: string, masked = false) => {
      document.body.innerHTML = `<header>${text}</header><main><form><input></form></main>`;
      return pageSigns(document, { username: "sora@example.com", masked }).other;
    };
    expect(shows("umi@example.com", true)).toBe(true);
    expect(shows("umi@example.com")).toBeUndefined();
    expect(shows("sora@example.com", true)).toBeUndefined();
    expect(shows("My page", true)).toBeUndefined();
  });
});
