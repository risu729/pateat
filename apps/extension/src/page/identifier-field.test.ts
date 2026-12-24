import { afterEach, describe, expect, it } from "vitest";
import { answerInput, identifierInput } from "./identifier-field";

afterEach(() => {
  document.body.innerHTML = "";
});

const asks = (html: string) => {
  document.body.innerHTML = html;
  return identifierInput(document);
};

describe("identifierInput", () => {
  it("takes an email input by its type or autocomplete", () => {
    expect(asks('<form><input type="email" name="email"><button>Next</button></form>')).toBe(
      "sole",
    );
    // Beside another text input, as an email input is an identifier by its type.
    expect(asks('<input name="company"><input autocomplete="email" name="x">')).toBe("email");
  });

  it("takes the only text input when a word of it names an identifier", () => {
    // Grafana Cloud's first page, 2026-10-12.
    expect(asks('<label>Email or username<input type="text" name="login"></label>')).toBe("sole");
    expect(asks('<input name="loginId">')).toBe("sole");
    expect(asks('<input name="loginID">')).toBe("sole");
    expect(asks('<label for="f">ユーザー名</label><input id="f">')).toBe("sole");
    // Full-width letters fold first.
    expect(asks('<input placeholder="ｌｏｇｉｎ">')).toBe("sole");
    expect(asks('<input aria-label="E-mail">')).toBe("sole");
    expect(asks('<input id="account" autocomplete="off">')).toBe("sole");
  });

  it("reads the text that labels the input by layout, and a customer or member number", () => {
    // Mizuho Direct's first page (#1435): the heading above names the input, which has no
    // `<label>` and an id with no identifier word.
    expect(
      asks(
        '<form><h2>お客さま番号</h2><div><input type="text" id="txbCustNo" autocomplete="off" inputmode="numeric"></div><button type="button" disabled>次へ</button></form>',
      ),
    ).toBe("sole");
    expect(asks('<label>会員番号<input name="no"></label>')).toBe("sole");
    expect(asks('<input aria-label="Customer number">')).toBe("sole");
    // A heading with no identifier word, and a postal or order number, stay out.
    expect(asks('<h2>お名前</h2><div><input id="txbName"></div>')).toBeUndefined();
    expect(asks('<h2>郵便番号</h2><div><input id="txb1"></div>')).toBeUndefined();
    expect(asks('<input placeholder="Order number">')).toBeUndefined();
    // So do a phone, card, PIN or verification number.
    for (const label of ["電話番号", "携帯番号", "カード番号", "暗証番号", "認証番号", "確認番号"])
      expect(asks(`<h2>${label}</h2><div><input id="txb1"></div>`)).toBeUndefined();
    for (const label of ["Phone number", "Card number", "PIN number", "Verification code number"])
      expect(asks(`<input aria-label="${label}">`)).toBeUndefined();
    expect(asks('<input name="cardNumber">')).toBeUndefined();
    expect(asks('<label for="t">番号</label><input id="t" name="tel">')).toBeUndefined();
    // Only the word right before the number qualifies it, so a sentence-long label still
    // names a customer number.
    expect(
      asks(
        '<p>通帳に記載のお客さま番号を確認のうえ入力してください</p><div><input id="txb1"></div>',
      ),
    ).toBe("sole");
    expect(asks('<input aria-label="Enter your customer number to verify">')).toBe("sole");
    // A phone number beside a login word is still the identifier it names.
    expect(asks('<label>ログインIDまたは電話番号<input id="f"></label>')).toBe("sole");
  });

  it("takes a lone number or tel input that asks for a customer or member number", () => {
    // JAL Pay's first page (#2261), 2026-12-24.
    expect(
      asks(
        `<h1>ログイン</h1><p>JMBお得意様番号を入力してください。</p>
        <form action="/memberweb/login/LoginInput2.action" method="post" novalidate>
          <label for="inputJmbNumber">JMBお得意様番号</label>
          <input id="inputJmbNumber" name="jmbNumber" type="number" maxlength="100" value="" required>
          <button type="submit" disabled>次へ</button><button type="button" tabindex="-1"></button>
          <p>【JALマイレージバンクアプリでJAL Payをご利用の方へ】</p>
          <p>JMBお得意様番号とJMBログインパスワードでご利用いただけます。</p>
        </form>`,
      ),
    ).toBe("sole");
    expect(asks('<label>会員番号<input type="tel" name="no"></label>')).toBe("sole");
    expect(asks('<h2>お客さま番号</h2><div><input type="tel" id="txb1"></div>')).toBe("sole");
    expect(asks('<input type="number" aria-label="Customer number">')).toBe("sole");
    expect(asks('<input type="tel" name="memberNumber">')).toBe("sole");
    for (const label of [
      "お客様番号",
      "ご契約者様番号",
      "ご契約番号",
      "従業員番号",
      "Frequent flyer number",
    ])
      expect(asks(`<label>${label}<input type="tel" name="f"></label>`)).toBe("sole");
    // A heading's words neither exclude an input that names the number nor hide its name.
    expect(
      asks(
        '<form><h2>Sign in to see your order history</h2><div><input type="tel" placeholder="Customer number"></div></form>',
      ),
    ).toBe("sole");
    expect(
      asks('<form><h2>ログイン</h2><div><input type="tel" name="memberNumber"></div></form>'),
    ).toBe("sole");
    expect(asks('<h2>お客様番号</h2><div><input type="tel" placeholder="例：1234567"></div>')).toBe(
      "sole",
    );
  });

  it.each(["number", "tel"])("leaves out a %s input that asks for anything else", (type) => {
    for (const label of ["電話番号", "カード番号", "暗証番号", "認証番号", "郵便番号", "金額"])
      expect(asks(`<label>${label}<input type="${type}" name="f"></label>`)).toBeUndefined();
    expect(asks(`<label>番号<input type="${type}" name="tel"></label>`)).toBeUndefined();
    expect(asks(`<label>会員番号<input type="${type}" name="order"></label>`)).toBeUndefined();
    // A quantity, a bank account and a phone number.
    for (const label of [
      "Number of guests",
      "Account number",
      "Contact number",
      "振込先口座番号",
      "FAX番号",
      "携帯電話の番号",
      "番号",
    ])
      expect(asks(`<label>${label}<input type="${type}" name="f"></label>`)).toBeUndefined();
    expect(asks(`<label>Quantity<input type="${type}" name="number"></label>`)).toBeUndefined();
    // What the page shows goes before the name, which says a member's number.
    for (const label of ["人数", "Phone", "認証コード"])
      expect(
        asks(`<label>${label}<input type="${type}" name="memberNumber"></label>`),
      ).toBeUndefined();
    for (const label of [
      "電話番号",
      "Phone",
      "人数",
      "PIN",
      "認証コード",
      "振込先口座番号",
      "郵便番号",
      "Enter your member number to subscribe to the newsletter",
    ])
      expect(
        asks(`<h2>${label}</h2><div><input type="${type}" name="memberNumber"></div>`),
      ).toBeUndefined();
    expect(
      asks(
        `<span id="l">Phone</span><div><input type="${type}" aria-labelledby="l" name="memberNumber"></div>`,
      ),
    ).toBeUndefined();
    expect(
      asks(
        `<span id="l">電話番号</span><div><input type="${type}" aria-labelledby="l" placeholder="会員番号"></div>`,
      ),
    ).toBeUndefined();
    // A phone or code word in the name leaves it out whatever the label says.
    expect(asks(`<label>会員番号<input type="${type}" name="tel"></label>`)).toBeUndefined();
    // A login word alone may name a code, and does not name a number.
    expect(asks(`<label>Login code<input type="${type}" name="f"></label>`)).toBeUndefined();
    expect(asks(`<label>ログイン<input type="${type}" name="f"></label>`)).toBeUndefined();
    // Two text-like inputs, and a sign-up form.
    expect(
      asks(`<label>会員番号<input type="${type}"></label><input name="company">`),
    ).toBeUndefined();
    expect(
      asks(
        `<form><label>会員番号<input type="${type}"></label><input type="password" autocomplete="new-password"></form>`,
      ),
    ).toBeUndefined();
  });

  it.each(["number", "tel"])("leaves out a %s input for a one-time code", (type) => {
    expect(
      asks(
        `<form><p>SMSでお送りした番号を入力してください。</p><label>6桁の番号<input type="${type}" name="f"></label></form>`,
      ),
    ).toBeUndefined();
    expect(
      asks(
        `<h1>認証コードの入力</h1><form><label>番号<input type="${type}" name="f"></label></form>`,
      ),
    ).toBeUndefined();
    expect(
      asks(`<label>会員番号<input type="${type}" autocomplete="one-time-code"></label>`),
    ).toBeUndefined();
    // The page asks for a code, or says it was sent, beside a member's number.
    expect(
      asks(`<h1>認証コードの入力</h1><label>会員番号<input type="${type}" name="f"></label>`),
    ).toBeUndefined();
    expect(
      asks(
        `<form><p>認証コードをSMSでお送りしました。</p><label>会員番号<input type="${type}" name="f"></label></form>`,
      ),
    ).toBeUndefined();
    // Pages whose words do not say where the code comes from.
    for (const label of ["6桁の番号", "SMSに記載の番号", "ワンタイムパスワード", "OTP"])
      expect(
        asks(`<h1>二段階認証</h1><label>${label}<input type="${type}" name="number"></label>`),
      ).toBeUndefined();
  });

  it("reads the layout text only for the identifier, not for the excluded words", () => {
    // The heading's "order" does not exclude the email input it heads.
    expect(
      asks(
        '<form><h2>Sign in to see your order history</h2><div><input type="email" name="email"></div></form>',
      ),
    ).toBe("sole");
  });

  it("leaves out search, newsletter and other fields", () => {
    expect(asks('<input type="search" name="email">')).toBeUndefined();
    expect(asks('<form role="search"><input name="user"></form>')).toBeUndefined();
    expect(asks('<input name="userSearch">')).toBeUndefined();
    expect(asks('<input type="email" name="newsletter-email">')).toBeUndefined();
    expect(asks('<label>メールマガジン登録<input type="email"></label>')).toBeUndefined();
    expect(asks('<input placeholder="Order ID">')).toBeUndefined();
    expect(asks('<input name="hidden-field">')).toBeUndefined();
    expect(asks('<input name="q">')).toBeUndefined();
  });

  it("needs the identifier input to be the only counted text input, unmarked and not for sign-up", () => {
    expect(asks('<input name="login"><input name="company">')).toBeUndefined();
    expect(asks('<input name="login" autocomplete="given-name">')).toBeUndefined();
    expect(asks('<input name="login" readonly>')).toBeUndefined();
    expect(asks('<input name="login" style="display: none">')).toBeUndefined();
    expect(
      asks('<form><input type="email"><input type="password" autocomplete="new-password"></form>'),
    ).toBeUndefined();
    // A search box or a field with an excluded word beside it is not counted.
    expect(asks('<input type="search" name="q"><input name="login">')).toBe("sole");
    expect(asks('<input name="login"><input name="zip">')).toBe("sole");
  });

  it("takes no identifier input whose content `content-visibility` skips", () => {
    expect(
      asks('<details><summary>Sign in</summary><input type="email" name="email"></details>'),
    ).toBeUndefined();
    expect(
      asks('<div hidden="until-found"><input type="email" name="email"></div>'),
    ).toBeUndefined();
    expect(
      asks('<div style="content-visibility: hidden"><input type="email" name="email"></div>'),
    ).toBeUndefined();
    expect(
      asks('<details open><summary>Sign in</summary><input type="email" name="email"></details>'),
    ).toBe("sole");
  });

  // Chromium's `autocomplete` property reads "" for a token list that is not a valid
  // autofill detail, so the rule reads the attribute's tokens.
  it("takes an email input among several autocomplete tokens", () => {
    expect(asks('<input name="company"><input autocomplete="username email" name="x">')).toBe(
      "email",
    );
  });

  it("leaves out an input marked for something else among several tokens", () => {
    expect(asks('<input name="login" autocomplete="off given-name">')).toBeUndefined();
    expect(asks('<input name="login" autocomplete="billing cc-number">')).toBeUndefined();
  });

  it.each(["chrome-off", "false", "nope"])(
    "takes the sole input whose autocomplete %s names no autofill field",
    (value) => {
      expect(asks(`<input name="login" autocomplete="${value}">`)).toBe("sole");
    },
  );

  it("leaves out a sign-up form whose new password has several tokens", () => {
    expect(
      asks(
        '<form><input type="email"><input type="password" autocomplete="off new-password"></form>',
      ),
    ).toBeUndefined();
  });
});

describe("answerInput", () => {
  const answers = (html: string) => {
    document.body.innerHTML = html;
    return answerInput(document);
  };

  it("takes a text input named as a secret answer", () => {
    expect(answers('<form><input type="text" name="secretAnswer"><button>OK</button></form>')).toBe(
      true,
    );
    expect(answers('<label>秘密の質問の答え<input type="text"></label>')).toBe(true);
    expect(answers('<input placeholder="合言葉">')).toBe(true);
    expect(answers('<input aria-label="Security question answer">')).toBe(true);
    expect(answers('<input name="memorable_word">')).toBe(true);
  });

  it("takes kana spellings of the Japanese phrases", () => {
    expect(answers('<label>秘密のこたえ<input type="text"></label>')).toBe(true);
    expect(answers('<input placeholder="ヒミツノコタエ">')).toBe(true);
    expect(answers('<input aria-label="あいことば">')).toBe(true);
    expect(answers('<input aria-label="質問のこたえ">')).toBe(true);
    expect(answers('<input aria-label="しつもんのかいとう">')).toBe(true);
    expect(answers('<input aria-label="ひみつの答え">')).toBe(true);
    expect(answers('<input aria-label="合い言葉">')).toBe(true);
    expect(answers('<input aria-label="ヒミツノコトバ">')).toBe(true);
    expect(answers('<input aria-label="質問への答え">')).toBe(true);
    expect(answers('<input aria-label="秘密の解答">')).toBe(true);
    // Half-width katakana reads as full-width.
    expect(answers('<input placeholder="ﾋﾐﾂﾉｺﾀｴ">')).toBe(true);
  });

  it("leaves out other Japanese questions and answers", () => {
    expect(answers('<label>ご質問<input type="text"></label>')).toBe(false);
    expect(answers('<label>アンケートのこたえ<input type="text"></label>')).toBe(false);
    expect(answers('<label>ひみつ<input type="text"></label>')).toBe(false);
  });

  it("leaves out a search box whose words name a secret question", () => {
    expect(answers('<input placeholder="キーワード検索 (秘密の質問)">')).toBe(false);
  });

  it("leaves out a survey's or contact form's answer, a secret alone and a security code", () => {
    expect(answers('<input aria-label="Your answer">')).toBe(false);
    expect(answers('<label>回答<input type="text"></label>')).toBe(false);
    expect(answers('<label>秘密保持の同意<input type="text"></label>')).toBe(false);
    expect(answers('<input name="client_secret">')).toBe(false);
    expect(answers('<input aria-label="Security code">')).toBe(false);
  });

  it("leaves out other, hidden, read-only, search and sign-up inputs", () => {
    expect(answers('<input type="text" name="nickname">')).toBe(false);
    expect(answers('<input type="password" name="secret_answer">')).toBe(false);
    expect(answers('<input type="text" name="secret_answer" readonly>')).toBe(false);
    expect(answers('<input type="text" name="secret_answer" style="display: none">')).toBe(false);
    expect(answers('<form role="search"><input name="secret_answer"></form>')).toBe(false);
    expect(
      answers(
        '<form><input name="secretAnswer"><input type="password" autocomplete="new-password"></form>',
      ),
    ).toBe(false);
  });
});
