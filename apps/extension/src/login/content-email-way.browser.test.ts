import { emailCodeRefusal, type LoginObservation } from "@pateat/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";

// The press that takes a mailed code on a page whose buttons are the ways to confirm a sign-in,
// also after a password (ADR 0092 amendment of 2026-12-30), as the document runs it, and what the
// page says of the address for the item's username. Synthetic addresses and numbers only.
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
let stop: (() => void) | undefined;
const originalTitle = document.title;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  stop?.();
  stop = undefined;
  listeners.length = 0;
  sent.length = 0;
  document.body.innerHTML = "";
  document.title = originalTitle;
});

const target = { by: "id" as const, value: "mail" };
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
let operations = 0;
async function press(time = 8_000, destination?: { username?: string; channel?: "email" }) {
  operations += 1;
  const { ok, reason } = await ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-way",
      operationId: `operation-${operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + time,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-way" },
      stepIndex: 2,
      step: { kind: "click", path: path(), target, purpose: "advance" },
    },
    emailCodeChoice: true,
    emailCodeStrict: true,
    values: [],
    ...(destination ? { destination } : {}),
  });
  return { ok, reason };
}
const check = async () =>
  (
    (await ask({
      type: "login.observe",
      path: path(),
      targets: [target],
      require: ["email-code-choice-strict"],
      explain: true,
    })) as { checks: string[] }
  ).checks[0];
const option = (username?: string, strict = true) =>
  ask({
    type: "login.destination.option",
    path: path(),
    target,
    emailCodeChoice: true,
    ...(strict ? { emailCodeStrict: true } : {}),
    ...(username ? { username } : {}),
  });

/** One way: its button in a part of its own, with what the page says beside it. */
const way = (id: string, label: string, says = "") =>
  `<div><button type="button" id="${id}">${label}</button><p>${says}</p></div>`;
const mail = (says = "登録されているメールアドレスに認証コードが送信されます") =>
  way("mail", "Eメールで認証する", says);
const phone = (label = "電話で認証する", says = "", id = "phone") => way(id, label, says);
const back = `<a href="javascript:void(0)" onclick="return false" id="back">戻る</a>`;
/** The page after a password. Its mail's button leads to `after`, or by default to the code's. */
async function page(
  ways: string,
  {
    more = "",
    title = "認証方法の選択",
    after = () => {
      document.body.innerHTML = "<h1>認証コードの入力</h1><input>";
    },
  }: { more?: string; title?: string; after?: () => void } = {},
) {
  document.title = title;
  document.body.innerHTML = `<header><button type="button">メニュー</button><a href="/app">認証アプリ</a></header>
    <main><h1>本人認証</h1><form id="f">${ways}${back}</form>${more}</main>
    <footer><button type="button">お問い合わせ</button></footer>`;
  const pressed: string[] = [];
  const record = (event: Event) => {
    const button = (event.target as Element).closest("button, a");
    if (button) pressed.push(button.id);
    if (button?.id === "mail") after();
  };
  document.addEventListener("click", record);
  stop = () => document.removeEventListener("click", record);
  uninstall = installLoginContent();
  await vi.waitFor(() =>
    expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
  );
  return pressed;
}

describe("the ways to confirm a sign-in that a page offers as buttons", () => {
  it.each<[string, string, { more?: string }?]>([
    ["a phone", mail() + phone()],
    ["a phone that calls", mail() + phone("電話をかけて認証する")],
    ["a text message", mail() + phone("SMSで認証する")],
    ["no other way", mail()],
    [
      "a text message and a call to one number",
      mail() +
        phone("SMSで認証する", "090-****-1234") +
        phone("音声通話で認証する", "090-****-1234 に電話します", "call"),
    ],
    [
      "a phone in English",
      way("mail", "Verify by email", "We'll send a verification code") + phone("Verify by phone"),
    ],
    ["a button that goes back", mail() + phone() + `<button type="button">前の画面に戻る</button>`],
    ["a link of help", mail() + phone(), { more: `<a href="/help">よくあるご質問</a>` }],
    [
      "a cookie notice with a box to tick",
      mail(),
      {
        more: `<div style="position:fixed;bottom:0"><label><input type="checkbox">分析</label><button type="button">同意する</button></div>`,
      },
    ],
    ["a cookie notice in the page", mail() + phone(), { more: way("agree", "同意する") }],
    [
      "a chat and a button back to the top",
      mail() + phone(),
      {
        more: `<div style="position:fixed"><button type="button">チャット</button></div><button type="button" style="position:fixed"></button>`,
      },
    ],
    [
      "a sender's address in a note",
      mail(
        "登録されているメールアドレスに認証コードが送信されます。<br>no-reply@site.example からのメールを受信できるようにしてください。",
      ) + phone(),
    ],
    [
      "a device that is not known",
      mail() + phone(),
      { more: "<p>We don't recognize this device.</p>" },
    ],
  ])("take the mail beside %s", async (_, ways, change) => {
    const pressed = await page(ways, change);
    expect(await check()).toBe("ok");
    expect(await press()).toEqual({ ok: true });
    expect(pressed).toEqual(["mail"]);
  });

  it("are described so that the service learns the mail's button", async () => {
    await page(mail("p*****1@example.com に認証コードを送信します") + phone());
    const { observation } = (await ask({ type: "login.extract", page: "signed-in" })) as {
      observation: LoginObservation;
    };
    expect(observation.complete).toBe(true);
    const button = observation.candidates.find(({ label }) => label === "Eメールで認証する")!;
    expect(emailCodeRefusal(observation, button)).toBe(false);
    expect(JSON.stringify(observation)).not.toMatch(/p\*+1/u);
  });

  const box = (type: string, label: string) =>
    `<label><input type="${type}" name="more">${label}</label>`;
  it.each<[string, string, string, { more?: string; title?: string }?]>([
    ["a second mail", "code-destinations", mail() + way("mail2", "メール認証")],
    [
      "another button that names a mail",
      "code-destinations",
      mail() + way("mail2", "Eメール q*****2@example.com"),
    ],
    [
      "two addresses beside the one button",
      "code-destinations",
      mail("認証コードを送信します p*****1@example.com q*****2@example.com") + phone(),
    ],
    [
      "two phones",
      "code-destinations",
      mail() +
        phone("SMSで認証する", "090-****-1234") +
        phone("電話で認証する", "03-****-5678", "home"),
    ],
    [
      "a text message and a call that show no number",
      "code-destinations",
      mail() + phone("SMSで認証する") + phone("音声通話で認証する", "", "call"),
    ],
    [
      "an authenticator app",
      "code-destinations",
      mail() + phone() + way("app", "認証アプリで認証する"),
    ],
    ["an app", "code-destinations", mail() + phone() + way("app", "アプリで認証する")],
    ["a push message", "code-destinations", mail() + way("push", "プッシュ通知で認証する")],
    ["a passkey", "code-destinations", mail() + way("key", "パスキーで認証する")],
    ["a button that is not known", "code-destinations", mail() + way("skip", "あとで設定する")],
    ["a button without a name", "code-destinations", mail() + way("icon", "")],
    [
      "a passkey outside its form",
      "code-destinations",
      mail() + phone(),
      { more: way("key", "パスキーで認証する") },
    ],
    [
      "an app outside its form",
      "code-destinations",
      mail() + phone(),
      { more: way("app", "Use an app") },
    ],
    [
      "an authenticator app in a bar that stays in place",
      "code-destinations",
      mail() + phone(),
      { more: `<div style="position:fixed">${way("app", "認証アプリで認証する")}</div>` },
    ],
    [
      "a device that will be remembered",
      "code-task",
      mail() + phone(),
      { more: "<p>This device will be remembered.</p>" },
    ],
    [
      "a way drawn by a script",
      "code-destinations",
      `${mail()}<div tabindex="0" style="cursor:pointer">認証アプリで認証する</div>`,
    ],
    [
      "a link to an app",
      "code-destinations",
      `${mail() + phone()}<a href="/app">認証アプリで認証する</a>`,
    ],
    [
      "a link to other ways",
      "code-destinations",
      `${mail() + phone()}<a href="/other">その他の方法</a>`,
    ],
    ["a radio button", "code-beside", mail() + phone() + box("radio", "自宅")],
    ["a box to tick", "code-beside", mail() + phone() + box("checkbox", "次回から省略する")],
    [
      "a list",
      "code-beside",
      `${mail() + phone()}<ul role="listbox"><li role="option">自宅</li></ul>`,
    ],
    ["an input", "code-beside", `${mail() + phone()}<input name="memo">`],
    ["an amount", "code-beside", `${mail() + phone()}<p>10,000円</p>`],
    ["a payment's title", "code-task", mail() + phone(), { title: "お支払いの確認" }],
    [
      "a press that registers the device",
      "code-task",
      mail("認証コードを送信し、このブラウザを記憶します") + phone(),
    ],
    [
      "a device to register, beside the only mail",
      "code-task",
      mail(),
      { more: "<p>この端末の登録が必要です。</p>" },
    ],
  ])("leave a page with %s to the person", async (_, miss, ways, change) => {
    const pressed = await page(ways, change);
    expect(await check()).toBe(miss);
    expect(await option("person1@example.com")).toEqual({ ok: false });
    expect(await press()).toEqual({ ok: false, reason: "structural-mismatch" });
    expect(pressed).toEqual([]);
  });

  it.each([
    ["p*****1@example.com", "", "fits"],
    ["q*****2@example.com", "", "differs"],
    ["", "p*****1@example.com", "fits"],
    ["", "q*****2@example.com", "differs"],
    ["", "", "unknown"],
  ])("compare the address on or beside the button (%j, %j)", async (own, beside, recipient) => {
    const username = "person1@example.com";
    const pressed = await page(
      way("mail", `メールで認証する ${own}`, `認証コードを送信します ${beside}`) +
        phone("SMSで認証する", "090-****-1234") +
        "<p>ログイン中: someone@example.com</p>",
    );
    expect(await option(username)).toEqual({ ok: true, channel: "email", recipient });
    const refused = recipient === "differs";
    expect(await press(8_000, { username, channel: "email" })).toEqual(
      refused ? { ok: false, reason: "structural-mismatch" } : { ok: true },
    );
    expect(pressed).toEqual(refused ? [] : ["mail"]);
  });

  // As a login without a password asks, whose site sends a code anyway.
  it.each([
    ["メールで認証する（q*****2@example.com）", "uncompared", "differs"],
    ["メールで認証する（p*****1@example.com）", "uncompared", "fits"],
    ["メールで認証する", "unknown", "unknown"],
  ])("compare only an address in the button's own text: %s", async (label, first, recipient) => {
    await page(way("mail", label, "認証コードを送信します q*****2@example.com") + phone());
    const answer = { ok: true, channel: "email" };
    expect(await option(undefined, false)).toEqual({ ...answer, recipient: first });
    expect(await option("person1@example.com", false)).toEqual({ ...answer, recipient });
  });

  it("press nothing once another's address is drawn after the first reading", async () => {
    const pressed = await page(mail() + phone());
    expect(await option()).toEqual({ ok: true, channel: "email", recipient: "uncompared" });
    document.querySelector("#mail")!.addEventListener("pointerdown", () => {
      document.querySelector("#mail + p")!.textContent = "q*****2@example.com";
    });
    await press(2_500, { username: "person1@example.com", channel: "email" });
    expect(pressed).toEqual([]);
  });

  it("press the mail beside a sender's address, whoever the item is for", async () => {
    const note =
      "認証コードを送信します。no-reply@site.example からのメールを受信できるようにしてください。";
    const pressed = await page(mail(note) + phone());
    const username = "person1@example.com";
    expect(await option(username)).toEqual({ ok: true, channel: "email", recipient: "unknown" });
    expect(await press(8_000, { username, channel: "email" })).toEqual({ ok: true });
    expect(pressed).toEqual(["mail"]);
  });

  // Without a form, the part of the page that holds the ways is their choice.
  it.each<[string, string, string, string]>([
    [
      "an unknown button among them",
      mail() + phone() + way("skip", "あとで設定する"),
      "",
      "code-destinations",
    ],
    ["a cookie notice beside them", mail() + phone(), way("agree", "同意する"), "ok"],
    [
      "an unknown button beside the only mail",
      mail(),
      way("skip", "あとで設定する"),
      "code-destinations",
    ],
    [
      "a notice that stays in place beside the only mail",
      mail(),
      `<div style="position:fixed">${way("agree", "同意する")}</div>`,
      "ok",
    ],
  ])("are read without a form, with %s", async (_, ways, more, miss) => {
    await page("");
    document.querySelector("main")!.outerHTML =
      `<div id="app"><h1>本人認証</h1><div>${ways}</div>${more}</div>`;
    expect(await check()).toBe(miss);
  });

  it("press nothing once a way appeared while the press began", async () => {
    const pressed = await page(mail() + phone());
    document.querySelector("#mail")!.addEventListener("pointerdown", () => {
      document.querySelector("#f")!.insertAdjacentHTML("beforeend", way("key", "パスキー"));
    });
    await press(2_500);
    expect(pressed).toEqual([]);
  });

  /** A question the page asks once the mail's button is pressed. */
  const asks = (question: string) => () =>
    void setTimeout(() => {
      document.body.insertAdjacentHTML(
        "beforeend",
        `<div role="dialog" aria-modal="true"><p>${question}</p><button type="button" id="no">キャンセル</button><button type="button" id="yes">はい</button></div>`,
      );
      document.querySelector("#yes")!.addEventListener("click", () => {
        document.body.innerHTML = "<h1>認証コードの入力</h1><input>";
      });
    }, 50);
  it("agree to the question whether to send the code", async () => {
    const pressed = await page(mail() + phone(), {
      after: asks("登録済みのメールアドレスに認証コードを送信しますか？"),
    });
    expect(await press()).toEqual({ ok: true });
    expect(pressed).toEqual(["mail", "yes"]);
  });
  it("leave any other question to the person", async () => {
    const pressed = await page(mail() + phone(), {
      after: asks("メールアドレスを登録しますか？"),
    });
    expect(await press(2_500)).toEqual({ ok: true });
    expect(pressed).toEqual(["mail"]);
  });
  it("wait for no question once the page went on in place", async () => {
    await page(mail() + phone(), {
      after: () => (document.querySelector("main")!.innerHTML = "<p>送信しました</p>"),
    });
    const started = Date.now();
    expect(await press()).toEqual({ ok: true });
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});
