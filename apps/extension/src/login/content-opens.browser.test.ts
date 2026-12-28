// A recipe's start page that shows no field, only controls, is reported so the control that
// opens its form may be pressed, as JetBrains Account's sign-in page (ADR 0031 amendment of
// 2026-12-25).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLoginContent } from "./content";
import type { LoginReadiness } from "./wire";

const { sent, answer, listeners } = vi.hoisted(() => ({
  listeners: new Set<(...args: unknown[]) => unknown>(),
  sent: [] as Record<string, unknown>[],
  answer: { starts: [] as LoginReadiness[] },
}));
const start: LoginReadiness = {
  path: "/login",
  require: "writable",
  targets: [{ by: "id", value: "email" }],
};
vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      id: "synthetic-extension",
      onMessage: {
        addListener: (listener: (...args: unknown[]) => unknown) => listeners.add(listener),
        removeListener: (listener: (...args: unknown[]) => unknown) => listeners.delete(listener),
      },
    },
  },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    return { ok: false, reason: "form-not-ready", starts: answer.starts };
  },
}));

const path = location.pathname;
let uninstall: (() => void) | undefined;
beforeEach(() => {
  sent.length = 0;
  answer.starts = [start];
  vi.useFakeTimers();
  history.replaceState(null, "", "/login");
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
  history.replaceState(null, "", path);
});

const reports = () =>
  sent.flatMap((message) => {
    const shown = message["shown"] as Record<string, unknown> | undefined;
    return shown?.["opens"] ? [shown] : [];
  });
const buttons = `<main><h1>Sign in</h1>
  <button type="button">Continue with Google</button>
  <button type="button">Continue with email</button></main>`;
function show(html: string) {
  document.body.innerHTML = html;
  uninstall = installLoginContent();
}

describe("a start page that shows only controls", () => {
  it("is reported once, after its DOM was quiet for a second", async () => {
    show(buttons);
    await vi.advanceTimersByTimeAsync(700);
    // The page still renders: the wait starts again.
    document.querySelector("main")!.insertAdjacentHTML("beforeend", "<p>More options</p>");
    await vi.advanceTimersByTimeAsync(700);
    expect(reports()).toEqual([]);
    await vi.advanceTimersByTimeAsync(700);
    expect(reports()).toEqual([{ path: "/login", opens: {} }]);
    document.querySelector("main")!.insertAdjacentHTML("beforeend", "<p>Help</p>");
    await vi.advanceTimersByTimeAsync(5000);
    expect(reports()).toHaveLength(1);
  });

  it("tells of a passkey sign-in among them", async () => {
    show(`${buttons}<button type="button">Sign in with a passkey</button>`);
    await vi.advanceTimersByTimeAsync(3000);
    expect(reports()).toEqual([{ path: "/login", opens: { passkey: true } }]);
  });

  it.each([
    ["its form shows", '<input id="email" type="email">'],
    ["a field to type in shows", '<textarea aria-label="Comment"></textarea>'],
    ["another sign-in form shows", '<input type="password">'],
    ["it lists accounts", "<button>taro@example.com</button><button>hanako@example.com</button>"],
  ])("is not reported while %s", async (_name, field) => {
    show(buttons + field);
    await vi.advanceTimersByTimeAsync(5000);
    expect(reports()).toEqual([]);
  });

  it("is not reported without a control that could be pressed", async () => {
    show('<main><h1>Loading</h1><form><button type="submit">Search</button></form></main>');
    await vi.advanceTimersByTimeAsync(5000);
    expect(reports()).toEqual([]);
  });

  it("is not reported where no recipe's first step is stored", async () => {
    answer.starts = [{ ...start, path: "/elsewhere" }];
    show(buttons);
    await vi.advanceTimersByTimeAsync(5000);
    expect(reports()).toEqual([]);
  });

  it("is not reported on the path of a sign-in form submitted in this document", async () => {
    show('<form><input type="password"></form>');
    document.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    document.body.innerHTML = buttons;
    await vi.advanceTimersByTimeAsync(5000);
    expect(reports()).toEqual([]);
  });

  // A login that ended back at its start after a robot check (ADR 0029, 2026-12-28).
  it.each([
    ["not when it only announces again", {}, 0],
    ["once its login starts over", { startOver: true }, 1],
  ])("is reported there after that form: %s", async (_name, flags, times) => {
    show('<form><input type="password"></form>');
    document.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    document.body.innerHTML = buttons;
    await vi.advanceTimersByTimeAsync(5000);
    for (const listener of listeners)
      listener(
        { version: 1, type: "login.reconnect", fresh: true, ...flags },
        { id: "synthetic-extension" },
        () => undefined,
      );
    await vi.advanceTimersByTimeAsync(5000);
    expect(reports()).toHaveLength(times);
  });
});
