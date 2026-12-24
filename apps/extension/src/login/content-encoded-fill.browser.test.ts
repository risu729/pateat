import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { recordFillEdits } from "../page/fill-edits";
import { installLoginContent } from "./content";

// A page that replaces each character of its password inputs by another as they are left
// (ADR 0010 amendment of 2026-12-24, #1325), as a login's steps fill it and press its
// button. Synthetic page and values.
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
    if (message["type"] === "login.characters")
      return { ok: true, characters: (message["positions"] as number[]).map(String) };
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

const id = (value: string) => ({ by: "id" as const, value });
const input = (name: string) => document.getElementById(name) as HTMLInputElement;
const encoded = (value: string) =>
  [...value].map((character) => String.fromCodePoint(character.codePointAt(0)! + 1)).join("");

/** Shows `html`, whose inputs marked `data-encode` the page encodes once as they are left. */
async function install(html: string) {
  document.body.innerHTML = html;
  for (const field of document.querySelectorAll<HTMLInputElement>("[data-encode]")) {
    let done = false;
    field.addEventListener("focusout", () => {
      if (!done && field.value !== "") field.value = encoded(field.value);
      done = field.value !== "";
    });
    field.addEventListener("keydown", () => {
      if (done) field.value = "";
      done = false;
    });
  }
  // A removed content script's listener and token answer nothing more.
  uninstall?.();
  sent.length = 0;
  listeners.length = 0;
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(200);
}

let operations = 0;
async function execute(
  step: Record<string, unknown>,
  values: Record<string, unknown>[] = [],
  { operation = {}, command = {} } = {},
) {
  operations += 1;
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const answer: { value?: unknown } = {};
  const message = {
    version: 1,
    type: "login.execute",
    token,
    operation: {
      version: 1,
      attemptId: "attempt-encoded",
      operationId: `operation-${operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-encoded" },
      stepIndex: 0,
      step: { path: observedPath(location.pathname), ...step },
      ...operation,
    },
    values,
    ...command,
  };
  for (const listener of listeners)
    listener(message, { id: "synthetic-extension" }, (value) => {
      answer.value = value;
    });
  for (let tick = 0; tick < 100 && answer.value === undefined; tick += 1)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(100);
  return answer.value;
}
/** Fills `[input ID, value, secret]` entries in one step. */
const fill = (
  entries: readonly (readonly [string, string, string?])[],
  options?: Parameters<typeof execute>[2],
) =>
  execute(
    {
      kind: "fill",
      effect: "prepare",
      fields: entries.map(([name]) => ({ slot: name, target: id(name) })),
    },
    entries.map(([name, value, secret]) => ({ slot: name, value, ...(secret ? { secret } : {}) })),
    options,
  );
const refused = { ok: false, reason: "fill-rejected", detail: "typed-refused" };

describe("a login's fill of a page that encodes its password inputs as they are left", () => {
  const page = `<form><input id="username" type="text">
    <input id="pin" type="password" maxlength="6" data-encode>
    <input id="password" type="password" maxlength="12" data-encode>
    <button id="login" type="button">Log on</button></form>`;
  const entries = [
    ["username", "12345678"],
    ["pin", "123456", "hidden"],
    ["password", "abcdefghij", "password"],
  ] as const;

  it("takes the encoded password and Hidden value, and presses the button", async () => {
    await install(page);
    let sentValues: string[] = [];
    document.getElementById("login")!.addEventListener("click", () => {
      sentValues = [input("pin").value, input("password").value];
    });
    expect(await fill(entries)).toMatchObject({ ok: true });
    expect(await execute({ kind: "click", target: id("login"), purpose: "submit" })).toMatchObject({
      ok: true,
    });
    expect(input("username").value).toBe("12345678");
    expect(sentValues).toEqual(["234567", "bcdefghijk"]);
  });

  it("encodes values the browser restored, and values filled again, once each", async () => {
    await install(page);
    input("pin").value = "123456";
    input("password").value = "abcdefghij";
    for (let round = 0; round < 2; round += 1) {
      // eslint-disable-next-line no-await-in-loop
      expect(await fill(entries)).toMatchObject({ ok: true });
      expect([input("pin").value, input("password").value]).toEqual(["234567", "bcdefghijk"]);
    }
  });

  it.each([
    ["takes it in a sign-in fill", "attempt-fill", { ok: true }],
    ["refuses it on a confirmation page", "confirm:attempt-encoded", refused],
  ])("%s", async (_name, attemptId, answer) => {
    await install(page);
    // Browser Mode has already loaded; the recorder starts as if the page still did.
    const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const stop = recordFillEdits(document, window);
    loading.mockRestore();
    expect(
      await fill([["password", "abcdefghij", "password"]], {
        operation: { attemptId, signInFill: true },
      }),
    ).toMatchObject(answer);
    expect(input("password").value).toBe("bcdefghijk");
    stop();
    delete (window as unknown as Record<symbol, unknown>)[Symbol.for("pateat.fillEdits")];
  });

  it("refuses the same rewrite of a username, and of a password in a text input", async () => {
    await install(`<form><input id="username" type="password" data-encode></form>`);
    expect(await fill([["username", "12345678"]])).toMatchObject(refused);
    await install(
      `<form><input id="password" type="text" autocomplete="current-password" data-encode></form>`,
    );
    expect(await fill([["password", "abcdefghij", "password"]])).toMatchObject(refused);
  });

  it("refuses the same rewrite of a code, whole or one digit per input", async () => {
    const code = { command: { code: { submit: id("login") } } };
    await install(`<form><input id="totp" type="password" autocomplete="one-time-code" data-encode>
      <button id="login" type="button">Verify</button></form>`);
    expect(await fill([["totp", "123456", "otp"]], code)).toMatchObject(refused);
    await install(
      `<form>${Array.from(
        { length: 6 },
        (_, at) =>
          `<input id="d${at}" type="password" inputmode="numeric" maxlength="1" data-encode>`,
      ).join("")}<button id="login" type="button">Verify</button></form>`,
    );
    expect(await fill([["d0", "123456", "otp"]], code)).toMatchObject(refused);
    expect(input("d1").value).toBe("");
  });

  it("refuses the same rewrite of a password's chosen characters", async () => {
    await install(`<form><p>Please enter the indicated characters from your password</p>
      <div style="display:flex">${["2nd", "5th", "9th"]
        .map(
          (heading, at) =>
            `<div><div>${heading}</div><input type="password" id="pw${at + 1}" name="pw${at + 1}" maxlength="1" data-encode></div>`,
        )
        .join("")}</div></form>`);
    expect(
      await execute(
        {
          kind: "fill",
          effect: "prepare",
          fields: [{ slot: "password", target: id("pw1"), characters: 3 }],
        },
        [{ slot: "password", value: "", secret: "password" }],
      ),
    ).toMatchObject(refused);
    expect(input("pw2").value).toBe("");
  });

  it("refuses it when the page changes the value before the input is left", async () => {
    await install(`<form><input id="password" type="password"></form>`);
    input("password").addEventListener("change", () => (input("password").value = "bcdefghijk"));
    expect(await fill([["password", "abcdefghij", "password"]])).toMatchObject(refused);
  });
});
