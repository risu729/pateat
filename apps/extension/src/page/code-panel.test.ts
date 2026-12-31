import { beforeEach, describe, expect, it } from "vitest";
import { extractSignedInObservation } from "../observation/extract";
import { pageSigns } from "./sign-in-state";
import { behindCodePanel, targetState } from "./target-state";

// Lenovo ID's password page after the password went in (#2334, public script and styles read
// on 2026-12-31): the site keeps its password form rendered and lays an absolutely placed
// panel over it that asks for the code.
const password = { by: "id", value: "inputField" } as const;
const codeField = `<div class="input-content"><input type="text" id="mfa-fields-code" name="code">
  <label for="mfa-fields-code" aria-label="認証コードの入力">認証コード</label></div>`;
const panel = (inner: string, style = "") => `<div style="position:absolute; inset:0;
  background:#fff; z-index:999; ${style}"><div class="mfa-inner">${inner}</div></div>`;
const codePanel = (style = "", field = codeField) =>
  panel(
    `<h2>認証コードの入力</h2><p>認証コードの入力を入力してください</p>${field}
    <button aria-disabled="true">提出する</button>
    <p style="display:none"><span>コードが届かない場合</span><button>コードを再送する</button></p>`,
    style,
  );
const signIn = (over = "") => `<div style="position:relative; width:320px; height:360px">
  <h1>パスワードを入力</h1>
  <div><input type="password" id="inputField" autocomplete="new-password" aria-label="パスワード">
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
    expect(pageSigns(document)).toMatchObject({ password: false, code: true, captcha: false });
  });

  it.each([
    ["a panel not shown yet", codePanel("display:none")],
    ["a loading layer", panel(`<p>Signing in…</p>`)],
    ["a panel with another field", panel(`<label>Search<input id="q"></label>`)],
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
