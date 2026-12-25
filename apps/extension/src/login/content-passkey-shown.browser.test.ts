// A recipe's start page that shows only a passkey sign-in is reported for the recipe's
// repair, also with the account already set in a read-only field, as JAL's passkey page
// after JAL Pay's number (ADR 0049 amendment of 2026-12-25).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLoginContent } from "./content";
import { LOGIN_STEP_WAIT_MS } from "./wire";

const { sent } = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[] }));
const number = { by: "id" as const, value: "member" };
const start = { path: "/ui/signin", require: "writable", targets: [number] };
vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      id: "synthetic-extension",
      onMessage: { addListener: () => undefined, removeListener: () => undefined },
    },
  },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    return { ok: false, reason: "form-not-ready", starts: [start] };
  },
}));

const path = location.pathname;
let uninstall: (() => void) | undefined;
beforeEach(() => {
  sent.length = 0;
  vi.useFakeTimers();
  history.replaceState(null, "", "/ui/signin");
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
  history.replaceState(null, "", path);
});

// The report that only controls show (`opens`) is `content-opens.browser.test.ts`'s.
const reports = () =>
  sent.flatMap((message) => {
    const shown = message["shown"] as Record<string, unknown> | undefined;
    return shown && !shown["opens"] ? [shown] : [];
  });
const page = (
  attributes = 'value="000000000" readonly',
  heading = "パスキーで会員ログイン",
) => `<main><h1>${heading}</h1><form>
  <input id="member" type="text" autocomplete="username" ${attributes}>
  <button type="button">ログイン</button></form>
  <button type="button">パスワードでログイン</button></main>`;
async function show(html: string) {
  document.body.innerHTML = html;
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS + 1000);
}

describe("a start page that shows only a passkey sign-in", () => {
  it("is reported with the read-only account field as missed", async () => {
    await show(page());
    expect(reports()).toEqual([
      {
        path: "/ui/signin",
        miss: expect.objectContaining({ missing: [number] }),
        passkey: true,
      },
    ]);
    expect(JSON.stringify(sent)).not.toContain("000000000");
  });

  it("is not reported without a heading or button that names a passkey", async () => {
    await show(page(undefined, "会員ログイン"));
    expect(reports()).toEqual([]);
  });

  it("still reports a form that takes its place in the same document", async () => {
    await show(page());
    document.body.innerHTML = `<main><h1>ログイン</h1><form>
      <input type="password" autocomplete="current-password">
      <button type="submit">ログイン</button></form></main>`;
    await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS + 1000);
    expect(reports()).toHaveLength(2);
    expect(reports()[1]).not.toHaveProperty("passkey");
  });

  it("is reported for a passkey button that is an input", async () => {
    await show('<main><input type="button" value="Sign in with a passkey"></main>');
    expect(reports()).toMatchObject([{ passkey: true }]);
  });

  it("is not reported beside a field to type in, where no login starts at the button", async () => {
    await show(`${page()}<textarea aria-label="Comment"></textarea>`);
    expect(reports()).toEqual([]);
  });

  it("is not reported on the path of a sign-in form submitted in this document", async () => {
    document.body.innerHTML = '<form><input type="password"></form>';
    uninstall = installLoginContent();
    document.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    document.body.innerHTML = page();
    await vi.advanceTimersByTimeAsync(2 * LOGIN_STEP_WAIT_MS + 1000);
    expect(reports()).toEqual([]);
  });

  it("gives a form that replaces it during the wait its own wait from then", async () => {
    document.body.innerHTML = page();
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS - 3000);
    document.body.innerHTML = `<main><form><input type="password">
      <button type="submit">ログイン</button></form></main>`;
    await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS - 1000);
    expect(reports()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(reports()).toHaveLength(1);
    expect(reports()[0]).not.toHaveProperty("passkey");
  });
});
