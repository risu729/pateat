import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { fillTouched, recordFillEdits } from "../page/fill-edits";
import { identifierAsked } from "../page/identifier-field";
import { installLoginContent } from "./content";
import { stepMiss } from "./content-dom";
import { startMiss } from "./start-report";
import { LOGIN_STEP_WAIT_MS, type LoginReadiness } from "./wire";

const { sent, starts } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  starts: [] as unknown[],
}));
vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      id: "synthetic-extension",
      onMessage: { addListener: () => undefined, removeListener: () => undefined },
    },
  },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    return { ok: false, reason: "form-not-ready", starts };
  },
}));

const start = location.pathname;
// As at `document_start`, before the page's own scripts.
const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
const stopEdits = recordFillEdits(document, window);
loading.mockRestore();
afterAll(stopEdits);
let uninstall: (() => void) | undefined;
beforeEach(() => {
  sent.length = 0;
  starts.length = 0;
  history.replaceState(null, "", "/contents/login");
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
  history.replaceState(null, "", start);
});

let typedPages = 0;
/** A path of its own: what the person typed on one is known as long as the document lasts. */
const typedPage = () => {
  history.replaceState(null, "", `/contents/login/${(typedPages += 1)}`);
  return location.pathname;
};

const password = { by: "id" as const, value: "LB_input-password" };
const number = { by: "id" as const, value: "LB_input-jmbnumber" };
const alone: LoginReadiness = {
  path: "/contents/login",
  require: "writable",
  targets: [password],
  alone: true,
};
const field = `<label>パスワード <input type="password" id="LB_input-password" name="password"
  autocomplete="current-password"></label>`;
const form = (before: string, after = "") =>
  `<main><form>${before}${field}${after}<button type="submit">ログイン</button></form></main>`;
// JAL's ordinary signed-out form (2026-12-25, #2342).
const jal = form(
  `<label>JMBお得意様番号 <input type="text" id="LB_input-jmbnumber-1" name="id"
    autocomplete="username"></label>`,
);

describe("a password step whose login types no identifier (ADR 0049, #2342)", () => {
  const missOn = (html: string) => {
    document.body.innerHTML = html;
    return stepMiss(alone);
  };

  it.each([
    ["the JAL form, marked as a username", jal],
    ["an email input", form('<input type="email" name="a">')],
    ["an input marked for an email address", form('<input autocomplete="email" name="a">')],
    ["the only text input, whose words name an identifier", form('<input name="loginId">')],
    ["a member number named by its label", form("<label>会員番号 <input name='x'></label>")],
    [
      "a number split over several inputs",
      form(`<p>お客さま番号 <input name="accountNo1" maxlength="4"><input name="accountNo2" maxlength="4">
        <input name="accountNo3" maxlength="4"></p>`),
    ],
    [
      "a member number above an optional shop number",
      form(`<label>会員番号 <input name="member"></label>
        <label>店舗番号（任意） <input name="x"></label>`),
    ],
    [
      "a username above a CAPTCHA's characters",
      form('<input autocomplete="username" name="a">', '<input name="captcha_id">'),
    ],
    [
      "a username above the password outside any form",
      `<main><input autocomplete="username" name="a">${field}</main>`,
    ],
    [
      "a member number above a device's name",
      form(`<label>会員番号 <input name="member"></label>
        <label>端末名(ログイン履歴に表示) <input name="device_name"></label>`),
    ],
    ["an ID to sign in with", form("<label>ログインID <input name='x'></label>")],
    ["a name to sign in with", form("<label>ログイン名 <input name='x'></label>")],
    ["an input named login", form("<input name='login'>")],
  ])("is no start beside %s", (_, html) => {
    expect(missOn(html)).toBe("identifier");
  });

  it.each([
    ["the password alone", form("")],
    ["the remembered account as text", form("<p>日本 太郎 様 (123****89)</p>")],
    [
      "a prefilled username",
      form('<input autocomplete="username" name="a" value="me@example.com">'),
    ],
    [
      "a read-only username",
      form('<input autocomplete="username" name="a" readonly value="me@example.com">'),
    ],
    ["a read-only username without a value", form('<input autocomplete="username" readonly>')],
    ["a disabled username", form('<input autocomplete="username" name="a" disabled>')],
    ["a hidden username", form('<input autocomplete="username" name="a" type="hidden">')],
    [
      "a username kept off-screen for a password manager",
      form('<input autocomplete="username" name="a" style="position:absolute;left:-9999px">'),
    ],
    [
      "a filled username beside an empty email input",
      form('<input autocomplete="username" value="taro"><input type="email" name="b">'),
    ],
    ["a CAPTCHA's text field", form('<label>画像認証 <input name="captcha_id"></label>')],
    ["a CAPTCHA's text field below", form("", '<label>Login code <input name="login"></label>')],
    ["an optional shop number", form("<label>店舗番号（任意） <input name='shop_id'></label>")],
    ["an optional branch number", form("<label>支店番号 <input name='x'></label>")],
    ["a text input no words name as an identifier", form('<input name="nickname">')],
    ["an input marked for something else", form('<input name="id" autocomplete="organization">')],
    ["a search box in the form", form('<input type="search"><input name="q" title="検索">')],
    [
      "a search box and another form's email input",
      `<header><form role="search"><input name="login"></form><form><input type="email"></form>
        </header>${form("")}`,
    ],
    [
      "a newsletter's email input below a password outside any form",
      `<main>${field}</main><footer><input type="email" name="b"></footer>`,
    ],
    [
      "a header's email input above a password outside any form",
      `<header><input type="email" name="mail"></header><main>${field}</main>`,
    ],
    [
      "a header's email input above a password in no form and no section",
      `<header><input type="email" name="mail"></header><div>${field}</div>`,
    ],
    [
      "another section's email input above a password outside any form",
      `<main><section><input type="email" name="mail"></section><section>${field}</section></main>`,
    ],
    [
      "a device's name shown in the sign-in history",
      form("<label>端末名(ログイン履歴に表示) <input name='x'></label>"),
    ],
    ["a second factor", form("<label>ログイン追加認証 <input name='login_id'></label>")],
    [
      "an input whose words name no more than signing in",
      form("<label>ログインメッセージ <input name='x'></label>"),
    ],
  ])("starts beside %s", (_, html) => {
    expect(missOn(html)).toBeUndefined();
  });

  it("reads the same rule for a later step and for one started with its password alone", () => {
    document.body.innerHTML = form('<input name="loginId">');
    const later = { ...alone, later: true as const };
    expect(stepMiss(later)).toBe("identifier");
    expect(stepMiss({ ...later, absent: [number] })).toBe("form-input");
    // Outside any form another text input tells nothing, but one that asks for the account.
    document.body.innerHTML = `<main><input name="loginId">${field}</main>`;
    expect(stepMiss({ ...later, absent: [number] })).toBe("identifier");
    document.body.innerHTML = `<main><input name="nickname">${field}</main>`;
    expect(stepMiss({ ...later, absent: [number] })).toBeUndefined();
  });

  it("asks nothing of a step whose login types the identifier", () => {
    document.body.innerHTML = jal;
    const { alone: _alone, ...typed } = alone;
    expect(stepMiss(typed)).toBeUndefined();
  });

  it("takes a value the site or the browser set, but not one the person types", async () => {
    typedPage();
    document.body.innerHTML = jal;
    const [account, secret] = document.querySelectorAll("input");
    // As a page's own script fills in the account it remembers.
    account!.value = "123456789";
    account!.dispatchEvent(new Event("input", { bubbles: true }));
    expect(identifierAsked(document, [secret!])).toBe(false);
    // Without a record from the document's start the person may have typed it.
    expect(fillTouched({} as Window, account!)).toBe(true);
    account!.value = "";
    expect(identifierAsked(document, [secret!])).toBe(true);
    account!.focus();
    // A page may put the focus on the account it filled in itself.
    account!.value = "123456789";
    expect(identifierAsked(document, [secret!])).toBe(false);
    account!.value = "";
    await userEvent.keyboard("12");
    expect(account!.value).toBe("12");
    expect(identifierAsked(document, [secret!])).toBe(true);
    // The browser's autofill, whose value a page may not read before the person acts.
    account!.value = "";
    const { matches } = Element.prototype;
    const autofilled = vi.spyOn(Element.prototype, "matches").mockImplementation(function (
      this: Element,
      selector: string,
    ) {
      return (this === account && selector === ":autofill") || matches.call(this, selector);
    });
    expect(identifierAsked(document, [secret!])).toBe(false);
    autofilled.mockRestore();
  });

  it("counts as missing for the repair, as no slow page makes it a start (ADR 0041)", () => {
    document.body.innerHTML = jal;
    const steps: LoginReadiness[] = [
      { ...alone, targets: [number], alone: undefined } as LoginReadiness,
      alone,
    ];
    expect(startMiss(steps)).toMatchObject({ missing: [number], identifier: true });
    document.body.innerHTML = form("");
    expect(startMiss([alone])).not.toHaveProperty("identifier");
  });
});

describe("a page that shows a layout's password field (ADR 0049, #2342)", () => {
  const number1 = { by: "id" as const, value: "LB_input-jmbnumber-1" };
  const learned = [{ path: "/contents/login", require: "writable", targets: [number] }, alone];
  const starting = () => sent.filter((message) => message["start"]);
  async function open(html: string, watched: unknown[]) {
    vi.useFakeTimers();
    document.body.innerHTML = html;
    starts.push(...watched);
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(300);
  }

  it("announces no start beside the empty number, and reports the miss", async () => {
    await open(jal, learned);
    expect(starting()).toEqual([]);
    await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS);
    expect(starting()).toEqual([]);
    expect(sent.find((message) => message["shown"])?.["shown"]).toMatchObject({
      path: "/contents/login",
      miss: { missing: [number], identifier: true },
    });
  });

  it("announces the layout that types both there, and the password alone on its own page", async () => {
    await open(jal, [
      ...learned,
      { path: "/contents/login", require: "writable", targets: [number1, password] },
    ]);
    expect(starting()).not.toEqual([]);
    uninstall?.();
    sent.length = 0;
    starts.length = 0;
    await open(form("<p>123****89</p>"), learned);
    expect(starting()).not.toEqual([]);
  });

  it.each(["input", "change"])(
    "announces it once a script fills in the account with an %s event, also after the step wait",
    async (type) => {
      const fill = async () => {
        const account = document.querySelector("input")!;
        account.value = "123456789";
        account.dispatchEvent(new Event(type, { bubbles: true }));
        await vi.advanceTimersByTimeAsync(300);
      };
      await open(jal, learned);
      expect(starting()).toEqual([]);
      await fill();
      expect(starting()).not.toEqual([]);
      uninstall?.();
      sent.length = 0;
      starts.length = 0;
      await open(jal, learned);
      await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS * 3);
      expect(starting()).toEqual([]);
      await fill();
      expect(starting()).not.toEqual([]);
    },
  );

  it("announces nothing while the person types the account", async () => {
    const path = typedPage();
    await open(
      jal,
      learned.map((step) => ({ ...step, path })),
    );
    vi.useRealTimers();
    document.querySelector("input")!.focus();
    await userEvent.keyboard("123");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(starting()).toEqual([]);
  });

  it.each([
    ["with its id and name", (input: HTMLInputElement) => input],
    [
      "with its name alone",
      (input: HTMLInputElement) => {
        input.id = "LB_input-jmbnumber-2";
        return input;
      },
    ],
  ])("announces nothing when the page replaces the input meanwhile, %s", async (_, change) => {
    const path = typedPage();
    await open(
      jal,
      learned.map((step) => ({ ...step, path })),
    );
    vi.useRealTimers();
    const typed = document.querySelector("input")!;
    typed.focus();
    await userEvent.keyboard("123");
    // As a keyed remount or a partial postback, which keeps the value.
    const next = change(typed.cloneNode() as HTMLInputElement);
    next.value = typed.value;
    typed.replaceWith(next);
    next.focus();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(next.value).toBe("123");
    expect(starting()).toEqual([]);
    // On the next page of a single-page form it is what the site kept.
    history.replaceState(null, "", `${path}/next`);
    expect(identifierAsked(document, [document.querySelector("[type=password]")!])).toBe(false);
  });

  it("hears a value filled in inside a shadow tree", async () => {
    await open("<main><sign-in></sign-in></main>", []);
    uninstall?.();
    const root = document.querySelector("sign-in")!.attachShadow({ mode: "open" });
    root.innerHTML = jal;
    vi.useFakeTimers();
    starts.push(...learned);
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(300);
    expect(starting()).toEqual([]);
    const account = root.querySelector("input")!;
    account.value = "123456789";
    account.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(300);
    expect(starting()).not.toEqual([]);
  });

  it("announces no step its account cannot take, and reports it missing", async () => {
    const button = { by: "id" as const, value: "passkey" };
    await open(`${jal}<button id="passkey" type="button">パスキーでログイン</button>`, [
      { path: "/contents/login", require: "clickable", targets: [button], barred: true },
      alone,
    ]);
    expect(starting()).toEqual([]);
    await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS);
    expect(starting()).toEqual([]);
    expect(sent.find((message) => message["shown"])?.["shown"]).toMatchObject({
      miss: { missing: [button], identifier: true },
    });
  });

  describe("for a login that may press a passkey button instead (ADR 0036)", () => {
    const button = { by: "id" as const, value: "passkey" };
    const named = `<button id="passkey" type="button">パスキーでログイン</button>`;
    const pressing = (orPasskey: LoginReadiness["orPasskey"]) => [{ ...alone, orPasskey }];

    it.each([
      ["the recipe's button", { known: [button] }],
      ["a button the login may learn", { known: [], learn: true }],
    ] as [string, NonNullable<LoginReadiness["orPasskey"]>][])(
      "announces it beside the empty number once %s shows, also late",
      async (_, orPasskey) => {
        await open(jal, pressing(orPasskey));
        expect(starting()).toEqual([]);
        document.querySelector("form")!.insertAdjacentHTML("beforeend", named);
        await vi.advanceTimersByTimeAsync(300);
        expect(starting()).not.toEqual([]);
      },
    );

    it.each([
      ["a disabled button", { known: [button] }, named.replace("type", "disabled type")],
      [
        "a disabled button it does not know",
        { known: [], learn: true },
        named.replace("type", "disabled type"),
      ],
      ["a button it does not know, which it may not learn", { known: [number] }, named],
      [
        "a button to register one",
        { known: [], learn: true },
        '<button type="button">パスキーを登録</button>',
      ],
      ["a text about passkeys", { known: [], learn: true }, "<p>パスキーでログインできます</p>"],
    ] as [string, NonNullable<LoginReadiness["orPasskey"]>, string][])(
      "announces nothing beside %s, and reports the number it asks for",
      async (_, orPasskey, html) => {
        await open(jal + html, pressing(orPasskey));
        await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS);
        expect(starting()).toEqual([]);
        expect(sent.find((message) => message["shown"])?.["shown"]).toMatchObject({
          miss: { identifier: true },
        });
      },
    );
  });

  it("announces it at the end of the step wait once the account was filled in silently", async () => {
    await open(jal, learned);
    // No element changes when a script or the browser sets an input's value.
    document.querySelector("input")!.value = "123456789";
    await vi.advanceTimersByTimeAsync(LOGIN_STEP_WAIT_MS);
    expect(starting()).not.toEqual([]);
    expect(sent.some((message) => message["shown"])).toBe(false);
  });
});
