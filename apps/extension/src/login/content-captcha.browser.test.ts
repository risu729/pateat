import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";

// A click whose button the page keeps disabled beside a CAPTCHA the person has not solved
// (ADR 0029, S4, amendment of 2026-12-19), as Zenn's 確認コードを送信 beside Cloudflare
// Turnstile on 2026-12-19: the click is left to the person, as one under a CAPTCHA is,
// instead of failing as a missing target. Synthetic page; the CAPTCHA frame loads nothing.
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
        removeListener: (listener: Listener) => {
          const index = listeners.indexOf(listener);
          if (index >= 0) listeners.splice(index, 1);
        },
      },
    },
  },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    if (message["type"] === "login.operation.authorize") return true;
    return { ok: false, reason: "stale-document" };
  },
}));
let uninstall: (() => void) | undefined;
let operation = 0;
beforeEach(() => {
  operation = 0;
  sent.length = 0;
  listeners.length = 0;
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  document.body.innerHTML = "";
});

const turnstile =
  '<iframe src="https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2/av0/rcv/0/synthetic/light/normal/auto/" srcdoc="" width="300" height="65" title="Widget containing a Cloudflare security challenge"></iframe>';
const page = (token = "") => `<form><label>メールアドレス <input id="email" type="email"></label>
  <div>${turnstile}<input type="hidden" name="cf-turnstile-response" value="${token}"></div>
  <button id="send" disabled>確認コードを送信</button></form>`;

async function install(html: string) {
  document.body.innerHTML = html;
  uninstall = installLoginContent();
  await vi.waitFor(() =>
    expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
  );
}
async function execute(step: Record<string, unknown>, values: unknown[] = []) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  let answer: unknown;
  operation += 1;
  const message = {
    version: 1,
    token,
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-captcha",
      operationId: `operation-${operation}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-captcha" },
      stepIndex: operation - 1,
      step,
    },
    values,
  };
  for (const listener of listeners)
    listener(message, { id: "synthetic-extension" }, (reply) => {
      answer = reply;
    });
  await vi.waitFor(() => expect(answer).toBeDefined());
  return answer;
}
const path = () => observedPath(location.pathname);
const fillEmail = () =>
  execute(
    {
      kind: "fill",
      effect: "prepare",
      path: path(),
      fields: [{ slot: "username", target: { by: "id", value: "email" } }],
    },
    [{ slot: "username", value: "fixture@example.com" }],
  );
const pressSend = () =>
  execute({ kind: "click", path: path(), target: { by: "id", value: "send" }, purpose: "submit" });

test("leaves a button disabled beside an unsolved CAPTCHA to the person", async () => {
  await install(page());
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({ ok: false, reason: "captcha" });
  // The address stays for the person's press.
  expect((document.getElementById("email") as HTMLInputElement).value).toBe("fixture@example.com");
});

test("still misses a disabled button once the CAPTCHA passed, or without one", async () => {
  await install(page("synthetic-token"));
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({
    ok: false,
    reason: "structural-mismatch",
    detail: "target-missing",
  });
  uninstall?.();
  sent.length = 0;
  listeners.length = 0;
  await install(page().replace(turnstile, ""));
  expect(await fillEmail()).toMatchObject({ ok: true });
  expect(await pressSend()).toMatchObject({
    ok: false,
    reason: "structural-mismatch",
    detail: "target-missing",
  });
});
