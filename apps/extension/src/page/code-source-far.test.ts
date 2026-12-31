import { judgedCodeSource, type LoginObservation } from "@pateat/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { extractSignedInObservation } from "../observation/extract";
import { labelCodePage } from "./__fixtures__/label-code-page";
import { codeApprovesOther, codeFieldSource } from "./code-source";
import { targetCheck } from "./target-state";

// The sentence that says a code was sent, away from the code's field (ADR 0027 amendment of
// 2026-12-25). Runs in Chromium, so layout and computed styles decide what shows. Synthetic
// pages, shaped like the sites named.
afterEach(() => {
  document.body.innerHTML = "";
});

const observe = (): LoginObservation => {
  const result = extractSignedInObservation();
  if (!result.ok) throw new Error(`no observation: ${result.reason}`);
  return result.observation;
};
const field = () => document.querySelector<HTMLInputElement>("#code")!;
/** What the page's own words say to the extension and, from its description, to the service. */
const sources = () => [codeFieldSource(field()), judgedCodeSource(observe())];

// クロネコメンバーズ' /auth/email_otp (#2327): the paragraph stands over the form, seven
// parents above the input, and three texts nearer to it say nothing of the code's source.
const sentence = "ご登録のメールアドレスにワンタイムパスワードを記載したメールを送信しています。";
const kuroneko = (over: string) => `<main><h1>ログイン</h1><div>${over}
  <form><div><dl><div><dt><span>ワンタイムパスワード入力 必須</span></dt>
    <dd><div><p><input id="code" type="text" inputmode="numeric" maxlength="6"></p></div></dd></div>
    <div><dt><span>端末（ブラウザ）登録 必須</span></dt>
    <dd><label><input type="radio" name="trust">登録する</label></dd></div></dl>
    <p>【２段階認証メールが受信できない場合】</p></div>
    <button type="submit">送信する</button></form></div></main>`;
const paragraph = `<p>${sentence}<br><em>【注意】この画面を閉じると、送信したワンタイムパスワードが無効になってしまいます。</em></p>`;

// 国立国会図書館サーチ's /login/code (#2344), as its script builds it on 2026-12-25: a plain text
// input under its label, eight parents below the text over the form, and the header's search box.
const library = (
  over: string,
) => `<div><header><form><input type="text" id="search" placeholder="キーワード"></form></header>
  <main><div><h1>認証コード入力</h1><section>${over}</section>
  <div><form><div><div><div><div><label for="code">認証コード</label>
  <div><input type="text" id="code" class="base-input"></div></div></div>
  <label><input type="checkbox" id="rememberMe" name="rememberMe">次回から省略する</label></div>
  <div><button type="submit" id="loginButton">ログイン</button></div></div></form></div></div>
  </main></div>`;
const libraryText = `<p>ご登録のメールアドレスに認証コードを送信しました。</p>
  <p>この画面を閉じずに、メールに記載された数字6桁の認証コードを入力して「ログイン」ボタンを押してください。</p>
  <p>認証コードは最新のコードのみ有効です。</p>`;

describe("a sentence away from the code's field that states that the code was sent", () => {
  it("names the source where three nearer texts say nothing, as on クロネコメンバーズ", () => {
    document.body.innerHTML = kuroneko("");
    expect(sources()).toEqual([undefined, ""]);
    document.body.innerHTML = kuroneko(paragraph);
    expect(sources()).toEqual(["sent", "sent"]);
    // It takes the place of one text and brings its own sentence alone.
    const { nearCode } = observe();
    expect(nearCode).toHaveLength(3);
    expect(nearCode![0]).toBe(sentence);
  });

  it("keeps a kept authenticator handler off 国立国会図書館サーチ's mailed code", () => {
    document.body.innerHTML = library(libraryText);
    expect(sources()).toEqual(["sent", "sent"]);
    expect(targetCheck(document, { by: "id", value: "code" }, "totp-code")).toBe("code-sent");
    expect(observe().nearCode).toEqual(["ご登録のメールアドレスに認証コードを送信しました。"]);
  });

  it("keeps a login from starting at a page known only by such a sentence", () => {
    // What the code approves may stand between, in a text that is left out.
    for (const page of [kuroneko(paragraph), library(libraryText)]) {
      document.body.innerHTML = page;
      expect(codeFieldSource(field())).toBe("sent");
      expect(codeFieldSource(field(), { statement: false })).toBeUndefined();
    }
  });

  it("is not read where a nearer text beside other elements says so", () => {
    document.body.innerHTML = kuroneko(paragraph).replace(
      "【２段階認証メールが受信できない場合】",
      "</p><div>確認コードを送信しました。 <a href='#'>再送する</a></div><p>",
    );
    expect(sources()).toEqual(["sent", "sent"]);
    expect(observe().nearCode).toContain("確認コードを送信しました。");
    expect(observe().nearCode).not.toContain(sentence);
  });

  it("sends a nearer one beside other elements for such a plain input, and nothing else", () => {
    document.body.innerHTML = `<main><h1>Check your phone</h1><p>Welcome back.</p>
      <div>We sent a code to your phone. <a href="#">Resend</a>
      <p>It may take a minute.</p><input type="text" id="code"></div></main>`;
    expect(sources()).toEqual(["sent", "sent"]);
    expect(observe().nearCode).toEqual(["We sent a code to your phone."]);
  });

  it("sends no other text beside a plain input that only the judge may name", () => {
    document.body.innerHTML = library("<p>認証アプリの表示をご確認ください。</p>");
    expect(observe().nearCode).toBeUndefined();
  });

  it.each([
    ["an offer", "<p>We can send a code to your email instead.</p>"],
    ["a condition", "<p>認証コードが届かない場合は、再度お試しください。</p>"],
    ["other news", "<p>We sent you our terms of service.</p>"],
    ["the site's header", "<header><p>We sent a code to your email.</p></header>"],
  ])("reads nothing from %s", (_, over) => {
    document.body.innerHTML = kuroneko(over);
    expect(sources()).toEqual([undefined, ""]);
  });

  it("reads nothing after the field, or past another field to type in", () => {
    document.body.innerHTML = `${kuroneko("")}<p>We sent a code to your email.</p>`;
    expect(sources()).toEqual([undefined, ""]);
    document.body.innerHTML = `<div>${paragraph}<input type="email">${kuroneko("")}</div>`;
    expect(codeFieldSource(field())).toBeUndefined();
  });

  it("leaves a page alone that names both an app and a sent code", () => {
    const both = `<p>認証アプリのコードを入力してください。</p>`;
    document.body.innerHTML = kuroneko(
      `<p>バックアップとして確認コードをメールでも送信しました。</p><section><div>${both}</div></section>`,
    )
      .replace("ワンタイムパスワード入力 必須", "認証アプリのコード")
      .replace("【２段階認証メールが受信できない場合】", "確認コードをメールでも送信しました。");
    expect(sources()).toEqual([undefined, ""]);
    expect(targetCheck(document, { by: "id", value: "code" }, "totp-code")).toBe("ok");
    // Beside a plain input too: the judge is told nothing rather than half of it.
    document.body.innerHTML = library(
      `<p>メールに確認コードを送信しました。</p><p>または認証アプリに表示されたコードを入力してください。</p>`,
    );
    expect(sources()).toEqual([undefined, ""]);
  });

  it("keeps a nearer text that says the code approves a transfer", () => {
    document.body.innerHTML = `<main><p>ワンタイムパスワードをメールで送信しました。</p>
      <div><div><div><div><p>この振込を承認するには、次のコードが必要です。</p>
      <div><p>有効期限は十分間です</p><p>画面を閉じないでください</p>
      <div><input id="code" type="text" inputmode="numeric" maxlength="6"></div>
      </div></div></div></div></div><button>次へ</button></main>`;
    expect(codeFieldSource(field())).toBe("sent");
    expect(codeApprovesOther(field(), document.querySelector("button")!)).toBe(true);
  });

  it("gives a plain input's page a nearer text that says so in other words", () => {
    document.body.innerHTML = library("").replace(
      '<label for="code">',
      '<p>認証コードが届くまでお待ちください。</p><label for="code">',
    );
    expect(sources()).toEqual(["sent", "sent"]);
    expect(observe().nearCode).toEqual(["認証コードが届くまでお待ちください。"]);
  });

  it.each([
    [
      "farther away",
      "<p>Open your authenticator app and enter the code it shows.</p><p>We sent a code to your email.</p>",
      "",
    ],
    [
      "in the same paragraph",
      "<p>Enter the code from your authenticator app. A code was sent to your email too.</p>",
      "",
    ],
    [
      "after the field",
      "<p>We sent a code to your email.</p>",
      "<p>Or enter the code from your authenticator app.</p>",
    ],
  ])("keeps typing an authenticator's code on a page that names the app %s", (_, over, after) => {
    document.body.innerHTML = kuroneko(over) + after;
    expect(sources()).toEqual([undefined, ""]);
    expect(targetCheck(document, { by: "id", value: "code" }, "totp-code")).toBe("ok");
  });

  it("reads it over six single-digit inputs, with a masked number, as on United", () => {
    const boxes = Array.from(
      { length: 6 },
      (_, at) =>
        `<input type="text" inputmode="numeric" autocomplete="off" maxlength="1" aria-label="Enter digit ${at + 1} of 6"${at ? "" : ' id="code"'}>`,
    );
    const page = (over: string) => `<main><h1>Sign in for the best experience</h1>${over}
      <div><div><div><form><div><div><div><div>${boxes.join("")}</div></div></div></div>
      <label><input type="checkbox">Skip the code next time</label>
      <button>Continue</button></form></div></div></div></main>`;
    document.body.innerHTML = page("");
    expect(sources()).toEqual([undefined, ""]);
    document.body.innerHTML = page(
      "<p>Enter the verification code sent to (***) ***-1234 via text.</p>",
    );
    expect(sources()).toEqual(["sent", "sent"]);
  });

  it.each([
    "<p>Google Authenticator に表示された6桁の数字を入力してください。</p>",
    "<p>アプリに表示されたコードを入力してください。</p>",
    "<p>Or enter the code shown in Authy.</p>",
    "<p>Or use your two-factor app.</p>",
    "<p>Or enter the code from your authentication application.</p>",
    '<input type="button" value="Use authenticator app">',
    '<button aria-label="Use authenticator app"><svg width="9" height="9"></svg></button>',
  ])("keeps typing an authenticator's code on a page that also shows %s", (other) => {
    document.body.innerHTML = library(libraryText).replace("</main>", `${other}</main>`);
    expect(sources()).toEqual([undefined, ""]);
    expect(targetCheck(document, { by: "id", value: "code" }, "totp-code")).toBe("ok");
  });

  it("still reads the sentence on a page whose footer offers the site's app", () => {
    document.body.innerHTML = `${library(libraryText)}
      <footer><p>公式アプリのQRコード</p><p>Resend code</p><p>Download on the App Store</p></footer>`;
    expect(sources()).toEqual(["sent", "sent"]);
  });

  it("sends nothing that names no code from beside a lone search box", () => {
    document.body.innerHTML = `<main><h1>Home</h1><div><p>Get groceries delivered to your door today.</p>
      <input id="code" type="text" placeholder="Search"></div><button>Go</button></main>`;
    expect(observe().nearCode).toBeUndefined();
  });

  it("leaves a page alone whose near texts name an authenticator app", () => {
    document.body.innerHTML = kuroneko(paragraph).replace(
      "ワンタイムパスワード入力 必須",
      "認証アプリのコードを入力",
    );
    expect(sources()).toEqual(["authenticator", "authenticator"]);
  });
});

// United's code page (#2336, ADR 0027 amendment of 2026-12-31).
describe("a sentence in a label that belongs to no control", () => {
  const boxes = { by: "code-boxes", value: "6" } as const;
  const first = () => document.querySelector<HTMLInputElement>("input[inputmode]")!;
  const said = "Enter the verification code sent to (***) ***-0123 via text.";

  it("says where the code comes from, to the extension and in the page's description", () => {
    document.body.innerHTML = labelCodePage(said);
    expect(codeFieldSource(first())).toBe("sent");
    expect(targetCheck(document, boxes, "totp-code")).toBe("code-sent");
    expect(targetCheck(document, boxes, "sent-code")).toBe("ok");
    const observation = observe();
    expect(judgedCodeSource(observation)).toBe("sent");
    expect(observation.nearCode?.join(" ")).toContain("Enter the verification code sent to");
    expect(JSON.stringify(observation)).not.toContain("0123");
  });

  it.each([
    "XXXXXX0123",
    "+1XXXXXX0123",
    "xxx-xxx-0123",
    "XXXX-0123",
    "(XXX) XXX-0123",
    "*******0123",
  ])("is read with the number masked as %s, and is no key", (number) => {
    document.body.innerHTML = labelCodePage(
      `Enter the verification code sent to ${number} via text.`,
    );
    expect(codeFieldSource(first())).toBe("sent");
    expect(judgedCodeSource(observe())).toBe("sent");
    expect(JSON.stringify(observe())).not.toContain("0123");
  });

  it.each(["XXXX-0123-AB4D", "XK7Q9PLM01", "XXXX0123AB"])(
    "is not sent beside what may be a key: %s",
    (key) => {
      document.body.innerHTML = labelCodePage(`Enter the code sent to you. ${key}`);
      expect(JSON.stringify(observe().nearCode ?? [])).not.toContain("sent to you");
    },
  );

  it("is not looked for by a login that starts at the page", () => {
    document.body.innerHTML = labelCodePage(said);
    expect(codeFieldSource(first(), { statement: false })).toBeUndefined();
  });

  it("counts for nothing where the page names an app", () => {
    document.body.innerHTML = labelCodePage(said);
    first()
      .closest("form")!
      .insertAdjacentHTML(
        "beforeend",
        "<div><label>Or use the code from your authenticator app</label></div>",
      );
    expect(codeFieldSource(first())).toBeUndefined();
    expect(targetCheck(document, boxes, "totp-code")).toBe("ok");
  });

  // A label without `for` often is the text of the radio button beside it.
  const input = `<input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6">`;
  const ways = (words: string, choice: string) =>
    `<main><h1>Two-step verification</h1><form><p>${words}</p>${input}<div>${choice}</div>
      <button>Verify</button></form></main>`;
  const app = "Enter the code from your authenticator app.";
  it.each([
    [
      "an offer to send one",
      ways(
        "Enter your code.",
        `<input type="radio" name="w" checked><label>Use my app</label>
          <input type="radio" name="w"><label>Send code by SMS to my phone</label>`,
      ),
      undefined,
    ],
    [
      "one beside an app's code",
      ways(app, `<input type="radio"><label>Text message me a code</label>`),
      "authenticator",
    ],
    [
      "one with a drawn radio button",
      ways(app, `<label><span role="radio"></span><span>Send code by SMS</span></label>`),
      "authenticator",
    ],
  ])("takes no source from such a label with %s", (_, page, source) => {
    document.body.innerHTML = page;
    expect(codeFieldSource(field())).toBe(source);
    expect(targetCheck(document, { by: "id", value: "code" }, "totp-code")).toBe("ok");
  });

  it.each([
    ["after its radio button", `<input type="radio" name="w"><label>Code sent by SMS</label>`],
    ["before it", `<label>Code sent by SMS</label><input type="radio" name="w">`],
    ["beside a drawn one", `<span role="radio"></span><label>Code sent by SMS</label>`],
    ["around a drawn one", `<label><span role="radio"></span>Code sent by SMS</label>`],
  ])("takes no source from a choice above the field with its label %s", (_, way) => {
    // A text between, as the one right before the input is the input's own label.
    document.body.innerHTML = ways(`Enter your code.</p><div>${way}</div><p>Code:`, "");
    expect(codeFieldSource(field())).toBeUndefined();
    expect(targetCheck(document, { by: "id", value: "code" }, "totp-code")).toBe("ok");
  });

  it("leaves short labels out, so that a farther text still counts", () => {
    const labels = (after: string) => `<main><h1>Verify</h1><div><div><form>
      <div><label>One-time password</label>${input}</div><div><label>Six digits</label></div>
      <div><label>Remember this browser</label></div><button>Verify</button></form></div>
      <p>${after}</p></div></main>`;
    document.body.innerHTML = labels("We have emailed it to you.");
    expect(codeFieldSource(field())).toBe("sent");
    document.body.innerHTML = labels(app);
    expect(codeFieldSource(field())).toBe("authenticator");
  });

  it("reads a long run of x's once", () => {
    document.body.innerHTML = labelCodePage(`${said} ${"x".repeat(5000)}`);
    const start = performance.now();
    codeFieldSource(first());
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it.each([
    ["names a control", '<label for="remember">', "</label>"],
    ["names nothing on the page", '<label for="gone">', "</label>"],
    ["holds a control", "<label>", '<input type="checkbox"></label>'],
    ["is a live region", '<label role="status">', "</label>"],
  ])("is not read from one that %s", (_, start, end) => {
    document.body.innerHTML = labelCodePage("").replace(
      "<label><span></span></label>",
      `${start}<span>${said}</span>${end}`,
    );
    expect(document.body.textContent).toContain(said);
    expect(codeFieldSource(first())).toBeUndefined();
    expect(observe().nearCode?.join(" ") ?? "").not.toContain("sent");
  });
});
