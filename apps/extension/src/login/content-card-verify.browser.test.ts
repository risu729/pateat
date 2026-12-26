import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { CardFillInput } from "./card-fill-wire";
import { installCardFillContent } from "./content-card-fill";
import {
  byId,
  cardFillPages,
  listeners,
  MONTHS,
  sent,
  TOP,
  value,
  YEARS,
} from "./content-card-fill-fixture";

// ADR 0035 amendment of 2026-12-25: a document's side of the fill of a card verification
// form, by itself (`auto`) or for the person's press (`person`), on synthetic pages in
// Chromium. Clicks and keys are the browser's own, as the person's are.

vi.mock("wxt/browser", async () => (await import("./content-card-fill-fixture")).browserMock);
vi.mock(
  "../messaging/protocol",
  async () => (await import("./content-card-fill-fixture")).protocolMock,
);

const install = cardFillPages(installCardFillContent);

const inputs: CardFillInput[] = [
  { field: "card-expiry", format: "mm/yy", target: byId("exp") },
  { field: "card-code", target: byId("cvc") },
];
const fields = `<label>有効期限 <input id="exp" placeholder="MM/YY"></label>
  <label>セキュリティコード <input id="cvc" maxlength="4"></label>`;
const form = (around = "") =>
  `<h1>ご本人確認</h1>${around}<form id="form">${fields}<button id="next">次へ</button></form>`;
const types = () => sent.map((message) => message["type"]);
const told = () => types().filter((type) => type !== "card.fill.authorize");

/** What was pressed or sent in the page, by anyone. */
let pressed: string[] = [];
let stop = new AbortController();
beforeEach(() => {
  document.title = "Example Card";
  pressed = [];
  stop = new AbortController();
  for (const type of ["click", "mousedown", "pointerdown", "keydown", "submit"])
    document.addEventListener(
      type,
      (event) => {
        // The keys of the values typed press nothing.
        if (event instanceof KeyboardEvent && !["Enter", " "].includes(event.key)) return;
        pressed.push(type);
        // No page of the test is left.
        if (type === "submit") event.preventDefault();
      },
      { capture: true, signal: stop.signal },
    );
});
afterEach(() => {
  stop.abort();
  vi.restoreAllMocks();
});

describe("a card verification form filled by itself", () => {
  it.each([
    ["one input for the date", form(), inputs],
    [
      "two inputs",
      `<form><input id="month" maxlength="2"><input id="year" maxlength="2"><input id="cvc" maxlength="4"><button>次へ</button></form>`,
      [
        { field: "card-expiry", part: "month", format: "mm", target: byId("month") },
        { field: "card-expiry", part: "year", format: "yy", target: byId("year") },
        { field: "card-code", target: byId("cvc") },
      ],
    ],
    [
      "two selects",
      `<form><select id="month"><option value="">月</option>${MONTHS}</select>
        <select id="year"><option value="">年</option>${YEARS}</select>
        <input id="cvc" type="password"><button>次へ</button></form>`,
      [
        { field: "card-expiry", part: "month", target: byId("month") },
        { field: "card-expiry", part: "year", target: byId("year") },
        { field: "card-code", target: byId("cvc") },
      ],
    ],
  ] as [string, string, CardFillInput[]][])(
    "fills %s, and presses nothing",
    async (_name, html, named) => {
      const submit = vi.spyOn(HTMLFormElement.prototype, "submit");
      const request = vi.spyOn(HTMLFormElement.prototype, "requestSubmit");
      const click = vi.spyOn(HTMLElement.prototype, "click");
      document.body.innerHTML = html;
      const { result } = await install(window, TOP).fill(named, "auto");
      expect(result).toEqual({ ok: true });
      expect(value(window, "cvc")).toBe("123");
      if (named === inputs) expect(value(window, "exp")).toBe("04/31");
      else {
        expect(value(window, "month")).toBe("04");
        expect(value(window, "year")).toMatch(/31$/u);
      }
      expect(pressed).toEqual([]);
      for (const spy of [submit, request, click]) expect(spy).not.toHaveBeenCalled();
      // Nothing went out but the request for the values, which names no text of the page.
      expect(types()).toEqual(["card.fill.authorize"]);
    },
  );

  it("replaces nothing that stands in an input or a select, before any value is asked for", async () => {
    document.body.innerHTML = form();
    document.querySelector<HTMLInputElement>("#exp")!.value = "01/30";
    expect((await install(window, TOP).fill(inputs, "auto")).result).toMatchObject({
      ok: false,
      reason: "not-empty",
    });
    expect(value(window, "exp")).toBe("01/30");

    document.body.innerHTML = `<form><select id="month">${MONTHS}</select><select id="year">${YEARS}</select>
      <input id="cvc" maxlength="4"><button>次へ</button></form>`;
    const named: CardFillInput[] = [
      { field: "card-expiry", part: "month", target: byId("month") },
      { field: "card-expiry", part: "year", target: byId("year") },
      { field: "card-code", target: byId("cvc") },
    ];
    document.querySelector<HTMLSelectElement>("#month")!.selectedIndex = 6;
    const page = install(window, TOP);
    expect((await page.fill(named, "auto")).result).toMatchObject({ reason: "not-empty" });
    expect(value(window, "cvc")).toBe("");
    expect(sent).toEqual([]);
    // The person's own Fill replaces it.
    expect((await page.fill(named, "person")).result).toEqual({ ok: true });
    expect(value(window, "month")).toBe("04");
  });

  it("stops and takes its values back when an input is filled meanwhile", async () => {
    document.body.innerHTML = form();
    const [exp, cvc] = ["exp", "cvc"].map((id) => document.getElementById(id) as HTMLInputElement);
    exp!.addEventListener("change", () => (cvc!.value = "999"));
    const { result } = await install(window, TOP).fill(inputs, "auto");
    expect(result).toMatchObject({ ok: false, reason: "not-empty", cause: { typed: 1 } });
    expect(value(window, "exp")).toBe("");
    expect(value(window, "cvc")).toBe("999");
  });

  it.each([
    ["an amount outside the form", form("<p>ご利用額 12,000円</p>")],
    [
      "a button that orders",
      `<form>${fields}<button type="button">見る</button><button>注文する</button></form>`,
    ],
  ])("leaves a page with %s to the person", async (_name, html) => {
    document.body.innerHTML = html;
    const page = install(window, TOP);
    expect((await page.fill(inputs, "auto")).result).toEqual({
      ok: false,
      reason: "payment-page",
    });
    expect(value(window, "cvc")).toBe("");
    expect(sent).toEqual([]);
    // The person's Fill goes on, and tells that the card is not to be kept for this page.
    expect((await page.fill(inputs, "person")).result).toEqual({ ok: true, payment: true });
    expect(value(window, "cvc")).toBe("123");
  });

  it.each([
    [
      "a button of the form outside it",
      `<form id="f">${fields}<button type="button">見る</button></form>
        <footer><button form="f">注文を確定する</button></footer>`,
    ],
    [
      "a script button beside a form without a button",
      `<form>${fields}</form><footer><button type="button">注文を確定する</button></footer>`,
    ],
    [
      "a script button outside a form with a helper button",
      `<form>${fields}<button type="button">番号の場所を見る</button></form>
        <footer><button type="button">注文を確定する</button></footer>`,
    ],
  ])("leaves a shop's page that orders with %s to the person", async (_name, html) => {
    document.body.innerHTML = `<h1>カードの確認</h1>${html}`;
    const page = install(window, TOP);
    expect((await page.fill(inputs, "auto")).result).toEqual({ ok: false, reason: "payment-page" });
    expect(value(window, "exp") + value(window, "cvc")).toBe("");
    expect(sent).toEqual([]);
    expect((await page.fill(inputs, "person")).result).toEqual({ ok: true, payment: true });
  });

  it("stops at a card number's input only its label names", async () => {
    document.body.innerHTML = form(
      `<label>カード番号 <input id="number" inputmode="numeric"></label>`,
    );
    expect((await install(window, TOP).fill(inputs, "auto")).result).toMatchObject({
      reason: "field-changed",
      cause: { check: "other-input" },
    });
    expect(sent).toEqual([]);
  });

  it("is not stopped by a heading about a change", async () => {
    document.body.innerHTML = form("<h2>お届け先の変更</h2>");
    expect((await install(window, TOP).fill(inputs, "auto")).result).toEqual({ ok: true });
  });

  it("stops when the page shows a card number's input, also one added while it fills", async () => {
    const number = `<label>カード番号 <input id="number" autocomplete="cc-number"></label>`;
    document.body.innerHTML = form(number);
    const page = install(window, TOP);
    expect((await page.fill(inputs, "auto")).result).toMatchObject({
      reason: "field-changed",
      cause: { check: "other-input" },
    });
    expect(sent).toEqual([]);

    document.body.innerHTML = form();
    document
      .querySelector("#exp")!
      .addEventListener("change", () =>
        document.querySelector("form")!.insertAdjacentHTML("afterbegin", number),
      );
    expect((await page.fill(inputs, "auto")).result).toMatchObject({
      reason: "field-changed",
      cause: { check: "other-input", typed: 1 },
    });
    expect(value(window, "exp")).toBe("");
    expect(value(window, "number")).toBe("");
  });

  it("takes no command that names a card number", async () => {
    document.body.innerHTML = form();
    install(window, TOP);
    const answered = vi.fn();
    const taken = listeners.at(-1)!(
      {
        version: 1,
        type: "card.fill.document",
        fillId: crypto.randomUUID(),
        origin: TOP,
        path: "/checkout",
        expiresAt: Date.now() + 15_000,
        form: "verification",
        mode: "auto",
        inputs: [...inputs, { field: "card-number", target: byId("cvc") }],
      },
      { id: "synthetic-extension" },
      answered,
    );
    expect(taken).toBe(false);
    expect(sent).toEqual([]);
  });
});

describe("the paying bank account's last four digits beside them", () => {
  const account: CardFillInput = { field: "account-last-4", target: byId("bank") };
  const page = (bank: string) =>
    `<form>${fields}<table><tr><th>お支払い口座の口座番号下4桁</th><td>${bank}
      <p>みどり銀行口座の記号番号の下4桁を入力してください。</p></td></tr></table>
      <button>次へ</button></form>`;
  const ask = (target: CardFillInput["target"]) =>
    new Promise((resolve) =>
      listeners.at(-1)!(
        { version: 1, type: "card.account", target },
        { id: "synthetic-extension" },
        resolve,
      ),
    );

  it.each(["auto", "person"] as const)("are filled with them (%s)", async (mode) => {
    document.body.innerHTML = page(`<input id="bank" maxlength="4">`);
    const { result } = await install(window, TOP).fill([...inputs, account], mode);
    expect(result).toEqual({ ok: true });
    expect(["exp", "cvc", "bank"].map((id) => value(window, id))).toEqual(["04/31", "123", "6543"]);
    expect(pressed).toEqual([]);
  });

  it.each([
    ["takes a whole number", `<input id="bank" maxlength="8">`],
    ["is a password", `<input id="bank" type="password" maxlength="4">`],
    ["is a select", `<select id="bank"><option>6543</option></select>`],
  ])("are filled in no input that %s", async (_name, html) => {
    document.body.innerHTML = page(html);
    const { result } = await install(window, TOP).fill([...inputs, account], "person");
    expect(result).toMatchObject({ ok: false });
    // The others stay empty too.
    expect([value(window, "exp"), value(window, "cvc")]).toEqual(["", ""]);
    expect(sent).toEqual([]);
  });

  it("are filled by themselves over nothing the page holds", async () => {
    document.body.innerHTML = page(`<input id="bank" maxlength="4" value="0000">`);
    const { result } = await install(window, TOP).fill([...inputs, account], "auto");
    expect(result).toMatchObject({ ok: false });
    expect(["exp", "cvc", "bank"].map((id) => value(window, id))).toEqual(["", "", "0000"]);
  });

  it("are no payment form's, whose command names no such input", async () => {
    document.body.innerHTML = page(`<input id="bank" maxlength="4">`);
    install(window, TOP);
    const command = {
      version: 1,
      type: "card.fill.document",
      fillId: crypto.randomUUID(),
      origin: TOP,
      path: "/checkout",
      expiresAt: Date.now() + 15_000,
      form: "payment",
      inputs: [...inputs, account],
    };
    expect(listeners.at(-1)!(command, { id: "synthetic-extension" }, vi.fn())).toBe(false);
    expect(sent).toEqual([]);
  });

  it("have the page say the text of their own input, and of no other", async () => {
    const named = page(`<input id="bank" maxlength="4">`);
    document.body.innerHTML = named;
    install(window, TOP);
    const { ok, labels, texts } = (await ask(byId("bank"))) as {
      ok: boolean;
      labels: string[];
      texts: string[];
    };
    expect(ok).toBe(true);
    expect(labels).toEqual(["お支払い口座の口座番号下4桁"]);
    expect(texts.join("\n")).toContain("みどり銀行口座");
    expect(await ask(byId("missing"))).toEqual({ ok: true, labels: [], texts: [] });
    document.body.innerHTML = `${named}<input name="two"><input name="two">`;
    expect(await ask({ by: "name", value: "two" })).toEqual({ ok: true, labels: [], texts: [] });
    document.body.innerHTML = page(`<input id="bank" maxlength="4" readonly>`);
    expect(await ask(byId("bank"))).toEqual({ ok: true, labels: [], texts: [] });
  });
});

describe("whether a password input is the card's security code", () => {
  it("compares the elements the locators find, whatever their kind", async () => {
    document.body.innerHTML = `<form><input id="exp">
      <input id="cvc" name="code" type="password" maxlength="4">
      <input id="pin" type="password"><button>次へ</button></form>`;
    install(window, TOP);
    const ask = (named: CardFillInput["target"][]) =>
      new Promise((resolve) =>
        listeners.at(-1)!(
          { version: 1, type: "card.code", codes: [byId("cvc")], fields: named },
          { id: "synthetic-extension" },
          resolve,
        ),
      );
    expect(await ask([{ by: "name", value: "code" }])).toEqual({
      ok: true,
      same: true,
      hinted: true,
    });
    expect(await ask([byId("pin")])).toEqual({ ok: true, same: false, hinted: false });
  });

  it.each([
    [`<label>CVV <input id="field" type="password"></label>`, true],
    [`<label>カードのセキュリティコード <input id="field" type="password"></label>`, true],
    [`<input id="field" type="password" autocomplete="cc-csc">`, true],
    [`<input id="field" type="password" name="cardSecurityCode">`, true],
    [`<label>パスワード <input id="field" type="password"></label>`, false],
    [
      `<label>CVV <input id="field" type="password" autocomplete="current-password"></label>`,
      false,
    ],
    [`<label>カード番号 <input id="field" type="password"></label>`, false],
    [`<label>SMSのセキュリティコード <input id="field" type="password"></label>`, false],
  ])("tells whether %s itself hints at a security code", async (html, hinted) => {
    document.body.innerHTML = `<form>${html}<button>次へ</button></form>`;
    install(window, TOP);
    const answer = await new Promise((resolve) =>
      listeners.at(-1)!(
        { version: 1, type: "card.code", codes: [], fields: [byId("field")] },
        { id: "synthetic-extension" },
        resolve,
      ),
    );
    expect(answer).toEqual({ ok: true, same: false, hinted });
  });
});

describe("what the page answers once the person submits it", () => {
  const twoFrames = () =>
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const submits: [string, string, () => Promise<unknown>][] = [
    ["the form's button", form(), () => userEvent.click(document.getElementById("next")!)],
    [
      "a script button",
      `<div>${fields}<div id="next" role="button" tabindex="0" style="cursor: pointer">次へ</div></div>`,
      () => userEvent.click(document.getElementById("next")!),
    ],
    [
      "a script button outside a form without a button",
      `<form>${fields}</form><div><button id="next" type="button">次へ</button></div>`,
      () => userEvent.click(document.getElementById("next")!),
    ],
    [
      "the page's own requestSubmit",
      form(),
      async () => document.querySelector("form")!.requestSubmit(),
    ],
    [
      "Enter",
      form(),
      async () => {
        document.getElementById("cvc")!.focus();
        await userEvent.keyboard("{Enter}");
      },
    ],
  ];
  it.each(submits)("tells the submission by %s once, never before", async (_name, html, press) => {
    document.body.innerHTML = html;
    await install(window, TOP).fill(inputs, "auto");
    expect(told()).toEqual([]);
    await press();
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted"]));
    // The values stay as the person sent them.
    expect(value(window, "cvc")).toBe("123");
  });

  it("does not count another button than the form's submit button", async () => {
    document.body.innerHTML = `<form>${fields}<button type="button" id="show">表示</button><button>次へ</button></form>`;
    await install(window, TOP).fill(inputs, "auto");
    await userEvent.click(document.getElementById("show")!);
    document.body.append(document.createElement("p"));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(told()).toEqual([]);
  });

  it.each([
    ["empties an input", () => ((document.getElementById("cvc") as HTMLInputElement).value = "")],
    ["marks an input", () => document.getElementById("exp")!.setAttribute("aria-invalid", "true")],
    [
      "puts empty inputs in their place",
      () => (document.getElementById("form")!.innerHTML = `${fields}<button>次へ</button>`),
    ],
  ])("tells the refusal when the page %s afterwards", async (_name, answer) => {
    document.body.innerHTML = form();
    await install(window, TOP).fill(inputs, "auto");
    await userEvent.click(document.getElementById("next")!);
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted"]));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    answer();
    document.body.insertAdjacentHTML("beforeend", `<p>カードを確認できませんでした</p>`);
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted", "card.fill.refused"]));
  });

  const code = `<label>認証コード <input id="cvc" autocomplete="one-time-code"></label>`;
  const taken: [string, () => unknown][] = [
    [
      "shows a mailed code's input in place of the security code's",
      () => (document.getElementById("form")!.innerHTML = `${code}<button>次へ</button>`),
    ],
    [
      "reuses the security code's input for a mailed code",
      () => {
        const input = document.getElementById("cvc") as HTMLInputElement;
        input.value = "";
        input.setAttribute("autocomplete", "one-time-code");
      },
    ],
    [
      "keeps the security code's input alone, emptied",
      () => {
        (document.getElementById("cvc") as HTMLInputElement).value = "";
        document.getElementById("exp")!.remove();
      },
    ],
    [
      "resets the form and hides it",
      () => {
        const sentForm = document.getElementById("form") as HTMLFormElement;
        sentForm.reset();
        sentForm.style.display = "none";
      },
    ],
  ];
  // Required inputs are invalid once emptied, which by itself says nothing.
  it.each<[string, () => unknown, boolean]>(
    [false, true].flatMap((required) =>
      taken.map(([name, next]): [string, () => unknown, boolean] => [
        required ? `${name}, all required` : name,
        next,
        required,
      ]),
    ),
  )("tells no refusal when the page, having taken the card, %s", async (_name, next, required) => {
    document.body.innerHTML = form();
    for (const input of document.querySelectorAll("input")) input.required = required;
    await install(window, TOP).fill(inputs, "auto");
    await userEvent.click(document.getElementById("next")!);
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted"]));
    await twoFrames();
    next();
    document.body.insertAdjacentHTML("beforeend", `<p>認証コードを送信しました</p>`);
    await twoFrames();
    expect(told()).toEqual(["card.fill.submitted"]);
  });

  it("tells no refusal when the page empties a required input as it sends the form", async () => {
    document.body.innerHTML = form();
    const input = document.getElementById("cvc") as HTMLInputElement;
    input.required = true;
    document.getElementById("form")!.addEventListener("submit", () => (input.value = ""));
    await install(window, TOP).fill(inputs, "auto");
    await userEvent.click(document.getElementById("next")!);
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted"]));
    document.body.append(document.createElement("p"));
    await twoFrames();
    expect(told()).toEqual(["card.fill.submitted"]);
  });

  it("tells the refusal by an emptied input whose name is also a one-time code's", async () => {
    document.body.innerHTML = form().replace("セキュリティコード", "Card verification code");
    await install(window, TOP).fill(inputs, "auto");
    await userEvent.click(document.getElementById("next")!);
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted"]));
    await twoFrames();
    (document.getElementById("cvc") as HTMLInputElement).value = "";
    document.body.append(document.createElement("p"));
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted", "card.fill.refused"]));
  });

  it("tells that the person edited a value whose page puts each edit in itself", async () => {
    document.body.innerHTML = form();
    const input = document.getElementById("cvc") as HTMLInputElement;
    input.addEventListener("beforeinput", (event) => {
      if (!event.isTrusted) return;
      event.preventDefault();
      input.value = event.data ?? "";
    });
    await install(window, TOP).fill(inputs, "auto");
    await userEvent.click(document.getElementById("next")!);
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted"]));
    await twoFrames();
    await userEvent.click(input);
    await userEvent.keyboard("9");
    await userEvent.keyboard("{Control>}a{/Control}{Backspace}");
    await twoFrames();
    expect(value(window, "cvc")).toBe("");
    expect(told()).toEqual(["card.fill.submitted", "card.fill.edited"]);
  });

  it("tells no refusal when the person empties an input after the submission", async () => {
    document.body.innerHTML = form();
    await install(window, TOP).fill(inputs, "auto");
    await userEvent.click(document.getElementById("next")!);
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted"]));
    await twoFrames();
    await userEvent.click(document.getElementById("cvc")!);
    await userEvent.keyboard("{Control>}a{/Control}{Backspace}");
    expect(value(window, "cvc")).toBe("");
    await twoFrames();
    expect(told()).toEqual(["card.fill.submitted", "card.fill.edited"]);
  });

  it("tells the refusal when the page puts back a select's first choice", async () => {
    document.body.innerHTML = `<form><select id="month"><option value="">月</option>${MONTHS}</select>
      <select id="year"><option value="">年</option>${YEARS}</select>
      <input id="cvc" type="password" maxlength="4"><button id="next">次へ</button></form>`;
    await install(window, TOP).fill(
      [
        { field: "card-expiry", part: "month", target: byId("month") },
        { field: "card-expiry", part: "year", target: byId("year") },
        { field: "card-code", target: byId("cvc") },
      ],
      "auto",
    );
    await userEvent.click(document.getElementById("next")!);
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted"]));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    document.querySelector("form")!.reset();
    document.body.insertAdjacentHTML("beforeend", `<p>もう一度入力してください</p>`);
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted", "card.fill.refused"]));
  });

  it("follows the person's own fill in the same way", async () => {
    document.body.innerHTML = form();
    await install(window, TOP).fill(inputs, "person");
    await userEvent.click(document.getElementById("next")!);
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted"]));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    document.getElementById("cvc")!.setAttribute("aria-invalid", "true");
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted", "card.fill.refused"]));
  });

  it("does not count a submission the page's script makes up as the person's press", async () => {
    document.body.innerHTML = `<div>${fields}<div id="next" role="button" tabindex="0">次へ</div></div>`;
    await install(window, TOP).fill(inputs, "auto");
    document.getElementById("next")!.click();
    document
      .getElementById("cvc")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(told()).toEqual([]);
  });

  it("counts a submit event the page's script makes up only after the person pressed something", async () => {
    // The page's own button gathers the inputs and makes the form's event up, beside a
    // submit button that the press is not on.
    document.body.innerHTML = `<form>${fields}<button type="button" id="next">次へ</button><button>検索</button></form>`;
    await install(window, TOP).fill(inputs, "auto");
    const makeUp = () =>
      document
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    makeUp();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(told()).toEqual([]);
    document.getElementById("next")!.addEventListener("click", makeUp);
    await userEvent.click(document.getElementById("next")!);
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted"]));
  });

  it("counts the script button beside the form, not only another form's submit button", async () => {
    document.body.innerHTML = `<form role="search"><button>検索</button></form>
      <form>${fields}</form><div><button id="next" type="button">次へ</button></div>`;
    await install(window, TOP).fill(inputs, "auto");
    await userEvent.click(document.getElementById("next")!);
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted"]));
  });

  it("reads no refusal from inputs the page empties as it sends them, or from a notice", async () => {
    document.body.innerHTML = form();
    document.addEventListener(
      "submit",
      () => {
        (document.getElementById("cvc") as HTMLInputElement).value = "";
      },
      { signal: stop.signal },
    );
    await install(window, TOP).fill(inputs, "auto");
    await userEvent.click(document.getElementById("next")!);
    await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted"]));
    document.body.insertAdjacentHTML("beforeend", `<p role="alert">処理中です</p>`);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(told()).toEqual(["card.fill.submitted"]);
  });

  it("tells a page that moved on to another path without the form, and reads no more", async () => {
    const { href } = location;
    const frames = () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    try {
      document.body.innerHTML = form();
      await install(window, TOP).fill(inputs, "auto");
      await userEvent.click(document.getElementById("next")!);
      await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted"]));
      await frames();
      // Its progress on the same path is no other page.
      document.body.innerHTML = "<p>処理中です</p>";
      await frames();
      expect(told()).toEqual(["card.fill.submitted"]);
      history.pushState(null, "", "/account");
      document.body.innerHTML = "<h1>会員ページ</h1>";
      await vi.waitFor(() => expect(told()).toEqual(["card.fill.submitted", "card.fill.left"]));
      // A form that comes there later is the worker's to read.
      document.body.innerHTML = form();
      await frames();
      expect(told()).toEqual(["card.fill.submitted", "card.fill.left"]);
    } finally {
      history.replaceState(null, "", href);
    }
  });

  it("tells nothing of values the person changed", async () => {
    document.body.innerHTML = form();
    await install(window, TOP).fill(inputs, "auto");
    await userEvent.fill(document.getElementById("cvc")!, "456");
    await userEvent.click(document.getElementById("next")!);
    document.getElementById("cvc")!.setAttribute("aria-invalid", "true");
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(told()).toEqual([]);
  });
});
