import { afterEach, describe, expect, it } from "vitest";
import { extractLoginObservation } from "./extract-login";

const labels = (body: string) => {
  document.body.innerHTML = body;
  const result = extractLoginObservation(document);
  if (!result.ok) throw new Error(result.reason);
  expect(result.observation.complete).toBe(true);
  return result.observation.candidates.flatMap(({ role, label }) =>
    role === "button" ? [label] : [],
  );
};
afterEach(() => {
  document.body.innerHTML = "";
});

// A passkey button away from the login form is what a recipe signs in with a passkey through.
describe("a passkey button away from the login form", () => {
  const form = `<div><h3>メールアドレス</h3><div><div><form method="post">
    <input name="email" type="email" placeholder="メールアドレス">
    <input name="password" type="password" placeholder="パスワード">
    <button><div>ログイン</div></button></form></div></div></div>`;
  // LAPRAS's sign-in (2026-12-25, #2346), shortened: a part of the page for each way.
  const lapras = (button: string) => `<div><h2>ログイン</h2><div>
    <div><h3>パスキー認証</h3><div><div>${button}</div></div></div>${form}</div></div>`;
  it("is described with the form's own button", () => {
    expect(labels(lapras("<button><div>パスキーでログイン</div></button>"))).toEqual([
      "パスキーでログイン",
      "ログイン",
    ]);
  });
  it("is described from a form without fields, and among many buttons beside the form", () => {
    expect(labels(lapras("<form><button>Sign in with a passkey</button></form>"))).toContain(
      "Sign in with a passkey",
    );
    const others = ["A", "B", "C", "D"].map((name) => `<button type="button">Use ${name}</button>`);
    expect(
      labels(`<section><div>${others.join("")}<button type="button">Use a passkey</button>
        <form><input type="password" name="password"><button>Log in</button></form></div></section>`),
    ).toEqual(["Use a passkey", "Log in"]);
  });
  it("is described beside other fields outside every form, and away from a form's fields", () => {
    const button = "<button><div>パスキーでログイン</div></button>";
    const stray = '<footer><input type="email" name="news"><select><option>ja</select></footer>';
    expect(labels(lapras(button) + stray)).toContain("パスキーでログイン");
    const role = '<div role="button">パスキーでログイン</div>';
    expect(labels(lapras(role) + stray)).toContain("パスキーでログイン");
    // A sign-in without a form.
    const formless = lapras(role)
      .replace(/<form[^>]*>/u, "<section>")
      .replace("</form>", "</section>");
    expect(labels(formless)).toEqual(["パスキーでログイン", "ログイン"]);
  });
  it("leaves the page complete when nothing locates it alone", () => {
    const twice = "<button>パスキーでログイン</button>".repeat(2);
    expect(labels(lapras(twice))).toEqual(["ログイン"]);
    // Also far from the fields of a sign-in without a form.
    const fields = `<div><div><div><div><div><input name="email" type="email">
      <input name="password" type="password"><button>ログイン</button></div></div></div></div></div>`;
    expect(labels(`<div>${twice}</div>${fields}`)).toEqual(["ログイン"]);
  });
  it("is none behind a modal dialog that asks for the account", () => {
    const dialog = `<div role="dialog" aria-modal="true"><form><input type="email" name="mail">
      <button>Next</button></form></div>`;
    expect(labels(`<div><p><button>Sign in with a passkey</button></p></div>${dialog}`)).toEqual([
      "Next",
    ]);
  });
  it.each([
    "<button>パスキーを登録</button>",
    "<button>Googleでログイン</button>",
    "<button hidden>パスキーでログイン</button>",
    '<a href="/passkey">パスキーでログイン</a>',
    "<nav><button>パスキーでログイン</button></nav>",
  ])("is no other control: %s", (control) => {
    expect(labels(lapras(control))).toEqual(["ログイン"]);
  });
});
