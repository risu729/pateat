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
const passwordStep = () => ({
  kind: "fill",
  effect: "prepare",
  path: path(),
  fields: [{ slot: "password", target: id("pw") }],
});
function fill(value: string, more: Record<string, unknown> = {}, step: object = passwordStep()) {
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
      step,
    },
    values: [{ slot: "password", value, secret: "password" }],
    ...more,
  });
}

// A page that keeps every key of the keyboard out of its input and takes the value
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
  writes = (key) => key,
}: {
  cancels?: () => boolean;
  shows?: boolean;
  type?: string;
  shown?: string;
  /** What a key puts into the input. */
  writes?: (key: string) => string;
} = {}) {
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
    if (control.className === "key") input.value += writes(control.value);
    else if (kinds[control.value]) draw(control.value);
  });
  return { input, pressed };
}
const told = () => sent.filter((message) => message["type"] === "login.keypad.press").length;
const refused = { ok: false, reason: "fill-rejected", detail: "typed-refused" };

describe("an input whose page cancels every key (ADR 0067)", () => {
  it("takes the value from the keys the page shows for it", async () => {
    const { input, pressed } = await bank();
    expect(await answer(fill("aB3x"))).toMatchObject({ ok: true });
    expect(input.value).toBe("aB3x");
    expect(told()).toBe(1);
    expect(pressed).not.toContain("全てクリア");
    expect(document.querySelector<HTMLInputElement>("#check")!.checked).toBe(true);
  });

  it("presses nothing on a page that shows no keypad", async () => {
    const { input, pressed } = await bank({ shows: false });
    expect(await answer(fill("aB3x"))).toMatchObject(refused);
    expect([input.value, pressed, told()]).toEqual(["", [], 0]);
  });

  // Whatever the input shows and whatever goes into it.
  it.each([
    ["password", "username", undefined],
    ["text", "username", undefined],
    ["tel", "username", undefined],
    ["password", "password", "hidden"],
  ])("takes a value in a %s input from the keys, the %s here", async (type, slot, secret) => {
    const { input } = await bank({ type });
    const step = { ...passwordStep(), fields: [{ slot, target: id("pw") }] };
    const values = [{ slot, value: "aB3x", ...(secret ? { secret } : {}) }];
    expect(await answer(fill("", { values }, step))).toMatchObject({ ok: true });
    expect([input.value, told()]).toEqual(["aB3x", 1]);
  });

  it.each([
    ["shows each character as a mask", (key: string) => key.replace(/./u, "●"), true],
    ["writes capitals", (key: string) => key.toUpperCase(), true],
    ["writes another character", () => "9", false],
  ])("on a page that %s", async (_, writes, ok) => {
    const { input } = await bank({ type: "text", writes });
    const step = { ...passwordStep(), fields: [{ slot: "username", target: id("pw") }] };
    const values = [{ slot: "username", value: "aB3x" }];
    expect(await answer(fill("", { values }, step))).toMatchObject({ ok });
    expect(input.value).toBe(ok ? [..."aB3x"].map(writes).join("") : "9");
  });

  // The page may submit at its last key, before the click that would compare the account.
  const waits = { account: { username: "me@example.com" }, accountAtPress: true };
  it("compares the account before the first key when the click was to do so", async () => {
    const { input, pressed } = await bank();
    const reply = fill("aB3x", waits);
    // The page shows its remembered account a little after its field.
    await vi.advanceTimersByTimeAsync(300);
    expect([input.value, pressed]).toEqual(["", []]);
    document.querySelector("p")!.textContent = "other@example.com";
    expect(await answer(reply)).toMatchObject({ reason: "wrong-account", mutation: "none" });
    expect([input.value, pressed, told()]).toEqual(["", [], 0]);
  });

  it("presses the keys on a settled page that shows no account", async () => {
    const { input } = await bank();
    expect(await answer(fill("aB3x", waits))).toMatchObject({ ok: true });
    expect([input.value, told()]).toEqual(["aB3x", 1]);
  });

  it("presses the keys once the page showed the login's account", async () => {
    const { input } = await bank({ shown: "me@example.com" });
    expect(await answer(fill("aB3x", waits))).toMatchObject({ ok: true });
    expect([input.value, told()]).toEqual(["aB3x", 1]);
  });

  it("presses nothing when the page kept only some keys out", async () => {
    let keys = 0;
    const { input, pressed } = await bank({ cancels: () => ++keys > 1 });
    expect(await answer(fill("aB3x"))).toMatchObject(refused);
    expect([input.value, pressed, told()]).toEqual(["a", [], 0]);
  });

  it("types as usual on a page that takes the keyboard", async () => {
    const { input, pressed } = await bank({ cancels: () => false });
    expect(await answer(fill("aB3x"))).toMatchObject({ ok: true });
    expect([input.value, pressed, told()]).toEqual(["aB3x", [], 0]);
  });

  it("leaves the field empty when a character has no key", async () => {
    const { input } = await bank();
    expect(await answer(fill("aB_x"))).toMatchObject({
      ok: false,
      reason: "fill-rejected",
      detail: "keypad-key-missing",
    });
    expect([input.value, told()]).toEqual(["", 0]);
  });

  it.each([
    ["card-code", "123"],
    ["pin", "0194"],
  ])("takes a %s a login's page asks for from the keys (issue 1467)", async (secret, value) => {
    const { input } = await bank();
    const step = {
      kind: "fill",
      effect: "prepare",
      path: path(),
      fields: [{ slot: "detail", target: id("pw") }],
    };
    const more = { values: [{ slot: "detail", value, secret }], choose: true, ...waits };
    expect(await answer(fill(value, more, step))).toMatchObject({ ok: true });
    expect([input.value, told()]).toEqual([value, 1]);
  });
});
