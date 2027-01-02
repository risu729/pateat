import { describe, expect, it } from "vitest";
import { namesPasswordReset } from "./password-reset";

// Whether a page that looks like a sign-in form resets a password (#2668).
describe("a page's title and headings", () => {
  it.each<[string | undefined, string[]]>([
    [
      "Reset your password to access your Canva account | Canva",
      ["Forgotten your password?", "Let us know it's you"],
    ],
    ["Reset password", []],
    ["Forgot your password? - Example", ["Welcome"]],
    ["Example | Account recovery", []],
    ["Example – Password assistance", ["Log in help"]],
    ["Log in | Reset your password", []],
    ["パスワードの再設定｜サンプル", []],
    ["パスワードをお忘れの方 - サンプル", []],
    ["ログインパスワードの再設定", []],
    ["Reset your login password", []],
    ["Example", ["Forgotten your password?"]],
    [undefined, ["パスワード再発行"]],
  ])("read %j with the headings %j as a reset", (title, headings) => {
    expect(namesPasswordReset(title, headings)).toBe(true);
  });

  it.each<[string | undefined, string[]]>([
    [undefined, []],
    ["Canva", ["Welcome back"]],
    ["Log in | Example", ["Forgot your password?"]],
    ["Example", ["Sign in", "Forgot your password?"]],
    ["Log in or reset your password", []],
    ["ログイン", ["パスワードをお忘れの方"]],
    ["サンプル", ["ログイン", "パスワードをお忘れの方"]],
    ["Enter your password", ["Your account"]],
    ["Reset the filters", []],
  ])("read %j with the headings %j as no reset", (title, headings) => {
    expect(namesPasswordReset(title, headings)).toBe(false);
  });
});
