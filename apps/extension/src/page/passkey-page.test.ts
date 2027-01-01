import { afterEach, describe, expect, it } from "vitest";
import { passkeyPage } from "./passkey-page";

// Runs in Chromium (vitest browser mode) so layout and visibility are real. Synthetic pages only
// (ADR 0035 amendment of 2026-12-31 on passkey pages).
afterEach(() => {
  document.body.innerHTML = "";
  document.title = "";
});
function read(html: string, title = "") {
  document.body.innerHTML = html;
  document.title = title;
  return passkeyPage(document);
}
/** The text of the button that would be pressed. */
const pressed = (html: string, title?: string) => read(html, title)?.button.textContent.trim();

const page = ({
  back = `<a href="/profile">Back to Your Profile</a>`,
  head = "Verify it&rsquo;s you with your Passkey",
  text = "Your browser will prompt you to verify with a passkey.",
  time = "You have <span>4</span> minutes <span>59</span> seconds remaining.",
  button = `<button type="button">VERIFY</button>`,
  other = `<p>Try another way? <span role="button" tabindex="0">See options</span></p>`,
  around = "",
} = {}) =>
  `<header><button>Menu</button><form action="/search"><input type="search"><button>Search</button>
    </form></header><main>${back}<h3>${head}</h3><p>${text}</p><p>${time}</p>${button}${other}</main>
    ${around}<footer><a href="/terms">Terms</a><a href="/leave">Close your account</a></footer>
    <iframe hidden></iframe>`;

describe("passkeyPage", () => {
  it("reads a page whose one button asks for the passkey", () => {
    expect(pressed(page(), "Verify your identity")).toBe("VERIFY");
    expect(pressed(page())).toBe("VERIFY");
    expect(pressed(page({ head: "Security" }), "Verify your identity | Example")).toBe("VERIFY");
  });
  it.each<[string, Parameters<typeof page>[0]]>([
    [
      "確認する",
      {
        head: "本人確認",
        text: "パスキーで本人確認をしてください。",
        button: "<button>確認する</button>",
        other: "<button>別の方法を選ぶ</button><button>戻る</button>",
        time: "残り時間：4分59秒",
      },
    ],
    [
      "パスキーで認証する",
      { head: "本人確認", text: "", button: "<button>パスキーで認証する</button>", other: "" },
    ],
    [
      "Verify with a passkey",
      {
        head: "Confirm access",
        text: "",
        button: `<form action="/sudo" method="post"><button>Verify with a passkey</button></form>`,
        other: "<button>Use another method</button>",
      },
    ],
    ["Continue", { button: "<button>Continue</button>", other: "<button>Cancel</button>" }],
    ["VERIFY", { time: `<span role="alert">You have 4 minutes 59 seconds remaining.</span>` }],
  ])("reads %s too", (text, parts) => {
    expect(pressed(page(parts))).toBe(text);
  });
  it.each([
    "Verify it's you",
    "Verify now",
    "Authenticate",
    "Next",
    "Use your passkey",
    "Continue with passkey",
    "Sign in with a passkey",
    "認証する",
    "本人確認する",
    "続行",
    "パスキーで続ける",
    "パスキーを使用する",
    "パスキーを使って本人確認する",
  ])("presses a button that says %s", (text) => {
    expect(pressed(page({ button: `<button>${text}</button>` }))).toBe(text);
  });
  it.each([
    "Send with passkey",
    "Sign with passkey",
    "Submit with passkey",
    "Pay with passkey",
    "Replace passkey",
    "Rename passkey",
    "Import passkey",
    "Get a passkey",
    "Create a passkey",
    "Log out with passkey",
    "Trust this device with passkey",
    "Send",
    "Submit",
    "Approve",
    "パスキーで送信する",
    "パスキーで投票する",
    "パスキーで承認する",
    "パスキーで届け出る",
    "パスキーを登録する",
    "送信",
  ])("leaves a button that says %s", (text) => {
    expect(read(page({ button: `<button>${text}</button>` }), "Verify your identity")).toBe(
      undefined,
    );
  });
  it.each(["Go back", "Use password instead", "Use your password", "パスワードで認証"])(
    "reads a page that also has a button that says %s",
    (text) => {
      expect(pressed(page({ other: `<button>${text}</button>` }))).toBe("VERIFY");
    },
  );
  it.each([
    ["Question Mark", "VERIFY"],
    ["question-mark icon", "VERIFY"],
    ["Question", undefined],
    ["Security question", undefined],
    ["Question market", undefined],
  ])("takes an icon named %s for a help icon only when it says so", (name, text) => {
    const icon = `<svg width="20" height="20"><title>${name}</title><rect width="9" height="9"/></svg>`;
    const other = `<div>${icon}<span>Try another way?<span role="button">See options</span></span></div>`;
    expect(pressed(page({ other }), "Verify your identity")).toBe(text);
  });
  it.each(["Time remaining: 4:59", "This page expires in 4:59", "有効期限：４分５９秒"])(
    "takes %s in an alert for no error",
    (time) => {
      const alert = (text: string) => page({ time: `<span role="alert">${text}</span>` });
      const { said } = read(alert(time))!;
      expect(read(alert(time.replace(/[9９]/u, "8")))!.said).toBe(said);
    },
  );
  it.each([
    ["We'll text you a code. You can also use a passkey.", "Continue"],
    ["A verification code will go to your email. Passkeys can be used on the next page.", "Next"],
    ["認証コードをメールでお送りします。パスキーもご利用いただけます。", "次へ"],
    ["SMSで認証番号を送ります。パスキーも使えます。", "次へ"],
    ["マイナンバーカードで本人確認をします。パスキーでもできます。", "次へ"],
    ["We'll send a push notification to your phone. You can also use a passkey.", "Continue"],
    ["Use a passkey, or we will send you a one-time password.", "Continue"],
    ["Answer in the app or use a passkey.", "Continue"],
    ["We'll look at your passport. Passkeys work too.", "Continue"],
    ["Passkeys are supported on this site.", "Continue"],
    ["アプリに通知を送ります。パスキーも使えます。", "次へ"],
    ["運転免許証を読み取ります。パスキーでもできます。", "次へ"],
    ["秘密の答えを入れるか、パスキーを使います。", "次へ"],
    ["We'll send an OTP to your mobile. Use your passkey instead.", "Continue"],
    ["We'll look for a push on your phone. Use a passkey.", "Continue"],
    ["Use your passkey. Your message will be sent.", "Continue"],
    ["番号をお送りします。パスキーを使うこともできます。", "次へ"],
    ["パスキーで認証してください。回答が送信されます。", "次へ"],
    ["Passkeys are more secure than passwords.", "Continue"],
    ["We recommend a passkey.", "Continue"],
    ["この端末でパスキーが使えるようになります。", "次へ"],
    ["Use your passkey. The recipient will get the funds.", "Continue"],
    ["Use your passkey. You will be logged out on all devices.", "Continue"],
    ["Use your passkey. This will replace your old address.", "Continue"],
    ["パスキーで認証してください。投票が完了します。", "次へ"],
    ["パスキーで認証してください。データがなくなります。", "次へ"],
    ["Start using passkeys.", "Continue"],
    ["Protect your account with a passkey.", "Continue"],
    ["Your passkey will be stored on this device.", "Continue"],
    ["We will generate a passkey for you.", "Continue"],
    ["パスキーを使い始めましょう。", "続ける"],
    ["パスキーによる本人確認のご案内", "次へ"],
  ])("reads no page that says %s", (text, button) => {
    const parts = { head: "Verify it's you", text, button: `<button>${button}</button>` };
    expect(read(page(parts), "本人確認")).toBeUndefined();
  });
  it.each([
    ["Use the passkey saved on this device.", "Verify your identity | Example Card"],
    ["To get started, use your passkey.", "Verify your identity"],
    ["We ask for your passkey to protect your account.", "Confirm your identity"],
    ["この端末に保存されているパスキーを使います。", "本人確認 | 例カード"],
    ["はじめにパスキーで認証してください。", "本人確認"],
    ["パスキーを使います。指紋認証や画面ロックで認証します。", "本人確認"],
  ])("reads a page that says %s", (text, title) => {
    expect(pressed(page({ head: "Security", text }), title)).toBe("VERIFY");
  });
  it.each([
    "Not now",
    "Not right now",
    "Dismiss",
    "後にする",
    "また今度",
    "今はやめておく",
    "Skip for now",
    "Maybe later",
    "No thanks",
    "スキップ",
    "あとで",
    "今はしない",
  ])("reads no page with a link that says %s", (text) => {
    expect(read(page({ other: `<a href="/home">${text}</a>` }))).toBeUndefined();
  });
  it("says the same while its time counts down", () => {
    const { said } = read(page())!;
    expect(said).toBeTruthy();
    expect(
      read(page({ time: "You have <span>3</span> minutes <span>5</span> seconds remaining." }))!
        .said,
    ).toBe(said);
    expect(read(page({ text: "Your browser asks for a passkey." }))!.said).not.toBe(said);
  });

  it.each<[string, Parameters<typeof page>[0]]>([
    ["names no passkey", { head: "Verify it's you", text: "Your browser will prompt you." }],
    ["makes a passkey", { head: "Verify it's you", text: "Create a passkey to go on." }],
    ["offers one", { head: "Sign in faster with a passkey" }],
    ["says that one failed", { text: "We couldn't verify your passkey." }],
    ["shows an error", { around: `<div role="alert">Something went wrong.</div>` }],
    ["pays", { head: "Verify it's you to complete your payment" }],
    ["closes an account", { text: "Use your passkey to close your account." }],
    ["changes something", { head: "Verify it's you to change your password" }],
    ["shows an amount", { text: "Verify $250.00 with your passkey." }],
    ["asks for a field too", { other: `<input name="note">` }],
    ["asks for a password", { other: `<form><input type="password"></form>` }],
    ["has another button", { other: "<button>Not now</button>" }],
    ["has two such buttons", { other: "<button>Continue</button>" }],
    ["has a disabled button", { button: "<button disabled>VERIFY</button>" }],
    ["hides its button", { button: `<button style="opacity: 0">VERIFY</button>` }],
    [
      "lies behind a layer",
      { around: `<div style="position: fixed; inset: 0; background: white">Cookies</div>` },
    ],
    ["asks in a dialog", { button: `<div role="dialog"><button>VERIFY</button></div>`, other: "" }],
  ])("reads no page that %s", (_, parts) => {
    expect(read(page(parts), "Verify your identity")).toBeUndefined();
  });
  it("reads no page that does not say that it confirms", () => {
    expect(read(page({ head: "Passkeys" }), "Passkeys")).toBeUndefined();
  });
});
