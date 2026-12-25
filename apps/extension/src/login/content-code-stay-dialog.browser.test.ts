import { afterEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";

// The press of a code's button whose page asks in a dialog whether to stay signed in (ADR 0092
// amendment of 2026-12-25), as the document runs it. The dialog is that of 国立国会図書館サーチ
// (#2344), from the site's own published scripts.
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
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  destinations.allowed = true;
  destinations.onCheck = undefined;
  listeners.length = 0;
  sent.length = 0;
  document.body.innerHTML = "";
});

const $ = <E extends HTMLElement = HTMLInputElement>(id: string) =>
  document.getElementById(id) as E;
/** Sends `message` to the content script and waits for its answer. */
async function send(message: Record<string, unknown>) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const answer: { value?: Record<string, unknown> } = {};
  for (const listener of listeners)
    listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, (value) => {
      answer.value = value as Record<string, unknown>;
    });
  await vi.waitFor(() => expect(answer.value).toBeDefined(), { timeout: 9_000 });
  return answer.value!;
}
async function press(codeSubmit = true) {
  const { ok, mutation } = await send({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-stay",
      operationId: "operation-1",
      policyRevision: 1,
      expiresAt: Date.now() + 8_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-stay" },
      stepIndex: 3,
      step: {
        kind: "click",
        path: observedPath(location.pathname),
        target: { by: "id", value: "loginButton" },
        purpose: "submit",
      },
    },
    values: [],
    ...(codeSubmit ? { codeSubmit: true } : {}),
  });
  return { ok, mutation };
}
/** The site's icon: drawn, and named once in the drawing and once for a screen reader. */
const icon = (name: string) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" role="img"><title>${name}</title><path d="M0 0h24v24H0z"></path></svg><span style="position:absolute;width:1px;height:1px;overflow:hidden">${name}</span>`;
type Dialog = {
  heading?: string;
  text?: string;
  choice?: string;
  answer?: string;
  attributes?: string;
  more?: string;
  english?: boolean;
};
const stays = `<input type="checkbox" id="stay" value="checked"><label for="stay">ログインしたままにする</label>`;
const dialogOf = ({
  heading = "「ログインしたままにする」設定の確認",
  text = "お使いのブラウザで60日間ログイン状態が継続します",
  choice = stays,
  answer = `<button id="answer"><span>ログイン</span></button>`,
  attributes = `role="dialog" aria-modal="true" aria-labelledby="heading"`,
  more = "",
  english = false,
}: Dialog = {}) =>
  `<div id="dialog" ${attributes} tabindex="-1"><div><h2 id="heading">${heading}</h2><button type="button" id="close">${icon(english ? "Close" : "閉じる")}</button></div>
    <div>${choice} <a href="/help/register#a1">${icon(english ? "login function link to help page" : "ログイン機能 ヘルプページへのリンク")}</a><div>${text}</div></div>${more}<div>${answer}</div></div>`;
/** The code page, whose button opens `dialog` after `delay` ms; the IDs of what was pressed. */
async function page(dialog: string, { before = "", delay = 0 } = {}) {
  document.body.innerHTML = `<main><h1>認証コードの入力</h1><form id="form">
      <input id="authCode" value="482913"><input type="checkbox" id="rememberMe">
      <button type="submit" id="loginButton">ログイン</button>
      <button type="button" id="resend">認証コードの再送</button></form></main>
    <div id="layer">${before}</div>`;
  const pressed: string[] = [];
  const record = (event: Event) => {
    event.preventDefault();
    const button = (event.target as Element).closest("button");
    if (!button) return;
    pressed.push(button.id);
    if (button.id === "loginButton")
      setTimeout(() => {
        $("layer").innerHTML = dialog;
      }, delay);
    else $("layer").innerHTML = "";
  };
  document.addEventListener("click", record);
  const installed = installLoginContent();
  uninstall = () => {
    document.removeEventListener("click", record);
    installed();
  };
  await vi.waitFor(() =>
    expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
  );
  return pressed;
}
const done = { ok: true, mutation: "possible" };

describe("a code's page that asks in a dialog whether to stay signed in", () => {
  it("signs in with the box left unticked", async () => {
    const pressed = await page(dialogOf());
    let ticked: boolean | undefined;
    $("layer").addEventListener(
      "click",
      () => {
        ticked = $("stay").checked;
      },
      true,
    );
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["loginButton", "answer"]);
    expect(ticked).toBe(false);
  });

  it("takes the dialog a moment later, and one in English", async () => {
    const pressed = await page(
      dialogOf({
        english: true,
        heading: "Confirm: Keep me logged in",
        text: "You will remain logged in for 60 days in the browser you are using.",
        choice: `<label><input type="checkbox">Keep me logged in</label>`,
      }),
      { delay: 200 },
    );
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["loginButton", "answer"]);
  });

  it.each<[string, Dialog]>([
    ["a box that means the opposite", { choice: stays.replace("たままにする", "ままにしない") }],
    ["a device to register", { text: "この端末を信頼できる端末として登録します" }],
    [
      "a frame",
      { more: `<iframe srcdoc="<input type=checkbox>" width="50" height="20"></iframe>` },
    ],
    ["a custom switch", { more: `<x-switch tabindex="0" aria-checked="false">通知</x-switch>` }],
    [
      "an image that says something",
      { more: `<img alt="利用規約に同意する" width="9" height="9">` },
    ],
    ["text for the eye alone", { more: `<p aria-hidden="true">利用規約に同意します</p>` }],
    ["a drawing that says something", { more: icon("利用規約に同意します") }],
    ["a part still loading", { more: `<progress></progress>` }],
    [
      "a description elsewhere",
      { attributes: `role="dialog" aria-modal="true" aria-describedby="resend"` },
    ],
    [
      "a description without text",
      { attributes: `role="dialog" aria-modal="true" aria-describedby="authCode"` },
    ],
    [
      "a reset button named as closing",
      { more: `<input type="reset" value="登録する" title="閉じる">` },
    ],
    ["a button that says no", { more: `<button id="no">いいえ</button>` }],
    ["words in a drawing", { more: `<svg width="90" height="20"><text y="15">規約</text></svg>` }],
    ["an image without a name", { more: `<img src="data:," width="9" height="9">` }],
    [
      "a custom control",
      { more: `<x-switch tabindex="0" style="display:block;height:9px"></x-switch>` },
    ],
    ["more still to come", { more: `<div aria-busy="true"></div>` }],
    [
      "an answer that has another name",
      { answer: `<button id="answer" aria-label="利用規約に同意してログイン">ログイン</button>` },
    ],
    [
      "a box shown as the opposite of its name",
      {
        choice: `<input type="checkbox" id="stay" aria-label="ログイン状態を保持する"><label for="stay">保持しない</label>`,
      },
    ],
    [
      "a name that asks more",
      { attributes: `role="dialog" aria-modal="true" aria-label="利用規約"` },
    ],
    [
      "a link called help that says more",
      { more: `<a href="/x" aria-label="ヘルプ">規約に同意</a>` },
    ],
    ["a link that goes on", { more: `<a href="/register">登録して続ける</a>` }],
    ["terms to agree to", { text: "ログインすると利用規約に同意したことになります" }],
    ["a payment", { text: "月額 500 円" }],
    ["another box", { more: `<label><input type="checkbox">お知らせを受け取る</label>` }],
    ["a field to fill", { more: `<label>電話番号 <input type="tel"></label>` }],
    ["a script's own switch", { more: `<div role="switch" tabindex="0">通知</div>` }],
    ["a box about something else", { choice: `<label><input type="checkbox">端末を登録</label>` }],
    ["a box the page ticked", { choice: stays.replace("value", "checked value") }],
    ["a box that is required", { choice: stays.replace("value", "required value") }],
    ["a second button that goes on", { more: `<button id="other">登録して続ける</button>` }],
    ["two buttons alike", { more: `<button id="other">ログイン</button>` }],
    ["another button's text", { answer: `<button id="answer">次へ</button>` }],
    ["a disabled button", { answer: `<button id="answer" disabled>ログイン</button>` }],
    ["no box", { choice: "" }],
    ["no modal dialog", { attributes: "" }],
  ])("leaves a dialog with %s to the person", async (_, dialog) => {
    const pressed = await page(dialogOf(dialog));
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["loginButton"]);
  });

  it.each(["OK", "はい", "次へ", "確認", "Confirm"])(
    "says yes to no question whether to stay signed in: %s",
    async (text) => {
      const pressed = await page(
        dialogOf({
          heading: "ログイン状態を保持しますか？",
          answer: `<button id="answer">${text}</button><button>キャンセル</button>`,
        }),
      );
      $("loginButton").textContent = text;
      expect(await press()).toEqual(done);
      expect(pressed).toEqual(["loginButton"]);
    },
  );

  it("leaves a dialog whose button takes its text through a slot", async () => {
    const pressed = await page("");
    $("loginButton").addEventListener("click", () => {
      const host = $("layer");
      host.innerHTML = `ログイン<span aria-hidden="true">して規約に同意</span>`;
      host.attachShadow({ mode: "open" }).innerHTML = dialogOf({
        answer: `<button id="answer"><slot></slot></button>`,
      });
    });
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["loginButton"]);
    expect($("layer").shadowRoot!.querySelector("#dialog")).not.toBeNull();
  });

  it("leaves a dialog whose link draws its text in a shadow tree", async () => {
    const pressed = await page(
      dialogOf({ more: `<a href="/x" title="ヘルプ"><span id="in"></span></a>` }),
    );
    const drawn = new MutationObserver(() => {
      drawn.disconnect();
      $("in").attachShadow({ mode: "open" }).innerHTML = "登録して続ける";
    });
    drawn.observe($("layer"), { childList: true });
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["loginButton"]);
  });

  it("takes a closing button marked with a cross", async () => {
    const pressed = await page(
      dialogOf({
        more: `<button aria-label="Close"><span aria-hidden="true">×</span></button><svg aria-hidden="true" role="img" width="9" height="9"></svg>`,
      }),
    );
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["loginButton", "answer"]);
  });

  it("answers no dialog that was open before the press", async () => {
    const pressed = await page(dialogOf(), { before: dialogOf() });
    const dialog = $("dialog");
    $("loginButton").addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    expect(await press()).toEqual(done);
    expect(dialog.isConnected).toBe(true);
    expect(pressed).toEqual([]);
  });

  it("answers none after another click than a code's", async () => {
    const pressed = await page(dialogOf());
    expect(await press(false)).toEqual(done);
    expect(pressed).toEqual(["loginButton"]);
  });

  const inForm = dialogOf({
    answer: `<form action="https://other.example/in"><button id="answer">ログイン</button></form>`,
  });
  it("asks the background where the dialog's form goes", async () => {
    const pressed = await page(inForm);
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["loginButton", "answer"]);
    expect(JSON.stringify(sent)).toContain("https://other.example");
  });

  it("answers none whose form goes to a site the background refuses", async () => {
    const pressed = await page(inForm);
    $("loginButton").addEventListener("click", () => {
      destinations.allowed = false;
    });
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["loginButton"]);
    expect(JSON.stringify(sent)).toContain("https://other.example");
  });

  it("reads the dialog again when the page draws it anew meanwhile", async () => {
    const pressed = await page(inForm);
    destinations.onCheck = () => {
      if (!document.getElementById("dialog")) return;
      destinations.onCheck = undefined;
      $("layer").innerHTML = inForm;
    };
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["loginButton", "answer"]);
  });

  it("answers a dialog in a shadow tree", async () => {
    const pressed = await page("");
    $("loginButton").addEventListener("click", () => {
      $("layer").attachShadow({ mode: "open" }).innerHTML = dialogOf();
    });
    $("layer").addEventListener("click", (event) => {
      pressed.push((event.composedPath()[0] as Element).closest("button")!.id);
    });
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["loginButton", "answer"]);
  });

  it.each<[string, () => void]>([
    ["ticked", () => ($("stay").checked = true)],
    ["closed", () => $("dialog").remove()],
    ["changed", () => $("heading").append("と利用規約への同意")],
  ])("leaves a dialog the person or page %s during the press", async (_, change) => {
    const pressed = await page(dialogOf());
    $("layer").addEventListener("pointerdown", change, { once: true });
    expect(await press()).toEqual(done);
    expect(pressed).toEqual(["loginButton"]);
  });

  it("answers none once the login is cancelled", async () => {
    const pressed = await page(dialogOf(), { delay: 300 });
    $("loginButton").addEventListener("click", () =>
      setTimeout(() => void send({ type: "login.cancel" }), 100),
    );
    await press();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(document.querySelector("#dialog")).not.toBeNull();
    expect(pressed).toEqual(["loginButton"]);
  });

  it("answers none once the page is at another path", async () => {
    const pressed = await page(dialogOf(), { delay: 150 });
    const { href } = location;
    $("loginButton").addEventListener("click", () => history.replaceState(null, "", "/elsewhere"));
    try {
      expect(await press()).toEqual(done);
      expect(pressed).toEqual(["loginButton"]);
    } finally {
      history.replaceState(null, "", href);
    }
  });

  it("answers the step within a moment when no dialog opens", async () => {
    await page("");
    const started = Date.now();
    expect(await press()).toEqual(done);
    expect(Date.now() - started).toBeLessThan(1_700);
  });

  it("answers the step at once when the page goes to another document", async () => {
    await page("");
    $("loginButton").addEventListener("click", () =>
      setTimeout(() => window.dispatchEvent(new Event("beforeunload")), 50),
    );
    const started = Date.now();
    expect(await press()).toEqual(done);
    expect(Date.now() - started).toBeLessThan(700);
  });
});
