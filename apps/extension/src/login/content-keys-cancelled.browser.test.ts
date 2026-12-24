import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";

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
  vi.clearAllTimers();
  vi.useRealTimers();
  document.body.innerHTML = "";
});
const id = (value: string) => ({ by: "id" as const, value });
const path = () => observedPath(location.pathname);
async function install(html: string) {
  document.body.innerHTML = html;
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(200);
}
function send(message: Record<string, unknown>) {
  const reply: { value?: unknown } = {};
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  for (const listener of listeners)
    listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, (value) => {
      reply.value = value;
    });
  return reply;
}
async function answer(reply: { value?: unknown }) {
  for (let tick = 0; tick < 120 && reply.value === undefined; tick += 1)
    // oxlint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(50);
  expect(reply.value).toBeDefined();
  return reply.value;
}
function fill(value: string, more: Record<string, unknown> = {}) {
  return send({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "synthetic-attempt",
      operationId: crypto.randomUUID(),
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "synthetic-document" },
      stepIndex: 0,
      step: {
        kind: "fill",
        effect: "prepare",
        path: path(),
        fields: [{ slot: "password", target: id("pw") }],
      },
    },
    values: [{ slot: "password", value, secret: "password" }],
    ...more,
  });
}

// A page that keeps every key of the keyboard out of its password input and takes the value
// from the keys it draws, as 京都銀行's login page does while its checkbox for the software
// keyboard is on (issue #2257, ADR 0067 amendment of 2026-12-24). Synthetic values only.
const kinds: Record<string, string> = {
  大文字: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  小文字: "abcdefghijklmnopqrstuvwxyz",
  数字: "7201935648",
};
async function bank({
  cancels = () => true,
  shows = true,
  type = "password",
  shown = "",
}: { cancels?: () => boolean; shows?: boolean; type?: string; shown?: string } = {}) {
  await install(`<form><p>${shown}</p><label for="pw">ログインパスワード</label>
    <input type="checkbox" id="check" checked><input id="pw" type="${type}" maxlength="12">
    <div id="outer" style="display:none"><ul>${Object.keys(kinds)
      .map((kind) => `<li><input type="button" value="${kind}"></li>`)
      .join("")}</ul><div id="keys"></div><input type="button" value="全てクリア"></div>
    <button id="go">ログイン</button></form>`);
  const input = document.querySelector<HTMLInputElement>("#pw")!;
  const outer = document.querySelector<HTMLElement>("#outer")!;
  const pressed: string[] = [];
  const draw = (kind: string) => {
    document.querySelector("#keys")!.innerHTML = [...kinds[kind]!]
      .map((key) => `<input type="button" class="key" value="${key}">`)
      .join("");
  };
  input.addEventListener("focus", () => {
    if (!shows) return;
    if (outer.style.display) draw("数字");
    outer.style.display = "";
  });
  input.addEventListener("keydown", (event) => {
    if (cancels()) event.preventDefault();
  });
  outer.addEventListener("click", (event) => {
    const control = event.target as HTMLInputElement;
    if (control.type !== "button") return;
    pressed.push(control.value);
    if (control.className === "key") input.value += control.value;
    else if (kinds[control.value]) draw(control.value);
  });
  return { input, pressed };
}
const pressKeys = { pressKeys: true };
const told = () => sent.filter((message) => message["type"] === "login.keypad.press").length;
const refused = { ok: false, reason: "fill-rejected", detail: "typed-refused" };

describe("a password input whose page cancels every key (ADR 0067)", () => {
  it("takes the value from the keys the page shows for it", async () => {
    const { input, pressed } = await bank();
    expect(await answer(fill("aB3x", pressKeys))).toMatchObject({ ok: true });
    expect(input.value).toBe("aB3x");
    expect(told()).toBe(1);
    expect(pressed).not.toContain("全てクリア");
    expect(document.querySelector<HTMLInputElement>("#check")!.checked).toBe(true);
  });

  it("presses nothing for a login that may not", async () => {
    const { input, pressed } = await bank();
    expect(await answer(fill("aB3x"))).toMatchObject(refused);
    expect([input.value, pressed, told()]).toEqual(["", [], 0]);
  });

  it.each([
    ["shows no keypad", { shows: false }],
    ["asks in an input that shows what is typed", { type: "text" }],
  ])("presses nothing on a page that %s", async (_, options) => {
    const { input, pressed } = await bank(options);
    expect(await answer(fill("aB3x", pressKeys))).toMatchObject({ ok: false });
    expect([input.value, pressed, told()]).toEqual(["", [], 0]);
  });

  it("presses nothing while the account is still to be compared at the click", async () => {
    const { input, pressed } = await bank();
    const waits = { account: { username: "me@example.com" }, accountAtPress: true };
    expect(await answer(fill("aB3x", { ...pressKeys, ...waits }))).toMatchObject(refused);
    expect([input.value, pressed, told()]).toEqual(["", [], 0]);
  });

  it("presses the keys once the page showed the login's account", async () => {
    const { input } = await bank({ shown: "me@example.com" });
    const waits = { account: { username: "me@example.com" }, accountAtPress: true };
    expect(await answer(fill("aB3x", { ...pressKeys, ...waits }))).toMatchObject({ ok: true });
    expect([input.value, told()]).toEqual(["aB3x", 1]);
  });

  it("presses nothing when the page kept only some keys out", async () => {
    let keys = 0;
    const { input, pressed } = await bank({ cancels: () => ++keys > 1 });
    expect(await answer(fill("aB3x", pressKeys))).toMatchObject(refused);
    expect([input.value, pressed, told()]).toEqual(["a", [], 0]);
  });

  it("types as usual on a page that takes the keyboard", async () => {
    const { input, pressed } = await bank({ cancels: () => false });
    expect(await answer(fill("aB3x", pressKeys))).toMatchObject({ ok: true });
    expect([input.value, pressed, told()]).toEqual(["aB3x", [], 0]);
  });

  it("leaves the field empty when a character has no key", async () => {
    const { input } = await bank();
    expect(await answer(fill("aB_x", pressKeys))).toMatchObject({
      ok: false,
      reason: "fill-rejected",
      detail: "keypad-key-missing",
    });
    expect([input.value, told()]).toEqual(["", 0]);
  });
});
