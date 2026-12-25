import { loginStepSchema, type LoginStep } from "@pateat/contracts";
import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractLoginObservation } from "../observation/extract";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";
import { pagePath, stepMiss } from "./content-dom";

type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, onDestination } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  onDestination: { run: undefined as (() => void) | undefined },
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
    if (message["type"] === "login.destination.check") {
      onDestination.run?.();
      return { ok: true };
    }
    return message["type"] === "login.operation.authorize"
      ? true
      : { ok: false, reason: "stale-document" };
  },
}));

let uninstall: (() => void) | undefined;
let operations = 0;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  operations = 0;
  onDestination.run = undefined;
  vi.useFakeTimers();
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
});

const values = { username: "user@example.com", password: "synthetic-secret" };

/**
 * One load of Bic Camera's sign-in page as Chrome showed it signed out on 2026-12-25 (#2349):
 * the fields' names are new hashes on every load, of 40 digits that day, and only the text
 * beside each names it.
 */
function load(user: string, password: string) {
  const hash = (run: string) => run.repeat(3).slice(0, 40);
  document.body.innerHTML = `<form name="MemberForm" method="post" action="SfrLogin.jsp" onsubmit novalidate>
    <input type="hidden" name="TOKEN" value="1"><input type="hidden" name="MODE" value="2">
    <p id="bcs_title_mailAddress">メールアドレス</p>
    <p><input name="${hash(user)}" type="text" maxlength="100"></p>
    <label><input id="TMP-CHECK-1" type="checkbox">次回から入力を省略する</label>
    <p id="bcs_title_passsword">パスワード</p>
    <a>パスワードを忘れた方</a>
    <div class="PassBox"><input name="${hash(password)}" placeholder="" type="password"
      maxlength="100" autocomplete="off"><label class="PassDisp"><input name="PD-CheckBox"
      type="checkbox"><span></span></label></div>
    <button id="TMP-BTN-1" type="submit"><span>ログインする</span></button></form>`;
}

const submits = "ログインする";
const passwordText = "次回から入力を省略する パスワード パスワードを忘れた方";
/** The fill and click a recipe made from the shown page holds. */
function learn(): LoginStep[] {
  const result = extractLoginObservation(document);
  if (!result.ok) throw new Error(result.reason);
  expect(result.observation.complete).toBe(true);
  const { candidates } = result.observation;
  expect(candidates).toMatchObject([
    {
      role: "text",
      target: {
        by: "password-form-field",
        value: "account",
        button: submits,
        text: "メールアドレス",
      },
      label: "メールアドレス",
    },
    { role: "checkbox", target: { by: "id", value: "TMP-CHECK-1" } },
    {
      role: "password",
      target: {
        by: "password-form-field",
        value: "password",
        button: submits,
        text: passwordText,
      },
    },
    { role: "checkbox", target: { by: "name", value: "PD-CheckBox" } },
    { role: "button", target: { by: "id", value: "TMP-BTN-1" } },
  ]);
  expect(JSON.stringify(candidates)).not.toMatch(/[0-9a-f]{32}/u);
  const [username, , password, , button] = candidates.map(({ target }) => target);
  const { path } = result.observation;
  return v.parse(v.array(loginStepSchema), [
    {
      kind: "fill",
      path,
      fields: [
        { slot: "username", target: username },
        { slot: "password", target: password },
      ],
    },
    { kind: "click", path, target: button, purpose: "submit" },
  ]);
}

const token = () => sent.find((entry) => typeof entry["token"] === "string")?.["token"];

async function execute(step: LoginStep, stepIndex: number) {
  const operationId = `operation-hash-names-${++operations}`;
  const message = {
    version: 1,
    type: "login.execute",
    token: token(),
    operation: {
      version: 1,
      attemptId: "attempt-hash-names",
      operationId,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-hash-names" },
      stepIndex,
      step: { ...step, path: observedPath(location.pathname) },
    },
    values:
      step.kind === "fill"
        ? step.fields.map(({ slot }) => ({ slot, value: values[slot as keyof typeof values] }))
        : [],
  };
  const answer: { value?: unknown } = {};
  for (const listener of listeners)
    listener(message, { id: "synthetic-extension" }, (value) => (answer.value = value));
  for (let tick = 0; tick < 100 && answer.value === undefined; tick += 1)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(100);
  return answer.value;
}

async function install() {
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(200);
}

const typed = () =>
  [...document.querySelectorAll<HTMLInputElement>("[type=text], [type=password]")].map(
    (input) => input.value,
  );
const passwordInput = () => document.querySelector<HTMLInputElement>("[type=password]")!;

describe("a sign-in page whose fields' names change on every load (#2349)", () => {
  it("fills and submits a later load with the recipe learned on the first", async () => {
    load("3916ff4d79dadc05", "4f0ce5ff81b27a63");
    const [fill, click] = learn();
    load("9670f9a3ab9d09c1", "b78b96b5a068dc93");
    const submitted = vi.fn((event: SubmitEvent) => event.preventDefault());
    document.querySelector("form")!.addEventListener("submit", submitted);
    await install();
    expect(await execute(fill!, 0)).toMatchObject({ ok: true, mutation: "possible" });
    expect(typed()).toEqual([values.username, values.password]);
    expect(await execute(click!, 1)).toMatchObject({ ok: true, mutation: "possible" });
    expect(submitted).toHaveBeenCalledOnce();
  });

  const setButton = (text: string) => {
    document.querySelector("button span")!.textContent = text;
  };
  const setPassword = (html: string) => {
    const at = passwordInput().closest("div")!;
    at.innerHTML = `${html}<input name="b5a0" type="password">`;
  };
  // The review's forms that a word list took for a sign-in are among them.
  it.each<[string, () => void]>([
    [
      "a second password field shows",
      () => document.body.insertAdjacentHTML("beforeend", `<input type="password">`),
    ],
    [
      "a sign-up form shows beside it",
      () =>
        document.body.insertAdjacentHTML(
          "beforeend",
          `<form><input type="password" autocomplete="new-password"></form>`,
        ),
    ],
    [
      "the form asks for the characters of a picture too",
      () =>
        passwordInput()
          .closest("div")!
          .insertAdjacentHTML("afterend", `<p><input type="text"></p>`),
    ],
    [
      "the field is marked for a new password",
      () => passwordInput().setAttribute("autocomplete", "new-password"),
    ],
    ["bare text names a new password", () => setPassword("New password: ")],
    [
      "a floating label names a new password",
      () => {
        setPassword("");
        passwordInput().insertAdjacentHTML("afterend", "<span>New password</span>");
      },
    ],
    [
      "a heading and 「次へ」 ask for a new password",
      () => {
        setButton("次へ");
        document.body.insertAdjacentHTML("afterbegin", "<h1>新しいパスワードの入力</h1>");
      },
    ],
    ["the form signs up and in", () => setButton("登録してログイン")],
    ["the form closes the account", () => setButton("退会する")],
    ["the form places an order", () => setButton("注文を確定する")],
    [
      "a script button signs up",
      () => {
        document.querySelector("button")!.outerHTML =
          `<div role="button" tabindex="0">Sign up</div>`;
      },
    ],
    ["the form signs up in another language", () => setButton("Konto erstellen")],
    [
      "a script's button beside the submit closes the account",
      () =>
        document
          .querySelector("button")!
          .insertAdjacentHTML("afterend", `<button type="button">退会する</button>`),
    ],
    [
      "a button beside the submit says nothing",
      () =>
        document
          .querySelector("button")!
          .insertAdjacentHTML("afterend", `<button type="button"><svg></svg></button>`),
    ],
    [
      "the button says more to the eye alone",
      () =>
        document
          .querySelector("button span")!
          .insertAdjacentHTML("afterend", `<span aria-hidden="true">して退会する</span>`),
    ],
    [
      "the button says more in an image",
      () =>
        document
          .querySelector("button span")!
          .insertAdjacentHTML("afterend", `<img alt="して退会する" src="data:,">`),
    ],
    [
      "the button holds an image that says nothing",
      () =>
        document.querySelector("button span")!.insertAdjacentHTML("afterend", `<img src="data:,">`),
    ],
    [
      "a button without a box closes the account",
      () =>
        document
          .querySelector("button")!
          .insertAdjacentHTML(
            "afterend",
            `<button type="button" style="display: contents">退会する</button>`,
          ),
    ],
    [
      "a button outside the form submits it, past a text for a new password",
      () => {
        document.querySelector("form")!.id = "f";
        document.querySelector("button")!.outerHTML = "<p>新しいパスワード</p>";
        document.body.insertAdjacentHTML("beforeend", `<button form="f">${submits}</button>`);
      },
    ],
    [
      "a message about the last try shows",
      () =>
        passwordInput()
          .closest("div")!
          .insertAdjacentHTML("beforebegin", `<p role="alert">パスワード</p>`),
    ],
    [
      "the label beside the password's checkbox names a new one",
      () => {
        document.querySelector("#bcs_title_passsword")!.textContent = "新しいパスワード";
      },
    ],
  ])("fills nothing when %s", async (_, change) => {
    load("3916ff4d79dadc05", "4f0ce5ff81b27a63");
    const [fill] = learn();
    load("9670f9a3ab9d09c1", "b78b96b5a068dc93");
    change();
    await install();
    expect(await execute(fill!, 0)).toMatchObject({
      ok: false,
      reason: "structural-mismatch",
      mutation: "none",
    });
    expect(typed().every((value) => value === "")).toBe(true);
  });

  /** A page that asks for the password alone, which a login that typed the account goes on to. */
  const lone = (button: string, before = "", above = "") => {
    document.body.innerHTML = `${above}<form>${before}<input type="password">${button}</form>`;
  };
  const next = "<button>次へ</button>";
  const heading = "<h1>ログイン・新しいパスワードの設定</h1>";
  function learnLone(): LoginStep {
    const result = extractLoginObservation(document, [{ by: "name", value: "user" }]);
    if (!result.ok) throw new Error(result.reason);
    const { target } = result.observation.candidates.find(({ role }) => role === "password")!;
    expect(target.by).toBe("password-form-field");
    return v.parse(loginStepSchema, {
      kind: "fill",
      path: result.observation.path,
      fields: [{ slot: "password", target }],
    });
  }

  it.each<[string, () => void, () => void]>([
    [
      "what the button shows under its name",
      () => lone(`<button aria-label="Continue"><b aria-hidden="true">Log in</b></button>`),
      () =>
        lone(`<button aria-label="Continue"><b aria-hidden="true">Delete my account</b></button>`),
    ],
    [
      "a new field to type in beside the password",
      () => lone("<button>Continue</button>"),
      () => lone("<button>Continue</button>", "<input>"),
    ],
    // Each of these learned a text that holds another of its texts.
    [
      "a text that the heading holds too",
      () => lone(next, "<p>ログイン</p>", "<h1>ログイン・新規登録</h1>"),
      () => lone(next, "<p>新規登録</p>", "<h1>ログイン・新規登録</h1>"),
    ],
    [
      "a text beside the password that the heading holds too",
      () => lone(next, "", heading),
      () => {
        lone(next, "", heading);
        passwordInput().insertAdjacentHTML("afterend", "<span>新しいパスワード</span>");
      },
    ],
    [
      "what a button shows that its title holds too",
      () => lone(`<button title="ログイン・新規登録">ログイン</button>`),
      () => lone(`<button title="ログイン・新規登録">新規登録</button>`),
    ],
  ])("goes by %s", async (_, learned, other) => {
    learned();
    const fill = learnLone();
    other();
    await install();
    expect(await execute(fill, 0)).toMatchObject({ ok: false, reason: "structural-mismatch" });
    expect(passwordInput().value).toBe("");
    learned();
    expect(await execute(fill, 0)).toMatchObject({ ok: true });
    expect(passwordInput().value).toBe(values.password);
  });

  const form = () => document.querySelector("form")!;
  const username = () => document.querySelector<HTMLInputElement>("[type=text]")!;
  /** The next load of the page, with the recipe learned on an earlier one. */
  async function nextLoad() {
    load("3916ff4d79dadc05", "4f0ce5ff81b27a63");
    const [fill, click] = learn();
    load("9670f9a3ab9d09c1", "b78b96b5a068dc93");
    await install();
    return { fill: fill!, click: click! };
  }
  /** What a page's own script does once, at the first `event` of `input`. */
  const once = (input: HTMLInputElement, event: string, act: () => void) =>
    input.addEventListener(event, act, { once: true });

  // What a page answers the typing with, on the very form it fills.
  it.each<[string, () => void]>([
    [
      "shows a button that shows the password",
      () =>
        once(passwordInput(), "input", () =>
          passwordInput().insertAdjacentHTML("afterend", `<button type="button">Show</button>`),
        ),
    ],
    [
      "shows a hint beside the field",
      () =>
        [username(), passwordInput()].forEach((input) =>
          once(input, "input", () => input.insertAdjacentHTML("afterend", "<b>Too short</b>")),
        ),
    ],
    [
      "sets and clears a placeholder",
      () =>
        [username(), passwordInput()].forEach((input) =>
          once(input, "focus", () => input.setAttribute("placeholder", "8+ letters")),
        ),
    ],
    ["renames its button", () => once(username(), "input", () => setButton("Log in"))],
  ])("goes on typing while the page %s", async (_, react) => {
    const { fill } = await nextLoad();
    react();
    expect(await execute(fill, 0)).toMatchObject({ ok: true, mutation: "possible" });
    expect(typed()).toEqual([values.username, values.password]);
  });

  it.each<[string, () => void]>([
    ["draws the form again", () => (form().outerHTML = form().outerHTML)],
    ["moves on to a new password", () => (passwordInput().autocomplete = "new-password")],
    ["asks for a PIN", () => (passwordInput().maxLength = 4)],
    [
      "asks for the password twice",
      () => passwordInput().insertAdjacentHTML("afterend", `<input type="password">`),
    ],
  ])("types no password once the page %s", async (_, react) => {
    const { fill } = await nextLoad();
    once(username(), "input", react);
    expect(await execute(fill, 0)).toMatchObject({ ok: false, reason: "cancelled" });
    expect(passwordInput().value).toBe("");
  });

  it("types nothing when the page changed its words before the first value goes in", async () => {
    const { fill } = await nextLoad();
    form().action = "https://elsewhere.example/sign-in";
    onDestination.run = () => setButton("退会する");
    expect(await execute(fill, 0)).toMatchObject({
      ok: false,
      reason: "cancelled",
      detail: "field-changed",
      mutation: "none",
    });
    expect(typed()).toEqual(["", ""]);
  });

  it("starts no password alone while the account's field shows with other words (ADR 0049)", () => {
    load("3916ff4d79dadc05", "4f0ce5ff81b27a63");
    const [fill] = learn();
    const account = fill?.kind === "fill" ? fill.fields[0]!.target : undefined;
    passwordInput().id = "pw";
    const target = { by: "id", value: "pw" } as const;
    const miss = () =>
      stepMiss({
        path: pagePath(),
        require: "writable",
        targets: [target],
        later: true,
        absent: [account!],
      });
    setButton("もう一度ログイン");
    expect(miss()).toBe("absent");
    username().closest("p")!.remove();
    expect(miss()).toBeUndefined();
  });

  it("reads the alert of a failed sign-in in the form shown again with other words", async () => {
    const { fill } = await nextLoad();
    const fields = fill.kind === "fill" ? fill.fields.map((field) => field.target) : [];
    const state = () => {
      let answer: unknown;
      const message = { version: 1, type: "login.state", token: token(), fields };
      for (const listener of listeners)
        listener(message, { id: "synthetic-extension" }, (value) => (answer = value));
      return answer;
    };
    expect(state()).toMatchObject({ ok: true, signs: { alert: false, invalid: false } });
    setButton("もう一度ログイン");
    passwordInput()
      .closest("div")!
      .insertAdjacentHTML("beforebegin", `<p role="alert">パスワードが違います</p>`);
    passwordInput().setAttribute("aria-invalid", "true");
    expect(state()).toMatchObject({ ok: true, signs: { alert: true, invalid: true } });
    // Also while the person has the password shown as text.
    passwordInput().type = "text";
    expect(state()).toMatchObject({ ok: true, signs: { alert: true, invalid: true } });
  });
});
