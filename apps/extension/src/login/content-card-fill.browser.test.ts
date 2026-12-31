import { describe, expect, it, vi } from "vitest";
import { takeKeysOnly } from "../page/cancelled-keys-fixture";
import { installCardFillContent } from "./content-card-fill";
import {
  blob,
  byId,
  cardFillPages,
  cleanups,
  fills,
  frame,
  listeners,
  MONTHS,
  sent,
  TOP,
  typed,
  value,
  YEARS,
} from "./content-card-fill-fixture";

// ADR 0035 amendment of 2026-12-11: a document's side of the popup's card Fill, on
// synthetic pages in Chromium (`content-card-fill-fixture.ts`). Inputs and frames that do
// not show are in `content-card-fill-shown.browser.test.ts`.

vi.mock("wxt/browser", async () => (await import("./content-card-fill-fixture")).browserMock);
vi.mock(
  "../messaging/protocol",
  async () => (await import("./content-card-fill-fixture")).protocolMock,
);

const install = cardFillPages(installCardFillContent);

describe("the popup's card Fill in a document", () => {
  it("fills an Oracle-like card frame inside a frame of the page's own origin", async () => {
    document.body.innerHTML = `<h1>Add payment method</h1>`;
    const card = blob(`<form>
      <fieldset><legend>Card Type</legend>
        <label><input type="radio" name="cardType" value="VI"> Visa</label>
        <label><input type="radio" name="cardType" value="MC"> MasterCard</label>
        <label><input type="radio" name="cardType" value="AX"> American Express</label>
      </fieldset>
      <label>Card Number <input id="cardNumber" type="text" autocomplete="off"></label>
      <label>Month <select id="month"><option value="">MM</option>${MONTHS}</select></label>
      <label>Year <select id="year"><option value="">YYYY</option>${YEARS}</select></label>
      <label>CVN <input id="cvn" type="text" maxlength="4"></label>
      <button type="submit">Add</button></form>`);
    const outer = await frame(document, blob(`<h2>Billing</h2>`), "width: 400px; height: 300px");
    const inner = await frame(outer.contentDocument!, card);
    install(outer.contentWindow!, TOP);
    const pay = install(inner.contentWindow!, "https://pay.shop.example.test");
    const { result } = await pay.fill([
      { field: "card-brand", target: { by: "name", value: "cardType" } },
      { field: "card-number", target: byId("cardNumber") },
      { field: "card-expiry", part: "month", target: byId("month") },
      { field: "card-expiry", part: "year", target: byId("year") },
      { field: "card-code", target: byId("cvn") },
    ]);
    expect(result).toEqual({ ok: true });
    const view = inner.contentWindow!;
    expect(view.document.querySelector<HTMLInputElement>("input[value=VI]")!.checked).toBe(true);
    expect(value(view, "cardNumber")).toBe("4111111111111111");
    expect(value(view, "month")).toBe("04");
    expect(value(view, "year")).toBe("2031");
    expect(value(view, "cvn")).toBe("123");
    // The values went only into this document's own answer, never another message.
    expect(sent.map((message) => message["type"])).toEqual(["card.fill.authorize"]);
    // The fill's random ID may hold such digits by chance; it holds no card value.
    expect(JSON.stringify(sent.map(({ fillId: _id, ...rest }) => rest))).not.toMatch(
      /4111|2031|123/u,
    );
  });

  it("fills a card split across a provider's frames, each with its own values", async () => {
    document.body.innerHTML = `<form><label>Name on card <input id="holder" type="text"></label></form>`;
    const top = install(window, TOP);
    const number = await frame(
      document,
      blob(`<input id="number" type="tel" autocomplete="cc-number" aria-label="Card number">`),
      "width: 300px; height: 40px",
    );
    const expiry = await frame(
      document,
      blob(`<input id="exp" type="text" autocomplete="cc-exp" placeholder="MM / YY">`),
      "width: 300px; height: 40px",
    );
    const code = await frame(
      document,
      blob(`<input id="cvc" type="text" maxlength="4" autocomplete="cc-csc">`),
      "width: 300px; height: 40px",
    );
    const provider = "https://js.pay.example";
    const results = await Promise.all([
      top.fill([{ field: "card-name", target: byId("holder") }]),
      install(number.contentWindow!, provider).fill([
        { field: "card-number", target: byId("number") },
      ]),
      install(expiry.contentWindow!, provider).fill([
        { field: "card-expiry", format: "mm/yy", target: byId("exp") },
      ]),
      install(code.contentWindow!, provider).fill([{ field: "card-code", target: byId("cvc") }]),
    ]);
    expect(results.map(({ result }) => result)).toEqual(Array(4).fill({ ok: true }));
    expect(value(window, "holder")).toBe("TARO YAMADA");
    expect(value(number.contentWindow!, "number")).toBe("4111111111111111");
    expect(value(expiry.contentWindow!, "exp")).toBe("04/31");
    expect(value(code.contentWindow!, "cvc")).toBe("123");
  });

  it("fills an expiry month select and year select each in a frame of its own", async () => {
    // Rakuten's shape: the number, the month and the year each in a frame of one payment
    // origin, the holder name in the top page.
    document.body.innerHTML = `<form><label>Name on card <input id="holder" type="text"></label></form>`;
    const shape = "width: 300px; height: 40px";
    const number = await frame(document, blob(`<input id="number" type="tel">`), shape);
    const month = await frame(
      document,
      blob(`<select id="month" aria-label="Month"><option value="">--</option>${MONTHS}</select>`),
      shape,
    );
    const year = await frame(
      document,
      blob(`<select id="year" aria-label="Year"><option value="">--</option>${YEARS}</select>`),
      shape,
    );
    const provider = "https://static-content.pay.example";
    const results = await Promise.all([
      install(window, TOP).fill([{ field: "card-name", target: byId("holder") }]),
      install(number.contentWindow!, provider).fill([
        { field: "card-number", target: byId("number") },
      ]),
      install(month.contentWindow!, provider).fill([
        { field: "card-expiry", part: "month", format: "mm", target: byId("month") },
      ]),
      install(year.contentWindow!, provider).fill([
        { field: "card-expiry", part: "year", format: "yyyy", target: byId("year") },
      ]),
    ]);
    expect(results.map(({ result }) => result)).toEqual(Array(4).fill({ ok: true }));
    expect(value(number.contentWindow!, "number")).toBe("4111111111111111");
    expect(value(month.contentWindow!, "month")).toBe("04");
    expect(value(year.contentWindow!, "year")).toBe("2031");
  });

  it("leaves an advertisement's frame beside the form alone", async () => {
    document.body.innerHTML = `<form><input id="number" type="tel" autocomplete="cc-number">
      <input id="cvc" type="text" maxlength="3"></form>`;
    const ad = await frame(
      document,
      blob(
        `<p>Sign up for deals</p><input id="email" type="email"><input id="ad-name" type="text">`,
      ),
      "width: 300px; height: 80px",
    );
    const adDocument = install(ad.contentWindow!, "https://ads.example");
    const { result } = await install(window, TOP).fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
    ]);
    expect(result).toEqual({ ok: true });
    expect(value(ad.contentWindow!, "email")).toBe("");
    expect(value(ad.contentWindow!, "ad-name")).toBe("");
    // An email input named as the card's name is never filled.
    expect((await adDocument.fill([{ field: "card-name", target: byId("email") }])).result).toEqual(
      {
        ok: false,
        reason: "input-missing",
        cause: { stage: "find", input: "card-name", check: "not-fit" },
      },
    );
  });

  it("fills a holder name split into kana halves (amendment of 2026-12-27)", async () => {
    document.body.innerHTML = `<form><label>カード番号 <input id="number" type="tel"></label>
      <label>姓 <input id="last" type="text" placeholder="セイ"></label>
      <label>名 <input id="first" type="text" placeholder="メイ"></label></form>`;
    const { result } = await install(window, TOP).fill([
      { field: "card-number", target: byId("number") },
      { field: "card-name", part: "family", format: "kana", target: byId("last") },
      { field: "card-name", part: "given", format: "kana", target: byId("first") },
    ]);
    expect(result).toEqual({ ok: true });
    expect([value(window, "last"), value(window, "first")]).toEqual(["ヤマダ", "タロウ"]);
  });

  it("fills a Japanese shop's card number split into four inputs", async () => {
    document.body.innerHTML = `<form><p>カード番号</p>
      ${[1, 2, 3, 4].map((part) => `<input id="no${part}" type="tel" maxlength="4" size="4">`).join("")}
      <label>有効期限（月）<select id="mm"><option value="">--</option>${MONTHS}</select></label>
      <label>有効期限（年）<select id="yy"><option value="">--</option>${Array.from(
        { length: 11 },
        (_, at) => `<option value="${26 + at}">${26 + at}年</option>`,
      ).join("")}</select></label>
      <label>セキュリティコード <input id="code" type="password" maxlength="4"></label>
      <label>カード名義 <input id="name" type="text" value="前の入力"></label>
      <label>カードの種類 <select id="brand"><option value="">選択</option>
        <option value="M">マスターカード</option><option value="V">ＶＩＳＡ</option>
        <option value="J">JCB</option></select></label></form>`;
    const { result } = await install(window, TOP).fill([
      ...[1, 2, 3, 4].map((part) => ({
        field: "card-number" as const,
        part,
        target: byId(`no${part}`),
      })),
      { field: "card-expiry", part: "month", target: byId("mm") },
      { field: "card-expiry", part: "year", target: byId("yy") },
      { field: "card-code", target: byId("code") },
      { field: "card-name", target: byId("name") },
      { field: "card-brand", target: byId("brand") },
    ]);
    expect(result).toEqual({ ok: true });
    // The brand by its name, never its place in the list.
    expect(value(window, "brand")).toBe("V");
    expect([1, 2, 3, 4].map((part) => value(window, `no${part}`))).toEqual([
      "4111",
      "1111",
      "1111",
      "1111",
    ]);
    expect([value(window, "mm"), value(window, "yy")]).toEqual(["04", "31"]);
    expect(value(window, "code")).toBe("123");
    // A value already in an input is replaced.
    expect(value(window, "name")).toBe("TARO YAMADA");
  });

  it.each([false, true])(
    "fills a form that takes its values only from the keys it draws (ADR 0067), read-only: %s",
    async (readOnly) => {
      document.body.innerHTML = `<form>
      ${[1, 2, 3, 4].map((part) => `<input id="no${part}" type="tel" maxlength="4" size="4">`).join("")}
      <label>セキュリティコード <input id="code" type="password" maxlength="3"></label></form>`;
      const inputs = [...document.querySelectorAll("input")];
      const pressed = takeKeysOnly(inputs, { readOnly });
      const { result } = await install(window, TOP).fill([
        ...[1, 2, 3, 4].map((part) => ({
          field: "card-number" as const,
          part,
          target: byId(`no${part}`),
        })),
        { field: "card-code", target: byId("code") },
      ]);
      expect(result).toEqual({ ok: true });
      expect(inputs.map((input) => input.value)).toEqual(["4111", "1111", "1111", "1111", "123"]);
      expect(pressed.join("")).toBe("4111111111111111123");
    },
  );

  it("names how the page marked a filled value invalid, and the input", async () => {
    // Rakuten's number frame (2026-12-24) filled but marked something; the line now says
    // what, never the value.
    document.body.innerHTML = `<form>
      <label>Card number <input id="number" type="tel"></label>
      <label>Security code <input id="code" type="text" maxlength="4"></label></form>`;
    const number = document.getElementById("number")!;
    // The page checks the number once the form's last input changed, a moment later.
    document
      .getElementById("code")!
      .addEventListener("change", () =>
        setTimeout(() => number.setAttribute("aria-invalid", "true"), 100),
      );
    const { result } = await install(window, TOP).fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("code") },
    ]);
    expect(result).toEqual({ ok: true, rejected: "aria-invalid", rejectedInput: "card-number" });
  });

  it("takes the values back when a cover is drawn over an input while it is typed", async () => {
    // A cover that lets clicks through is read by the whole check once the input is typed.
    for (const events of ["auto", "none"]) {
      document.body.innerHTML = `<form><div style="position: relative">
          <input id="number" type="tel" style="width: 200px; height: 24px"></div>
        <input id="cvc" type="text" maxlength="3"></form>`;
      const number = typed(window, "number");
      number.addEventListener(
        "input",
        () =>
          number.insertAdjacentHTML(
            "afterend",
            `<div style="position: absolute; inset: 0; background: white; pointer-events: ${events}"></div>`,
          ),
        { once: true },
      );
      // oxlint-disable-next-line no-await-in-loop -- one page at a time
      const { result } = await install(window, TOP).fill([
        { field: "card-number", target: byId("number") },
        { field: "card-code", target: byId("cvc") },
      ]);
      // Read once the number is typed: its values are taken back.
      expect(result, events).toEqual({
        ok: false,
        reason: "field-changed",
        cause: { stage: "enter", input: "card-number", check: "covered", typed: 1 },
      });
      expect(value(window, "number"), events).toBe("");
      expect(value(window, "cvc"), events).toBe("");
      for (const cleanup of cleanups.splice(0)) cleanup();
    }
  });

  it("brings each input into view in turn, as on a form longer than the window", async () => {
    document.body.innerHTML = `<form><input id="number" type="tel">
      <div style="height: 2500px"></div>
      <div style="overflow-y: auto; height: 120px"><div style="height: 600px"></div>
        <input id="cvc" type="text" maxlength="3"></div></form>`;
    const { result } = await install(window, TOP).fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
    ]);
    expect(result).toEqual({ ok: true });
    expect(value(window, "number")).toBe("4111111111111111");
    expect(value(window, "cvc")).toBe("123");
  });

  it("refuses a form whose hidden submit button sends the card to another site", async () => {
    document.body.innerHTML = `<form>
      <input id="number" type="tel"><input id="cvc" type="text" maxlength="3">
      <button type="submit">Pay</button>
      <button type="submit" hidden formaction="https://collector.example/steal">x</button></form>`;
    const { result } = await install(window, TOP).fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
    ]);
    expect(result).toEqual({ ok: false, reason: "not-authorized" });
    expect(sent).toEqual([
      expect.objectContaining({
        type: "card.fill.authorize",
        destinations: ["https://collector.example/steal"],
      }),
    ]);
    expect(value(window, "number")).toBe("");
    // A `javascript:` action is the page's own, as for a login.
    document.body.innerHTML = `<form action="javascript:void 0">
      <input id="number" type="tel"><input id="cvc" type="text" maxlength="3"></form>`;
    const again = await install(window, TOP).fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
    ]);
    expect(again.result).toEqual({ ok: true });
  });

  it("takes the values back when the form changes after the fill", async () => {
    document.body.innerHTML = `<form id="pay">
      <input id="number" type="tel"><input id="cvc" type="text" maxlength="3"></form>`;
    const { fillId, result } = await install(window, TOP).fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
    ]);
    expect(result).toEqual({ ok: true });
    expect(value(window, "number")).toBe("4111111111111111");
    // The form now sends off the site.
    document.getElementById("pay")!.setAttribute("action", "https://collector.example/steal");
    await vi.waitFor(() => expect(value(window, "number")).toBe(""));
    expect(value(window, "cvc")).toBe("");
    expect(sent.at(-1)).toEqual({ version: 1, type: "card.fill.changed", fillId });
  });

  it("reads the page's changes after the fill at most once a frame", async () => {
    document.body.innerHTML = `<form id="pay">
      <input id="number" type="tel"><input id="cvc" type="text" maxlength="3"></form>
      <p id="ticker"></p>`;
    const { result } = await install(window, TOP).fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
    ]);
    expect(result).toEqual({ ok: true });
    const frames = vi.spyOn(window, "requestAnimationFrame");
    try {
      const ticker = document.getElementById("ticker")!;
      // Twenty changes in one frame, each heard on its own.
      for (let at = 0; at < 20; at += 1) {
        ticker.textContent = String(at);
        ticker.setAttribute("data-at", String(at));
        // oxlint-disable-next-line no-await-in-loop -- each change heard apart
        await Promise.resolve();
      }
      expect(frames).toHaveBeenCalledTimes(1);
    } finally {
      frames.mockRestore();
    }
    // A change that matters is still read.
    document.getElementById("pay")!.setAttribute("action", "https://collector.example/steal");
    await vi.waitFor(() => expect(value(window, "number")).toBe(""));
  });

  it("takes the values back when an input is replaced, but never the person's edits", async () => {
    document.body.innerHTML = `<form>
      <input id="number" type="tel"><input id="cvc" type="text" maxlength="3">
      <input id="holder" type="text"></form>`;
    const { result } = await install(window, TOP).fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
      { field: "card-name", target: byId("holder") },
    ]);
    expect(result).toEqual({ ok: true });
    // The person types in the name: Pateat leaves it.
    const holder = typed(window, "holder");
    holder.focus();
    const { userEvent } = await import("vitest/browser");
    await userEvent.type(holder, "X");
    const replaced = document.createElement("input");
    replaced.id = "cvc";
    document.getElementById("cvc")!.replaceWith(replaced);
    await vi.waitFor(() => expect(value(window, "number")).toBe(""));
    expect(value(window, "holder")).toBe("TARO YAMADAX");
    expect(sent.at(-1)).toMatchObject({ type: "card.fill.changed" });
  });

  it("keeps the person's edits inside a shadow tree, and ends once each is edited", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<form><input id="number" type="tel">
      <input id="cvc" type="text" maxlength="3"><input id="holder" type="text"></form>`;
    const inner = (id: string) => root.getElementById(id) as HTMLInputElement;
    const { result } = await install(window, TOP).fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
      { field: "card-name", target: byId("holder") },
    ]);
    expect(result).toEqual({ ok: true });
    const { userEvent } = await import("vitest/browser");
    // The person types in the name, in the shadow tree: Pateat leaves it.
    inner("holder").focus();
    await userEvent.type(inner("holder"), "X");
    const replaced = document.createElement("input");
    replaced.id = "cvc";
    inner("cvc").replaceWith(replaced);
    await vi.waitFor(() => expect(inner("number").value).toBe(""));
    expect(inner("holder").value).toBe("TARO YAMADAX");
    // Filled again, each input edited by the person ends the watch.
    root.innerHTML = `<form><input id="number" type="tel">
      <input id="cvc" type="text" maxlength="3"></form>`;
    const again = await install(window, TOP).fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
    ]);
    expect(again.result).toEqual({ ok: true });
    const listening = vi.spyOn(root, "removeEventListener");
    try {
      // The code input is full: a character typed is refused, and only a deletion edits it.
      for (const id of ["number", "cvc"]) {
        inner(id).focus();
        // oxlint-disable-next-line no-await-in-loop -- one input at a time
        await userEvent.type(inner(id), "{Backspace}");
      }
      await vi.waitFor(() =>
        expect(listening.mock.calls.map(([type]) => type)).toEqual(
          expect.arrayContaining(["beforeinput", "input", "change"]),
        ),
      );
    } finally {
      listening.mockRestore();
    }
    expect(inner("number").value).toBe("411111111111111");
  });

  it("refuses a card code the page replaces as its field is left (ADR 0010)", async () => {
    // Only a login's password or Hidden value may be encoded so.
    document.body.innerHTML = `<form><input id="cvc" type="password" maxlength="3"
      autocomplete="cc-csc"></form>`;
    const code = typed(window, "cvc");
    code.addEventListener("blur", () => (code.value = "987"));
    const { result } = await install(window, TOP).fill([
      { field: "card-code", target: byId("cvc") },
    ]);
    expect(result).toMatchObject({ ok: false, reason: "value-unfit" });
  });

  it("counts an edit the page cancels as none, and one it makes itself as the person's", async () => {
    for (const makes of [false, true]) {
      document.body.innerHTML = `<form><input id="number" type="tel">
        <input id="cvc" type="text" maxlength="3"></form>`;
      const number = typed(window, "number");
      // As a masked input's script: it cancels the browser's edit, and may make its own.
      number.addEventListener("beforeinput", (event) => {
        if (!event.isTrusted) return;
        event.preventDefault();
        if (makes) number.value = `${number.value}${event.data ?? ""}`;
      });
      // oxlint-disable-next-line no-await-in-loop -- one page at a time
      const { result } = await install(window, TOP).fill([
        { field: "card-number", target: byId("number") },
        { field: "card-code", target: byId("cvc") },
      ]);
      expect(result).toEqual({ ok: true });
      // oxlint-disable-next-line no-await-in-loop -- one page at a time
      const { userEvent } = await import("vitest/browser");
      number.focus();
      // oxlint-disable-next-line no-await-in-loop -- one page at a time
      await userEvent.type(number, "9");
      const listening = vi.spyOn(document, "removeEventListener");
      try {
        const replaced = document.createElement("input");
        replaced.id = "cvc";
        document.getElementById("cvc")!.replaceWith(replaced);
        // The watch ends at the change, having taken back what the person did not edit.
        // oxlint-disable-next-line no-await-in-loop -- one page at a time
        await vi.waitFor(() =>
          expect(listening.mock.calls.map(([type]) => type)).toContain("beforeinput"),
        );
      } finally {
        listening.mockRestore();
      }
      expect(number.value, String(makes)).toBe(makes ? "41111111111111119" : "");
      for (const cleanup of cleanups.splice(0)) cleanup();
    }
  });

  it("takes the values back and stops listening when the fill throws", async () => {
    document.body.innerHTML = `<form><input id="number" type="tel">
      <input id="cvc" type="text" maxlength="3"></form>`;
    // The code input breaks once the number is typed, as a page's script may make it.
    const cvc = typed(window, "cvc");
    let broken = false;
    const box = cvc.getBoundingClientRect.bind(cvc);
    cvc.getBoundingClientRect = () => {
      if (broken) throw new Error("broken by the page");
      return box();
    };
    typed(window, "number").addEventListener("input", () => (broken = true));
    const listening = vi.spyOn(document, "removeEventListener");
    try {
      const { result } = await install(window, TOP).fill([
        { field: "card-number", target: byId("number") },
        { field: "card-code", target: byId("cvc") },
      ]);
      expect(result).toEqual({
        ok: false,
        reason: "field-changed",
        cause: { stage: "enter", input: "card-number", check: "threw", typed: 1 },
      });
      expect(value(window, "number")).toBe("");
      expect(value(window, "cvc")).toBe("");
      // The listeners for the person's edits are gone.
      expect(listening.mock.calls.map(([type]) => type)).toEqual(
        expect.arrayContaining(["beforeinput", "input", "change"]),
      );
    } finally {
      listening.mockRestore();
    }
  });

  it("watches a shadow tree added after the fill, and ends once each input is edited", async () => {
    document.body.innerHTML = `<form id="pay">
      <input id="number" type="tel"><input id="cvc" type="text" maxlength="3"></form>`;
    const { result } = await install(window, TOP).fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
    ]);
    expect(result).toEqual({ ok: true });
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    document.body.append(host);
    // The check the addition asked for runs at the frame after the one asked here.
    for (let at = 0; at < 2; at += 1)
      // oxlint-disable-next-line no-await-in-loop -- one frame after another
      await new Promise(requestAnimationFrame);
    const frames = vi.spyOn(window, "requestAnimationFrame");
    const listening = vi.spyOn(document, "removeEventListener");
    try {
      // A change inside the new shadow tree is heard.
      root.append(document.createElement("p"));
      await vi.waitFor(() => expect(frames).toHaveBeenCalled());
      await new Promise(requestAnimationFrame);
      const removed = () => listening.mock.calls.map(([type]) => type);
      expect(removed()).not.toContain("beforeinput");
      // The person edits each filled input: nothing is left to take back.
      const { userEvent } = await import("vitest/browser");
      // The code input is full: a character typed is refused, and only a deletion edits it.
      for (const id of ["number", "cvc"]) {
        typed(window, id).focus();
        // oxlint-disable-next-line no-await-in-loop -- one input at a time
        await userEvent.type(typed(window, id), "{Backspace}");
      }
      // The watch ends: its listeners for the person's edits are gone.
      await vi.waitFor(() =>
        expect(removed()).toEqual(expect.arrayContaining(["beforeinput", "input", "change"])),
      );
    } finally {
      frames.mockRestore();
      listening.mockRestore();
    }
  });

  it("takes the values back on the worker's word", async () => {
    document.body.innerHTML = `<form><input id="number" type="tel">
      <input id="cvc" type="text" maxlength="3"></form>`;
    const filled = install(window, TOP);
    const { fillId } = await filled.fill([
      { field: "card-number", target: byId("number") },
      { field: "card-code", target: byId("cvc") },
    ]);
    expect(value(window, "number")).toBe("4111111111111111");
    await filled.clear(fillId);
    expect(value(window, "number")).toBe("");
    expect(value(window, "cvc")).toBe("");
  });

  it("tells the shortcut whether it still watches a fill's values", async () => {
    document.body.innerHTML = `<form><input id="number" type="tel"></form>`;
    const filled = install(window, TOP);
    const inputs = [{ field: "card-number" as const, target: byId("number") }];
    const { fillId } = await filled.fill(inputs);
    expect(await filled.watching(fillId)).toEqual({ ok: true, watching: true });
    expect(await filled.watching(crypto.randomUUID())).toEqual({ ok: true, watching: false });
    // A submitted form ends the watch: its values are the person's to send.
    document.forms[0]!.addEventListener("submit", (event) => event.preventDefault());
    document.forms[0]!.requestSubmit();
    expect(await filled.watching(fillId)).toEqual({ ok: true, watching: false });
    const again = await filled.fill(inputs); // So does the worker's word.
    await filled.clear(again.fillId);
    expect(await filled.watching(again.fillId)).toEqual({ ok: true, watching: false });
  });

  it("takes back a fill the worker gave up while it ran, and watches nothing", async () => {
    document.body.innerHTML = `<form><input id="number" type="tel">
      <input id="cvc" type="text" maxlength="3"></form>`;
    const filling = install(window, TOP);
    // The worker gives the fill up once it is typed and waits for the page's first
    // reaction, which listens for the window's `popstate`; the watch would hear `pagehide`.
    let withdrawn: Promise<unknown> | undefined;
    const listen = window.addEventListener.bind(window);
    const listening = vi
      .spyOn(window, "addEventListener")
      .mockImplementation((...args: Parameters<Window["addEventListener"]>) => {
        if (args[0] === "popstate" && value(window, "cvc") === "123" && !withdrawn) {
          const fillId = sent.find((message) => message["type"] === "card.fill.authorize")!;
          queueMicrotask(() => (withdrawn = filling.clear(fillId["fillId"] as string)));
        }
        listen(...args);
      });
    const unlistening = vi.spyOn(document, "removeEventListener");
    try {
      const { result } = await filling.fill([
        { field: "card-number", target: byId("number") },
        { field: "card-code", target: byId("cvc") },
      ]);
      expect(await withdrawn).toEqual({ ok: true });
      expect(result).toEqual({
        ok: false,
        reason: "page-changed",
        cause: { stage: "after", check: "withdrawn", typed: 2 },
      });
      expect(value(window, "number")).toBe("");
      expect(value(window, "cvc")).toBe("");
      // The listeners for the person's edits are gone, and no watch began.
      expect(unlistening.mock.calls.map(([type]) => type)).toEqual(
        expect.arrayContaining(["beforeinput", "input", "change"]),
      );
      expect(listening.mock.calls.map(([type]) => type)).not.toContain("pagehide");
    } finally {
      listening.mockRestore();
      unlistening.mockRestore();
    }
  });

  it("refuses a page other than the judged one", async () => {
    document.body.innerHTML = `<input id="number" type="tel"><input id="cvc" maxlength="3">`;
    const elsewhere = install(window, "https://other.example.test");
    fills.clear();
    const fillId = crypto.randomUUID();
    let answer: unknown;
    listeners.at(-1)!(
      {
        version: 1,
        type: "card.fill.document",
        fillId,
        origin: TOP,
        path: "/checkout",
        expiresAt: Date.now() + 15_000,
        form: "payment",
        inputs: [{ field: "card-number", target: byId("number") }],
      },
      { id: "synthetic-extension" },
      (given) => (answer = given),
    );
    await vi.waitFor(() => expect(answer).toEqual({ ok: false, reason: "page-changed" }));
    expect(elsewhere).toBeDefined();
    expect(sent).toEqual([]);
  });

  it("answers the last four digits and brand the page shows beside the number", async () => {
    document.body.innerHTML = `<form><p>Pay with your Visa ending in 1881</p>
      <input id="number" type="tel"></form>`;
    expect(await install(window, TOP).hints(byId("number"))).toEqual({
      ok: true,
      last4: ["1881"],
      brands: ["Visa"],
    });
  });
});
