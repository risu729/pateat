// A code page that opened directly starts a login at its recipe's `sent-code` or `totp`
// handler (ADR 0049 amendment of 2026-12-24): the document announces it only while the
// page asks for that code alone, and the code's fill compares the account the page shows.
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
const title = document.title;
let uninstall: (() => void) | undefined;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  replies.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
  document.title = title;
  history.replaceState(null, "", start);
});

const id = (value: string) => ({ by: "id" as const, value });
const path = "/ui/verify";
/** The first step on the sign-in page, and the code page's handlers of either kind. */
const firstStep = { path: "/ui/signin", require: "writable", targets: [id("username")] };
const handler = (kind: string, field = "code") => ({
  path,
  require: "writable",
  targets: [id(field)],
  button: id("go"),
  handler: kind,
});
const both = [firstStep, handler("sent-code"), handler("totp")];

const mailed = "We emailed a verification code to you.";
const app = "Enter the code from your authenticator app.";
const codeInputWith = (attributes: string) =>
  `<input id="code" autocomplete="one-time-code" inputmode="numeric" ${attributes}>`;
const codeInput = codeInputWith("");
/** A code's six one-digit inputs, the one at `filled` holding a digit. */
const split = (filled?: number) =>
  Array.from(
    { length: 6 },
    (_, index) =>
      `<input id="${index ? `digit${index}` : "code"}" maxlength="1" inputmode="numeric"${index === filled ? ' value="4"' : ""}>`,
  ).join("");
const buttonWith = (attributes: string) =>
  `<button id="go" type="button" ${attributes}>Verify</button>`;
const button = buttonWith("");
const codePage = ({ words = mailed, input = codeInput, press = button, extra = "" } = {}) =>
  `<main><form><p>${words}</p>${input}${press}</form>${extra}</main>`;

/** The starts the page announced once it was told what a login could start at. */
async function show(html: string, starts: unknown[] = both, prepare?: () => void) {
  history.replaceState(null, "", path);
  document.body.innerHTML = html;
  prepare?.();
  replies.push(
    () => ({ ok: false, reason: "form-not-ready", starts }),
    () => ({ ok: true }),
  );
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(300);
  return announced();
}
/** Sends the page one of the worker's commands and answers its reply. */
async function ask(message: Record<string, unknown>) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const answer: { value?: unknown } = {};
  for (const listener of listeners)
    listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, (value) => {
      answer.value = value;
    });
  for (let tick = 0; tick < 100 && answer.value === undefined; tick += 1)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(100);
  return answer.value;
}
const watchCode = (field = "code") =>
  ask({
    type: "login.sent-code.watch",
    path: observedPath(path),
    target: id(field),
    timeoutMs: 60_000,
  });
/** One step of a login that started at the page's code handler. */
const execute = (step: Record<string, unknown>, rest: Record<string, unknown>) =>
  ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-code",
      operationId: `operation-${String(step["kind"])}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-code" },
      stepIndex: step["kind"] === "fill" ? 2 : 3,
      step: { path: observedPath(path), ...step },
    },
    ...rest,
  });
const fillCode = (kind: "sent-code" | "totp" | "step-totp", field = "code") => {
  const slot = kind === "step-totp" ? "totp" : kind;
  return execute(
    { kind: "fill", effect: "prepare", fields: [{ slot, target: id(field) }] },
    {
      values: [{ slot, value: "482913", secret: "otp" }],
      code: { submit: id("go") },
      account: { username: "person@example.com" },
      codeStart: kind,
    },
  );
};
const pressCode = (kind: "sent-code" | "totp" | "step-totp") =>
  execute({ kind: "click", target: id("go"), purpose: "submit" }, { values: [], codeStart: kind });
const announced = () => sent.flatMap((message) => (message["start"] ? [message["start"]] : []));

describe("a page that shows a code handler alone (ADR 0049 amendment of 2026-12-24)", () => {
  it.each([
    ["sent-code", mailed],
    ["sent-code", "確認コードをメールで送信しました。"],
    ["totp", app],
    ["totp", "認証アプリに表示されたコードを入力してください。"],
    ["sent-code", "Enter the code we emailed in order to sign in."],
    [
      "totp",
      "Go to your authentication app. Enter the 6-digit code for this account from the two-factor authentication app that you set up.",
    ],
  ])("announces a start at its %s handler where it says: %s", async (kind, words) => {
    expect(await show(codePage({ words }))).toEqual([{ path, handler: kind }]);
  });

  it("announces a start on JAL's page (#2063)", async () => {
    const name = "JAL | ワンタイムパスワード入力";
    const page = `<main><h1>${name}</h1><form>
      <p>ワンタイムパスワードをt***@example.com宛に送りました。 ワンタイムパスワードが届かない場合は、会員ご本人様よりお問い合わせください。</p>
      ${codeInput}<button id="go" type="button">送信</button></form>
      <p>一定時間、画面操作がされない場合は、再度ログインが必要となります。</p>
      <p>通知先の設定にかかわらずSMSによる通知を行う場合がございます。</p></main>`;
    const titled = () => {
      document.title = name;
    };
    expect(await show(page, both, titled)).toEqual([{ path, handler: "sent-code" }]);
  });

  it("announces a start while its button waits for the code", async () => {
    const press = '<button id="go" type="button" disabled>Verify</button>';
    expect(await show(codePage({ press }))).toEqual([{ path, handler: "sent-code" }]);
  });

  it("announces a start at a handler without a button", async () => {
    const { button: _button, ...bare } = handler("sent-code");
    expect(await show(codePage({ press: "" }), [firstStep, bare])).toEqual([
      { path, handler: "sent-code" },
    ]);
  });

  it("announces a start beside inputs that take no text", async () => {
    const extra = '<label><input type="checkbox"> Trust this browser</label><input type="hidden">';
    expect(await show(codePage({ extra }))).toEqual([{ path, handler: "sent-code" }]);
  });

  it("announces a start for a code split into one input per digit", async () => {
    expect(await show(codePage({ input: split() }))).toEqual([{ path, handler: "sent-code" }]);
  });

  it("announces a start once the page empties the field", async () => {
    expect(
      await show(codePage(), both, () => {
        document.querySelector<HTMLInputElement>("#code")!.value = "4829";
      }),
    ).toEqual([]);
    document.querySelector<HTMLInputElement>("#code")!.value = "";
    document.querySelector("main")!.append(document.createElement("hr"));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(announced()).toEqual([{ path, handler: "sent-code" }]);
  });
});

describe("a code page named by its number inputs (ADR 0027 amendment of 2026-12-25)", () => {
  const boxes = (locked = 0, count = 6) =>
    `<input type="number">`.repeat(count - locked) +
    `<input type="number" disabled>`.repeat(locked);
  const byBoxes = (value: "6" | "8" = "6") => ({
    ...handler("totp"),
    targets: [{ by: "code-boxes" as const, value }],
  });

  it("announces a start", async () => {
    expect(await show(codePage({ words: app, input: boxes() }), [firstStep, byBoxes()])).toEqual([
      { path, handler: "totp" },
    ]);
  });

  it("announces a start beside an input nobody sees", async () => {
    const input = `${boxes()}<input type="number" style="opacity:0">`;
    expect(await show(codePage({ words: app, input }), [firstStep, byBoxes()])).toEqual([
      { path, handler: "totp" },
    ]);
  });

  it("announces none while the page locks the inputs after the first", async () => {
    const html = codePage({ words: app, input: boxes(5) });
    expect(await show(html, [firstStep, byBoxes()])).toEqual([]);
  });

  it("announces none while the page locks two of eight", async () => {
    const html = codePage({ words: app, input: boxes(2, 8) });
    expect(await show(html, [firstStep, byBoxes("8")])).toEqual([]);
  });
});

describe("a code page that announces no start (ADR 0049 amendment of 2026-12-24)", () => {
  it.each<[string, Parameters<typeof codePage>[0]]>([
    ["says nothing of where the code comes from", { words: "Enter the code." }],
    ["holds a code already", { input: codeInputWith('value="482913"') }],
    ["holds a digit in the first box of a split code", { input: split(0) }],
    ["holds a digit in the last box of a split code", { input: split(5) }],
    ["has a field that takes no typing", { input: codeInputWith("readonly") }],
    ["shows a text input beside a split code", { input: split(), extra: '<input type="text">' }],
    ["shows a search box", { extra: '<input type="search" aria-label="Search">' }],
    ["shows another text input in its form", { press: `<input type="text">${button}` }],
    ["shows a text area", { extra: "<textarea></textarea>" }],
    ["shows an amount in its form", { words: `${mailed} Total: ¥1,000` }],
    ["shows an amount outside its form", { extra: "<aside>お支払い 1,000円</aside>" }],
    ["shows an amount in 万円", { extra: "<p>10万円</p>" }],
    ["shows an amount after a euro sign", { extra: "<p>€500.00</p>" }],
    ["shows an amount before a currency's code", { extra: "<p>500 USD</p>" }],
    ["shows an amount after a currency's code", { extra: "<p>JPY 5,000</p>" }],
    ["shows an amount in a read-only input", { extra: '<input value="¥5,000" readonly>' }],
    [
      "shows an amount after much other text",
      { extra: `<p>${"word ".repeat(4_000)}</p><p>¥1,000</p>` },
    ],
    [
      "says its code changes the address",
      { words: "To change your email address, enter the code we emailed" },
    ],
    [
      "says its code approves a transfer",
      { words: "Enter the code we emailed to approve the transfer to Taro" },
    ],
    [
      "says in Japanese that its code approves a transfer",
      { words: "送金を承認するため、メールで送信したコードを入力してください" },
    ],
    [
      "has a first-level heading of a payment over the code's own heading",
      { words: `${mailed}</p><h2>Code</h2><p>`, extra: "<h1>Confirm your payment</h1>" },
    ],
    ["has a button that places an order", { press: button.replace("Verify", "注文を確定") }],
    ["shows no button", { press: "" }],
    ["hides its button", { press: buttonWith('style="display:none"') }],
  ])("while it %s", async (_, parts) => {
    expect(await show(codePage(parts))).toEqual([]);
  });

  it("while its title names a transfer", async () => {
    const titled = () => {
      document.title = "送金の確認";
    };
    expect(await show(codePage(), both, titled)).toEqual([]);
  });

  it.each([
    ["sent-code", app],
    ["totp", mailed],
  ])(
    "where its words name the source the recipe's %s handler does not take",
    async (kind, words) => {
      expect(await show(codePage({ words }), [firstStep, handler(kind)])).toEqual([]);
    },
  );
});

// JAL's mailed code goes into the input that its password page has too (#2063).
describe("a code page whose input is another layout's step's (ADR 0049 of 2026-12-24)", () => {
  const field = "LB_input-password";
  const shared = (words: string, extra = "", type = 'autocomplete="one-time-code"') =>
    codePage({
      words,
      input: `<input id="${field}" ${type}>`,
      press: '<button id="go" type="button">送信</button>',
      extra,
    });
  const send = { by: "text" as const, value: "送信" };
  const code = handler("sent-code", field);
  const passwordStep = {
    path,
    require: "writable",
    targets: [id(field)],
  };

  it.each<[string, Record<string, unknown>]>([
    ["a first step", passwordStep],
    ["a later step", { ...passwordStep, later: true }],
    ["a later step with its button", { ...passwordStep, later: true, targets: [id(field), send] }],
  ])("announces the handler, not %s with the same input", async (_, step) => {
    expect(await show(shared("確認コードをメールで送信しました。"), [step, code])).toEqual([
      { path, handler: "sent-code" },
    ]);
  });

  it("announces the step while the page does not say a code was sent", async () => {
    const page = shared("パスワードを入力してください。", "", 'type="password"');
    expect(await show(page, [passwordStep, code])).toEqual([{ path }]);
  });

  it("announces another first step that shows beside the code page", async () => {
    // Two pages in one: a step with inputs of its own is still what the page asks for.
    const pick = { path, require: "clickable", targets: [id("use-other")] };
    const extra = '<button id="use-other" type="button">Sign in</button>';
    expect(await show(shared("確認コードをメールで送信しました。", extra), [pick, code])).toEqual([
      { path },
    ]);
  });

  it.each([
    ["an email", 'name="email" autocomplete="off"', "Email"],
    ["a username", 'name="username"', "Username"],
  ])("announces the first step of a page that asks for %s to send a code to", async (_, ...own) => {
    const [attributes, label] = own;
    const page = codePage({
      words: "Enter your email and we'll send you a verification code",
      input: `<label for="code">${label}</label><input id="code" ${attributes}>`,
    });
    const first = { path, require: "writable", targets: [id("code")], signIn: [id("code")] };
    expect(await show(page, [first, handler("sent-code")])).toEqual([{ path }]);
  });

  describe("the code's fill of a login that started there", () => {
    /** `account` shows above the field, `header` in the page's own header. */
    async function fill(account: string, header = "") {
      const words = `確認コードをメールで送信しました。</p><p>${account}`;
      const shown = `<header>${header}</header>`;
      expect(await show(shared(words, shown), [passwordStep, code])).toEqual([
        { path, handler: "sent-code" },
      ]);
      expect(await watchCode(field)).toEqual({ ok: true });
      return fillCode("sent-code", field);
    }
    const typed = () => document.querySelector<HTMLInputElement>(`#${field}`)!.value;

    it("types the code while the page shows the item's own address", async () => {
      expect(await fill("person@example.com")).toMatchObject({ ok: true });
      expect(typed()).toBe("482913");
    });

    it.each([
      ["beside the field", "other@example.com", ""],
      // As a passkey handler's press compares it: the site may be signed in as another.
      ["in the page's header", "", "Signed in as other@example.com"],
    ])("types nothing and answers wrong-account with another address %s", async (_, ...page) => {
      const answer = await fill(...page);
      expect(answer).toMatchObject({ ok: false, reason: "wrong-account", mutation: "none" });
      expect(answer).not.toHaveProperty("switchable");
      expect(typed()).toBe("");
    });
  });
});

describe("a code page that changed since its login started (ADR 0049 of 2026-12-24)", () => {
  const field = () => document.querySelector<HTMLInputElement>("#code")!;
  /** Adds this to the page beside the code's form. */
  const add = (html: string) => () =>
    document.querySelector("main")!.insertAdjacentHTML("beforeend", html);
  const says = (words: string) => () => {
    document.querySelector("form p")!.textContent = words;
  };
  /** A page announced at its handler of this kind, and how often its button was pressed. */
  async function started(kind: "sent-code" | "totp") {
    expect(await show(codePage({ words: kind === "totp" ? app : mailed }))).toEqual([
      { path, handler: kind },
    ]);
    if (kind === "sent-code") expect(await watchCode()).toEqual({ ok: true });
    const pressed = vi.fn();
    document.querySelector("#go")!.addEventListener("click", pressed);
    return pressed;
  }
  const amount = add("<p>¥1,000</p>");

  it.each<["sent-code" | "totp", string, () => void, string]>([
    ["sent-code", "an amount was added", amount, "code-page"],
    ["totp", "an amount was added", amount, "code-page"],
    ["sent-code", "another text input was added", add('<input type="text">'), "code-page"],
    [
      "sent-code",
      "it came to approve a transfer",
      says("Enter the code we emailed to approve the transfer to Taro"),
      "code-page",
    ],
    ["totp", "its heading came to name a payment", add("<h1>Your payment</h1>"), "code-page"],
    [
      "totp",
      "a digit was typed",
      () => {
        field().value = "4";
      },
      "code-typed",
    ],
    ["totp", "it names no app any more", says("Enter the code."), "code-unnamed"],
  ])("gets no %s once %s", async (kind, _, change, detail) => {
    await started(kind);
    change();
    const before = field().value;
    expect(await fillCode(kind)).toMatchObject({
      ok: false,
      reason: "value-mismatch",
      detail,
      mutation: "none",
    });
    expect(field().value).toBe(before);
  });

  it.each(["sent-code", "totp"] as const)(
    "gets its button pressed after the %s only while it stays as it was",
    async (kind) => {
      const pressed = await started(kind);
      expect(await fillCode(kind)).toMatchObject({ ok: true });
      expect(field().value).toBe("482913");
      expect(await pressCode(kind)).toMatchObject({ ok: true });
      expect(pressed).toHaveBeenCalledOnce();
    },
  );

  // As OpenAI's page does (#1670): once the field is left, its form library submits the form with
  // a hidden button of its own, cancels that and takes the button out again.
  it("gets its button pressed after a code whose field the page checks as it is left", async () => {
    const pressed = await started("sent-code");
    const form = field().form!;
    const submits = vi.fn((submitted: Event) => submitted.preventDefault());
    form.addEventListener("submit", submits);
    field().addEventListener("focusout", () => {
      const check = document.createElement("button");
      check.hidden = check.formNoValidate = true;
      form.append(check);
      form.requestSubmit(check);
      check.remove();
    });
    expect(await fillCode("sent-code")).toMatchObject({ ok: true });
    expect(submits).toHaveBeenCalledOnce();
    expect(await pressCode("sent-code")).toMatchObject({ ok: true });
    expect(pressed).toHaveBeenCalledOnce();
  });

  it.each(["sent-code", "totp"] as const)(
    "gets no press after the %s once an amount was added",
    async (kind) => {
      const pressed = await started(kind);
      expect(await fillCode(kind)).toMatchObject({ ok: true });
      amount();
      expect(await pressCode(kind)).toMatchObject({
        ok: false,
        reason: "structural-mismatch",
        detail: "code-page",
        mutation: "none",
      });
      expect(pressed).not.toHaveBeenCalled();
    },
  );
});

describe("a code page the person's choice of its address led to (ADR 0092 of 2026-12-24)", () => {
  // It need not say that a code was sent, but it asks for nothing more than a sign-in's code.
  const field = () => document.querySelector<HTMLInputElement>("#code")!;
  const words = "ワンタイムパスワードを入力してください。";
  const chosen = (by: "login" | "person") => ({ codeChosen: by });
  const fill = (by: "login" | "person") =>
    execute(
      { kind: "fill", effect: "prepare", fields: [{ slot: "sent-code", target: id("code") }] },
      {
        values: [{ slot: "sent-code", value: "482913", secret: "otp" }],
        code: { submit: id("go") },
        ...chosen(by),
      },
    );
  const press = (by: "login" | "person") =>
    execute({ kind: "click", target: id("go"), purpose: "submit" }, { values: [], ...chosen(by) });
  async function open(page: Parameters<typeof codePage>[0] = {}) {
    await show(codePage({ words, ...page }));
    expect(await watchCode()).toEqual({ ok: true });
    const pressed = vi.fn();
    document.querySelector("#go")!.addEventListener("click", pressed);
    return pressed;
  }

  it("gets the code and its button pressed", async () => {
    const pressed = await open();
    expect(await fill("person")).toMatchObject({ ok: true });
    expect(field().value).toBe("482913");
    expect(await press("person")).toMatchObject({ ok: true });
    expect(pressed).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "changes the address",
      { words: "メールアドレスの変更のため、確認コードを入力してください。" },
    ],
    ["shows an amount", { extra: "<p>¥1,000</p>" }],
    ["asks for something else too", { extra: '<input type="text">' }],
  ])("gets no code where the page %s", async (_, page) => {
    await open(page);
    expect(await fill("person")).toMatchObject({
      ok: false,
      reason: "value-mismatch",
      detail: "code-page",
      mutation: "none",
    });
    expect(field().value).toBe("");
  });

  it("gets no press once the page shows an amount", async () => {
    const pressed = await open();
    expect(await fill("person")).toMatchObject({ ok: true });
    document.querySelector("main")!.insertAdjacentHTML("beforeend", "<p>¥1,000</p>");
    expect(await press("person")).toMatchObject({ ok: false, detail: "code-page" });
    expect(pressed).not.toHaveBeenCalled();
  });
});

describe("a code page and a sign-in form swapped in place (ADR 0049 of 2026-12-24)", () => {
  const signIn = '<main><form><input id="username"></form></main>';
  const starts = [{ ...firstStep, path }, handler("sent-code")];
  /** The page's announcements once each was refused until its retries ran out. */
  async function refused(html: string) {
    replies.push(...Array.from({ length: 9 }, () => () => refusal));
    await show(html, starts);
    await vi.advanceTimersByTimeAsync(5_000);
    return announced();
  }
  const refusal = { ok: false, reason: "form-not-ready", starts };
  const swap = async (html: string) => {
    document.body.innerHTML = html;
    await vi.advanceTimersByTimeAsync(300);
  };

  it("announces the form that takes the place of a refused code page", async () => {
    const before = await refused(codePage());
    expect(before).toEqual(Array.from({ length: 4 }, () => ({ path, handler: "sent-code" })));
    await swap(signIn);
    expect(announced().slice(before.length)).toEqual([{ path }]);
  });

  it("announces no code page that takes the place of a refused form", async () => {
    const before = await refused(signIn);
    expect(before).toEqual(Array.from({ length: 4 }, () => ({ path })));
    await swap(codePage());
    await vi.advanceTimersByTimeAsync(5_000);
    expect(announced()).toEqual(before);
  });
});

describe("the code of a login whose first step types it alone (ADR 0049 of 2027-01-01)", () => {
  const field = () => document.querySelector<HTMLInputElement>("#code")!;

  it.each<[string, Parameters<typeof codePage>[0]]>([
    ["names an authenticator app", { words: app }],
    ["says nothing of where the code comes from", { words: "Enter the code." }],
    ["shows a search box", { words: app, extra: '<input type="search" aria-label="Search">' }],
    [
      "shows a price in its footer",
      { words: app, extra: "</main><footer><p>Plans from $5</p></footer><main>" },
    ],
    ["has its button in another form", { words: app, press: `</form><form>${button}` }],
  ])("goes in, and its button is pressed, where the page %s", async (_, parts) => {
    await show(codePage(parts), []);
    const pressed = vi.fn();
    document.querySelector("#go")!.addEventListener("click", pressed);
    expect(await fillCode("step-totp")).toMatchObject({ ok: true });
    expect(field().value).toBe("482913");
    expect(await pressCode("step-totp")).toMatchObject({ ok: true });
    expect(pressed).toHaveBeenCalledOnce();
  });

  it.each<[string, Parameters<typeof codePage>[0], string]>([
    ["says it mailed the code", { words: mailed }, "code-sent"],
    ["approves a transfer", { words: `${app} Approve the transfer to Taro.` }, "code-page"],
    ["shows an amount beside it", { words: `${app} Total: ¥5,000` }, "code-page"],
    ["names another person", { words: app, extra: "<h2>other@example.com</h2>" }, ""],
  ])("stays out where the page %s", async (_, parts, detail) => {
    await show(codePage(parts), []);
    expect(await fillCode("step-totp")).toMatchObject({
      ok: false,
      mutation: "none",
      ...(detail ? { detail } : { reason: "wrong-account" }),
    });
    expect(field().value).toBe("");
  });

  it("gets no press once the page shows an amount", async () => {
    await show(codePage({ words: app }), []);
    expect(await fillCode("step-totp")).toMatchObject({ ok: true });
    document.querySelector("form")!.insertAdjacentHTML("beforeend", "<p>¥5,000</p>");
    expect(await pressCode("step-totp")).toMatchObject({ ok: false, detail: "code-page" });
  });
});
