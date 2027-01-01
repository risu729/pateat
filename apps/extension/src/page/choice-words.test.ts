import { describe, expect, it } from "vitest";
import {
  namesActBeside,
  namesOtherTask,
  namesPaid,
  remembersBrowser,
  saysChoicesAsked,
  saysChoicesGoWell,
  saysChoicesWrong,
  saysTheseWrong,
  sendsChoices,
  withoutLoginStep,
  withoutMemberChange,
  withoutOwnTask,
} from "./choice-words";
import { bodyNamesOtherPurpose, namesOtherPurpose } from "./identity-words";

describe("a button that sends the choices", () => {
  it.each(["認証", "認証する", "送信する", "次へ進む", "次へ", "ＯＫ", "Verify", "Submit"])(
    "may say %s",
    (text) => {
      expect(sendsChoices(text, false)).toBe(true);
      expect(sendsChoices(text, true)).toBe(true);
    },
  );

  it.each(["ログイン", "ログインする", "サインイン", "認証してログイン", "Log in", "Sign in"])(
    "says %s during a login alone",
    (text) => {
      expect(sendsChoices(text, true)).toBe(true);
      expect(sendsChoices(text, false)).toBe(false);
    },
  );

  it.each(["確定", "登録する", "認証して送金", "振込を実行", "Pay", "Next step", "ヘルプ", ""])(
    "is none that says %s",
    (text) => expect(sendsChoices(text, true)).toBe(false),
  );
});

describe("another button beside the choices", () => {
  it.each([
    "戻る",
    "キャンセル",
    "クリア",
    "選択をクリア",
    "選択を取り消す",
    "再送信",
    "ワンタイムパスワードを再発行する",
    "メールを再送する",
    "ヘルプ",
    "Clear",
    "Clear selection",
    "Reset",
    "Resend",
    "Resend code",
    "Send a new code",
    "Back",
  ])("is for the same task when it says %s", (text) => expect(namesOtherTask(text)).toBe(false));

  it.each([
    "退会する",
    "登録を解除する",
    "カードを再発行",
    "お客様情報の変更",
    "注文を確定する",
    "Delete account",
    "Send money to a new payee",
    "Cancel membership",
  ])("names a purpose of its own when it says %s", (text) =>
    expect(namesOtherTask(text)).toBe(true),
  );
});

describe("a text of a login's step", () => {
  it.each([
    "2段階認証",
    "ワンタイムパスワード認証",
    "Two-factor authentication",
    "Sign in",
    "二段階認証のため、画像を選択してください",
  ])("is the login's when it says %s", (text) =>
    expect(namesOtherPurpose(withoutLoginStep(text))).toBe(false),
  );
  it.each([
    "2段階認証の設定",
    "二段階認証を解除します",
    "二段階認証を無効にします",
    "Turn off two-factor authentication",
    "Disable two-step verification",
    "退会手続き",
    "会員登録",
  ])("names another purpose when it says %s", (text) =>
    expect(namesOtherPurpose(withoutLoginStep(text))).toBe(true),
  );
});

describe("a title or a section's heading after a login", () => {
  it.each([
    "お客様情報の確認・変更",
    "マイページ 会員情報の変更手続き",
    "お客さま情報の照会／変更",
    "会員情報変更",
    "登録情報変更",
    "ご登録内容の変更",
    "プロフィールの編集",
    "Edit your profile",
    "View and update account details",
  ])("may name a plain change of the member's data: %s", (text) => {
    expect(namesOtherPurpose(text)).toBe(true);
    expect(namesOtherPurpose(withoutMemberChange(text))).toBe(false);
  });
  it.each([
    "会員情報の変更・退会",
    "会員情報の削除",
    "お客様情報の変更を確定",
    "会員情報変更（メールアドレス）",
    "お客様情報の変更内容の確認",
    "会員情報の変更の完了",
    "メールアドレスの変更",
    "パスワードの変更",
    "会員種別の変更",
    "振込先情報の変更",
    "アカウントの変更",
    "Change your email address",
    "Update your profile or close your account",
  ])("may name nothing else: %s", (text) =>
    expect(namesOtherPurpose(withoutMemberChange(text))).toBe(true),
  );
});

describe("what a page says of its password", () => {
  it.each([
    "ご登録のメールアドレスにワンタイムパスワードを送信しました",
    "ご登録いただいているメールアドレスへ、ワンタイムパスワードを発行いたしました",
    "有効期限が切れた場合は、ワンタイムパスワードを再発行してください",
    "有効期限を過ぎると失効します",
    "メールが届かない場合は、迷惑メール設定をご確認ください",
    "「@mail.example」からのメールを受信できるように設定してください",
    "もう一度押すと、選択が解除されます",
    "選択する順番は問いません",
    "Select the pictures in any order",
    "The order does not matter",
    "Never share this code with anyone",
    "画面を閉じるとワンタイムパスワードは無効になります",
    "以前のパスワードは無効となります",
    "再発行すると、以前のパスワードは無効になります",
    "以前に発行したワンタイムパスワードは失効します",
    "メールアドレスを変更された方は、こちらからお手続きください",
    "携帯電話の機種を変更した場合は、メールの受信をご確認ください",
    "If you have changed your email address, contact us",
    "If it does not arrive, request a new code",
  ])("is no other purpose: %s", (text) =>
    expect(bodyNamesOtherPurpose(withoutOwnTask(text))).toBe(false),
  );

  it.each([
    "退会するにはワンタイムパスワードが必要です",
    "ワンタイムパスワードの確認後、カードを再発行します",
    "有効期限の切れたカードの再発行には確認が必要です",
    "選択したサービスを解除します",
    "ご登録のメールアドレスを変更します",
    "メールアドレスを変更する方は、画像を選択してください",
    "変更された内容を保存します",
    "ご利用中のカードは無効となり、再発行します",
    "カードを再発行すると、以前のパスワードは無効になります",
    "メールアドレスの変更を完了するため、画像を選択してください",
    "Your account will be deleted",
    "Select the pictures to place your order",
  ])("does not hide another one: %s", (text) =>
    expect(bodyNamesOtherPurpose(withoutOwnTask(text))).toBe(true),
  );

  it.each([
    "ワンタイムパスワードの有効期限は10分です",
    "有効期限を過ぎると無効になります",
    "10分を経過すると無効となります",
    "有効期限が切れた場合は再発行してください",
    "3回間違えるとアカウントがロックされます",
    "画面を閉じるとワンタイムパスワードは無効になります",
    "以前のパスワードは無効となります",
    "The one-time password is valid for 10 minutes",
    "If the code has expired, request a new one",
  ])("is no refusal: %s", (text) => expect(saysChoicesWrong(text)).toBe(false));

  it.each([
    "ワンタイムパスワードが正しくありません",
    "選択した画像が一致しません",
    "ワンタイムパスワードの有効期限が切れました",
    "ワンタイムパスワードは無効です",
    "入力回数を超えたため、ワンタイムパスワードは無効になります",
    "認証に失敗しました",
    "あと2回間違えるとロックされます",
    "The one-time password is incorrect",
    "Your code has expired",
  ])("is a refusal: %s", (text) => expect(saysChoicesWrong(text)).toBe(true));

  it.each([
    "認証しています。しばらくお待ちください。",
    "認証に成功しました",
    "認証が完了しました",
    "ワンタイムパスワードを送信しました",
    "Verifying…",
    "Please wait",
  ])("goes well: %s", (text) => {
    expect(saysChoicesGoWell(text)).toBe(true);
    expect(saysTheseWrong(text)).toBe(false);
  });
  it.each(["認証に失敗しました", "画像が正しくありません", "The code is incorrect"])(
    "was wrong: %s",
    (text) => {
      expect(saysChoicesGoWell(text)).toBe(false);
      expect(saysTheseWrong(text)).toBe(true);
    },
  );
  it("was not wrong for a warning against fraud", () => {
    expect(saysChoicesWrong("不正送金にご注意ください。")).toBe(false);
    expect(saysChoicesWrong("不正な送金のため、認証できません")).toBe(true);
  });
  it("was not wrong for what fails besides", () =>
    expect(saysTheseWrong("メンテナンスのためご利用できません")).toBe(false));

  it("may be told in an alert", () => {
    expect(saysChoicesAsked("ワンタイムパスワードを送信しました")).toBe(true);
    expect(saysChoicesAsked("ワンタイムパスワードに誤りがあります")).toBe(false);
    expect(saysChoicesAsked("Your session ends soon")).toBe(false);
  });

  it("may offer to know the browser again", () => {
    expect(remembersBrowser("次回から省略する")).toBe(true);
    expect(remembersBrowser("Remember this browser")).toBe(true);
    expect(remembersBrowser("I agree to the terms")).toBe(false);
  });
});

describe("a text beside the page's content", () => {
  it.each([
    "認証が完了すると、振込が実行されます。",
    "ご注文を確定します",
    "この操作で退会が完了します",
    "データを削除します",
    "不正送金にご注意のうえ、振込を実行してください",
    "不正送金にご注意ください、認証後に送金します",
    "送金にご注意ください",
    "Cookieを使ってご注文を確定します",
    "Cookieと会員データを削除します",
    "Cookieとすべてのデータを削除します。",
    "認証するとCookieと保存済みファイルを削除します。",
    "会員データとCookieを削除します",
    "Cookieを使用し、退会を完了します",
    "Accept cookies and delete your account",
    "Delete cookies and your account",
    "Beware of fraudulent transfers and confirm the transfer",
    "Beware of transfers",
    "Your account will be deleted",
  ])("names an act: %s", (text) => expect(namesActBeside(text)).toBe(true));
  it.each([
    "お困りの方へ",
    "サービス停止のお知らせ",
    "Cookieはブラウザの設定で削除できます",
    "当サイトではクッキーを使用しています。",
    "You can delete cookies in your browser.",
    "不正送金にご注意ください。",
    "フィッシング詐欺にご注意ください",
    "【重要】フィッシング詐欺による不正送金にご注意ください",
    "※不正送金の被害が急増していますので、ご注意ください。",
    "Beware of fraudulent transfers",
    "Please be aware of phishing emails and unauthorized payments.",
    "ワンタイムパスワードを再発行できます",
  ])("names none: %s", (text) => expect(namesActBeside(text)).toBe(false));
  it("says of an amount that it is paid, or not", () => {
    for (const text of ["送金額 12,000円", "合計 ¥12,000", "ご請求 300円", "Total $5"])
      expect(namesPaid(text)).toBe(true);
    for (const text of ["残高 3,000円", "3,000円分のポイント"]) expect(namesPaid(text)).toBe(false);
  });

  it.each([
    "Cookieを確認後、メールアドレスを変更します。",
    "Cookieを使い、カードを停止します。",
    "Cookieを使用し、カードを停止します。",
    "Accept cookies and delete your profile.",
    "Delete cookies and your profile",
    "Cookies: your password will be changed.",
  ])("keeps what a sentence on cookies says besides: %s", (text) =>
    expect(namesOtherPurpose(withoutOwnTask(text))).toBe(true),
  );
  it.each([
    "Cookieはブラウザの設定で削除できます",
    "Cookieの設定を変更できます",
    "This site uses cookies.",
  ])("leaves out what a site says of its cookies: %s", (text) =>
    expect(namesOtherPurpose(withoutOwnTask(text))).toBe(false),
  );
});
