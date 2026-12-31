import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement, useState, type ChangeEvent, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { userEvent } from "vitest/browser";
import { digitCodePage } from "../page/__fixtures__/digit-code-page";
import { labelCodePage } from "../page/__fixtures__/label-code-page";
import { letterCodePage } from "../page/__fixtures__/letter-code-page";
import { observedPath } from "../observation/path";
import { declineTrust } from "../page/trust-choice";
import { installLoginContent } from "./content";

// The fill of a code sent to the person (ADR 0092), as the document runs it: it types the
// code only into its empty input, while the page still says the code was sent and the
// person typed nothing into the code's inputs during the watch, whatever the worker
// believed when it sent the fill. Synthetic pages and values only.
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
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  listeners.length = 0;
  sent.length = 0;
  document.body.innerHTML = "";
});

const id = (value: string) => ({ by: "id" as const, value });
const $ = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
/** Sends `message` to the content script and waits for its answer. */
async function ask(message: Record<string, unknown>) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const answer: { value?: unknown } = {};
  for (const listener of listeners)
    listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, (value) => {
      answer.value = value;
    });
  await vi.waitFor(() => expect(answer.value).toBeDefined(), { timeout: 10_000 });
  return answer.value;
}
const path = () => observedPath(location.pathname);
const watch = () =>
  ask({ type: "login.sent-code.watch", path: path(), target: id("code"), timeoutMs: 60_000 });
let operations = 0;
/** The document's answer to the `sent-code` handler's fill of `#code`, submitted by `#go`. */
async function fillCode(code = "482913") {
  operations += 1;
  const answer = (await ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-sent-code",
      operationId: `operation-${operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-sent" },
      stepIndex: 2,
      step: {
        kind: "fill",
        effect: "prepare",
        path: path(),
        fields: [{ slot: "sent-code", target: id("code") }],
      },
    },
    values: [{ slot: "sent-code", value: code, secret: "otp" }],
    code: { submit: id("go") },
  })) as Record<string, unknown>;
  const { operationId: _operation, documentId: _document, ...rest } = answer;
  return rest;
}
const numericInput = `<input id="code" autocomplete="one-time-code" inputmode="numeric" aria-describedby="hint">`;
async function install(inputs = numericInput) {
  document.body.innerHTML = `<form><p id="hint">We emailed you a code.</p>${inputs}<input id="other"><button id="go" type="button">Verify</button></form>`;
  uninstall = installLoginContent();
  await vi.waitFor(() =>
    expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
  );
}
const typedReports = () => sent.filter((entry) => entry["type"] === "login.document.code-typed");

describe("the fill of a code sent to the person (ADR 0092)", () => {
  it("types the code into the empty input of a page that says it was sent", async () => {
    await install();
    expect(await watch()).toEqual({ ok: true });
    expect(await fillCode()).toEqual({ ok: true, mutation: "possible" });
    expect($("#code").value).toBe("482913");
    // Pateat's own typing is not the person's.
    expect(typedReports()).toEqual([]);
  });

  it("refuses the code when the person typed into its form just before the fill", async () => {
    await install();
    expect(await watch()).toEqual({ ok: true });
    await userEvent.type($("#other"), "4");
    // The worker sent the fill before it heard of the typing.
    expect(await fillCode()).toEqual({
      ok: false,
      reason: "value-mismatch",
      detail: "code-typed",
      mutation: "none",
    });
    expect($("#code").value).toBe("");
    expect(typedReports()).toHaveLength(1);
  });

  it("refuses the code when the page now asks for an authenticator app's code in place", async () => {
    await install();
    expect(await watch()).toEqual({ ok: true });
    // The person switched the page to another way to sign in, with the same input.
    $("#hint").textContent = "Enter the code from your authenticator app.";
    expect(await fillCode()).toEqual({
      ok: false,
      reason: "value-mismatch",
      detail: "code-not-sent",
      mutation: "none",
    });
    expect($("#code").value).toBe("");
  });

  it("refuses the code without a watch of the person's typing in the document", async () => {
    await install();
    expect(await fillCode()).toEqual({
      ok: false,
      reason: "value-mismatch",
      detail: "code-unwatched",
      mutation: "none",
    });
    expect($("#code").value).toBe("");
  });
});

// Owner, 2026-12-11 10:50 UTC: codes with letters are typed too, into inputs that take them.
describe("the fill of a sent code with letters (ADR 0092)", () => {
  const letters = { ok: false, reason: "value-mismatch", detail: "code-letters", mutation: "none" };
  /** Six one-character inputs of a split code, the first named `#code`. */
  const split = (attributes: string) =>
    Array.from(
      { length: 6 },
      (_, index) =>
        `<input id="${index ? `digit${index}` : "code"}" maxlength="1" autocomplete="one-time-code" ${attributes} aria-describedby="hint">`,
    ).join("");

  it("types it into a text input", async () => {
    await install(`<input id="code" autocomplete="one-time-code" aria-describedby="hint">`);
    expect(await watch()).toEqual({ ok: true });
    expect(await fillCode("VXN4Y67L")).toEqual({ ok: true, mutation: "possible" });
    expect($("#code").value).toBe("VXN4Y67L");
  });

  it.each([
    ["inputmode numeric", numericInput],
    [
      "a digits pattern",
      `<input id="code" autocomplete="one-time-code" pattern="[0-9]*" aria-describedby="hint">`,
    ],
    [
      "a tel input",
      `<input id="code" type="tel" autocomplete="one-time-code" maxlength="8" aria-describedby="hint">`,
    ],
    [
      "inputmode tel",
      `<input id="code" autocomplete="one-time-code" inputmode="tel" aria-describedby="hint">`,
    ],
    [
      "a pattern of as many digits",
      `<input id="code" autocomplete="one-time-code" pattern="\\d{8}" aria-describedby="hint">`,
    ],
  ])("refuses it, typing nothing, for an input with %s", async (_, inputs) => {
    await install(inputs);
    expect(await watch()).toEqual({ ok: true });
    expect(await fillCode("VXN4Y67L")).toEqual(letters);
    expect($("#code").value).toBe("");
  });

  it("leaves a pattern that takes no code of that length to the fill's own checks", async () => {
    // Six digits: the pattern refuses eight characters of any kind, letters or not, so the
    // page's own validity answers, as for any value its pattern refuses.
    await install(
      `<input id="code" autocomplete="one-time-code" pattern="[0-9]{6}" aria-describedby="hint">`,
    );
    expect(await watch()).toEqual({ ok: true });
    expect(await fillCode("VXN4Y67L")).toEqual({
      ok: false,
      reason: "fill-rejected",
      detail: "input-pattern-mismatch",
      fieldIndex: 0,
      mutation: "possible",
    });
  });

  it("still types a code of digits into a digits-only input", async () => {
    await install(
      `<input id="code" autocomplete="one-time-code" pattern="[0-9]*" aria-describedby="hint">`,
    );
    expect(await watch()).toEqual({ ok: true });
    expect(await fillCode("482913")).toEqual({ ok: true, mutation: "possible" });
  });

  it("types one character into each input of a split code", async () => {
    await install(split(""));
    expect(await watch()).toEqual({ ok: true });
    expect(await fillCode("ABCD1E")).toEqual({ ok: true, mutation: "possible" });
    const typed = [...document.querySelectorAll<HTMLInputElement>("input[maxlength='1']")];
    expect(typed.map((input) => input.value).join("")).toBe("ABCD1E");
  });

  it("types a code of four into four inputs, the last two sharing an ID", async () => {
    // APA Hotel's SMS code (#2062, ADR 0027 amendment of 2026-12-24).
    const box = (name: string) =>
      `<input id="${name}" name="auth_code" maxlength="1" inputmode="numeric" pattern="[0-9]*" aria-describedby="hint">`;
    const boxes = [box("code"), box("code-2"), box("code-3"), box("code-3")].join("");
    await install(boxes);
    const values = () =>
      [...document.querySelectorAll<HTMLInputElement>("input[maxlength='1']")].map(
        (input) => input.value,
      );
    expect(await watch()).toEqual({ ok: true });
    // A code of another length never goes into them.
    expect(await fillCode("482913")).toMatchObject({ ok: false, reason: "value-mismatch" });
    expect(values()).toEqual(["", "", "", ""]);
    expect(await fillCode("4829")).toEqual({ ok: true, mutation: "possible" });
    expect(values()).toEqual(["4", "8", "2", "9"]);
  });

  it("refuses it for a split code of digits-only inputs", async () => {
    await install(split(`inputmode="numeric"`));
    expect(await watch()).toEqual({ ok: true });
    expect(await fillCode("ABCD1E")).toEqual(letters);
    const typed = [...document.querySelectorAll<HTMLInputElement>("input[maxlength='1']")];
    expect(typed.map((input) => input.value).join("")).toBe("");
  });
});

// Steam's five unnamed boxes in a form without a button (#2320, ADR 0027 amendment of
// 2026-12-25): the fill of a handler without one, which the page submits itself.
describe("the fill of a sent code into boxes nothing names", () => {
  const target = { by: "code-boxes" as const, value: "5" };
  const boxes = () => [...document.querySelectorAll<HTMLInputElement>("input[maxlength='1']")];
  const shown = () => boxes().map(({ value }) => value);
  /** Installs the page, with `script` set up on its boxes, and the watch of its code. */
  async function open(script: (all: HTMLInputElement[]) => void = () => undefined) {
    document.body.innerHTML = letterCodePage();
    script(boxes());
    uninstall = installLoginContent();
    await vi.waitFor(() =>
      expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
    );
    expect(
      await ask({ type: "login.sent-code.watch", path: path(), target, timeoutMs: 60_000 }),
    ).toEqual({ ok: true });
  }
  function fill(value: string) {
    operations += 1;
    return ask({
      type: "login.execute",
      operation: {
        version: 1,
        attemptId: "attempt-sent-code",
        operationId: `operation-${operations}`,
        policyRevision: 1,
        expiresAt: Date.now() + 60_000,
        document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-sent" },
        stepIndex: 2,
        step: {
          kind: "fill",
          effect: "submit",
          event: "input",
          path: path(),
          fields: [{ slot: "sent-code", target }],
        },
      },
      values: [{ slot: "sent-code", value, secret: "otp" }],
      code: {},
    });
  }
  const onInput = (all: HTMLInputElement[], then: (index: number) => void) => {
    for (const [index, box] of all.entries()) box.addEventListener("input", () => then(index));
  };

  it("types it one character per box, as the page submits it once it is in", async () => {
    // The page moves on to the next box, and locks the ones before the box typed in.
    await open((all) =>
      onInput(all, (index) => {
        all[index + 1]?.focus();
        if (index > 0) all[index - 1]!.readOnly = true;
      }),
    );
    expect(await fill("482913")).toMatchObject({ ok: false, reason: "value-mismatch" });
    expect(shown().join("")).toBe("");
    expect(await fill("Qx7rB")).toMatchObject({ ok: true, mutation: "possible" });
    expect(shown().join("")).toBe("Qx7rB");
    expect(document.querySelector<HTMLInputElement>("[name='term']")!.value).toBe("");
  });

  it("goes on when the page renders the boxes it filled before again", async () => {
    await open((all) =>
      onInput(all, (index) => {
        for (const box of boxes().slice(0, index)) {
          const again = box.cloneNode() as HTMLInputElement;
          again.value = box.value;
          box.replaceWith(again);
        }
      }),
    );
    expect(await fill("Q7K2F")).toMatchObject({ ok: true, mutation: "possible" });
    expect(shown().join("")).toBe("Q7K2F");
  });

  it("stops when the page renders the boxes left to fill again", async () => {
    await open((all) =>
      onInput(all, (index) => {
        if (index === 1)
          for (const box of all.slice(2)) box.replaceWith(box.cloneNode() as HTMLInputElement);
      }),
    );
    expect(await fill("Q7K2F")).toMatchObject({
      ok: false,
      reason: "cancelled",
      detail: "field-changed",
      mutation: "possible",
    });
    expect(shown()).toEqual(["Q", "7", "", "", ""]);
  });

  it("stops at a box the page turned into one for something else", async () => {
    await open((all) =>
      onInput(all, (index) => {
        if (index === 1) all[2]!.setAttribute("autocomplete", "postal-code");
      }),
    );
    expect(await fill("Q7K2F")).toMatchObject({ ok: false, detail: "field-changed" });
    expect(shown()).toEqual(["Q", "7", "", "", ""]);
  });

  it("takes a page that clears its boxes once the last character is in", async () => {
    await open((all) =>
      onInput(all, (index) => {
        if (index === 4) for (const box of all) box.value = "";
      }),
    );
    expect(await fill("Q7K2F")).toMatchObject({ ok: true, mutation: "possible" });
  });

  it("takes a page that writes its letters in capitals", async () => {
    await open((all) =>
      onInput(all, (index) => {
        all[index]!.value = all[index]!.value.toUpperCase();
      }),
    );
    expect(await fill("q7k2f")).toMatchObject({ ok: true, mutation: "possible" });
    expect(shown().join("")).toBe("Q7K2F");
  });

  it("types nothing once the person typed in one of them", async () => {
    await open();
    await userEvent.type(boxes()[3]!, "z");
    expect(await fill("Q7K2F")).toMatchObject({ ok: false, detail: "code-typed" });
    expect(shown()).toEqual(["", "", "", "z", ""]);
  });

  it("types nothing into them beside another field of their form", async () => {
    await open();
    boxes()[0]!.insertAdjacentHTML("beforebegin", `<input name="city">`);
    expect(await fill("Q7K2F")).toMatchObject({ ok: false, reason: "structural-mismatch" });
    expect(shown().join("")).toBe("");
  });

  it("types nothing once the page asks for an authenticator app's code", async () => {
    await open();
    const [from] = document.querySelectorAll("section section div div");
    from!.textContent = "Enter the code from your authenticator app";
    expect(await fill("Q7K2F")).toMatchObject({ ok: false, detail: "code-not-sent" });
    expect(shown().join("")).toBe("");
  });
});

// United's six React inputs (#2336): each shows its place of one value, and a digit goes to
// the place that has the focus, which moves on with it.
it("types a sent code into inputs that keep their digits in one React value", async () => {
  document.body.innerHTML = labelCodePage(
    "Enter the verification code sent to (***) ***-0123 via text.",
  );
  const row = document.querySelector("fieldset > div:last-child")!;
  const values: string[] = [];
  function Boxes() {
    const [value, setValue] = useState("");
    const [at, setAt] = useState(0);
    const put = (digit: string) => {
      const digits = [...value];
      digits[at] = digit;
      values.push(digits.join(""));
      setValue(digits.join(""));
    };
    return Array.from({ length: 6 }, (_, index) =>
      createElement("input", {
        key: index,
        autoComplete: "off",
        inputMode: "numeric",
        "aria-label": `Enter code Enter digit ${index + 1} of 6`,
        value: value[index] ?? "",
        onFocus: () => setAt(index),
        onInput: (event: FormEvent<HTMLInputElement>) => {
          if (/^\d$/u.test(event.currentTarget.value)) setAt(Math.min(at + 1, 5));
        },
        onChange: (event: ChangeEvent<HTMLInputElement>) => put(event.target.value),
      }),
    );
  }
  const root = createRoot(row);
  flushSync(() => root.render(createElement(Boxes)));
  uninstall = installLoginContent();
  await vi.waitFor(() =>
    expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
  );
  const target = { by: "code-boxes" as const, value: "6" };
  expect(
    await ask({ type: "login.sent-code.watch", path: path(), target, timeoutMs: 60_000 }),
  ).toEqual({ ok: true });
  const answer = await ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-sent-code",
      operationId: "operation-react",
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-sent" },
      stepIndex: 2,
      step: {
        kind: "fill",
        effect: "prepare",
        path: path(),
        fields: [{ slot: "sent-code", target }],
      },
    },
    values: [{ slot: "sent-code", value: "482913", secret: "otp" }],
    code: { submit: { by: "text", value: "Continue" } },
  });
  expect(answer).toMatchObject({ ok: true });
  expect(values.at(-1)).toBe("482913");
  expect([...row.querySelectorAll("input")].map(({ value }) => value)).toEqual([..."482913"]);
  root.unmount();
});

describe("the fill of an authenticator app's code into number inputs nothing lasting names", () => {
  async function fill(lock: (inputs: HTMLInputElement[]) => void = () => undefined) {
    document.body.innerHTML = digitCodePage();
    uninstall = installLoginContent();
    await vi.waitFor(() =>
      expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
    );
    const inputs = [...document.querySelectorAll<HTMLInputElement>("input[type='number']")];
    lock(inputs);
    const pressed = vi.fn((event: Event) => event.preventDefault());
    document.querySelector("form")!.addEventListener("submit", pressed);
    operations += 1;
    const answer = await ask({
      type: "login.execute",
      operation: {
        version: 1,
        attemptId: "attempt-totp",
        operationId: `operation-${operations}`,
        policyRevision: 1,
        expiresAt: Date.now() + 60_000,
        document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-totp" },
        stepIndex: 2,
        step: {
          kind: "fill",
          effect: "prepare",
          path: path(),
          fields: [{ slot: "totp", target: { by: "code-boxes", value: "6" } }],
        },
      },
      values: [{ slot: "totp", value: "012345", secret: "otp" }],
      code: { submit: { by: "text", value: "確認" } },
    });
    expect(pressed).not.toHaveBeenCalled();
    return { answer, values: inputs.map(({ value }) => value) };
  }

  it("types one digit into each, with the button left to its own step", async () => {
    const { answer, values } = await fill();
    expect(answer).toMatchObject({ ok: true });
    expect(values).toEqual([..."012345"]);
  });

  it("types them all though the page adds a message to the first input's label", async () => {
    const { answer, values } = await fill(([first]) => {
      const label = document.createElement("label");
      first!.replaceWith(label);
      label.append(first!);
      first!.addEventListener("input", () => label.append("必填"), { once: true });
    });
    expect(answer).toMatchObject({ ok: true });
    expect(answer).not.toMatchObject({ submitted: true });
    expect(values).toEqual([..."012345"]);
  });

  it.each([
    ["one other input", 5],
    ["every other input", 1],
  ])("types nothing, never the whole code into the first, while %s is locked", async (_, from) => {
    const { answer, values } = await fill((inputs) => {
      for (const input of inputs.slice(from)) input.disabled = true;
    });
    expect(answer).toMatchObject({ ok: false, reason: "value-mismatch" });
    expect(values.join("")).toBe("");
  });
});

// クロネコメンバーズ' code page (#2327): its button stays disabled until the code is in and the
// person answered whether to register the browser (ADR 0092 amendment of 2026-12-25).
describe("a code page that asks whether to know this browser again", () => {
  const choice = (
    options = ["登録する", "登録しない"],
    caption = "端末（ブラウザ）登録",
    more = "",
  ) =>
    `<div><dt><span>${caption}</span> <span>必須</span></dt><dd><div>${options
      .map((text) => `<label><input type="radio" name="trust" ${more}><span>${text}</span></label>`)
      .join("")}</div></dd></div>`;
  const radios = () => [...document.querySelectorAll<HTMLInputElement>("input[type='radio']")];
  const chosen = () => radios().map((radio) => radio.checked);
  let events: string[] = [];
  async function open(asked: string) {
    document.body.innerHTML = `<main><p>ご登録のメールアドレスにワンタイムパスワードを送信しました。</p>
      <form><dl><div><dt><span>ワンタイムパスワード入力</span> <span>必須</span></dt>
      <dd><input id="code" inputmode="numeric" maxlength="6"></dd></div>${asked}</dl>
      <button id="go" type="button" disabled>送信する</button></form></main>`;
    events = [];
    const go = document.querySelector<HTMLButtonElement>("#go")!;
    const update = () => {
      go.disabled = $("#code").value.length < 6 || !radios().some((radio) => radio.checked);
    };
    for (const input of document.querySelectorAll("input"))
      input.addEventListener("input", () => {
        events.push(input.type);
        update();
      });
    uninstall = installLoginContent();
    await vi.waitFor(() =>
      expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
    );
    expect(await watch()).toEqual({ ok: true });
  }

  it("declines before the code goes in, so the button takes a click", async () => {
    await open(choice());
    expect(await fillCode()).toEqual({ ok: true, mutation: "possible" });
    expect(chosen()).toEqual([false, true]);
    expect($("#code").value).toBe("482913");
    expect(events[0]).toBe("radio");
    expect(document.querySelector<HTMLButtonElement>("#go")!.disabled).toBe(false);
    // Pateat's own choice is not the person's typing.
    expect(typedReports()).toEqual([]);
  });

  it("declines where styled radio buttons show by their labels alone", async () => {
    await open(choice(undefined, undefined, `style="display:none"`));
    expect(await fillCode()).toEqual({ ok: true, mutation: "possible" });
    expect(chosen()).toEqual([false, true]);
  });

  it("keeps the person's own choice", async () => {
    await open(choice());
    radios()[0]!.click();
    expect(await fillCode()).toEqual({ ok: true, mutation: "possible" });
    expect(chosen()).toEqual([true, false]);
  });

  it.each([
    ["another choice", choice(undefined, "会員登録")],
    ["three options", choice(["登録する", "登録しない", "あとで登録する"])],
    ["a disabled one", choice(undefined, undefined, "disabled")],
    ["one the page hides", `<div hidden>${choice()}</div>`],
  ])("leaves %s to the person", async (_, asked) => {
    await open(asked);
    await fillCode();
    expect($("#code").value).toBe("482913");
    expect(chosen()).not.toContain(true);
  });

  const pair = (options = ["登録する", "登録しない"], attributes = `name="trust"`) =>
    options.map((text) => `<label><input type="radio" ${attributes}>${text}</label>`).join("");
  it.each([
    [
      "a radio group its aria-labelledby heads",
      `<p id="head">端末の登録</p><div role="radiogroup" aria-labelledby="head">${pair()}</div>`,
    ],
    ["a heading beside the buttons", `<div><h3>端末の登録</h3><div>${pair()}</div></div>`],
    [
      "a note before the buttons",
      `<div><dt>端末の登録</dt><dd><p>共用の端末では登録しないでください。</p>${pair()}</dd></div>`,
    ],
    [
      "a table's header",
      `<table><tr><th>端末の登録</th><td><p>選択してください</p>${pair()}</td></tr></table>`,
    ],
    ["a legend", `<fieldset><legend>端末の登録</legend>${pair()}</fieldset>`],
    ["buttons without a name", `<div><h3>端末の登録</h3>${pair(undefined, "")}</div>`],
    [
      "options written after the buttons",
      `<div><h3>端末の登録</h3><input type="radio" name="trust">登録する<br><input type="radio" name="trust"><span>登録しない</span></div>`,
    ],
    [
      "options with a note about mail",
      `<div><h3>端末の登録</h3>${pair(["登録する<p>次回からメールを送りません</p>", "登録しない<p>次回もメールを送ります</p>"])}</div>`,
    ],
    [
      "labels drawn as rows",
      `<div><h3>端末の登録</h3>${["登録する", "登録しない"]
        .map(
          (text) =>
            `<label style="display:flex"><input type="radio" name="trust"><div></div><span>${text}</span></label>`,
        )
        .join("")}</div>`,
    ],
    [
      "options on source lines of their own",
      `<div><h3>端末の登録</h3>
        <input type="radio" name="trust">
        登録する
        <input type="radio" name="trust">
        登録しない
      </div>`,
    ],
    [
      "options labelled by another element",
      `<div><h3>端末の登録</h3><input type="radio" name="trust" aria-labelledby="a"><b id="a">登録する</b><input type="radio" name="trust" aria-labelledby="b"><b id="b">登録しない</b></div>`,
    ],
    [
      "options in a list",
      `<div><dt>端末（ブラウザ）登録 <b>必須</b></dt><dd><p>選択してください</p><ul><li>${pair(["登録する"])}</li><li>${pair(["登録しない"])}</li></ul></dd></div>`,
    ],
  ])("declines under %s", async (_, asked) => {
    await open(asked);
    expect(await fillCode()).toEqual({ ok: true, mutation: "possible" });
    expect(chosen()).toEqual([false, true]);
    expect($("#code").value).toBe("482913");
  });

  it.each([
    [
      "a choice whose own heading is another",
      `<p>この端末を登録できます。</p><div><h3>会員登録</h3>${pair()}</div>`,
    ],
    [
      "a yes or no",
      `<div><dt>端末の登録</dt><dd><p>この端末は共用ですか？</p>${pair(["はい", "いいえ"])}</dd></div>`,
    ],
    [
      "a choice disabled for assistive technology",
      `<div><h3>端末の登録</h3>${pair(undefined, `name="trust" aria-disabled="true"`)}</div>`,
    ],
    [
      "buttons without a name beside another",
      `<div><h3>端末の登録</h3>${pair(undefined, "")}</div><input type="radio">`,
    ],
  ])("leaves %s", async (_, asked) => {
    await open(asked);
    await fillCode();
    expect(chosen()).not.toContain(true);
  });

  it("declines inside a shadow tree, with the option's text slotted", async () => {
    await open("");
    const host = document.querySelector("dl")!.appendChild(document.createElement("div"));
    host.innerHTML = `<span slot="yes">登録する</span><span slot="no">登録しない</span>`;
    host.attachShadow({
      mode: "open",
    }).innerHTML = `<form><h3>端末の登録</h3><label><input type="radio" name="t"><slot name="yes"></slot></label><label><input type="radio" name="t"><slot name="no"></slot></label><input id="inner"></form>`;
    const inner = host.shadowRoot!.querySelector<HTMLInputElement>("#inner")!;
    expect(declineTrust(inner)).toBe(true);
    expect(
      [...host.shadowRoot!.querySelectorAll<HTMLInputElement>("[type='radio']")].map(
        (radio) => radio.checked,
      ),
    ).toEqual([false, true]);
  });

  it("reads beside a form whose controls hide its members", () => {
    document.body.innerHTML = `<main><form><input name="matches"><input name="previousSibling"></form>
      <div><h3>端末の登録</h3>${pair()}</div><input id="code"></main>`;
    expect(declineTrust($("#code"))).toBe(true);
    document.body.innerHTML = `<main><input id="code"><form role="radiogroup"><input type="hidden" name="getAttribute">端末の登録${pair()}</form></main>`;
    expect(() => declineTrust($("#code"))).not.toThrow();
  });

  it("types nothing when the page takes the input away on the choice", async () => {
    await open(choice());
    radios()[1]!.addEventListener("change", () => $("#code").remove());
    expect(await fillCode()).toMatchObject({ detail: "field-changed", mutation: "none" });
  });

  it("checks the input again a frame after the choice", async () => {
    await open(choice());
    // A framework may render the form a frame after the choice.
    radios()[1]!.addEventListener("change", () =>
      requestAnimationFrame(() => {
        $("#code").readOnly = true;
      }),
    );
    expect(await fillCode()).toMatchObject({ detail: "field-changed", mutation: "none" });
    expect($("#code").value).toBe("");
  });

  it("chooses nothing when the code is refused", async () => {
    await open(choice());
    await userEvent.type($("#code"), "4");
    expect(await fillCode()).toMatchObject({ detail: "code-typed", mutation: "none" });
    expect(chosen()).toEqual([false, false]);
  });
});
