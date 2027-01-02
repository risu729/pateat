import { afterEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";

// The press that makes a site send a sign-in's one-time code (ADR 0092 amendment of
// 2026-12-24), as the document runs it: on a page that offers one address, it chooses the
// address, presses the button that goes on, and agrees to the question whether to send the
// code there. Modelled on ゆうちょダイレクト's page as its description and issue #2256 give it;
// synthetic addresses only.
type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, destinations } = vi.hoisted(() => ({
  destinations: { allowed: true } as { allowed: boolean; onCheck?: (() => void) | undefined },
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
    if (message["type"] === "login.destination.check") destinations.onCheck?.();
    if (message["type"] === "login.destination.check")
      return destinations.allowed ? { ok: true } : { ok: false, reason: "form-off-origin" };
    return { ok: false, reason: "stale-document" };
  },
}));

let uninstall: (() => void) | undefined;
const originalTitle = document.title;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  destinations.allowed = true;
  destinations.onCheck = undefined;
  listeners.length = 0;
  sent.length = 0;
  document.body.innerHTML = "";
  document.title = originalTitle;
});

const next = { by: "text" as const, value: "次へ" };
const path = () => observedPath(location.pathname);
/** Sends `message` to the content script and waits for its answer. */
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
async function press(
  target: { by: "text" | "id"; value: string } = next,
  time = 8_000,
  choice = false,
) {
  operations += 1;
  const {
    operationId: _operation,
    documentId: _document,
    ...rest
  } = await ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-destination",
      operationId: `operation-${operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + time,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-destination" },
      stepIndex: 2,
      step: {
        kind: "click",
        path: path(),
        target,
        purpose: "advance",
        ...(choice ? {} : { sendsCode: true }),
      },
    },
    ...(choice ? { emailCodeChoice: true } : {}),
    values: [],
  });
  return rest;
}
const check = async (
  target: { by: "text" | "id"; value: string } = next,
  requirement = "code-destination",
) =>
  (
    (await ask({
      type: "login.observe",
      path: path(),
      targets: [target],
      require: [requirement],
      explain: true,
    })) as { checks: string[] }
  ).checks[0];

const address = (at: number, more = "") =>
  `<li><input type="radio" name="mail" id="mail${at}" value="${at}" ${more}><label for="mail${at}">p***${at}@example.com</label></li>`;
const question =
  "以下のメールアドレスにワンタイムパスワードをお送りします。よろしいですか？ person1@example.com";
type Page = {
  heading?: string;
  addresses?: string;
  go?: string;
  form?: string;
  dialog?: string;
  title?: string;
  /** The whole body instead, as V Point's pages. */
  body?: string;
};
/** The page, whose 「次へ」 opens the question once an address is chosen. */
async function page({
  heading = "ワンタイムパスワード送付用メールアドレス選択",
  addresses = address(1),
  go = `<a href="#dialog" id="go">次へ</a>`,
  form = "",
  dialog = `<p>${question}</p><p><a href="#" id="no">いいえ</a> <a href="#" id="yes">はい</a></p>`,
  title = "ダイレクト",
  body,
}: Page = {}) {
  document.title = title;
  document.body.innerHTML =
    body ??
    `<header><a href="#" id="out">ログアウト</a></header>
    <h1>${heading}</h1>
    <form id="f"><ul>${addresses}</ul>${form}${go}</form>
    <div id="layer" style="display:none">${dialog}</div>
    <footer>送金・お支払いのご案内</footer>`;
  const pressed: string[] = [];
  let opening: ReturnType<typeof setTimeout> | undefined;
  document.addEventListener("click", record);
  function record(event: Event) {
    const control = (event.target as Element).closest("a, button");
    if (!control) return;
    pressed.push(control.id);
    event.preventDefault();
    if (control.id === "go")
      opening = setTimeout(() => {
        const chosen = document.querySelector<HTMLInputElement>("input[type=radio]:checked");
        if (chosen) document.querySelector<HTMLElement>("#layer")!.style.display = "block";
      }, 50);
    if (control.id === "yes")
      document.body.innerHTML = "<h1>ワンタイムパスワードの入力</h1><input>";
  }
  const installed = installLoginContent();
  uninstall = () => {
    clearTimeout(opening);
    document.removeEventListener("click", record);
    installed();
  };
  await vi.waitFor(() =>
    expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
  );
  return pressed;
}
const done = { ok: true, mutation: "possible" };
const refused = {
  ok: false,
  reason: "structural-mismatch",
  detail: "target-missing",
  mutation: "none",
};

describe("the press that makes a site send a sign-in's code (ADR 0092)", () => {
  it("chooses the one address, presses the link that goes on and agrees to the question", async () => {
    const pressed = await page();
    expect(await check()).toBe("ok");
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["go", "yes"]);
  });

  it("agrees in a dialog element the page opens", async () => {
    const pressed = await page({
      go: `<button type="button" id="go">次へ</button>
        <dialog id="modal"><p>${question}</p><button id="no">キャンセル</button><button id="yes">OK</button></dialog>`,
      dialog: "",
    });
    document
      .querySelector("#go")!
      .addEventListener("click", () =>
        document.querySelector<HTMLDialogElement>("#modal")!.showModal(),
      );
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["go", "yes"]);
  });

  it("agrees to the question with a note beside it", async () => {
    const pressed = await page({
      dialog: `<h2>確認</h2><p>以下のメールアドレスに<br>ワンタイムパスワードをお送りします。<br>よろしいですか？</p><p>person1@example.com</p><ul><li>※メールが届かない場合は、迷惑メール設定をご確認ください</li></ul><p><a href="#" id="no">いいえ</a> <a href="#" id="yes">はい</a></p>`,
    });
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["go", "yes"]);
  });

  it("waits for a button that is disabled until an address is chosen", async () => {
    const pressed = await page({
      go: `<button type="button" id="go" disabled>次へ</button>`,
    });
    document.querySelector("#mail1")!.addEventListener("change", () =>
      setTimeout(() => {
        document.querySelector<HTMLButtonElement>("#go")!.disabled = false;
      }, 100),
    );
    expect(await check()).toBe("ok");
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["go", "yes"]);
  });

  it("presses only the button on a page that asks nothing more", async () => {
    const pressed = await page({ dialog: "" });
    document.querySelector("#go")!.addEventListener("click", () => {
      document.body.innerHTML = "<h1>ワンタイムパスワードの入力</h1><input>";
    });
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["go"]);
  });

  it.each<[string, string, Page]>([
    ["two addresses", "code-destinations", { addresses: address(1) + address(2) }],
    ["no address to choose", "code-destinations", { addresses: "<li>p***@example.com</li>" }],
    ["its one address disabled", "code-destinations", { addresses: address(1, "disabled") }],
    [
      "another task's heading",
      "code-task",
      { heading: "ワンタイムパスワードの送付先メールアドレス変更" },
    ],
    ["a transfer's title", "code-task", { title: "振込内容の確認" }],
    ["a button that does something else", "code-task", { go: `<a href="#" id="go">次へ</a>` }],
    ["an input to fill", "code-beside", { form: `<input type="text" name="memo">` }],
    ["an amount", "code-beside", { form: "<p>10,000円</p>" }],
  ])("presses nothing on a page with %s", async (name, miss, change) => {
    const pressed = await page(change);
    const other = name.startsWith("a button that");
    if (other) document.querySelector("#go")!.textContent = "アドレスを登録";
    const target = other ? { by: "id" as const, value: "go" } : next;
    expect(await check(target)).toBe(miss);
    expect(await press(target)).toEqual(refused);
    expect(pressed).toEqual([]);
    expect(document.querySelector("input[type=radio]:checked")).toBeNull();
  });

  const answers = `<a href="#" id="no">いいえ</a> <a href="#" id="yes">はい</a>`;
  it.each([
    ["of another task", `<p>メールアドレスを変更します。よろしいですか？</p>${answers}`],
    ["with an amount", `<p>${question}</p><p>手数料 110円</p>${answers}`],
    [
      "that says the code could not be sent",
      `<p>ワンタイムパスワードを送信できませんでした。再度送信しますか？</p>${answers}`,
    ],
    ["without a way to decline", `<p>${question}</p><a href="#" id="yes">はい</a>`],
    ["that takes a value", `<p>${question}</p><input type="text">${answers}`],
    [
      "to skip the code",
      `<p>ワンタイムパスワードの送信をスキップします。よろしいですか？</p>${answers}`,
    ],
    [
      "with another choice",
      `<p>${question}</p><label><input type="checkbox">この端末を記憶する</label>${answers}`,
    ],
    [
      "that also trusts the device",
      `<p>${question}</p><ul><li>この端末は信頼できる端末として登録されます</li><li>メールが届かない場合は設定をご確認ください</li></ul>${answers}`,
    ],
    ["that only informs", `<p>ワンタイムパスワードを送信しました。</p>${answers}`],
  ])("leaves a question %s to the person", async (_, dialog) => {
    const pressed = await page({ dialog });
    // The rest of the operation's time is the question's, which nothing answers.
    expect(await press(next, 2_500)).toEqual(done);
    expect(pressed).toEqual(["go"]);
    expect(document.querySelector<HTMLElement>("#layer")!.style.display).toBe("block");
  });

  it.each<[string, (form: HTMLElement, go: HTMLElement) => void]>([
    ["turns busy", (form) => form.setAttribute("inert", "")],
    ["is hidden from assistive technology", (form) => form.setAttribute("aria-hidden", "true")],
    ["renames its button", (_, go) => (go.textContent = "送信中")],
  ])("agrees to a question that opens after the page %s", async (_, change) => {
    const pressed = await page();
    const go = document.querySelector<HTMLElement>("#go")!;
    go.addEventListener("click", () => change(document.querySelector<HTMLElement>("#f")!, go));
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["go", "yes"]);
  });

  it("presses no second time a page that draws itself again", async () => {
    const heading = "Where should we send your verification code?";
    const pressed = await page({
      heading,
      go: `<a href="#" id="go">Send code</a>`,
      dialog: "",
      form: `<p>確認コードを送信します。よろしいですか？</p>`,
    });
    const main = document.querySelector<HTMLElement>("#f")!;
    document.querySelector("#go")!.addEventListener("click", () => {
      const drawn = main.innerHTML;
      main.innerHTML = `${drawn}<a href="#" id="back">Cancel</a>`;
    });
    expect(await press({ by: "text", value: "Send code" }, 2_500)).toEqual(done);
    expect(pressed).toEqual(["go"]);
  });

  it("agrees to a question drawn again while its form's destination is checked", async () => {
    const pressed = await page({
      dialog: `<form action="https://other.example/send"><p>${question}</p><button type="button" id="no">いいえ</button><button id="yes">はい</button></form>`,
    });
    destinations.onCheck = () => {
      destinations.onCheck = undefined;
      const layer = document.querySelector("#layer")!;
      layer.innerHTML = `<div>${layer.innerHTML}</div>`;
    };
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["go", "yes"]);
  });

  it("ends at the code's input though the button stays", async () => {
    const pressed = await page({ dialog: "" });
    document.querySelector("#go")!.addEventListener("click", () => {
      document.querySelector("#layer")!.outerHTML = `<div><input type="text" name="code"></div>`;
    });
    const started = Date.now();
    expect(await press()).toEqual(done);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(pressed).toEqual(["go"]);
  });

  it("never agrees in a form that is sent to a site the background refuses", async () => {
    const pressed = await page({
      dialog: `<form action="https://other.example/send"><p>${question}</p><button type="button" id="no">いいえ</button><button id="yes">はい</button></form>`,
    });
    destinations.allowed = false;
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["go"]);
  });

  it("agrees to nothing once the login is cancelled", async () => {
    const pressed = await page();
    document.querySelector("#go")!.addEventListener("click", () => {
      void ask({ type: "login.cancel" });
    });
    await press(next, 2_500);
    expect(pressed).toEqual(["go"]);
  });

  it("never agrees with a control that showed before the press", async () => {
    const pressed = await page({
      dialog: "",
      form: `<p>${question}</p>${answers}`,
    });
    expect(await press(next, 2_500)).toEqual(done);
    expect(pressed).toEqual(["go"]);
  });
});

// V Point's two pages after its number, as they were read on 2026-12-25 (ADR 0092 amendment of
// that day): no heading element, and no radio button. Synthetic number and address.
describe("the pages of a sign-in without a password that send a code by email", () => {
  const mail = { by: "text" as const, value: "Eメールで認証する" };
  const send = { by: "text" as const, value: "認証コードを送信する" };
  const back = `<a href="javascript:void(0)" id="back" onclick="return false">戻る</a>`;
  const method = (more = "") => `<header><a href="#">会員登録</a></header>
    <form id="f" method="post"><p>本人認証</p>
      <div><button class="blue" id="mail">Eメールで認証する</button>
        <p>登録されているメールアドレスに<br>認証コードが送信されます</p></div>
      <div><button class="blue" id="phone">電話で認証する</button>
        <p>登録されている電話番号から<br>電話をかけて認証します</p></div>${more}
      <div>${back}</div></form>
    <footer>お支払い・ご注文の変更</footer>`;
  const sending = (more = "", says = "以下のメールアドレスに<br>認証コードが送信されます") =>
    `<form id="f" method="post"><p>本人認証</p><dl><dt>V会員番号</dt><dd>0000000000000000</dd></dl>
      <p>${says}</p><p>p*****1@example.com</p>${more}
      <button type="submit" id="send">認証コードを送信する</button><div>${back}</div></form>
      <div id="footer">© POINT Co.,Ltd.</div>`;

  it("chooses the mailed code", async () => {
    const pressed = await page({ title: "認証方法選択｜ポイント", body: method() });
    expect(await check(mail, "email-code-choice")).toBe("ok");
    expect(await press(mail, 2_500, true)).toEqual(done);
    expect(pressed).toEqual(["mail"]);
  });

  it.each<[string, string, Page]>([
    [
      "a second way that names the mail",
      "code-destinations",
      { body: method(`<button>メール認証</button>`) },
    ],
    ["an input to fill", "code-beside", { body: method(`<input type="text" name="memo">`) }],
    ["an amount", "code-beside", { body: method("<p>10,000円</p>") }],
    ["a payment's title", "code-task", { title: "お支払いの確認", body: method() }],
    [
      "a dialog in front of it",
      "code-beside",
      { body: `${method()}<dialog open id="d"><p>お知らせ</p></dialog>` },
    ],
  ])("chooses nothing on a page with %s", async (name, miss, change) => {
    const pressed = await page({ title: "認証方法選択", ...change });
    if (name.startsWith("a dialog")) {
      const dialog = document.querySelector<HTMLDialogElement>("#d")!;
      dialog.close();
      dialog.showModal();
    }
    expect(await check(mail, "email-code-choice")).toBe(miss);
    expect(await press(mail, 8_000, true)).toEqual(refused);
    expect(pressed).toEqual([]);
  });

  it("chooses nothing by a button whose hidden text names another way", async () => {
    const pressed = await page({ body: method() });
    document
      .querySelector("#mail")!
      .insertAdjacentHTML("beforeend", `<span style="display:none">または電話</span>`);
    expect(await press(mail, 8_000, true)).toEqual(refused);
    expect(pressed).toEqual([]);
  });

  it("sends the code to the one address the page shows", async () => {
    const pressed = await page({ title: "確認コード送付｜ポイント", body: sending() });
    document.querySelector("#send")!.addEventListener("click", () => {
      document.body.innerHTML = "<p>認証コード</p><input>";
    });
    expect(await check(send)).toBe("ok");
    expect(await press(send)).toEqual(done);
    expect(pressed).toEqual(["send"]);
  });

  it.each<[string, string, Page]>([
    ["a second address", "code-task", { body: sending("<p>q*****2@example.com</p>") }],
    ["a second phone number", "code-task", { body: sending("<p>09012345678</p>") }],
    [
      "an address on a button",
      "code-task",
      { body: sending(`<button type="button">q*****2@example.com</button>`) },
    ],
    [
      "an address on a link",
      "code-task",
      { body: sending(`<a href="/other">q*****2@example.com</a>`) },
    ],
    [
      "two addresses that touch",
      "code-task",
      { body: sending("<span>q*****2@example.com</span><span>r*****3@example.com</span>") },
    ],
    [
      "two short numbers on buttons",
      "code-task",
      {
        body: sending(`<button type="button">•••34</button><button type="button">•••56</button>`),
      },
    ],
    [
      "two numbers on one line",
      "code-task",
      { body: sending("<p>090-****-1234 080-****-5678</p>") },
    ],
    [
      "a box drawn by its label",
      "code-task",
      {
        body: sending(
          `<input type="checkbox" id="news" checked style="display:none"><label for="news">お知らせを受け取る</label>`,
        ),
      },
    ],
    [
      "a heading that has the person choose without a radio button",
      "code-destinations",
      { body: `<h1>Choose where to get your verification code</h1>${sending()}` },
    ],
    ["a box to tick", "code-task", { body: sending(`<label><input type="checkbox">SMS</label>`) }],
    ["a voice call", "code-task", { body: sending("<p>自動音声でコードをお知らせします。</p>") }],
    ["a registration", "code-task", { title: "会員情報の登録", body: sending() }],
    ["two phone numbers", "code-task", { body: sending("<p>***-***-1234</p><p>***-***-5678</p>") }],
    [
      "a code already sent",
      "code-task",
      { body: sending("", "We have just sent a verification code to your email") },
    ],
    [
      "a call",
      "code-task",
      { body: sending("", "登録の電話番号に自動音声で認証コードを通知します") },
    ],
    [
      "a transfer named outside its form",
      "code-task",
      { body: `<div><p>振込の確認</p></div>${sending()}` },
    ],
    [
      "an amount outside its form",
      "code-beside",
      { body: `<div><p>100,000円</p></div>${sending()}` },
    ],
    ["a two-step setup", "code-task", { body: `<div>2段階認証の設定</div>${sending()}` }],
    [
      "a radio button of its own matter",
      "code-destinations",
      { body: sending(`<label><input type="radio" name="n">お知らせを受け取る</label>`) },
    ],
    ["a second button that sends", "code-task", { body: sending("<button>コードを送信</button>") }],
    ["a list to choose from", "code-task", { body: sending(`<div role="listbox">選択</div>`) }],
    ["no word of where the code goes", "code-task", { body: sending("", "本人確認です") }],
    [
      "a code that did not come",
      "code-task",
      { body: sending("", "メールアドレスに認証コードが届かない場合は再送信してください") },
    ],
    ["an order's title", "code-task", { title: "ご注文の確認", body: sending() }],
    ["a password's reset", "code-task", { title: "パスワード再設定", body: sending() }],
    ["an input to fill", "code-beside", { body: sending(`<input type="text" name="memo">`) }],
    ["an amount", "code-beside", { body: sending("<p>10,000円</p>") }],
    [
      "two radio buttons",
      "code-destinations",
      { body: sending(`<input type="radio" name="a"><input type="radio" name="a">`) },
    ],
  ])("sends nothing on a page with %s", async (_, miss, change) => {
    const pressed = await page({ title: "確認コード送付", ...change });
    expect(await check(send)).toBe(miss);
    expect(await press(send)).toEqual(refused);
    expect(pressed).toEqual([]);
  });
});

// Microsoft Entra's page that chooses how to verify, as it was read on 2027-01-02 (#2708, ADR 0092
// amendment of that day): only the button says where the code goes. Synthetic addresses.
describe("a page whose button alone says where it sends the code", () => {
  const mail = { by: "text" as const, value: "Email code to p*****1@example.com" };
  const option = (kind: string, text: string) =>
    `<div role="listitem"><div role="group" aria-label="${kind} code to {0}">
      <button type="button" id="${kind}" data-testid="${kind}"><div><img alt="" src="data:,"></div><div data-testid="mainText">${text}</div></button></div></div>`;
  const picker = ({
    options = option("Email", mail.value),
    more = "",
  }: { options?: string; more?: string } = {}) =>
    `<div id="userDisplayName">person1@example.com</div>
    <div role="heading" aria-level="1" id="credentialPickerTitle">Verify your identity</div>${more}
    <form method="post" action="/send" style="display:none"><input type="hidden" name="x"></form>
    <div role="list">${options}</div>
    <button type="button" aria-label="Cancel" id="cancel">Cancel</button>
    <div role="contentinfo"><a id="more" href="#" role="button" aria-label="Click here for troubleshooting information">...</a></div>`;
  const title = "Verify your identity";

  it("presses it once, and ends at the code's input", async () => {
    const pressed = await page({ title, body: picker() });
    document.querySelector("#Email")!.addEventListener("click", () => {
      document.body.innerHTML = "<h1>Enter code</h1><input>";
    });
    expect(await check(mail)).toBe("ok");
    expect(await press(mail)).toEqual(done);
    expect(pressed).toEqual(["Email"]);
  });
  it("presses it beside one that texts the code, and never that one", async () => {
    const text = { by: "text" as const, value: "Text code to +XX XXXXXXX34" };
    const body = picker({ options: option("Email", mail.value) + option("Text", text.value) });
    const pressed = await page({ title, body });
    expect(await check(text)).toBe("code-task");
    expect(await check(mail)).toBe("ok");
    expect(await press(mail, 2_500)).toEqual(done);
    expect(pressed).toEqual(["Email"]);
  });
  it.each<[string, string, Page]>([
    [
      "a second address",
      "code-task",
      {
        body: picker({
          options: option("Email", mail.value) + option("Other", "Email code to q***@example.com"),
        }),
      },
    ],
    [
      "two phones beside it",
      "code-task",
      {
        body: picker({
          options:
            option("Email", mail.value) +
            option("Text", "Text code to +XX XXXXXXX34") +
            option("Text2", "Text code to +XX XXXXXXX56"),
        }),
      },
    ],
    [
      "another address on the page",
      "code-task",
      { body: picker({ more: "<p>q***@example.com</p>" }) },
    ],
    ...[
      ["an authenticator app", `<button type="button">Use my authenticator app</button>`],
      ["a passkey", `<button type="button">Use a passkey</button>`],
      ["another method", `<a href="https://other.example/">Use another method</a>`],
      ["a text without its number", `<button type="button">Text me a code</button>`],
      ["a mail without its address", `<button type="button">Email another address</button>`],
    ].map(([name, more]): [string, string, Page] => [
      name!,
      "code-task",
      { body: picker({ more: more! }) },
    ]),
    [
      "hidden words in the button",
      "code-task",
      {
        body: picker({
          options: option("Email", `${mail.value}<span hidden> and change it</span>`),
        }),
      },
    ],
    ["a payment's title", "code-task", { title: "Confirm your payment", body: picker() }],
    [
      "a code already sent",
      "code-task",
      { body: picker({ more: "<p>We have just sent a code to your email.</p>" }) },
    ],
    [
      "a device it registers",
      "code-task",
      { body: picker({ more: "<p>This device will be remembered.</p>" }) },
    ],
    [
      "a box to tick",
      "code-task",
      { body: picker({ more: `<label><input type="checkbox">Don't ask again</label>` }) },
    ],
    ["an input", "code-beside", { body: picker({ more: `<input type="text" name="memo">` }) }],
    ["an amount", "code-beside", { body: picker({ more: "<p>$100.00</p>" }) }],
  ])("presses nothing on a page with %s", async (_, miss, change) => {
    const pressed = await page({ title, ...change });
    expect(await check(mail)).toBe(miss);
    expect(await press(mail)).toEqual(refused);
    expect(pressed).toEqual([]);
  });
});
