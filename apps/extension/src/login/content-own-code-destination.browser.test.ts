import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { observedPath } from "../observation/path";
import { extractSignedInObservation } from "../observation/extract";
import { installLoginContent } from "./content";

// The button that has a page send the one-time code its own input takes (ADR 0092 amendment of
// 2026-12-25), as the document runs it. Modelled on what a diagnostic observation gives of
// SmartEX's page after the password (issue #2343): its texts, the input and 「SMS送信」. The
// button that submits the code was not in it; here it is transparent under its drawing, as the
// one of the site's password page is (ADR 0064 amendment of 2026-12-24).
type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, worker } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  /** Runs before the worker allows a step, as what the person does meanwhile. */
  worker: { allows: async (): Promise<void> => undefined },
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
    if (message["type"] === "login.operation.authorize") {
      await worker.allows();
      return true;
    }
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
  worker.allows = async () => undefined;
  document.body.innerHTML = "";
  document.title = originalTitle;
});

const sendButton = { by: "name" as const, value: "b3" };
const code = { by: "name" as const, value: "tx01" };
const submit = { by: "name" as const, value: "b1" };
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
async function run(
  step: Record<string, unknown>,
  { time = 8_000, ...more }: { time?: number; values?: unknown[]; codeChosen?: "login" } = {},
) {
  operations += 1;
  const { operationId, documentId, ...rest } = await ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-own-destination",
      operationId: `operation-${operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + time,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-code" },
      stepIndex: 2,
      step: { path: path(), ...step },
    },
    values: [],
    ...more,
  });
  void operationId;
  void documentId;
  return rest;
}
const press = (time?: number) =>
  run(
    { kind: "click", target: sendButton, purpose: "advance", sendsCode: true, codeField: code },
    time === undefined ? {} : { time },
  );
/** Why each element is not as `require` asks, or `ok`. */
const checks = async (...asked: [target: object, require: string][]) =>
  (
    (await ask({
      type: "login.observe",
      path: path(),
      targets: asked.map(([target]) => target),
      require: asked.map(([, require]) => require),
      explain: true,
    })) as { checks: string[] }
  ).checks;
const mayPress = async () => (await checks([sendButton, "own-code-destination"]))[0];

type Page = {
  title?: string;
  intro?: string;
  sends?: string;
  button?: string;
  input?: string;
  more?: string;
  footer?: string;
  header?: string;
};
const drawn = `<div class="btn" style="position:relative;width:240px;height:40px">
  <input type="submit" name="b1" value="OK 次へ" style="position:absolute;inset:0;width:240px;height:40px;opacity:0">
  <span style="display:block;width:240px;height:40px;background:#06c;color:#fff">OK 次へ</span></div>`;
async function page({
  title = "ワンタイムパスワード入力",
  intro = "ワンタイムパスワードによるご本人様確認を行います。以下のSTEP1、STEP2の手順に沿って操作してください。",
  sends = "ご登録済みの電話番号にワンタイムパスワードを送信します。<br>「SMS送信」ボタンを押してください。",
  button = `<button type="submit" name="b3">SMS送信</button>`,
  input = `<label for="tx01">ワンタイムパスワード <span>*必須</span></label>
    <input type="tel" id="tx01" name="tx01" maxlength="6" inputmode="numeric">`,
  more = "",
  footer = "<footer>お問い合わせ</footer>",
  header = "",
}: Page = {}) {
  document.title = title;
  document.body.innerHTML = `${header}<h1>${title}</h1>
    <form id="f"><p>${intro}</p>
      <h2>STEP1</h2><p>${sends}</p><p>${button}</p>
      <h2>STEP2</h2><p>STEP1で受信したワンタイムパスワードを入力後、「OK 次へ」ボタンを押してください。</p>
      <p>${input}</p>${more}${drawn}</form>
    ${footer}`;
  const pressed: string[] = [];
  const record = (event: Event) => {
    const control = (event.target as Element).closest<HTMLButtonElement>(
      "button, input[type=submit]",
    );
    if (control) pressed.push(control.name);
  };
  // A posted form would take the test's own document away.
  const stay = (event: Event) => event.preventDefault();
  document.addEventListener("click", record);
  document.addEventListener("submit", stay);
  const installed = installLoginContent({ top: true });
  uninstall = () => {
    document.removeEventListener("click", record);
    document.removeEventListener("submit", stay);
    installed();
  };
  await vi.waitFor(() =>
    expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
  );
  return pressed;
}
const says = (text: string) => {
  const line = document.createElement("p");
  line.textContent = text;
  document.querySelector("[name=b3]")!.parentElement!.append(line);
};
const done = { ok: true, mutation: "possible" };
const refused = {
  ok: false,
  reason: "structural-mismatch",
  detail: "target-missing",
  mutation: "none",
};

describe("the press that has a page send the code its own input takes (ADR 0092)", () => {
  it("presses the button, types the code and submits it with the transparent button", async () => {
    const pressed = await page();
    expect(
      await checks(
        [code, "chosen-code"],
        [sendButton, "own-code-destination"],
        [submit, "shown"],
        // Before the press the page does not say that it sent a code, though what it says it
        // will do reads so elsewhere.
        [code, "sent-code"],
        [code, "stated-code"],
      ),
    ).toEqual(["ok", "ok", "ok", "ok", "code-not-sent"]);
    document
      .querySelector("[name=b3]")!
      .addEventListener("click", () => setTimeout(() => says("送信しました。"), 50));
    const began = performance.now();
    expect(await press()).toEqual(done);
    // The page's change ends the wait, not the time the press has.
    expect(performance.now() - began).toBeLessThan(5_000);
    expect(pressed).toEqual(["b3"]);
    expect(await checks([code, "chosen-code"], [submit, "shown"])).toEqual(["ok", "ok"]);

    expect(
      await ask({
        type: "login.sent-code.watch",
        path: path(),
        target: code,
        timeoutMs: 60_000,
      }),
    ).toMatchObject({ ok: true });
    expect(
      await run(
        { kind: "fill", fields: [{ slot: "sent-code", target: code }], effect: "prepare" },
        { values: [{ slot: "sent-code", value: "482913", secret: "otp" }], codeChosen: "login" },
      ),
    ).toMatchObject({ ok: true });
    expect(document.querySelector<HTMLInputElement>("[name=tx01]")!.value).toBe("482913");
    expect(
      await run({ kind: "click", target: submit, purpose: "submit" }, { codeChosen: "login" }),
    ).toMatchObject({ ok: true });
    expect(pressed).toEqual(["b3", "b1"]);
  });

  it("ends within its time on a page that shows no answer", async () => {
    const pressed = await page();
    expect(await press(2_500)).toEqual(done);
    expect(pressed).toEqual(["b3"]);
  });

  it.each<[string, (button: HTMLButtonElement) => void]>([
    ["is disabled", (button) => (button.disabled = true)],
    ["now sends again", (button) => (button.textContent = "もう一回送信")],
    ["counts the time until it does", (button) => (button.textContent = "再送信まで 60秒")],
  ])("ends once the pressed button %s", async (_, change) => {
    const pressed = await page();
    const button = document.querySelector<HTMLButtonElement>("[name=b3]")!;
    button.addEventListener("click", () => setTimeout(() => change(button), 50));
    const began = performance.now();
    expect(await press()).toEqual(done);
    expect(performance.now() - began).toBeLessThan(5_000);
    expect(pressed).toEqual(["b3"]);
  });

  it("waits on while the pressed button says that it is busy", async () => {
    const pressed = await page();
    const button = document.querySelector<HTMLButtonElement>("[name=b3]")!;
    button.addEventListener("click", () => {
      button.textContent = "送信中…";
    });
    const began = performance.now();
    expect(await press(2_500)).toEqual(done);
    expect(performance.now() - began).toBeGreaterThan(1_000);
    expect(pressed).toEqual(["b3"]);
  });

  it("presses nothing after the person did, whose code it then types", async () => {
    const pressed = await page();
    await userEvent.click(document.querySelector("[name=b3]")!);
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["b3"]);
    // Any other step of the login since then leaves that page behind.
    await run({ kind: "click", target: submit, purpose: "submit" });
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["b3", "b1", "b3"]);
  });

  it("presses nothing when the person does while its own press is on its way", async () => {
    const pressed = await page();
    worker.allows = () => userEvent.click(document.querySelector("[name=b3]")!);
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["b3"]);
  });

  it("agrees to the page's question whether to send the code there", async () => {
    const pressed = await page();
    document.querySelector("[name=b3]")!.addEventListener("click", () => {
      const dialog = document.createElement("dialog");
      dialog.innerHTML = `<p>ご登録済みの電話番号にワンタイムパスワードを送信します。よろしいですか？</p>
        <button type="button" name="no">キャンセル</button><button type="button" name="yes">OK</button>`;
      document.body.append(dialog);
      dialog.showModal();
      dialog.querySelector("[name=yes]")!.addEventListener("click", () => dialog.close());
    });
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["b3", "yes"]);
  });

  const phone = `<select name="tel"><option>090-****-0000</option><option>080-****-0000</option></select>`;
  it.each<[string, string, Page]>([
    ["says it sent a code", "code-sent", { sends: "ワンタイムパスワードを送信しました。" }],
    [
      "offers to send it again",
      "code-sent",
      { button: `<button name="b3">SMS送信</button> <button type="button">再送信</button>` },
    ],
    ["only sends again", "code-sent", { button: `<button name="b3">SMS再送信</button>` }],
    ["does not say it sends a code", "code-task", { sends: "ボタンを押してください。" }],
    [
      "has a button that may submit the code",
      "code-task",
      { button: `<button name="b3">送信</button>` },
    ],
    ["has a button that goes on", "code-task", { button: `<button name="b3">次へ</button>` }],
    [
      "has another field to fill",
      "code-beside",
      { more: `<label>電話番号 <input type="tel" name="phone"></label>` },
    ],
    ["lets the person choose a number", "code-beside", { more: phone }],
    [
      "lets the person choose a number by a radio button",
      "code-beside",
      { more: `<label><input type="radio" name="to"> 090-****-0000</label>` },
    ],
    [
      "asks to agree",
      "code-beside",
      { more: `<label><input type="checkbox"> 規約に同意する</label>` },
    ],
    ["shows an amount", "code-beside", { footer: "<p>合計 12,340円</p>" }],
    [
      "holds a value",
      "code-typed",
      { input: `<input type="tel" name="tx01" maxlength="6" value="12">` },
    ],
    [
      "sends by another way too",
      "code-destinations",
      {
        button: `<button name="b3">SMS送信</button> <button type="button">メール送信</button>`,
      },
    ],
    [
      "says in its header that it sent a code",
      "code-sent",
      { header: `<header><p role="status">認証コードを送信しました</p></header>` },
    ],
    [
      "says in a navigation that it sent a code",
      "code-sent",
      { header: "<nav>コードを<br>送信しました</nav>" },
    ],
    [
      "says beside its content that it sent a code",
      "code-sent",
      { footer: `<aside>SMSを送信しました。</aside><footer></footer>` },
    ],
    [
      "says in its footer that it sent a code",
      "code-sent",
      { footer: "<footer>We sent you a code.</footer>" },
    ],
    ["sends once more", "code-sent", { more: `<button type="button">もう一回送信</button>` }],
    ["sends one over again", "code-sent", { more: `<a href="#">コードを送り直す</a>` }],
    ["sends another", "code-sent", { more: `<button type="button">Send another code</button>` }],
    [
      "sends a new one",
      "code-destinations",
      { more: `<button type="button">新しいコードを送信</button>` },
    ],
    [
      "sends one to another number",
      "code-destinations",
      { more: `<button type="button">別の番号に送信</button>` },
    ],
    [
      "changes the number by a button",
      "code-destinations",
      { more: `<button type="button">電話番号を変更する</button>` },
    ],
    [
      "changes the number by a link",
      "code-destinations",
      { more: `<a href="/phone">電話番号を変更する</a>` },
    ],
    [
      "changes the number in English",
      "code-destinations",
      {
        more: `<a href="https://help.example/phone" target="_blank">Use a different phone number</a>`,
      },
    ],
    [
      "sends one from an element of a script",
      "code-destinations",
      { more: `<p><span onclick="void 0">新しい番号に届ける</span></p>` },
    ],
    [
      "names what a button does in its label alone",
      "code-destinations",
      { more: `<button type="button" aria-label="電話番号の編集"></button>` },
    ],
    [
      "changes the number in its footer",
      "code-destinations",
      { footer: `<footer><a href="/phone">携帯電話番号の変更</a></footer>` },
    ],
    [
      "may send one where it says that none came",
      "code-destinations",
      { more: `<a href="#">コードが届かない場合はこちら</a>` },
    ],
    [
      "changes something by a button that names nothing",
      "code-destinations",
      { more: `<p>090-****-0000 <button type="button">変更</button></p>` },
    ],
    [
      "brings the code by voice from a script's link",
      "code-destinations",
      { more: `<a href="#">音声で聞く</a>` },
    ],
    [
      "names WhatsApp on a button",
      "code-destinations",
      { more: `<button type="button">WhatsApp</button>` },
    ],
    [
      "is for the use of another thing than its site",
      "code-task",
      { intro: "マイ予約をご利用いただくには、本人確認が必要です。" },
    ],
    [
      "edits the person's data",
      "code-task",
      { intro: "お客様情報の編集には、本人確認が必要です。" },
    ],
    [
      "sets a password",
      "code-task",
      { intro: "新しいパスワードを決めるために、本人確認を行います。" },
    ],
    [
      "shows a card's number",
      "code-task",
      { intro: "カード番号を<br>表示するには本人確認が必要です。" },
    ],
    [
      "changes a registered number",
      "code-task",
      { title: "電話番号の変更", intro: "登録電話番号を変更します。" },
    ],
    ["confirms a payment", "code-task", { title: "決済の確認", intro: "決済を実行します。" }],
  ])("presses nothing on a page that %s (%s)", async (_, why, more) => {
    const pressed = await page(more);
    expect(await mayPress()).toBe(why);
    expect(await press()).toEqual(refused);
    expect(pressed).toEqual([]);
  });

  it("presses it beside controls that say nothing of a code, and a link that only helps", async () => {
    const pressed = await page({
      header: `<header><a href="/">トップ</a> <button type="button" aria-label="メニュー"></button></header>`,
      more: `<a href="/help/code">コードが届かない場合はこちら</a> <button type="button">戻る</button>`,
      intro: "安全にご利用いただくため、ご本人様確認を行います。",
      footer: `<footer><a href="/privacy">プライバシーポリシー</a></footer>`,
    });
    expect(await mayPress()).toBe("ok");
    document
      .querySelector("[name=b3]")!
      .addEventListener("click", () => setTimeout(() => says("送信しました。"), 50));
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["b3"]);
  });

  it("may press it beside the links of an ordinary footer", async () => {
    await page({
      intro: "マイページにログインするには、ご本人様確認が必要です。",
      footer: `<footer>${[
        "メールマガジン",
        "お電話でのお問い合わせ",
        "スマートフォン版",
        "会員番号をお忘れの方",
        "ワンタイムパスワードについて",
        "会員情報の変更",
        "Contact us by phone",
      ]
        .map((text) => `<a href="/about">${text}</a>`)
        .join(" ")}</footer>`,
    });
    expect(await mayPress()).toBe("ok");
  });

  it.each<[string, () => void]>([
    ["title", () => (document.title = "ワンタイムパスワード入力｜マイ予約")],
    [
      "og:site_name",
      () => {
        const meta = document.createElement("meta");
        meta.setAttribute("property", "og:site_name");
        meta.content = "マイ予約";
        document.body.append(meta);
      },
    ],
  ])("may press it to use the site its %s names", async (_, name) => {
    await page({ intro: "マイ予約をご利用いただくには、本人確認が必要です。" });
    expect(await mayPress()).toBe("code-task");
    name();
    expect(await mayPress()).toBe("ok");
  });

  it("presses nothing beside another input than the recipe's", async () => {
    const pressed = await page({
      input: `<label>ワンタイムパスワード <input type="tel" name="tx02" maxlength="6"></label>`,
    });
    expect(await press()).toEqual(refused);
    expect(pressed).toEqual([]);
  });

  it("presses nothing under a dialog", async () => {
    const pressed = await page();
    const dialog = document.createElement("dialog");
    dialog.textContent = "お知らせ";
    document.body.append(dialog);
    dialog.showModal();
    expect(await mayPress()).toBe("code-beside");
    expect(await press()).toEqual(refused);
    expect(pressed).toEqual([]);
  });

  it("takes the code of a page that says it sent one", async () => {
    await page({ sends: "ワンタイムパスワードを送信しました。" });
    expect(await checks([code, "stated-code"])).toEqual(["ok"]);
  });

  it("takes the code of a page that says so in its header", async () => {
    await page({ header: "<header>ワンタイムパスワードを送信しました</header>" });
    expect(await checks([code, "stated-code"])).toEqual(["ok"]);
  });

  describe("a document that comes after the press", () => {
    const password = { by: "name" as const, value: "pw" };
    const wait = (timeoutMs: number, noSignIn: object[] = [password]) =>
      ask({
        type: "login.await",
        readiness: {
          path: path(),
          require: "chosen-code",
          targets: [code],
          button: submit,
          noSignIn,
        },
        timeoutMs,
      });
    const input = () => document.querySelector<HTMLInputElement>("[name=tx01]")!;

    it("is the code's page once its input takes a value, as soon as it does", async () => {
      await page();
      input().disabled = true;
      setTimeout(() => {
        input().disabled = false;
      }, 200);
      const began = performance.now();
      expect(await wait(5_000)).toEqual({ ok: true });
      expect(performance.now() - began).toBeLessThan(3_000);
    });

    it.each<[string, () => void]>([
      ["keeps its input disabled", () => (input().disabled = true)],
      ["has a value in it", () => (input().value = "12")],
      ["has no button that submits it", () => document.querySelector("[name=b1]")!.remove()],
      [
        "shows a field of the sign-in",
        () => input().insertAdjacentHTML("afterend", `<input type="password" name="pw">`),
      ],
      [
        "names an authenticator app",
        () =>
          input().insertAdjacentHTML(
            "beforebegin",
            "<p>認証アプリに表示された確認コードを入力してください。</p>",
          ),
      ],
    ])("is none that %s", async (_, change) => {
      await page({ intro: "", sends: "" });
      change();
      expect(await wait(300)).toMatchObject({ ok: false, reason: "timeout" });
    });

    it("is none where the sign-in's own input has the code's locator", async () => {
      await page({
        input: `<label>会員ID <input type="text" name="tx01" autocomplete="username"></label>`,
      });
      expect(await wait(300, [code])).toMatchObject({ ok: false, reason: "timeout" });
    });
  });

  it("reports the person's own press, and neither its own nor another button's", async () => {
    await page({ more: `<button type="button" name="other">送信</button>` });
    const asked = () => sent.filter((entry) => entry["type"] === "login.document.code-asked");
    document.querySelector<HTMLElement>("[name=b3]")!.click();
    await userEvent.click(document.querySelector("[name=other]")!);
    expect(asked()).toEqual([]);
    await userEvent.click(document.querySelector("[name=b3]")!);
    const report = { version: 1, type: "login.document.code-asked", token: expect.any(String) };
    expect(asked()).toEqual([report]);
    // Enter in the input presses the form's first button, which is this one.
    await userEvent.click(document.querySelector("[name=tx01]")!);
    await userEvent.keyboard("{Enter}");
    expect(asked()).toEqual([report, report]);
  });
});

describe("the description of a page that sends the code its own input takes", () => {
  const buttons = () => {
    const result = extractSignedInObservation();
    if (!result.ok) throw new Error(`no observation: ${result.reason}`);
    return result.observation.candidates.filter(({ role }) => role === "button");
  };
  it("holds the button that sends the code and the transparent one that submits it", async () => {
    await page();
    expect(buttons()).toEqual([
      expect.objectContaining({ label: "SMS送信", target: sendButton }),
      expect.objectContaining({ label: "OK 次へ", target: submit, transparent: true }),
    ]);
  });
});
