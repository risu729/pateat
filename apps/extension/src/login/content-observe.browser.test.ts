import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signsInWithPasskey, type LoginObservation } from "@pateat/contracts";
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
    return { ok: false, reason: "stale-document" };
  },
}));

let uninstall: (() => void) | undefined;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
});

/** The page's answer to a `login.observe` with these targets and flags. */
async function observe(command: Record<string, unknown>) {
  const token = sent.find((message) => typeof message["token"] === "string")?.["token"];
  let answer: unknown;
  for (const listener of listeners)
    listener(
      { version: 1, type: "login.observe", token, path: location.pathname, ...command },
      { id: "synthetic-extension" },
      (value) => (answer = value),
    );
  return answer as { targets: string[] };
}

describe("login.observe's hidden flags (ADR 0037 amendment of 2026-10-22)", () => {
  it("counts a hidden copy only for a target flagged hidden, as a marker", async () => {
    document.body.innerHTML = `<header><a name="account" href="/account">Account</a></header>
      <div hidden><a name="account" href="/account">Account</a>
        <input name="pw" type="password"><input name="pw" type="password"></div>`;
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    const account = { by: "name", value: "account" };
    const pw = { by: "name", value: "pw" };
    expect(await observe({ targets: [account, pw], require: ["shown", "present"] })).toMatchObject({
      targets: ["unique", "missing"],
    });
    // A marker and the element it needs missing count every copy.
    expect(
      await observe({
        targets: [account, pw],
        require: ["shown", "present"],
        hidden: [true, true],
      }),
    ).toMatchObject({ targets: ["ambiguous", "ambiguous"] });
  });
});

describe("login.observe's markers while a login runs (ADR 0029 amendment of 2026-12-24)", () => {
  const logout = { by: "text", value: "ログアウト" };
  const command = { targets: [logout], require: ["shown"], links: [true], hidden: [true] };
  const header = '<header><a href="#out">ログアウト</a></header>';
  const read = async (html: string) => {
    document.body.innerHTML = header + html;
    uninstall ??= installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    return (await observe({ ...command, signingIn: true })).targets;
  };

  it("counts no marker on a page that asks where to send a one-time code", async () => {
    const page =
      "<h2>ワンタイムパスワード送付用メールアドレス選択</h2><input type=radio name=mail><a href=#>次へ</a>";
    expect(await read(page)).toEqual(["unusable"]);
    // Without a running login, as at a page's start, the marker shows as before.
    expect((await observe(command)).targets).toEqual(["unique"]);
    // Only a marker is refused, not another element read with it.
    const button = { by: "id", value: "contact" };
    document.querySelector("header")!.insertAdjacentHTML("beforeend", "<button id=contact>?");
    expect(
      (
        await observe({
          targets: [logout, button],
          require: ["shown", "shown"],
          links: [true, false],
          hidden: [true, true],
          signingIn: true,
        })
      ).targets,
    ).toEqual(["unusable", "unique"]);
  });

  it("counts no marker on a page that asks to enter the code, only with an input for it", async () => {
    const heading = "<h2>ワンタイムパスワードの入力</h2>";
    expect(await read(`${heading}<input id="form01" maxlength="6">`)).toEqual(["unusable"]);
    expect(await read(`${heading}<input type="password" maxlength="6">`)).toEqual(["unusable"]);
    expect(await read(`${heading}<input type="number">`)).toEqual(["unusable"]);
    expect(await read(heading + '<input maxlength="1">'.repeat(6))).toEqual(["unusable"]);
    expect(await read(heading)).toEqual(["unique"]);
    expect(await read(`${heading}<input autocomplete="username">`)).toEqual(["unique"]);
    expect(await read(`${heading}<input maxlength="6" hidden>`)).toEqual(["unique"]);
    expect(await read(`${heading}<input maxlength="6" disabled>`)).toEqual(["unique"]);
    expect(await read(`${heading}<input maxlength="6" readonly>`)).toEqual(["unique"]);
  });

  it("counts the marker on any other page", async () => {
    expect(await read("<h1>お客さまトップ</h1><input maxlength=6>")).toEqual(["unique"]);
    expect(await read("<h2>ワンタイムパスワードの送付先変更</h2>")).toEqual(["unique"]);
    // A single-page app may keep the code page's title once signed in.
    document.title = "ワンタイムパスワードの入力";
    expect(await read("<h1>お客さまトップ</h1><input>")).toEqual(["unique"]);
    document.title = "";
    expect(await read("<h2 hidden>確認コードの送信先を選択</h2>")).toEqual(["unique"]);
  });
});

describe("login.observe's sign-in inputs after an advance (ADR 0018)", () => {
  const field = { by: "data-test", value: "input__inner" };
  it("leaves out the recipe's own field the target finds alone", async () => {
    document.body.innerHTML = `<form><input id="email" autocomplete="username" aria-label="Email" data-test="input__inner"><button data-test="button">Continue</button></form>`;
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    expect(await observe({ targets: [field], require: ["writable"], signIn: true })).toMatchObject({
      targets: ["unique"],
      signIn: { password: false, identifier: false },
    });
  });
  it("counts a password input sharing the recipe's test attribute (issue #1413)", async () => {
    // JetBrains Account keeps the email input above the password input it adds, both
    // `data-test="input__inner"`: the target names neither alone.
    document.body.innerHTML = `<form><input id="email" autocomplete="username" aria-label="Email" data-test="input__inner"><input id="password" type="password" autocomplete="current-password" aria-label="Password" data-test="input__inner"><button data-test="button">Log in</button><button type="button">Forgot password?</button></form>`;
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    expect(await observe({ targets: [field], require: ["writable"], signIn: true })).toMatchObject({
      targets: ["ambiguous"],
      signIn: { password: true },
    });
  });
});

describe("login.observe's identifier that asks for the account (ADR 0026, 2026-11-20)", () => {
  const read = async (html: string) => {
    document.body.innerHTML = html;
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    return observe({ targets: [], signIn: true });
  };
  it("counts an email input that is the page's only input, as an email-first page", async () => {
    expect(
      await read(
        `<form><input type="email" aria-label="Work email"><button>Continue</button></form>`,
      ),
    ).toMatchObject({ signIn: { identifier: true, signInIdentifier: true } });
  });
  it("counts an identifier input with a password input in its form", async () => {
    expect(
      await read(
        `<input type="search" aria-label="Search"><form><input autocomplete="username" aria-label="User"><input type="password" aria-label="Password"><button>Sign in</button></form>`,
      ),
    ).toMatchObject({ signIn: { identifier: true, signInIdentifier: true } });
  });
  it("leaves out an email input beside the page's other inputs, as a newsletter field", async () => {
    expect(
      await read(
        `<input type="search" aria-label="Search"><footer><form><input type="email" aria-label="Newsletter"><button>Subscribe</button></form></footer>`,
      ),
    ).toMatchObject({ signIn: { identifier: true, signInIdentifier: false } });
  });
});

describe("login.observe's page that shows no text yet (ADR 0026, 2026-11-20)", () => {
  const read = async (html: string) => {
    document.body.innerHTML = html;
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    return observe({ targets: [], signIn: true });
  };
  it("reads a page with only an empty root or hidden text as blank", async () => {
    expect(
      await read(`<div id="root"></div><p hidden>Signed in</p><div style="display:none">x</div>`),
    ).toMatchObject({ signIn: { blank: true } });
  });
  it("reads a shell whose only control is an icon link with a label as one that shows something", async () => {
    expect(
      await read(`<a href="/account" aria-label="Account"><svg width="24" height="24"></svg></a>`),
    ).toMatchObject({ signIn: { blank: false } });
  });
  it("reads text shown only in a shadow tree as something shown", async () => {
    document.body.innerHTML = `<portal-app></portal-app>`;
    document
      .querySelector("portal-app")!
      .attachShadow({ mode: "open" }).innerHTML = `<h1>Welcome back</h1>`;
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    expect(await observe({ targets: [], signIn: true })).toMatchObject({
      signIn: { blank: false },
    });
  });
  it("reads a page with a visible heading as one that shows something", async () => {
    expect(await read(`<h1>Returned to relying party</h1>`)).toMatchObject({
      signIn: { blank: false },
    });
  });
});

describe("login.entry.check's list of accounts (ADR 0079)", () => {
  async function check(command = {}, elapse: () => Promise<unknown> = async () => undefined) {
    const token = sent.find((message) => typeof message["token"] === "string")?.["token"];
    const answers: Promise<unknown>[] = [];
    for (const listener of listeners)
      answers.push(
        new Promise((resolve) =>
          listener(
            { version: 1, type: "login.entry.check", token, starts: [], timeoutMs: 0, ...command },
            { id: "synthetic-extension" },
            resolve,
          ),
        ),
      );
    await vi.advanceTimersByTimeAsync(0);
    await elapse();
    return Promise.race(answers);
  }
  it.each([
    [
      "by email",
      `<h1>Pick an account</h1><div role="button" tabindex="0"><div>Syn Thetic</div>
        <small>synthetic@example.com</small></div>
        <div role="button" tabindex="0">Use another account</div>`,
      { other: true },
    ],
    [
      "by names beside a control for another account",
      `<div><span>taro.yamada</span><button>Continue</button></div>
        <button>Use another account</button>`,
      { names: expect.arrayContaining(["taro.yamada"]), other: true },
    ],
  ])("ends the wait after an entry press at a list %s", async (_name, html, list) => {
    document.body.innerHTML = `<h1>Trying to sign you in</h1><button>Cancel</button>`;
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    const from = Date.now();
    const answer = await check({ accounts: true, timeoutMs: 20_000 }, async () => {
      await vi.advanceTimersByTimeAsync(3000);
      document.body.innerHTML = html;
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(answer).toEqual({ ok: true, signIn: false, start: false, signUp: false, list });
    expect(Date.now() - from).toBeLessThan(5000);
  });
  it("does not end the wait after an entry press at a support address", async () => {
    document.body.innerHTML = `<p>Need help? <span>support@site.example</span></p>
      <button>Back</button>`;
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    const answer = await check({ accounts: true, timeoutMs: 20_000 }, async () => {
      await vi.advanceTimersByTimeAsync(2000);
      document.body.innerHTML = `<form><input type="password" autocomplete="new-password">
        <input type="password" autocomplete="new-password"></form>`;
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(answer).toMatchObject({ ok: true, signUp: true });
  });
  it("waits after an entry press for a field that shows after 12 seconds", async () => {
    document.body.innerHTML = `<h1>Trying to sign you in</h1><button>Cancel</button>`;
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    const answer = await check({ accounts: true, timeoutMs: 20_000 }, async () => {
      await vi.advanceTimersByTimeAsync(12_000);
      document.body.innerHTML = `<input type="email" autocomplete="username webauthn">`;
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(answer).toMatchObject({ ok: true, signIn: true });
  });
  it("names the list a page without a sign-in input shows beside its passkey button", async () => {
    document.body.innerHTML = `<h1>Welcome back</h1>
      <div><span>taro.yamada</span><button>Continue</button></div>
      <button>Use another profile</button>
      <button>Sign in with a passkey</button>`;
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    expect(await check()).toEqual({
      ok: true,
      signIn: false,
      start: false,
      signUp: false,
      list: { names: expect.arrayContaining(["taro.yamada"]), other: true },
    });
  });
  it("sends no list beside a sign-in input", async () => {
    document.body.innerHTML = `<div><span>taro.yamada</span><button>Continue</button></div>
      <input type="password" aria-label="Password"><button>Sign in</button>`;
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    expect(await check()).toEqual({ ok: true, signIn: true, start: false, signUp: false });
  });
});

describe("login.extract's sent code (ADR 0027 amendment of 2026-12-24)", () => {
  const extract = async (words: string, page: string, before = "") => {
    document.body.innerHTML = `${before}<main><h1>ワンタイムパスワード入力</h1><form><p>${words}</p>
      <input id="code" aria-label="コード" inputmode="numeric" maxlength="6"><button id="go">送信</button></form></main>`;
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    const token = sent.find((message) => typeof message["token"] === "string")?.["token"];
    let answer: unknown;
    for (const listener of listeners)
      listener(
        { version: 1, type: "login.extract", token, page },
        { id: "synthetic-extension" },
        (value) => (answer = value),
      );
    return answer as { ok: boolean; codeSent?: true };
  };
  // JAL's words (#2063).
  const mailed = "ワンタイムパスワードをtaro@example.com宛に送りました。";

  it("is told for a sign-in page whose words say so, and its words are not sent", async () => {
    const answer = await extract(mailed, "login");
    expect(answer).toMatchObject({ ok: true, codeSent: true });
    expect(JSON.stringify(answer)).not.toContain("宛に");
  });

  it("is told where another short numeric input comes first", async () => {
    const zip = '<header><input aria-label="ZIP" inputmode="numeric" maxlength="5"></header>';
    expect((await extract(mailed, "login", zip)).codeSent).toBe(true);
  });

  it("is not told where only a phone number's input beside the code says so", async () => {
    const offers =
      '<form><p>Get offers sent to your phone</p><input type="tel" maxlength="10"></form>';
    expect((await extract("Enter your 2FA code.", "login", offers)).codeSent).toBeUndefined();
  });

  it("is not told where only a heading elsewhere speaks of something sent", async () => {
    const news = '<form><h3>Get news sent to your inbox</h3><input type="email"></form>';
    expect((await extract("Enter your 2FA code.", "login", news)).codeSent).toBeUndefined();
  });

  it.each([
    [
      "for an authenticator app's code",
      "認証アプリに表示されたコードを入力してください。",
      "login",
    ],
    ["where the words name no source", "6桁の数字を入力してください。", "login"],
    ["for a page after a step, whose description carries the words", mailed, "signed-in"],
  ])("is not told %s", async (_, words, page) => {
    const answer = await extract(words, page);
    expect(answer.ok).toBe(true);
    expect(answer.codeSent).toBeUndefined();
  });
});

describe("login.extract's registration page (ADR 0018 amendment of 2026-12-30)", () => {
  const extract = async (first: string, page = "login") => {
    document.body.innerHTML = `<form>${first}<input type="email" name="mail">
      <input type="password" name="password"><input type="password" name="password_r">
      <button id="go">Next</button></form>`;
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    const token = sent.find((message) => typeof message["token"] === "string")?.["token"];
    let answer: unknown;
    for (const listener of listeners)
      listener(
        { version: 1, type: "login.extract", token, page },
        { id: "synthetic-extension" },
        (value) => (answer = value),
      );
    return answer as { ok: boolean; registrationPage?: true };
  };

  it("is told for a sign-in page's description only, which is still given whole", async () => {
    expect(await extract("")).toMatchObject({
      ok: true,
      observation: { complete: true },
      registrationPage: true,
    });
  });

  it("is not told of a page after a step", async () => {
    expect(await extract("", "signed-in")).not.toHaveProperty("registrationPage");
  });

  it("is not told of a password change", async () => {
    const answer = await extract('<input type="password" name="password_now">');
    expect(answer.ok).toBe(true);
    expect(answer).not.toHaveProperty("registrationPage");
  });
});

// Yu ID's start page (#2557): the identifier's Next stays disabled until it holds text.
describe("a start page with a passkey button beside its identifier (ADR 0036, 2026-12-30)", () => {
  const label = "パスキーでログイン";
  const key = { by: "text", value: label };
  const id = { by: "id", value: "identifier" };
  const next = { by: "id", value: "next" };
  const page = (button: string) => `<main><h1>ゆうIDでログイン</h1><form>
    <label for="identifier">メールアドレスまたはゆうID</label>
    <input id="identifier" type="text" autocomplete="username webauthn">
    <button id="next" type="submit" disabled>次へ</button></form>
    <div><span>または</span>${button}</div>
    <a href="/register">ゆうIDを新規登録</a></main>`;
  const shown = `<button type="button">${label}</button>`;
  /** What a login reads at its first step: the recipe's button, and the page to judge. */
  const read = async (button: string) => {
    document.body.innerHTML = page(button);
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
    return state();
  };
  const state = async () => {
    const { targets } = await observe({
      targets: [id, next, key, key],
      require: ["writable", "clickable", "clickable", "passkey-button"],
    });
    const token = sent.find((message) => typeof message["token"] === "string")?.["token"];
    let answer: unknown;
    for (const listener of listeners)
      listener(
        { version: 1, type: "login.extract", token, page: "signed-in" },
        { id: "synthetic-extension" },
        (value) => (answer = value),
      );
    const { observation } = answer as { observation: LoginObservation };
    expect(observation.complete).toBe(true);
    return { targets, learns: observation.candidates.filter(signsInWithPasskey).length };
  };

  it("shows it to press and to learn while Next is disabled", async () => {
    expect(await read(shown)).toEqual({
      targets: ["unique", "unusable", "unique", "unique"],
      learns: 1,
    });
  });

  it("shows a disabled one, which cannot be pressed until the page enables it", async () => {
    // The page's description keeps a disabled button, so it may be learned already.
    expect(await read(shown.replace("type", "disabled type"))).toEqual({
      targets: ["unique", "unusable", "unusable", "unique"],
      learns: 1,
    });
    for (const button of document.querySelectorAll("button")) button.disabled = false;
    expect(await state()).toEqual({
      targets: ["unique", "unique", "unique", "unique"],
      learns: 1,
    });
  });

  it.each([
    ["to register a passkey", '<button type="button">パスキーを登録</button>'],
    ["not shown", shown.replace("type", "hidden type")],
    ["that is only a text", `<p>${label}できます</p>`],
  ])("shows none for a control %s", async (_, control) => {
    expect((await read(control)).learns).toBe(0);
    const { targets } = await state();
    expect(targets[2] === "unique" && targets[3] === "unique").toBe(false);
  });
});

describe("login.entry.inspect and login.entry.press (ADR 0031, amended 2026-12-25)", () => {
  const target = { by: "id", value: "entry" };
  async function ask(command: Record<string, unknown>, meanwhile?: () => void) {
    const token = sent.find((message) => typeof message["token"] === "string")?.["token"];
    const answers = listeners.map(
      (listener) =>
        new Promise((resolve) => {
          listener({ version: 1, token, ...command }, { id: "synthetic-extension" }, resolve);
        }),
    );
    meanwhile?.();
    await vi.advanceTimersByTimeAsync(1_000);
    return Promise.race(answers);
  }
  const inspect = (meanwhile?: () => void) =>
    ask({ type: "login.entry.inspect", target, timeoutMs: 500 }, meanwhile);
  const press = (href?: string) =>
    ask({ type: "login.entry.press", target, url: location.href, ...(href ? { href } : {}) });
  const link = "https://accounts.synthetic.example/login";
  const show = (html: string) => {
    document.body.innerHTML = html;
    const clicked = vi.fn<(event: Event) => void>((event) => event.preventDefault());
    document.querySelector("#entry")!.addEventListener("click", clicked);
    uninstall = installLoginContent();
    return clicked;
  };

  it.each([
    ["behind an open dialog", '<div aria-hidden="true"><button>Log in</button></div>', true],
    ["not shown", '<button style="display:none"><span>Log in</span></button>', true],
    ["on two lines", '<div aria-hidden="true"><button>Log<br>in</button></div>', true],
    ["named by its label", '<button aria-label="Log in" hidden></button>', true],
    ["not in the page", "<button>Sign up</button>", undefined],
  ])(
    "says of a missing entry whether it is in the page all the same: %s",
    async (_, html, inPage) => {
      show(`<i id="entry"></i>${html}<dialog open><input type="email"></dialog>`);
      const answer = (await ask({
        type: "login.entry.inspect",
        target: { by: "text", value: "Log in" },
        timeoutMs: 0,
      })) as { state: string; inPage?: true };
      expect(answer.state).toBe("missing");
      expect(answer.inPage).toBe(inPage);
    },
  );

  it("finds a missing entry in the page by its attribute, in two hidden copies", async () => {
    const copy = '<button data-testid="log-in" style="display:none">Log in</button>';
    show(`<i id="entry"></i>${copy}${copy}<input type="email">`);
    const testId = { by: "test-id", value: "log-in" };
    expect(await ask({ type: "login.entry.inspect", target: testId, timeoutMs: 0 })).toMatchObject({
      state: "missing",
      inPage: true,
    });
  });

  it("describes a button without a destination and presses it", async () => {
    const clicked = show(`<button id="entry" type="button">Sign in</button>`);
    expect(await inspect()).toEqual({ ok: true, state: "unique", url: location.href });
    expect(await press()).toEqual({ ok: true });
    expect(clicked).toHaveBeenCalledTimes(1);
  });
  it("tells of a sign-in input beside the button, as for a missing one", async () => {
    show(`<button id="entry" type="button">Sign in</button><input type="password">`);
    expect(await inspect()).toMatchObject({ state: "unique", shows: "sign-in" });
  });

  describe("login.entry.check of the pressed page itself", () => {
    const check = (meanwhile?: () => void) =>
      ask(
        {
          type: "login.entry.check",
          pressed: { url: location.href },
          starts: [],
          timeoutMs: 500,
        },
        meanwhile,
      );
    const nothing = { ok: true, signIn: false, start: false, signUp: false };
    const add = (html: string) => () => document.body.insertAdjacentHTML("beforeend", html);

    it("waits for the field the button opens in place", async () => {
      show(`<button id="entry" type="button">Continue with email</button>`);
      expect(await press()).toEqual({ ok: true });
      expect(await check()).toEqual(nothing);
      expect(await check(add('<input id="email" type="email">'))).toEqual({
        ...nothing,
        signIn: true,
      });
    });
    it("does not count a newsletter's field that showed before the press", async () => {
      show(`<button id="entry" type="button">Sign in</button>
        <input type="email" aria-label="Email"><input type="text" aria-label="City">`);
      expect(await press()).toEqual({ ok: true });
      expect(await check()).toEqual(nothing);
      expect(await check(add('<input type="password">'))).toMatchObject({ signIn: true });
    });
    it("leaves a page that moved to another URL to its announcement", async () => {
      show(`<button id="entry" type="button">Sign in</button>`);
      expect(await press()).toEqual({ ok: true });
      const from = location.href;
      expect(
        await check(() => {
          history.pushState(null, "", "/elsewhere");
          add('<input type="password">')();
        }),
      ).toEqual({ ok: false });
      history.replaceState(null, "", from);
    });
  });
  it("waits for a disabled button", async () => {
    show(`<button id="entry" disabled>Sign in</button>`);
    expect(await inspect()).toMatchObject({ refusal: "disabled" });
    const enable = () => document.querySelector("#entry")!.removeAttribute("disabled");
    expect(await inspect(enable)).toEqual({ ok: true, state: "unique", url: location.href });
  });
  it.each([
    ["a link where a button was checked", `<a id="entry" href="${link}">Sign in</a>`, undefined],
    ["a button where a link was checked", `<button id="entry">Sign in</button>`, link],
    [
      "a button that submits a form by now",
      `<form><button id="entry">Sign in</button></form>`,
      undefined,
    ],
    ["a link that leads elsewhere by now", `<a id="entry" href="${link}?x">Sign in</a>`, link],
  ])("does not press %s", async (_name, html, href) => {
    const clicked = show(html);
    expect(await press(href)).toEqual({ ok: false, reason: "target-changed" });
    expect(clicked).not.toHaveBeenCalled();
  });
});
