import { afterEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";

// Pages whose code a login had the site send before the amendment of 2026-12-30 to ADR 0092, with
// harmless notes and other parts beside: one address or phone to choose, a button that only
// sends, and a mail's button of a sign-in without a password. No word or address on them may
// stop the press, only a ticked box. Synthetic addresses and numbers only.
type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
}));
vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      id: "synthetic-extension",
      onMessage: {
        addListener: (listener: Listener) => listeners.push(listener),
        removeListener: () => undefined,
      },
    },
  },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    if (message["type"] === "login.operation.authorize") return true;
    if (message["type"] === "login.destination.check") return { ok: true };
    return { ok: false, reason: "stale-document" };
  },
}));

let uninstall: (() => void) | undefined;
const originalTitle = document.title;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  listeners.length = 0;
  sent.length = 0;
  document.body.innerHTML = "";
  document.title = originalTitle;
});

const target = { by: "id" as const, value: "go" };
const path = () => observedPath(location.pathname);
async function ask(message: Record<string, unknown>) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const answer: { value?: unknown } = {};
  for (const listener of listeners)
    listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, (value) => {
      answer.value = value;
    });
  await vi.waitFor(() => expect(answer.value).toBeDefined(), { timeout: 9_000 });
  return answer.value as Record<string, unknown>;
}

const kinds = ["address", "phone", "sends", "mail", "ways"] as const;
type Kind = (typeof kinds)[number];
/** The page of one kind, with `more` in its form and `around` before it. */
const body: Record<Kind, (more: string) => string> = {
  address: (more) => `<h1>ワンタイムパスワード送付先の選択</h1><form id="f">
    <input type="radio" name="to" id="to"><label for="to">メール q*****2@example.com</label>${more}
    <button type="button" id="go">次へ</button></form>`,
  phone: (more) => `<h1>ワンタイムパスワード送付先の選択</h1><form id="f">
    <input type="radio" name="to" id="to"><label for="to">SMS 090-****-1234</label>${more}
    <button type="button" id="go">送信する</button></form>`,
  sends: (more) => `<form id="f"><p>本人認証</p>
    <p>以下のメールアドレスに認証コードが送信されます。</p><p>登録のアドレス</p>${more}
    <button type="button" id="go">認証コードを送信する</button></form>`,
  mail: (more) => `<form id="f"><p>本人認証</p>
    <p>登録されているメールアドレスに認証コードが送信されます。</p>${more}
    <button type="button" id="go">Eメールで認証する</button></form>`,
  ways: (more) => `<form id="f"><p>本人認証</p>
    <div><button type="button" id="go">Eメールで認証する</button>
      <p>登録されているメールアドレスに認証コードが送信されます。</p></div>
    <div><button type="button" id="phone">電話で認証する</button>
      <p>登録されている電話番号から電話をかけて認証します。</p></div>${more}</form>`,
};
/** Whether the login presses the button of such a page, and what it pressed. */
async function presses(kind: Kind, more: string, around = "") {
  document.title = "認証方法の選択";
  document.body.innerHTML = around + body[kind](more);
  const pressed: string[] = [];
  const record = (event: Event) => {
    const { id } = (event.target as Element).closest("button") ?? {};
    if (id === undefined) return;
    pressed.push(id);
    document.body.innerHTML = "<h1>認証コードの入力</h1><input>";
  };
  document.addEventListener("click", record);
  uninstall = installLoginContent();
  await vi.waitFor(() =>
    expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
  );
  const mails = kind === "mail" || kind === "ways";
  const { checks } = (await ask({
    type: "login.observe",
    path: path(),
    targets: [target],
    require: [mails ? "email-code-choice" : "code-destination"],
    explain: true,
  })) as { checks: string[] };
  await ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-floor",
      operationId: `operation-${kind}`,
      policyRevision: 1,
      expiresAt: Date.now() + 8_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-floor" },
      stepIndex: 2,
      step: {
        kind: "click",
        path: path(),
        target,
        purpose: "advance",
        ...(mails ? {} : { sendsCode: true }),
      },
    },
    ...(mails ? { emailCodeChoice: true } : {}),
    values: [],
  });
  document.removeEventListener("click", record);
  return { ok: checks[0] === "ok", pressed };
}

/**
 * Each with whether it stops a page that must only confirm a sign-in (`confirmsSignIn`), as one
 * without a heading that asks where the code goes always had to.
 */
const notes: [string, true?][] = [
  ["口座開設時のメールアドレスに認証コードを送信します。", true],
  ["会員登録時のメールアドレスにワンタイムパスワードを送信します", true],
  ["端末を登録する必要はありません。", true],
  ["端末登録の有効期限が切れています。", true],
  ["ご登録済みの端末をお使いください。"],
  ["この端末の登録がないため、確認が必要です。", true],
  ["ご利用の端末がご登録の端末と異なります。"],
  ["カスタマーサービス cs@site.example"],
  ["Email: cs@site.example"],
  ["送信アドレス：no-reply@site.example"],
  ["no-reply@site.example からのメールを受信できるよう設定してください。"],
  ["お問い合わせ</p><p>support@site.example"],
  ["届かない場合は、再発行してください", true],
  ["領収書はマイページで発行します。"],
  ["We don't recognize this device."],
  ["This device will not be remembered."],
];
describe("a page whose code Pateat always had sent", () => {
  it.each(notes.flatMap(([note, stops = false]) => kinds.map((kind) => ({ kind, note, stops }))))(
    "is read as before ($kind) beside: $note",
    async ({ kind, note, stops }) => {
      const left = stops && kind !== "address" && kind !== "phone";
      expect(await presses(kind, `<p>${note}</p>`)).toEqual(
        left ? { ok: false, pressed: [] } : { ok: true, pressed: ["go"] },
      );
    },
  );

  const box = (more: string, label = "次回から省略する") =>
    `<label><input type="checkbox" ${more}>${label}</label>`;
  it.each<[string, Kind[], string, string?]>([
    ["a box that is not ticked", ["address", "phone", "mail", "ways"], box("")],
    ["a list", ["address", "phone", "mail", "ways"], `<div role="combobox">日本語</div>`],
    [
      "a menu's ticked box in the header",
      ["address", "phone", "mail", "ways"],
      "",
      `<header>${box("checked", "メニュー")}</header>`,
    ],
    [
      "an app's button",
      ["mail", "ways"],
      `<button type="button" id="app">アプリで認証する</button>`,
    ],
    ["an app's link", ["mail", "ways"], `<a href="/app">認証アプリで認証する</a>`],
    ["an unknown button", ["mail", "ways"], `<button type="button">同意する</button>`],
    ["a radio button", ["mail", "ways"], `<input type="radio" name="lang">日本語`],
  ])("is pressed beside %s", async (_, on, more, around) => {
    for (const kind of on) {
      // oxlint-disable-next-line no-await-in-loop -- one page at a time
      expect(await presses(kind, more, around)).toEqual({ ok: true, pressed: ["go"] });
      uninstall?.();
      sent.length = listeners.length = 0;
    }
  });
});
