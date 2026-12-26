import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import {
  advancesUsername,
  builtInLoginSlots,
  loginObservationSchema,
  parseLoginRecipe,
  type LoginRecipe,
  type LoginStep,
} from "@pateat/contracts";
import * as v from "valibot";
import { signInPassword, validateGeneratedPage } from "../../../../packages/inference/src/plan";
import { recordFillEdits } from "../page/fill-edits";
import { observedPath } from "../observation/path";
import {
  addressPart,
  english,
  japanese,
  passwordPart,
  siteBody,
} from "../page/__fixtures__/password-after-username";
import { loginReadiness } from "./wire/readiness";
import { installLoginContent } from "./content";

// The page after the account's username whose only field is marked `new-password`, as Lenovo
// ID's (#2334, ADR 0018 amendment of 2026-12-25), on synthetic pages.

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

// Records the person's edits from the document's start, as the extension does. It runs once.
const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
recordFillEdits(document, window);
loading.mockRestore();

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
  document.title = "";
  document.body.innerHTML = "";
});

const secret = "synthetic-secret";
const id = (value: string) => ({ by: "id" as const, value });
const path = () => observedPath(location.pathname);

async function command(message: Record<string, unknown>): Promise<unknown> {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const reply: { answered: boolean; value?: unknown } = { answered: false };
  for (const listener of listeners)
    listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, (value) => {
      reply.value = value;
      reply.answered = true;
    });
  for (let tick = 0; tick < 400 && !reply.answered; tick += 1)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(50);
  return reply.value;
}
/** What the synthetic password page said when its steps were learned. */
const words = {
  title: "ログイン | Example Japan",
  heading: "パスワードを入力",
  field: "パスワード",
  button: "ログイン",
};
const mark = { signInPage: words };
type Step = Record<string, unknown> & { kind: "fill" | "click" };
const fill = (slot: string, field: string, change: object = {}): Step => ({
  kind: "fill",
  effect: "prepare",
  path: path(),
  fields: [{ slot, target: id(field) }],
  ...change,
});
const click = (button: string, purpose: string, change: object = {}): Step => ({
  kind: "click",
  path: path(),
  target: id(button),
  purpose,
  ...change,
});
const execute = (step: Step, value = secret, attemptId = "attempt-sign-in-page") =>
  command({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId,
      operationId: `operation-${++operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-1" },
      stepIndex: 0,
      step,
    },
    values:
      step.kind === "fill"
        ? (step["fields"] as { slot: string }[]).map(({ slot }) => ({
            slot,
            value,
            ...(slot === "password" ? { secret: "password" } : {}),
          }))
        : [],
  });
const typePassword = () => execute(fill("password", "inputField", mark));
const press = () => execute(click("go", "submit", mark));
const wait = (require: "writable" | "clickable", target: object) =>
  command({
    type: "login.await",
    readiness: { path: path(), require, targets: [target], signInPage: words },
    timeoutMs: 200,
  });
const signInShown = async () => {
  const observed = (await command({
    type: "login.observe",
    path: path(),
    targets: [id("emailInput")],
    signIn: true,
  })) as { signIn: Record<string, unknown> };
  return observed.signIn;
};
const newPassword = async () => {
  const shown = await signInShown();
  expect(shown).toMatchObject({ password: false, identifier: false });
  return shown["newPassword"] === true;
};

const header = `<header><nav><a href="/register">登録またはサインイン</a><h2>会員登録</h2>
  <button type="button">新規登録</button></nav></header>`;
const footer = `<footer><h2>メールマガジンに登録</h2><button type="button">登録</button></footer>`;
const rewards = `<div class="reward"><input type="checkbox" id="reward">
  <span>MyLenovo リワードに登録して特典を受け取る</span></div>`;
const passwordPage = `<div role="heading" aria-level="1">パスワードを入力</div>
  <label for="inputField">パスワード</label>
  <input type="password" id="inputField" autocomplete="new-password">
  <button type="button" id="show" aria-label="パスワードを表示"></button>
  <div><input type="checkbox" id="stay"><label for="stay">ログイン状態を保持する</label></div>
  ${rewards}
  <button type="button" id="go" disabled>ログイン</button>`;

/** What the synthetic site did with the button's press. */
let submitted: string[];
/** Wires the page's own script: its button takes a click once something is typed. */
function wire(): void {
  const input = document.querySelector<HTMLInputElement>("#inputField");
  const go = document.querySelector<HTMLButtonElement>("#go");
  input?.addEventListener("input", () => {
    if (go) go.disabled = input.value === "";
  });
  go?.addEventListener("click", () => {
    submitted.push(input?.value ?? "");
    if (input?.value !== secret && !document.querySelector("#wrong"))
      input?.insertAdjacentHTML("afterend", `<p id="wrong" role="alert">正しくありません</p>`);
  });
  document.querySelector("form")?.addEventListener("submit", (event) => event.preventDefault());
}
async function open(body: string, title = "ログイン | Example Japan"): Promise<void> {
  submitted = [];
  document.title = title;
  document.body.innerHTML = body;
  wire();
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(200);
}
const main = (html: string) => `${header}<main id="main">${html}</main>${footer}`;
const input = () => document.querySelector<HTMLInputElement>("#inputField")!;

describe("the page after the account's username whose field is marked new-password (#2334)", () => {
  it("signs in after the page changed in place, once its button takes a click", async () => {
    await open(
      main(`<div role="heading" aria-level="1">ログイン</div><input type="email" id="emailInput">
        <button type="button" id="next">次に進む</button>`),
    );
    document.querySelector("#next")!.addEventListener("click", () => {
      document.querySelector("#main")!.innerHTML = passwordPage;
      wire();
    });
    expect(await execute(fill("username", "emailInput"), "taro@example.test")).toMatchObject({
      ok: true,
    });
    expect(await execute(click("next", "advance"))).toMatchObject({ ok: true });
    expect(input()).toBeTruthy();
    expect(await newPassword()).toBe(true);
    expect(await wait("writable", id("inputField"))).toEqual({ ok: true });
    // Before anything is typed the button takes no click, which its wait names.
    expect(await wait("clickable", id("go"))).toEqual({
      ok: false,
      reason: "timeout",
      miss: "not-clickable",
    });
    expect(await typePassword()).toMatchObject({ ok: true, mutation: "possible" });
    expect(input().value).toBe(secret);
    expect(await wait("clickable", id("go"))).toEqual({ ok: true });
    expect(await press()).toMatchObject({ ok: true, mutation: "possible" });
    expect(submitted).toEqual([secret]);
  });

  it("shows that the site refused the password, with the field still there", async () => {
    await open(main(passwordPage));
    const state = () => command({ type: "login.state", fields: [id("inputField")] });
    expect(await execute(fill("password", "inputField", mark), "not-the-secret")).toMatchObject({
      ok: true,
    });
    expect(await state()).toMatchObject({ ok: true, signs: { alert: false } });
    expect(await press()).toMatchObject({ ok: true });
    expect(submitted).toEqual(["not-the-secret"]);
    expect(await state()).toMatchObject({ ok: true, signs: { alert: true } });
  });

  it("says that a modal dialog without the sign-in fields is open over them", async () => {
    await open(main(passwordPage));
    const state = () => command({ type: "login.state", own: [id("inputField")] });
    expect(await state()).not.toHaveProperty("modal");
    const dialog = document.createElement("dialog");
    dialog.textContent = "Approve the sign-in on your phone";
    document.body.append(dialog);
    expect(await state()).not.toHaveProperty("modal");
    dialog.showModal();
    expect(await state()).toMatchObject({ ok: true, modal: true });
    // The sign-in form's own dialog is none.
    dialog.append(input());
    expect(await state()).not.toHaveProperty("modal");
    dialog.remove();
  });

  it("describes the page with the field, so the service is asked about it", async () => {
    await open(main(passwordPage));
    const described = (await command({ type: "login.extract", page: "login", shown: true })) as {
      observation?: { candidates: Record<string, unknown>[] };
    };
    expect(described.observation?.candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: "password",
          autocomplete: "new-password",
          label: "パスワード",
          target: id("inputField"),
          signInPage: words,
        }),
        expect.objectContaining({ role: "button", label: "ログイン", target: id("go") }),
      ]),
    );
  });

  it("reads a form, an English page and one without a heading as well", async () => {
    const form = (submit: string, over = "") =>
      `${over}<form><input type="password" id="inputField" autocomplete="new-password">
        <button id="go">${submit}</button></form>`;
    for (const [body, title] of [
      [form("Log in", "<h1>Enter your password</h1>"), "Sign in - Example"],
      [form("Sign in"), ""],
      [form("ログイン", `<p>taro@example.test</p>`), "Example"],
    ]) {
      // eslint-disable-next-line no-await-in-loop
      await open(main(body!), title);
      // eslint-disable-next-line no-await-in-loop
      expect(await newPassword(), body).toBe(true);
      uninstall?.();
      sent.length = 0;
      listeners.length = 0;
    }
  });
});

describe("the whole site around that page", () => {
  const slots = [builtInLoginSlots.username, builtInLoginSlots.password];
  /** Describes the page as the service gets it. */
  const describePage = async () => {
    const described = (await command({ type: "login.extract", page: "login", shown: true })) as {
      observation?: unknown;
    };
    return v.parse(loginObservationSchema, described.observation);
  };
  const awaitStep = (step: LoginStep) =>
    command({ type: "login.await", readiness: loginReadiness(step), timeoutMs: 200 });
  /** Plans the shown page as a model would, by the service's own check. */
  async function learn(filled: LoginStep[], slot: string, label: string, purpose: string) {
    const observation = await describePage();
    const idOf = (test: (candidate: (typeof observation.candidates)[number]) => boolean) =>
      observation.candidates.find(test)!.id;
    const after = advancesUsername(filled);
    expect(signInPassword(observation) !== undefined).toBe(after);
    const planned = validateGeneratedPage(
      observation,
      slots,
      {
        fields: [
          {
            slot,
            candidate: idOf(({ role }) => role === (slot === "password" ? "password" : "email")),
          },
        ],
        action: {
          candidate: idOf((candidate) => candidate.label === label),
          purpose: purpose as "advance" | "submit",
        },
      },
      filled.length === 0,
      undefined,
      false,
      after,
    );
    if (!planned.ok) throw new Error(planned.reason);
    return planned.plan.steps;
  }

  it.each([
    ["Japanese", japanese],
    ["English", english],
  ])("is learned and signed in to: %s", async (_, texts) => {
    await open(siteBody(addressPart));
    document.querySelector("#next")!.addEventListener("click", () => {
      document.querySelector(".app")!.innerHTML = passwordPart(texts);
      wire();
    });
    const first = await learn([], "username", "次に進む", "advance");
    for (const step of first)
      // eslint-disable-next-line no-await-in-loop
      expect(await execute(step as Step, "taro@example.test")).toMatchObject({ ok: true });
    // The footer's own address field shows too, which a login that typed one goes past.
    expect(await signInShown()).toMatchObject({ password: false, newPassword: true });

    const learned = await learn(first, "password", texts.submit, "submit");
    // The service stores the steps as a recipe, and a later login reads them from it.
    const stored: LoginRecipe = parseLoginRecipe(
      JSON.parse(
        JSON.stringify({
          version: 1,
          id: "gen-synthetic-site",
          revision: 2,
          origin: "https://account.example.test",
          pageKind: "sign-in",
          slots: ["username", "password"],
          steps: [...first, ...learned],
          maxSubmissions: 2,
        }),
      ),
    );
    const [fillStep, clickStep] = stored.steps.slice(-2) as [LoginStep, LoginStep];
    for (const step of [fillStep, clickStep])
      expect(step).toMatchObject({
        signInPage: { heading: texts.heading, field: texts.password, button: texts.submit },
      });

    expect(await awaitStep(fillStep)).toEqual({ ok: true });
    expect(await awaitStep(clickStep)).toMatchObject({ ok: false, miss: "not-clickable" });
    expect(await execute(fillStep as Step)).toMatchObject({ ok: true, mutation: "possible" });
    expect(await awaitStep(clickStep)).toEqual({ ok: true });
    expect(await execute(clickStep as Step)).toMatchObject({ ok: true, mutation: "possible" });
    expect(submitted).toEqual([secret]);
    // Nothing went into the site's own fields.
    for (const other of ["#commonHeaderSearch", "#common-footer-email"])
      expect(document.querySelector<HTMLInputElement>(other)!.value).toBe("");
    expect(document.querySelector<HTMLInputElement>("#rewards")!.checked).toBe(false);
  });
});

const field = (label = "", more = "") =>
  `${label}<input type="password" id="inputField" autocomplete="new-password">${more}`;
const form = (inner: string, button = "Log in") =>
  `<form>${inner}<button id="go">${button}</button></form>`;

describe("a page that may create an account or set a password", () => {
  it.each<[string, string, string?]>([
    [
      "Mozilla's sign-up",
      `<h1>Create a password</h1>${form(field(`<label for="inputField">Password</label>`), "Create account")}`,
    ],
    ["Firebase's sign-up", `<h1>Create account</h1>${form(field(), "Save")}`],
    ["one with a button that signs in too", `<h1>Create a password</h1>${form(field())}`],
    ["one whose title creates an account", form(field()), "Create account - Example"],
    [
      "one whose label sets a password",
      form(field("<label for=inputField>Choose a password</label>")),
    ],
    [
      "one whose placeholder does",
      form(field().replace("id=", `placeholder="新しいパスワード" id=`)),
    ],
    [
      "one with the rules of a new password beside it",
      form(field("", "<p>At least 8 characters</p>")),
    ],
    [
      "one whose form offers to register",
      form(field("", `<button type="button">Sign up</button>`)),
    ],
    [
      "a confirmation field",
      form(field("", `<input type="password" autocomplete="new-password">`)),
    ],
    ["a confirmation field elsewhere", `${form(field())}<input type="password">`],
    ["a code field", form(field("", `<input autocomplete="one-time-code">`))],
    ["a name", form(field("", `<input autocomplete="name">`))],
    ["an email address to type", form(field(`<input type="email" name="email">`))],
    ["a choice", form(field("", `<select><option>JP</option></select>`))],
    ["a button that only goes on", form(field(), "Continue")],
    ["a button that registers and signs in", form(field(), "登録してログイン")],
    ["a button in another language", form(field(), "Se connecter")],
    ["two buttons that sign in", form(field("", `<button type="button">Log in</button>`))],
    ["a button before the field", `<form><button id="go">Log in</button>${field()}</form>`],
    [
      "a sign-in button in the page's header alone",
      `<header><button>Log in</button></header>${field()}`,
    ],
  ])("is no page to go on at, nor to type into: %s", async (_, body, title = "Example") => {
    await open(`<main>${body}</main>`, title);
    const observed = (await command({
      type: "login.observe",
      path: path(),
      targets: [],
      signIn: true,
    })) as { signIn: Record<string, unknown> };
    expect(observed.signIn).not.toHaveProperty("newPassword");
    // A stored step meets the page: its wait ends with its own reason, and nothing is typed.
    expect(await wait("writable", id("inputField"))).toEqual({
      ok: false,
      reason: "timeout",
      miss: "not-sign-in",
    });
    expect(await typePassword()).toMatchObject({
      ok: false,
      reason: "structural-mismatch",
      detail: "not-sign-in",
      mutation: "none",
    });
    expect(input().value).toBe("");
  });

  it("gets no more of a password once its words change while it is typed", async () => {
    await open(main(passwordPage));
    const heading = document.querySelector("#main [role=heading]")!;
    const seen: string[] = [];
    input().addEventListener("input", () => {
      seen.push(input().value);
      if (input().value.length === 3) heading.textContent = "パスワードを設定";
    });
    expect(await typePassword()).toMatchObject({
      ok: false,
      reason: "structural-mismatch",
      detail: "not-sign-in",
      mutation: "none",
    });
    expect(Math.max(...seen.map((value) => value.length))).toBe(3);
    expect(input().value).toBe("");
  });

  it("gets no press when its words change after the fill, and loses the password", async () => {
    await open(main(passwordPage));
    expect(await typePassword()).toMatchObject({ ok: true });
    document.querySelector("#main [role=heading]")!.textContent = "Create account";
    expect(await press()).toMatchObject({
      ok: false,
      reason: "structural-mismatch",
      detail: "not-sign-in",
      mutation: "none",
    });
    expect(submitted).toEqual([]);
    expect(input().value).toBe("");
    // A second try finds nothing the login typed, even once the page reads as before.
    document.querySelector("#main [role=heading]")!.textContent = "パスワードを入力";
    input().value = "typed by the person";
    document.querySelector<HTMLButtonElement>("#go")!.disabled = false;
    expect(await press()).toMatchObject({ ok: false, detail: "field-changed" });
    expect(submitted).toEqual([]);
    expect(input().value).toBe("typed by the person");
  });

  it("gets no press when its words change during the press", async () => {
    await open(main(passwordPage));
    expect(await typePassword()).toMatchObject({ ok: true });
    const go = document.querySelector<HTMLButtonElement>("#go")!;
    go.addEventListener("pointerdown", () => (go.textContent = "登録してログイン"));
    expect(await press()).toMatchObject({ ok: false, detail: "not-sign-in" });
    expect(submitted).toEqual([]);
    expect(input().value).toBe("");
  });

  it("loses the password when the wait for its button finds other words", async () => {
    await open(main(passwordPage));
    expect(await typePassword()).toMatchObject({ ok: true });
    document.querySelector("#go")!.textContent = "登録する";
    expect(await wait("clickable", id("go"))).toEqual({
      ok: false,
      reason: "timeout",
      miss: "not-sign-in",
    });
    expect(input().value).toBe("");
  });

  it("loses the password however the wait or the press for its button ends", async () => {
    const byText = { by: "text" as const, value: "ログイン" };
    const go = () => document.querySelector<HTMLButtonElement>("#go")!;
    const turn = () => {
      document.querySelector("#main [role=heading]")!.textContent = "Konto erstellen";
    };
    const pressed = (target: object) =>
      execute(click("go", "submit", { ...mark, target })) as Promise<{ ok: boolean }>;
    for (const [name, change, end] of [
      // A button located by its text is not found any more.
      ["missing", () => (go().textContent = "Weiter"), () => wait("clickable", byText)],
      ["missing at the press", () => (go().textContent = "Weiter"), () => pressed(byText)],
      ["disabled", () => (go().disabled = true), () => wait("clickable", id("go"))],
      [
        "a second password",
        () => input().insertAdjacentHTML("afterend", `<input type="password" id="again">`),
        () => pressed(id("go")),
      ],
      ["gone", () => go().remove(), () => wait("clickable", id("go"))],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop
      await open(main(passwordPage));
      // eslint-disable-next-line no-await-in-loop
      expect(await typePassword(), name).toMatchObject({ ok: true });
      turn();
      change();
      // eslint-disable-next-line no-await-in-loop
      expect(await end(), name).toMatchObject({ ok: false });
      expect(input().value, name).toBe("");
      expect(submitted, name).toEqual([]);
      uninstall?.();
      sent.length = 0;
      listeners.length = 0;
    }
  });

  it("keeps the password for the button's next try while the page stays as learned", async () => {
    await open(main(passwordPage));
    expect(await typePassword()).toMatchObject({ ok: true });
    const go = document.querySelector<HTMLButtonElement>("#go")!;
    go.disabled = true;
    expect(await wait("clickable", id("go"))).toMatchObject({ miss: "not-clickable" });
    expect(await press()).toMatchObject({ ok: false, detail: "target-missing" });
    expect(input().value).toBe(secret);
    go.disabled = false;
    expect(await press()).toMatchObject({ ok: true });
    expect(submitted).toEqual([secret]);
  });

  it("neither submits nor erases what the person typed after the fill", async () => {
    await open(main(passwordPage));
    expect(await typePassword()).toMatchObject({ ok: true });
    input().focus();
    await userEvent.keyboard("-mine");
    expect(input().value).toBe(`${secret}-mine`);
    expect(await press()).toMatchObject({ ok: false, detail: "field-changed" });
    expect(submitted).toEqual([]);
    document.querySelector("#main [role=heading]")!.textContent = "Create account";
    expect(await wait("clickable", id("go"))).toMatchObject({ miss: "not-sign-in" });
    expect(await press()).toMatchObject({ ok: false, detail: "not-sign-in" });
    expect(input().value).toBe(`${secret}-mine`);
  });

  it("is pressed though its button says at once that the sign-in goes on", async () => {
    await open(main(passwordPage));
    expect(await typePassword()).toMatchObject({ ok: true });
    const go = document.querySelector<HTMLButtonElement>("#go")!;
    go.addEventListener("mousedown", () => (go.textContent = "ログイン中"));
    expect(await press()).toMatchObject({ ok: true });
    expect(submitted).toEqual([secret]);
  });
});

describe("a page that says other words than its steps were learned with", () => {
  // None of these names an account or a password in words the rules know.
  it.each<[string, () => unknown]>([
    ["its title", () => (document.title = "Willkommen | Example Japan")],
    [
      "its heading",
      () => (document.querySelector("#main [role=heading]")!.textContent = "Los geht es"),
    ],
    ["its field", () => (document.querySelector("label")!.textContent = "Geheimwort")],
    ["its button", () => (document.querySelector("#go")!.textContent = "サインイン")],
  ])("gets no password, and loses one typed before: %s", async (_, change) => {
    await open(main(passwordPage));
    change();
    expect(await newPassword()).toBe(true);
    expect(await wait("writable", id("inputField"))).toEqual({
      ok: false,
      reason: "timeout",
      miss: "other-words",
    });
    expect(await typePassword()).toMatchObject({ ok: false, detail: "not-sign-in" });
    expect(input().value).toBe("");
    uninstall?.();
    sent.length = 0;
    listeners.length = 0;
    await open(main(passwordPage));
    expect(await typePassword()).toMatchObject({ ok: true });
    change();
    expect(await press()).toMatchObject({ ok: false, detail: "not-sign-in", mutation: "none" });
    expect(submitted).toEqual([]);
    expect(input().value).toBe("");
  });
});
