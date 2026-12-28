import { afterEach, describe, expect, it } from "vitest";
import { timeoutReturn } from "./timeout-notice";

// Runs in Chromium (vitest browser mode) so layout and visibility are real. Synthetic
// hosts only.
afterEach(() => {
  document.body.innerHTML = "";
});

/** Mobile Suica's notice, read from the cloud without an account on 2026-12-28. */
const suica = `
  <div class="header"><a href="https://www.synthetic.example/" target="_blank">JR</a></div>
  <ul><li style="display:none"><a href="/cm/top">会員メニュートップへ</a></li>
    <li style="display:none"><a href="javascript:transferLogout();">ログアウト</a></li></ul>
  <p>ご案内</p>
  <form action="" method="post"><input type="hidden" name="off" value="off">
    <p>画面を操作することなく20分が経過しました。<br>お手数ですが会員メニュートップに戻って、再度実行してください。</p>
    <p><input id="back" type="button" value="会員メニュートップへ"></p></form>
  <p>Copyright &copy; Synthetic Company</p>`;
const found = (html: string) => {
  document.body.innerHTML = html;
  return timeoutReturn(document)?.id;
};
const notice = (text: string, control = '<button id="back" type="button">トップへ戻る</button>') =>
  found(`<main><p>${text}</p>${control}</main>`);

describe("timeoutReturn", () => {
  it("finds the one button of Mobile Suica's notice", () => {
    expect(found(suica)).toBe("back");
  });

  it.each([
    "セッションの有効期限が切れました。",
    "セッションがタイムアウトしました。もう一度やり直してください。",
    "タイムアウトしました。",
    "一定時間が経過したため、ログアウトしました。",
    "一定時間操作がなかったため、自動的にログアウトしました。",
    "一定時間ご利用がなかったため、自動的にログアウトしました。",
    "Your session has expired.",
    "Your session timed out. Please sign in again.",
    "You were logged out due to inactivity.",
    "You have been logged out because of inactivity.",
    "Session timeout",
    "画面を操作することなく<br>20分が経過しました。",
    "セッションの有効期限が<br>切れました。",
    "一定時間操作が行われなかったため、ログアウトしました。",
    "一定時間アクセスがなかったため、ログアウトされました。",
    "サーバーとのセッションがタイムアウトしました。",
  ])("reads %s as a session that timed out", (text) => {
    expect(notice(text)).toBe("back");
  });

  it.each([
    "ログアウトしました。ご利用ありがとうございました。",
    "お客様のセッションはまもなくタイムアウトします。",
    "通信がタイムアウトしました。",
    "The connection to the server timed out.",
    "Your session is about to end.",
    "ページが見つかりません。",
    "ご注文から20分が経過しました。",
    "セッションは30分間有効です。",
    // A deliberate logout, which is never undone.
    "You have successfully logged out. Your session has ended.",
    "You signed out and your session has ended.",
    "ログアウトしました。セッションは正常に終了しました。",
    "ログアウトしました。<br>※一定時間操作がない場合、自動的にログアウトされます。",
    "ログアウトしました。セッションは無効になりました。",
    "Signed out. For your security, you are logged out automatically after 15 minutes of inactivity.",
    // Something else than the session ran out.
    "有効期限を過ぎたため、このURLはご利用いただけなくなりました。",
    "認証コードの有効時間を過ぎました。もう一度メールを送信してください。",
    "購入手続きの制限時間を過ぎました。",
    "This session has ended. The recording will be available soon.",
    "このセッションは終了しました。",
    // Not a fact.
    "お申し込みは完了しました。セッションが切れた場合は、再度ログインしてください。",
    "You will be logged out in 2 minutes due to inactivity.",
    "Your session will be timed out after 20 minutes.",
    "Your session has not expired.",
  ])("leaves %s alone", (text) => {
    expect(notice(text)).toBeUndefined();
  });

  it.each([
    '<a id="back" href="/login">ログイン画面へ</a>',
    '<a id="back" href="/">ホームへ</a>',
    '<button id="back" type="button">Sign in again</button>',
    '<button id="back" type="button">Return to login</button>',
    '<button id="back" type="button">Log back in</button>',
  ])("takes %s as the way back", (control) => {
    expect(notice("Your session has expired.", control)).toBe("back");
  });

  it.each([
    ["one that says nothing of where it leads", '<button type="button">OK</button>'],
    ["one that logs out", '<button type="button">ログアウト</button>'],
    ["one that goes to pay", '<a href="/pay">Go to checkout</a>'],
    ["one for the desktop page", '<a href="/pc">デスクトップ版を表示</a>'],
    ["one that signs up", '<a href="/new">ログイン用アカウントの新規登録</a>'],
    ["one that submits a form", "<form><button>トップへ戻る</button></form>"],
    ["one that is disabled", '<button type="button" disabled>トップへ戻る</button>'],
    ["one only an image names", '<a href="/"><img alt="トップへ" width="20" height="20"></a>'],
    ["one that opens another tab", '<a href="/" target="_blank">トップへ戻る</a>'],
    ["none", ""],
  ])("finds nothing in a notice with %s", (_name, control) => {
    expect(notice("セッションの有効期限が切れました。", control)).toBeUndefined();
  });

  it.each([
    ["another button", '<button type="button">閉じる</button>'],
    ["another link", '<a href="/help">ヘルプ</a>'],
    ["a field", '<input type="text" aria-label="番号">'],
    ["a frame", '<iframe srcdoc="<input type=password>"></iframe>'],
    ["an image map", '<map name="m"><area href="/help" alt="ヘルプ"></map>'],
    ["a tab stop a script handles", '<div tabindex="0" style="cursor:pointer">次へ</div>'],
    ["a control only a script makes one", '<span onclick="void 0">次へ</span>'],
  ])("finds nothing beside %s", (_name, more) => {
    expect(found(suica + more)).toBeUndefined();
  });

  it("does not count the source's indentation", () => {
    const indented = `\n${" ".repeat(40)}`;
    expect(notice(`${indented.repeat(20)}セッションが切れました。${indented.repeat(20)}`)).toBe(
      "back",
    );
  });

  it("finds nothing in a long page that mentions a timeout", () => {
    expect(notice(`セッションが切れました。${"このページは使い方を説明します。".repeat(60)}`)).toBe(
      undefined,
    );
  });
});
