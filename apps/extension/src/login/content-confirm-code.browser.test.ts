import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { observedPath } from "../observation/path";
import { recordFillEdits } from "../page/fill-edits";
import { installLoginContent } from "./content";

// A code sent to the person that a page asks for after the login (ADR 0035 amendment of
// 2026-12-25), as the document sees it: it says that a code's field shows or that the person
// pressed a button that leads to one, and types the code without a click, a submit or an Enter
// of its own. Synthetic pages and values only.
type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, answer } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  answer: { codes: {} as { leads?: true } | undefined },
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
    if (message["type"] === "login.document.ready")
      return {
        ok: false,
        reason: "logged-in",
        ...(answer.codes ? { codes: answer.codes } : {}),
      };
    return undefined;
  },
}));

/** Every click, submit and key of the page, whoever made it. */
let acts: string[] = [];
let listening: AbortController;
let uninstall: (() => void) | undefined;
let unrecord: (() => void) | undefined;
beforeEach(() => {
  acts = [];
  listening = new AbortController();
  for (const type of ["click", "submit", "keydown", "keyup"])
    document.addEventListener(
      type,
      (event) => {
        if (type === "submit") event.preventDefault();
        if (!type.startsWith("key") || (event as KeyboardEvent).key === "Enter") acts.push(type);
      },
      { capture: true, signal: listening.signal },
    );
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  unrecord?.();
  unrecord = undefined;
  delete (window as unknown as Record<symbol, unknown>)[Symbol.for("pateat.fillEdits")];
  listening.abort();
  listeners.length = 0;
  sent.length = 0;
  answer.codes = {};
  document.body.innerHTML = "";
});

const $ = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
const path = () => observedPath(location.pathname);
const said = (type: string) => sent.filter((entry) => entry["type"] === `login.document.${type}`);
type Field = {
  target: Record<string, unknown>;
  length?: number;
  sent?: true;
  money?: true;
  other?: true;
};
const fields = () => said("code-field").map((entry) => entry["field"] as Field | undefined);
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

async function install(html: string, options: { top?: true } = { top: true }) {
  document.body.innerHTML = html;
  // The tests' own page is in a frame of the runner.
  uninstall = installLoginContent(options);
  await vi.waitFor(() => expect(said("ready").length).toBeGreaterThan(0));
}
/** Lets the content script take the worker's answer and look at the page. */
async function looked() {
  for (let frame = 0; frame < 3; frame++)
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => requestAnimationFrame(resolve));
}
/** The field the page says it shows. */
async function field(): Promise<Field> {
  await vi.waitFor(() => expect(fields().at(-1)).toBeDefined());
  return fields().at(-1)!;
}
/** Sends `message` to the content script and waits for its answer. */
async function ask(message: Record<string, unknown>) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const got: { value?: unknown } = {};
  for (const listener of listeners)
    listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, (value) => {
      got.value = value;
    });
  await vi.waitFor(() => expect(got.value).toBeDefined(), { timeout: 10_000 });
  return got.value;
}
const watch = (target: Field["target"]) =>
  ask({ type: "login.sent-code.watch", path: path(), target, timeoutMs: 60_000 });
let operations = 0;
async function fill(
  target: Field["target"],
  asked: "auto" | "person" = "auto",
  { at = path(), code = "482913" } = {},
) {
  operations += 1;
  const {
    operationId: _operation,
    documentId: _document,
    ...rest
  } = (await ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "confirm:code:synthetic",
      operationId: `operation-${operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-code" },
      stepIndex: 0,
      step: {
        kind: "fill",
        effect: "prepare",
        path: at,
        fields: [{ slot: "sent-code", target }],
      },
    },
    values: [{ slot: "sent-code", value: code, secret: "otp" }],
    code: {},
    confirmCode: asked,
  })) as Record<string, unknown>;
  return rest;
}

const single = `<input id="code" autocomplete="one-time-code" inputmode="numeric">`;
const resend = `<button id="resend" type="button">認証コードを再送する</button>`;
const split = Array.from(
  { length: 6 },
  (_, index) =>
    `<input id="digit${index}" maxlength="1" inputmode="numeric" aria-label="認証コード ${index + 1}">`,
).join("");
const page = (inputs: string, { heading = "本人確認", button = "認証する" } = {}) => `<main>
  <h1>${heading}</h1>
  <form><p id="hint">認証コードをメールで送信しました。</p>${inputs}
  <label><input id="trust" type="checkbox" checked> このブラウザを信頼する</label>
  <button id="go">${button}</button></form></main>`;

describe("the fill of a code after the login", () => {
  it.each([
    ["one input", single, () => $("#code").value],
    [
      "a split code",
      split,
      () =>
        [...document.querySelectorAll<HTMLInputElement>("[id^=digit]")]
          .map((d) => d.value)
          .join(""),
    ],
  ])("types the code into %s and clicks, submits and presses nothing", async (_, inputs, value) => {
    await install(page(inputs));
    const shown = await field();
    expect(shown).toMatchObject({ sent: true });
    expect(shown).not.toHaveProperty("money");
    expect(await watch(shown.target)).toEqual({ ok: true });
    expect(await fill(shown.target)).toEqual({ ok: true, mutation: "possible" });
    expect(value()).toBe("482913");
    await settle();
    expect(acts).toEqual([]);
    // Whether the site remembers this browser stays the person's choice.
    expect($("#trust").checked).toBe(true);
    expect(said("code-typed")).toEqual([]);
  });

  it("counts a page that submits the code by itself as filled", async () => {
    await install(page(single));
    const { target } = await field();
    $("#code").addEventListener("input", (event) => {
      if ($("#code").value.length === 6) (event.target as HTMLElement).closest("main")!.remove();
    });
    expect(await watch(target)).toEqual({ ok: true });
    expect(await fill(target)).toMatchObject({ ok: true });
    expect(acts).toEqual([]);
  });

  it("types nothing by itself once the page names a transfer, and does at the press", async () => {
    await install(page(single));
    const { target } = await field();
    expect(await watch(target)).toEqual({ ok: true });
    document.querySelector("h1")!.textContent = "振込内容の確認";
    expect(await fill(target)).toEqual({
      ok: false,
      reason: "value-mismatch",
      detail: "code-page",
      mutation: "none",
    });
    expect($("#code").value).toBe("");
    await vi.waitFor(() => expect(fields().at(-1)).toMatchObject({ money: true, other: true }));
    expect(await fill(target, "person")).toMatchObject({ ok: true });
    expect($("#code").value).toBe("482913");
    expect(acts).toEqual([]);
  });

  it("types nothing once the person typed", async () => {
    await install(page(single));
    const { target } = await field();
    expect(await watch(target)).toEqual({ ok: true });
    await userEvent.type($("#code"), "4");
    expect(await fill(target)).toMatchObject({ ok: false, detail: "code-typed" });
    expect($("#code").value).toBe("4");
    expect(said("code-typed")).toHaveLength(1);
  });

  it.each([
    {
      name: "an amount",
      show: () => $("#hint").insertAdjacentHTML("afterend", "<p>1,000 円</p>"),
    },
    {
      name: "a button that orders",
      show: () => {
        $("#go").textContent = "注文を確定する";
      },
    },
  ])("types nothing by itself once $name shows", async ({ show }) => {
    await install(page(single));
    const { target } = await field();
    expect(await watch(target)).toEqual({ ok: true });
    show();
    expect(await fill(target)).toMatchObject({ ok: false, detail: "code-page", mutation: "none" });
    expect($("#code").value).toBe("");
    await vi.waitFor(() => expect(fields().at(-1)).toMatchObject({ money: true, other: true }));
  });

  it("types it by itself on a page of a change, which moves no money", async () => {
    await install(page(single, { heading: "メールアドレスの変更", button: "変更する" }));
    const shown = await field();
    // A login that starts at a code page refuses such a page (ADR 0049).
    expect(shown).toMatchObject({ other: true });
    expect(shown).not.toHaveProperty("money");
    expect(await watch(shown.target)).toEqual({ ok: true });
    expect(await fill(shown.target)).toMatchObject({ ok: true });
    expect($("#code").value).toBe("482913");
    expect(acts).toEqual([]);
  });

  it("types nothing once the page changed after the code's wait began", async () => {
    await install(page(single));
    const { target } = await field();
    const at = path();
    const url = location.href;
    expect(await watch(target)).toEqual({ ok: true });
    try {
      history.pushState(null, "", "/other");
      expect(await fill(target, "auto", { at })).toMatchObject({ ok: false });
      expect($("#code").value).toBe("");
    } finally {
      history.replaceState(null, "", url);
    }
    // Another code's field beside it: which one the code is for is not known.
    $("#code").insertAdjacentHTML("afterend", '<input id="second" autocomplete="one-time-code">');
    expect(await fill(target)).toMatchObject({ ok: false });
    $("#second").remove();
    $("#code").remove();
    expect(await fill(target)).toMatchObject({ ok: false });
    expect(acts).toEqual([]);
  });

  it("types a code that is sent again only into a field the page emptied", async () => {
    await install(page(`${single}${resend}`));
    const { target } = await field();
    expect(await watch(target)).toEqual({ ok: true });
    expect(await fill(target)).toMatchObject({ ok: true });
    await userEvent.click($("#resend"));
    expect(said("code-press")).toHaveLength(1);
    await looked();
    // The old code still stands: the page shows no empty field for the new one.
    expect(fields()).toHaveLength(1);
    expect(await fill(target, "auto", { code: "570364" })).toMatchObject({ ok: false });
    expect($("#code").value).toBe("482913");
    $("#code").value = "";
    $("#hint").textContent = "新しい認証コードをメールで送信しました。";
    await vi.waitFor(() => expect(fields()).toHaveLength(2));
    expect(await watch(target)).toEqual({ ok: true });
    expect(await fill(target, "auto", { code: "570364" })).toMatchObject({ ok: true });
    expect($("#code").value).toBe("570364");
  });

  it("types it beside a password that is filled at the same time", async () => {
    // A password goes in only where the person's typing was watched from the page's start.
    const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    unrecord = recordFillEdits(document, window);
    loading.mockRestore();
    await install(page(`<input id="password" type="password" aria-label="パスワード">${single}`));
    const { target } = await field();
    expect(await watch(target)).toEqual({ ok: true });
    const password = ask({
      type: "login.execute",
      operation: {
        version: 1,
        attemptId: "confirm:synthetic-login",
        operationId: "operation-password",
        policyRevision: 1,
        expiresAt: Date.now() + 60_000,
        document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-code" },
        stepIndex: 0,
        signInFill: true,
        step: {
          kind: "fill",
          effect: "prepare",
          path: path(),
          fields: [{ slot: "password", target: { by: "id", value: "password" } }],
        },
      },
      values: [{ slot: "password", value: "Synthetic-only!", secret: "password" }],
    });
    const [code, other] = await Promise.all([fill(target), password]);
    expect(code).toMatchObject({ ok: true });
    expect(other).toMatchObject({ ok: true });
    expect($("#code").value).toBe("482913");
    expect($("#password").value).toBe("Synthetic-only!");
    expect(acts).toEqual([]);
  });
});

describe("what a page after the login says of a code", () => {
  it("says nothing before the worker allows it", async () => {
    answer.codes = undefined;
    await install(page(single));
    await settle();
    await userEvent.click($("#go"));
    expect(fields()).toEqual([]);
    expect(said("code-press")).toEqual([]);
  });

  it("says when the field goes away", async () => {
    await install(page(single));
    await field();
    $("form").remove();
    await vi.waitFor(() => expect(fields()).toHaveLength(2));
    expect(fields()[1]).toBeUndefined();
  });

  it("reports a trusted press that names sending a code, and no other", async () => {
    await install(
      `<main><h1>デバイス認証</h1><button id="next" type="button">次へ</button><button id="send" type="button">認証コードを送信する</button></main>`,
    );
    await settle();
    $("#send").click();
    await userEvent.click($("#next"));
    expect(said("code-press")).toEqual([]);
    await userEvent.click($("#send"));
    expect(said("code-press")).toEqual([expect.objectContaining({ path: path() })]);
    expect(said("code-press")[0]).not.toHaveProperty("known");
  });

  it("reports the first press of any button once a page is known to lead to a code", async () => {
    answer.codes = { leads: true };
    await install(
      `<main><h1>デバイス認証</h1><button id="next" type="button">確認し手続きへ進む</button></main>`,
    );
    await settle();
    $("#next").click();
    expect(said("code-press")).toEqual([]);
    await userEvent.click($("#next"));
    await userEvent.click($("#next"));
    expect(said("code-press")).toEqual([expect.objectContaining({ known: true })]);
  });

  it("reports Enter as the first press of a page known to lead to a code", async () => {
    answer.codes = { leads: true };
    await install(`<main><h1>デバイス認証</h1><input id="name" aria-label="端末の名前"></main>`);
    await looked();
    $("#name").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(said("code-press")).toEqual([]);
    await userEvent.type($("#name"), "a{Enter}");
    await userEvent.type($("#name"), "{Enter}");
    expect(said("code-press")).toEqual([expect.objectContaining({ path: path(), known: true })]);
  });

  it("reports Enter in a form with a button once, as the button's press", async () => {
    answer.codes = { leads: true };
    await install(
      `<main><h1>デバイス認証</h1><form><input id="name" aria-label="端末の名前"><button>次へ</button></form></main>`,
    );
    await looked();
    await userEvent.type($("#name"), "a{Enter}");
    expect(said("code-press")).toEqual([expect.objectContaining({ known: true })]);
  });

  it("reports no Enter on a page that is not known to lead to a code", async () => {
    await install(`<main><h1>デバイス認証</h1><input id="name" aria-label="端末の名前"></main>`);
    await looked();
    await userEvent.type($("#name"), "a{Enter}");
    expect(said("code-press")).toEqual([]);
  });

  it("says the field again after a press that has the code sent again", async () => {
    await install(page(`${single}${resend}`));
    await field();
    await userEvent.click($("#resend"));
    expect(said("code-press")).toHaveLength(1);
    // The press replaced the field's wait, so the worker must learn of the field anew.
    await vi.waitFor(() => expect(fields()).toHaveLength(2));
    expect(fields()[1]).toMatchObject({ sent: true });
  });

  it.each([
    { name: "a plain button", button: resend },
    // A button without a type is its form's submit button.
    { name: "a submit button", button: resend.replace(' type="button"', "") },
  ])("reports a press to send the code again beside a typed one, on $name", async ({ button }) => {
    await install(page(`${single}${button}`));
    const { target } = await field();
    expect(await watch(target)).toEqual({ ok: true });
    expect(await fill(target)).toMatchObject({ ok: true });
    await userEvent.click($("#resend"));
    expect(said("code-press")).toEqual([expect.objectContaining({ path: path() })]);
  });

  it("reports no press that may send the typed code itself", async () => {
    await install(page(single, { button: "認証コードを送信する" }));
    const { target } = await field();
    expect(await watch(target)).toEqual({ ok: true });
    expect(await fill(target)).toMatchObject({ ok: true });
    await userEvent.click($("#go"));
    expect(said("code-press")).toEqual([]);
  });

  it("says the standing field again to a worker that restarted", async () => {
    await install(page(single));
    await field();
    expect(fields()).toHaveLength(1);
    // The restarted worker has the page announce itself; it forgot the field and its wait.
    for (const listener of listeners)
      listener(
        { version: 1, type: "login.reconnect" },
        { id: "synthetic-extension" },
        () => undefined,
      );
    await vi.waitFor(() => expect(said("ready").length).toBeGreaterThan(1));
    await vi.waitFor(() => expect(fields()).toHaveLength(2));
    expect(fields()[1]).toMatchObject({ sent: true });
  });

  it("says nothing in a frame, whatever the worker answers", async () => {
    answer.codes = { leads: true };
    // The runner shows the tests' page in a frame.
    expect(window.top).not.toBe(window);
    await install(page(`${single}${resend}`), {});
    await looked();
    await userEvent.click($("#resend"));
    expect(fields()).toEqual([]);
    expect(said("code-press")).toEqual([]);
  });
});
