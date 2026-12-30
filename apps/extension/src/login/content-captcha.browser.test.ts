import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";

// A click whose button the page keeps disabled beside a CAPTCHA the person has not solved
// (ADR 0029, S4, amendment of 2026-12-19), as Zenn's 確認コードを送信 beside Cloudflare
// Turnstile on 2026-12-19: the click is left to the person, as one under a CAPTCHA is,
// instead of failing as a missing target. Synthetic page; the CAPTCHA frame loads nothing.
type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, hooks } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  hooks: { destination: undefined as (() => void) | undefined },
}));
vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      id: "synthetic-extension",
      onMessage: {
        addListener: (listener: Listener) => listeners.push(listener),
        removeListener: (listener: Listener) => {
          const index = listeners.indexOf(listener);
          if (index >= 0) listeners.splice(index, 1);
        },
      },
    },
  },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    if (message["type"] === "login.operation.authorize") return true;
    if (message["type"] === "login.destination.check") {
      hooks.destination?.();
      return { ok: true };
    }
    return { ok: false, reason: "stale-document" };
  },
}));
let uninstall: (() => void) | undefined;
let operation = 0;
beforeEach(() => {
  operation = 0;
  hooks.destination = undefined;
  sent.length = 0;
  listeners.length = 0;
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  document.body.innerHTML = "";
});

const turnstile =
  '<iframe src="https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2/av0/rcv/0/synthetic/light/normal/auto/" srcdoc="" width="300" height="65" title="Widget containing a Cloudflare security challenge"></iframe>';
const page = (token = "") => `<form><label>メールアドレス <input id="email" type="email"></label>
  <div>${turnstile}<input type="hidden" name="cf-turnstile-response" value="${token}"></div>
  <button id="send" disabled>確認コードを送信</button></form>`;

async function install(html: string) {
  document.body.innerHTML = html;
  uninstall = installLoginContent();
  await vi.waitFor(() =>
    expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
  );
}
async function execute(step: Record<string, unknown>, values: unknown[] = []) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  let answer: unknown;
  operation += 1;
  const message = {
    version: 1,
    token,
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-captcha",
      operationId: `operation-${operation}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-captcha" },
      stepIndex: operation - 1,
      step,
    },
    values,
  };
  for (const listener of listeners)
    listener(message, { id: "synthetic-extension" }, (reply) => {
      answer = reply;
    });
  await vi.waitFor(() => expect(answer).toBeDefined());
  return answer;
}
const path = () => observedPath(location.pathname);
const fillEmail = () =>
  execute(
    {
      kind: "fill",
      effect: "prepare",
      path: path(),
      fields: [{ slot: "username", target: { by: "id", value: "email" } }],
    },
    [{ slot: "username", value: "fixture@example.com" }],
  );
const pressSend = () =>
  execute({ kind: "click", path: path(), target: { by: "id", value: "send" }, purpose: "submit" });

test("leaves a button disabled beside an unsolved CAPTCHA to the person", async () => {
  await install(page());
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({ ok: false, reason: "captcha" });
  // The address stays for the person's press.
  expect((document.getElementById("email") as HTMLInputElement).value).toBe("fixture@example.com");
});

test("still misses a disabled button once the CAPTCHA passed, or without one", async () => {
  await install(page("synthetic-token"));
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({
    ok: false,
    reason: "structural-mismatch",
    detail: "target-missing",
  });
  uninstall?.();
  sent.length = 0;
  listeners.length = 0;
  await install(page().replace(turnstile, ""));
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({
    ok: false,
    reason: "structural-mismatch",
    detail: "target-missing",
  });
});

test("never presses the disabled button when the CAPTCHA passes during the click's checks", async () => {
  // The form posts to another origin, so the click asks the background about it first;
  // Turnstile writes its token meanwhile.
  await install(page().replace("<form>", '<form action="https://other.example/send">'));
  const send = document.getElementById("send")!;
  const pressed: string[] = [];
  for (const type of ["pointerdown", "mousedown", "click"])
    send.addEventListener(type, () => pressed.push(type));
  expect(await fillEmail()).toMatchObject({ ok: true });
  const checks = sent.length;
  hooks.destination = () => {
    (document.querySelector('[name="cf-turnstile-response"]') as HTMLInputElement).value =
      "synthetic-token";
  };
  const answer = await pressSend();
  expect(answer).toMatchObject({ ok: false, reason: "captcha" });
  expect(sent.slice(checks).some((entry) => entry["type"] === "login.destination.check")).toBe(
    true,
  );
  expect(pressed).toEqual([]);
});

test("misses an element that is not clickable for another reason beside the CAPTCHA", async () => {
  await install(page().replace('<button id="send" disabled>', '<button id="send" inert>'));
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({
    ok: false,
    reason: "structural-mismatch",
    detail: "target-missing",
  });
});

// The owner on 2026-12-26: wait as long as the page shows the CAPTCHA unsolved, without the
// worker reading the page over and over (ADR 0029 amendment of 2026-12-26).
async function stateOnceSettled(captchaWithinMs: number) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const message = { version: 1, token, type: "login.state", captchaWithinMs };
  let answer: unknown;
  for (const listener of listeners)
    listener(message, { id: "synthetic-extension" }, (reply) => {
      answer = reply;
    });
  return { answered: () => answer };
}

test("answers a CAPTCHA wait only once Turnstile wrote its token", async () => {
  await install(page());
  const wait = await stateOnceSettled(60_000);
  // The page changes without the CAPTCHA passing: still unanswered.
  document.getElementById("email")!.setAttribute("placeholder", "synthetic");
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(wait.answered()).toBeUndefined();
  // Turnstile writes its token and the page turns its button on.
  (document.querySelector('[name="cf-turnstile-response"]') as HTMLInputElement).value =
    "synthetic-token";
  document.getElementById("send")!.removeAttribute("disabled");
  await vi.waitFor(() => expect(wait.answered()).toBeDefined(), { timeout: 2_000 });
  expect(wait.answered()).toMatchObject({ ok: true, signs: { captcha: true } });
  expect(wait.answered()).not.toHaveProperty("signs.captchaUnsolved");
});

test("answers a CAPTCHA wait at its bound, and at once when nothing is unsolved", async () => {
  await install(page());
  const bounded = await stateOnceSettled(300);
  await vi.waitFor(() => expect(bounded.answered()).toBeDefined(), { timeout: 2_000 });
  expect(bounded.answered()).toMatchObject({ ok: true, signs: { captchaUnsolved: true } });
  uninstall?.();
  sent.length = 0;
  listeners.length = 0;
  await install(page("synthetic-token"));
  const solved = await stateOnceSettled(60_000);
  await vi.waitFor(() => expect(solved.answered()).toBeDefined(), { timeout: 500 });
});

test("answers a CAPTCHA wait when the page's reading changes beside the unsolved CAPTCHA", async () => {
  await install(page());
  const wait = await stateOnceSettled(60_000);
  // The site goes on to its password beside the CAPTCHA, which the worker reads at once.
  const password = document.createElement("input");
  password.type = "password";
  document.querySelector("form")!.append(password);
  await vi.waitFor(() => expect(wait.answered()).toBeDefined(), { timeout: 2_000 });
  expect(wait.answered()).toMatchObject({ signs: { password: true, captchaUnsolved: true } });
});

// A picture's characters in the form itself, as gw.sega.jp's 画像認証 on 2026-12-30 (ADR 0029
// amendment of 2026-12-30): the form's button waits for them, whoever types them.
const pictureForm = (attributes = "", button = '<button id="send">ログイン</button>') =>
  `<form onsubmit="return false"><ul><li>ID <input id="email" name="id"></li><li><label>画像認証</label>
    <img alt="" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E" style="width:150px;height:40px">
    上に表示されている文字を全角ひらがなで入力してください
    <input id="letters" name="image" maxlength="5" ${attributes}></li></ul>
    ${button}</form>`;
const letters = () => document.getElementById("letters") as HTMLInputElement;
const pressEnterIn = () =>
  execute({
    kind: "click",
    press: "enter",
    path: path(),
    target: { by: "id", value: "email" },
    purpose: "submit",
  });

test.each([
  ["a click", pressSend, "", undefined],
  ["a click on a disabled button", pressSend, "", '<button id="send" disabled>ログイン</button>'],
  ["Enter, though the page requires them", pressEnterIn, "required", ""],
])(
  "leaves a form without its picture's characters to the person: %s",
  async (_name, press, attributes, button) => {
    await install(pictureForm(attributes, button));
    const submits = vi.fn<() => void>();
    document.querySelector("form")!.addEventListener("submit", submits);
    expect(await fillEmail()).toMatchObject({ ok: true });
    expect(await press()).toMatchObject({ ok: false, reason: "captcha" });
    expect((document.getElementById("email") as HTMLInputElement).value).toBe(
      "fixture@example.com",
    );
    expect(letters().value).toBe("");
    expect(submits).not.toHaveBeenCalled();
  },
);

test.each([
  ["a click", undefined, pressSend],
  ["Enter", "", pressEnterIn],
])(
  "submits a form whose picture's characters are already typed: %s",
  async (_name, button, press) => {
    await install(pictureForm("", button));
    const submits = vi.fn<() => void>();
    document.querySelector("form")!.addEventListener("submit", submits);
    expect(await fillEmail()).toMatchObject({ ok: true });
    letters().value = "あいう";
    expect(await press()).toMatchObject({ ok: true });
    expect(submits).toHaveBeenCalledOnce();
  },
);

test("answers a CAPTCHA wait once the picture's characters are typed", async () => {
  await install(pictureForm());
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({ reason: "captcha" });
  const wait = await stateOnceSettled(60_000);
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(wait.answered()).toBeUndefined();
  letters().value = "あ";
  await vi.waitFor(() => expect(wait.answered()).toBeDefined(), { timeout: 2_000 });
  // The button stays the person's: they may still be typing.
  expect(wait.answered()).toMatchObject({ signs: { captcha: true, captchaPicture: true } });
  expect(wait.answered()).not.toHaveProperty("signs.captchaUnsolved");
});

// The same check in a table, its cells in the ways real forms place them, with the fields that
// stand around a sign-in: another row's picture or a checkbox must not hide or end it.
const picture = (style = "width:150px;height:40px") =>
  `<img id="picture" alt="" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E" style="${style}">`;
const tableForm = (rows: string) =>
  `<form onsubmit="return false"><table>
    <tr><th>ログインID</th><td><input id="email" name="id"></td></tr>
    <tr><th>パスワード</th><td><input type="password" name="pass" value="synthetic"></td></tr>
    ${rows}</table>
    <label><input type="checkbox" name="memory">IDを保存</label>
    <button id="send">ログイン</button></form>`;
const watchSubmits = () => {
  const submits = vi.fn<() => void>();
  document.querySelector("form")!.addEventListener("submit", submits);
  return submits;
};

test.each([
  [
    "in the input's cell",
    `<tr><th>画像認証</th><td>${picture()}<br><input id="letters" name="x"></td></tr>`,
  ],
  [
    "in a cell of its own",
    `<tr><th>画像認証</th><td>${picture()}</td><td><input id="letters" name="x"></td></tr>`,
  ],
  [
    "in the row before",
    `<tr><td colspan="2">${picture()}</td></tr><tr><th>表示されている文字</th><td><input id="letters" name="x"></td></tr>`,
  ],
  [
    "in the row after",
    `<tr><th>画像認証</th><td><input id="letters" name="x"></td></tr><tr><td colspan="2">${picture()}</td></tr>`,
  ],
])("leaves a table's form to the person with the picture %s", async (_name, rows) => {
  await install(tableForm(rows));
  const submits = watchSubmits();
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({ ok: false, reason: "captcha" });
  expect(submits).not.toHaveBeenCalled();
  // The person types them, and the button may be pressed.
  letters().value = "abcde";
  expect(await pressSend()).toMatchObject({ ok: true });
  expect(submits).toHaveBeenCalledOnce();
});

test("presses a form whose picture check is hidden, and reads the check once it shows", async () => {
  // Sites that ask for the picture only after a refused sign-in keep its row in the page.
  await install(
    tableForm(
      `<tr id="check" style="display:none"><th>画像認証</th><td>${picture()}<input id="letters" name="x"></td></tr>`,
    ),
  );
  const submits = watchSubmits();
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({ ok: true });
  expect(submits).toHaveBeenCalledOnce();
  const before = await stateOnceSettled(60_000);
  await vi.waitFor(() => expect(before.answered()).toBeDefined(), { timeout: 2_000 });
  expect(before.answered()).toMatchObject({ ok: true, signs: { captcha: false } });
  document.getElementById("check")!.style.display = "";
  const shown = await stateOnceSettled(300);
  await vi.waitFor(() => expect(shown.answered()).toBeDefined(), { timeout: 2_000 });
  expect(shown.answered()).toMatchObject({
    signs: { captcha: true, captchaUnsolved: true, captchaPicture: true },
  });
});

test("holds the press for a picture still loading in the size its page gives it", async () => {
  // Far below the window, a lazy picture stays unloaded for as long as the test runs.
  const loading = `<div style="height:20000px"></div><img id="picture" alt="" loading="lazy" width="150" height="40" src="/synthetic-picture.png">`;
  await install(
    `<button id="send" form="login">ログイン</button><form id="login" onsubmit="return false">ID <input id="email" name="id"><div>画像認証 ${loading}<input id="letters" name="x"></div></form>`,
  );
  const submits = watchSubmits();
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect((document.getElementById("picture") as HTMLImageElement).complete).toBe(false);
  expect(await pressSend()).toMatchObject({ ok: false, reason: "captcha" });
  expect(submits).not.toHaveBeenCalled();
});

test.each([
  ["typed before the login filled anything", "あいう", undefined, { ok: true }, 1],
  ["typed while the press is checked", "", "あいう", { ok: true }, 1],
  [
    "emptied while the press is checked, as with a new picture",
    "あいう",
    "",
    { ok: false, reason: "captcha" },
    0,
  ],
])("reads the picture's characters at the press: %s", async (_name, first, then, answer, times) => {
  // The form posts to another origin, so the click asks the background about it first.
  await install(pictureForm().replace("<form", '<form action="https://other.example/send"'));
  const submits = watchSubmits();
  letters().value = first;
  expect(await fillEmail()).toMatchObject({ ok: true });
  // The fill leaves what the person typed.
  expect(letters().value).toBe(first);
  const checks = sent.length;
  hooks.destination = () => {
    if (then !== undefined) letters().value = then;
  };
  expect(await pressSend()).toMatchObject(answer);
  expect(sent.slice(checks).some((entry) => entry["type"] === "login.destination.check")).toBe(
    true,
  );
  expect(submits).toHaveBeenCalledTimes(times);
});

test.each([
  [
    "a code sent by SMS under a logo",
    `<tr><td colspan="2">${picture()}</td></tr><tr><th>SMSに送信した認証コード</th><td><input name="code" maxlength="6"></td></tr>`,
  ],
  [
    "a card's security code beside a card's picture",
    `<tr><th>セキュリティコード</th><td><input name="cvc" maxlength="4">${picture()} カード裏面の画像の3桁の数字</td></tr>`,
  ],
  [
    "a search box with an icon",
    `<tr><td colspan="2"><input name="q" placeholder="画像を検索">${picture("width:20px;height:20px")}</td></tr>`,
  ],
])("still presses a form with %s", async (_name, rows) => {
  await install(tableForm(rows));
  const submits = watchSubmits();
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({ ok: true });
  expect(submits).toHaveBeenCalledOnce();
});

test("holds a script's button in the filled form, and a submit button of one filled by others", async () => {
  await install(pictureForm("", '<button id="send" type="button">ログイン</button>'));
  const pressed = vi.fn<() => void>();
  document.getElementById("send")!.addEventListener("click", pressed);
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({ ok: false, reason: "captcha" });
  expect(pressed).not.toHaveBeenCalled();
  uninstall?.();
  sent.length = 0;
  listeners.length = 0;
  // The browser's own password manager filled this one.
  await install(pictureForm());
  const submits = watchSubmits();
  expect(await pressSend()).toMatchObject({ ok: false, reason: "captcha" });
  expect(submits).not.toHaveBeenCalled();
});

test("presses a button that opens a sign-in beside another form's picture check", async () => {
  await install(
    `<button id="send" type="button">ログイン</button><form>お問い合わせ <textarea></textarea>
      <div>画像認証 ${picture()}<input id="letters" name="x"></div><button>送信</button></form>`,
  );
  const pressed = vi.fn<() => void>();
  document.getElementById("send")!.addEventListener("click", pressed);
  expect(await pressSend()).toMatchObject({ ok: true });
  expect(pressed).toHaveBeenCalledOnce();
});

test("holds the press for a picture that has no size until it loads", async () => {
  await install(
    `<button id="send" form="login">ログイン</button><form id="login" onsubmit="return false">ID <input id="email" name="id"><div>画像認証 <div style="height:20000px"></div><img id="picture" alt="" loading="lazy" src="/synthetic-picture.png"><input id="letters" name="x"></div></form>`,
  );
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({ ok: false, reason: "captcha" });
});

test("presses a button without a type, outside every form, beside another form's picture check", async () => {
  await install(
    `<button id="send">Sign in with a password</button><form>会員登録 <input type="password">
      <div>画像認証 ${picture()}<input id="letters" name="x"></div><button>送信</button></form>`,
  );
  const pressed = vi.fn<() => void>();
  document.getElementById("send")!.addEventListener("click", pressed);
  expect(await pressSend()).toMatchObject({ ok: true });
  expect(pressed).toHaveBeenCalledOnce();
});

const commentForm = () =>
  `<form><textarea></textarea><div>画像認証 ${picture()}<input name="x"></div><button>送信</button></form>`;

test("signs in without a form beside a comment form's picture check", async () => {
  await install(
    `<div>ID <input id="email" name="id"> <button id="send">ログイン</button></div>${commentForm()}`,
  );
  const pressed = vi.fn<() => void>();
  document.getElementById("send")!.addEventListener("click", pressed);
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({ ok: true });
  expect(pressed).toHaveBeenCalledOnce();
  // Nor does the page read as one with a CAPTCHA after the press.
  const after = await stateOnceSettled(60_000);
  await vi.waitFor(() => expect(after.answered()).toBeDefined(), { timeout: 2_000 });
  expect(after.answered()).toMatchObject({ ok: true, signs: { captcha: false } });
});

test("holds a sign-in without a form for its own picture check", async () => {
  await install(
    `<div>ID <input id="email" name="id"><div>画像認証 ${picture()}<input id="letters" name="y"></div>
      <button id="send">ログイン</button></div>${commentForm()}`,
  );
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({ ok: false, reason: "captcha" });
  const wait = await stateOnceSettled(60_000);
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(wait.answered()).toBeUndefined();
  letters().value = "あ";
  await vi.waitFor(() => expect(wait.answered()).toBeDefined(), { timeout: 2_000 });
  expect(wait.answered()).not.toHaveProperty("signs.captchaUnsolved");
});

// A page that is only a robot check in place of the site's (ADR 0029 amendment of 2026-12-30)
// stays that after its check passed, until the tab loads the site's page.
test("keeps waiting on a page that is only a robot check, also once it passed", async () => {
  await install(`<h1>login.example</h1><input type="hidden" name="cf-turnstile-response">
    <script type="text/plain">window._cf_chl_opt = {};</script>`);
  const wait = await stateOnceSettled(1_500);
  (document.querySelector('[name="cf-turnstile-response"]') as HTMLInputElement).value =
    "synthetic-token";
  document.querySelector("h1")!.textContent = "Verification successful";
  await new Promise((resolve) => setTimeout(resolve, 1_100));
  expect(wait.answered()).toBeUndefined();
  await vi.waitFor(() => expect(wait.answered()).toBeDefined(), { timeout: 2_000 });
  expect(wait.answered()).toMatchObject({
    signs: { captcha: true, captchaUnsolved: true, robotCheck: true },
  });
});
