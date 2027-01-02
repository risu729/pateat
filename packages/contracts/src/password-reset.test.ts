import { describe, expect, it } from "vitest";
import { namesPasswordReset } from "./password-reset";

type Page = Parameters<typeof namesPasswordReset>[0];

// Whether a page that looks like a sign-in form resets a password (#2668).
describe("a page's title and headings", () => {
  it.each<Page>([
    {
      title: "Reset your password to access your Canva account | Canva",
      headings: ["Forgotten your password?"],
      buttons: ["Continue"],
    },
    { title: "Reset password" },
    { title: "Forgot your password? - Example", headings: ["Welcome"] },
    { title: "Forgot ID/Password" },
    { title: "Forgot email or password?" },
    { title: "Forgot your login details?" },
    { title: "Retrieve password" },
    { title: "Example | Account recovery" },
    { title: "Example – Password assistance", headings: ["Log in help"] },
    { title: "Log in | Reset your password" },
    // Google's page, as it was on 2027-01-02.
    { title: "Sign in - Google Accounts", headings: ["Account recovery"], buttons: ["Next"] },
    { title: "ログイン - Google アカウント", headings: ["アカウント復元"], buttons: ["次へ"] },
    { title: "Sign in - Example", headings: ["Find your email"], buttons: ["Next"] },
    { title: "Reset your password to sign in" },
    { title: "Reset your login password" },
    { title: "Can't log in?", headings: ["Reset your password"] },
    { title: "Example", headings: ["Reset your password"], buttons: ["Send", "Back to log in"] },
    { title: "Example", headings: ["Reset your password"], buttons: ["Continue", "Log in"] },
    { title: "サンプル", headings: ["パスワードの再設定"], buttons: ["送信", "ログイン"] },
    { title: "Forgot your login?" },
    { title: "Reset your password to log into Example" },
    { title: "パスワードの再設定｜サンプル" },
    { title: "パスワードをお忘れの方 - サンプル" },
    { title: "パスワードの再登録" },
    { title: "暗証番号の再設定" },
    { title: "ログインパスワードの再設定" },
    { title: "ログインできない方", headings: ["パスワードの再設定"] },
    { title: "ログイン出来ない方", headings: ["パスワードの再設定"] },
    { title: "サンプル", headings: ["パスワードの再設定", "ログインに戻る"] },
    { title: "サンプル", headings: ["ログインパスワードの再設定"] },
    { headings: ["パスワード再発行"] },
  ])("read %j as a reset", (page) => {
    expect(namesPasswordReset(page)).toBe(true);
  });

  it.each<Page>([
    {},
    { title: "Canva", headings: ["Welcome back"] },
    { title: "Log in | Example", headings: ["Forgot your password?"] },
    { title: "Log into Example", headings: ["Forgot password?"] },
    { title: "Signing in", headings: ["Forgot password?"] },
    { title: "Example", headings: ["Sign in", "Forgot your password?"] },
    { title: "Example", headings: ["Login ID", "Forgot password?"] },
    { title: "Sign in", headings: ["Sign in", "Account recovery"] },
    // A box beside the form, with the form's own button.
    {
      title: "Log in | Example",
      headings: ["Welcome back", "Reset your password"],
      buttons: ["Log in"],
    },
    {
      title: "ログイン | サンプル",
      headings: ["サンプル銀行", "ID・パスワードの再設定"],
      buttons: ["ログイン"],
    },
    { title: "Android", headings: ["Find your account manager's branch"], buttons: ["Log in"] },
    { title: "Example", headings: ["Welcome back", "Forgot password?"], buttons: ["Log in"] },
    { title: "Log in or reset your password" },
    { title: "ログイン", headings: ["パスワードをお忘れの方"] },
    { title: "サンプル", headings: ["ログイン", "パスワードをお忘れの方"] },
    { title: "サンプル", headings: ["ログインID", "パスワードをお忘れの方"] },
    { title: "Enter your password", headings: ["Your account"] },
    { title: "Reset the filters" },
    { title: "Android 回復" },
  ])("read %j as no reset", (page) => {
    expect(namesPasswordReset(page)).toBe(false);
  });
});
