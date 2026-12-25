import { describe, expect, it } from "vitest";
import {
  mayAskElsewhere,
  sendsCodeAgain,
  sendsCodeHere,
  statesOtherPurpose,
} from "./own-code-page";

// What the controls and lines of a page say that takes a one-time code itself and sends it once
// its own button is pressed (ADR 0092 amendment of 2026-12-25). Synthetic texts only.
describe("the button that sends the code", () => {
  it.each([
    "SMS送信",
    "ＳＭＳ送信",
    "SMSを送信する",
    "SMSで認証コードを送信",
    "メール送信",
    "認証コード送信",
    "ワンタイムパスワードを送信",
    "Send SMS",
    "Send code",
    "Text me a code",
    "Send me an email",
  ])("is one by %j", (text) => {
    expect(sendsCodeHere(text)).toBe(true);
    expect(sendsCodeAgain(text)).toBe(false);
  });
  it.each([
    "次へ",
    "送信",
    "送信する",
    "OK 次へ",
    "Submit",
    "Send",
    "SMS",
    "SMS認証",
    "SMS再送信",
    "もう一回送信",
    "新しいコードを送信",
    "別の番号に送信",
    "コードを送り直す",
    "Send another code",
    "Send a new code",
    "Send code to a different number",
  ])("is none by %j", (text) => expect(sendsCodeHere(text)).toBe(false));
});

describe("another control of the page", () => {
  it.each([
    "再送信",
    "SMS再送信",
    "認証コードを再送する",
    "もう一度送信する",
    "もう一回送信",
    "コードを送り直す",
    "Resend code",
    "Re-send",
    "Send again",
    "Send a new code",
    "Send another code",
  ])("says that it sends a code again by %j", (text) => {
    expect(sendsCodeAgain(text)).toBe(true);
    expect(mayAskElsewhere(text)).toBe(true);
  });
  it.each([
    "新しいコードを送信",
    "別の番号に送信",
    "電話番号を変更する",
    "メールアドレスの変更はこちら",
    "メールで受け取る",
    "音声通話で認証番号を聞く",
    "コードが届きませんか？",
    "コードが届かない場合は再送信",
    "Use a different phone number",
    "Didn't get a code?",
    "Get it by email instead",
    "Call me",
    "Text me instead",
    "Get a fresh code",
    "電話番号の変更",
    "携帯電話番号の変更",
    "電話番号をお忘れの方",
    "スマートフォン",
    "変更",
    "変更する",
    "編集",
    "音声",
    "再取得",
    "Change",
    "Edit",
    "WhatsApp",
  ])("leaves the page to the person by %j", (text) => {
    expect(mayAskElsewhere(text)).toBe(true);
    expect(mayAskElsewhere(text, { link: true })).toBe(true);
  });
  it.each([
    "OK 次へ",
    "送信",
    "送信する",
    "認証する",
    "コードを確認",
    "認証コードを入力して次へ",
    "戻る",
    "キャンセル",
    "ログアウト",
    "お問い合わせ",
    "ヘルプ",
    "Submit",
    "Verify",
    "Verify code",
    "Submit code and continue",
    "Continue",
    "Cancel",
    "Back to sign in",
    "Try another way",
    "Privacy policy",
  ])("leaves it to Pateat by %j", (text) => expect(mayAskElsewhere(text)).toBe(false));
  it.each([
    "メールマガジン",
    "メールマガジンのご案内",
    "お電話でのお問い合わせ",
    "お電話でのお問い合わせはこちら",
    "スマートフォン版",
    "スマートフォンサイト",
    "暗証番号をお忘れの方",
    "会員番号・暗証番号をお忘れの方はこちら",
    "会員番号をお忘れの場合",
    "ワンタイムパスワードについて",
    "ワンタイムパスワードとは",
    "Contact us by phone",
    "Mobile app",
    "Text size",
    "Send feedback",
  ])("names another page by the link %j, and may do anything as a button", (text) => {
    expect(mayAskElsewhere(text, { link: true })).toBe(false);
    expect(mayAskElsewhere(text)).toBe(true);
  });
  it.each([
    "変更はこちら",
    "登録内容の編集",
    "音声で聞く",
    "通話で確認",
    "再取得",
    "再試行",
    "Change it",
    "Edit profile",
    "Retry",
    "Use voice",
    "WhatsApp",
  ])("may change where the code goes by the button %j", (text) =>
    expect(mayAskElsewhere(text)).toBe(true),
  );
  it.each(["会員情報の変更", "予約の変更・払戻し", "Change language", "Edit profile", "Exchange"])(
    "says nothing of a code by the link %j",
    (text) => expect(mayAskElsewhere(text, { link: true })).toBe(false),
  );
  it("tells a word of its own from a part of another", () => {
    expect(mayAskElsewhere("Exchange rates")).toBe(false);
    expect(mayAskElsewhere("Credits")).toBe(false);
  });
  it.each([
    "コードが届かない場合はこちら",
    "SMSが届かない方",
    "認証コードが届かない場合のヘルプ",
    "Help with your code",
  ])("only helps by the link %j, and may do anything as a button", (text) => {
    expect(mayAskElsewhere(text, { link: true })).toBe(false);
    expect(mayAskElsewhere(text)).toBe(true);
  });
});

describe("what a page says the code is for", () => {
  it.each([
    ["お客様情報の編集には、ワンタイムパスワードの入力が必要です。"],
    ["新しいパスワードを決めるために、認証コードを入力してください。"],
    ["カード番号を表示するには認証コードを送信してください"],
    ["カード番号を", "表示するには認証コードが必要です。"],
    ["安全のため、住所を編集する際は認証が必要です。"],
    ["明細をダウンロードする前に、ご本人様確認を行います。"],
    ["カード番号表示用の認証コードを送信します。"],
    ["To view your card number, enter the code we send to your phone."],
    ["We will send a code to your phone to show your full card number."],
    ["Enter the code to edit your profile"],
    ["Before exporting your data, confirm it's you."],
    ["We'll text you a code so you can manage your cards."],
    ["Sign in to view your statement"],
    ["明細を見にログインするには、認証コードを入力してください。"],
    ["カード番号の表示とマイページへのログインのため、認証を行います。"],
    ["明細照会のため、マイページにログインします。"],
    ["新しいパスワードを入力するため、認証コードを送信します。"],
    ["端末の登録のため、認証コードを入力してください。"],
    ["新しいサービスの利用を開始するため、認証を行います。"],
    ["新しいサービスのため、認証を行います。"],
    ["サービスの利用を開始するため、認証を行います。"],
    ["ご利用開始のため、認証コードを入力してください。"],
    ["第三者に送金するため、認証コードを入力してください。"],
    ["カード番号表示をご利用いただくには、認証が必要です。"],
    ["Sign in to example.com to view your statement"],
    ["To use a new password, enter the code."],
    ["To use a new login password, enter the code."],
    ["ご利用手続きを開始するため、認証コードを入力してください。"],
    ["To add a new device, enter the code."],
    ["To read messages, enter the code."],
  ])("is another purpose: %j", (...lines) => expect(statesOtherPurpose(lines)).toBe(true));
  it.each([
    [
      "ご登録済みの電話番号にワンタイムパスワードを送信します。",
      "「SMS送信」ボタンを押してください。",
    ],
    ["ご登録の電話番号には、認証コードをSMSで送信します。"],
    ["ログインするには、認証コードを入力してください。"],
    ["ご本人様確認のため、ワンタイムパスワードを送信します。"],
    ["安全にご利用いただくため、追加認証を行います。"],
    ["お客様の大切な情報をお守りするため、2段階認証が必要です。"],
    ["ワンタイムパスワードを受信するために「SMS送信」を押してください。"],
    ["このため、コードの入力が必要です。"],
    ["STEP1で受信したワンタイムパスワードを入力後、「OK 次へ」ボタンを押してください。"],
    ["ご利用の認証コードを入力してください。"],
    ["We will send a one-time password to your phone. Press Send SMS."],
    ["To continue, enter the code we send to your phone number."],
    ["To verify your identity we'll send a code to +81 •••• 34"],
    ["Log in to Example"],
    ["To finish signing in to Example, press Send code."],
    ["To help keep your account safe, we will text you a code."],
    ["To make sure it's you, enter the code."],
    ["You need to enter the code before you can continue."],
    ["マイページにログインするには、認証コードを入力してください。"],
    ["会員サイトへのログインのため、認証コードを送信します。"],
    ["example.comへログインするには、認証コードを入力してください。"],
    ["なりすましを防ぐため、ご本人様確認を行います。"],
    ["なりすまし対策のため、認証コードを送信します。"],
    ["第三者による不正ログインを防止するため、認証コードを送信します。"],
    ["いつもと異なる端末からのログインのため、認証コードを送信します。"],
    ["新しい端末でログインするには、認証コードを入力してください。"],
    ["新しい端末からのログインのため、認証コードを送信します。"],
    ["新しいご利用環境からのログインのため、認証コードを送信します。"],
    ["新しい認証コードを受信するには、「SMS送信」を押してください。"],
    ["ログインを開始するため、認証コードを送信します。"],
    ["認証コードの期限切れのため、最初から行ってください。"],
    ["Sign in to example.com"],
    ["To sign in to login.example.com, enter the code."],
    ["To prevent fraud, we will text you a code."],
    ["To prevent unauthorized access, enter the code."],
    ["The code may take a few minutes to arrive."],
    ["To sign in on a new device, enter the code."],
    ["Message and data rates may apply to messages."],
  ])("is the sign-in: %j", (...lines) => expect(statesOtherPurpose(lines)).toBe(false));

  it.each([
    ["マイ予約", "マイ予約をご利用いただくには、認証コードの入力が必要です。"],
    [
      "ワンタイムパスワード入力｜マイ予約",
      "安全にマイ予約をご利用いただくために、認証を行います。",
    ],
    ["マイ 予約 - ログイン", "「マイ予約」をご利用いただくには、認証が必要です。"],
  ])("is the use of the site %j calls itself: %j", (name, line) => {
    expect(statesOtherPurpose([line], [name])).toBe(false);
    expect(statesOtherPurpose([line], ["ログイン", ""])).toBe(true);
  });
  it.each([
    ["マイ予約", "予約をご利用いただくには、認証が必要です。"],
    ["マイ予約", "マイ予約の明細をご利用いただくには、認証が必要です。"],
    ["マイ予約", "マイ予約を解約いただくには、認証が必要です。"],
  ])("is another purpose on the site %j: %j", (name, line) =>
    expect(statesOtherPurpose([line], [name])).toBe(true),
  );
});
