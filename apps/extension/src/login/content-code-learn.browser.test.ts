// A code page that opened directly, as JAL's (#2063): the document says that a login could
// start at its field, so that the worker has the page learned (ADR 0049 amendment of
// 2026-12-25). Beside the code's input its form holds a text input of 1 by 1 pixels without a
// name, which keeps Enter from sending it. Synthetic addresses and values only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { observedPath } from "../observation/path";
import { extractSignedInObservation } from "../observation/extract";
import { installLoginContent } from "./content";
import { codeFillMiss, codePageMiss } from "./content-dom";
import { START_TRIES } from "./wire";

type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, replies } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  replies: [] as unknown[],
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
    return message["type"] === "login.document.ready"
      ? (replies.shift() ?? { ok: false, reason: "first-step-missing", codes: {} })
      : undefined;
  },
}));

let uninstall: (() => void) | undefined;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  replies.length = 0;
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  document.body.innerHTML = "";
});

const $ = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
const tiny = `<input type="text" style="width: 1px; height: 1px; padding: 0; border: 0">`;
const seen = `<input type="text">`;
const mailed = `<p>ワンタイムパスワードを p***@example.com 宛に送りました。ワンタイムパスワードが届かない場合は、会員ご本人様よりお問い合わせください。</p>`;
const oneInput = `<input id="LB_input-password" name="otp" type="text" maxlength="6" autocomplete="one-time-code">`;
const page = ({ words = mailed, input = oneInput, beside = tiny, extra = "" } = {}) => `
  <main>
    <h1>ワンタイムパスワード入力</h1>
    <form>
      ${words}
      <p><a href="#help">ワンタイムパスワードが届かない方のお手続き方法</a></p>
      <div>
        <label for="LB_input-password">ワンタイムパスワード</label>
        ${input}${beside}
        <span>半角数字6桁</span>
      </div>
      <button type="submit">送信</button>
    </form>
    ${extra}
    <section>
      <h2>ご案内</h2>
      <p>一定時間、画面操作がされない場合は、再度ログインが必要となります。</p>
      <p>通知先の設定にかかわらずSMSによる通知を行う場合がございます。</p>
      <p>SMSの受信には、携帯電話会社所定の料金がかかる場合がございます。</p>
    </section>
  </main>`;
const app = "<p>認証アプリに表示されたコードを入力してください。</p>";
const target = { by: "id", value: "LB_input-password" };

const told = () => sent.filter((entry) => entry["type"] === "login.document.code-field");
async function opens(html: string) {
  document.body.innerHTML = html;
  uninstall = installLoginContent({ top: true });
  await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
  // The page is looked at in its next frames once the worker answered.
  for (let frame = 0; frame < 4; frame++)
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => requestAnimationFrame(resolve));
}
const says = (message: Record<string, unknown>) =>
  new Promise((resolve) => {
    for (const listener of listeners)
      listener({ version: 1, ...message }, { id: "synthetic-extension" }, resolve);
  });
async function ask(message: Record<string, unknown>) {
  const token = sent.find((entry) => typeof entry["token"] === "string")!["token"];
  return says({ token, ...message });
}

describe("a mailed code's page opened directly (ADR 0049 amendment of 2026-12-25)", () => {
  it("says at once that a login could start at its field, past the tiny input", async () => {
    await opens(page());
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    expect(told()[0]).toMatchObject({
      path: observedPath(location.pathname),
      field: { target, sent: true, start: "sent-code" },
    });
    // The flags alone: none of the page's words leave the document.
    expect(JSON.stringify(told())).not.toMatch(/example\.com|送りました/u);
  });

  it("is described whole for the judge, with the words that say where its code went", () => {
    document.body.innerHTML = page();
    const read = extractSignedInObservation(document);
    if (!read.ok) throw new Error(read.reason);
    expect(read.observation.complete).toBe(true);
    expect(read.observation.nearCode?.[0]).toContain("宛に送りました");
    expect(read.observation.candidates.filter(({ role }) => role === "text")).toEqual([
      expect.objectContaining({ target, autocomplete: "one-time-code", maxLength: 6 }),
    ]);
  });

  it("takes the code of the login that started there", () => {
    document.body.innerHTML = page();
    expect(codeFillMiss($("#LB_input-password"), "sent-code")).toBeUndefined();
    expect(codePageMiss($("#LB_input-password"), $("button"))).toBeUndefined();
  });

  it("takes a code split into one input per digit beside such an input", async () => {
    const boxes = Array.from(
      { length: 6 },
      (_, index) =>
        `<input ${index ? "" : 'id="LB_input-password"'} name="d${index}" maxlength="1" inputmode="numeric">`,
    ).join("");
    await opens(page({ input: boxes }));
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    expect(told()[0]).toMatchObject({ field: { length: 6, start: "sent-code" } });
    expect(codeFillMiss($("#LB_input-password"), "sent-code")).toBeUndefined();
  });

  it("starts past links and buttons to elsewhere, wherever the page has them", async () => {
    const offers = ["Create an account", "新規登録", "Trust this device"];
    const links = offers.map((offer) => `<a href="#other">${offer}</a>`).join(" ");
    const beside = offers.map((offer) => `<button type="button">${offer}</button>`).join(" ");
    await opens(
      `<header>${links}</header>${page({ beside: `${tiny}${links}${beside}` })}<footer>${links}</footer>`,
    );
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    expect(told()[0]).toMatchObject({ field: { start: "sent-code" } });
  });

  it.each([
    "Create your account",
    "Register your phone number",
    "Link your Example account",
    "Authorize this device",
    "Export your data",
    "Confirm your booking",
    "Set up two-factor authentication",
    "新規会員登録",
    "電話番号の登録",
    "アカウント連携",
    "デバイスの接続を許可",
    "データのエクスポート",
    "予約の確定",
    "二段階認証の設定",
  ])("starts nothing where the page asks for its code for: %s", async (purpose) => {
    const heading = page().replace(/<h1>.*<\/h1>/u, `<h1>${purpose}</h1>`);
    const only = page().replace(">送信</button>", `>${purpose}</button>`);
    for (const html of [heading, page({ words: `${mailed}<p>${purpose}</p>` }), only]) {
      // eslint-disable-next-line no-await-in-loop
      await opens(html);
      expect(told()).toHaveLength(1);
      expect(told()[0]!["field"]).toMatchObject({ sent: true, other: true });
      expect(told()[0]!["field"]).not.toHaveProperty("start");
      expect(
        codeFillMiss($("#LB_input-password"), "sent-code", { by: "text", value: purpose }),
      ).toBe("code-page");
      uninstall!();
      sent.length = 0;
    }
  });

  it.each([
    ["another text input shows", { beside: seen }],
    ["the page shows an amount", { extra: "<p>お支払い金額 12,000円</p>" }],
    ["the code approves something else", { extra: "", words: `${mailed}<p>振込の承認</p>` }],
    ["the field holds a value", { input: oneInput.replace("<input", '<input value="1"') }],
  ])("starts nothing where %s", async (_name, changes) => {
    await opens(page(changes));
    expect(told().filter((entry) => (entry["field"] as { start?: string })?.start)).toEqual([]);
  });

  it("names an authenticator app's page as such, and only where a login could start", async () => {
    await opens(page({ words: app }));
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    expect(told()[0]!["field"]).toEqual({ target, start: "totp" });
    uninstall!();
    sent.length = 0;
    await opens(page({ words: app, extra: seen }));
    expect(told()).toEqual([]);
  });
});

describe("a document asked to announce itself again, to say when it asks for no start", () => {
  const refused = (reason: string, handlers = true) => ({
    ok: false,
    reason,
    ...(handlers
      ? {
          starts: [
            {
              path: observedPath(location.pathname),
              require: "writable",
              targets: [target],
              button: { by: "text", value: "送信" },
              handler: "sent-code",
            },
          ],
        }
      : {}),
  });
  const starts = () => sent.filter((entry) => entry["start"] !== undefined);
  const again = (settle = true) => says({ type: "login.reconnect", ...(settle ? { settle } : {}) });

  it("answers at once when it finds nothing to start at", async () => {
    await opens(page());
    replies.push(refused("first-step-missing", false));
    await again();
    expect(starts()).toEqual([]);
    // Its handler's button does not show.
    $("button").hidden = true;
    replies.push(refused("first-step-missing"));
    await again();
    expect(starts()).toEqual([]);
  });

  it("answers once its start was answered", async () => {
    await opens(page());
    replies.push(refused("first-step-missing"), { ok: true });
    await again();
    expect(starts()).toHaveLength(1);
    expect(starts()[0]!["start"]).toMatchObject({ handler: "sent-code" });
  });

  it.each(["stale-document", "runtime-unavailable"])(
    "answers only once it asks no more after `%s`",
    async (reason) => {
      await opens(page());
      replies.push(refused("first-step-missing"), refused(reason, false), { ok: true });
      await again();
      expect(starts()).toHaveLength(2);
    },
  );

  it("answers once it gave up asking", async () => {
    await opens(page());
    replies.push(
      refused("first-step-missing"),
      ...Array.from({ length: START_TRIES + 1 }, () => refused("stale-document", false)),
    );
    await again();
    expect(starts()).toHaveLength(START_TRIES);
  });

  it("answers right after its announcement when not asked to wait", async () => {
    await opens(page());
    replies.push(refused("first-step-missing"), refused("stale-document", false), { ok: true });
    expect(await again(false)).toMatchObject({ reason: "first-step-missing" });
    expect(starts()).toHaveLength(1);
  });
});

describe("the age of the document a wait is registered on (ADR 0092 amendment of 2026-12-25)", () => {
  type Titled = { ok: boolean; title: string; age?: number };
  it.each([
    ["presses a button", `<button id="again" type="button">閉じる</button>`],
    ["follows a link", `<a id="again" href="#top">閉じる</a>`],
    ["presses Enter", `<div id="again" tabindex="0">閉じる</div>`],
  ])("goes with its title until the person %s in it", async (_name, control) => {
    await opens(`${page()}${control}`);
    const before = Math.floor(performance.now());
    const { age } = (await ask({ type: "login.title" })) as Titled;
    expect(age).toBeGreaterThanOrEqual(before);
    expect(age).toBeLessThanOrEqual(performance.now());
    if (control.startsWith("<div")) {
      $("#again").focus();
      await userEvent.keyboard("{Enter}");
    } else await userEvent.click($("#again"));
    const after = (await ask({ type: "login.title" })) as Titled;
    expect(after).toEqual({ ok: true, title: document.title.slice(0, 300) });
  });
});

// OpenAI's page on `auth.openai.com` after its code's dialog on `chatgpt.com` (#1670): the words
// that say where the code went stand above the form, and other ways to go on below the button.
describe("a mailed code's page that offers other ways too", () => {
  const offers = `<main>
    <h1>Check your inbox</h1>
    <p>Enter the verification code we just sent to person@example.com</p>
    <form method="post">
      <label for="code-1">Code</label>
      <input id="code-1" name="code" type="text" inputmode="numeric" maxlength="6" autocomplete="one-time-code">
      <button type="submit" name="intent" value="validate">Continue</button>
      <button type="submit" name="intent" value="resend">Resend email</button>
      <div>OR</div>
      <button type="submit" name="intent" value="passkey">Continue with passkey</button>
      <a href="#password">Continue with password</a>
    </form>
    <footer><a href="#terms">Terms of Use</a> <a href="#privacy">Privacy Policy</a></footer>
  </main>`;

  it("says that a login could start there, and takes its code", async () => {
    await opens(offers);
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    expect(told()[0]).toMatchObject({ field: { sent: true, start: "sent-code" } });
    const button = { by: "text", value: "Continue" } as const;
    expect(codeFillMiss($("#code-1"), "sent-code", button)).toBeUndefined();
  });
});
