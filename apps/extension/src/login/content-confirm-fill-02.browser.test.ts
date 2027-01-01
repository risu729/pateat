// What a page after the login gets without a press, and what it does not (ADR 0035 amendment of
// 2026-12-31): codes and fields whose typing may send the page go in as a person types them, on
// no card's field, for no other account, and nothing on the page is pressed. Synthetic only.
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
    return { ok: false, reason: "logged-in" };
  },
}));

/** Every click, submission and Enter of the page, whoever made it. */
let acts: string[] = [];
let undo: (() => void)[] = [];
beforeEach(() => {
  acts = [];
  const listening = new AbortController();
  for (const type of ["click", "submit", "keydown", "keyup"])
    document.addEventListener(
      type,
      (event) => {
        if (type === "submit") event.preventDefault();
        if (!type.startsWith("key") || (event as KeyboardEvent).key === "Enter") acts.push(type);
      },
      { capture: true, signal: listening.signal },
    );
  undo = [() => listening.abort()];
});
afterEach(() => {
  for (const end of undo) end();
  delete (window as unknown as Record<symbol, unknown>)[Symbol.for("pateat.fillEdits")];
  listeners.length = 0;
  sent.length = 0;
  document.body.innerHTML = "";
});

const $ = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
const token = () => sent.find((entry) => typeof entry["token"] === "string")?.["token"];
async function install(html: string) {
  document.body.innerHTML = html;
  const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
  undo.push(recordFillEdits(document, window));
  loading.mockRestore();
  undo.push(installLoginContent({ top: true }));
  await vi.waitFor(() => expect(token()).toBeDefined());
}
async function ask(message: Record<string, unknown>) {
  let answer: unknown;
  for (const listener of listeners)
    listener({ version: 1, token: token(), ...message }, { id: "synthetic-extension" }, (reply) => {
      answer = reply;
    });
  await vi.waitFor(() => expect(answer).toBeDefined(), { timeout: 5_000 });
  return answer as Record<string, unknown>;
}
const at = (id: string) => ({ by: "id", value: id });
const code = "482913";
const kinds = {
  "an app's code": {
    value: { slot: "totp", value: code, secret: "otp" },
    command: { appCode: {}, goesOn: true },
  },
  "a sent code": {
    value: { slot: "sent-code", value: code, secret: "otp" },
    command: { code: {}, confirmCode: true },
  },
  "a value that may send the page": {
    value: { slot: "password", value: code, secret: "password" },
    command: { goesOn: true },
  },
};
type Kind = keyof typeof kinds;
let operations = 0;
/** Types a value into the field `id` as the worker has a page after the login do. */
async function fill(
  id: string,
  kind: Kind,
  { username, ...extra }: { username?: string; [key: string]: unknown } = {},
) {
  const { value, command } = kinds[kind];
  const path = observedPath(location.pathname);
  if (kind === "a sent code")
    expect(
      await ask({ type: "login.sent-code.watch", path, target: at(id), timeoutMs: 60_000 }),
    ).toEqual({ ok: true });
  operations += 1;
  return ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: kind === "a sent code" ? "confirm:code:synthetic" : "confirm:synthetic-login",
      operationId: `operation-${operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-fill" },
      stepIndex: 0,
      ...(kind === "a sent code" ? {} : { signInFill: true }),
      step: {
        kind: "fill",
        effect: "prepare",
        path,
        fields: [{ slot: value.slot, target: at(id) }],
      },
    },
    values: [value],
    ...command,
    ...(username === undefined ? {} : { account: { username } }),
    ...extra,
  });
}

const says: Record<Kind, string> = {
  "an app's code": "Enter the code from your authenticator app.",
  "a sent code": "We sent a verification code to your email. Enter it here.",
  "a value that may send the page": "Enter your PIN to go on.",
};
const field = (kind: Kind) =>
  kind === "a value that may send the page"
    ? '<input id="field" type="password" aria-label="PIN">'
    : '<input id="field" autocomplete="one-time-code" aria-label="Verification code">';
const boxes = Array.from(
  { length: 6 },
  (_, index) =>
    `<input id="d${index}" maxlength="1" inputmode="numeric" aria-label="Digit ${index + 1}">`,
).join("");
const digits = () =>
  [...document.querySelectorAll<HTMLInputElement>("[id^=d]")].map(({ value }) => value).join("");
const form = (text: string, inputs: string) =>
  `<main><form><p>${text}</p>${inputs}<button>Go on</button></form></main>`;
const every = Object.keys(kinds) as Kind[];
const codes = every.slice(0, 2);

describe("where money may move", () => {
  it.each(every)("%s goes in, and nothing is pressed", async (kind) => {
    await install(`<h1>Transfer</h1><p>Amount: $25.00</p>${form(says[kind], field(kind))}`);
    expect(await fill("field", kind)).toMatchObject({ ok: true, mutation: "possible" });
    expect($("#field").value).toBe(code);
    expect(acts).toEqual([]);
  });

  it.each(codes)("%s goes into a box per digit, and nothing is pressed", async (kind) => {
    await install(`<h1>振込内容の確認</h1><p>1,000 円</p>${form(says[kind], boxes)}`);
    expect(await fill("d0", kind)).toMatchObject({ ok: true });
    expect(digits()).toBe(code);
    expect(acts).toEqual([]);
  });

  it.each(every)("%s that sends the page by itself counts as filled", async (kind) => {
    await install(form(says[kind], field(kind)));
    $("#field").addEventListener("input", () => {
      if ($("#field").value.length < code.length) return;
      $("form").dispatchEvent(new SubmitEvent("submit", { cancelable: true, bubbles: true }));
      $("form").remove();
    });
    expect(await fill("field", kind)).toMatchObject({ ok: true, mutation: "possible" });
    expect(acts).toEqual(["submit"]);
  });
});

describe("a value that may send the page", () => {
  it("is typed as a person types it, each character with its own events", async () => {
    await install(form(says["a value that may send the page"], '<input id="field" type="text">'));
    const seen: string[] = [];
    for (const type of ["keydown", "input", "keyup", "change"])
      $("#field").addEventListener(type, (event) => {
        const key = event instanceof KeyboardEvent ? ` ${event.key}` : "";
        seen.push(`${type}${key} ${$("#field").value.length}`);
      });
    expect(
      await fill("field", "a value that may send the page", {
        values: [{ slot: "password", value: "ab", secret: "" }].map(({ slot, value }) => ({
          slot,
          value,
        })),
      }),
    ).toMatchObject({ ok: true });
    expect(seen.filter((entry) => !entry.startsWith("change"))).toEqual([
      "keydown a 0",
      "input 1",
      "keyup a 1",
      "keydown b 1",
      "input 2",
      "keyup b 2",
    ]);
    expect(acts).toEqual([]);
  });
});

describe("a card's field", () => {
  it.each(
    (["an app's code", "a value that may send the page"] as const).flatMap((kind) =>
      [
        ["number", '<input id="field" type="tel" autocomplete="cc-number">'],
        ["number of its own shape", '<input id="field" autocomplete="billing cc-number">'],
        [
          "security code",
          '<input id="field" inputmode="numeric" maxlength="4" autocomplete="cc-csc">',
        ],
        [
          "masked security code",
          '<input id="field" type="password" maxlength="4" autocomplete="cc-csc">',
        ],
        ["security code as text", '<input id="field" autocomplete="cc-csc">'],
      ].map(([name, html]) => [kind, name!, html!] as const),
    ),
  )("never takes %s: a card's %s", async (kind, _, html) => {
    await install(form("Card details", html));
    expect(await fill("field", kind)).toMatchObject({ ok: false, mutation: "none" });
    expect($("#field").value).toBe("");
  });
});

describe("the account the page shows", () => {
  const places = {
    header: (account: string) => `<header>${account}</header>`,
    navigation: (account: string) => `<nav>Menu ${account}</nav>`,
    heading: (account: string) => `<h1>Hello ${account}</h1>`,
  };
  const cases = every.flatMap((kind) =>
    (Object.keys(places) as (keyof typeof places)[]).map((place) => [kind, place] as const),
  );
  it.each(cases)("keeps %s out when its %s shows another", async (kind, place) => {
    await install(places[place]("other@example.com") + form(says[kind], field(kind)));
    expect(await fill("field", kind, { username: "me@example.com" })).toMatchObject({
      ok: false,
      reason: "wrong-account",
      mutation: "none",
    });
    expect($("#field").value).toBe("");
  });

  it.each(every)("lets %s in when it is the one that fills", async (kind) => {
    await install(places.header("me@example.com") + form(says[kind], field(kind)));
    expect(await fill("field", kind, { username: "me@example.com" })).toMatchObject({ ok: true });
    expect($("#field").value).toBe(code);
  });

  it.each(codes)("keeps %s out of a box per digit when it is another", async (kind) => {
    await install(places.header("other@example.com") + form(says[kind], boxes));
    expect(await fill("d0", kind, { username: "me@example.com" })).toMatchObject({
      reason: "wrong-account",
    });
    expect(digits()).toBe("");
  });
});

describe("an authenticator app's code beside one sent to the person", () => {
  const app = "an app's code";
  const awaited = { appCode: { awaited: true } };
  it.each([
    ["Enter the code from your authenticator app.", field(app), "field"],
    ["認証アプリに表示された確認コードを入力してください。", field(app), "field"],
    ["Enter the code from your authenticator app.", boxes, "d0"],
  ])("goes in while one is awaited where the page names the app: %s", async (text, html, id) => {
    await install(form(text, html));
    expect(await fill(id, app, awaited)).toMatchObject({ ok: true });
    expect(id === "d0" ? digits() : $("#field").value).toBe(code);
  });

  it.each([
    ["a sent one", "We sent a verification code to your phone.", {}],
    ["a sent one, in Japanese", "SMSで送信した認証コードを入力してください。", {}],
    ["none, while one is awaited", "Enter the verification code.", awaited],
  ])("stays out of a box per digit whose page names %s", async (_, text, extra) => {
    await install(form(text, boxes));
    expect(await fill("d0", app, extra)).toMatchObject({
      ok: false,
      detail: "code-sent",
      mutation: "none",
    });
    expect(digits()).toBe("");
  });

  it("stays out once the page comes to say that its code was sent", async () => {
    await install(form(says[app], field(app)));
    $("p").textContent = "We sent a verification code to your phone.";
    expect(await fill("field", app)).toMatchObject({ ok: false, detail: "code-sent" });
    expect($("#field").value).toBe("");
  });
});
