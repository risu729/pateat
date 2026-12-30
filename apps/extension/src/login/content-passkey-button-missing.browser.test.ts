// What a login page says of the passkey button its recipe holds: only one the page does not
// show lets a login go on without the passkey (ADR 0034 amendment of 2026-12-30). The page
// follows Qantas's, which draws its button only where the browser can verify the person.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginRecipe, LoginTarget } from "@pateat/contracts";
import { installLoginContent } from "./content";
import { passkeyOnPage } from "./runtime/sso/on-page";
import type { Runtime } from "./runtime/state";
import type { LiveDocument } from "./runtime/types";

type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, tabs } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  tabs: { sendMessage: undefined as unknown as (tabId: number, message: unknown) => unknown },
}));
vi.mock("wxt/browser", () => ({
  browser: {
    tabs: { sendMessage: (tabId: number, message: unknown) => tabs.sendMessage(tabId, message) },
    runtime: {
      id: "synthetic-extension",
      onMessage: {
        addListener: (listener: Listener) => listeners.push(listener),
        removeListener: () => undefined,
      },
    },
  },
}));
// The background refuses each announcement, so no login runs by itself.
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    return { ok: false, reason: "stale-document" };
  },
}));

const start = location.pathname;
let uninstall: (() => void) | undefined;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  vi.useFakeTimers();
  tabs.sendMessage = (_tabId, message) => command(message as Record<string, unknown>);
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
  history.replaceState(null, "", start);
});

/** Sends `message` as the background does and waits for the page's answer. */
async function command(message: Record<string, unknown>): Promise<unknown> {
  const reply: { answered: boolean; value?: unknown } = { answered: false };
  for (const listener of listeners)
    listener(message, { id: "synthetic-extension" }, (value) => {
      reply.value = value;
      reply.answered = true;
    });
  for (let spent = 0; !reply.answered && spent < 5_000; spent += 50)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(50);
  return reply.value;
}

const target = { by: "text", value: "SIGN IN WITH PASSKEY" } satisfies LoginTarget;
const page = (passkey: string) => `<header><a href="/">Home</a><a href="/help">Help</a></header>
  <main><h1>Sign in to your account</h1>${passkey}
  <form><label>Member number <input name="memberId" inputmode="numeric"></label>
    <label>Last name <input name="lastName" autocomplete="family-name"></label>
    <label>PIN <input name="memberPin" type="password" autocomplete="current-password"></label>
    <button type="submit">SIGN IN</button></form>
  <a href="/recover">Forgotten your PIN?</a></main>`;

/** The page with `passkey` over its form: the miss of the button's wait, and whether it offers one. */
async function ask(passkey: string, button: LoginTarget = target) {
  history.replaceState(null, "", "/signin");
  document.body.innerHTML = page(passkey);
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(200);
  const token = String(sent[0]?.["token"]);
  const wait = (readiness: Record<string, unknown>) =>
    command({ version: 1, type: "login.await", token, readiness, timeoutMs: 200 });
  const waited = (await wait({ path: "/signin", require: "clickable", targets: [button] })) as {
    miss?: string;
  };
  // The password's first step shows on each of these pages.
  expect(
    await wait({
      path: "/signin",
      require: "writable",
      targets: [
        { by: "name", value: "memberId" },
        { by: "name", value: "memberPin" },
      ],
    }),
  ).toEqual({ ok: true });
  const live = {
    document: { origin: location.origin, tabId: 1, frameId: 0, documentId: "synthetic-document" },
    token,
    path: "/signin",
  } as LiveDocument;
  const recipe = { passkey: { path: "/signin", target: button } } as LoginRecipe;
  const rt = {
    documents: new Map([["1:0", live]]),
    parkedRequests: new Set(),
    recipes: { routes: async () => [recipe] },
  } as unknown as Runtime;
  return { miss: waited.miss, offered: await passkeyOnPage(rt, live) };
}

describe("a passkey button beside a member number, last name and PIN form", () => {
  // A target by its text finds only what shows; one by its ID also says what hides it.
  it.each([
    ["never drawn", "", undefined, "missing"],
    ["hidden", `<button type="button" hidden>${target.value}</button>`, undefined, "missing"],
    [
      "hidden, and known by its ID",
      `<button type="button" id="passkey" hidden>${target.value}</button>`,
      "passkey",
      "hidden-attr",
    ],
    [
      "in a block that is not displayed, and known by its ID",
      `<div style="display:none"><button type="button" id="passkey">${target.value}</button><p>or</p></div>`,
      "passkey",
      "not-rendered",
    ],
  ])("is not on the page when it is %s", async (_label, passkey, id, miss) => {
    expect(await ask(passkey, id ? { by: "id", value: id } : target)).toEqual({
      miss,
      offered: false,
    });
  });

  it.each([
    ["disabled", `<button type="button" disabled>${target.value}</button>`],
    [
      "disabled by its fieldset",
      `<fieldset disabled><button type="button">${target.value}</button></fieldset>`,
    ],
  ])("is on the page when it is %s", async (_label, passkey) => {
    expect(await ask(passkey)).toEqual({ miss: "not-clickable", offered: true });
  });

  it.each([
    ["renamed", `<button type="button">Use a passkey</button>`],
    ["renamed and disabled", `<button type="button" disabled>Use a passkey</button>`],
    [
      "shown as a picture",
      `<button type="button" aria-label="Use a passkey"><svg width="20" height="20"></svg></button>`,
    ],
  ])("still counts as offered when it is %s", async (_label, passkey) => {
    expect(await ask(passkey)).toEqual({ miss: "missing", offered: true });
  });
});
