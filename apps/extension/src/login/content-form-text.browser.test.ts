import type { LoginTarget } from "@pateat/contracts";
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
    if (message["type"] === "login.destination.check") return { ok: true };
    return message["type"] === "login.operation.authorize"
      ? true
      : { ok: false, reason: "stale-document" };
  },
}));

let uninstall: (() => void) | undefined;
let operations = 0;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  operations = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
});

const password = { by: "id" as const, value: "password" };
const signIn = { by: "password-form-text" as const, value: "Sign in" };
async function execute(
  kind: "fill" | "click",
  {
    target = signIn as LoginTarget,
    fields = [{ slot: "password", target: password as LoginTarget, value: "synthetic-secret" }],
  } = {},
) {
  const token = sent.find((message) => typeof message["token"] === "string")?.["token"];
  const path = observedPath(location.pathname);
  const operationId = `operation-form-text-${++operations}`;
  const message = {
    version: 1,
    type: "login.execute",
    token,
    operation: {
      version: 1,
      attemptId: "attempt-form-text",
      operationId,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-form-text" },
      stepIndex: kind === "fill" ? 0 : 1,
      step:
        kind === "fill"
          ? {
              kind,
              effect: "prepare",
              path,
              fields: fields.map(({ slot, target: field }) => ({ slot, target: field })),
            }
          : { kind, path, target, purpose: "submit" },
    },
    values: kind === "fill" ? fields.map(({ slot, value }) => ({ slot, value })) : [],
  };
  const answer: { value?: unknown } = {};
  for (const listener of listeners)
    listener(message, { id: "synthetic-extension" }, (value) => (answer.value = value));
  for (let tick = 0; tick < 100 && answer.value === undefined; tick += 1)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(100);
  expect(answer.value).toMatchObject({ operationId, documentId: "document-form-text" });
  return answer.value;
}

/** A site header's "Sign in" button beside the sign-in form's own (United, #1684). */
async function page(more = "") {
  document.body.innerHTML = `<header><nav><button type="button" id="loginButton"
    aria-label="Sign in">Sign in</button></nav></header>
    <form id="login"><input id="password" type="password"><button type="submit">Sign in</button></form>
    ${more}`;
  const header = vi.fn();
  document.querySelector("#loginButton")!.addEventListener("click", header);
  const submitted = vi.fn((event: SubmitEvent) => event.preventDefault());
  for (const form of document.querySelectorAll("form")) form.addEventListener("submit", submitted);
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(200);
  expect(await execute("fill")).toMatchObject({ ok: true, mutation: "possible" });
  return { header, submitted };
}

describe("a click on a button named by its text within the sign-in form", () => {
  it("presses the sign-in form's button, never the header's", async () => {
    const { header, submitted } = await page();
    expect(await execute("click")).toMatchObject({ ok: true, mutation: "possible" });
    expect(submitted).toHaveBeenCalledOnce();
    expect(submitted.mock.calls[0]![0].target).toBe(document.querySelector("#login"));
    expect(header).not.toHaveBeenCalled();
  });

  it.each([
    ["retyped", (input: HTMLInputElement) => (input.type = "text")],
    ["hidden", (input: HTMLInputElement) => (input.hidden = true)],
  ])("presses nothing in another form when the filled form's password is %s", async (_, change) => {
    // Another sign-in form whose password shows only later.
    const { header, submitted } = await page(
      `<form id="other"><input id="later" type="password" hidden>
          <button type="submit">Sign in</button></form>`,
    );
    change(document.querySelector<HTMLInputElement>("#password")!);
    document.querySelector<HTMLInputElement>("#later")!.hidden = false;
    expect(await execute("click")).toMatchObject({
      ok: false,
      reason: "structural-mismatch",
      detail: "target-missing",
      mutation: "none",
    });
    expect(submitted).not.toHaveBeenCalled();
    expect(header).not.toHaveBeenCalled();
  });

  it("presses nothing when a second sign-in form shows the text too", async () => {
    const { header, submitted } = await page(
      `<form><input type="password"><button type="submit">Sign in</button></form>`,
    );
    expect(await execute("click")).toMatchObject({
      ok: false,
      reason: "structural-mismatch",
      mutation: "none",
    });
    expect(submitted).not.toHaveBeenCalled();
    expect(header).not.toHaveBeenCalled();
  });
});

describe("a click on a button named by its text within a modal that asks for a password (#1666)", () => {
  /** A password re-check in a modal over a page whose own button shows the same text. */
  async function modalPage() {
    document.body.innerHTML = `<main><button type="button" id="behind">Sign in</button></main>
      <dialog id="recheck"><input id="password" type="password">
        <button type="button" id="go">Sign in</button></dialog>`;
    const dialog = document.querySelector<HTMLDialogElement>("#recheck")!;
    dialog.showModal();
    const clicked: string[] = [];
    const click = (event: Event) => clicked.push((event.currentTarget as Element).id);
    for (const button of document.querySelectorAll("button"))
      button.addEventListener("click", click);
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    expect(await execute("fill")).toMatchObject({ ok: true, mutation: "possible" });
    return { dialog, clicked, click };
  }

  it("presses the modal's button, never the one behind it", async () => {
    const { clicked } = await modalPage();
    expect(await execute("click")).toMatchObject({ ok: true, mutation: "possible" });
    expect(clicked).toEqual(["go"]);
  });

  it("presses nothing in another modal than the filled input's", async () => {
    const { dialog, clicked, click } = await modalPage();
    // The filled modal closes and another sign-in modal opens in its place.
    dialog.close();
    document.body.insertAdjacentHTML(
      "beforeend",
      `<dialog id="other"><input type="password"><button type="button" id="later">Sign in</button></dialog>`,
    );
    document.querySelector<HTMLDialogElement>("#other")!.showModal();
    document.querySelector("#later")!.addEventListener("click", click);
    expect(await execute("click")).toMatchObject({
      ok: false,
      reason: "structural-mismatch",
      detail: "target-missing",
      mutation: "none",
    });
    expect(clicked).toEqual([]);
  });
});

describe("a click on a tab stop named by its text in a sign-in without a form (#2215)", () => {
  it("presses it once, after both fields are filled", async () => {
    // Logi ID's sign-in page (2026-12-24), reduced: its button is no native button.
    document.body.innerHTML = `<div><input id="email" type="email"><input id="password" type="password">
      <a id="forgot" tabindex="0" style="cursor:pointer">パスワードを忘れた場合</a>
      <div><div id="go" tabindex="0" style="cursor:pointer"><p>ログイン</p></div></div></div>`;
    const values = () => [...document.querySelectorAll("input")].map((input) => input.value);
    const clicked: [string, string[]][] = [];
    for (const control of document.querySelectorAll("[tabindex]"))
      control.addEventListener("click", () => clicked.push([control.id, values()]));
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    const filled = ["user@example.com", "synthetic-secret"];
    const fields = [
      { slot: "username", target: { by: "id" as const, value: "email" }, value: filled[0]! },
      { slot: "password", target: password, value: filled[1]! },
    ];
    expect(await execute("fill", { fields })).toMatchObject({ ok: true, mutation: "possible" });
    expect(values()).toEqual(filled);
    expect(clicked).toEqual([]);
    const target = { by: "text" as const, value: "ログイン" };
    expect(await execute("click", { target })).toMatchObject({ ok: true, mutation: "possible" });
    expect(clicked).toEqual([["go", filled]]);
  });
});

describe("a click on a button named by its text within a layer over the page (ADR 0072 amendment of 2026-12-27)", () => {
  const layer = (id: string, fields: string) =>
    `<div id="${id}" style="position:fixed;inset:0;z-index:80">${fields}
      <button type="submit" class="go">Sign in</button></div>`;
  async function layered() {
    document.body.innerHTML = `<header><button type="button" id="open" aria-label="Sign in to
      your account">Sign in</button>${layer("dialog", `<input id="password" type="password">`)}</header>`;
    const pressed: string[] = [];
    document.addEventListener("click", ({ target }) =>
      pressed.push((target as Element).closest("div")?.id ?? (target as Element).id),
    );
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    expect(await execute("fill")).toMatchObject({ ok: true, mutation: "possible" });
    return pressed;
  }

  it("presses the layer's button, never the one behind it", async () => {
    const pressed = await layered();
    expect(await execute("click")).toMatchObject({ ok: true, mutation: "possible" });
    expect(pressed).toEqual(["dialog"]);
  });

  it("presses nothing in another layer that took the filled one's place", async () => {
    const pressed = await layered();
    document.querySelector<HTMLElement>("#dialog")!.hidden = true;
    document.querySelector<HTMLElement>("#dialog")!.style.display = "none";
    document.body.insertAdjacentHTML("beforeend", layer("other", `<input type="password">`));
    expect(await execute("click")).toMatchObject({
      ok: false,
      detail: "target-missing",
      mutation: "none",
    });
    expect(pressed).toEqual([]);
  });
});
