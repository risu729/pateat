import { describe, expect, it } from "vitest";
import { trustDeclined } from "./trust-choice";

describe("a choice whether the site should know this browser again (ADR 0092 amendment of 2026-12-25)", () => {
  it.each([
    ["端末（ブラウザ）登録 必須", "登録する", "登録しない"],
    [
      "端末の登録",
      "登録する（次回からワンタイムパスワードを省略します）",
      "登録しない（共用の端末の場合）",
    ],
    ["", "この端末を記憶する", "この端末を記憶しない"],
    ["", "Trust this browser", "Don't trust this browser"],
    ["", "Remember this computer", "Do not remember this computer"],
    ["この端末は共用ですか？共用でなければ端末を登録します", "登録する", "登録しない"],
    ["端末登録", "登録する", "\n登録しない\n次回もメールでお送りします"],
    ["端末登録", "登録を希望する", "登録を希望しない"],
    ["ブラウザ", "信頼する", "信頼しない"],
    ["端末登録", "登録する", "登録しない（次回もメールでお送りします）"],
    ["端末登録（ワンタイムパスワードの省略）", "登録する", "登録しない"],
  ])("finds the option that declines: %s / %s / %s", (caption, agree, decline) => {
    expect(trustDeclined(caption, [agree, decline])).toBe(1);
    expect(trustDeclined(caption, [decline, agree])).toBe(0);
  });

  it.each([
    ["no device named", "会員登録", "登録する", "登録しない"],
    ["a newsletter", "この端末でメールマガジンを登録", "登録する", "登録しない"],
    ["other devices", "他の端末の登録", "登録する", "登録しない"],
    ["removing the registration", "端末の登録を解除", "はい", "いいえ"],
    ["a card saved", "このブラウザにカードを保存", "保存する", "保存しない"],
    ["two that agree", "端末登録", "30日間登録する", "ずっと登録する"],
    ["two that decline", "端末登録", "今回は登録しない", "登録しない"],
    ["an option that says neither", "端末登録", "登録する", "あとで"],
    ["a verb the options alone lack", "", "この端末を登録する", "いいえ"],
    ["a yes or no", "この端末を登録しますか？", "はい", "いいえ"],
    ["a yes or no in English", "Remember this device?", "Yes", "No"],
    ["a yes or no whose no registers", "端末の登録を省略しますか", "はい", "いいえ"],
    ["a verb without its object", "このデバイスを保存", "する", "しない"],
    ["never asking again", "", "Never ask, trust this browser", "Trust this browser once"],
    ["a browser not trusted", "", "Not a trusted browser", "Don't trust this browser"],
    [
      "an option that declines and agrees",
      "端末登録",
      "登録しないと次回も認証が必要なので登録する",
      "登録する",
    ],
    ["an option for a device not trusted", "", "信頼しない端末として登録する", "端末を登録する"],
    ["a passkey", "この端末にパスキーを登録", "登録する", "登録しない"],
    ["a password saved", "このブラウザにパスワードを保存", "保存する", "保存しない"],
    ["the terms", "端末の登録と利用規約への同意", "登録する", "登録しない"],
    ["a delivery address", "お届け先をこの端末に保存", "保存する", "保存しない"],
    ["an account", "Save your account on this device", "Save", "Don't save"],
    ["other devices kept", "", "Stay signed in on all devices and remember them", "No"],
  ])("leaves %s to the person", (_, caption, first, second) => {
    expect(trustDeclined(caption, [first, second])).toBeUndefined();
    expect(trustDeclined(caption, [second, first])).toBeUndefined();
  });
});
