import { afterEach, describe, expect, it } from "vitest";
import { loginFormInputs, pictureCheck } from "./picture-check";
import { pageSigns } from "./sign-in-state";

// A sign-in form's own CAPTCHA: a picture and an input for its characters (ADR 0029 amendment
// of 2026-12-30). Synthetic pages; the pictures are empty drawings of a set size.

afterEach(() => {
  document.body.innerHTML = "";
});

const drawing = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E";
const image = (width = 150, height = 40, alt = "") =>
  `<img src="${drawing}" alt="${alt}" style="width:${width}px;height:${height}px">`;
const account = '<input name="id" value="fixture"><input type="password" name="pass" value="x">';
const check = (html: string) => {
  document.body.innerHTML = html;
  return pictureCheck([...document.querySelectorAll("input")]);
};

describe("a picture whose characters a form asks for", () => {
  it.each([
    [
      "a list item with the words as loose text (gw.sega.jp, 2026-12-30)",
      `<form><ul><li>${account}</li><li><label>画像認証</label> ${image()} 上に表示されている文字を全角ひらがなで入力してください <input type="text" name="image" maxlength="5"></li></ul></form>`,
    ],
    [
      "a label, with a help link on a lost card below",
      `<form>${account}<label>画像認証 ${image()}<input name="x"></label><button>ログイン</button><p><a href="/lost">カードを紛失された方はこちら</a></p></form>`,
    ],
    [
      "a label",
      `<form>${account}<label>Characters shown in the image ${image()}<input name="x"></label></form>`,
    ],
    [
      "a table with the picture in the row before",
      `<form><table><tr><td>${account}</td></tr><tr><td>${image()}</td></tr><tr><td>画像の文字</td><td><input name="x"></td></tr></table></form>`,
    ],
    [
      "a picture after the input",
      `<form>${account}<p><input name="kaptcha">${image()}</p><p><input name="note"></p></form>`,
    ],
    [
      "a picture right after the field before, in the same part",
      `<form><div><p>${account}</p><p>${image()}</p></div><div><input placeholder="Security code shown"></div></form>`,
    ],
    [
      "a fieldset with every field",
      `<form><fieldset>${image()}${account}<input name="x" aria-label="Verification image"></fieldset></form>`,
    ],
    [
      "words in the picture's alt",
      `<form>${account}${image(150, 40, "CAPTCHA")}<input name="x"></form>`,
    ],
    [
      "words split over inline elements",
      `<form>${account}${image()}Enter the <b>letters</b> you see<input name="x"></form>`,
    ],
    [
      "a canvas",
      `<form>${account}<canvas width="150" height="40"></canvas><input name="captcha"></form>`,
    ],
    [
      "a drawing",
      `<form>${account}<svg width="150" height="40"></svg><input name="captcha"></form>`,
    ],
    [
      "a background",
      `<form>${account}<div style="width:150px;height:40px;background-image:url(&quot;${drawing.replaceAll("'", "%27")}&quot;)"></div><input name="captcha"></form>`,
    ],
    ["no form", `<div>${account}</div><div>${image()}<input name="captcha"></div>`],
    [
      "a field labelled as any code's, with the words beside it",
      `<form>${account}<label for="x">認証コード</label>${image()}<input id="x" name="x"><p>表示されている文字を入力してください</p></form>`,
    ],
    [
      "an English form that labels it as a code",
      `<form>${account}<p>Enter the letters you see</p>${image()}<label>Code <input name="x"></label></form>`,
    ],
    [
      "a form with a link for another picture before the input",
      `<form>${account}<p>画像の文字を入力してください</p>${image()}<div><a href="#">画像を更新</a></div><input name="x"></form>`,
    ],
    [
      "a form above a site's notice",
      `<form>${account}<label>画像認証 ${image()}<input name="x"></label><p>画像・文字等の無断転載を禁じます</p></form>`,
    ],
    [
      "a field labelled as any code's, beside a picture whose alt says CAPTCHA",
      `<form>${account}${image(150, 40, "CAPTCHA")}<label>Security code <input name="x"></label></form>`,
    ],
    [
      "a form whose picture did not load",
      `<form>${account}<label>画像認証 <img src="data:image/png,"><input name="x"></label></form>`,
    ],
  ])("is found in %s", (_name, html) => {
    expect(check(html)).toBe("empty");
    for (const input of document.querySelectorAll("input")) input.value ||= "x";
    expect(pictureCheck([...document.querySelectorAll("input")])).toBe("typed");
  });

  it.each([
    [
      "a code sent by SMS beside a picture",
      `<form><p>SMSに送信した認証コードを入力してください</p>${image()}<label>認証コード<input name="code" maxlength="6"></label></form>`,
    ],
    [
      "a mailed code whose mail has a picture",
      `<form><p>We sent a code to your email. If images are blocked, the code shown in the image is also in the text.</p>${image()}<input name="code"></form>`,
    ],
    [
      "an authenticator app's code beside the picture it scans",
      `<form><p>Scan the image and enter the 6-digit code from your authenticator app</p>${image(200, 200)}<input name="code"></form>`,
    ],
    [
      "a code of an app after a QR code",
      `<form><p>QRコードの画像を読み取り、表示された数字を入力してください</p>${image(200, 200)}<input name="code"></form>`,
    ],
    [
      "a one-time code by its markup",
      `<form>${image()}<label>画像認証<input autocomplete="one-time-code"></label></form>`,
    ],
    [
      "a card's security code",
      `<form><label>カード番号<input name="number" value="x"></label>${image()}<label>セキュリティコード<input name="cvc"></label>画像の3桁の数字</form>`,
    ],
    [
      "a card's security code alone",
      `<form>${image()}<label>Security code <input name="cvv"></label>The 3 digits shown in the image of the card</form>`,
    ],
    [
      "a search box with an icon",
      `<form>${image(24, 24)}<input name="q" placeholder="Search images"></form>`,
    ],
    [
      "a search box under a logo",
      `<form>${image()}<input type="text" name="image" placeholder="画像を検索"></form>`,
    ],
    [
      "a search box for the text in pictures",
      `<form>${image()}<input name="q" placeholder="Search text in images"></form>`,
    ],
    [
      "a picture made invisible",
      `<form>${account}<div style="visibility:hidden">${image()}</div><input name="captcha"></form>`,
    ],
    [
      "another field beside a picture no words ask about",
      `<form>${account}<label>好きな色 ${image()}<input name="phrase"></label></form>`,
    ],
    [
      "the field after the picture's own input",
      `<form>${account}<div>${image()} 画像の文字</div><div><input name="captcha" value="x"><p><input name="note"></p></div></form>`,
    ],
    ["an icon", `<form>${account}${image(24, 24)}<input name="captcha"></form>`],
    ["no picture", `<form>${account}<label>画像認証<input name="image"></label></form>`],
    [
      "a hidden picture",
      `<form>${account}<div hidden>${image()}</div><input name="captcha"></form>`,
    ],
    ["a hidden input", `<form>${account}${image()}<input name="captcha" hidden></form>`],
    ["a read-only input", `<form>${account}${image()}<input name="captcha" readonly></form>`],
    ["a logo over the ID", `<form>${image()}<label>ログインID<input name="id"></label></form>`],
    [
      "a logo over another number",
      `<form>${image()}<label>会員番号<input name="image_no"></label></form>`,
    ],
    [
      "an ID before the picture's own input",
      `<form><input name="id"><p>画像の文字</p>${image()}<input name="captcha" value="x"></form>`,
    ],
    [
      "a picture in a button",
      `<form>${account}<input name="captcha"><button>${image()}</button></form>`,
    ],
    [
      "an optional field for a one-time password in a form around the page's footer",
      `<form><div>${account}</div><div><label>ワンタイムパスワード（任意）<input name="x"></label></div><button>ログイン</button><footer>${image()}<p>画像・文字等の無断転載を禁じます</p></footer></form>`,
    ],
    [
      "the same for a one-time password, labelled by layout",
      `<form><div>${account}</div><div><p>ワンタイムパスワード（任意）</p><input name="x"></div><button>ログイン</button><footer>${image()}<p>画像・文字等の無断転載を禁じます</p></footer></form>`,
    ],
    [
      "an optional field for a security code in a form around the page's footer",
      `<form><div>${account}</div><div><label>セキュリティコード<input name="x"></label></div><button>ログイン</button><footer>${image()}<p>画像・文字等の無断転載を禁じます</p></footer></form>`,
    ],
    [
      "the same for a security code, labelled by layout",
      `<form><div>${account}</div><div><p>セキュリティコード</p><input name="x"></div><button>ログイン</button><footer>${image()}<p>画像・文字等の無断転載を禁じます</p></footer></form>`,
    ],
    [
      "an optional field for a department in a form around the page's footer",
      `<form><div>${account}</div><div><label>部署<input name="x"></label></div><button>ログイン</button><footer>${image()}<p>画像・文字等の無断転載を禁じます</p></footer></form>`,
    ],
    [
      "the same for a department, labelled by layout",
      `<form><div>${account}</div><div><p>部署</p><input name="x"></div><button>ログイン</button><footer>${image()}<p>画像・文字等の無断転載を禁じます</p></footer></form>`,
    ],
    [
      "a code field above a footer on text and images",
      `<form><div>${account}</div><label>Security code<input name="x"></label><footer>${image()}<p>Text and images may not be reproduced</p></footer></form>`,
    ],
    [
      "a code field beside a picture and Use the security code shown on your token",
      `<form>${account}${image()}<label>セキュリティコード<input name="x"></label><p>Use the security code shown on your token</p></form>`,
    ],
    [
      "an unlabelled one beside Use the security code shown on your token",
      `<form>${account}${image()}<p>Use the security code shown on your token</p><input name="x"></form>`,
    ],
    [
      "a code field beside a picture and Enter the verification code displayed on your device",
      `<form>${account}${image()}<label>セキュリティコード<input name="x"></label><p>Enter the verification code displayed on your device</p></form>`,
    ],
    [
      "an unlabelled one beside Enter the verification code displayed on your device",
      `<form>${account}${image()}<p>Enter the verification code displayed on your device</p><input name="x"></form>`,
    ],
    [
      "a code field beside a picture and Type the characters shown on your hardware token",
      `<form>${account}${image()}<label>セキュリティコード<input name="x"></label><p>Type the characters shown on your hardware token</p></form>`,
    ],
    [
      "an unlabelled one beside Type the characters shown on your hardware token",
      `<form>${account}${image()}<p>Type the characters shown on your hardware token</p><input name="x"></form>`,
    ],
    [
      "a code field beside a picture and 認証器に表示されている数字",
      `<form>${account}${image()}<label>セキュリティコード<input name="x"></label><p>認証器に表示されている数字</p></form>`,
    ],
    [
      "an unlabelled one beside 認証器に表示されている数字",
      `<form>${account}${image()}<p>認証器に表示されている数字</p><input name="x"></form>`,
    ],
    [
      "a code field beside a picture and 表示されている数字を入力してください",
      `<form>${account}${image()}<label>セキュリティコード<input name="x"></label><p>表示されている数字を入力してください</p></form>`,
    ],
    [
      "SMS code beside an illustration",
      `<form>${account}${image(150, 80, "Picture of a phone with a text message")}<label>SMS code<input name="x"></label></form>`,
    ],
    [
      "Backup code beside an illustration",
      `<form>${account}${image(150, 80, "Picture of a phone with a text message")}<label>Backup code<input name="x"></label></form>`,
    ],
    [
      "Organisation beside an illustration",
      `<form>${account}${image(150, 80, "Picture of a phone with a text message")}<label>Organisation<input name="x"></label></form>`,
    ],
    [
      "a card's security code beside words of its back",
      `<form>${account}<label>セキュリティコード<input name="x"></label>${image()}<p>裏面の画像の数字3桁</p></form>`,
    ],
    [
      "an unlabelled search box beside a logo and a copyright line",
      `<header>${image()}<input name="x"><p>画像・文字等の無断転載を禁じます</p></header>`,
    ],
    [
      "a keyword box beside a control for the page's sizes",
      `<header>${image()}<input name="x" placeholder="キーワード"><p>画像と文字のサイズ変更</p></header>`,
    ],
  ])("is not found in %s", (_name, html) => {
    expect(check(html)).not.toBe("empty");
  });
});

it("reads the login's own form alone", () => {
  document.body.innerHTML = `<form id="login"><input id="id"><input type="password"></form>
    <form id="ask">${image()}<input name="captcha"></form>`;
  const signs = (own: (input: HTMLInputElement) => boolean) =>
    pageSigns(document, { inputs: loginFormInputs(document, own) });
  expect(signs((input) => input.id === "id").captcha).toBe(false);
  // Before anything was filled, the form with the password is the login's.
  expect(signs(() => false).captcha).toBe(false);
  expect(signs((input) => input.name === "captcha")).toMatchObject({
    captcha: true,
    captchaUnsolved: true,
    captchaPicture: true,
  });
  document.querySelector<HTMLInputElement>("[name=captcha]")!.value = "x";
  const typed = signs((input) => input.name === "captcha");
  expect(typed).toMatchObject({ captcha: true, captchaPicture: true });
  expect(typed).not.toHaveProperty("captchaUnsolved");
});
