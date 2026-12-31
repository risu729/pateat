import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { takeKeysOnly } from "../page/cancelled-keys-fixture";
import { installLoginContent } from "./content";

// A `totp` handler's code fill into the code inputs the judge names (ADR 0027 amendment of
// 2026-11-07): Epic Games' six inputs without `maxlength`, HCP Cloud's one numeric input
// without `maxlength`, and a split the page's description would not show whole. Synthetic
// pages and values only.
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
    // The background authorizes every operation of a login's synthetic steps.
    if (message["type"] === "login.operation.authorize") return true;
    if (message["type"] === "login.keypad.press") return true;
    return { ok: false, reason: "stale-document" };
  },
}));

let uninstall: (() => void) | undefined;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
});

/** Sends `message` to the content script and waits for its answer. */
async function ask(message: Record<string, unknown>) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const answer: { value?: unknown } = {};
  for (const listener of listeners)
    listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, (value) => {
      answer.value = value;
    });
  for (let tick = 0; tick < 100 && answer.value === undefined; tick += 1)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(100);
  return answer.value;
}
const id = (value: string) => ({ by: "id" as const, value });
let operations = 0;
/** The page's answer to a `totp` handler's code fill into `field`, submitted by `#go`. */
async function fillCode(field: string, code = "123456"): Promise<unknown> {
  operations += 1;
  const answer = await ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-code",
      operationId: `operation-${operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-code" },
      stepIndex: 0,
      step: {
        kind: "fill",
        effect: "prepare",
        path: observedPath(location.pathname),
        fields: [{ slot: "totp", target: id(field) }],
      },
    },
    values: [{ slot: "totp", value: code, secret: "otp" }],
    code: { submit: id("go") },
  });
  if (typeof answer !== "object" || answer === null) return answer;
  const {
    operationId: _operation,
    documentId: _document,
    ...rest
  } = answer as Record<string, unknown>;
  return rest;
}
async function install(page: string) {
  document.body.innerHTML = page;
  uninstall?.();
  listeners.length = 0;
  sent.length = 0;
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(200);
}
const values = () =>
  [...document.querySelectorAll<HTMLInputElement>("input[data-digit]")].map((input) => input.value);
const digits = (attributes: string) =>
  Array.from(
    { length: 6 },
    (_, at) =>
      `<input id="d${at}" data-digit name="code-input-${at}" type="text" inputmode="numeric" ${attributes}>`,
  ).join("");
const button = '<button id="go" type="button" disabled>Continue</button>';

describe.each([
  ["an input", false],
  ["a read-only input", true],
])(
  "a code of a page that takes it into %s only from the keys it draws (ADR 0067)",
  (_kind, readOnly) => {
    const form = (inputs: string) =>
      `<form>${inputs}<button id="go" type="button">OK</button></form>`;
    const one = '<input id="d0" data-digit autocomplete="one-time-code" maxlength="6">';
    const boxes = () => [...document.querySelectorAll<HTMLInputElement>("[data-digit]")];

    it.each([
      ["one input", one],
      ["six inputs", digits('maxlength="1"')],
    ])("goes into %s, for the button to send", async (_, inputs) => {
      await install(form(inputs));
      const pressed = takeKeysOnly(boxes(), { readOnly });
      expect(await fillCode("d0")).toMatchObject({ ok: true });
      expect([values().join(""), pressed.join("")]).toEqual(["123456", "123456"]);
    });

    it("is submitted when the page sends it at its last key", async () => {
      await install(form(one));
      document.querySelector("form")!.addEventListener("submit", (event) => event.preventDefault());
      const pressed = takeKeysOnly(boxes(), {
        readOnly,
        after: (input) => {
          if (input.value.length < 6) return;
          input.form!.requestSubmit();
          input.value = "";
        },
      });
      expect(await fillCode("d0")).toMatchObject({ ok: false, reason: "submitted" });
      expect(pressed.join("")).toBe("123456");
    });

    it("is not taken for submitted when a digit has two keys", async () => {
      await install(form(one));
      const pressed = takeKeysOnly(boxes(), { keys: "87531426099", readOnly });
      expect(await fillCode("d0", "123956")).toMatchObject({
        ok: false,
        reason: "fill-rejected",
        detail: "keypad-key-missing",
      });
      expect([values(), pressed]).toEqual([[""], []]);
    });
  },
);

describe("a totp handler's code (ADR 0027 amendment of 2026-11-07)", () => {
  it("types one digit into each of six inputs without maxlength, as on Epic Games", async () => {
    await install(`<form>${digits('autocomplete="one-time-code"')}${button}</form>`);
    await fillCode("d0");
    expect(values()).toEqual(["1", "2", "3", "4", "5", "6"]);
  });

  it("types one digit into each of six inputs none marked one-time-code, as on SNAR", async () => {
    // ADR 0027 amendment of 2026-12-11.
    await install(`<form>${digits("")}${button}</form>`);
    await fillCode("d0");
    expect(values()).toEqual(["1", "2", "3", "4", "5", "6"]);
  });

  it("types one digit into number inputs whose first alone declares maxlength 1", async () => {
    // The description leaves a number input's length out, so the service reads them as a
    // split without maxlength.
    const numbers = Array.from(
      { length: 6 },
      (_, at) =>
        `<input id="d${at}" data-digit type="number" ${at === 0 ? 'maxlength="1" autocomplete="one-time-code"' : ""}>`,
    ).join("");
    await install(`<form>${numbers}${button}</form>`);
    await fillCode("d0");
    expect(values()).toEqual(["1", "2", "3", "4", "5", "6"]);
  });

  it("types the whole code into one numeric input without maxlength, as on HCP Cloud", async () => {
    await install(
      `<form><input id="code" type="text" inputmode="numeric" autocomplete="off">${button}</form>`,
    );
    await fillCode("code");
    expect((document.getElementById("code") as HTMLInputElement).value).toBe("123456");
  });

  it("types a code that starts with 0 whole into one number input, as on Qiita", async () => {
    await install(
      `<form><label for="otp_code">Authentication code</label><input type="number" name="otp_code" id="otp_code" pattern="\\d*"><button id="go">Verify</button></form>`,
    );
    expect(await fillCode("otp_code", "012345")).toMatchObject({ ok: true });
    expect(document.querySelector<HTMLInputElement>("#otp_code")!.value).toBe("012345");
  });

  it("types the whole code into one text input without inputmode or maxlength, as on Supabase", async () => {
    await install(
      `<form><input id="code" type="text" autocomplete="off" placeholder="XXXXXX">${button}</form>`,
    );
    await fillCode("code");
    expect((document.getElementById("code") as HTMLInputElement).value).toBe("123456");
  });

  it.each([
    ["a text input", '<input id="site" type="text" aria-hidden="true">'],
    ["a numeric one", '<input id="site" type="tel" aria-hidden="true">'],
    [
      "one moved off the screen",
      '<input id="site" type="text" style="position:absolute;left:-9999px">',
    ],
    ["a transparent one", '<input id="site" type="text" style="opacity:0">'],
    [
      "a tiny one",
      '<input id="site" type="tel" maxlength="1" style="box-sizing:border-box;width:1px;height:1px;padding:0;border:0">',
    ],
  ])("leaves out %s hidden as the description leaves it out", async (_label, decoy) => {
    // A honeypot, or a field for SMS autofill, that the service never saw.
    await install(`<form>${decoy}${digits('autocomplete="one-time-code"')}${button}</form>`);
    await fillCode("d0");
    expect(values()).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect((document.getElementById("site") as HTMLInputElement).value).toBe("");
  });

  it("never types a code of another length whole into the first digit input", async () => {
    await install(`<form>${digits('autocomplete="one-time-code"')}${button}</form>`);
    expect(await fillCode("d0", "1234567")).toMatchObject({ ok: false, reason: "value-mismatch" });
    expect(values()).toEqual(["", "", "", "", "", ""]);
  });

  it("never types the code whole into the first of digits beside another field", async () => {
    await install(
      `<form><input id="mail" type="email">${digits('autocomplete="one-time-code"')}${button}</form>`,
    );
    expect(await fillCode("d0")).toMatchObject({ ok: false, reason: "value-mismatch" });
    expect(values()).toEqual(["", "", "", "", "", ""]);
  });

  it("still types a code whole into a lone code input beside other fields", async () => {
    await install(
      `<form><input id="code" type="text" autocomplete="one-time-code"><input type="email"><input type="tel">${button}</form>`,
    );
    await fillCode("code");
    expect((document.getElementById("code") as HTMLInputElement).value).toBe("123456");
  });

  it("types the whole code into one text input limited to 6 characters, as on ImmiAccount", async () => {
    await install(
      `<form><input id="authenticationCode" type="text" maxlength="6">${button}</form>`,
    );
    await fillCode("authenticationCode");
    expect((document.getElementById("authenticationCode") as HTMLInputElement).value).toBe(
      "123456",
    );
  });
});

describe("the sign-in state of a page whose code input has a sign-in field's locator", () => {
  // Visit Japan Web (ADR 0029 amendment of 2026-12-25).
  const state = () => ask({ type: "login.state", swapped: [id("textbox01")] });
  it.each(["", "disabled", "readonly"])(
    "asks for a code where it names itself one's %s",
    async (busy) => {
      await install(
        `<form><input type="text" id="textbox01" inputmode="numeric" placeholder="認証コード" ${busy}>${button}</form>`,
      );
      expect(await state()).toMatchObject({ ok: true, signs: { code: true } });
    },
  );

  it("does not where it takes the account", async () => {
    await install(
      `<form><label>メールアドレス<input type="text" id="textbox01"></label>${button}</form>`,
    );
    expect(await state()).toMatchObject({ ok: true, signs: { code: false } });
  });
});

describe("the sign-in state of a page with a plain input named as a code's", () => {
  // Docker's code page on another origin (#2423, ADR 0029 amendment of 2026-12-25).
  const label = '<label for="code">Authentication Code</label>';
  it("asks for a code on a page without the sign-in form, as after a move", async () => {
    await install(`<form>${label}<input type="text" name="code" id="code">${button}</form>`);
    const answer = await ask({ type: "login.state", account: { username: "someone" } });
    expect(answer).toMatchObject({ ok: true, signs: { code: true } });
  });

  it("does not beside the login's own sign-in form", async () => {
    await install(
      `<form><input type="password" id="password">${label}<input type="text" id="code">${button}</form>`,
    );
    const answer = await ask({ type: "login.state", own: [id("password")] });
    expect(answer).toMatchObject({ ok: true, signs: { password: true, code: false } });
  });
});

describe("a username fill on a code input (issue #1413)", () => {
  it("never types the account into an input marked one-time-code", async () => {
    // JetBrains Account's code view: the email's locator now finds the code input alone.
    await install(
      `<form><input id="code" autocomplete="one-time-code" data-test="input__inner">${button}</form>`,
    );
    operations += 1;
    const answer = await ask({
      type: "login.execute",
      operation: {
        version: 1,
        attemptId: "attempt-code",
        operationId: `operation-${operations}`,
        policyRevision: 1,
        expiresAt: Date.now() + 60_000,
        document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-code" },
        stepIndex: 0,
        step: {
          kind: "fill",
          effect: "prepare",
          path: observedPath(location.pathname),
          fields: [{ slot: "username", target: { by: "data-test", value: "input__inner" } }],
        },
      },
      values: [{ slot: "username", value: "pateat-probe@example.com" }],
    });
    expect(answer).toMatchObject({
      ok: false,
      reason: "structural-mismatch",
      detail: "target-missing",
    });
    expect((document.getElementById("code") as HTMLInputElement).value).toBe("");
  });
});
