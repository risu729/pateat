import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";

// A mailed one-time password that is chosen on the page (ADR 0092 amendment of 2026-12-31), as
// the document sees it: it names the choices once the worker asks, and clicks those the worker
// names and nothing else. Synthetic pages and words only.
type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, answer } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  answer: { choices: true as true | undefined },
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
    return message["type"] === "login.document.ready"
      ? { ok: false, reason: "logged-in", ...(answer.choices ? { choices: true } : {}) }
      : undefined;
  },
}));

const names = ["Kite", "Lamp", "Boat", "Drum", "One"];
const html = `<h1>One-time password</h1><form>
  <p>Select what the one-time password in our email names.</p>
  <div>${names.map((name) => `<label><input type="checkbox">${name}</label>`).join("")}</div>
  <button>Verify</button></form>`;
let uninstall: (() => void) | undefined;
let clicks: string[] = [];
let listening: AbortController;
beforeEach(() => {
  clicks = [];
  listening = new AbortController();
  document.addEventListener(
    "click",
    ({ target }) => clicks.push((target as Element).closest("label")?.textContent ?? "other"),
    { capture: true, signal: listening.signal },
  );
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  listening.abort();
  listeners.length = 0;
  sent.length = 0;
  answer.choices = true;
  document.body.innerHTML = "";
});

const path = () => observedPath(location.pathname);
const said = () =>
  sent
    .filter(({ type }) => type === "login.document.choice-code")
    .map(({ names: shown }) => shown ?? "gone");
async function install() {
  uninstall = installLoginContent({ top: true });
  await vi.waitFor(() =>
    expect(sent.some(({ type }) => type === "login.document.ready")).toBe(true),
  );
}
const token = () => sent.find(({ token: own }) => own)!["token"];
const choose = (chosen: number[], shown = names) =>
  new Promise((resolve) => {
    const message = {
      version: 1,
      type: "login.choice-code.choose",
      token: token(),
      path: path(),
      names: shown,
      chosen,
    };
    for (const listener of listeners) listener(message, { id: "synthetic-extension" }, resolve);
  });
async function looked() {
  for (let frame = 0; frame < 20; frame++)
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => requestAnimationFrame(resolve));
}
const boxes = () => [...document.querySelectorAll<HTMLInputElement>("input")];

describe("choices of a mailed password in a document", () => {
  it("are named once, also when they show later, and chosen without a press", async () => {
    await install();
    await looked();
    expect(said()).toEqual([]);
    document.body.innerHTML = html;
    await vi.waitFor(() => expect(said()).toEqual([names]));
    expect(await choose([1, 4])).toEqual({ ok: true });
    expect(clicks).toEqual(["Lamp", "One"]);
    expect(boxes().map(({ checked }) => checked)).toEqual([false, true, false, false, true]);
    await looked();
    // Cleared by the person afterwards, they are theirs.
    for (const box of boxes()) box.checked = false;
    document.body.append("changed");
    await looked();
    expect(said()).toEqual([names]);
  });

  it("are said to be gone once the person chooses, and not chosen then", async () => {
    document.body.innerHTML = html;
    await install();
    await vi.waitFor(() => expect(said()).toEqual([names]));
    boxes()[2]!.checked = true;
    document.body.append("changed");
    await vi.waitFor(() => expect(said()).toEqual([names, "gone"]));
    expect(await choose([1])).toEqual({ ok: false });
    expect(clicks).toEqual([]);
  });

  it("are not looked for unless the worker asks, nor named where money may move", async () => {
    answer.choices = undefined;
    document.body.innerHTML = html;
    await install();
    await looked();
    expect(said()).toEqual([]);
    uninstall?.();
    sent.length = 0;
    answer.choices = true;
    document.body.innerHTML = html.replace("<h1>One-time password", "<h1>Transfer");
    await install();
    await looked();
    expect(said()).toEqual([]);
  });
});
