import { beforeEach, describe, expect, it } from "vitest";
import { extractSignedInObservation } from "../observation/extract";
import { pageSigns } from "./sign-in-state";
import { behindCodePanel, targetState } from "./target-state";

// Lenovo ID's password page after the password went in (#2334, public script and styles read
// on 2026-12-31): the site keeps its password form rendered and lays an absolutely placed
// panel over it that asks for the code.
const password = { by: "id", value: "inputField" } as const;
const resend = (style = "") =>
  `<p style="${style}"><span>コードが届かない場合</span><button>コードを再送する</button></p>`;
// The site shows it only for a code it mailed.
const hiddenResend = resend("display:none");
const codeField = `<div class="input-content"><input type="text" id="mfa-fields-code" name="code">
  <label for="mfa-fields-code" aria-label="認証コードの入力">認証コード</label></div>`;
const panel = (inner: string, style = "") => `<div style="position:absolute; inset:0;
  background:#fff; z-index:999; ${style}"><div class="mfa-inner">${inner}</div></div>`;
const codePanel = (style = "", field = codeField, after = hiddenResend) =>
  panel(
    `<h2>認証コードの入力</h2><p>認証コードの入力を入力してください</p>${field}
    <button aria-disabled="true">提出する</button>
    ${after}`,
    style,
  );
const signIn = (
  over = "",
  autocomplete = "new-password",
) => `<div style="position:relative; width:320px; height:360px">
  <h1>パスワードを入力</h1>
  <div><input type="password" id="inputField" autocomplete="${autocomplete}" aria-label="パスワード">
  </div><button>ログイン</button>${over}</div>`;
const page = (html: string) => {
  document.body.innerHTML = html;
};
const state = () => targetState(document, password, "shown-input");
const describedPage = () => {
  const result = extractSignedInObservation();
  if (!result.ok) throw new Error(result.reason);
  return result.observation;
};

beforeEach(() => page(""));

describe("a panel that asks for a code over the sign-in form (ADR 0029, 2026-12-31)", () => {
  it("hides the password field under it, which stays rendered", () => {
    page(signIn());
    expect(state()).toBe("unique");
    page(signIn(codePanel()));
    expect(state()).toBe("unusable");
    // It still counts where a hidden one does, so only the judge's `signed-in` completes.
    expect(targetState(document, password, "input")).toBe("unique");
    expect(pageSigns(document)).toMatchObject({ code: true, captcha: false });
  });

  it("does not count the password under it as one the page asks for (S2)", () => {
    page(signIn("", "current-password"));
    expect(pageSigns(document).password).toBe(true);
    page(signIn(codePanel(), "current-password"));
    expect(pageSigns(document)).toMatchObject({ password: false, code: true });
  });

  it.each([
    ["one-time-code", `<input autocomplete="one-time-code" name="q">`],
    ["a short numeric field", `<input inputmode="numeric" maxlength="6" name="q">`],
    ["one whose inputmode has spaces", `<input inputmode=" numeric " maxlength="6" name="q">`],
    ["a split code", `<input inputmode="numeric" maxlength="1">`.repeat(6)],
  ])("reads %s as a code's field", (_, field) => {
    page(signIn(codePanel("", field)));
    expect(state()).toBe("unusable");
    expect(pageSigns(document).code).toBe(true);
  });

  it("never hides the form for a code's field that S3 does not count", () => {
    const field = `<label for="c">Verification code</label><input id="c" maxlength="0">`;
    page(signIn(codePanel("", field), "current-password"));
    expect(state()).toBe("unique");
    expect(pageSigns(document)).toMatchObject({ password: true, code: false });
  });

  it("does not describe a select under it", () => {
    const region = `<select id="region"><option>JP<option>US</select>`;
    const roles = () => describedPage().candidates.map(({ role }) => role);
    page(signIn(`<div style="position:absolute; top:200px">${region}</div>`));
    expect(roles()).toContain("select");
    page(signIn(`<div style="position:absolute; top:200px">${region}</div>${codePanel()}`));
    expect(roles()).not.toContain("select");
  });

  it("reads a panel in a shadow tree", () => {
    page(signIn(`<div id="host" style="position:absolute; inset:0"></div>`));
    document.querySelector("#host")!.attachShadow({ mode: "open" }).innerHTML = codePanel();
    expect(state()).toBe("unusable");
  });

  it("keeps a field outside the viewport, where nothing tells what is drawn", () => {
    page(`<div style="height:5000px"></div>${signIn(codePanel())}`);
    scrollTo(0, 0);
    expect(state()).toBe("unique");
  });

  it("tells a mailed code while the site counts down to the next one, not after", () => {
    const totp = () => targetState(document, { by: "id", value: "mfa-fields-code" }, "totp-code");
    page(signIn(codePanel()));
    expect(totp()).toBe("unique");
    const wait = "<p> 60秒後にコードを再送することができます。しばしお待ちください</p>";
    page(signIn(codePanel("", codeField, `${resend()}${wait}`)));
    expect(totp()).toBe("unusable");
    // A button's words say what it does, not what the site did (ADR 0027).
    page(signIn(codePanel("", codeField, resend())));
    expect(totp()).toBe("unique");
  });

  it.each([
    ["a panel not shown yet", codePanel("display:none")],
    ["a loading layer", panel(`<p>Signing in…</p>`)],
    ["a panel with another field", panel(`<label>Search<input id="q"></label>`)],
    ["a short phone field", panel(`<label>Phone<input type="tel" maxlength="10"></label>`)],
    [
      "a ZIP code's field",
      panel(`<label>ZIP code<input inputmode="numeric" maxlength="5"></label>`),
    ],
    [
      "a panel whose code input takes nothing yet",
      codePanel(
        "",
        `<input disabled name="code"
      aria-label="認証コード">`,
      ),
    ],
    ["a panel beside the form", codePanel("inset:auto; top:400px; height:300px; width:300px")],
  ])("keeps the field under %s", (_, over) => {
    page(signIn(over));
    expect(state()).toBe("unique");
  });

  it("keeps a password field whose own label lies over it, beside a code field", () => {
    page(`<form><div style="position:relative"><input type="password" id="inputField">
      <label for="inputField" style="position:absolute; inset:0">パスワード</label></div>
      <input name="code" aria-label="認証コード"><button>ログイン</button></form>`);
    expect(behindCodePanel(document.querySelector("#inputField")!)).toBe(false);
    expect(state()).toBe("unique");
  });

  it("describes the panel's field and button without the field under it", () => {
    page(signIn(codePanel()));
    const { candidates, complete } = describedPage();
    expect(complete).toBe(true);
    expect(candidates).toMatchObject([
      { role: "button", target: { by: "text", value: "ログイン" } },
      { role: "text", target: { by: "id", value: "mfa-fields-code" }, label: "認証コード" },
      { role: "button", target: { by: "text", value: "提出する" } },
    ]);
  });

  it("keeps the code's button on a page whose header alone fills the description", () => {
    const links = Array.from(
      { length: 60 },
      (_, at) => `<a href="/p/${String.fromCodePoint(97 + (at % 26), 97 + Math.floor(at / 26))}">
        ${String.fromCodePoint(97 + (at % 26), 97 + Math.floor(at / 26))} products</a>`,
    ).join("");
    page(`<header style="height:20px; overflow:hidden">${links}</header>${signIn(codePanel())}`);
    const { candidates } = describedPage();
    expect(candidates).toHaveLength(48);
    expect(candidates).toContainEqual(
      expect.objectContaining({ role: "button", target: { by: "text", value: "提出する" } }),
    );
  });
});
