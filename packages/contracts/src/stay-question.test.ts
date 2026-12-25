import { describe, expect, it } from "vitest";
import {
  asksOnlyToStaySignedIn,
  namesStayingSignedIn,
  onlyCloses,
  onlyHelps,
  onlySignsIn,
} from "./stay-question";

const stay = "ログインしたままにする";
describe("a dialog that asks whether to stay signed in (ADR 0092 amendment of 2026-12-25)", () => {
  it.each([
    stay,
    "ログイン状態を保持する",
    "次回から自動的にログインする",
    "この端末でログイン状態を維持",
    "Keep me logged in",
    "Stay signed in on this device",
    "Remember me",
    "Keep me signed in for 30 days",
    "お使いのブラウザで60日間ログイン状態を保持する",
  ])("knows the box %s", (label) => {
    expect(namesStayingSignedIn(label)).toBe(true);
  });

  it.each([
    "ログイン状態を保持しない",
    "自動ログインを無効にする",
    "自動ログインを解除する",
    "Do not keep me signed in",
    "Don't remember me on this computer",
    "This is a shared computer, don't stay signed in",
    "ログインしたままにする（利用規約に同意）",
    "Remember me and send me offers",
    "この端末を登録する",
    "🚫 Remember me",
    "保持しない",
    "",
  ])("takes no other box: %s", (label) => {
    expect(namesStayingSignedIn(label)).toBe(false);
  });

  it.each([
    "「ログインしたままにする」設定の確認\nログインしたままにする\nお使いのブラウザで60日間ログイン状態が継続します",
    "次回からログインを省略できます。共用のパソコンではチェックを外してください。\nログイン状態を保持する",
    "Confirm: Keep me logged in\nYou will remain logged in for 60 days in the browser you are using.",
    "Stay signed in?",
    "ログイン状態を保持しますか？",
    "ログインしたままにしますか？\n共有のコンピュータをご利用の場合はチェックを外してください。",
    "Do you want to stay signed in?\nYou\u2019ll stay signed in for 30 days.",
  ])("knows the text %j", (text) => {
    expect(asksOnlyToStaySignedIn(text)).toBe(true);
  });

  it.each([
    "ログインすると利用規約に同意したことになります",
    "この端末を信頼できる端末として登録します",
    "続けると他の端末からログアウトされます",
    "メールアドレスを p@example.com に変更します",
    "電話番号を変更します",
    "アカウントを削除します",
    "プレミアム会員に申し込みます",
    "LINEアカウントと連携します",
    "プライバシーポリシーをご確認のうえ、承認してください",
    "月額 500 円",
    "This device will be registered as a trusted device.",
    "Example App will be allowed to read your mail.",
    "By continuing you accept our conditions and agreed to be billed.",
    "Your subscriptions renew.",
    // Made of words such a dialog also uses.
    "ご利用期間は1か月です。以降は自動的に継続します。",
    "次回からこの端末での確認を省略します。よろしいですか",
    "この端末を次回から確認に使用します",
    "ログイン設定を共有します",
    "設定を有効にします",
    "チェックを外すとログイン状態が保持されます",
    "Use this device to sign in next time",
    "Do you want your login to be public?",
    "Would you like to sign up?",
    "By signing in you sign up for 3 months",
    "Confirm your stay for 3 days",
    "Select 42 on your device",
  ])("leaves a dialog that also says %s to the person", (text) => {
    expect(asksOnlyToStaySignedIn(`${stay}\n${text}`)).toBe(false);
    expect(asksOnlyToStaySignedIn(`Keep me logged in\n${text}`)).toBe(false);
  });

  it("needs the text to name staying signed in", () => {
    expect(asksOnlyToStaySignedIn("設定の確認")).toBe(false);
    expect(asksOnlyToStaySignedIn("")).toBe(false);
  });

  it("takes little time for a long run of digits", () => {
    const started = performance.now();
    expect(asksOnlyToStaySignedIn(`ログイン状態が${"9".repeat(100_000)}日間保持されます`)).toBe(
      false,
    );
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("knows the buttons that only close and the links that only help", () => {
    for (const text of ["閉じる", "×", "× Close", "Cancel"]) expect(onlyCloses(text)).toBe(true);
    for (const text of ["いいえ", "No", "登録して閉じる", ""]) expect(onlyCloses(text)).toBe(false);
    for (const text of [
      "ヘルプ",
      "ログイン機能 ヘルプページへのリンク",
      "login function link to help page",
    ])
      expect(onlyHelps(text)).toBe(true);
    for (const text of ["ヘルプを見て登録", "help us", ""]) expect(onlyHelps(text)).toBe(false);
  });

  it("knows the buttons that sign in and say no yes to a question", () => {
    for (const text of ["ログイン", "ログインする", "Log in", "Sign in", "Login"])
      expect(onlySignsIn(text)).toBe(true);
    for (const text of [
      "OK",
      "はい",
      "確認",
      "次へ",
      "続ける",
      "Confirm",
      "Next",
      "Yes, stay signed in",
    ])
      expect(onlySignsIn(text)).toBe(false);
  });
});
