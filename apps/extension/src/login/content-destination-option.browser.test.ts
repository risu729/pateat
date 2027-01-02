import { codeDestinationRefusal, type LoginObservation, type LoginTarget } from "@pateat/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";

// The press that has a site mail a sign-in's one-time code where its page also offers a phone
// (ADR 0092 amendment of 2026-12-30, issue #2563), as the document runs it, and what the page
// says of the option for the item's username. Synthetic addresses and numbers only.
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
    return { ok: false, reason: "stale-document" };
  },
}));

let uninstall: (() => void) | undefined;
const originalTitle = document.title;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  listeners.length = 0;
  sent.length = 0;
  document.body.innerHTML = "";
  document.title = originalTitle;
});

const issue = { by: "text" as const, value: "発行する" };
const path = () => observedPath(location.pathname);
async function ask(message: Record<string, unknown>) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const answer: { value?: unknown } = {};
  for (const listener of listeners)
    listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, (value) => {
      answer.value = value;
    });
  await vi.waitFor(() => expect(answer.value).toBeDefined(), { timeout: 9_000 });
  return answer.value as Record<string, unknown>;
}
let operations = 0;
async function press(
  time = 8_000,
  destination?: { username?: string; channel?: "email" },
  target: LoginTarget = issue,
) {
  operations += 1;
  const { ok, reason } = await ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-option",
      operationId: `operation-${operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + time,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-option" },
      stepIndex: 2,
      step: { kind: "click", path: path(), target, purpose: "advance", sendsCode: true },
    },
    values: [],
    ...(destination ? { destination } : {}),
  });
  return { ok, reason };
}
const check = async (at = issue) =>
  (
    (await ask({
      type: "login.observe",
      path: path(),
      targets: [at],
      require: ["code-destination"],
      explain: true,
    })) as { checks: string[] }
  ).checks[0];
const option = (username?: string, target: LoginTarget = issue) =>
  ask({
    type: "login.destination.option",
    path: path(),
    target,
    ...(username ? { username } : {}),
  });

const choice = (id: string, label: string, more = "", name = "to") =>
  `<li><input type="radio" name="${name}" id="${id}" ${more}><label for="${id}">${label}</label></li>`;
const mail = (more = "") => choice("mail", "Eメールアドレス p*****1@example.com", more);
const phone = (more = "", name = "to") => choice("phone", "携帯電話番号 090-****-1234", more, name);
/** The page of the issue, whose button the site answers with the code's page. */
async function page(
  options: string,
  { more = "", heading = "ワンタイムパスワード送付先の選択" } = {},
) {
  document.title = "ワンタイムパスワード認証";
  document.body.innerHTML = `<h1>ワンタイムパスワード認証</h1><h2>${heading}</h2>
    <form id="f"><ul>${options}</ul>${more}
    <button type="button" id="issue">発行する</button></form>`;
  const chosen: string[] = [];
  document.querySelector("#issue")!.addEventListener("click", () => {
    const checked = [...document.querySelectorAll<HTMLInputElement>("input:checked")];
    chosen.push(checked.map(({ id }) => id).join("+"));
    document.body.innerHTML = "<h1>ワンタイムパスワードの入力</h1><input>";
  });
  uninstall = installLoginContent();
  await vi.waitFor(() =>
    expect(sent.some((entry) => typeof entry["token"] === "string")).toBe(true),
  );
  return chosen;
}

describe("a choice of an address or a phone for a sign-in's code", () => {
  const row = (id: string, name: string, shown: string, more = "") =>
    `<tr><th><input type="radio" name="to" id="${id}" ${more}></th><td>${name}</td><td>${shown}</td></tr>`;
  it.each<[string, string]>([
    ["neither chosen", mail() + phone()],
    ["the phone chosen by the page", phone("checked") + mail()],
    ["the mail chosen by the page", mail("checked") + phone()],
    ["the address in the option's own row", ""],
    [
      "one number offered by text message and by call",
      mail() +
        choice("sms", "SMS 090-****-1234", "checked") +
        choice("call", "音声通話 090-****-1234"),
    ],
    ["a phone that only calls", mail() + choice("call", "電話(自動音声) 03-****-1234")],
  ])("chooses the mail and issues the code with %s", async (name, options) => {
    const chosen = await page(options, {
      more: name.startsWith("the address")
        ? `<table>${row("mail", "メール", "p*****1@example.com")}${row("phone", "SMS", "090-****-1234", "checked")}</table>`
        : "",
    });
    expect(await check()).toBe("ok");
    expect(await option("person1@example.com")).toEqual({
      ok: true,
      channel: "email",
      recipient: "fits",
    });
    expect(await press()).toEqual({ ok: true });
    expect(chosen).toEqual(["mail"]);
  });

  it("is described so that the service learns its button", async () => {
    await page(mail() + phone());
    const { observation } = (await ask({ type: "login.extract", page: "signed-in" })) as {
      observation: LoginObservation;
    };
    expect(observation.complete).toBe(true);
    const button = observation.candidates.find(({ label }) => label === "発行する")!;
    expect(codeDestinationRefusal(observation, button)).toBe(false);
    expect(JSON.stringify(observation)).not.toMatch(/p\*+1|1234/u);
  });

  it.each<[string, string, string, { more?: string; heading?: string }?]>([
    [
      "two addresses beside a phone",
      "code-destinations",
      mail() + choice("mail2", "Eメールアドレス q*****2@example.com") + phone(),
    ],
    [
      "two addresses in one option",
      "code-destinations",
      choice("mail", "p*****1@example.com q*****2@example.com") + phone(),
    ],
    [
      "two phone numbers beside an address",
      "code-destinations",
      mail() + phone() + choice("phone2", "携帯電話番号 080-****-5678"),
    ],
    [
      "a text message and a call that show no number",
      "code-destinations",
      mail() + choice("sms", "SMS") + choice("call", "音声通話"),
    ],
    ["phones alone", "code-destinations", phone() + choice("call", "音声通話 090-****-1234")],
    [
      "an authenticator app beside them",
      "code-destinations",
      mail() + phone() + choice("app", "認証アプリ"),
    ],
    [
      "an option that adds an address",
      "code-destinations",
      mail() + choice("new", "メールアドレスを登録する"),
    ],
    [
      "a box to tick",
      "code-beside",
      mail() + phone(),
      { more: `<label><input type="checkbox" checked>次回から省略する</label>` },
    ],
    [
      "one address and a box to tick",
      "code-beside",
      mail(),
      { more: `<label><input type="checkbox" checked>次回から省略する</label>` },
    ],
    [
      "one address and a box that registers the device",
      "code-task",
      mail(),
      { more: `<label><input type="checkbox" checked>この端末を登録する</label>` },
    ],
    [
      "a press that registers the device",
      "code-task",
      mail() + phone(),
      { more: "<p>ワンタイムパスワードを発行し、この端末を登録します。</p>" },
    ],
    ["a card to issue", "code-task", mail() + phone(), { heading: "カードの送付先の選択" }],
    [
      "a receipt issued with it",
      "code-task",
      mail() + phone(),
      { more: "<p>領収書を発行します。</p>" },
    ],
  ])("chooses nothing on a page with %s", async (_, miss, options, change) => {
    const chosen = await page(options, change);
    expect(await check()).toBe(miss);
    expect(await option("person1@example.com")).toEqual({ ok: false });
    expect(await press()).toEqual({ ok: false, reason: "structural-mismatch" });
    expect(chosen).toEqual([]);
    expect(document.querySelector("input[type=radio]:checked")).toBeNull();
  });

  it("issues nothing while an option of another group stays chosen too", async () => {
    const chosen = await page(mail() + phone("checked", "other"));
    expect(await press(2_500)).toEqual({ ok: true });
    expect(chosen).toEqual([]);
  });

  it("leaves the choice to a person who takes the phone after it", async () => {
    const chosen = await page(mail() + phone());
    const button = document.querySelector<HTMLButtonElement>("#issue")!;
    button.disabled = true;
    const phoned = document.querySelector<HTMLInputElement>("#phone")!;
    document.querySelector("#mail")!.addEventListener("change", () =>
      setTimeout(() => {
        phoned.click();
        button.disabled = false;
      }, 50),
    );
    expect(await press(2_500)).toEqual({ ok: true });
    expect(chosen).toEqual([]);
    expect(phoned.checked).toBe(true);
  });

  it.each<[string, { username?: string; channel?: "email" }, string]>([
    ["an address that is not the item's", { username: "other@example.com" }, mail() + phone()],
    ["a phone alone, where the login waits for a mail", { channel: "email" }, phone()],
  ])("presses nothing on a page with %s", async (_, destination, options) => {
    const chosen = await page(options);
    expect(await press(8_000, destination)).toEqual({ ok: false, reason: "structural-mismatch" });
    expect(chosen).toEqual([]);
    expect(document.querySelector("input[type=radio]:checked")).toBeNull();
  });

  it("presses nothing once the page shows another address than the item's", async () => {
    const chosen = await page(mail() + phone());
    const button = document.querySelector<HTMLButtonElement>("#issue")!;
    button.disabled = true;
    document.querySelector("#mail")!.addEventListener("change", () =>
      setTimeout(() => {
        document.querySelector("label[for=mail]")!.textContent =
          "Eメールアドレス q*****2@example.com";
        button.disabled = false;
      }, 50),
    );
    const username = "person1@example.com";
    expect(await press(2_500, { username, channel: "email" })).toEqual({ ok: true });
    expect(chosen).toEqual([]);
  });

  it.each([
    ["q*****2@example.com", []],
    ["p*****1@example.com", ["mail"]],
  ])("compares an address that shows only once the mail is chosen: %s", async (shown, pressed) => {
    const chosen = await page(choice("mail", "メール") + phone());
    expect((await option())["recipient"]).toBe("uncompared");
    document
      .querySelector("#mail")!
      .addEventListener("change", () =>
        document
          .querySelector("label[for=mail]")!
          .insertAdjacentHTML("afterend", `<p>${shown}</p>`),
      );
    const username = "person1@example.com";
    expect(await press(2_500, { username, channel: "email" })).toEqual({ ok: true });
    expect(chosen).toEqual(pressed);
  });

  it("presses the button for the item's own address", async () => {
    const chosen = await page(mail() + phone());
    const username = "person1@example.com";
    expect(await press(8_000, { username, channel: "email" })).toEqual({ ok: true });
    expect(chosen).toEqual(["mail"]);
  });

  it("chooses the mail again on options the page drew anew", async () => {
    const chosen = await page(mail() + phone());
    const list = document.querySelector("ul")!;
    const drawn = list.innerHTML;
    document.querySelector("#mail")!.addEventListener("change", () => (list.innerHTML = drawn));
    expect(await press()).toEqual({ ok: true });
    expect(chosen).toEqual(["mail"]);
  });
});

describe("a page with one address, beside what is no part of the choice", () => {
  const sender = "no-reply@site.example からのメールを受信できるよう設定してください。";
  it.each<[string, string, string?]>([
    ["a sender's address in a note", `<p>${sender}</p>`],
    ["a help desk's address", "<p>お問い合わせ</p><p>support@site.example</p>"],
    ["a device that is not known", "<p>We don't recognize this device.</p>"],
    ["the address of a registration", "<p>会員登録時のメールアドレスに送信します</p>"],
    ["a device without a registration", "<p>この端末の登録がないため、確認が必要です。</p>"],
    ["what to do when no code comes", "<p>届かない場合は、再発行してください</p>"],
    [
      "a language list and a menu's box in the header",
      "",
      `<header><div role="combobox" tabindex="0">日本語</div>
        <input type="checkbox" id="menu"><label for="menu">メニュー</label></header>`,
    ],
    [
      "a cookie notice with a box",
      "",
      `<div style="position:fixed;bottom:0"><label><input type="checkbox">分析</label></div>`,
    ],
  ])("mails the code with %s", async (_, more, around = "") => {
    for (const label of ["メール", "メール p*****1@example.com"]) {
      // eslint-disable-next-line no-await-in-loop
      const chosen = await page(choice("mail", label), { more });
      document.body.insertAdjacentHTML("afterbegin", around);
      const username = "person1@example.com";
      // eslint-disable-next-line no-await-in-loop
      expect(await check()).toBe("ok");
      // eslint-disable-next-line no-await-in-loop
      expect(await press(8_000, { username, channel: "email" })).toEqual({ ok: true });
      expect(chosen).toEqual(["mail"]);
      uninstall?.();
      sent.length = listeners.length = 0;
    }
  });
  it.each([
    ["in the form", `<div style="position:fixed;bottom:0">`, "</div>"],
    ["in the page", "<aside>", "</aside>"],
  ])("leaves a box %s to the person", async (where, open, close) => {
    const box = `${open}<label><input type="checkbox">次回から省略する</label>${close}`;
    const inForm = where === "in the form";
    const chosen = await page(mail(), { more: inForm ? box : "" });
    if (!inForm) document.body.insertAdjacentHTML("beforeend", box);
    expect(await check()).toBe("code-beside");
    expect((await press()).ok).toBe(false);
    expect(chosen).toEqual([]);
  });
  it.each([
    "ワンタイムパスワードを発行すると、この端末が登録されます。",
    "この端末を信頼済みとして登録します。",
    "This device will be remembered.",
  ])("leaves a press that registers the device to the person: %s", async (says) => {
    const chosen = await page(mail(), { more: `<p>${says}</p>` });
    expect(await check()).toBe("code-task");
    expect((await press()).ok).toBe(false);
    expect(chosen).toEqual([]);
  });
});

describe("the address the mail would go to", () => {
  const says = async (options: string, username?: string) => {
    await page(options);
    return (await option(username))["recipient"];
  };
  const labelled = (address: string) => choice("mail", `メール ${address}`) + phone();
  it.each([
    ["p*****1@example.com", "Person1@Example.com", "fits"],
    ["p●●●●1@e●●●.com", "person1@example.com", "fits"],
    ["xxxxon1@example.com", "person1@example.com", "fits"],
    ["person1@example.com", "person1@example.com", "fits"],
    ["q*****2@example.com", "person1@example.com", "differs"],
    ["p*****1@other.example", "person1@example.com", "differs"],
    ["person2@example.com", "person1@example.com", "differs"],
    ["taro.yamada@exa...", "taro.yamada@example.com", "fits"],
    ["taro.yamada@exa…", "taro.yamada@example.com", "fits"],
    ["taro.yamada@oth...", "taro.yamada@example.com", "differs"],
    ["t____a@example.com", "tarosuzuka@example.com", "fits"],
    ["ta-----da@example.com", "taro.yamada@example.com", "fits"],
    ["t・・・a@example.com", "taro.yamada@example.com", "fits"],
    ["t・・・b@example.com", "taro.yamada@example.com", "differs"],
    ["taro.yamada****@example.com", "taro.yamada@example.com", "fits"],
    ["t■■■a@example.com", "taro.yamada@example.com", "fits"],
  ])("%s for %s %s", async (address, username, recipient) =>
    expect(await says(labelled(address), username)).toBe(recipient),
  );
  it("is not compared where the page shows none or the username is none", async () => {
    expect(await says(choice("mail", "メール") + phone(), "person1@example.com")).toBe("unknown");
    uninstall?.();
    sent.length = listeners.length = 0;
    expect(await says(labelled("q*****2@example.com"))).toBe("uncompared");
  });
  it.each([
    ["no-reply@site.example からのメールを受信できるようにしてください。", "unknown"],
    ["q*****2@example.com", "differs"],
  ])("is read below an option without one: %s", async (note, recipient) => {
    expect(
      await says(`<li>${choice("mail", "メール")}<p>${note}</p></li>`, "person1@example.com"),
    ).toBe(recipient);
  });
  it("is compared for the only address of a page, and not for an only number", async () => {
    await page(choice("mail", "q*****2@example.com"));
    expect(await option("person1@example.com")).toEqual({
      ok: true,
      channel: "email",
      recipient: "differs",
    });
    uninstall?.();
    sent.length = listeners.length = 0;
    await page(phone());
    expect(await option("person1@example.com")).toEqual({
      ok: true,
      channel: "sms",
      recipient: "unknown",
    });
  });
  it.each([
    ["Eメールアドレス（推奨） q*****2@example.com", "differs"],
    ["Eメールアドレス（推奨） p*****1@example.com", "fits"],
    ["Eメールアドレス</label><p>q*****2@example.com</p><label>", "differs"],
  ])("is compared for an only option %j, whatever its words", async (label, recipient) => {
    await page(choice("mail", label));
    expect(await option("person1@example.com")).toEqual({ ok: true, channel: "email", recipient });
  });
  const recommended = "Eメールアドレス（推奨）";
  const labelFor = `<input type="radio" name="to" id="mail"><label for="mail">${recommended}</label>`;
  it.each<[string, (address: string) => string]>([
    ["below it", (address) => `<li>${labelFor}<p>${address}</p></li>`],
    ["in its line", (address) => `<li>${labelFor} <span>${address}</span></li>`],
    [
      "in its table's row",
      (address) => `<table><tr><td>${labelFor}</td><td>${address}</td></tr></table>`,
    ],
    [
      "beside a label around the radio button",
      (address) =>
        `<li><label><input type="radio" name="to" id="mail"> ${recommended}</label>${address}</li>`,
    ],
  ])("is read in the row of an only option with an unknown word: %s", async (_, row) => {
    const username = "person1@example.com";
    for (const [address, recipient] of [
      ["q*****2@example.com", "differs"],
      ["p*****1@example.com", "fits"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one page at a time
      const chosen = await page(row(address));
      // oxlint-disable-next-line no-await-in-loop
      expect(await option(username)).toEqual({ ok: true, channel: "email", recipient });
      // oxlint-disable-next-line no-await-in-loop
      expect((await press(8_000, { username, channel: "email" })).ok).toBe(recipient === "fits");
      expect(chosen).toEqual(recipient === "fits" ? ["mail"] : []);
      uninstall?.();
      sent.length = listeners.length = 0;
    }
  });
  it.each<[string, string, object]>([
    ["以下のメールアドレスに認証コードを送信します", "q*****2@example.com", {}],
    ["以下の電話番号に認証コードを送信します", "090-****-1234", { channel: "sms" }],
  ])("is not compared on a page that only sends: %s %s", async (sentence, shown, answer) => {
    await page("");
    document.body.innerHTML = `<p>本人認証</p><p>${sentence}</p><p>${shown}</p>
      <button type="button">認証コードを送信する</button>`;
    expect(
      await ask({
        type: "login.destination.option",
        path: path(),
        target: { by: "text", value: "認証コードを送信する" },
        username: "person1@example.com",
      }),
    ).toEqual({ ok: true, channel: "email", recipient: "unknown", ...answer });
  });
});

describe("an only address and a button that goes on", () => {
  const next = async (more: string, around = "") => {
    const chosen = await page(choice("mail", "メール q*****2@example.com"), { more });
    document.body.insertAdjacentHTML("afterbegin", around);
    document.querySelector("#issue")!.textContent = "次へ";
    return chosen;
  };
  const goes = { by: "text" as const, value: "次へ" };
  it("is not compared with the item's username", async () => {
    await next("");
    const asked = { type: "login.destination.option", path: path(), target: goes };
    for (const username of [{}, { username: "person1@example.com" }])
      // oxlint-disable-next-line no-await-in-loop -- one question at a time
      expect(await ask({ ...asked, ...username })).toEqual({
        ok: true,
        channel: "email",
        recipient: "unknown",
      });
  });
  const box = `<label><input type="checkbox" checked>次回から省略する</label>`;
  it.each([
    ["in its form", box, "", "code-beside"],
    ["beside it", "", box, "code-beside"],
    ["drawn by a script", `<div role="checkbox" aria-checked="true">省略</div>`, "", "code-beside"],
    ["in the header", "", `<header>${box}</header>`, "ok"],
    ["in a cookie notice", "", `<div style="position:fixed;bottom:0">${box}</div>`, "ok"],
  ])("is read beside a ticked box %s", async (_, more, around, expected) => {
    await next(more, around);
    expect(await check(goes)).toBe(expected);
  });
});

// Microsoft Entra's page that chooses how to verify (#2708, ADR 0092 amendment of 2027-01-02).
describe("a button that alone says where it sends the code", () => {
  const sends = { by: "text" as const, value: "Email code to p*****1@example.com" };
  const picker = async (label = sends.value) => {
    const chosen = await page("");
    document.title = "Verify your identity";
    document.body.innerHTML = `<h1>Verify your identity</h1>
      <button type="button" id="send">${label}</button><button type="button">Cancel</button>`;
    document.querySelector("#send")!.addEventListener("click", () => {
      chosen.push("send");
      document.body.innerHTML = "<h1>Enter code</h1><input>";
    });
    return chosen;
  };
  it.each([
    ["person1@example.com", "fits"],
    ["other@example.com", "differs"],
    [undefined, "uncompared"],
  ])("compares its address with the username %s", async (username, recipient) => {
    await picker();
    expect(await option(username, sends)).toEqual({ ok: true, channel: "email", recipient });
  });
  it("says that the code comes by a text message", async () => {
    const text = { by: "text" as const, value: "Text code to +XX XXXXXXX34" };
    await picker(text.value);
    expect(await option("person1@example.com", text)).toEqual({
      ok: true,
      channel: "sms",
      recipient: "unknown",
    });
  });
  it.each([
    ["person1@example.com", { ok: true }, ["send"]],
    ["other@example.com", { ok: false, reason: "structural-mismatch" }, []],
  ])("is pressed only for the item's own address: %s", async (username, answer, pressed) => {
    const chosen = await picker();
    expect(await press(2_500, { username, channel: "email" }, sends)).toEqual(answer);
    expect(chosen).toEqual(pressed);
  });
});
