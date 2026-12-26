// A sign-in page that shows only a recipe's `passkey` handler, as a remembered account's
// "FIDO Authenticator Verification" page, starts a login at that handler (ADR 0049
// amendment of 2026-12-19): the document announces it, and the press compares the account
// the page shows with the item's just before it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";

type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, replies } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  replies: [] as ((message: Record<string, unknown>) => unknown)[],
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
    if (message["type"] !== "login.document.ready") return { ok: false, reason: "stale-document" };
    return (replies.shift() ?? (() => ({ ok: false, reason: "stale-document" })))(message);
  },
}));

const start = location.pathname;
let uninstall: (() => void) | undefined;
let operations = 0;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  replies.length = 0;
  operations = 0;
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
const starts = [
  {
    path: "/ui/signin",
    require: "writable",
    targets: [{ by: "id", value: "username" }],
  },
  { path: "/ui/signin", require: "clickable", targets: [verify], handler: "passkey" },
];
const refused = () => ({ ok: false, reason: "form-not-ready", starts });
/**
 * The passkey page of a remembered account, its name and `account` above its button in
 * a card, with `extra` beside the card.
 */
const passkeyPage = (account: string, extra = "") => `<main>
  <div class="card"><h1>FIDO Authenticator Verification</h1><div class="account">
  <p>Synthetic Person</p><p>${account}</p></div><div class="actions">
  <button type="button">Verify</button><a href="#other">Show alternative login methods</a>
  </div></div>${extra}</main>`;
const signInPage = `<main><form><label>User name <input id="username" type="text"></label>
  <label>Password <input id="password" type="password"></label>
  <button type="submit">Sign In</button></form></main>`;
/** The announcements that reported a ready start. */
const announced = () =>
  sent.flatMap((message) =>
    message["start"] ? [message["start"] as { path: string; handler?: string }] : [],
  );
async function show(html: string, watched: object[] = starts) {
  history.replaceState(null, "", "/ui/signin");
  document.body.innerHTML = html;
  replies.push(
    () => ({ ...refused(), starts: watched }),
    () => ({ ok: true }),
  );
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(300);
  return announced();
}

describe("a page that shows a passkey handler alone (ADR 0049 amendment of 2026-12-19)", () => {
  it("announces a start at the handler", async () => {
    expect(await show(passkeyPage("me@example.com"))).toEqual([
      { path: "/ui/signin", handler: "passkey" },
    ]);
  });

  it("announces no handler start while a writable text input shows", async () => {
    const search = '<label>Search <input type="text" name="q"></label>';
    expect(await show(passkeyPage("me@example.com", search))).toEqual([]);
  });

  it("announces the first step, not the handler, on the sign-in form", async () => {
    expect(await show(`${signInPage}<button type="button">Verify</button>`)).toEqual([
      { path: "/ui/signin" },
    ]);
  });

  describe("the press of a login that started there", () => {
    async function press(
      account: string,
      username: string,
      extra = "",
      html = passkeyPage(account, extra),
    ) {
      await show(html);
      const button = document.querySelector("button")!;
      const pressed = vi.fn();
      button.addEventListener("click", pressed);
      const token = sent.find((message) => typeof message["token"] === "string")?.["token"];
      const operationId = `operation-handler-${++operations}`;
      const message = {
        version: 1,
        type: "login.execute",
        token,
        operation: {
          version: 1,
          attemptId: "attempt-handler",
          operationId,
          policyRevision: 1,
          expiresAt: Date.now() + 60_000,
          document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-handler" },
          stepIndex: 2,
          step: {
            kind: "click",
            path: observedPath(location.pathname),
            target: verify,
            purpose: "submit",
          },
        },
        values: [],
        account: { username },
        otherSwitch: true,
      };
      const answer: { value?: unknown } = {};
      for (const listener of listeners)
        listener(message, { id: "synthetic-extension" }, (value) => (answer.value = value));
      for (let tick = 0; tick < 100 && answer.value === undefined; tick += 1)
        // eslint-disable-next-line no-await-in-loop
        await vi.advanceTimersByTimeAsync(100);
      return { answer: answer.value, pressed };
    }

    it("presses while the page shows the item's own account", async () => {
      const { answer, pressed } = await press("me@example.com", "me@example.com");
      expect(answer).toMatchObject({ ok: true });
      expect(pressed).toHaveBeenCalledOnce();
    });

    it("compares the shown account ignoring case", async () => {
      const { answer, pressed } = await press("Me@Example.com", "me@example.com");
      expect(answer).toMatchObject({ ok: true });
      expect(pressed).toHaveBeenCalledOnce();
    });

    it("presses beside the account's name and a support address outside it", async () => {
      const help = "<p>Need help? Write to help@example.com</p>";
      const { answer, pressed } = await press("", "me@example.com", help);
      expect(answer).toMatchObject({ ok: true });
      expect(pressed).toHaveBeenCalledOnce();
    });

    it("presses nothing and answers wrong-account while it shows another", async () => {
      const { answer, pressed } = await press("other@example.com", "me@example.com");
      expect(answer).toMatchObject({ ok: false, reason: "wrong-account" });
      // Such a login is sent no switch to click (ADR 0049 amendment of 2026-12-19).
      expect(answer).not.toHaveProperty("switchable");
      expect(pressed).not.toHaveBeenCalled();
    });

    it("compares the account a read-only field beside the button shows", async () => {
      const page = (value: string, form = "form") => `<main><h1>Sign in with your passkey</h1>
        <${form}><input type="text" autocomplete="username" value="${value}" readonly>
        <button type="button">Verify</button></${form}></main>`;
      const cases: [username: string, html: string, presses: boolean][] = [
        ["012345678", page("012 345 678"), true],
        ["012345678", page("876543210"), false],
        ["me@example.com", page("m***@example.com"), true],
        ["me@example.com", page("o***@other.example"), false],
        ["me@example.com", page("other@example.com", "div"), false],
      ];
      for (const [username, html, presses] of cases) {
        // oxlint-disable-next-line no-await-in-loop -- one page at a time
        const { answer, pressed } = await press("", username, "", html);
        expect(answer).toMatchObject(presses ? { ok: true } : { reason: "wrong-account" });
        expect(pressed).toHaveBeenCalledTimes(presses ? 1 : 0);
        uninstall?.();
        listeners.length = 0;
        sent.length = 0;
      }
    });

    it("presses nothing while the page's header shows another account", async () => {
      const header = "<header>Signed in as other@example.com</header>";
      const { answer, pressed } = await press("", "me@example.com", header);
      expect(answer).toMatchObject({ ok: false, reason: "wrong-account" });
      expect(pressed).not.toHaveBeenCalled();
    });
  });
});

// JAL's login path, 2026-12-26: the member number's page and the passkey's have one button.
describe("a handler whose button a step clicks on the same path (ADR 0049 amendment of 2026-12-26)", () => {
  const button = { by: "text" as const, value: "ログイン" };
  const watched = [
    { path: "/ui/signin", require: "writable", targets: [{ by: "id", value: "number" }] },
    {
      path: "/ui/signin",
      require: "clickable",
      targets: [button],
      handler: "passkey",
      stepButton: true,
    },
  ];
  const page = (heading: string, field: string, after = "") => `<main><h1>${heading}</h1><form>
    <input id="number" type="text" autocomplete="username" ${field}>
    <button type="button">ログイン</button></form>${after}</main>`;
  const passkeyHeading = "パスキーで会員ログイン";
  const namedPage = page(
    passkeyHeading,
    'value="000000000" readonly',
    '<button type="button">パスワードでログイン</button>',
  );

  it("starts on the passkey page", async () => {
    expect(await show(namedPage, watched)).toEqual([{ path: "/ui/signin", handler: "passkey" }]);
  });

  it.each([
    ["whose field is not enabled yet", page("会員ログイン", "disabled")],
    ["that took the number", page("会員ログイン", 'value="000000000" readonly')],
    ["that locked its field, below that heading", page(passkeyHeading, 'value="0" disabled')],
    ["that has not drawn its field yet", "<main><button>ログイン</button></main>"],
  ])("starts nothing on the number's page %s", async (_name, html) => {
    expect(await show(html, watched)).toEqual([]);
  });

  it.each([
    ["presses the button of the passkey page", namedPage, true],
    ["never presses the number page's", page("会員ログイン", 'value="000000000"'), false],
    ["never presses one of a page that took the number", page("会員ログイン", "readonly"), false],
  ])("%s", async (_name, html, presses) => {
    await show(html, watched);
    const pressed = vi.fn();
    document.querySelector("button")!.addEventListener("click", pressed);
    const message = {
      version: 1,
      type: "login.execute",
      token: sent.find((entry) => typeof entry["token"] === "string")?.["token"],
      operation: {
        version: 1,
        attemptId: "attempt-handler",
        operationId: `operation-handler-${++operations}`,
        policyRevision: 1,
        expiresAt: Date.now() + 60_000,
        document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-handler" },
        stepIndex: 2,
        step: { kind: "click", path: "/ui/signin", target: button, purpose: "submit" },
      },
      values: [],
      passkeyPage: true,
    };
    const answer: { value?: unknown } = {};
    for (const listener of listeners)
      listener(message, { id: "synthetic-extension" }, (value) => (answer.value = value));
    for (let tick = 0; tick < 100 && answer.value === undefined; tick += 1)
      // oxlint-disable-next-line no-await-in-loop -- the press answers in fake time
      await vi.advanceTimersByTimeAsync(100);
    expect(answer.value).toMatchObject(
      presses ? { ok: true } : { ok: false, reason: "structural-mismatch" },
    );
    expect(pressed).toHaveBeenCalledTimes(presses ? 1 : 0);
  });
});

describe("a page whose handler start is refused (ADR 0053, ADR 0049 of 2026-12-19)", () => {
  it("is still offered as a page with a passkey button", async () => {
    history.replaceState(null, "", "/ui/signin");
    document.body.innerHTML = `<main><h1>Welcome back</h1>
      <button id="login-key">Sign in with a passkey</button></main>`;
    const key = { by: "text", value: "Sign in with a passkey" };
    const handlerOnly = [
      { path: "/ui/signin", require: "clickable", targets: [key], handler: "passkey" },
    ];
    // Every announcement is refused, the handler's start too, and the page may be sent.
    const refusedAll = () => ({
      ok: false,
      reason: "form-not-ready",
      starts: handlerOnly,
      generate: true,
    });
    for (let reply = 0; reply < 20; reply += 1) replies.push(refusedAll);
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(announced()).toContainEqual({ path: "/ui/signin", handler: "passkey" });
    expect(sent).toContainEqual(
      expect.objectContaining({ signIn: { path: "/ui/signin", passkey: true } }),
    );
  });
});
