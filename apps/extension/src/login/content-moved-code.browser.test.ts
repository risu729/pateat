import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handlerSteps, type LoginStep } from "@pateat/contracts";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";
import { MOVED_CODE_ATTEMPT_PREFIX } from "./sign-in-fill-page";

// The authenticator app's code on a page of another origin of a login's site (ADR 0022
// amendment of 2026-12-25), in the shape of Docker's (#2423): a plain text input named `code`
// and a button that stays disabled while it is empty. Synthetic pages and values only.
type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, worker } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  worker: { allows: true },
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
    if (message["type"] === "login.operation.authorize") return worker.allows;
    return { ok: false, reason: "stale-document" };
  },
}));

let uninstall: (() => void) | undefined;
let pressed: string[] = [];
const start = location.pathname;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  worker.allows = true;
  pressed = [];
  vi.useFakeTimers();
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
  history.replaceState(null, "", start);
});

const verify = { by: "text" as const, value: "Verify" };
const field = { by: "name" as const, value: "code" };
const username = "holder@mail.example";
const words = "Enter the authentication code to sign in.";
const input = () => document.querySelector<HTMLInputElement>("input[name=code]")!;
const button = () => document.querySelector<HTMLButtonElement>("button[type=submit]")!;

const advert = `<div><p>LIMITED TIME Get $30 of inference/month + $250 in compute. All for $20/mo.
  <a href="#offer">Learn more</a></p></div>`;

/**
 * The page, with `text` above the field, `beside` in its form and `above` over everything; it
 * counts each press.
 */
async function show({ text = words, beside = "", header = "", above = "" } = {}) {
  document.body.innerHTML = `${above}<header>${header}</header><main>
    <h1>Two-Factor Authentication</h1><p>${text}</p>
    <form><label for="field">Authentication Code</label>
      <input type="text" name="code" id="field">${beside}
      <button type="submit" disabled>Verify</button></form>
    <a href="#recovery">I've lost my authentication device</a>
    <button type="button">Try another way to sign in</button></main>`;
  input().addEventListener("input", () => (button().disabled = input().value === ""));
  document.querySelector("form")!.addEventListener("submit", (event) => {
    event.preventDefault();
    pressed.push(input().value);
  });
  uninstall?.();
  listeners.length = 0;
  sent.length = 0;
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(200);
}

/** Sends `message` to the content script; its answer is in `value` once it came. */
function tell(message: Record<string, unknown>) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const answer: { value?: unknown } = {};
  for (const listener of listeners)
    listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, (value) => {
      answer.value = value;
    });
  return answer;
}
async function ask(message: Record<string, unknown>) {
  const answer = tell(message);
  for (let tick = 0; tick < 100 && answer.value === undefined; tick += 1)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(100);
  return answer.value;
}
const path = () => observedPath(location.pathname)!;
const steps = () => handlerSteps({ kind: "totp", path: path(), field, target: verify });
let operations = 0;
const run = (step: LoginStep, extra: Record<string, unknown>) =>
  ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: `${MOVED_CODE_ATTEMPT_PREFIX}attempt`,
      operationId: `operation-${++operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-code" },
      stepIndex: 0,
      step,
    },
    account: { username },
    codeStart: "moved-totp",
    ...extra,
  });
const fill = () =>
  run(steps()[0]!, {
    values: [{ slot: "totp", value: "012345", secret: "otp" }],
    code: { submit: verify },
  });
const press = () => run(steps()[1]!, { values: [], codeSubmit: true });

describe("the code of a page that holds a login of another origin", () => {
  it("tells whether it has the input and button a recipe holds, also a disabled one", async () => {
    await show();
    const shows = (targets: object[]) =>
      ask({ type: "login.observe", path: path(), targets, require: targets.map(() => "shown") });
    expect(await shows([field, verify])).toMatchObject({ targets: ["unique", "unique"] });
    input().name = "otp";
    button().textContent = "Continue";
    expect(await shows([field, verify])).toMatchObject({ targets: ["missing", "missing"] });
  });

  it("types the code, waits for the button it enables and presses it", async () => {
    await show();
    expect(button().disabled).toBe(true);
    expect(await fill()).toMatchObject({ ok: true });
    expect(input().value).toBe("012345");
    expect(pressed).toEqual([]);
    expect(
      await ask({
        type: "login.await",
        readiness: { path: path(), require: "clickable", targets: [verify] },
        timeoutMs: 10_000,
      }),
    ).toMatchObject({ ok: true });
    expect(await press()).toMatchObject({ ok: true });
    expect(pressed).toEqual(["012345"]);
  });

  it.each([
    ["over the page", { above: advert }, ""],
    ["first in its main part", {}, advert],
  ])("types and sends the code beside an advert's prices %s (#2423)", async (_, page, first) => {
    await show(page);
    document.querySelector("main")!.insertAdjacentHTML("afterbegin", first);
    expect(await fill()).toMatchObject({ ok: true });
    expect(input().value).toBe("012345");
    expect(await press()).toMatchObject({ ok: true });
    expect(pressed).toEqual(["012345"]);
  });

  it.each([
    ["code-sent", { text: "Enter the code we sent to your email address." }],
    ["code-page", { text: "Enter the authentication code to approve the transfer of $1,200." }],
    ["code-page", { beside: '<input type="text" name="device" aria-label="Device name">' }],
    ["code-page", { beside: "<p>$1,200 to Example Ltd</p>" }],
    ["code-page", { beside: '<input readonly value="¥5,000">' }],
  ])("types nothing (%s) on a page that asks for something else", async (detail, page) => {
    await show(page);
    expect(await fill()).toMatchObject({ ok: false, detail, mutation: "none" });
    expect(input().value).toBe("");
  });

  it.each(["Approve $1,200 to Example Ltd", "¥12,000 to Example Shop"])(
    "types nothing below a heading with an amount: %s",
    async (heading) => {
      await show({ above: advert });
      document.querySelector("h1, h2")!.textContent = heading;
      expect(await fill()).toMatchObject({ ok: false, detail: "code-page", mutation: "none" });
      expect(input().value).toBe("");
    },
  );

  it("types nothing over what the person typed", async () => {
    await show();
    input().value = "9";
    expect(await fill()).toMatchObject({ ok: false, detail: "code-typed", mutation: "none" });
    expect(input().value).toBe("9");
  });

  it("types nothing where the page shows another account", async () => {
    await show({ header: "Signed in as other@mail.example" });
    expect(await fill()).toMatchObject({ ok: false, reason: "wrong-account", mutation: "none" });
    expect(input().value).toBe("");
  });

  it("types nothing the worker does not allow", async () => {
    await show();
    worker.allows = false;
    expect(await fill()).toMatchObject({ ok: false, detail: "not-authorized", mutation: "none" });
    expect(input().value).toBe("");
  });

  it.each<[string, () => void, Record<string, unknown>]>([
    [
      "now approves a payment",
      () => (document.querySelector("p")!.textContent = "Enter the code to approve $1,200."),
      { detail: "code-page" },
    ],
    [
      "now says the code was sent",
      () => (document.querySelector("p")!.textContent = "Enter the code we sent to your email."),
      { detail: "code-sent" },
    ],
    [
      "now shows another account",
      () => (document.querySelector("header")!.textContent = "Signed in as other@mail.example"),
      { reason: "wrong-account" },
    ],
    [
      "now shows an amount in the code's form",
      () => document.querySelector("label")!.insertAdjacentHTML("afterend", "<p>$1,200</p>"),
      { detail: "code-page" },
    ],
  ])("does not press on a page that %s", async (_, change, refusal) => {
    await show();
    expect(await fill()).toMatchObject({ ok: true });
    change();
    expect(await press()).toMatchObject({ ok: false, ...refusal });
    expect(pressed).toEqual([]);
  });
});

describe("whether the code's form went away in place", () => {
  const gone = (timeoutMs = 5_000) => tell({ type: "login.code.gone", path: at, field, timeoutMs });
  let at = "";
  beforeEach(async () => {
    await show();
    at = path();
  });

  it("answers at the page's change, with whether its path changed too", async () => {
    const answer = gone();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(answer.value).toBeUndefined();
    history.replaceState(null, "", "/home");
    document.querySelector("main")!.innerHTML = "<h1>Home</h1>";
    await vi.advanceTimersByTimeAsync(500);
    expect(answer.value).toEqual({ ok: true, moved: true });
  });

  it("answers for a page that stays on the path", async () => {
    document.querySelector("form")!.remove();
    const answer = gone();
    await vi.advanceTimersByTimeAsync(500);
    expect(answer.value).toEqual({ ok: true, moved: false });
  });

  it("does not take a disabled or emptied input for one that went away", async () => {
    input().disabled = true;
    const answer = gone();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(answer.value).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(answer.value).toEqual({ ok: false });
  });
});
