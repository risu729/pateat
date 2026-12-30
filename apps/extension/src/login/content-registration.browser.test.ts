// A page that registers an account (ADR 0018 amendment of 2026-12-30): what the page tells the
// background of it, and the fill of its two password inputs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { recordFillEdits } from "../page/fill-edits";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";

type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
type Hello = {
  type: string;
  token: string;
  signIn?: { registration?: { by: string; value: string }[] };
};
const { sent, listeners, background } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  background: {
    ready: undefined as undefined | ((message: Record<string, unknown>) => unknown),
    authorize: undefined as undefined | (() => void),
  },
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
    if (message["type"] === "login.operation.authorize") {
      background.authorize?.();
      return true;
    }
    if (message["type"] === "login.document.ready") return background.ready?.(message);
    return undefined;
  },
}));

const key = Symbol.for("pateat.fillEdits");
let stop: (() => void) | undefined;
let uninstall: (() => void) | undefined;
let operation = 0;
const effects = { click: 0, enter: 0, submit: 0 };
const count = {
  click: () => (effects.click += 1),
  keydown: (event: Event) => {
    if ((event as KeyboardEvent).key === "Enter") effects.enter += 1;
  },
  submit: (event: Event) => {
    event.preventDefault();
    effects.submit += 1;
  },
};
/** The page may be sent to the model, which is asked for it once its sign-in input shows. */
const offered = (message: Record<string, unknown>) =>
  message["signIn"]
    ? { ok: false, reason: "confirm-fill", starts: [] }
    : { ok: false, reason: "recipe-not-found", starts: [], generate: true };
/** The model was asked about it within the last 10 minutes, for a matching vault item. */
const waits = () => ({ ok: false, reason: "recipe-not-found", registration: true });

beforeEach(() => {
  sent.length = 0;
  background.ready = offered;
  background.authorize = undefined;
  Object.assign(effects, { click: 0, enter: 0, submit: 0 });
  for (const [type, listener] of Object.entries(count)) document.addEventListener(type, listener);
});
afterEach(() => {
  for (const [type, listener] of Object.entries(count))
    document.removeEventListener(type, listener);
  uninstall?.();
  stop?.();
  uninstall = undefined;
  stop = undefined;
  delete (window as unknown as Record<symbol, unknown>)[key];
  document.body.innerHTML = "";
  document.title = "";
});

const hellos = () => sent.filter((entry) => entry["type"] === "login.document.ready") as Hello[];
const told = () => hellos().flatMap(({ signIn }) => (signIn?.registration ? [signIn] : []));

function install(html: string, top = true) {
  document.body.innerHTML = html;
  // Browser Mode has already loaded: the recorder starts as at document_start.
  const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
  stop = recordFillEdits(document, window);
  loading.mockRestore();
  uninstall = installLoginContent({ top });
}
/** Waits out the page's offer and its next frames. */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 700));

// As the member registration of #2551: one form around the whole page, whose header signs in.
const member = `<form>
  <header><input type="text" name="tbx_LoginId"><input type="text" name="tbx_LoginPw">
    <input type="submit" name="login" value="ログイン"></header>
  <h1>会員登録</h1><input type="text" name="tbx_Mail">
  <table><tr><td><input type="password" name="tbx_Password"></td></tr>
    <tr><td><input type="password" name="tbx_Password_R"></td></tr></table>
  <input type="submit" name="next" value="次へ"></form>`;
const both = [
  { by: "name", value: "tbx_Password" },
  { by: "name", value: "tbx_Password_R" },
];
const field = (name: string) => document.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
const values = () =>
  [...document.querySelectorAll<HTMLInputElement>("input:not([type=submit])")].map(
    ({ name, value }) => [name, value],
  );
const empty = [
  ["tbx_LoginId", ""],
  ["tbx_LoginPw", ""],
  ["tbx_Mail", ""],
  ["tbx_Password", ""],
  ["tbx_Password_R", ""],
];

describe("what a registration page tells the background", () => {
  it("names both password inputs with its sign-in input", async () => {
    install(member);
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    expect(told()[0]!.registration).toEqual(both);
    await quiet();
    expect(hellos().filter(({ signIn }) => signIn)).toHaveLength(1);
  });

  it("names them once on a page that the model is not asked about again yet", async () => {
    background.ready = waits;
    install(member);
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    expect(told()[0]!.registration).toEqual(both);
    document.body.append(document.createElement("p"));
    await quiet();
    expect(told()).toHaveLength(1);
  });

  it("names inputs that show only later", async () => {
    background.ready = waits;
    install("<h1>会員登録</h1><main></main>");
    await quiet();
    expect(told()).toEqual([]);
    document.querySelector("main")!.innerHTML = member;
    await vi.waitFor(() => expect(told()).toHaveLength(1));
  });

  it("names inputs shown from the start where the background waits for none", async () => {
    background.ready = () => ({ ok: false, reason: "recipe-not-found" });
    install(member);
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    await quiet();
    expect(told()).toHaveLength(1);
  });

  it("looks for later inputs only where the background says so", async () => {
    background.ready = () => ({ ok: false, reason: "recipe-not-found" });
    install("<h1>会員登録</h1><main></main>");
    await quiet();
    document.querySelector("main")!.innerHTML = member;
    await quiet();
    expect(told()).toEqual([]);
  });

  it("looks for none once a sign-in form was submitted", async () => {
    background.ready = waits;
    install(`<form id="in"><input type="password"><button>Log in</button></form><main></main>`);
    await quiet();
    document.querySelector<HTMLFormElement>("#in")!.requestSubmit();
    document.querySelector("#in")!.remove();
    document.querySelector("main")!.innerHTML = member;
    await quiet();
    expect(told()).toEqual([]);
  });

  it.each([
    ["off screen", '<div style="position:absolute;left:-9999px">', "</div>"],
    ["beside it", "", ""],
  ])(
    "offers a sign-in that asks for the email first, with a sign-up %s",
    async (_at, open, close) => {
      install(`<form><input type="email" autocomplete="username"><button>Log in</button></form>
      ${open}<h1>Sign up</h1><form><input type="password" name="pw"><input type="password" name="pw_r">
        <button>Sign up</button></form>${close}`);
      await vi.waitFor(() => expect(hellos().some(({ signIn }) => signIn)).toBe(true));
      await quiet();
      expect(told()).toEqual([]);
    },
  );

  it("asks again where the background's answer decided nothing", async () => {
    let answers = 0;
    background.ready = (message) => {
      if (!message["signIn"]) return waits();
      answers += 1;
      return answers === 1 ? { ok: false, reason: "stale-document" } : offered(message);
    };
    install(member);
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    // The background asks the page to announce again, as after a changed setting.
    for (const listener of listeners)
      listener({ version: 1, type: "login.reconnect" }, { id: "synthetic-extension" }, () => {});
    await vi.waitFor(() => expect(told()).toHaveLength(2));
  });

  it.each([
    [
      "a password change",
      `<form><h1>パスワード変更</h1><input type="password" name="pw">
        <input type="password" name="pw_r"><button>変更する</button></form>`,
    ],
    [
      "a current and a new password",
      `<form><input type="password" name="now" autocomplete="current-password">
        <input type="password" name="pw" autocomplete="new-password">
        <input type="password" name="pw_r" autocomplete="new-password"><button>次へ</button></form>`,
    ],
    [
      "a sign-in",
      `<form><input name="id"><input type="password" name="pw"><button>次へ</button></form>`,
    ],
  ])("says nothing of it on %s", async (_page, html) => {
    background.ready = waits;
    install(html);
    await quiet();
    expect(told()).toEqual([]);
  });

  it("says nothing once the person typed a password", async () => {
    background.ready = waits;
    install("");
    await quiet();
    document.body.innerHTML = member.replace("tbx_Password_R", "other");
    await userEvent.type(field("tbx_Password"), "x");
    await userEvent.clear(field("tbx_Password"));
    field("other").name = "tbx_Password_R";
    document.body.append(document.createElement("p"));
    await quiet();
    expect(told()).toEqual([]);
  });

  it("says nothing in a frame", async () => {
    background.ready = waits;
    install(member, false);
    await quiet();
    expect(told()).toEqual([]);
  });
});

describe("the fill of a registration page", () => {
  async function fill({ fields = both, account = undefined as string | undefined } = {}) {
    await vi.waitFor(() => expect(hellos()).not.toEqual([]));
    operation += 1;
    let answer: unknown;
    const slots = ["password", "password-repeated"];
    const message = {
      version: 1,
      token: hellos()[0]!.token,
      type: "login.execute",
      operation: {
        version: 1,
        attemptId: "confirm:registration",
        operationId: `operation-${operation}`,
        policyRevision: 1,
        expiresAt: Date.now() + 60_000,
        document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-fill" },
        stepIndex: 0,
        signInFill: true,
        step: {
          kind: "fill",
          effect: "prepare",
          path: observedPath(location.pathname),
          fields: fields.map((target, index) => ({ slot: slots[index], target })),
        },
      },
      values: slots.map((slot) => ({ slot, value: "Synthetic-only!", secret: "password" })),
      ...(account ? { account: { username: account } } : {}),
    };
    for (const listener of listeners)
      listener(message, { id: "synthetic-extension" }, (reply) => (answer = reply));
    await vi.waitFor(() => expect(answer).toBeDefined(), { timeout: 5_000 });
    return answer;
  }

  it("fills both password inputs and no other field, once, and presses nothing", async () => {
    install(member);
    expect(await fill()).toMatchObject({ ok: true, mutation: "possible" });
    const filled = [
      ...empty.slice(0, 3),
      ["tbx_Password", "Synthetic-only!"],
      ["tbx_Password_R", "Synthetic-only!"],
    ];
    expect(values()).toEqual(filled);
    field("tbx_Password").value = field("tbx_Password_R").value = "";
    expect(await fill()).toMatchObject({ ok: false, mutation: "none" });
    expect(values()).toEqual(empty);
    expect(effects).toEqual({ click: 0, enter: 0, submit: 0 });
  });

  it.each(["tbx_Password", "tbx_Password_R"])(
    "types nothing once %s holds what the person typed",
    async (name) => {
      install(member);
      await userEvent.type(field(name), "Person-synthetic!");
      expect(await fill()).toMatchObject({ ok: false, mutation: "none" });
      expect(values()).toEqual(
        empty.map(([other, value]) => [other, other === name ? "Person-synthetic!" : value]),
      );
    },
  );

  it("types nothing where one is typed in while the fill is checked", async () => {
    install(member);
    background.authorize = () => {
      field("tbx_Password_R").value = "Page-synthetic!";
    };
    expect(await fill()).toMatchObject({ ok: false, mutation: "none" });
    expect(field("tbx_Password").value).toBe("");
    expect(field("tbx_Password_R").value).toBe("Page-synthetic!");
  });

  it("types nothing once the page changes a password", async () => {
    install(member);
    background.authorize = () => {
      document.querySelector("h1")!.textContent = "パスワードの変更";
    };
    expect(await fill()).toMatchObject({ ok: false, mutation: "none" });
    expect(values()).toEqual(empty);
  });

  it("types nothing once the page offers to log out", async () => {
    install(member);
    background.authorize = () => {
      document
        .querySelector("header")!
        .insertAdjacentHTML("beforeend", "<a href='/x'>ログアウト</a>");
    };
    expect(await fill()).toMatchObject({ ok: false, mutation: "none" });
    expect(values()).toEqual(empty);
  });

  it("types nothing on a page whose navigation shows the account itself", async () => {
    install(`<nav>Welcome, first-user</nav>${member}`);
    expect(await fill({ account: "first-user" })).toMatchObject({
      ok: false,
      reason: "wrong-account",
      mutation: "none",
    });
    expect(values()).toEqual(empty);
  });

  it("types nothing on a page that shows another account", async () => {
    install(`<nav><a href="/account">someone@example.com</a></nav>${member}`);
    expect(await fill({ account: "other@example.com" })).toMatchObject({
      ok: false,
      reason: "wrong-account",
      mutation: "none",
    });
    expect(values()).toEqual(empty);
  });
});
