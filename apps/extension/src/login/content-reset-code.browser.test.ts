// A page that resets a password and asks for an authenticator app's code on the way, as Canva's
// (#2668, ADR 0035 amendment of 2027-01-02): the document tells the worker of its one empty
// field, and takes the code only while it is still that page. Synthetic pages and values only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { recordFillEdits } from "../page/fill-edits";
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
    if (message["type"] === "login.destination.check") return { ok: true };
    return message["type"] === "login.document.ready"
      ? { ok: false, reason: "recipe-missing", codes: {} }
      : undefined;
  },
}));

const code = "482913";
const resetTitle = "Reset your password to access your Example account";
/** Every click, submission and Enter of the page, whoever made it. */
let acts: string[] = [];
let undo: (() => void)[] = [];
beforeEach(() => {
  acts = [];
  const listening = new AbortController();
  for (const type of ["click", "submit", "keydown"])
    document.addEventListener(
      type,
      (event) => {
        if (type === "submit") event.preventDefault();
        if (type !== "keydown" || (event as KeyboardEvent).key === "Enter") acts.push(type);
      },
      { capture: true, signal: listening.signal },
    );
  const title = document.title;
  undo = [() => listening.abort(), () => (document.title = title)];
});
afterEach(() => {
  for (const end of undo) end();
  delete (window as unknown as Record<symbol, unknown>)[Symbol.for("pateat.fillEdits")];
  sent.length = 0;
  listeners.length = 0;
  document.body.innerHTML = "";
});

const field = `<label for="code">Code</label><input id="code" inputmode="numeric" maxlength="6" placeholder="Enter code">`;
const page = ({
  heading = "Check authenticator app",
  text = "Enter the 6-digit code from your authenticator app.",
  inputs = field,
  button = "Continue",
  beside = "",
} = {}) => `
  <main>
    <h1>${heading}</h1>
    <p>${text}</p>
    <form>${inputs}${beside}<button type="submit">${button}</button></form>
    <a href="#other">Try another way</a>
  </main>`;
const $ = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
const told = () => sent.filter((entry) => entry["type"] === "login.document.code-field");
async function opens(html: string, title = resetTitle) {
  document.title = title;
  document.body.innerHTML = html;
  const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
  undo.push(recordFillEdits(document, window));
  loading.mockRestore();
  undo.push(installLoginContent({ top: true }));
  await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
  // The page is looked at in its next frames once the worker answered.
  for (let frame = 0; frame < 4; frame++)
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => requestAnimationFrame(resolve));
}
let operations = 0;
/** Types the code as the worker has such a page do. */
async function fill(target: object = { by: "id", value: "code" }) {
  operations += 1;
  const message = {
    version: 1,
    token: sent.find((entry) => typeof entry["token"] === "string")!["token"],
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "confirm:reset",
      operationId: `operation-${operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-reset" },
      stepIndex: 0,
      signInFill: true,
      step: {
        kind: "fill",
        effect: "prepare",
        path: observedPath(location.pathname),
        fields: [{ slot: "totp", target }],
      },
    },
    values: [{ slot: "totp", value: code, secret: "otp" }],
    appCode: { reset: true },
    goesOn: true,
  };
  return new Promise<unknown>((resolve) => {
    for (const listener of listeners) listener(message, { id: "synthetic-extension" }, resolve);
  });
}

describe("the document of a page that resets a password", () => {
  it.each([
    ["named by its title", {}, resetTitle],
    ["named by its heading", { heading: "Reset your password" }, "Example"],
    [
      "in Japanese",
      {
        heading: "認証アプリを確認",
        text: "認証アプリに表示された6桁のコードを入力してください。",
      },
      "パスワードの再設定 | Example",
    ],
  ])("tells of the app's code field, %s, and types into it", async (_name, html, title) => {
    await opens(page(html), title);
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    expect(told()[0]).toMatchObject({
      path: observedPath(location.pathname),
      field: { target: { by: "id", value: "code" }, reset: true },
    });
    // No login starts there.
    expect(told()[0]!["field"]).not.toHaveProperty("start");
    expect(await fill()).toMatchObject({ ok: true });
    expect($("#code").value).toBe(code);
    expect(acts).toEqual([]);
  });

  it.each([
    ["signs in", {}, "Log in to Example"],
    [
      "sets up the app",
      {
        heading: "Set up your authenticator app",
        text: "Scan the QR code with your authenticator app, then enter the 6-digit code it shows.",
      },
      resetTitle,
    ],
    [
      "has a sign-in's code and a box for a forgotten name",
      { heading: "Two-step verification", beside: "<h2>Forgot your username?</h2>" },
      "Two-step verification",
    ],
    ["signs in by its button", { heading: "Forgot your password?", button: "Sign in" }, "Example"],
    ["asks for a sent code", { text: "Enter the 6-digit code we sent to your email." }, resetTitle],
  ])("says of no reset where the page %s, and types nothing for one", async (_n, html, title) => {
    await opens(page(html), title);
    expect(told().filter((entry) => "reset" in ((entry["field"] as object) ?? {}))).toEqual([]);
    expect(await fill()).toMatchObject({ ok: false, detail: "code-page", mutation: "none" });
    expect($("#code").value).toBe("");
  });

  it.each<[string, () => void]>([
    ["no longer resets a password", () => (document.title = "Example")],
    [
      "asks for a code sent to the person",
      () => ($("p").textContent = "Enter the 6-digit code we sent to your phone."),
    ],
    ["holds a code already", () => ($("#code").value = "000000")],
  ])("takes no code once the page %s", async (_name, change) => {
    await opens(page());
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    change();
    const before = $("#code").value;
    expect(await fill()).toMatchObject({ ok: false, detail: "code-page", mutation: "none" });
    expect($("#code").value).toBe(before);
    expect(acts).toEqual([]);
  });
});
