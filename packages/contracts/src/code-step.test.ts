import { describe, expect, it } from "vitest";
import {
  allowsCode,
  asksForPicture,
  labelsPicture,
  namedAsPicture,
  agreesToSend,
  asksForCode,
  asksForCodeDestination,
  codeHeading,
  codeWasSent,
  declinesToSend,
  goesBackLabel,
  goesOnToCode,
  mayHoldCode,
  namedAsCode,
  namedAsOther,
  namesCodeInput,
  namesOtherCode,
  namesOtherValue,
  pageAsksForPicture,
  observationAsksForCode,
  asksForCodeLabel,
  sendsCodeLabel,
} from "./code-step";
import { codeDestinationRefusal } from "./email-code";
import type { LoginRecipe } from "./login/route-schema";
import type { LoginObservation } from "./observation";

describe("an input that names a one-time code as what it takes (ADR 0029 amendment of 2026-12-25)", () => {
  it.each([
    ["認証コード"],
    ["", "認証コード"],
    ["確認コード 必須", "6桁の数字"],
    ["ワンタイムパスワード"],
    ["Enter your verification code"],
    ["One-time password"],
    ["One-time PIN"],
    ["One-time verification password"],
    ["ワンタイムパスコード"],
    ["OTP"],
  ])("takes %j %j", (...texts) => {
    expect(namesCodeInput(texts.filter((text) => text !== undefined))).toBe(true);
  });

  it.each([
    ["メールアドレス"],
    ["認証コードを受け取るメールアドレス"],
    ["パスワードまたはワンタイムパスワード"],
    ["Email", "We'll send a verification code"],
    ["Email", "Verification code"],
    ["Login", "Code client"],
    ["Login code"],
    ["お客さま認証番号"],
    ["お客様番号", "認証番号"],
    ["契約者番号または認証コード"],
    ["暗証番号またはワンタイムパスワード"],
    ["Member number or verification code"],
    ["PIN or one-time code"],
    ["Password or one-time code"],
    ["User ID or OTP"],
    ["Security code"],
    ["お客様コード"],
    ["お客様認証コード"],
    ["お客さま確認コード"],
    ["契約者確認コード"],
    ["企業認証コード"],
    ["Customer authentication code"],
    ["UserID or OTP"],
    ["Login", "Verification code"],
    ["Passcode or one-time code"],
    ["パスコードまたは認証コード"],
    ["ログイン名または確認コード"],
    ["Telephone / OTP"],
  ])("does not take %j %j", (...texts) => {
    expect(namesCodeInput(texts.filter((text) => text !== undefined))).toBe(false);
  });
});

describe("an input whose name says a one-time code (ADR 0035 amendment of 2026-12-25)", () => {
  it.each([
    "authCode",
    "authcode",
    "auth_cd",
    "loginForm.authenticationCode",
    "user[verification_code]",
    "ninshoCode",
    "kakuninCd",
    "smsCode",
    "smsCode1",
    "OTP",
    "otpInput",
    "oneTimePassword",
    "one-time-pin",
  ])("takes %s", (name) => {
    expect(namedAsCode([name, ""])).toBe(true);
    expect(namedAsOther([name, ""])).toBe(false);
  });

  it.each([
    "",
    "code",
    "authCodeMail",
    "mailCode",
    "securityCode",
    "confirmPassword",
    "postalCode",
    "couponCode",
    "email",
    "hotp",
    "author",
  ])("does not take %j", (name) => {
    expect(namedAsCode([name, ""])).toBe(false);
  });

  it.each([
    ["stockCode", true],
    ["search_box", true],
    ["zip1", true],
    ["code", false],
    ["mailCode", false],
    ["pin", false],
  ])("tells another short number by its name: %s", (name, other) => {
    expect(namedAsOther([name, ""])).toBe(other);
  });
});

describe("a label that names something else (ADR 0035 amendment of 2026-12-25)", () => {
  it.each([
    "会員番号",
    "会員 番号",
    "お客様認証コード",
    "郵便番号",
    "〒",
    "郵便番号を入力してください。",
    "クーポンコード",
    "招待コード",
    "紹介コード",
    "予約確認コード",
    "ご予約の番号",
    "銘柄コード",
    "暗証番号",
    "合言葉",
    "乱数表",
    "マイナンバー",
    "フリガナ",
    "お振込金額",
    "数量",
    "Quantity",
    "ZIP code",
    "Postal code",
    "Post code",
    "Coupon",
    "Promo code",
    "Invitation code",
    "Booking reference",
    "Reservation confirmation code",
    "Please enter your booking reference.",
    "Order number",
    "予約確認コードを入力してください。",
    "Customer verification code",
  ])("names another number or code: %s", (text) => {
    expect(namesOtherCode(text)).toBe(true);
    expect(namesOtherValue(text)).toBe(true);
  });

  it.each([
    "メールアドレス",
    "認証コードを受け取るメールアドレス",
    "お客さま情報",
    "Password or one-time code",
    "Email",
    "Email address for the verification code",
  ])("names another value: %s", (text) => {
    expect(namesOtherCode(text)).toBe(false);
    expect(namesOtherValue(text)).toBe(true);
  });

  it.each([
    "",
    "半角英数字",
    "6桁の番号",
    "メールに届いた番号",
    "Eメールの認証コード",
    "メールでお送りした6桁の数字",
    "携帯電話番号に届いた認証番号",
    "認証番号",
    "ご登録いただいているEメールアドレス宛に認証コードを記載したメールをお送りいたしました。入力欄に認証コードをご入力のうえ、「閲覧」ボタンを押下してください。",
    "携帯電話番号(下4桁1234)に認証コードを送信しました。コードを入力してください。",
    "メールが届かない場合は、迷惑メールフォルダをご確認ください。",
    "Enter your verification code",
    "Enter the 6-digit number",
    "Code sent to your email address",
    "Email verification code",
    "Check your email.",
  ])("names nothing else: %j", (text) => {
    expect(namesOtherCode(text)).toBe(false);
    expect(namesOtherValue(text)).toBe(false);
  });
});

describe("a button that leaves a page's task (ADR 0035 amendment of 2026-12-25)", () => {
  it.each([
    "戻る",
    "前の画面に戻る",
    "キャンセル",
    "取消",
    "ログアウト",
    "< Back",
    "Cancel",
    "Sign out",
  ])("is %s", (text) => {
    expect(goesBackLabel(text)).toBe(true);
  });
  it.each(["次へ", "確認する", "閲覧", "Next", "Continue", "Verify", ""])("is not %j", (text) => {
    expect(goesBackLabel(text)).toBe(false);
  });
});

describe("a heading that asks for a one-time code (ADR 0029 amendment of 2026-12-24)", () => {
  it.each([
    "ワンタイムパスワード送付用メールアドレス選択",
    "確認コードの送信先を選択してください",
    "認証コードの受取方法をお選びください",
    "Choose how to get your verification code",
    "Where should we send your one-time code?",
    "Select where to receive the OTP",
    "How would you like to receive your verification code?",
  ])("asks where to send the code in %s", (text) => {
    expect(codeHeading(text)).toBe("destination");
  });

  it.each([
    "ワンタイムパスワードの入力",
    "ﾜﾝﾀｲﾑﾊﾟｽﾜｰﾄﾞの入力",
    "ワンタイム・パスワードを入力",
    "確認 コードを入力",
    "メールに届いた認証コードを入力",
    "OTP入力",
    "Enter your verification code",
    "Enter the one-time passcode we sent",
    "Enter OTP",
    "Enter your one-time security code",
    "Enter your verification code to help us protect your account",
  ])("asks to enter the code in %s", (text) => {
    expect(codeHeading(text)).toBe("enter");
  });

  it.each([
    // Names the code only, or another task with it.
    "ワンタイムパスワード",
    "ワンタイムパスワードの送付先メールアドレス変更",
    "ワンタイムパスワードの設定",
    "ワンタイムパスワード（トークン）のお申し込み",
    "ワンタイムパスワードの入力について",
    "ワンタイムパスワードの入力方法",
    "ワンタイムパスワードとは？",
    "Verification codes",
    "Change where to get your verification code",
    "Set up how you receive verification codes",
    "How to get your verification code",
    "How we deliver verification codes",
    "Get one-time passwords in the app: how it works",
    // No one-time code: a card's, an order's, or none.
    "セキュリティコードを入力",
    "Enter your security code",
    "Enter your confirmation code",
    "Enter your promo code",
    "お届け先を選択",
    "端末情報の登録",
    "ログアウト",
    "",
  ])("asks nothing in %s", (text) => {
    expect(codeHeading(text)).toBeUndefined();
  });
});

describe("a page that asks for a one-time code", () => {
  it("needs an input for a code it asks to enter, not for where to send it", () => {
    expect(asksForCode(["ワンタイムパスワードの入力"], () => false)).toBe(false);
    expect(asksForCode(["ワンタイムパスワードの入力"], () => true)).toBe(true);
    expect(asksForCode(["ワンタイムパスワード送付用メールアドレス選択"], () => false)).toBe(true);
    expect(asksForCode(["マイページ"], () => true)).toBe(false);
  });

  const page: LoginObservation = {
    version: 1,
    origin: "https://bank.example",
    path: "/risk",
    language: "ja",
    complete: true,
    title: "Example Bank | リスクベース認証",
    candidates: [
      { id: "c1", role: "link", target: { by: "text", value: "ログアウト" }, label: "ログアウト" },
    ],
  };
  it("takes any input a code may go in, and no other", () => {
    for (const input of [
      { role: "text" },
      { role: "text", maxLength: 1 },
      { role: "text", maxLength: 6, autocomplete: "off" },
      { role: "password", maxLength: 6 },
      { role: "tel", maxLength: 6, autocomplete: "one-time-code" },
      { role: "tel", maxLength: 20, autocomplete: "off" },
      { role: "number" },
    ] as const)
      expect(mayHoldCode(input)).toBe(true);
    for (const input of [
      { role: "email" },
      { role: "button" },
      { role: "text", maxLength: 3 },
      { role: "text", maxLength: 50 },
      { role: "tel", maxLength: 3 },
      { role: "text", autocomplete: "username" },
      { role: "password", autocomplete: "current-password" },
    ] as const)
      expect(mayHoldCode(input)).toBe(false);
  });
  it("reads a described page's headings and code input, never its title", () => {
    expect(observationAsksForCode(page)).toBe(false);
    expect(
      observationAsksForCode({
        ...page,
        headings: ["ワンタイムパスワード送付用メールアドレス選択"],
      }),
    ).toBe(true);
    const entry = { ...page, headings: ["ワンタイムパスワードの入力", "端末情報の登録"] };
    expect(observationAsksForCode(entry)).toBe(false);
    // A text input of 6 characters, which only the judge may name a code field.
    expect(
      observationAsksForCode({
        ...entry,
        candidates: [
          ...page.candidates,
          {
            id: "c2",
            role: "text",
            target: { by: "id", value: "form01" },
            label: "ワンタイム 必須 パスワード",
            maxLength: 6,
          },
        ],
      }),
    ).toBe(true);
    expect(observationAsksForCode({ ...page, title: "確認コードの送信先を選択" })).toBe(false);
  });
});

describe("a page that asks where to send a sign-in's code (ADR 0092 amendment of 2026-12-24)", () => {
  const heading = "ワンタイムパスワード送付用メールアドレス選択";
  it("asks by a heading, with no heading or title of a payment or change", () => {
    expect(asksForCodeDestination([heading], "ゆうちょダイレクト")).toBe(true);
    expect(asksForCodeDestination(["Choose where to get your verification code"])).toBe(true);
    expect(asksForCodeDestination(["ワンタイムパスワードの入力"])).toBe(false);
    expect(asksForCodeDestination([heading, "振込先の確認"])).toBe(false);
    expect(asksForCodeDestination([heading], "Confirm your payment")).toBe(false);
  });

  it.each([
    "次へ",
    "次へ進む",
    "次へ ＞",
    "送信する",
    "認証コードを送信",
    "コードを送信",
    "ワンタイムパスワードを送付",
    "Next",
    "Send code",
    "Send one-time password",
  ])("goes on with %s", (text) => expect(goesOnToCode(text)).toBe(true));
  it.each(["戻る", "ログアウト", "アドレスを登録", "次回から表示しない", "Try another way", ""])(
    "does not go on with %j",
    (text) => expect(goesOnToCode(text)).toBe(false),
  );
  it("tells the answers of a question apart", () => {
    for (const text of ["はい", "OK", "Yes", "送信する"]) expect(agreesToSend(text)).toBe(true);
    for (const text of ["いいえ", "キャンセル", "No", "Cancel"]) {
      expect(declinesToSend(text)).toBe(true);
      expect(agreesToSend(text)).toBe(false);
    }
  });

  const next = {
    id: "c5",
    role: "link" as const,
    target: { by: "text" as const, value: "次へ" },
    label: "次へ",
  };
  it("refuses a page with a field or another heading, and a button that does not only go on", () => {
    const page = { candidates: [next], headings: [heading] };
    expect(codeDestinationRefusal(page, next)).toBe(false);
    expect(codeDestinationRefusal(page, { ...next, role: "button" })).toBe(false);
    expect(codeDestinationRefusal({ ...page, headings: ["端末情報の登録"] }, next)).toBe(true);
    const named = { ...next, target: { by: "id" as const, value: "next" } };
    expect(codeDestinationRefusal(page, named)).toBe(false);
    expect(codeDestinationRefusal(page, { ...named, label: "アドレスを変更" })).toBe(true);
    const { label: _label, ...unnamed } = named;
    expect(codeDestinationRefusal(page, unnamed)).toBe(true);
    expect(codeDestinationRefusal(page, { ...next, role: "checkbox" })).toBe(true);
    const field = { id: "c6", role: "tel" as const, target: { by: "id" as const, value: "tel" } };
    expect(codeDestinationRefusal({ ...page, candidates: [next, field] }, next)).toBe(true);
  });

  it("takes a code as sent by its page's words, or after a choice of where it goes or a link", () => {
    const base = { handlers: [] } as unknown as LoginRecipe;
    const chosen = {
      handlers: [{ kind: "code-destination", path: "/a", target: next.target, channel: "email" }],
    } as unknown as LoginRecipe;
    expect(codeWasSent(base, "sent")).toBe(true);
    expect(codeWasSent(base, "")).toBe(false);
    expect(codeWasSent(chosen, "")).toBe(true);
    expect(codeWasSent(chosen, undefined)).toBe(true);
    expect(codeWasSent(chosen, "authenticator")).toBe(false);
    const mailed = {
      handlers: [{ kind: "email-code", path: "/a", target: next.target }],
    } as unknown as LoginRecipe;
    expect(codeWasSent(mailed, "")).toBe(true);
    expect(codeWasSent(mailed, "authenticator")).toBe(false);
    const linked = { handlers: [{ kind: "link", path: "/a" }] } as unknown as LoginRecipe;
    expect(codeWasSent(linked, "")).toBe(true);
    expect(codeWasSent(linked, "authenticator")).toBe(false);
  });
});

describe("the label of an input that only its name says is a code's", () => {
  it.each([
    "",
    "認証コード ：",
    "半角数字",
    "半角英数字6文字以内",
    "6桁の番号",
    "数字6桁を入力してください",
    "例：123456",
    "メールに届いた番号",
    "メールでお送りした6桁の数字",
    "お届けしたコード",
    "Eメールの認証コード",
    "ご本人確認",
    "セキュリティコード（必須）",
    "6 digits",
    "6-digit code",
    "Enter the code we sent you",
    "XXXXXX",
    "e.g. 123456",
    "メールが届かない場合は、迷惑メールフォルダをご確認ください。",
  ])("lets it take one: %j", (text) => expect(allowsCode(text)).toBe(true));

  it.each([
    "画像認証",
    "合言葉",
    "合言葉を入力してください。",
    "乱数表",
    "マイナンバー",
    "フリガナ",
    "ふりがな",
    "おなまえ",
    "金額",
    "数量",
    "企業コード",
    "Nickname",
    "Tracking code",
  ])("does not: %s", (text) => expect(allowsCode(text)).toBe(false));
});

describe("a picture's characters, as a CAPTCHA asks for them", () => {
  it.each([
    "画像に表示されている認証コード",
    "画像認証",
    "表示されている文字を入力してください",
    "Enter the verification code shown in the image",
    "Type the characters you see in the picture",
    "CAPTCHA",
    "Kaptcha",
  ])("are asked for by %s", (text) => {
    expect(asksForPicture(text)).toBe(true);
    expect(labelsPicture(text)).toBe(true);
  });

  it.each([
    "認証コードをメールで送信しました。",
    "SMSに表示されている認証コード",
    "SMSに表示された数字",
    "認証アプリに表示されている数字",
    "認証器に表示されている数字",
    "Enter the characters shown on your hardware token",
    "SMSでお送りしたメッセージに表示されている数字",
    "スマートフォンの画面に表示されている数字",
    "Protected by reCAPTCHA. Enter your verification code.",
    "Your profile picture. Enter your verification code.",
    "プロフィール画像を変更しました。認証コードを入力してください。",
  ])("are not by %s", (text) => expect(asksForPicture(text)).toBe(false));

  it.each([
    "画像に表示されている認証コードを入力してください。",
    "本人確認\n表示されている文字をご記入ください",
    "Sign in. Type the characters you see in the picture.",
    "画像に表示されている認証コードを\n入力してください。",
    "Verification code shown in the image:",
    "Copy the verification code from the image.",
    "画像認証\n認証コードを入力してください。",
    "SMS送信のため、表示されている文字を入力してください。",
  ])("are a page's by %j", (text) => expect(pageAsksForPicture(text)).toBe(true));

  it.each([
    "認証コードを入力してください。\n画像・文字等の無断転載を禁じます",
    "Enter your verification code. All text and images are ours.",
    "認証コードを入力してください。\n画像と文字のサイズ変更",
    "認証コードを入力してください。\n画像・文章・文字は当社に帰属します",
    "Enter your verification code. Images, logos and text belong to us.",
    "登録番号を入力してください\n画像はイメージです",
  ])("are not a page's by %j", (text) => expect(pageAsksForPicture(text)).toBe(false));

  it("tie an input to them by its label or its name", () => {
    expect(labelsPicture("画像")).toBe(true);
    expect(labelsPicture("認証コード")).toBe(false);
    expect(namedAsPicture(["captchaCode", ""])).toBe(true);
    expect(namedAsPicture(["", "imageAuthCode"])).toBe(true);
    expect(namedAsPicture(["j_kaptcha"])).toBe(true);
    expect(namedAsPicture(["authCode", "verifyCode"])).toBe(false);
  });
});

describe("a control whose text names a code and sending it (ADR 0035 amendment of 2026-12-25)", () => {
  it.each([
    "認証コードを送信する",
    "認証コードを再送信",
    "コードを送信",
    "コードを再送する",
    "SMSで認証コードを受け取る",
    "ワンタイムパスワードをメールで送信",
    "確認コードを送付",
    "Send code",
    "Resend code",
    "Send the code again",
    "Send verification code",
    "Send me a one-time password",
    "Get verification code by email",
  ])("sends one in %j", (text) => expect(sendsCodeLabel(text)).toBe(true));

  it.each([
    "次へ",
    "送信",
    "Continue",
    "確認し手続きへ進む",
    "認証コードの送付先変更",
    "ワンタイムパスワードの送付先を設定",
    "認証コードを入力して送信",
    "認証コードを受け取れない方はこちら",
    "Didn't receive the verification code?",
    "How to get your verification code",
    "Send message",
    "Send",
    "QRコードを送信",
    "Send gift code",
    "Verification code",
  ])("sends none in %j", (text) => expect(sendsCodeLabel(text)).toBe(false));

  it.each([
    ["認証コードを再送する", true],
    ["コードを再送信", true],
    ["もう一度認証コードを送信する", true],
    ["新しい認証コードを送信する", true],
    ["SMSで認証コードを受け取る", true],
    ["Resend code", true],
    ["Send a new verification code", true],
    ["Get verification code by email", true],
    // It may send the code that was typed in.
    ["認証コードを送信する", false],
    ["Send verification code", false],
    ["Send again", false],
    ["Verify", false],
  ])("asks the site for one in %j: %s", (text, asks) => expect(asksForCodeLabel(text)).toBe(asks));
});
